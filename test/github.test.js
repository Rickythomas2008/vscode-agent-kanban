const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'out');
const cp = require('node:child_process');
const { normalizeGithubRepo } = require(path.join(outDir, 'core', 'github.js'));

const ISSUE = {
  number: 7,
  title: 'probe issue',
  state: 'OPEN',
  labels: [{ name: 'bug' }],
  assignees: [{ login: 'octo' }],
  author: { login: 'octo' },
  updatedAt: '2026-12-29T00:00:00Z',
  comments: [],
  url: 'https://github.com/acme/widgets/issues/7',
};

function installFakeVscode(config) {
  const captured = {
    messages: [],
    panel: undefined,
    outputLines: [],
    sections: [],
    configHandlers: [],
  };
  const makeWebview = () => ({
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
      createStatusBarItem: () => ({ text: '', tooltip: '', command: '', show() {}, dispose() {} }),
      createWebviewPanel: (type, title, column) => {
        const panel = {
          type,
          title,
          column,
          webview: makeWebview(),
          reveal() {},
          dispose() {},
          onDidDispose() {},
        };
        captured.panel = panel;
        return panel;
      },
      showSaveDialog: async () => undefined,
      showOpenDialog: async () => undefined,
      showInformationMessage: async () => undefined,
      showWarningMessage: async () => undefined,
      showQuickPick: async () => undefined,
    },
    workspace: {
      workspaceFolders: [],
      getConfiguration: (section) => {
        captured.sections.push(section);
        return {
          // Only the `agentProgress` section resolves settings; a wrong section reads empty.
          get: (key, fallback) => (section === 'agentProgress' && key in config ? config[key] : fallback),
          inspect: () => undefined,
        };
      },
      onDidChangeConfiguration: (handler) => {
        captured.configHandlers.push(handler);
        return { dispose() {} };
      },
      fs: { writeFile: async () => undefined, readFile: async () => Buffer.from('{}') },
    },
    commands: {
      registerCommand: () => ({ dispose() {} }),
      getCommands: async () => [],
      executeCommand: async () => undefined,
    },
    env: { clipboard: { writeText: async () => undefined }, openExternal: async () => true },
    Uri: {
      file: (fsPath) => ({ fsPath, scheme: 'file' }),
      from: (parts) => parts,
      parse: (value) => ({ fsPath: value, scheme: 'https' }),
    },
    ViewColumn: { Active: 1 },
    StatusBarAlignment: { Left: 1, Right: 2 },
  };
  const originalResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'vscode') return 'vscode';
    return originalResolve.call(this, request, ...rest);
  };
  require.cache.vscode = {
    id: 'vscode',
    filename: 'vscode',
    loaded: true,
    exports: fakeVscode,
    children: [],
    paths: [],
  };
  return captured;
}

/**
 * Boot `out/extension.js` against a fake VS Code host and a stubbed `gh`, returning the captured
 * webview messages and every gh invocation. `ghReply` can override individual commands.
 */
