const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');

function installFakeVscode(config) {
  const captured = {
    messages: [],
    panel: undefined,
    commands: new Map(),
    outputLines: [],
    provider: undefined,
    statusBarItems: [],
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
      registerWebviewViewProvider: (viewType, provider, options) => {
        captured.provider = provider;
        captured.providerOptions = options;
        return { dispose() {} };
      },
      createStatusBarItem: () => {
        const item = { text: '', tooltip: '', command: '', show() {}, dispose() {} };
        captured.statusBarItems.push(item);
        return item;
      },
      createWebviewPanel: (type, title, column, options) => {
        const panel = {
          type,
          title,
          column,
          webview: makeWebview(),
          reveal() {},
          dispose() {},
          onDidDispose(handler) {
            this.disposeHandler = handler;
          },
        };
        captured.panel = panel;
        captured.panelOptions = options;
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
      getConfiguration: () => ({
        get: (key, fallback) => (key in config ? config[key] : fallback),
        inspect: () => undefined,
      }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      fs: { writeFile: async () => undefined, readFile: async () => Buffer.from('{}') },
    },
    commands: {
      registerCommand: (id, callback) => {
        captured.commands.set(id, callback);
        return { dispose() {} };
      },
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
  require.cache.vscode = { id: 'vscode', filename: 'vscode', loaded: true, exports: fakeVscode, children: [], paths: [] };
  return captured;
}

test('dashboard handles task board messages end to end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-dashboard-'));
  const boardFile = path.join(dir, 'board.json');
  const captured = installFakeVscode({
    watchSessionFiles: false,
    progressCheckSeconds: 0,
    sessionStateRoot: path.join(dir, 'no-sessions'),
    memoryRoot: path.join(dir, 'no-memory'),
    taskBoardFile: boardFile,
    githubRepo: '',
    scheduleAuto: false,
  });
  const realSetInterval = global.setInterval;
  global.setInterval = () => ({ fake: true });
  const extension = require(path.join(root, 'out', 'extension.js'));
  const subscriptions = [];
  try {
    extension.activate({
      subscriptions,
      extensionUri: 'file:///extension',
      globalStorageUri: { fsPath: dir },
      extension: { packageJSON: { version: '0.3.0' } },
    });
    const webview = captured.panel.webview;
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.ok(fs.existsSync(boardFile), 'board file must be created from the configured taskBoardFile');
    assert.ok(webview.html.includes('id="view-tasks"'), 'panel html must include the task board');

    webview.handler({ type: 'getBoard' });
    const boardMsg = captured.messages.find((message) => message.type === 'taskBoard');
    assert.ok(boardMsg, 'getBoard must push the board');
    assert.strictEqual(boardMsg.board.columns.length, 5);
    assert.ok(boardMsg.schedule, 'taskBoard messages must carry the weekly schedule plan');
    assert.ok(boardMsg.schedule.weeklyCapacity > 0);
    assert.strictEqual(boardMsg.schedule.weekHours, 168);

    webview.handler({
      type: 'taskCreate',
      columnId: 'backlog',
      title: '新任务',
      priority: 'P1',
      assignee: 'Tech Lead',
      labels: ['x'],
      due: '2026-12-31',
      description: '描述',
    });
    const afterCreate = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    const created = afterCreate.board.columns[0].cards[0];
    assert.strictEqual(created.title, '新任务');
    assert.strictEqual(created.priority, 'P1');
    assert.strictEqual(created.assignee, 'Tech Lead');
    assert.deepStrictEqual(created.labels, ['x']);
    assert.strictEqual(created.due, '2026-12-31');
    assert.strictEqual(created.description, '描述');

    webview.handler({ type: 'taskMove', id: created.id, columnId: 'doing', position: 0 });
    const afterMove = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    assert.strictEqual(afterMove.board.columns[2].cards[0].id, created.id);
    assert.ok(afterMove.feedback.length >= 1, 'moving a card records manual-adjust feedback');

    webview.handler({ type: 'commentAdd', cardId: created.id, text: '第一条评论' });
    const afterComment = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    const commented = afterComment.board.columns[2].cards[0];
    assert.strictEqual(commented.comments[0].text, '第一条评论');

    webview.handler({ type: 'columnAdd', name: '临时列' });
    const afterColumn = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    assert.strictEqual(afterColumn.board.columns.length, 6);
    const tempColumn = afterColumn.board.columns[5];
    webview.handler({ type: 'columnDelete', id: tempColumn.id });
    const afterColumnDelete = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    assert.strictEqual(afterColumnDelete.board.columns.length, 5);

    webview.handler({ type: 'addProjectTask', name: 'demo', root: 'C:\\projects\\demo', sessionTitle: '重构' });
    const afterProject = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    const projectCard = afterProject.board.columns[0].cards.find((card) => card.title === '跟进项目：demo');
    assert.ok(projectCard, 'project card must be added to the first column');
    assert.ok(projectCard.description.includes('C:\\projects\\demo'));
    assert.ok(captured.messages.some((message) => message.type === 'switchTab' && message.tab === 'tasks'));

    webview.handler({ type: 'taskCreate', columnId: 'missing', title: 'x' });
    const toast = [...captured.messages].reverse().find((message) => message.type === 'toast');
    assert.ok(toast && /unknown columnId/.test(toast.message));

    webview.handler({ type: 'taskDelete', id: created.id });
    const afterDelete = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    assert.ok(!afterDelete.board.columns.flatMap((column) => column.cards).some((card) => card.id === created.id));

    webview.handler({ type: 'taskCreate', columnId: 'backlog', title: '排期卡' });
    const afterQueued = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    const queued = afterQueued.board.columns[0].cards.find((card) => card.title === '排期卡');
    assert.ok(queued, 'scheduleAuto=false must leave new backlog cards in 待办池');
    webview.handler({ type: 'boardSchedule' });
    const afterSchedule = [...captured.messages].reverse().find((message) => message.type === 'taskBoard');
    const todoIds = afterSchedule.board.columns[1].cards.map((card) => card.id);
    assert.ok(todoIds.includes(queued.id), 'boardSchedule must move the oldest 待办池 cards into 本周待办');
    assert.ok(todoIds.indexOf(projectCard.id) >= 0 && todoIds.indexOf(projectCard.id) < todoIds.indexOf(queued.id),
      'FIFO: the older project card is queued before the newer card');
    assert.ok(afterSchedule.board.columns[0].cards.length === 0, 'all backlog cards fit into weekly capacity');
    assert.ok(
      captured.messages.some((message) => message.type === 'toast' && /排期完成/.test(message.message)),
      'manual scheduling confirms with a summary toast',
    );
  } finally {
    global.setInterval = realSetInterval;
    for (const item of subscriptions) item.dispose?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
