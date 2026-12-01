import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { defaultMemoryRoot, defaultSessionStateRoot } from './core/env';
import { collectSnapshot } from './core/scan';
import { SESSION_LINK_SCHEME, isSessionId, sessionUriCandidates } from './core/sessionUri';
import { renderContent, renderHtml } from './render';
import { Snapshot } from './types';

const OPEN_SESSION_EDITOR = 'workbench.action.chat.openSessionInEditorGroup';
const OPEN_SESSION_AGENTS_WINDOW = 'workbench.action.chat.openSessionInAgentsWindow';
/** Quiet period after a watched file change before scanning. */
const WATCH_DEBOUNCE_MS = 1200;
/** A busy session rewrites its transcript constantly; keep scans at least this far apart. */
const WATCH_MIN_INTERVAL_MS = 5000;

function sessionLink(sessionId: string): string {
  return `${SESSION_LINK_SCHEME}://local/${sessionId}`;
}

type WebviewMessage = { type?: string; path?: string; sessionId?: string; root?: string; title?: string };

function sameFolder(a: string, b: string): boolean {
  if (!a || !b) return false;
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

class Dashboard implements vscode.WebviewViewProvider {
  public static readonly viewType = 'agentProgress.dashboard';

  private snapshot: Snapshot | undefined;
  private view: vscode.WebviewView | undefined;
  private panel: vscode.WebviewPanel | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private activeTick: ReturnType<typeof setTimeout> | undefined;
  private watchers: fs.FSWatcher[] = [];
  private watchDebounce: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private checking = false;
  private lastCheckAt = 0;
  private panelReady = false;
  private viewReady = false;

  constructor(
    private readonly output: vscode.OutputChannel,
    private readonly status: vscode.StatusBarItem,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.viewReady = false;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: WebviewMessage) => this.handleMessage(message));
    view.onDidDispose(() => {
      this.view = undefined;
      this.viewReady = false;
      this.schedule();
    });
    this.schedule();
    void this.refresh('view');
  }

  /** Full snapshot scan. Runs from the timer even when no dashboard is open, so progress stays current. */
  async refresh(reason = 'manual'): Promise<void> {
    if (this.checking) {
      this.output.appendLine(`[check] skipped (${reason}): previous check still running`);
      return;
    }
    this.checking = true;
    const started = Date.now();
    try {
      const config = vscode.workspace.getConfiguration('agentProgress');
      this.snapshot = collectSnapshot({
        projectRoots: config.get<string[]>('projectRoots', []),
        sessionStateRoot: config.get<string>('sessionStateRoot', '') || defaultSessionStateRoot(),
        memoryRoot: config.get<string>('memoryRoot', '') || defaultMemoryRoot(),
        sessionLimit: config.get<number>('sessionLimit', 300),
        runLimit: config.get<number>('runLimit', 200),
        activeWindowHours: config.get<number>('activeWindowHours', 24),
        runningWindowMinutes: config.get<number>('runningWindowMinutes', 30),
      });
      this.lastCheckAt = Date.now();
      const running = this.snapshot.projects.reduce((sum, project) => sum + project.runningSessions, 0);
      this.output.appendLine(
        `[${new Date(this.lastCheckAt).toISOString()}] scan ok: ${this.snapshot.projects.length} projects, ${running} running sessions, ${
          this.snapshot.recentRuns.length
        } runs, ${this.snapshot.warnings.length} warnings, ${Date.now() - started} ms (${reason})`,
      );
      for (const warning of this.snapshot.warnings) this.output.appendLine(`  warn: ${warning}`);
      this.updateStatus();
      this.render();
      this.scheduleActiveCheck();
    } finally {
      this.checking = false;
    }
  }

  /** While a session is running, re-check sooner than the idle interval so progress keeps moving. */
  scheduleActiveCheck(): void {
    if (this.activeTick) {
      clearTimeout(this.activeTick);
      this.activeTick = undefined;
    }
    if (this.disposed) return;
    const seconds = this.activeCheckSeconds();
    const running = (this.snapshot?.projects ?? []).some((project) => project.runningSessions > 0);
    if (!running || seconds <= 0) return;
    this.activeTick = setTimeout(() => {
      this.activeTick = undefined;
      void this.refresh('running');
    }, seconds * 1000);
    this.activeTick.unref?.();
  }

  activeCheckSeconds(): number {
    const config = vscode.workspace.getConfiguration('agentProgress');
    return config.get<number>('activeCheckSeconds', 20);
  }

  /** Interval between progress checks: `progressCheckSeconds` (default 300 s), 0 disables it. */
  checkIntervalMs(): number {
    const config = vscode.workspace.getConfiguration('agentProgress');
    const explicit = (key: string): number | undefined => {
      const inspected = config.inspect ? config.inspect<number>(key) : undefined;
      return inspected?.globalValue ?? inspected?.workspaceValue ?? inspected?.workspaceFolderValue;
    };

    const seconds = explicit('progressCheckSeconds');
    if (typeof seconds === 'number') return seconds > 0 ? seconds * 1000 : 0;

    // Legacy setting from older builds (whole minutes only) still honoured when explicitly set.
    const minutes = explicit('refreshIntervalMinutes');
    if (typeof minutes === 'number') return minutes > 0 ? minutes * 60000 : 0;

    return 300000;
  }

  schedule(): void {
    this.stopTimer();
    if (this.disposed) return;
    this.startWatching();
    const ms = this.checkIntervalMs();
    if (ms <= 0) {
      this.output.appendLine('[timer] 自动检查已关闭（progressCheckSeconds = 0）');
      return;
    }
    this.output.appendLine(`[timer] 每 ${ms / 1000} 秒检查一次项目进度`);
    this.timer = setInterval(() => {
      const minutes = ms / 60000;
      void this.refresh(`timer/${minutes >= 1 ? `${minutes}m` : `${ms / 1000}s`}`);
    }, ms);
  }

  /**
   * Watch the session-state and memory roots so a working session refreshes the board within a couple
   * of seconds of writing its transcript or todos, instead of waiting for the next timer tick.
   */
  private startWatching(): void {
    this.stopWatching();
    const config = vscode.workspace.getConfiguration('agentProgress');
    if (!config.get<boolean>('watchSessionFiles', true)) {
      this.output.appendLine('[watch] 文件监听已关闭（watchSessionFiles=false）');
      return;
    }
    const roots = [
      config.get<string>('sessionStateRoot', '') || defaultSessionStateRoot(),
      config.get<string>('memoryRoot', '') || defaultMemoryRoot(),
    ];
    for (const root of roots) {
      if (!root) continue;
      if (!fs.existsSync(root)) {
        this.output.appendLine(`[watch] 跳过不存在的目录 ${root}`);
        continue;
      }
      let watching = false;
      for (const recursive of [true, false]) {
        try {
          const watcher = fs.watch(root, { recursive, persistent: false }, () => this.onWatchedChange());
          watcher.on('error', (error) => this.output.appendLine(`[watch] ${root} 监听错误：${error.message}`));
          watcher.on('close', () => {
            if (!this.disposed) this.watchers = this.watchers.filter((item) => item !== watcher);
          });
          this.watchers.push(watcher);
          this.output.appendLine(`[watch] 监听 ${root}${recursive ? '（递归）' : ''}`);
          watching = true;
          break;
        } catch (error) {
          if (!recursive) this.output.appendLine(`[watch] 无法监听 ${root}：${(error as Error).message}`);
        }
      }
      if (!watching) continue;
    }
  }

  private onWatchedChange(): void {
    if (this.disposed || this.watchDebounce) return;
    const elapsed = Date.now() - this.lastCheckAt;
    const delay = Math.max(WATCH_DEBOUNCE_MS, WATCH_MIN_INTERVAL_MS - elapsed);
    this.watchDebounce = setTimeout(() => {
      this.watchDebounce = undefined;
      void this.refresh('watch');
    }, delay);
    this.watchDebounce.unref?.();
  }

  private stopWatching(): void {
    if (this.watchDebounce) {
      clearTimeout(this.watchDebounce);
      this.watchDebounce = undefined;
    }
    for (const watcher of this.watchers) {
      try {
        watcher.close();
      } catch {
        // already closed
      }
    }
    this.watchers = [];
  }

  private updateStatus(): void {
    if (!this.status) return;
    const stamp = new Date(this.lastCheckAt).toLocaleTimeString('zh-CN', { hour12: false });
    const running = (this.snapshot?.projects ?? []).reduce((sum, project) => sum + project.runningSessions, 0);
    this.status.text = running > 0 ? `$(dashboard) 看板 ${stamp} · ${running} 运行中` : `$(dashboard) 看板 ${stamp}`;
    const seconds = Math.round(this.checkIntervalMs() / 1000);
    const parts = [`打开项目进度看板`, `上次检查 ${stamp}`];
    if (running > 0) parts.push(`${running} 个会话正在运行`);
    if (this.watchers.length > 0) parts.push('会话文件变化后自动刷新');
    parts.push(seconds > 0 ? `兜底检查每 ${seconds} 秒` : '兜底检查已关闭');
    this.status.tooltip = parts.join(' · ');
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  openPanel(context: vscode.ExtensionContext): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    this.panelReady = false;
    this.panel = vscode.window.createWebviewPanel('agentProgress.panel', 'Agent 项目进度看板', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [context.extensionUri],
    });
    this.panel.webview.html = this.html(this.panel.webview);
    this.panel.webview.onDidReceiveMessage((message: WebviewMessage) => this.handleMessage(message));
    this.panel.onDidDispose(() => {
      this.panel = undefined;
      this.panelReady = false;
      this.schedule();
    });
    this.schedule();
    void this.refresh('panel');
  }


  /** Command entry point: explicit id argument, else a quick pick over known sessions. */
  async openSessionById(sessionId?: string): Promise<void> {
    let id = sessionId?.trim();
    if (!id) {
      const items = (this.snapshot?.projects ?? []).flatMap((project) =>
        project.sessions.map((session) => ({
          label: session.title || session.id,
          description: `${project.name} · ${session.id.slice(0, 8)}`,
          detail: session.cwd,
          sessionId: session.id,
          root: project.root,
          title: session.title,
        })),
      );
      const picked = await vscode.window.showQuickPick(items, { placeHolder: '选择要打开的会话' });
      if (!picked) return;
      await this.openSession(picked.sessionId, picked.root, picked.title);
      return;
    }
    const project = (this.snapshot?.projects ?? []).find((candidate) =>
      candidate.sessions.some((session) => session.id === id),
    );
    await this.openSession(id, project?.root ?? '', project?.name ?? '');
  }

  async exportSnapshot(): Promise<void> {
    if (!this.snapshot) await this.refresh('export');
    const target = await vscode.window.showSaveDialog({
      saveLabel: '导出',
      filters: { JSON: ['json'] },
      defaultUri: vscode.Uri.file(`agent-progress-${new Date().toISOString().slice(0, 10)}.json`),
    });
    if (!target || !this.snapshot) return;
    await vscode.workspace.fs.writeFile(target, Buffer.from(JSON.stringify(this.snapshot, null, 2), 'utf8'));
    void vscode.window.showInformationMessage(`已导出进度快照：${target.fsPath}`);
  }

  dispose(): void {
    this.stopTimer();
    this.stopWatching();
    if (this.activeTick) {
      clearTimeout(this.activeTick);
      this.activeTick = undefined;
    }
    this.disposed = true;
    this.panel?.dispose();
  }

  private handleMessage(message: WebviewMessage): void {
    switch (message?.type) {
      case 'refresh':
        void this.refresh('webview');
        break;
      case 'openFolder':
        void this.openFolder(message.path ?? '');
        break;
      case 'openSession':
        void this.openSession(message.sessionId ?? '', message.root ?? '', message.title ?? '');
        break;
      default:
        break;
    }
  }

  /** Open a workspace folder in a new window, or reveal it when it is already open here. */
  async openFolder(folderPath: string): Promise<void> {
    if (!folderPath) return;
    if (!fs.existsSync(folderPath)) {
      void vscode.window.showWarningMessage(`目录不存在：${folderPath}`);
      return;
    }
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.some((folder) => sameFolder(folder.uri.fsPath, folderPath))) {
      await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(folderPath));
      return;
    }
    this.output.appendLine(`[open-folder] ${folderPath}`);
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folderPath), {
      forceNewWindow: true,
      noRecent: false,
    });
  }

  /** Open a Copilot agent session by its session-state id. */
  async openSession(sessionId: string, root: string, title: string): Promise<void> {
    if (!isSessionId(sessionId)) {
      void vscode.window.showWarningMessage(`无效的会话 ID：${sessionId}`);
      return;
    }

    const available = new Set(await vscode.commands.getCommands(true));
    const here = (vscode.workspace.workspaceFolders ?? []).some((folder) => sameFolder(folder.uri.fsPath, root));

    const attempts = sessionUriCandidates(sessionId).map((candidate) => ({
      label: candidate.label,
      uri: vscode.Uri.from(candidate.parts),
    }));
    this.output.appendLine(`[open-session] ${sessionId}${title ? ` (${title})` : ''} here=${here}`);

    if (here) {
      for (const attempt of attempts) {
        if (await this.tryOpenInEditor(attempt.label, attempt.uri, available)) return;
      }
    }

    if (available.has(OPEN_SESSION_AGENTS_WINDOW)) {
      for (const attempt of attempts) {
        try {
          this.output.appendLine(`[open-session] ${OPEN_SESSION_AGENTS_WINDOW} <- ${attempt.label}`);
          await vscode.commands.executeCommand(OPEN_SESSION_AGENTS_WINDOW, { sessionResource: attempt.uri });
          return;
        } catch (error) {
          this.output.appendLine(`[open-session] agents window failed (${attempt.label}): ${(error as Error).message}`);
        }
      }
    }

    if (!here) {
      for (const attempt of attempts) {
        if (await this.tryOpenInEditor(attempt.label, attempt.uri, available)) return;
      }
    }

    this.output.appendLine(`[open-session] no strategy opened ${sessionId}; falling back to folder ${root}`);
    const link = sessionLink(sessionId);
    const choice = await vscode.window.showWarningMessage(
      `无法直接打开该会话，已复制会话链接并打开项目文件夹。会话 ID：${sessionId}`,
      '复制会话链接',
      '仅复制会话 ID',
    );
    if (choice === '复制会话链接') await vscode.env.clipboard.writeText(link);
    else if (choice === '仅复制会话 ID') await vscode.env.clipboard.writeText(sessionId);
    else await vscode.env.clipboard.writeText(link);
    if (root) await this.openFolder(root);
  }

  /** Try an editor-group open and confirm a chat session tab actually appeared. */
  private async tryOpenInEditor(label: string, uri: vscode.Uri, available: Set<string>): Promise<boolean> {
    if (!available.has(OPEN_SESSION_EDITOR)) return false;
    const before = this.sessionTabKeys();
    try {
      this.output.appendLine(`[open-session] ${OPEN_SESSION_EDITOR} <- ${label} (${uri.toString()})`);
      await vscode.commands.executeCommand(OPEN_SESSION_EDITOR, { resource: uri });
    } catch (error) {
      this.output.appendLine(`[open-session] editor open threw (${label}): ${(error as Error).message}`);
      return false;
    }

    for (let i = 0; i < 8; i += 1) {
      const after = this.sessionTabKeys();
      const added = [...after].filter((key) => !before.has(key));
      if (added.length > 0) {
        this.output.appendLine(`[open-session] opened ${label} -> tab ${added[0]}`);
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    this.output.appendLine(`[open-session] no chat tab appeared for ${label}`);
    return false;
  }

  /** Keys of open chat-session tabs; used to verify an open actually happened. */
  private sessionTabKeys(): Set<string> {
    const keys = new Set<string>();
    for (const group of vscode.window.tabGroups?.all ?? []) {
      for (const tab of group.tabs) {
        const input = tab.input as { uri?: vscode.Uri } | undefined;
        const uri = input?.uri;
        if (!uri) continue;
        if (/^(agent-host-|vscode-chat-session:|chat)/.test(uri.scheme)) keys.add(uri.toString());
      }
    }
    return keys;
  }

  private html(webview: vscode.Webview): string {
    const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    return renderHtml(this.snapshot, { nonce, cspSource: webview.cspSource });
  }

  private render(): void {
    const content = renderContent(this.snapshot);
    if (this.panel) {
      if (!this.panelReady) this.panelReady = this.deliver(this.panel.webview, 'panel');
      else this.post(this.panel.webview, content);
    }
    if (this.view) {
      if (!this.viewReady) this.viewReady = this.deliver(this.view.webview, 'view');
      else this.post(this.view.webview, content);
    }
  }

  private deliver(webview: vscode.Webview, target: 'panel' | 'view'): boolean {
    webview.html = this.html(webview);
    this.output.appendLine(`[render] ${target} 首屏已渲染`);
    return true;
  }

  /**
   * Push the new dashboard body into the existing webview. Replacing the whole document on every
   * refresh reloaded the tab and lost the user's filter text and scroll position.
   */
  private post(webview: vscode.Webview, content: ReturnType<typeof renderContent>): void {
    if (typeof webview.postMessage !== 'function') {
      webview.html = this.html(webview);
      return;
    }
    const pending = webview.postMessage({ type: 'snapshot', summary: content.summary, body: content.body });
    if (pending && typeof pending.then === 'function') {
      void pending.then((delivered) => {
        if (!delivered) webview.html = this.html(webview);
      });
    }
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Agent 项目进度');
  console.log('[agent-progress] activating');
  output.appendLine(`[agent-progress] activated (v${context.extension.packageJSON.version as string})`);
  const dashboardStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  dashboardStatusBar.text = '$(dashboard) 看板';
  dashboardStatusBar.tooltip = '打开项目进度看板';
  dashboardStatusBar.command = 'agentProgress.openPanel';
  dashboardStatusBar.show();
  const dashboard = new Dashboard(output, dashboardStatusBar);

  context.subscriptions.push(
    output,
    vscode.window.registerWebviewViewProvider(Dashboard.viewType, dashboard, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    dashboardStatusBar,
    vscode.commands.registerCommand('agentProgress.refresh', () => dashboard.refresh('command')),
    vscode.commands.registerCommand('agentProgress.openPanel', () => dashboard.openPanel(context)),
    vscode.commands.registerCommand('agentProgress.openSession', (sessionId?: string) => dashboard.openSessionById(sessionId)),
    vscode.commands.registerCommand('agentProgress.exportSnapshot', () => dashboard.exportSnapshot()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('agentProgress')) {
        dashboard.schedule();
        void dashboard.refresh('config');
      }
    }),
    { dispose: () => dashboard.dispose() },
  );
  dashboard.openPanel(context);
}

export function deactivate(): void {
  // nothing to clean up: subscriptions handle disposal
}
