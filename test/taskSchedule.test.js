const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const outDir = path.join(__dirname, '..', 'out');
const { TaskBoardStore } = require(path.join(outDir, 'core', 'taskBoardStore.js'));
const {
  computeSchedulePlan,
  cardFirstEnteredAt,
  compareFifo,
  measureTaskHours,
} = require(path.join(outDir, 'core', 'taskSchedule.js'));

function act(type, at, extra = {}) {
  return { id: `${type}-${at}`, type, text: type, author: 'Test', at, ...extra };
}

function card(overrides = {}) {
  return {
    id: 'card',
    title: 'card',
    description: '',
    priority: 'P2',
    assignee: '',
    labels: [],
    due: '',
    comments: [],
    activity: [],
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
    ...overrides,
  };
}

function boardWith({ roster = ['Agent A', 'Agent B'], backlog = [], todo = [], doing = [], review = [], done = [] }) {
  return {
    title: '团队任务看板',
    updatedAt: '2026-12-29T12:00:00.000Z',
    roster,
    columns: [
      { id: 'backlog', name: '待办池 Backlog', cards: backlog },
      { id: 'todo', name: '本周待办 To Do', cards: todo },
      { id: 'doing', name: '进行中 In Progress', cards: doing },
      { id: 'review', name: '评审 / 验收 Review', cards: review },
      { id: 'done', name: '已完成 Done', cards: done },
    ],
  };
}

function tempStore(board) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-schedule-'));
  const file = path.join(dir, 'board.json');
  if (board) fs.writeFileSync(file, JSON.stringify(board, null, 2), 'utf8');
  return { dir, file, store: new TaskBoardStore(file, { author: '测试用户' }) };
}

test('待办池 queue is FIFO by first-entry timestamp (oldest first)', () => {
  const backlog = [
    card({ id: 'new', title: '最新', createdAt: '2026-12-29T12:00:00.000Z' }),
    card({ id: 'old', title: '最老', createdAt: '2026-12-28T08:00:00.000Z' }),
    card({ id: 'mid', title: '中间', createdAt: '2026-12-29T01:00:00.000Z' }),
  ];
  const plan = computeSchedulePlan(boardWith({ backlog }), {
    now: new Date(2026, 11, 29, 12, 0, 0),
    teamConcurrency: 0,
    weekHours: 1,
    defaultTaskHours: 8,
  });
  assert.deepStrictEqual(plan.queue.map((entry) => entry.id), ['old', 'mid', 'new']);
  assert.deepStrictEqual(plan.queue.map((entry) => entry.position), [1, 2, 3]);
  assert.deepStrictEqual(backlog.slice().sort(compareFifo).map((entry) => entry.id), ['old', 'mid', 'new']);
  assert.strictEqual(compareFifo(backlog[0], backlog[1]) > 0, true, 'newer card sorts after older card');
  assert.ok(cardFirstEnteredAt(backlog[1]) < cardFirstEnteredAt(backlog[2]));
});