async function boot({ githubRepo, ghReply }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-gh-'));
  const config = { githubRepo, taskBoardFile: path.join(dir, 'board.json') };
  const ghCalls = [];
  const originalExecFile = cp.execFile;
  cp.execFile = function (file, args, _options, callback) {
    const list = Array.isArray(args) ? args.slice() : [];
    ghCalls.push({ file, args: list });
    const reply = ghReply ? ghReply(file, list) : undefined;
    if (reply) return setImmediate(() => callback(reply.error || null, reply.stdout || '', reply.stderr || ''));
    if (file !== 'gh') return setImmediate(() => callback(new Error('unexpected binary ' + file), '', ''));
    if (list[0] === 'issue' && list[1] === 'list') {
      return setImmediate(() => callback(null, JSON.stringify([ISSUE]), ''));
    }
    if (list[0] === 'issue' && list[1] === 'view') {
      return setImmediate(() =>
        callback(null, JSON.stringify({ number: Number(list[2]), title: 'detail issue', body: 'body', url: ISSUE.url, labels: [{ name: 'bug' }] }), ''),
      );
    }
    if (list[0] === 'issue' && list[1] === 'create') {
      return setImmediate(() => callback(null, `https://github.com/acme/widgets/issues/42\n`, ''));
    }
    if (list[0] === 'issue' && list[1] === 'edit') {
      return setImmediate(() => callback(null, '', ''));
    }
    return setImmediate(() => callback(new Error('unexpected gh args ' + JSON.stringify(list)), '', ''));
  };

  const captured = installFakeVscode(config);
  const realSetInterval = global.setInterval;
  global.setInterval = () => ({ fake: true });
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(outDir)) delete require.cache[key];
  }
  const extension = require(path.join(outDir, 'extension.js'));
  const subscriptions = [];
  extension.activate({
    subscriptions,
    extensionUri: 'file:///extension',
    globalStorageUri: { fsPath: dir },
    extension: { packageJSON: { version: 'test' } },
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  const webview = captured.panel.webview;
  return {
    config,
    captured,
    ghCalls,
    webview,
    board: () => JSON.parse(fs.readFileSync(config.taskBoardFile, 'utf8')),
    async shutdown() {
      cp.execFile = originalExecFile;
      global.setInterval = realSetInterval;
      for (const item of subscriptions) if (item && item.dispose) item.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('normalizeGithubRepo accepts owner/repo and pasted GitHub URLs', () => {
  assert.strictEqual(normalizeGithubRepo('acme/widgets'), 'acme/widgets');
  assert.strictEqual(normalizeGithubRepo('  acme/widgets  '), 'acme/widgets');
  assert.strictEqual(normalizeGithubRepo('https://github.com/acme/widgets'), 'acme/widgets');
  assert.strictEqual(normalizeGithubRepo('https://github.com/acme/widgets.git'), 'acme/widgets');
  assert.strictEqual(normalizeGithubRepo('https://github.com/acme/widgets/'), 'acme/widgets');
  assert.strictEqual(normalizeGithubRepo('github.com/acme/widgets'), 'acme/widgets');
  assert.strictEqual(normalizeGithubRepo('git@github.com:acme/widgets.git'), 'acme/widgets');
  assert.strictEqual(normalizeGithubRepo('acme/widgets/sub'), undefined);
  assert.strictEqual(normalizeGithubRepo('acme/'), undefined);
  assert.strictEqual(normalizeGithubRepo('just-a-name'), undefined);
  assert.strictEqual(normalizeGithubRepo('acme/..'), undefined);
  assert.strictEqual(normalizeGithubRepo(''), undefined);
  assert.strictEqual(normalizeGithubRepo(123), undefined);
  assert.strictEqual(normalizeGithubRepo(['acme/widgets']), undefined);
});

test('Sync Issues calls gh with the configured owner/repo and imports open issues', async () => {
  const app = await boot({ githubRepo: 'acme/widgets' });
  try {
    app.webview.handler({ type: 'ghSync' });
    await wait(120);
    const listCall = app.ghCalls.find((call) => call.args[0] === 'issue' && call.args[1] === 'list');
    assert.ok(listCall, 'sync must invoke gh issue list');
    assert.deepStrictEqual(listCall.args.slice(0, 5), ['issue', 'list', '--repo', 'acme/widgets', '--state']);
    assert.strictEqual(listCall.args[5], 'open');
    const cards = app.board().columns.flatMap((column) => column.cards);
    assert.ok(cards.some((card) => card.gh === '7' && card.title === '#7 probe issue'), 'open issue must land on the board');
    const toast = app.captured.messages.filter((m) => m.type === 'toast').pop();
    assert.ok(toast && /acme\/widgets/.test(toast.message) && toast.level === 'success', 'success toast must name the repo');
    assert.ok(
      app.captured.outputLines.some((line) => line.includes('[gh] sync start repo=acme/widgets')),
      'gh invocation must be logged for diagnosis',
    );
    assert.ok(app.captured.sections.every((section) => section === 'agentProgress'), 'settings must be read from the agentProgress section');
    const boardMsg = app.captured.messages.filter((m) => m.type === 'taskBoard').pop();
    assert.strictEqual(boardMsg.ghRepo, 'acme/widgets', 'board payload carries the resolved repo for the UI');
  } finally {
    await app.shutdown();
  }
});

test('pasted URL form of githubRepo is normalized before gh runs', async () => {
  const app = await boot({ githubRepo: 'https://github.com/acme/widgets.git' });
  try {
    app.webview.handler({ type: 'ghSync' });
    await wait(120);
    const listCall = app.ghCalls.find((call) => call.args[0] === 'issue' && call.args[1] === 'list');
    assert.ok(listCall, 'sync must invoke gh issue list');
    assert.strictEqual(listCall.args[2], '--repo');
    assert.strictEqual(listCall.args[3], 'acme/widgets');
  } finally {
    await app.shutdown();
  }
});

test('Issues view requests and pushes back the configured repo', async () => {
  const app = await boot({ githubRepo: 'acme/widgets' });
  try {
    app.webview.handler({ type: 'ghIssues', state: 'all', limit: 50 });
    await wait(120);
    const response = app.captured.messages.find((m) => m.type === 'ghIssues');
    assert.ok(response, 'ghIssues response must be posted');
    assert.strictEqual(response.data.repo, 'acme/widgets');
    assert.strictEqual(response.data.issues.length, 1);
    const call = app.ghCalls.find((c) => c.args[0] === 'issue' && c.args[1] === 'list');
    assert.strictEqual(call.args[3], 'acme/widgets');
  } finally {
    await app.shutdown();
  }
});

test('mis-typed githubRepo reports a clear error instead of failing silently', async () => {
  const unhandled = [];
  const onUnhandled = (error) => unhandled.push(error);
  process.on('unhandledRejection', onUnhandled);
  const app = await boot({ githubRepo: ['acme/widgets'] });
  try {
    app.webview.handler({ type: 'ghSync' });
    await wait(120);
    assert.strictEqual(unhandled.length, 0, 'a mis-typed setting must not escape as an unhandled rejection');
    assert.strictEqual(app.ghCalls.length, 0, 'gh must not run with an invalid setting');
    const toast = app.captured.messages.filter((m) => m.type === 'toast').pop();
    assert.ok(toast && toast.level === 'error' && /agentProgress\.githubRepo/.test(toast.message), 'toast explains the bad setting');
    assert.ok(/array/.test(toast.message), 'toast names the wrong value type');

    app.webview.handler({ type: 'ghIssues', state: 'all' });
    await wait(80);
    const ghError = app.captured.messages.filter((m) => m.type === 'ghError').pop();
    assert.ok(ghError && /agentProgress\.githubRepo/.test(ghError.error));
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
    await app.shutdown();
  }
});

test('unset or malformed githubRepo gives actionable errors', async () => {
  const empty = await boot({ githubRepo: '' });
  try {
    empty.webview.handler({ type: 'ghSync' });
    await wait(80);
    const toast = empty.captured.messages.filter((m) => m.type === 'toast').pop();
    assert.ok(toast && /未配置 agentProgress\.githubRepo/.test(toast.message), 'unset setting is reported');
    assert.strictEqual(empty.ghCalls.length, 0);
  } finally {
    await empty.shutdown();
  }

  const malformed = await boot({ githubRepo: 'not a repo' });
  try {
    malformed.webview.handler({ type: 'ghSync' });
    await wait(80);
    const toast = malformed.captured.messages.filter((m) => m.type === 'toast').pop();
    assert.ok(toast && /格式无效/.test(toast.message) && /owner\/repo/.test(toast.message), 'malformed value is reported');
    assert.strictEqual(malformed.ghCalls.length, 0);
  } finally {
    await malformed.shutdown();
  }
});

test('missing gh CLI and unauthenticated gh map to understandable errors', async () => {
  const missing = await boot({
    githubRepo: 'acme/widgets',
    ghReply: () => ({ error: Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }) }),
  });
  try {
    missing.webview.handler({ type: 'ghSync' });
    await wait(120);
    const toast = missing.captured.messages.filter((m) => m.type === 'toast').pop();
    assert.ok(toast && toast.level === 'error' && /未找到 gh CLI/.test(toast.message), 'ENOENT becomes an install hint');
  } finally {
    await missing.shutdown();
  }

  const unauth = await boot({
    githubRepo: 'acme/widgets',
    ghReply: () => ({ error: new Error('exit 4'), stderr: 'To get started with GitHub CLI, please run: gh auth login' }),
  });
  try {
    unauth.webview.handler({ type: 'ghSync' });
    await wait(120);
    const toast = unauth.captured.messages.filter((m) => m.type === 'toast').pop();
    assert.ok(toast && /gh 未登录/.test(toast.message), 'auth failure explains how to log in');
  } finally {
    await unauth.shutdown();
  }
});

test('Push Issue creates and edits issues in the configured repo', async () => {
  const app = await boot({ githubRepo: 'acme/widgets' });
  try {
    app.webview.handler({ type: 'taskCreate', columnId: 'backlog', title: '修同步', priority: 'P2', description: '需要同步到 GitHub' });
    await wait(40);
    const created = app.board().columns.flatMap((column) => column.cards).find((card) => card.title === '修同步');
    assert.ok(created, 'card must be created before pushing');

    app.webview.handler({ type: 'ghPush', cardId: created.id });
    await wait(120);
    const createCall = app.ghCalls.find((call) => call.args[0] === 'issue' && call.args[1] === 'create');
    assert.ok(createCall, 'push must invoke gh issue create');
    assert.deepStrictEqual(createCall.args.slice(0, 4), ['issue', 'create', '--repo', 'acme/widgets']);
    const pushed = app.board().columns.flatMap((column) => column.cards).find((card) => card.id === created.id);
    assert.strictEqual(pushed.gh, '42', 'created issue number must be stored on the card');

    app.webview.handler({ type: 'ghPush', cardId: created.id });
    await wait(120);
    const editCall = app.ghCalls.find((call) => call.args[0] === 'issue' && call.args[1] === 'edit');
    assert.ok(editCall, 'second push must update the existing issue');
    assert.deepStrictEqual(editCall.args.slice(0, 4), ['issue', 'edit', '42', '--repo']);
    assert.strictEqual(editCall.args[4], 'acme/widgets');
  } finally {
    await app.shutdown();
  }
});

test('changing agentProgress.githubRepo pushes the new repo to the webview', async () => {
  const app = await boot({ githubRepo: '' });
  try {
    app.captured.messages.length = 0;
    app.config.githubRepo = 'acme/widgets';
    assert.ok(app.captured.configHandlers.length > 0, 'configuration change listener must be registered');
    for (const handler of app.captured.configHandlers) {
      handler({ affectsConfiguration: (key) => key === 'agentProgress' || key === 'agentProgress.githubRepo' });
    }
    await wait(60);
    const ghConfig = app.captured.messages.filter((m) => m.type === 'ghConfig').pop();
    assert.ok(ghConfig, 'webview must be told about the repo change');
    assert.strictEqual(ghConfig.repo, 'acme/widgets');
    const boardMsg = app.captured.messages.filter((m) => m.type === 'taskBoard').pop();
    assert.strictEqual(boardMsg.ghRepo, 'acme/widgets');
  } finally {
    await app.shutdown();
  }
});

test('webview client renders the configured repo and invalidates cached Issues data', () => {
  const client = fs.readFileSync(path.join(root, 'media', 'dashboard-client.js'), 'utf8');
  for (const marker of ['ghConfig', 'updateGhStatus', 'ghRepo', 't-sync-status']) {
    assert.ok(client.includes(marker), `client must handle ${marker}`);
  }
  assert.ok(!/\b(alert|confirm|prompt)\(/.test(client), 'webviews do not support alert/confirm/prompt');

  const { renderHtml } = require(path.join(outDir, 'render.js'));
  const { createSeedBoard } = require(path.join(outDir, 'core', 'taskBoardStore.js'));
  const html = renderHtml(undefined, {
    nonce: 'gh',
    cspSource: 'vscode-resource:',
    board: createSeedBoard(new Date().toISOString()),
    feedback: [],
  });
  assert.ok(html.includes('id="t-sync-status"'), 'sync status chip must render');
  assert.ok(html.includes('GitHub 未配置'), 'chip starts in the unconfigured state');
  assert.ok(html.includes('updateGhStatus'), 'client status helper must ship in the page');
});
