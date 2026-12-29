const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const { collectTaskBoard, resolveTaskBoardLocation } = require(path.join(root, 'out', 'core', 'taskBoard.js'));
const { collectTeam } = require(path.join(root, 'out', 'core', 'team.js'));
const { renderHtml } = require(path.join(root, 'out', 'render.js'));

function dayString(offsetDays) {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offsetDays);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function makeBoardFixture() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-board-'));
  const dataDir = path.join(repo, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const board = {
    title: '团队任务看板',
    updatedAt: new Date().toISOString(),
    roster: ['Agent A', 'FreeCAD Cooling Designer'],
    columns: [
      {
        id: 'backlog',
        name: '待办池 Backlog',
        cards: [
          {
            id: 'c1',
            title: 'overdue task',
            description: 'late card',
            priority: 'P0',
            assignee: 'Agent A',
            labels: ['v2'],
            due: dayString(-1),
            comments: [{ id: 'cm1', author: 'Product Manager', text: 'need fix', at: '2026-12-21T01:00:00.000Z' }],
            activity: [{ id: 'a1', type: 'move', text: '从「待办池 Backlog」移到「进行中 In Progress」', author: '本机用户', at: '2026-12-21T02:00:00.000Z' }],
          },
          { id: 'c2', title: 'today task', priority: 'P1', assignee: 'Agent A', due: dayString(0), labels: [] },
          { id: 'c4', title: 'unassigned task', priority: 'P3', assignee: '', labels: ['UX'], due: dayString(4) },
          { id: 'c5', title: 'alias task', priority: 'P2', assignee: 'FreeCAD Cooling Designer', labels: [], due: dayString(20) },
        ],
      },
      {
        id: 'done',
        name: '已完成 Done',
        cards: [{ id: 'c3', title: 'done task', priority: 'P2', assignee: 'Agent A', due: dayString(-2), labels: [] }],
      },
    ],
  };
  fs.writeFileSync(path.join(dataDir, 'board.json'), JSON.stringify(board, null, 2));
  fs.writeFileSync(
    path.join(dataDir, 'team-feedback.jsonl'),
    [
      JSON.stringify({ at: '2026-12-21T01:30:00.000Z', author: '本机用户', cardId: 'c1', title: 'overdue task', from: '待办池 Backlog', to: '进行中 In Progress' }),
      JSON.stringify({ at: '2026-12-21T02:30:00.000Z', author: '本机用户', cardId: 'c2', title: 'today task', from: '待办池 Backlog', to: '评审 / 验收 Review' }),
    ].join('\n') + '\n',
  );
  return { repo, dataDir };
}

test('task board snapshot reads columns, priorities, due buckets, feedback and feed', () => {
  const { repo, dataDir } = makeBoardFixture();
  assert.equal(resolveTaskBoardLocation(repo)?.boardPath, path.join(dataDir, 'board.json'));
  assert.equal(resolveTaskBoardLocation(dataDir)?.boardPath, path.join(dataDir, 'board.json'));
  assert.equal(resolveTaskBoardLocation(path.join(dataDir, 'board.json'))?.boardPath, path.join(dataDir, 'board.json'));

  const board = collectTaskBoard({ input: repo });
  assert.equal(board.available, true);
  assert.equal(board.title, '团队任务看板');
  assert.equal(board.columns.length, 2);
  assert.equal(board.columns[1].done, true);
  assert.equal(board.counts.cards, 5);
  assert.equal(board.counts.open, 4);
  assert.equal(board.counts.done, 1);
  assert.equal(board.counts.overdue, 1);
  assert.equal(board.counts.dueToday, 1);
  assert.equal(board.counts.unassigned, 1);
  assert.equal(board.counts.comments, 1);
  assert.equal(board.counts.feedback, 2);
  assert.deepEqual(board.priorities, { P0: 1, P1: 1, P2: 2, P3: 1 });
  assert.deepEqual(board.dueBuckets.overdue.map((card) => card.id), ['c1']);
  assert.deepEqual(board.dueBuckets.today.map((card) => card.id), ['c2']);
  assert.deepEqual(board.dueBuckets.soon.map((card) => card.id), ['c4']);
  assert.equal(board.dueBuckets.overdue[0].dueState, 'overdue');
  assert.equal(board.dueBuckets.overdue[0].lastMove, '从「待办池 Backlog」移到「进行中 In Progress」');
  const agentA = board.assignees.find((row) => row.assignee === 'Agent A');
  assert.deepEqual({ total: agentA.total, open: agentA.open, done: agentA.done, overdue: agentA.overdue }, { total: 3, open: 2, done: 1, overdue: 1 });
  assert.equal(board.feedbackTotal, 2);
  assert.equal(board.feedback[1].to, '评审 / 验收 Review');
  assert.equal(board.feed[0].type, 'move');
  assert.equal(board.feed[0].cardTitle, 'overdue task');
  assert.equal(board.labels.length, 2);
  assert.ok(board.labels.some((label) => label.label === 'v2' && label.count === 1));
  assert.ok(board.labels.some((label) => label.label === 'UX' && label.count === 1));
  fs.rmSync(repo, { recursive: true, force: true });
});