test('weekly capacity uses history duration average and 24×7 hours; falls back to defaults', () => {
  const review = [
    card({
      id: 'r1',
      createdAt: '2026-12-29T07:00:00.000Z',
      activity: [
        act('claim', '2026-12-29T08:00:00.000Z'),
        act('execute', '2026-12-29T10:00:00.000Z'),
      ],
    }),
    card({
      id: 'r2',
      createdAt: '2026-12-29T07:00:00.000Z',
      activity: [
        act('claim', '2026-12-29T08:00:00.000Z'),
        act('execute', '2026-12-29T14:00:00.000Z'),
      ],
    }),
  ];
  const history = computeSchedulePlan(boardWith({ review }), {
    now: new Date(2026, 11, 29, 16, 0, 0),
    agentConcurrency: 1,
    teamConcurrency: 2,
    weekHours: 24,
  });
  assert.strictEqual(history.duration.samples, 2);
  assert.strictEqual(history.duration.source, 'history');
  assert.strictEqual(history.duration.averageHours, 4);
  assert.strictEqual(history.effectiveConcurrency, 2);
  assert.strictEqual(history.weeklyCapacity, 12, 'floor(2 × 24h ÷ 4h)');
  assert.strictEqual(history.used.review, 2);
  assert.strictEqual(history.freeSlots, 10);

  const defaults = computeSchedulePlan(boardWith({ roster: Array.from({ length: 30 }, (_, i) => `Member ${i}`) }), {
    now: new Date(2026, 11, 29, 16, 0, 0),
  });
  assert.strictEqual(defaults.duration.source, 'default');
  assert.strictEqual(defaults.duration.averageHours, 8);
  assert.strictEqual(defaults.weekHours, 168);
  assert.strictEqual(defaults.effectiveConcurrency, 4, 'team 3+1 slots cap the 30 members');
  assert.strictEqual(defaults.weeklyCapacity, 84, 'floor(4 × 168h ÷ 8h)');
  assert.ok(defaults.warnings.some((warning) => warning.includes('默认单任务')));

  assert.strictEqual(measureTaskHours(review[0]), 2);
  assert.strictEqual(measureTaskHours(review[1]), 6);
  assert.strictEqual(measureTaskHours(card({ id: 'open' }), 'doing'), undefined);
});

