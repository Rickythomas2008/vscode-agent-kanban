const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { collectSnapshot } = require(path.join(root, 'out', 'core', 'scan.js'));

function writeSessionDb(dbPath, statuses, dependencies = []) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('create table todos (id text primary key, status text, title text); create table todo_deps (todo_id text, depends_on text)');
    const insertTodo = db.prepare('insert into todos (id, status, title) values (?, ?, ?)');
    for (const [index, item] of statuses.entries()) {
      const todo = typeof item === 'string' ? { id: `todo-${index}`, status: item } : item;
      insertTodo.run(todo.id, todo.status, todo.title ?? null);
    }
    const insertDependency = db.prepare('insert into todo_deps (todo_id, depends_on) values (?, ?)');
    for (const [todoId, dependsOn] of dependencies) insertDependency.run(todoId, dependsOn);
  } finally {
    db.close();
  }
}

function fixture(statuses, dependencies, updatedAt = new Date().toISOString()) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-todos-'));
  const projectRoot = path.join(base, 'project');
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'package.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(projectRoot, 'TODO.md'), '- [ ] one\n- [x] two\n', 'utf8');

  const sessionDir = addSession(base, projectRoot, {
    id: '11111111-2222-3333-4444-555555555555',
    updatedAt,
    statuses,
    dependencies,
  });

  const memoryRoot = path.join(base, 'memory');
  fs.mkdirSync(path.join(memoryRoot, 'agents'), { recursive: true });

  return {
    base,
    projectRoot,
    sessionDir,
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

function addSession(base, projectRoot, { id, updatedAt, statuses, dependencies }) {
  const sessionDir = path.join(base, 'sessions', id);
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.writeFileSync(path.join(sessionDir, 'workspace.yaml'), `cwd: ${projectRoot}\nupdated_at: ${updatedAt}\n`, 'utf8');
  if (statuses) writeSessionDb(path.join(sessionDir, 'session.db'), statuses, dependencies);
  return sessionDir;
}

/** Age every timestamp of a session folder so activity-window tests are deterministic. */
function backdateSession(sessionDir, hours) {
  const when = new Date(Date.now() - hours * 3600 * 1000);
  for (const entry of fs.readdirSync(sessionDir)) {
    fs.utimesSync(path.join(sessionDir, entry), when, when);
  }
  fs.utimesSync(sessionDir, when, when);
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

test('completed dependencies clear a stale blocked state without changing the source database', () => {
  const statuses = [
    { id: 'prerequisite', status: 'done' },
    { id: 'waiting-task', status: 'blocked' },
  ];
  const dependencies = [['waiting-task', 'prerequisite']];
  const { base, options } = fixture(statuses, dependencies);
  try {
    const snapshot = collectSnapshot(options);
    const project = snapshot.projects.find((item) => item.name === 'project');
    assert.ok(project, 'project must be discovered');
    assert.deepStrictEqual(project.todos, { pending: 1, inProgress: 0, done: 1, blocked: 0, total: 2 });

    const { DatabaseSync } = require('node:sqlite');
    const dbPath = path.join(base, 'sessions', '11111111-2222-3333-4444-555555555555', 'session.db');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      assert.strictEqual(db.prepare("select status from todos where id = 'waiting-task'").all()[0].status, 'blocked');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a blocked task stays blocked while any recorded dependency is unfinished', () => {
  const statuses = [
    { id: 'done-prerequisite', status: 'done' },
    { id: 'open-prerequisite', status: 'in_progress' },
    { id: 'waiting-task', status: 'blocked' },
  ];
  const dependencies = [
    ['waiting-task', 'done-prerequisite'],
    ['waiting-task', 'open-prerequisite'],
  ];
  const { base, options } = fixture(statuses, dependencies);
  try {
    const snapshot = collectSnapshot(options);
    const project = snapshot.projects.find((item) => item.name === 'project');
    assert.ok(project, 'project must be discovered');
    assert.deepStrictEqual(project.todos, { pending: 0, inProgress: 1, done: 1, blocked: 1, total: 3 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('project todos aggregate the work of every recently active session', () => {
  const { base, projectRoot, options } = fixture([{ id: 'p19-geom', status: 'done' }]);
  try {
    const newer = addSession(base, projectRoot, {
      id: '99999999-8888-7777-6666-555555555555',
      updatedAt: new Date().toISOString(),
      statuses: [
        { id: 'recon', status: 'in_progress' },
        { id: 'env', status: 'pending' },
        // A resumed conversation repeats an id from the older session; the newest status wins.
        { id: 'p19-geom', status: 'in_progress' },
      ],
    });
    assert.ok(newer);

    const project = collectSnapshot(options).projects.find((item) => item.name === 'project');
    assert.ok(project, 'project must be discovered');
    assert.strictEqual(project.todoSource, 'session.db');
    assert.strictEqual(project.todoSessions, 2, 'both active sessions contribute');
    assert.deepStrictEqual(project.todos, { pending: 1, inProgress: 2, done: 0, blocked: 0, total: 3 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('sessions outside the activity window do not contribute to project todos', () => {
  const { base, projectRoot, options } = fixture([{ id: 'current', status: 'pending' }]);
  try {
    const stale = addSession(base, projectRoot, {
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      updatedAt: new Date(Date.now() - 72 * 3600 * 1000).toISOString(),
      statuses: [
        { id: 'old-1', status: 'done' },
        { id: 'old-2', status: 'done' },
      ],
    });
    backdateSession(stale, 72);

    const project = collectSnapshot(options).projects.find((item) => item.name === 'project');
    assert.ok(project, 'project must be discovered');
    assert.strictEqual(project.todoSessions, 1);
    assert.deepStrictEqual(project.todos, { pending: 1, inProgress: 0, done: 0, blocked: 0, total: 1 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('an idle project keeps showing the todos of its last session', () => {
  const { base, sessionDir, options } = fixture([{ id: 'archived', status: 'done' }]);
  try {
    backdateSession(sessionDir, 72);

    const project = collectSnapshot(options).projects.find((item) => item.name === 'project');
    assert.ok(project, 'project must be discovered');
    assert.strictEqual(project.todoSource, 'session.db');
    assert.deepStrictEqual(project.todos, { pending: 0, inProgress: 0, done: 1, blocked: 0, total: 1 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a running session exposes its open todo titles, work in progress first', () => {
  const statuses = [
    { id: 'write-docs', status: 'pending', title: '更新 README' },
    { id: 'scan', status: 'in_progress', title: '扫描会话目录' },
    { id: 'finished', status: 'done', title: '已完成的项' },
    { id: 'waiting', status: 'blocked', title: '等待评审' },
  ];
  const { base, options } = fixture(statuses);
  try {
    const snapshot = collectSnapshot(options);
    assert.deepStrictEqual(
      snapshot.liveTodos.map((todo) => [todo.status, todo.title]),
      [
        ['in_progress', '扫描会话目录'],
        ['blocked', '等待评审'],
        ['pending', '更新 README'],
      ],
      'done todos are hidden and open ones are ordered in progress, blocked, pending',
    );
    const todo = snapshot.liveTodos[0];
    assert.strictEqual(todo.projectName, 'project');
    assert.strictEqual(todo.sessionId, '11111111-2222-3333-4444-555555555555');
    assert.ok(todo.projectRoot.endsWith('project'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('sessions that stopped running no longer feed the running todo list', () => {
  const { base, sessionDir, options } = fixture(
    [{ id: 'open', status: 'pending', title: '还没做完' }],
    [],
    new Date(Date.now() - 72 * 3600 * 1000).toISOString(),
  );
  try {
    backdateSession(sessionDir, 72);
    const snapshot = collectSnapshot(options);
    assert.deepStrictEqual(snapshot.liveTodos, [], 'a stale session is not "running now"');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a todo without a title falls back to its stable id', () => {
  const { base, options } = fixture([{ id: 'no-title', status: 'pending' }]);
  try {
    const snapshot = collectSnapshot(options);
    assert.strictEqual(snapshot.liveTodos.length, 1);
    assert.strictEqual(snapshot.liveTodos[0].title, 'no-title');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

