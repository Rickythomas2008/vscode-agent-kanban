const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const SDK = 'a67dc76d-8b62-49fe-bf70-1b34779e9bde';
const OWNER = '4b5accc6-23a1-49d4-b2d5-ded198653328';
const OTHER = 'e9e7ef2a-a779-4b1b-9463-57ef463ae16d';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-open-'));
const globalStorage = path.join(tmp, 'globalStorage');
fs.mkdirSync(globalStorage, { recursive: true });
fs.mkdirSync(path.join(tmp, 'sessions'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'memory'), { recursive: true });
// Not a SQLite file on purpose: the extension must fall back to the text scan and still pair the ids.
fs.writeFileSync(
  path.join(globalStorage, 'agent-host.db'),
  `ahp-chat://default/AAAAcopilotcli:/${OWNER}copilotcli{"sdkSessionId":"${SDK}"}` +
    `ahp-chat://default/BBBBcopilotcli:/${OTHER}copilotcli{"sdkSessionId":"${OTHER}"}`,
  'utf8',
);

const state = {
  openTabs: true,
  commands: [
    'workbench.action.chat.openSessionInEditorGroup',
    'workbench.action.chat.openSessionInAgentsWindow',
    'vscode.openFolder',
    'revealInExplorer',
  ],
  warningChoice: undefined,
};

const captured = { executed: [], warnings: [], clipboard: [], outputLines: [], html: '', handler: undefined };

const tabGroups = { all: [{ tabs: [] }], activeTabGroup: { activeTab: undefined } };