test('scheduleWeek fills 本周待办 from the oldest 待办池 card first and is idempotent', () => {
  const board = boardWith({
    backlog: [
      card({ id: 'b-new', createdAt: '2026-12-29T09:00:00.000Z' }),
      card({ id: 'b-old', createdAt: '2026-12-27T09:00:00.000Z' }),
      card({ id: 'b-mid', createdAt: '2026-12-28T09:00:00.000Z' }),
    ],
    todo: [card({ id: 'claimed', assignee: 'Agent A', createdAt: '2026-12-26T09:00:00.000Z' })],
  });
  const options = {
    now: new Date(2026, 11, 29, 12, 30, 0),
    agentConcurrency: 1,
    teamConcurrency: 2,
    weekHours: 8,
    defaultTaskHours: 8,
  };
  const { dir, store } = tempStore(board);
  try {
    const first = store.scheduleWeek(options);
    assert.strictEqual(first.plan.weeklyCapacity, 2, 'min(2, 2 × 1) × 8h ÷ 8h');
    assert.strictEqual(first.plan.used.claimedTodo, 1);
    assert.strictEqual(first.plan.freeSlots, 1);
    assert.deepStrictEqual(first.plan.toSchedule, ['b-old']);
    assert.deepStrictEqual(first.movedIn, ['b-old']);
    assert.deepStrictEqual(first.movedOut, []);
    assert.strictEqual(first.changed, true);

    const after = store.snapshot();
    const todoIds = after.columns[1].cards.map((entry) => entry.id);
    assert.deepStrictEqual(todoIds, ['claimed', 'b-old']);
    const backlogIds = after.columns[0].cards.map((entry) => entry.id);
    assert.deepStrictEqual(backlogIds, ['b-mid', 'b-new'], '待办池 stays in FIFO order after promotion');
    const moved = after.columns[1].cards.find((entry) => entry.id === 'b-old');
    assert.ok(moved.activity.some((entry) => entry.type === 'schedule'), 'promotion is recorded as schedule activity');

    const second = store.scheduleWeek(options);
    assert.strictEqual(second.changed, false, 'a second run must not move anything');
    assert.deepStrictEqual(second.movedIn, []);
    assert.deepStrictEqual(second.movedOut, []);
    assert.deepStrictEqual(
      store.snapshot().columns[1].cards.map((entry) => entry.id),
      ['claimed', 'b-old'],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scheduleWeek demotes excess unassigned 本周待办 cards (newest first) and keeps claimed ones', () => {
  const board = boardWith({
    backlog: [card({ id: 'b1', createdAt: '2026-12-27T00:00:00.000Z' })],
    todo: [
      card({ id: 'claimed', assignee: 'Agent B', createdAt: '2026-12-25T00:00:00.000Z' }),
      card({ id: 'keep', createdAt: '2026-12-26T00:00:00.000Z' }),
      card({ id: 'over-1', createdAt: '2026-12-28T00:00:00.000Z' }),
      card({ id: 'over-2', createdAt: '2026-12-29T00:00:00.000Z' }),
    ],
  });
  const { dir, store } = tempStore(board);
  try {
    const result = store.scheduleWeek({
      now: new Date(2026, 11, 29, 12, 0, 0),
      agentConcurrency: 1,
      teamConcurrency: 2,
      weekHours: 8,
      defaultTaskHours: 8,
    });
    assert.strictEqual(result.plan.weeklyCapacity, 2);
    assert.strictEqual(result.plan.used.claimedTodo, 1);
    assert.strictEqual(result.plan.used.unclaimedTodo, 3);
    assert.strictEqual(result.plan.freeSlots, 1);
    assert.deepStrictEqual(result.plan.toDemote, ['over-2', 'over-1']);
    assert.deepStrictEqual(result.movedOut, ['over-2', 'over-1']);
    assert.deepStrictEqual(result.movedIn, []);

    const after = store.snapshot();
    assert.deepStrictEqual(after.columns[1].cards.map((entry) => entry.id), ['claimed', 'keep']);
    const backlog = after.columns[0].cards.map((entry) => entry.id);
    assert.strictEqual(backlog.length, 3);
    assert.ok(backlog.includes('b1') && backlog.includes('over-1') && backlog.includes('over-2'));
    const demoted = after.columns[0].cards.find((entry) => entry.id === 'over-2');
    assert.ok(demoted.activity.some((entry) => entry.type === 'schedule'), 'demotion is recorded as schedule activity');
    const sorted = backlog.map((id) => after.columns[0].cards.find((entry) => entry.id === id).createdAt);
    assert.deepStrictEqual(sorted, [...sorted].sort(), 'backlog cards sorted by createdAt ascending');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('done tasks accepted in the current week consume weekly capacity; older ones do not', () => {
  const currentWeekAccept = new Date(2026, 11, 28, 14, 0, 0).toISOString();
  const previousWeekAccept = new Date(2026, 11, 27, 14, 0, 0).toISOString();
  const now = new Date(2026, 11, 29, 12, 0, 0);

  const fresh = computeSchedulePlan(
    boardWith({
      roster: ['Agent A'],
      backlog: [card({ id: 'b1', createdAt: '2026-12-28T00:00:00.000Z' })],
      done: [
        card({
          id: 'done-now',
          assignee: 'Agent A',
          activity: [
            act('claim', new Date(2026, 11, 28, 12, 0, 0).toISOString()),
            act('accept', currentWeekAccept),
          ],
          updatedAt: currentWeekAccept,
        }),
      ],
    }),
    { now, agentConcurrency: 1, teamConcurrency: 1, weekHours: 2, defaultTaskHours: 8 },
  );
  assert.strictEqual(fresh.weeklyCapacity, 1, 'floor(1 × 2h ÷ 2h history mean)');
  assert.strictEqual(fresh.used.doneThisWeek, 1);
  assert.strictEqual(fresh.freeSlots, 0);
  assert.deepStrictEqual(fresh.toSchedule, [], 'weekly capacity is already used by a task done this week');

  const stale = computeSchedulePlan(
    boardWith({
      roster: ['Agent A'],
      backlog: [card({ id: 'b1', createdAt: '2026-12-28T00:00:00.000Z' })],
      done: [
        card({
          id: 'done-old',
          assignee: 'Agent A',
          activity: [
            act('claim', new Date(2026, 11, 27, 12, 0, 0).toISOString()),
            act('accept', previousWeekAccept),
          ],
          updatedAt: previousWeekAccept,
        }),
      ],
    }),
    { now, agentConcurrency: 1, teamConcurrency: 1, weekHours: 2, defaultTaskHours: 8 },
  );
  assert.strictEqual(stale.used.doneThisWeek, 0);
  assert.strictEqual(stale.freeSlots, 1);
  assert.deepStrictEqual(stale.toSchedule, ['b1']);
});
