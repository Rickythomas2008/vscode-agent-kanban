const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const clientPath = path.join(root, 'media', 'dashboard-client.js');
const clientSource = fs.readFileSync(clientPath, 'utf8');

test('webview client is valid script and avoids APIs unavailable in VS Code webviews', () => {
  assert.doesNotThrow(() => new Function(clientSource), 'client script must parse');
  assert.ok(clientSource.includes('acquireVsCodeApi'));
  for (const type of [
    'taskCreate',
    'taskUpdate',
    'taskMove',
    'taskDelete',
    'commentAdd',
    'columnAdd',
    'boardImport',
    'boardExport',
    'boardSchedule',
    'ghIssues',
    'addProjectTask',
  ]) {
    assert.ok(clientSource.includes(type), `client must handle ${type}`);
  }
  for (const marker of ['t-schedule-run', 't-schedule-info', 'orderedColumnCards', 't-queue', 'updateScheduleInfo']) {
    assert.ok(clientSource.includes(marker), `client must include ${marker}`);
  }
  assert.ok(!/\b(alert|confirm|prompt)\(/.test(clientSource), 'webviews do not support alert/confirm/prompt');
  assert.ok(!/\bfetch\(/.test(clientSource), 'client must use postMessage instead of fetch');
  assert.ok(!/\bEventSource\b/.test(clientSource), 'client must not open SSE connections');
});

test('merged dashboard keeps the team view and the task board side by side', () => {
  const { renderHtml } = require(path.join(root, 'out', 'render.js'));
  const html = renderHtml(
    {
      generatedAt: new Date().toISOString(),
      sessionStateRoot: '',
      memoryRoot: '',
      projectRoots: [],
      projects: [],
      recentRuns: [],
      liveTodos: [],
      warnings: [],
    },
    { nonce: 'merge', cspSource: 'vscode-resource:' },
  );
  for (const marker of [
    'id="team-toggle"',
    'id="team-view"',
    'data-tab="progress"',
    'data-tab="tasks"',
    'id="view-tasks"',
    'id="t-schedule-run"',
    'id="t-schedule-info"',
  ]) {
    assert.ok(html.includes(marker), `merged dashboard must keep ${marker}`);
  }
  const script = html.match(/<script nonce="merge">([\s\S]*?)<\/script>/);
  assert.ok(script && script[1].includes('applyTeamView'), 'team toggle logic must ship in the client');
  assert.ok(script[1].includes('.pane-body'), 'split pane scroll retention must ship in the client');
  assert.ok(script[1].includes('acquireVsCodeApi'));
});

test('merged dashboard renders the read-only team task board zone next to the editable board tab', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { renderHtml } = require(path.join(root, 'out', 'render.js'));
  const { collectTeam } = require(path.join(root, 'out', 'core', 'team.js'));
  const { createSeedBoard } = require(path.join(root, 'out', 'core', 'taskBoardStore.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-merged-'));
  try {
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, 'board.json'),
      JSON.stringify({
        title: '团队任务看板',
        columns: [
          { id: 'backlog', name: '待办池', cards: [{ id: 'bc1', title: '只读卡', priority: 'P0', assignee: 'Agent A', labels: ['v2'], due: '' }] },
        ],
      }),
      'utf8',
    );
    const team = collectTeam(dir, [], { taskBoardPath: dataDir });
    assert.strictEqual(team.taskBoard.available, true, 'team snapshot must carry the read-only board');
    const html = renderHtml(
      {
        generatedAt: new Date().toISOString(),
        sessionStateRoot: '',
        memoryRoot: '',
        projectRoots: [],
        projects: [],
        recentRuns: [],
        liveTodos: [],
        team,
        warnings: [],
      },
      { nonce: 'both', cspSource: 'vscode-resource:', board: createSeedBoard(new Date().toISOString()), feedback: [] },
    );
    assert.ok(html.includes('data-zone="board"'), 'team view keeps the read-only task board zone');
    assert.ok(html.includes('data-card="bc1"'), 'read-only board card renders');
    assert.ok(html.includes('id="view-tasks"') && html.includes('data-tab="tasks"'), 'editable task board tab still renders');
    const script = html.match(/<script nonce="both">([\s\S]*?)<\/script>/);
    assert.ok(script);
    assert.doesNotThrow(() => new Function(script[1]), 'combined page script must parse');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rendered dashboard embeds the task board and a parseable client script', () => {
  const { renderHtml } = require(path.join(root, 'out', 'render.js'));
  const { createSeedBoard } = require(path.join(root, 'out', 'core', 'taskBoardStore.js'));
  const board = createSeedBoard('2026-12-28T00:00:00.000Z');
  board.columns[0].cards.push({
    id: 'k1',
    title: '</script><b>注入尝试</b>',
    description: '',
    priority: 'P2',
    assignee: '',
    labels: [],
    due: '',
    comments: [],
    activity: [],
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
  });

  const html = renderHtml(undefined, {
    nonce: 'test',
    cspSource: 'vscode-resource:',
    board,
    feedback: [],
  });

  assert.ok(html.includes('id="view-tasks"'), 'task board view must render');
  assert.ok(html.includes('id="t-board"'), 'task board container must render');
  assert.ok(html.includes('data-tab="progress"') && html.includes('data-tab="tasks"'), 'view tabs must render');
  assert.ok(!html.includes('</script><b>注入尝试</b>'), 'embedded board JSON must not break out of the script tag');

  const script = html.match(/<script nonce="test">([\s\S]*?)<\/script>/);
  assert.ok(script, 'inline client script must render');
  assert.ok(script[1].includes('"title":"团队任务看板"'), 'initial board must be embedded');
  assert.doesNotThrow(() => new Function(script[1]), 'embedded script must parse');
});

test('progress board renders the add-to-task-board action for project cards', () => {
  const { renderHtml } = require(path.join(root, 'out', 'render.js'));
  const html = renderHtml(
    {
      generatedAt: new Date().toISOString(),
      sessionStateRoot: '',
      memoryRoot: '',
      projectRoots: [],
      projects: [
        {
          key: 'demo',
          name: 'demo',
          root: 'C:\\projects\\demo',
          sessions: [],
          activeSessions: 0,
          runningSessions: 0,
          lastActivity: '',
          runs: [],
        },
      ],
      recentRuns: [],
      warnings: [],
    },
    { nonce: 'test', cspSource: 'vscode-resource:' },
  );
  assert.ok(html.includes('data-action="add-project-task"'));
  assert.ok(html.includes('＋ 加入任务看板'));
  assert.ok(!html.includes('运行中'), 'idle project must not render a running label');
});

test('client opens on the task board tab', () => {
  assert.ok(clientSource.includes("tab: 'tasks'"), 'initial tab state must be the task board');
  assert.ok(clientSource.includes('setTab(state.tab)'), 'init must apply the default tab');
  assert.ok(
    /if \(state\.tab === 'progress'\) filter\.focus\(\)/.test(clientSource),
    'init must not focus the hidden project filter while the task board is the default view',
  );
});
