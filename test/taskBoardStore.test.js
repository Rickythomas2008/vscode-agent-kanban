const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  TaskBoardStore,
  createSeedBoard,
  dueBuckets,
  validateBoard,
} = require(path.join(__dirname, '..', 'out', 'core', 'taskBoardStore.js'));

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-board-'));
  const file = path.join(dir, 'board.json');
  return { dir, file, store: new TaskBoardStore(file, { author: '测试用户' }) };
}

test('seeds an empty board with the team roster and five columns on first load', () => {
  const { dir, file, store } = tempStore();
  try {
    const board = store.snapshot();
    assert.ok(fs.existsSync(file), 'first read must materialize the board file');
    assert.strictEqual(board.title, '团队任务看板');
    assert.deepStrictEqual(
      board.columns.map((column) => column.id),
      ['backlog', 'todo', 'doing', 'review', 'done'],
    );
    assert.ok(board.columns.every((column) => column.cards.length === 0));
    assert.ok(board.roster.includes('Architect Assistant'));
    assert.ok(board.roster.length >= 20);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('creates, updates, reorders, moves and deletes tasks with activity and feedback', () => {
  const { dir, file, store } = tempStore();
  try {
    const card = store.createTask({
      columnId: 'backlog',
      title: '  接入任务看板  ',
      description: '合并两个看板',
      priority: 'P1',
      assignee: 'Frontend Engineer',
      labels: ['v2', ' 集成 '],
      due: '2026-12-31',
    });
    assert.strictEqual(card.title, '接入任务看板');
    assert.strictEqual(card.priority, 'P1');
    assert.deepStrictEqual(card.labels, ['v2', ' 集成 ']);
    assert.strictEqual(store.snapshot().columns[0].cards[0].id, card.id);

    const second = store.createTask({ columnId: 'backlog', title: '第二张卡' });
    // New cards are inserted at the top of the column.
    assert.deepStrictEqual(
      store.snapshot().columns[0].cards.map((item) => item.title),
      ['第二张卡', '接入任务看板'],
    );

    // Same-column reorder keeps the card in place.
    store.updateTask(second.id, { position: 1 });
    assert.deepStrictEqual(
      store.snapshot().columns[0].cards.map((item) => item.title),
      ['接入任务看板', '第二张卡'],
    );

    const updated = store.updateTask(card.id, {
      description: '更新后的描述',
      priority: 'P0',
      assignee: 'Tech Lead',
      labels: ['v2'],
      due: '2027-01-02',
    });
    assert.strictEqual(updated.priority, 'P0');
    assert.strictEqual(updated.description, '更新后的描述');
    assert.deepStrictEqual(updated.labels, ['v2']);

    store.updateTask(card.id, { columnId: 'doing', position: 0 });
    const moved = store.snapshot();
    assert.strictEqual(moved.columns[0].cards.length, 1);
    assert.strictEqual(moved.columns[2].cards[0].id, card.id);
    const activity = moved.columns[2].cards[0].activity;
    assert.ok(activity.some((entry) => entry.text === '从「待办池 Backlog」移到「进行中 In Progress」'));
    const feedback = store.feedback(10);
    assert.ok(feedback.entries.some((entry) => entry.cardId === card.id && entry.from === '待办池 Backlog' && entry.to === '进行中 In Progress'));
    assert.strictEqual(feedback.total, 1);

    store.deleteTask(second.id);
    assert.strictEqual(store.snapshot().columns[0].cards.length, 0);
    assert.throws(() => store.deleteTask('missing'), /card not found/);
    assert.throws(() => store.createTask({ columnId: 'nope', title: 'x' }), /unknown columnId/);
    assert.throws(() => store.createTask({ columnId: 'backlog', title: '   ' }), /title required/);
    assert.throws(() => store.updateTask(card.id, { columnId: 'nope' }), /unknown columnId/);

    // A fresh store on the same file reads the persisted state.
    const reread = new TaskBoardStore(file).snapshot();
    assert.strictEqual(reread.columns[2].cards[0].id, card.id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('adds and deletes comments with length and target guards', () => {
  const { dir, store } = tempStore();
  try {
    const card = store.createTask({ columnId: 'todo', title: '评论测试' });
    const comment = store.addComment(card.id, '  第一条评论  ');
    assert.strictEqual(comment.text, '第一条评论');
    assert.strictEqual(comment.author, '测试用户');
    assert.strictEqual(store.snapshot().columns[1].cards[0].comments.length, 1);

    assert.throws(() => store.addComment(card.id, '   '), /text required/);
    assert.throws(() => store.addComment(card.id, 'x'.repeat(2001)), /text too long/);
    assert.throws(() => store.addComment('missing', 'hi'), /card not found/);

    store.deleteComment(card.id, comment.id);
    assert.strictEqual(store.snapshot().columns[1].cards[0].comments.length, 0);
    assert.throws(() => store.deleteComment(card.id, comment.id), /comment not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('manages columns and refuses to delete a non-empty column', () => {
  const { dir, store } = tempStore();
  try {
    const column = store.addColumn('  新列  ');
    assert.strictEqual(column.name, '新列');
    assert.strictEqual(store.snapshot().columns.length, 6);

    store.renameColumn(column.id, '改名后的列');
    assert.strictEqual(store.snapshot().columns[5].name, '改名后的列');
    assert.throws(() => store.renameColumn('missing', 'x'), /column not found/);
    assert.throws(() => store.addColumn('   '), /name required/);

    store.createTask({ columnId: column.id, title: '占位卡' });
    assert.throws(() => store.deleteColumn(column.id), /column not empty/);
    const emptyColumn = store.addColumn('空列');
    store.deleteColumn(emptyColumn.id);
    assert.strictEqual(store.snapshot().columns.length, 6);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('imports a board with validation, snapshot backup and normalization', () => {
  const { dir, store } = tempStore();
  try {
    store.createTask({ columnId: 'backlog', title: '将被替换' });
    const imported = {
      title: '导入的看板',
      roster: ['甲', '乙'],
      columns: [
        {
          id: 'c1',
          name: '第一列',
          cards: [
            { id: 'k1', title: '导入卡', priority: 'P9', labels: ['a'], comments: [{ text: 'c', author: 'x' }] },
          ],
        },
      ],
    };
    const result = store.importBoard(imported);
    assert.strictEqual(result.columns, 1);
    assert.strictEqual(result.cards, 1);
    assert.ok(fs.existsSync(path.join(dir, 'backups', result.backup)), 'import must write a backup snapshot');

    const board = store.snapshot();
    assert.strictEqual(board.title, '导入的看板');
    assert.deepStrictEqual(board.roster, ['甲', '乙']);
    assert.strictEqual(board.columns[0].cards[0].title, '导入卡');
    assert.strictEqual(board.columns[0].cards[0].priority, 'P2', 'unknown priority falls back to P2');
    assert.ok(board.columns[0].cards[0].activity);
    assert.ok(board.columns[0].cards[0].comments[0].id);

    assert.throws(() => store.importBoard({ columns: [] }), /invalid board: columns\[\] required/);
    assert.throws(() => store.importBoard({ columns: [{ id: 'a', name: 'A', cards: 'nope' }] }), /column shape invalid/);
    assert.ok(validateBoard(imported) === null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exports the board JSON and reads due buckets by local calendar day', () => {
  const { dir, store } = tempStore();
  try {
    store.createTask({ columnId: 'todo', title: '逾期卡', due: '2026-10-01' });
    store.createTask({ columnId: 'todo', title: '今日卡', due: '2026-10-03' });
    store.createTask({ columnId: 'todo', title: '未来卡', due: '2026-10-05' });
    store.createTask({ columnId: 'todo', title: '无日期' });

    const buckets = dueBuckets(store.snapshot(), new Date(2026, 9, 3, 15, 0, 0));
    assert.deepStrictEqual(buckets.overdue.map((card) => card.title), ['逾期卡']);
    assert.deepStrictEqual(buckets.dueToday.map((card) => card.title), ['今日卡']);

    const exported = JSON.parse(store.exportJson());
    assert.strictEqual(exported.columns[1].cards.length, 4);
    const seed = createSeedBoard('2026-01-01T00:00:00.000Z');
    assert.strictEqual(seed.updatedAt, '2026-01-01T00:00:00.000Z');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
