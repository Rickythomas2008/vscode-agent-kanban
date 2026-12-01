const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { renderContent, renderHtml } = require(path.join(__dirname, '..', 'out', 'render.js'));

function project(name, overrides = {}) {
  return {
    key: name.toLowerCase(),
    name,
    root: `D:\\projects\\${name}`,
    sessions: [],
    activeSessions: 0,
    runningSessions: 0,
    lastActivity: '',
    runs: [],
    ...overrides,
  };
}

function render(projects) {
  return renderHtml(
    {
      generatedAt: new Date().toISOString(),
      sessionStateRoot: '',
      memoryRoot: '',
      projectRoots: [],
      projects,
      recentRuns: [],
      warnings: [],
    },
    { nonce: 'test', cspSource: 'vscode-resource:' },
  );
}

test('Kanban board places project cards in source-backed status lanes', () => {
  const html = render([
    project('planned', { todos: { pending: 2, inProgress: 0, done: 0, blocked: 0, total: 2 } }),
    project('active', { activeSessions: 2, runningSessions: 1 }),
    project('blocked', {
      runningSessions: 1,
      todos: { pending: 0, inProgress: 1, done: 0, blocked: 1, total: 2 },
    }),
    project('done', {
      runningSessions: 1,
      todos: { pending: 0, inProgress: 0, done: 2, blocked: 0, total: 2 },
    }),
    project('untracked', { runs: [{ task: 'recent searchable task', summary: '', agent: '', outcome: 'success' }] }),
  ]);

  for (const [lane, name] of [
    ['pending', 'planned'],
    ['in-progress', 'active'],
    ['blocked', 'blocked'],
    ['done', 'done'],
    ['untracked', 'untracked'],
  ]) {
    const laneHtml = html.match(new RegExp(`<section class="lane" data-lane="${lane}"[\\s\\S]*?<\\/section>`));
    assert.ok(laneHtml, `${lane} lane must render`);
    assert.ok(laneHtml[0].includes(`>${name}</button>`), `${name} must appear in ${lane}`);
  }
  assert.strictEqual((html.match(/<article class="card"/g) || []).length, 5, 'every project appears once');
  assert.ok(html.includes('轻量 Kanban'));
  assert.ok(html.includes('只读'));
  assert.ok(html.includes('1 / 3 WIP'), 'WIP count reflects in-progress project cards');
  assert.ok(html.includes('recent searchable task'), 'search metadata includes recent execution records');
  const script = html.match(/<script nonce="test">([\s\S]*?)<\/script>/);
  assert.ok(script, 'dashboard script must render');
  assert.doesNotThrow(() => new Function(script[1]), 'dashboard script must be valid JavaScript');
});

test('Kanban board flags WIP over the default limit and renders empty lanes', () => {
  const html = render([
    project('one', { runningSessions: 1 }),
    project('two', { runningSessions: 1 }),
    project('three', { runningSessions: 1 }),
    project('four', { runningSessions: 1 }),
  ]);
  assert.ok(html.includes('data-wip-over="true"'));
  assert.ok(html.includes('class="wip over-limit"'));
  assert.ok(html.includes('4 / 3 WIP'));
  assert.ok(html.includes('data-lane="pending"'));
  assert.ok(html.includes('class="lane-empty muted">无项目</div>'));
});

test('projects only active in the last day stay out of the in-progress lane', () => {
  const html = render([project('idle', { activeSessions: 5 })]);
  const inProgress = html.match(/<section class="lane" data-lane="in-progress"[\s\S]*?<\/section>/);
  const untracked = html.match(/<section class="lane" data-lane="untracked"[\s\S]*?<\/section>/);
  assert.ok(inProgress && !inProgress[0].includes('>idle</button>'), 'idle project must not be in progress');
  assert.ok(untracked && untracked[0].includes('>idle</button>'), 'idle project without todos is untracked');
  assert.ok(html.includes('5 近 24h 活跃'), 'day-long activity is labelled as such');
  assert.ok(!html.includes('运行中'), 'no running badge without a running session');
});

test('project cards report aggregated todo sources and running sessions', () => {
  const html = render([
    project('agg', {
      runningSessions: 2,
      activeSessions: 4,
      todoSessions: 3,
      todoSource: 'session.db',
      todos: { pending: 6, inProgress: 1, done: 5, blocked: 0, total: 12 },
    }),
  ]);
  assert.ok(html.includes('2 运行中'));
  assert.ok(html.includes('4 近 24h 活跃'));
  assert.ok(html.includes('来源 session.db（3 个会话）'));
  assert.ok(html.includes('待办 6'));
  assert.ok(html.includes('完成 5'));
  assert.ok(html.includes('会话 0 · 运行中 2'), 'footer repeats the running session count');
});

test('Kanban board shows an empty state when no projects are found', () => {
  const html = render([]);
  assert.ok(html.includes('未发现项目'));
  assert.ok(!html.includes('class="lane"'));
});

test('a running project names the session that is executing', () => {
  const html = render([
    project('live', {
      runningSessions: 1,
      current: {
        sessionId: 'aaaaaaaa-1111-2222-3333-444444444444',
        title: '重构导出流程',
        cwd: 'D:\\projects\\live',
        updatedAt: new Date().toISOString(),
        attached: true,
      },
    }),
  ]);
  assert.ok(html.includes('正在执行'), 'running session title must be visible');
  assert.ok(html.includes('重构导出流程'));
  assert.ok(html.includes('1 运行中'));
});

test('renderContent splits the header summary from the board body for in-place refresh', () => {
  const content = renderContent({
    generatedAt: new Date().toISOString(),
    sessionStateRoot: '',
    memoryRoot: '',
    projectRoots: [],
    projects: [project('solo')],
    recentRuns: [],
    warnings: [],
  });
  assert.ok(content.summary.includes('个项目'), 'summary carries the header line');
  assert.ok(!content.summary.includes('<'), 'summary is plain text so the webview can set it directly');
  assert.ok(content.body.includes('data-lane='), 'body carries the board markup');
  assert.ok(!content.body.includes('<html'), 'body excludes the document shell');
  const shell = renderContent(undefined);
  assert.ok(shell.body.includes('正在扫描'));
});
