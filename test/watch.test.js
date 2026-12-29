const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const SESSION_ID = '99999999-8888-7777-6666-555555555555';

function installFakeVscode(config) {
  const captured = { outputLines: [], statusBarItems: [], panel: undefined, messages: [], commands: new Map() };

  const webview = () => ({
    html: '',
    options: {},
    handler: undefined,
    cspSource: 'vscode-resource:',
    onDidReceiveMessage(handler) {
      this.handler = handler;
    },
    postMessage(message) {
      captured.messages.push(message);
      return Promise.resolve(true);
    },
  });

  const fakeVscode = {
    window: {
      createOutputChannel: () => ({
        appendLine(line) {
          captured.outputLines.push(line);
        },
        show() {},
        dispose() {},
      }),
      registerWebviewViewProvider: () => ({ dispose() {} }),
      createStatusBarItem: () => {
        const item = {
          text: '',
          tooltip: '',
          command: '',
          show() {},
          dispose() {},
        };
        captured.statusBarItems.push(item);
        return item;
      },
      createWebviewPanel: () => {
        const panel = {
          webview: webview(),
          onDidDispose(handler) {
            panel.disposeHandler = handler;
          },
          reveal() {},
          dispose() {},
        };
        captured.panel = panel;
        return panel;
      },
      showSaveDialog: async () => undefined,
      showInformationMessage: async () => undefined,
      showWarningMessage: async () => undefined,
    },
    workspace: {
      workspaceFolders: [],
      getConfiguration: () => ({
        get: (key, fallback) => (key in config ? config[key] : fallback),
        inspect: () => undefined,
      }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      fs: { writeFile: async () => undefined },
    },
    commands: {
      registerCommand: (id, callback) => {
        captured.commands.set(id, callback);
        return { dispose() {} };
      },
      getCommands: async () => [],
      executeCommand: async () => undefined,
    },
    env: { clipboard: { writeText: async () => undefined } },
    Uri: { file: (fsPath) => ({ fsPath, scheme: 'file' }), from: (parts) => parts },
    ViewColumn: { Active: 1 },
    StatusBarAlignment: { Left: 1, Right: 2 },
  };

  const originalResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'vscode') return 'vscode';
    return originalResolve.call(this, request, ...rest);
  };
  require.cache.vscode = { id: 'vscode', filename: 'vscode', loaded: true, exports: fakeVscode, children: [], paths: [] };

  return captured;
}

async function waitFor(predicate, timeoutMs = 9000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

test('a running session is picked up by file watching without waiting for the timer', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-watch-'));
  const projectRoot = path.join(base, 'project');
  const sessionsRoot = path.join(base, 'sessions');
  const memoryRoot = path.join(base, 'memory');
  const sessionDir = path.join(sessionsRoot, SESSION_ID);
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'package.json'), '{}', 'utf8');
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.mkdirSync(memoryRoot, { recursive: true });
  const stale = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
  fs.writeFileSync(
    path.join(sessionDir, 'workspace.yaml'),
    `id: ${SESSION_ID}\ncwd: ${projectRoot}\nname: 长任务会话\nupdated_at: ${stale}\n`,
    'utf8',
  );
  fs.writeFileSync(path.join(sessionDir, 'events.jsonl'), '{"type":"session.start"}\n', 'utf8');
  const old = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  for (const entry of fs.readdirSync(sessionDir)) fs.utimesSync(path.join(sessionDir, entry), old, old);
  fs.utimesSync(sessionDir, old, old);

  const captured = installFakeVscode({
    watchSessionFiles: true,
    sessionStateRoot: sessionsRoot,
    memoryRoot,
    progressCheckSeconds: 300,
    activeCheckSeconds: 0,
    activeWindowHours: 24,
    runningWindowMinutes: 30,
  });

  const extension = require(path.join(root, 'out', 'extension.js'));
  const subscriptions = [];
  extension.activate({
    subscriptions,
    extensionUri: 'file:///extension',
    globalStorageUri: { fsPath: path.join(base, 'storage') },
    extension: { packageJSON: { version: '0.5.0' } },
  });
  try {
    assert.ok(
      captured.outputLines.some((line) => line.includes('[watch] 监听')),
      'the extension must watch the session-state and memory roots',
    );
    assert.ok(
      await waitFor(() => captured.outputLines.some((line) => line.includes('scan ok:'))),
      'activation must produce a first scan',
    );
    assert.ok(
      !captured.statusBarItems[0].text.includes('运行中'),
      'a stale session must not be reported as running before the host locks it',
    );

    // A live host keeps inuse.<pid>.lock while it works in the session.
    // Auto-refresh is throttled to once per 30 s, so fast-forward past the floor first.
    const realNow = Date.now;
    Date.now = () => realNow() + 30000;
    try {
      fs.writeFileSync(path.join(sessionDir, `inuse.${process.pid}.lock`), 'lock', 'utf8');

      assert.ok(
        await waitFor(() => captured.outputLines.some((line) => line.includes('(watch)'))),
        'writing session files must trigger a watch-driven scan',
      );
      assert.ok(
        await waitFor(() => captured.statusBarItems[0].text.includes('运行中')),
        'the status bar must report the running session picked up by the watcher',
      );
    } finally {
      Date.now = realNow;
    }
    assert.ok(
      captured.messages.some((message) => message.type === 'snapshot' && message.body.includes('正在执行')),
      'the pushed board body must show the running session',
    );

    const watchScans = () => captured.outputLines.filter((line) => line.includes('(watch)')).length;
    const before = watchScans();
    fs.writeFileSync(path.join(sessionDir, 'probe.txt'), 'probe', 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.strictEqual(watchScans(), before, 'file changes must not refresh more often than once per 30 s');
  } finally {
    for (const item of subscriptions) item.dispose?.();
    fs.rmSync(base, { recursive: true, force: true });
  }
});
