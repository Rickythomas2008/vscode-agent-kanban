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
    'ghIssues',
    'addProjectTask',
  ]) {
    assert.ok(clientSource.includes(type), `client must handle ${type}`);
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
  for (const marker of ['id="team-toggle"', 'id="team-view"', 'data-tab="progress"', 'data-tab="tasks"', 'id="view-tasks"']) {
    assert.ok(html.includes(marker), `merged dashboard must keep ${marker}`);
  }
  const script = html.match(/<script nonce="merge">([\s\S]*?)<\/script>/);
  assert.ok(script && script[1].includes('applyTeamView'), 'team toggle logic must ship in the client');
  assert.ok(script[1].includes('.pane-body'), 'split pane scroll retention must ship in the client');
  assert.ok(script[1].includes('acquireVsCodeApi'));
});

test('rendered dashboard embeds the task board and a parseable client script', () => {
  const { renderHtml } = require(path.join(root, 'out', 'render.js'));
  const { createSeedBoard } = require(path.join(root, 'out', 'core', 'taskBoard.js'));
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