test('task board degrades with warnings when missing or invalid', () => {
  const empty = collectTaskBoard({ input: 'Z:\\does-not-exist\\team-task-dashboard' });
  assert.equal(empty.available, false);
  assert.ok(empty.warnings.some((warning) => warning.includes('未找到团队任务看板数据')));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-board-bad-'));
  fs.writeFileSync(path.join(dir, 'board.json'), '{not json');
  const bad = collectTaskBoard({ input: dir });
  assert.equal(bad.available, false);
  assert.ok(bad.warnings.some((warning) => warning.includes('无法读取任务看板')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('team snapshot matches board assignees to agents and groups', () => {
  const { repo, dataDir } = makeBoardFixture();
  const memoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-team-board-'));
  for (const [slug, name, domains] of [
    ['agent-a', 'Agent A', 'software'],
    ['freecad-cad-designer', 'FreeCAD CAD Designer', 'freecad'],
  ]) {
    fs.mkdirSync(path.join(memoryRoot, 'agents', slug), { recursive: true });
    fs.writeFileSync(path.join(memoryRoot, 'agents', slug, 'profile.md'), `---\nname: ${name}\ndomains: [${domains}]\nskills: []\nstatus: active\n---\n`);
  }
  const team = collectTeam(memoryRoot, [], { taskBoardPath: dataDir });
  assert.equal(team.taskBoard.available, true);
  const agentA = team.agents.find((row) => row.agent === 'agent-a');
  assert.equal(agentA.boardCards, 3);
  assert.equal(agentA.boardOpen, 2);
  assert.equal(agentA.boardOverdue, 1);
  const freecad = team.agents.find((row) => row.agent === 'freecad-cad-designer');
  assert.equal(freecad.boardCards, 1);
  assert.equal(team.taskBoard.assignees.find((row) => row.assignee === 'FreeCAD Cooling Designer').agent, 'freecad-cad-designer');
  const software = team.groups.find((group) => group.id === 'software');
  assert.equal(software.counts.boardOpen, 2);
  assert.equal(software.counts.boardOverdue, 1);

  const html = renderHtml({
    generatedAt: new Date().toISOString(),
    sessionStateRoot: '', memoryRoot, projectRoots: [], projects: [], recentRuns: [], liveTodos: [], team, warnings: [],
  }, { nonce: 'board-test', cspSource: 'vscode-resource:' });
  assert.ok(html.includes('data-zone="board"'));
  assert.ok(html.includes('任务看板（Team Task Dashboard）'));
  assert.ok(html.includes('data-card="c1"'));
  assert.ok(html.includes('overdue task'));
  assert.ok(html.includes('未指派'));
  assert.ok(html.includes('手动调整回传'));
  assert.ok(html.includes('团队任务看板'));
  const script = html.match(/<script nonce="board-test">([\s\S]*?)<\/script>/);
  assert.doesNotThrow(() => new Function(script[1]), 'board markup must keep the script valid');
  fs.rmSync(memoryRoot, { recursive: true, force: true });
  fs.rmSync(repo, { recursive: true, force: true });
});

test('cli --team --board includes the task board snapshot', () => {
  const { repo, dataDir } = makeBoardFixture();
  const memoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-team-cli-board-'));
  const out = execFileSync(process.execPath, [path.join(root, 'out', 'cli.js'), '--team', '--memory', memoryRoot, '--board', dataDir], {
    encoding: 'utf8', cwd: root, timeout: 60000,
  });
  const team = JSON.parse(out);
  assert.equal(team.taskBoard.available, true);
  assert.equal(team.taskBoard.counts.cards, 5);
  assert.equal(team.taskBoard.counts.overdue, 1);
  fs.rmSync(memoryRoot, { recursive: true, force: true });
  fs.rmSync(repo, { recursive: true, force: true });
});
