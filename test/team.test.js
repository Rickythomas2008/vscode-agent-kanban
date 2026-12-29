const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..');
const { collectTeam } = require(path.join(root, 'out', 'core', 'team.js'));
const { renderHtml } = require(path.join(root, 'out', 'render.js'));

function makeTeamFixture() {
  const memoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-team-'));
  fs.mkdirSync(path.join(memoryRoot, 'tickets'), { recursive: true });
  fs.mkdirSync(path.join(memoryRoot, 'graph'), { recursive: true });
  fs.mkdirSync(path.join(memoryRoot, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(memoryRoot, 'agents', 'agent-a', 'runs', 'r1'), { recursive: true });
  fs.mkdirSync(path.join(memoryRoot, 'l1', 'atoms'), { recursive: true });
  fs.writeFileSync(path.join(memoryRoot, 'l1', 'atoms', 'atom-1.md'), '---\nid: atom:1\n---\n');
  fs.writeFileSync(path.join(memoryRoot, 'agents', 'agent-a', 'profile.md'), [
    '---',
    'name: Agent A',
    'domains: [software]',
    'skills: [agile-delivery, code-review]',
    'status: active',
    '---',
    '',
    '# Agent A',
  ].join('\n'));
  fs.writeFileSync(path.join(memoryRoot, 'agents', 'agent-a', 'runs', 'r1', 'run.json'), JSON.stringify({
    agent: 'agent-a', task: 'recent closeout', slug: 'r1', outcome: 'success', created: '2026-12-21', summary: '',
  }));
  fs.writeFileSync(path.join(memoryRoot, 'graph', 'graph.json'), JSON.stringify({
    nodes: [
      { id: 'atom:1', attributes: { layer: 'L1', type: 'decision' } },
      { id: 'run:1', attributes: { type: 'run' } },
    ],
    links: [{ source: 'atom:1', target: 'run:1', relation: 'derived_from' }],
  }));
  fs.writeFileSync(path.join(memoryRoot, 'assets', 'registry.md'), '| Name | Type |\n|---|---|\n| a | tool |\n');
  const db = new DatabaseSync(path.join(memoryRoot, 'tickets', 'tickets.db'));
  db.exec(`
    CREATE TABLE tickets (id TEXT PRIMARY KEY, thread_id TEXT, title TEXT, mandate_json TEXT, strength TEXT, lifecycle TEXT, dir TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE assignments (id TEXT PRIMARY KEY, ticket_id TEXT, executor TEXT, state TEXT, delivery TEXT, slot INTEGER, started_at TEXT, ended_at TEXT, created_at TEXT);
    CREATE TABLE reports (id TEXT PRIMARY KEY, ticket_id TEXT, assignment_id TEXT, state TEXT, body TEXT, human_action TEXT, created_at TEXT);
    CREATE TABLE inputs (id TEXT PRIMARY KEY, ticket_id TEXT, kind TEXT, body TEXT, created_at TEXT);
    CREATE TABLE ticket_deps (ticket_id TEXT, depends_on TEXT, created_at TEXT);
  `);
  const insertTicket = db.prepare('INSERT INTO tickets VALUES (?,?,?,?,?,?,?,?,?)');
  const insertAsg = db.prepare('INSERT INTO assignments VALUES (?,?,?,?,?,?,?,?,?)');
  const insertReport = db.prepare('INSERT INTO reports VALUES (?,?,?,?,?,?,?)');
  insertTicket.run('tkt-review', 'thr', 'review me', '{}', 'explicit', 'open', '', '2026-12-21T01:00:00', '2026-12-21T01:00:00');
  insertTicket.run('tkt-answer', 'thr', 'needs answer', '{}', 'explicit', 'open', '', '2026-12-21T02:00:00', '2026-12-21T02:00:00');
  insertTicket.run('tkt-done', 'thr', 'finished task', '{}', 'explicit', 'ended', '', '2026-12-20T01:00:00', '2026-12-20T02:00:00');
  insertAsg.run('asg-1', 'tkt-review', 'agent-a', 'running', 'delivered', 1, '2026-12-21T01:01:00', null, '2026-12-21T01:01:00');
  insertAsg.run('asg-2', 'tkt-answer', 'agent-b', 'running', 'delivered', 2, '2026-12-21T02:01:00', null, '2026-12-21T02:01:00');
  insertReport.run('rep-1', 'tkt-review', 'asg-1', 'ready', 'verify: ok', null, '2026-12-21T01:05:00');
  insertReport.run('rep-2', 'tkt-answer', 'asg-2', 'blocked', 'need decision', 'choose A or B', '2026-12-21T02:05:00');
  insertReport.run('rep-3', 'tkt-done', null, 'ready', 'verify: done', 'confirm?', '2026-12-20T01:30:00');
  db.prepare('INSERT INTO ticket_deps VALUES (?,?,?)').run('tkt-answer', 'tkt-review', '2026-12-21T02:00:00');
  db.close();
  return memoryRoot;
}

test('team snapshot reads tickets, slots, pending decisions, agents and graph read-only', () => {
  const memoryRoot = makeTeamFixture();
  const team = collectTeam(memoryRoot);
  assert.equal(team.available, true);
  const byId = Object.fromEntries(team.tickets.map((ticket) => [ticket.id, ticket]));
  assert.equal(byId['tkt-review'].phase, 'human/awaiting-review');
  assert.equal(byId['tkt-answer'].phase, 'human/awaiting-answer');
  assert.equal(byId['tkt-done'].phase, 'ended');
  assert.deepEqual(byId['tkt-answer'].dependencies, ['tkt-review']);
  assert.equal(team.slots.busy.length, 2);
  assert.deepEqual(team.slots.free, [3]);
  assert.ok(team.pending.some((row) => row.ticket === 'tkt-answer' && row.humanAction === 'choose A or B'));
  assert.ok(team.agents.some((row) => row.agent === 'agent-a' && row.recent.length === 1));
  const software = team.groups.find((group) => group.id === 'software');
  assert.ok(software, 'domain software group must exist');
  assert.ok(software.agents.some((agent) => agent.agent === 'agent-a' && agent.name === 'Agent A'));
  assert.equal(software.counts.review, 1);
  const ungrouped = team.groups.find((group) => group.id === 'ungrouped');
  assert.ok(ungrouped, 'agents without a profile must fall back to 未登记成员');
  assert.ok(ungrouped.agents.some((agent) => agent.agent === 'agent-b'));
  assert.equal(team.assets.l1, 1);
  assert.equal(team.assets.registry, 1);
  assert.equal(team.assets.registryByType.tool, 1);
  assert.ok(team.recentRuns.length >= 1);
  assert.equal(team.graph.derivedFrom, 1);
  assert.equal(team.graph.atoms, 1);
  assert.equal(team.metrics.finishedTickets, 1);
  assert.equal(team.metrics.sampleSufficient, false);
  assert.equal(team.metrics.interruptionsPerFinishedTask, null);
  fs.rmSync(memoryRoot, { recursive: true, force: true });
});

test('running sessions fill the team working lane with clickable cards', () => {
  const memoryRoot = makeTeamFixture();
  const sessions = [
    { id: '11111111-1111-4111-8111-111111111111', title: 'working on feature', project: 'proj-x', root: 'D:\\proj-x', updatedAt: new Date().toISOString(), attached: true },
    { id: '22222222-2222-4222-8222-222222222222', title: 'quiet resume', project: 'proj-y', root: 'D:\\proj-y', updatedAt: new Date().toISOString(), attached: false },
  ];
  const team = collectTeam(memoryRoot, sessions);
  assert.equal(team.runningSessions.length, 2);
  const html = renderHtml({
    generatedAt: new Date().toISOString(),
    sessionStateRoot: '', memoryRoot, projectRoots: [],
    projects: [], recentRuns: [], liveTodos: [], team, warnings: [],
  }, { nonce: 'team-session', cspSource: 'vscode-resource:' });
  assert.ok(html.includes('data-session="11111111-1111-4111-8111-111111111111"'));
  assert.ok(html.includes('data-action="open-session"'));
  assert.ok(html.includes('working on feature'));
  assert.ok(html.includes('proj-y'));
  assert.ok(html.includes('含 2 个运行中会话'));
  assert.ok(html.includes('运行中会话'));
  const lane = html.match(/<div class="team-lane" data-phase="working">[\s\S]*?<\/h4>/);
  assert.ok(lane, 'working lane must render');
  assert.ok(lane[0].includes('>2<'), 'working lane count must include running sessions');
  fs.rmSync(memoryRoot, { recursive: true, force: true });
});

test('team snapshot degrades with a warning when the ticket database is missing', () => {
  const memoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-team-empty-'));
  const team = collectTeam(memoryRoot);
  assert.equal(team.available, false);
  assert.ok(team.warnings.some((warning) => warning.includes('tickets.db')));
  assert.deepEqual(team.tickets, []);
  fs.rmSync(memoryRoot, { recursive: true, force: true });
});

test('cli --team returns the team snapshot and renderer exposes the team view', () => {
  const memoryRoot = makeTeamFixture();
  const out = execFileSync(process.execPath, [path.join(root, 'out', 'cli.js'), '--team', '--memory', memoryRoot], {
    encoding: 'utf8', cwd: root, timeout: 60000,
  });
  const team = JSON.parse(out);
  assert.equal(team.available, true);
  assert.equal(team.tickets.length, 3);
  const html = renderHtml({
    generatedAt: new Date().toISOString(),
    sessionStateRoot: '', memoryRoot, projectRoots: [],
    projects: [], recentRuns: [], liveTodos: [], team, warnings: [],
  }, { nonce: 'team-test', cspSource: 'vscode-resource:' });
  assert.ok(html.includes('id="team-view"'));
  assert.ok(html.includes('团队视图'));
  assert.ok(html.includes('待审阅'));
  assert.ok(html.includes('choose A or B'));
  for (const zone of ['overview', 'tickets', 'teams', 'control', 'assets', 'runs']) {
    assert.ok(html.includes(`data-zone="${zone}"`), `team view must keep functional zone ${zone}`);
  }
  assert.ok(html.includes('data-group="software"'));
  assert.ok(html.includes('软件产品交付'));
  assert.ok(html.includes('data-band="human"'));
  assert.ok(html.includes('data-band="active"'));
  assert.ok(html.includes('data-band="ended"'));
  assert.ok(html.includes('未登记成员'));
  const script = html.match(/<script nonce="team-test">([\s\S]*?)<\/script>/);
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script[1]), 'team view script must be valid JavaScript');
  fs.rmSync(memoryRoot, { recursive: true, force: true });
});
