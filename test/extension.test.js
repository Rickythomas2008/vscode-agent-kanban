const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');

function installFakeVscode(config = { watchSessionFiles: false }) {
  const captured = {
    panel: undefined,
    panelOptions: undefined,
    html: undefined,
    executed: [],
    revealed: [],
    messages: [],
    folders: [],
    commands: new Map(),
    panelRevealCount: 0,
    statusBarItems: [],
    provider: undefined,
    outputLines: [],
    tabGroups: { all: [{ tabs: [] }], activeTabGroup: { activeTab: undefined } },
  };

  const fakeVscode = {
    window: {
      tabGroups: captured.tabGroups,
      createOutputChannel: () => ({
        appendLine(line) {
          captured.outputLines.push(line);
        },
        show() {},
        dispose() {},
      }),
      registerWebviewViewProvider: (viewType, provider, options) => {
        captured.provider = { viewType, provider, options };
        return { dispose() {} };
      },
      createStatusBarItem: (alignment, priority) => {
        const item = {
          alignment,
          priority,
          text: '',
          tooltip: '',
          command: '',
          visible: false,
          show() {
            this.visible = true;
          },
          dispose() {},
        };
        captured.statusBarItems.push(item);
        return item;
      },
      createWebviewPanel: (type, title, column, options) => {
        const panel = {
          type,
          title,
          column,
          webview: {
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
          },
          onDidDispose(handler) {
            panel.disposeHandler = handler;
          },
          reveal() {
            captured.panelRevealCount += 1;
          },
          dispose() {},
        };
        captured.panel = panel;
        captured.panelOptions = options;
        return panel;
      },
      showSaveDialog: async () => undefined,
      showInformationMessage: async () => undefined,
      showWarningMessage: async () => undefined,
    },
    workspace: {
      workspaceFolders: captured.folders,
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
      getCommands: async () => [
        'workbench.action.chat.openSessionInEditorGroup',
        'vscode.openFolder',
        'revealInExplorer',
      ],
      executeCommand: async (command, ...args) => {
        captured.executed.push({ command, args });
        if (command === 'revealInExplorer') captured.revealed.push(args[0] && args[0].fsPath);
        if (command === 'workbench.action.chat.openSessionInEditorGroup') {
          const resource = args[0] && args[0].resource;
          const group = captured.tabGroups.all[0];
          if (resource && group && !group.tabs.some((tab) => tab.input.uri.toString() === resource.toString())) {
            group.tabs.push({ label: 'session', input: { uri: resource } });
          }
          if (resource) captured.tabGroups.activeTabGroup.activeTab = { label: 'session', input: { uri: resource } };
        }
      },
    },
    env: { clipboard: { writeText: async () => undefined } },
    Uri: {
      file: (fsPath) => ({ fsPath, scheme: 'file' }),
      from: (parts) => ({
        ...parts,
        toString: () => `${parts.scheme}:${parts.authority ? `//${parts.authority}` : ''}${parts.path}`,
      }),
      parse: (value) => {
        const match = /^([^:]+):(?:(\/\/[^/]*))?(\/.*)$/.exec(value);
        const authority = match[2] ? match[2].slice(2) : '';
        return {
          scheme: match[1],
          authority,
          path: match[3],
          toString: () => `${match[1]}:${authority ? `//${authority}` : ''}${match[3]}`,
        };
      },
    },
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

test('extension opens dashboard in an editor tab on activation', async () => {
  const captured = installFakeVscode();
  const manifest = require(path.join(root, 'package.json'));
  const extension = require(path.join(root, 'out', 'extension.js'));

  // Capture the progress timer instead of waiting 30 s for a real tick.
  const realSetInterval = global.setInterval;
  const intervals = [];
  global.setInterval = (fn, ms) => {
    intervals.push({ fn, ms });
    return { fake: true };
  };

  assert.ok(manifest.activationEvents.includes('onStartupFinished'));
  assert.ok(manifest.activationEvents.includes('onView:agentProgress.dashboard'));
  assert.strictEqual(manifest.extensionKind[0], 'ui', 'local data scanning must use the UI extension host');
  assert.ok(manifest.contributes.views.agentProgress.some((view) => view.id === 'agentProgress.dashboard'));
  assert.ok(manifest.contributes.viewsContainers.activitybar.some((container) => container.id === 'agentProgress'));

  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-extension-'));
  const subscriptions = [];
  extension.activate({
    subscriptions,
    extensionUri: 'file:///extension',
    globalStorageUri: { fsPath: storage },
    extension: { packageJSON: { version: '0.5.0' } },
  });

  assert.ok(captured.panel, 'dashboard panel must open on activation');
  assert.strictEqual(captured.panel.type, 'agentProgress.panel');
  assert.strictEqual(captured.panel.title, 'Agent 进度与任务看板');
  assert.strictEqual(captured.panel.column, 1, 'dashboard opens in the active editor column');
  assert.strictEqual(captured.panelOptions.retainContextWhenHidden, true);
  assert.strictEqual(captured.provider.viewType, 'agentProgress.dashboard', 'sidebar provider must be registered');
  assert.strictEqual(captured.provider.options.webviewOptions.retainContextWhenHidden, true);
  assert.ok(captured.commands.has('agentProgress.openPanel'), 'dashboard reopen command must be registered');
  assert.ok(
    manifest.contributes.menus['view/title'].some((item) =>
      item.command === 'agentProgress.openPanel' && item.when === 'view == agentProgress.dashboard'),
    'sidebar title must offer an editor-tab reopen action',
  );
  assert.ok(
    manifest.contributes.menus['view/title'].some((item) =>
      item.command === 'agentProgress.refresh' && item.when === 'view == agentProgress.dashboard'),
    'sidebar title must offer a refresh action',
  );
  assert.strictEqual(captured.statusBarItems.length, 1, 'a persistent dashboard entry must be available');
  assert.strictEqual(captured.statusBarItems[0].command, 'agentProgress.openPanel');
  assert.ok(
    captured.statusBarItems[0].tooltip.startsWith('打开 Agent 进度与任务看板'),
    'dashboard status bar entry must describe itself',
  );
  assert.ok(captured.statusBarItems[0].visible, 'dashboard status bar entry must be shown');
  assert.strictEqual(
    captured.provider.provider.checkIntervalMs(),
    30000,
    'progress checks must default to one every 30 seconds',
  );
  assert.strictEqual(
    captured.provider.provider.activeCheckSeconds(),
    30,
    'running re-checks must default to one every 30 seconds',
  );
  assert.ok(
    captured.outputLines.some((line) => line.includes('[timer] 每 30 秒')),
    'the progress timer must be scheduled and logged',
  );

  const webview = captured.panel.webview;
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.ok(webview.html.includes('项目进度'), 'dashboard html must render');
  assert.ok(webview.html.includes('Content-Security-Policy'));
  assert.ok(webview.html.includes('id="refresh"'), 'editor dashboard refresh button must render');
  assert.ok(webview.html.includes('id="t-refresh"'), 'task board refresh button must render');
  assert.ok(webview.html.includes('data-action="open-folder"'), 'project folder links must exist');
  assert.ok(
    captured.statusBarItems[0].tooltip.includes('兜底检查每 30 秒'),
    'status bar must show the 30 s fallback check cadence after a scan',
  );
  assert.ok(
    captured.outputLines.some((line) => line.includes('scan ok:') && line.includes('(panel)')),
    'the first check must be logged with its trigger',
  );
  const hasSessionLinks = webview.html.includes('data-action="open-session"');
  const hasNoSessions = webview.html.includes('暂无会话记录');
  assert.ok(hasSessionLinks || hasNoSessions, 'either session links or the empty state must render');

  const sidebarWebview = {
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
  };
  captured.provider.provider.resolveWebviewView({
    webview: sidebarWebview,
    onDidDispose(handler) {
      this.disposeHandler = handler;
    },
  });
  assert.ok(sidebarWebview.html.includes('项目进度'), 'sidebar dashboard html must render');

  const scansBeforeCommand = captured.outputLines.filter((line) => line.includes('scan ok:')).length;
  await captured.commands.get('agentProgress.refresh')();
  assert.ok(
    captured.outputLines.filter((line) => line.includes('scan ok:')).length > scansBeforeCommand,
    'refresh command must perform a new snapshot scan',
  );

  const scansBeforeEditorRefresh = captured.outputLines.filter((line) => line.includes('scan ok:')).length;
  const messagesBefore = captured.messages.length;
  webview.handler({ type: 'refresh' });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(
    captured.outputLines.filter((line) => line.includes('scan ok:')).length > scansBeforeEditorRefresh,
    'editor dashboard refresh button message must perform a new snapshot scan',
  );
  const pushed = captured.messages.slice(messagesBefore).filter((message) => message.type === 'snapshot');
  assert.ok(pushed.length > 0, 'refreshing an open dashboard must push an in-place snapshot update');
  assert.ok(
    typeof pushed[0].body === 'string' && pushed[0].body.includes('data-lane='),
    'the pushed update must carry the board body so scroll position and filter survive',
  );
  const pushedBoard = captured.messages.slice(messagesBefore).filter((message) => message.type === 'taskBoard');
  assert.ok(pushedBoard.length > 0, 'refreshing must also re-push the task board for the 任务看板 tab');
  assert.ok(
    captured.messages.slice(messagesBefore).some((message) => message.type === 'toast' && message.message === '已刷新'),
    'a manual refresh must confirm with a toast'
  );
  assert.ok(typeof pushed[0].summary === 'string' && pushed[0].summary.includes('个项目'), 'the push must carry the header summary');

  const scansBeforeSidebarRefresh = captured.outputLines.filter((line) => line.includes('scan ok:')).length;
  sidebarWebview.handler({ type: 'refresh' });
  assert.ok(
    captured.outputLines.filter((line) => line.includes('scan ok:')).length > scansBeforeSidebarRefresh,
    'sidebar refresh action must perform a new snapshot scan',
  );

  captured.commands.get('agentProgress.openPanel')();
  assert.strictEqual(captured.panelRevealCount, 1, 'reopen command reveals existing dashboard tab');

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
  const sessionCalls = () =>
    captured.executed.filter((call) => call.command.startsWith('workbench.action.chat.openSession'));
  const sessionCall = sessionCalls()[0];
  assert.ok(sessionCall, 'openSession must invoke a chat session command');
  const arg = sessionCall.args[0] || {};
  const resource = arg.resource;
  assert.ok(resource, 'session command must receive a resource');
  assert.strictEqual(resource.scheme, 'copilotcli', 'the resource must use a scheme VS Code can resolve');
  assert.ok(!resource.authority, 'a //local/ authority makes the session lookup miss');
  assert.strictEqual(resource.path, '/8bd636ca-2c75-4ba7-9979-66252df6be84');
  assert.strictEqual(sessionCalls().length, 1, 'the first shape that opens a tab ends the attempt chain');

  const warningsBeforeReopen = captured.executed.length;
  captured.outputLines.length = 0;
  webview.handler({
    type: 'openSession',
    sessionId: '8bd636ca-2c75-4ba7-9979-66252df6be84',
    root,
    title: '测试会话',
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.strictEqual(sessionCalls().length, 2, 'reopening an open session must still run the command');
  assert.ok(
    captured.outputLines.some((line) => line.includes('[open-session] opened')),
    'revealing an already open session counts as opened',
  );
  assert.ok(
    !captured.outputLines.some((line) => line.includes('falling back')),
    'no fallback warning when the session tab is already open',
  );
  assert.ok(captured.executed.length >= warningsBeforeReopen, 'reopening must not fail the flow');

  const timerLogsBefore = captured.outputLines.filter((line) => line.includes('[timer] 每')).length;
  captured.panel.disposeHandler?.();
  assert.ok(
    captured.outputLines.filter((line) => line.includes('[timer] 每')).length > timerLogsBefore,
    'closing the dashboard must keep the 30 s background check scheduled',
  );

  const timer = intervals[intervals.length - 1];
  assert.ok(timer, 'a progress timer must be scheduled');
  assert.strictEqual(timer.ms, 30000, 'the progress timer must fire every 30 seconds');
  const scansBeforeTick = captured.outputLines.filter((line) => line.includes('scan ok:')).length;
  timer.fn();
  assert.ok(
    captured.outputLines.filter((line) => line.includes('scan ok:')).length > scansBeforeTick,
    'a timer tick must run a new progress check',
  );
  assert.ok(
    captured.outputLines.some((line) => line.includes('(timer/30s)')),
    'timer-driven checks must be logged as such',
  );
  global.setInterval = realSetInterval;

  for (const item of subscriptions) item.dispose?.();
  fs.rmSync(storage, { recursive: true, force: true });
});
