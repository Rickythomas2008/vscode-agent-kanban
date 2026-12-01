const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { scanSessions } = require(path.join(root, 'out', 'core', 'sessions.js'));

function sessionDir(base, id, workspaceUpdatedAt) {
  const dir = path.join(base, 'sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'workspace.yaml'),
    `id: ${id}\ncwd: D:\\project\nupdated_at: ${workspaceUpdatedAt}\n`,
    'utf8',
  );
  return dir;
}

function backdate(target, hours) {
  const when = new Date(Date.now() - hours * 3600 * 1000);
  fs.utimesSync(target, when, when);
}

test('a resumed session counts as running even when workspace.yaml is stale', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-sessions-'));
  try {
    const stale = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
    const dir = sessionDir(base, 'aaaaaaaa-1111-2222-3333-444444444444', stale);
    fs.writeFileSync(path.join(dir, 'events.jsonl'), '{"type":"assistant"}\n', 'utf8');

    const [session] = scanSessions(path.join(base, 'sessions'), 10, 24, Date.now(), 30).sessions;
    assert.ok(session, 'session must be scanned');
    assert.ok(Date.now() - Date.parse(session.updatedAt) < 60000, 'activity must reflect the transcript write');
    assert.strictEqual(session.active, true);
    assert.strictEqual(session.live, true);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a session idle beyond both windows is neither active nor running', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-sessions-'));
  try {
    const old = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
    const dir = sessionDir(base, 'bbbbbbbb-1111-2222-3333-444444444444', old);
    fs.writeFileSync(path.join(dir, 'events.jsonl'), '{}\n', 'utf8');
    for (const entry of fs.readdirSync(dir)) backdate(path.join(dir, entry), 72);
    backdate(dir, 72);

    const [session] = scanSessions(path.join(base, 'sessions'), 10, 24, Date.now(), 30).sessions;
    assert.ok(session, 'session must be scanned');
    assert.strictEqual(session.active, false);
    assert.strictEqual(session.live, false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a session touched 6 hours ago is active but no longer running', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-sessions-'));
  try {
    const recent = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
    const dir = sessionDir(base, 'cccccccc-1111-2222-3333-444444444444', recent);
    backdate(dir, 6);

    const [session] = scanSessions(path.join(base, 'sessions'), 10, 24, Date.now(), 30).sessions;
    assert.ok(session, 'session must be scanned');
    assert.strictEqual(session.active, true);
    assert.strictEqual(session.live, false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a host lock marks the session running even when every file is old', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-sessions-'));
  try {
    const old = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
    const dir = sessionDir(base, 'dddddddd-1111-2222-3333-444444444444', old);
    fs.writeFileSync(path.join(dir, 'events.jsonl'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(dir, `inuse.${process.pid}.lock`), 'lock', 'utf8');
    for (const entry of fs.readdirSync(dir)) backdate(path.join(dir, entry), 72);
    backdate(dir, 72);

    const [session] = scanSessions(path.join(base, 'sessions'), 10, 24, Date.now(), 30).sessions;
    assert.ok(session, 'session must be scanned');
    assert.strictEqual(session.attached, true, 'a live pid lock means the session is attached');
    assert.strictEqual(session.live, true, 'an attached session is running regardless of timestamps');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a lock left behind by a dead process does not fake a running session', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-sessions-'));
  try {
    const { execFileSync } = require('node:child_process');
    const deadPid = Number(
      execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).trim(),
    );
    assert.ok(Number.isFinite(deadPid) && deadPid > 0, 'need a real but finished pid');

    const old = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
    const dir = sessionDir(base, 'eeeeeeee-1111-2222-3333-444444444444', old);
    fs.writeFileSync(path.join(dir, 'events.jsonl'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(dir, `inuse.${deadPid}.lock`), 'lock', 'utf8');
    for (const entry of fs.readdirSync(dir)) backdate(path.join(dir, entry), 72);
    backdate(dir, 72);

    const [session] = scanSessions(path.join(base, 'sessions'), 10, 24, Date.now(), 30).sessions;
    assert.ok(session, 'session must be scanned');
    assert.strictEqual(session.attached, false, 'a stale lock from a closed host must be ignored');
    assert.strictEqual(session.live, false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
