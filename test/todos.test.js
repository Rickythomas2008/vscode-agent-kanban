const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { collectSnapshot } = require(path.join(root, 'out', 'core', 'scan.js'));

function writeSessionDb(dbPath, statuses) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('create table todos (status text)');
    const insert = db.prepare('insert into todos (status) values (?)');
    for (const status of statuses) insert.run(status);
  } finally {
    db.close();
  }
}

function fixture(statuses) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-todos-'));
  const projectRoot = path.join(base, 'project');
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'package.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(projectRoot, 'TODO.md'), '- [ ] one\n- [x] two\n', 'utf8');

  const sessionDir = path.join(base, 'sessions', '11111111-2222-3333-4444-555555555555');
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.writeFileSync(
    path.join(sessionDir, 'workspace.yaml'),
    `cwd: ${projectRoot}\nupdated_at: ${new Date().toISOString()}\n`,
    'utf8',
  );
  if (statuses) writeSessionDb(path.join(sessionDir, 'session.db'), statuses);

  const memoryRoot = path.join(base, 'memory');
  fs.mkdirSync(path.join(memoryRoot, 'agents'), { recursive: true });

  return {
    base,
    options: {
      projectRoots: [projectRoot],
      sessionStateRoot: path.join(base, 'sessions'),
      memoryRoot,
      sessionLimit: 10,
      runLimit: 10,
      activeWindowHours: 24,
    },
  };
}

test('empty session todo table falls back to project TODO.md', () => {
  const { base, options } = fixture([]);
  try {
    const snapshot = collectSnapshot(options);
    const project = snapshot.projects.find((item) => item.name === 'project');
    assert.ok(project, 'project must be discovered');
    assert.strictEqual(project.todoSource, 'TODO.md');
    assert.deepStrictEqual(project.todos, { pending: 1, inProgress: 0, done: 1, blocked: 0, total: 2 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('session todo table wins over project TODO.md', () => {
  const { base, options } = fixture(['done', 'in_progress', 'blocked']);
  try {
    const snapshot = collectSnapshot(options);
    const project = snapshot.projects.find((item) => item.name === 'project');
    assert.ok(project, 'project must be discovered');
    assert.strictEqual(project.todoSource, 'session.db');
    assert.deepStrictEqual(project.todos, { pending: 0, inProgress: 1, done: 1, blocked: 1, total: 3 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