const fakeVscode = {
  window: {
    tabGroups,
    createOutputChannel: () => ({
      appendLine(line) {
        captured.outputLines.push(line);
      },
      show() {},
      dispose() {},
    }),
    registerWebviewViewProvider: () => ({ dispose() {} }),
    createStatusBarItem: () => ({ text: '', tooltip: '', command: '', visible: false, show() {}, dispose() {} }),
    createWebviewPanel: () => {
      const panel = {
        webview: {
          html: '',
          options: {},
          cspSource: 'vscode-resource:',
          onDidReceiveMessage(handler) {
            captured.handler = handler;
          },
          postMessage() {
            return Promise.resolve(true);
          },
        },
        onDidDispose() {},
        reveal() {},
        dispose() {},
      };
      return panel;
    },
    showSaveDialog: async () => undefined,
    showInformationMessage: async () => undefined,
    showWarningMessage: async (message, ...actions) => {
      captured.warnings.push({ message, actions });
      return state.warningChoice;
    },
  },
  workspace: {
    workspaceFolders: [],
    getConfiguration: () => ({
      get: (key, fallback) => {
        const overrides = {
          sessionStateRoot: path.join(tmp, 'sessions'),
          memoryRoot: path.join(tmp, 'memory'),
          watchSessionFiles: false,
          progressCheckSeconds: 0,
        };
        return key in overrides ? overrides[key] : fallback;
      },
      inspect: () => undefined,
    }),
    onDidChangeConfiguration: () => ({ dispose() {} }),
    fs: { writeFile: async () => undefined },
  },
  commands: {
    registerCommand: () => ({ dispose() {} }),
    getCommands: async () => state.commands,
    executeCommand: async (command, ...args) => {
      captured.executed.push({ command, args });
      if (command === 'workbench.action.chat.openSessionInEditorGroup' && state.openTabs) {
        const resource = args[0] && args[0].resource;
        const group = tabGroups.all[0];
        if (resource && !group.tabs.some((tab) => tab.input.uri.toString() === resource.toString())) {
          group.tabs.push({ label: 'session', input: { uri: resource } });
        }
        if (resource) tabGroups.activeTabGroup.activeTab = { label: 'session', input: { uri: resource } };
      }
    },
  },
  env: {
    clipboard: {
      writeText: async (value) => {
        captured.clipboard.push(value);
      },
    },
  },
  Uri: {
    file: (fsPath) => ({ fsPath, scheme: 'file' }),
    from: (parts) => ({
      ...parts,
      toString: () => `${parts.scheme}:${parts.authority ? `//${parts.authority}` : ''}${parts.path}`,
    }),
    parse: (value) => {
      const match = /^([^:]+):(?:(\/\/[^/]*))?(\/.*)$/.exec(value);
      const authority = match[2] ? match[2].slice(2) : '';
      return { scheme: match[1], authority, path: match[3], toString: () => value };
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

const extension = require(path.join(root, 'out', 'extension.js'));
extension.activate({
  subscriptions: [],
  extensionUri: 'file:///extension',
  globalStorageUri: { fsPath: path.join(globalStorage, 'zefeng.agent-progress-kanban') },
  extension: { packageJSON: { version: '0.3.1' } },
});

const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
const reset = () => {
  captured.executed.length = 0;
  captured.warnings.length = 0;
  captured.clipboard.length = 0;
  captured.outputLines.length = 0;
  tabGroups.all[0].tabs.length = 0;
  tabGroups.activeTabGroup.activeTab = undefined;
  state.warningChoice = undefined;
};

test('a session folder opens the chat that owns it, not the SDK session', async () => {
  reset();
  captured.handler({ type: 'openSession', sessionId: SDK, root: path.join(tmp, 'sessions'), title: 'JmatPro' });
  await settle();

  assert.ok(
    captured.outputLines.some((line) => line.includes(`owner=${OWNER}`) && line.includes('catalog=scan')),
    'the catalog pairing must be logged',
  );
  const opens = captured.executed.filter((call) => call.command === 'workbench.action.chat.openSessionInEditorGroup');
  assert.strictEqual(opens.length, 1, 'the first shape that opens a tab ends the chain');
  const resource = opens[0].args[0].resource;
  assert.strictEqual(resource.scheme, 'copilotcli');
  assert.strictEqual(resource.path, `/${OWNER}`, 'the owning chat is opened');
  assert.ok(!resource.authority, 'session resources carry no authority');
  assert.ok(captured.outputLines.some((line) => line.includes('[open-session] opened')));
  assert.strictEqual(captured.warnings.length, 0, 'a successful open must not warn');
});

test('when no editor tab appears the Agents window is asked to reveal the chat', async () => {
  reset();
  state.openTabs = false;
  captured.handler({ type: 'openSession', sessionId: SDK, root: path.join(tmp, 'sessions'), title: 'JmatPro' });
  await settle(6000);

  const agentsOpen = captured.executed.filter((call) => call.command === 'workbench.action.chat.openSessionInAgentsWindow');
  assert.strictEqual(agentsOpen.length, 1, 'the Agents window is the supported route for Agent Host sessions');
  const resource = agentsOpen[0].args[0].sessionResource;
  assert.strictEqual(resource.path, `/${OWNER}`);
  assert.strictEqual(captured.warnings.length, 0, 'handing the session to the Agents window ends the flow');
  state.openTabs = true;
});

test('an unavailable session warns, copies the link, and only opens the folder when asked', async () => {
  reset();
  state.openTabs = false;
  state.commands = ['workbench.action.chat.openSessionInEditorGroup', 'vscode.openFolder', 'revealInExplorer'];
  captured.handler({ type: 'openSession', sessionId: SDK, root: path.join(tmp, 'sessions'), title: 'JmatPro' });
  await settle(6000);

  assert.strictEqual(captured.warnings.length, 1, 'the dead end must be reported');
  assert.deepStrictEqual(captured.warnings[0].actions, ['打开项目文件夹', '仅复制会话 ID']);
  assert.ok(captured.warnings[0].message.includes(SDK), 'the message names the session');
  assert.strictEqual(captured.clipboard[0], `agent-host-session://local/${SDK}`, 'the link is copied for the user');
  assert.ok(
    !captured.executed.some((call) => call.command === 'vscode.openFolder'),
    'dismissing the warning must not open a folder window',
  );

  captured.commands = [];
  state.commands = ['workbench.action.chat.openSessionInEditorGroup', 'vscode.openFolder', 'revealInExplorer'];
  state.warningChoice = '打开项目文件夹';
  captured.handler({ type: 'openSession', sessionId: SDK, root: path.join(tmp, 'sessions'), title: 'JmatPro' });
  await settle(6000);
  assert.ok(
    captured.executed.some((call) => call.command === 'vscode.openFolder'),
    'the folder only opens when the user picks that action',
  );
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
