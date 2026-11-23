const { test } = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const path = require('node:path');

const root = path.join(__dirname, '..');

function installFakeVscode() {
  const captured = {
    provider: undefined,
    html: undefined,
    executed: [],
    revealed: [],
    messages: [],
    folders: [],
  };

  const fakeVscode = {
    window: {
      createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }),
      registerWebviewViewProvider: (type, provider) => {
        captured.provider = provider;
        captured.viewType = type;
        return { dispose() {} };
      },
      createWebviewPanel: () => ({
        webview: { html: '', options: {}, onDidReceiveMessage() {}, cspSource: 'vscode-resource:' },
        onDidDispose() {},
        reveal() {},
        dispose() {},
      }),
      showSaveDialog: async () => undefined,
      showInformationMessage: async () => undefined,
      showWarningMessage: async () => undefined,
    },
    workspace: {
      workspaceFolders: captured.folders,
      getConfiguration: () => ({ get: (key, fallback) => fallback }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      fs: { writeFile: async () => undefined },
    },
    commands: {
      registerCommand: () => ({ dispose() {} }),
      getCommands: async () => [
        'workbench.action.chat.openSessionInEditorGroup',
        'workbench.action.chat.openSessionInAgentsWindow',
        'vscode.openFolder',
        'revealInExplorer',
      ],
      executeCommand: async (command, ...args) => {
        captured.executed.push({ command, args });
        if (command === 'revealInExplorer') captured.revealed.push(args[0] && args[0].fsPath);
      },
    },
    env: { clipboard: { writeText: async () => undefined } },
    Uri: {
      file: (fsPath) => ({ fsPath, scheme: 'file' }),
      from: (parts) => ({ ...parts, toString: () => `${parts.scheme}://${parts.authority}${parts.path}` }),
    },
    ViewColumn: { Active: 1 },
  };

  const originalResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'vscode') return 'vscode';
    return originalResolve.call(this, request, ...rest);
  };
  require.cache.vscode = { id: 'vscode', filename: 'vscode', loaded: true, exports: fakeVscode, children: [], paths: [] };

  return captured;
}

function resolveView(captured) {
  const webview = {
    html: '',
    options: {},
    cspSource: 'vscode-resource:',
    handler: undefined,
    onDidReceiveMessage(handler) {
      this.handler = handler;
    },
    postMessage: async () => true,
  };
  captured.provider.resolveWebviewView({ webview, onDidDispose() {} });
  return webview;
}

test('extension activates and renders clickable project/session links', async () => {
  const captured = installFakeVscode();
  const extension = require(path.join(root, 'out', 'extension.js'));

  const subscriptions = [];
  extension.activate({
    subscriptions,
    extensionUri: 'file:///extension',
    extension: { packageJSON: { version: '0.1.0' } },
  });

  assert.ok(captured.provider, 'webview view provider must be registered');
  assert.strictEqual(captured.viewType, 'agentProgress.dashboard');

  const webview = resolveView(captured);
  await new Promise((resolve) => setTimeout(resolve, 9000));

  assert.ok(webview.html.includes('项目进度'), 'dashboard html must render');
  assert.ok(webview.html.includes('Content-Security-Policy'));
  assert.ok(webview.html.includes('data-action="open-folder"'), 'project folder links must exist');
  const hasSessionLinks = webview.html.includes('data-action="open-session"');
  const hasNoSessions = webview.html.includes('暂无会话记录');
  assert.ok(hasSessionLinks || hasNoSessions, 'either session links or the empty state must render');

  webview.handler({ type: 'openFolder', path: root });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(
    captured.executed.some((call) => call.command === 'vscode.openFolder' || call.command === 'revealInExplorer'),
    'openFolder must reach a VS Code command',
  );

  webview.handler({ type: 'openSession', sessionId: '../../evil', root });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(
    !captured.executed.some((call) => call.command.startsWith('workbench.action.chat.openSession')),
    'invalid session ids must be rejected before invoking commands',
  );

  webview.handler({
    type: 'openSession',
    sessionId: '8bd636ca-2c75-4ba7-9979-66252df6be84',
    root,
    title: '测试会话',
  });
  await new Promise((resolve) => setTimeout(resolve, 600));
  const sessionCall = captured.executed.find((call) => call.command.startsWith('workbench.action.chat.openSession'));
  assert.ok(sessionCall, 'openSession must invoke a chat session command');
  const arg = sessionCall.args[0] || {};
  const resource = arg.resource || arg.sessionResource;
  assert.ok(resource, 'session command must receive a resource');
  assert.strictEqual(resource.scheme, 'agent-host-session');
  assert.strictEqual(resource.authority, 'local');
  assert.strictEqual(resource.path, '/8bd636ca-2c75-4ba7-9979-66252df6be84');

  for (const item of subscriptions) item.dispose?.();
});
