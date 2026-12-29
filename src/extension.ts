import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { AgentHostIndex, AGENT_HOST_DB, readAgentHostIndex } from './core/chatSessions';
import { defaultMemoryRoot, defaultSessionStateRoot } from './core/env';
import {
  ghCreateIssue,
  ghEditIssue,
  ghIssueDetail,
  ghListIssues,
  issueCardDescription,
  issueCardTitle,
  normalizeGithubRepo,
} from './core/github';
import { collectSnapshot } from './core/scan';
import { resolveTaskBoardLocation } from './core/taskBoard';
import { TaskScheduleOptions } from './core/taskSchedule';
import { TaskBoardStore, TaskCard, TaskPatch, dueBuckets } from './core/taskBoardStore';
import {
  CLI_SESSION_SCHEME,
  isSessionId,
  isSessionScheme,
  OPEN_SESSION_AGENTS_WINDOW,
  OPEN_SESSION_EDITOR,
  sessionLink,
  sessionUriCandidates,
} from './core/sessionUri';
import { renderContent, renderHtml } from './render';
import { Snapshot } from './types';

/** No catalog means no owner hint; every lookup then falls back to the session folder id. */
const EMPTY_INDEX: AgentHostIndex = { owners: new Map(), registered: new Set(), source: 'none' };
/** Automatic refreshes (timer, running re-check, file watch) never run closer together than this. */
const MIN_AUTO_REFRESH_MS = 30000;
/** Quiet period after a watched file change before scanning. */
const WATCH_DEBOUNCE_MS = 1200;

type WebviewMessage = {
  type?: string;
  path?: string;
  sessionId?: string;
  root?: string;
  title?: string;
  name?: string;
  columnId?: string;
  id?: string;
  cardId?: string;
  commentId?: string;
  number?: number;
  text?: string;
  url?: string;
  state?: string;
  limit?: number;
  refresh?: boolean;
  patch?: TaskPatch;
  position?: number;
  sessionTitle?: string;
  tab?: string;
  description?: string;
  priority?: string;
  assignee?: string;
  labels?: string[];
  due?: string;
};

function sameFolder(a: string, b: string): boolean {
  if (!a || !b) return false;
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

/** `agent-host.db` sits beside every extension's global storage folder. */
function agentHostDbPath(context: vscode.ExtensionContext): string | undefined {
  const storage = context.globalStorageUri?.fsPath;
  return storage ? path.join(path.dirname(storage), AGENT_HOST_DB) : undefined;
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
  private indexCache: { path: string; mtimeMs: number; index: AgentHostIndex } | undefined;
  private notifiedDueKeys = new Set<string>();
  private notifiedDueDay = '';

  constructor(
    private readonly output: vscode.OutputChannel,
    private readonly status: vscode.StatusBarItem,
    private tasks: TaskBoardStore,
    /** Path of `agent-host.db`, which maps a session folder id to the chat that owns it. */
    private readonly agentHostDb?: string,
  ) {}

  reloadTaskBoard(store: TaskBoardStore): void {
    this.tasks = store;
    this.postBoard();
  }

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
        taskBoardPath: config.get<string>('taskBoardPath', ''),
      });
      this.lastCheckAt = Date.now();
      const running = this.snapshot.projects.reduce((sum, project) => sum + project.runningSessions, 0);
      this.output.appendLine(
        `[${new Date(this.lastCheckAt).toISOString()}] scan ok: ${this.snapshot.projects.length} projects, ${running} running sessions, ${
          this.snapshot.recentRuns.length
        } runs, ${this.snapshot.liveTodos.length} live todos, ${this.snapshot.warnings.length} warnings, ${Date.now() - started} ms (${reason})`,
      );
      for (const warning of this.snapshot.warnings) this.output.appendLine(`  warn: ${warning}`);
      this.updateStatus();
      this.render();
      this.maybeNotifyDue();
      this.scheduleActiveCheck();
      if (reason === 'webview') this.postToast('已刷新', 'success');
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
    return config.get<number>('activeCheckSeconds', MIN_AUTO_REFRESH_MS / 1000);
  }

  /** Interval between progress checks: `progressCheckSeconds` (default 30 s), 0 disables it. */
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

    return MIN_AUTO_REFRESH_MS;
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
   * Watch the session-state and memory roots so a working session refreshes the board without waiting
   * for the next timer tick. Scans stay at least `MIN_AUTO_REFRESH_MS` apart.
   */
  private startWatching(): void {
    this.stopWatching();
    const config = vscode.workspace.getConfiguration('agentProgress');
    if (!config.get<boolean>('watchSessionFiles', true)) {
      this.output.appendLine('[watch] 文件监听已关闭（watchSessionFiles=false）');
      return;
    }
    const boardLocation = resolveTaskBoardLocation(
      config.get<string>('taskBoardPath', ''),
      config.get<string[]>('projectRoots', []),
    );
    const roots = [
      config.get<string>('sessionStateRoot', '') || defaultSessionStateRoot(),
      config.get<string>('memoryRoot', '') || defaultMemoryRoot(),
      boardLocation ? path.dirname(boardLocation.boardPath) : '',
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
    const delay = Math.max(WATCH_DEBOUNCE_MS, MIN_AUTO_REFRESH_MS - elapsed);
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
    const parts = [`打开 Agent 进度与任务看板`, `上次检查 ${stamp}`];
    if (running > 0) parts.push(`${running} 个会话正在运行`);
    if (this.watchers.length > 0) parts.push(`文件变化后自动刷新（最快每 ${MIN_AUTO_REFRESH_MS / 1000} 秒）`);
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
    this.panel = vscode.window.createWebviewPanel('agentProgress.panel', 'Agent 进度与任务看板', vscode.ViewColumn.Active, {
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
        // 项目进度 and 任务看板 share one page, so the refresh button also re-pushes the task board.
        this.postBoard();
        void this.refresh('webview');
        break;
      case 'openFolder':
        void this.openFolder(message.path ?? '');
        break;
      case 'openSession':
        void this.openSession(message.sessionId ?? '', message.root ?? '', message.title ?? '');
        break;
      case 'getBoard':
      case 'feedbackList':
        this.postBoard();
        break;
      case 'taskCreate':
        this.runBoardOp(() =>
          this.tasks.createTask({
            columnId: message.columnId ?? '',
            title: message.title ?? '',
            description: message.description ?? '',
            priority: message.priority,
            assignee: message.assignee,
            labels: message.labels,
            due: message.due,
          }),
        );
        break;
      case 'taskUpdate':
        this.runBoardOp(() => this.tasks.updateTask(message.id ?? '', message.patch ?? {}));
        break;
      case 'taskMove':
        this.runBoardOp(() =>
          this.tasks.updateTask(message.id ?? '', {
            columnId: message.columnId ?? '',
            position: message.position,
          }),
        );
        break;
      case 'taskDelete':
        this.runBoardOp(() => this.tasks.deleteTask(message.id ?? ''));
        break;
      case 'commentAdd':
        this.runBoardOp(() => this.tasks.addComment(message.cardId ?? '', message.text ?? ''));
        break;
      case 'commentDelete':
        this.runBoardOp(() => this.tasks.deleteComment(message.cardId ?? '', message.commentId ?? ''));
        break;
      case 'columnAdd':
        this.runBoardOp(() => this.tasks.addColumn(message.name ?? ''));
        break;
      case 'columnRename':
        this.runBoardOp(() => this.tasks.renameColumn(message.id ?? '', message.name ?? ''));
        break;
      case 'columnDelete':
        this.runBoardOp(() => this.tasks.deleteColumn(message.id ?? ''));
        break;
      case 'boardImport':
        void this.importBoardFile();
        break;
      case 'boardExport':
        void this.exportBoardFile();
        break;
      case 'boardSchedule':
        this.runSchedule();
        break;
      case 'ghIssues':
        void this.listGithubIssues(message);
        break;
      case 'ghSync':
        void this.syncGithubIssues();
        break;
      case 'ghImport':
        void this.importGithubIssue(Number(message.number));
        break;
      case 'ghPush':
        void this.pushCardToGithub(message.cardId ?? '');
        break;
      case 'openExternal':
        void this.openExternalUrl(message.url ?? '');
        break;
      case 'addProjectTask':
        this.addProjectTaskCard(message);
        break;
      default:
        break;
    }
  }

  private webviews(): vscode.Webview[] {
    const list: vscode.Webview[] = [];
    if (this.panel) list.push(this.panel.webview);
    if (this.view) list.push(this.view.webview);
    return list;
  }

  private postToWebviews(payload: unknown): void {
    for (const webview of this.webviews()) {
      try {
        const pending = webview.postMessage(payload);
        if (pending && pending.then) void pending.then(undefined, () => undefined);
      } catch {
        // webview may be disposed mid-post
      }
    }
  }

  private scheduleOptions(): TaskScheduleOptions {
    const config = vscode.workspace.getConfiguration('agentProgress');
    return {
      agentConcurrency: config.get<number>('scheduleAgentConcurrency', 1),
      teamConcurrency: config.get<number>('scheduleTeamConcurrency', 4),
      defaultTaskHours: config.get<number>('scheduleDefaultTaskHours', 8),
      weekHours: config.get<number>('scheduleWeekHours', 168),
    };
  }

  /** Apply the 待办池 → 本周待办 classification when automatic scheduling is enabled. */
  private autoSchedule(): void {
    const config = vscode.workspace.getConfiguration('agentProgress');
    if (!config.get<boolean>('scheduleAuto', true)) return;
    try {
      const result = this.tasks.scheduleWeek(this.scheduleOptions());
      if (result.changed) {
        this.output.appendLine(
          `[schedule] 周容量 ${result.plan.weeklyCapacity} · 排入本周 ${result.movedIn.length} · 退回待办池 ${result.movedOut.length}`,
        );
      }
    } catch (error) {
      this.output.appendLine(`[schedule] 排期失败：${(error as Error).message}`);
    }
  }

  private postBoard(): void {
    this.autoSchedule();
    this.postToWebviews({
      type: 'taskBoard',
      board: this.tasks.snapshot(),
      feedback: this.tasks.feedback(50).entries,
      ghRepo: this.currentGithubRepo(),
      schedule: this.tasks.planWeek(this.scheduleOptions()),
    });
  }

  /** Push the resolved GitHub repo so the webview can show which repo sync / push will use. */
  reloadGithubRepo(): void {
    const resolved = this.resolveGithubRepo();
    if ('error' in resolved) this.ghLog(`config: ${resolved.error}`);
    else this.ghLog(`config: agentProgress.githubRepo -> ${resolved.repo}`);
    this.postToWebviews({ type: 'ghConfig', repo: 'repo' in resolved ? resolved.repo : '', reload: true });
    this.postBoard();
  }

  private postToast(message: string, level: 'info' | 'error' | 'success' = 'info'): void {
    this.postToWebviews({ type: 'toast', message, level });
  }

  private runSchedule(): void {
    try {
      const result = this.tasks.scheduleWeek(this.scheduleOptions());
      this.postBoard();
      this.maybeNotifyDue();
      const plan = result.plan;
      this.postToast(
        `排期完成：周容量 ${plan.weeklyCapacity} · 排入本周 ${result.movedIn.length} · 退回待办池 ${result.movedOut.length}`,
        'success',
      );
    } catch (error) {
      this.postToast(`排期失败：${(error as Error).message}`, 'error');
    }
  }

  private runBoardOp(action: () => unknown): void {
    try {
      action();
      this.postBoard();
      this.maybeNotifyDue();
    } catch (error) {
      this.postToast((error as Error).message, 'error');
    }
  }

  private maybeNotifyDue(): void {
    const day = new Date().toISOString().slice(0, 10);
    if (this.notifiedDueDay !== day) {
      this.notifiedDueDay = day;
      this.notifiedDueKeys.clear();
    }
    const buckets = dueBuckets(this.tasks.snapshot());
    const fresh = [...buckets.overdue, ...buckets.dueToday].filter((card) => !this.notifiedDueKeys.has(card.id));
    if (fresh.length === 0) return;
    for (const card of fresh) this.notifiedDueKeys.add(card.id);
    const text = `任务看板：逾期 ${buckets.overdue.length} · 今日到期 ${buckets.dueToday.length}`;
    void Promise.resolve(vscode.window.showInformationMessage(text, '打开任务看板')).then((choice) => {
      if (choice !== '打开任务看板') return;
      if (this.panel) {
        this.postToWebviews({ type: 'switchTab', tab: 'tasks' });
        return;
      }
      void vscode.commands.executeCommand('agentProgress.openPanel');
      setTimeout(() => this.postToWebviews({ type: 'switchTab', tab: 'tasks' }), 600);
    });
  }

  private addProjectTaskCard(message: WebviewMessage): void {
    const name = (message.name ?? '').trim();
    if (!name) {
      this.postToast('缺少项目名称', 'error');
      return;
    }
    try {
      const backlog = this.tasks.snapshot().columns[0];
      if (!backlog) throw new Error('任务看板没有列，请先新建一列');
      const description = [
        message.root ? `项目目录：${message.root}` : '',
        message.sessionTitle ? `当前会话：${message.sessionTitle}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      this.tasks.createTask({
        columnId: backlog.id,
        title: `跟进项目：${name}`,
        description,
        priority: 'P2',
        labels: ['project'],
      });
      this.postBoard();
      this.postToWebviews({ type: 'switchTab', tab: 'tasks' });
      this.postToast(`已把「${name}」加入任务看板「${backlog.name}」`, 'success');
      this.maybeNotifyDue();
    } catch (error) {
      this.postToast((error as Error).message, 'error');
    }
  }

  private async exportBoardFile(): Promise<void> {
    const target = await vscode.window.showSaveDialog({
      saveLabel: '导出任务看板',
      filters: { JSON: ['json'] },
      defaultUri: vscode.Uri.file(`task-board-${new Date().toISOString().slice(0, 10)}.json`),
    });
    if (!target) return;
    await vscode.workspace.fs.writeFile(target, Buffer.from(this.tasks.exportJson(), 'utf8'));
    this.postToast(`已导出任务看板：${target.fsPath}`, 'success');
  }

  private async importBoardFile(): Promise<void> {
    const picks = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: '导入任务看板',
      filters: { JSON: ['json'] },
    });
    if (!picks || picks.length === 0) return;
    try {
      const raw = Buffer.from(await vscode.workspace.fs.readFile(picks[0])).toString('utf8');
      const result = this.tasks.importBoard(JSON.parse(raw));
      this.postBoard();
      this.maybeNotifyDue();
      this.postToast(`导入完成：${result.columns} 列 / ${result.cards} 卡；快照 ${result.backup}`, 'success');
    } catch (error) {
      this.postToast(`导入失败：${(error as Error).message}`, 'error');
    }
  }

  private ghLog(message: string): void {
    this.output.appendLine(`[gh] ${message}`);
  }

  /**
   * Resolve `agentProgress.githubRepo` into a canonical `owner/repo`. Never throws: a mis-typed
   * setting (array / number / object in settings.json) used to raise outside the callers' try
   * blocks and surface as an unhandled rejection, leaving the Sync button silently dead.
   */
  private resolveGithubRepo(): { repo: string } | { error: string } {
    let raw: unknown;
    try {
      raw = vscode.workspace.getConfiguration('agentProgress').get<unknown>('githubRepo', '');
    } catch (error) {
      return { error: `读取 agentProgress.githubRepo 失败：${(error as Error).message}` };
    }
    if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
      return { error: '未配置 agentProgress.githubRepo：请在设置中填写 owner/repo 后重试' };
    }
    if (typeof raw !== 'string') {
      const kind = Array.isArray(raw) ? 'array' : typeof raw;
      return { error: `agentProgress.githubRepo 配置无效：应为 owner/repo 字符串（当前是 ${kind}）` };
    }
    const repo = normalizeGithubRepo(raw);
    if (!repo) {
      return { error: `agentProgress.githubRepo 格式无效：「${raw.trim()}」应为 owner/repo（如 Rickythomas2008/vscode-agent-kanban）` };
    }
    return { repo };
  }

  /** Resolved repo for UI hints; '' when unset or invalid. */
  private currentGithubRepo(): string {
    const resolved = this.resolveGithubRepo();
    return 'repo' in resolved ? resolved.repo : '';
  }

  private async openExternalUrl(url: string): Promise<void> {
    if (!/^https?:\/\//i.test(url)) return;
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }

  private async listGithubIssues(message: WebviewMessage): Promise<void> {
    const resolved = this.resolveGithubRepo();
    if ('error' in resolved) {
      this.ghLog(`ghIssues blocked: ${resolved.error}`);
      this.postToWebviews({ type: 'ghError', error: resolved.error });
      return;
    }
    const repo = resolved.repo;
    const state: 'open' | 'closed' | 'all' =
      message.state === 'open' || message.state === 'closed' ? message.state : 'all';
    const limit = Math.max(1, Math.min(300, Number(message.limit) || 200));
    this.ghLog(`list repo=${repo} state=${state} limit=${limit}`);
    try {
      const result = await ghListIssues(repo, state, limit);
      this.ghLog(`list ok repo=${repo} issues=${result.issues.length} open=${result.stats.open} closed=${result.stats.closed}`);
      this.postToWebviews({ type: 'ghIssues', data: { repo, ...result } });
    } catch (error) {
      this.ghLog(`list failed repo=${repo}: ${(error as Error).message}`);
      this.postToWebviews({ type: 'ghError', error: (error as Error).message });
    }
  }

  private githubIssuesColumnId(): string {
    const existing = this.tasks
      .snapshot()
      .columns.find((column) => column.id === 'gh-issues' || column.name === 'GitHub Issues');
    if (existing) return existing.id;
    return this.tasks.addColumn('GitHub Issues').id;
  }

  private async syncGithubIssues(): Promise<void> {
    const resolved = this.resolveGithubRepo();
    if ('error' in resolved) {
      this.ghLog(`sync blocked: ${resolved.error}`);
      this.postToast(`同步失败：${resolved.error}`, 'error');
      return;
    }
    const repo = resolved.repo;
    this.ghLog(`sync start repo=${repo} state=open`);
    try {
      const { issues } = await ghListIssues(repo, 'open', 100);
      const existing = new Set(
        this.tasks
          .snapshot()
          .columns.flatMap((column) => column.cards)
          .map((card) => String(card.gh ?? ''))
          .filter(Boolean),
      );
      let imported = 0;
      let skipped = 0;
      for (const issue of issues) {
        const key = String(issue.number);
        if (existing.has(key)) {
          skipped += 1;
          continue;
        }
        this.tasks.createTask({
          columnId: this.githubIssuesColumnId(),
          title: issueCardTitle(issue.number, issue.title),
          description: issueCardDescription('', issue.url),
          priority: 'P2',
          labels: ['gh', ...issue.labels],
          gh: issue.number,
        });
        existing.add(key);
        imported += 1;
      }
      this.postBoard();
      this.maybeNotifyDue();
      this.ghLog(`sync ok repo=${repo} imported=${imported} skipped=${skipped} total=${issues.length}`);
      this.postToWebviews({ type: 'ghConfig', repo, reload: true });
      this.postToast(`同步完成：新增 ${imported} / 跳过 ${skipped}（共 ${issues.length}，仓库 ${repo}）`, 'success');
    } catch (error) {
      this.ghLog(`sync failed repo=${repo}: ${(error as Error).message}`);
      this.postToast(`同步失败：${(error as Error).message}`, 'error');
    }
  }

  private async importGithubIssue(number: number): Promise<void> {
    const resolved = this.resolveGithubRepo();
    if ('error' in resolved) {
      this.ghLog(`import blocked: ${resolved.error}`);
      this.postToast(`导入失败：${resolved.error}`, 'error');
      return;
    }
    const repo = resolved.repo;
    if (!Number.isFinite(number) || number <= 0) {
      this.postToast('无效的 Issue 编号', 'error');
      return;
    }
    const exists = this.tasks
      .snapshot()
      .columns.some((column) => column.cards.some((card) => card.gh && Number(card.gh) === number));
    if (exists) {
      this.postToast(`该 issue 已在看板上（#${number}）`, 'error');
      return;
    }
    this.ghLog(`import start repo=${repo} issue=#${number}`);
    try {
      const detail = await ghIssueDetail(repo, number);
      const card = this.tasks.createTask({
        columnId: this.githubIssuesColumnId(),
        title: issueCardTitle(detail.number, detail.title),
        description: issueCardDescription(detail.body, detail.url),
        priority: 'P2',
        labels: ['gh', ...detail.labels],
        gh: detail.number,
      });
      this.postBoard();
      this.maybeNotifyDue();
      this.ghLog(`import ok repo=${repo} issue=#${detail.number} card=${card.id}`);
      this.postToast(`已导入 #${detail.number}（${repo}，卡片 ${card.id}）`, 'success');
    } catch (error) {
      this.ghLog(`import failed repo=${repo} issue=#${number}: ${(error as Error).message}`);
      this.postToast(`导入失败：${(error as Error).message}`, 'error');
    }
  }

  private findCard(cardId: string): TaskCard | undefined {
    for (const column of this.tasks.snapshot().columns) {
      const found = column.cards.find((card) => card.id === cardId);
      if (found) return found;
    }
    return undefined;
  }

  private async pushCardToGithub(cardId: string): Promise<void> {
    const resolved = this.resolveGithubRepo();
    if ('error' in resolved) {
      this.ghLog(`push blocked: ${resolved.error}`);
      this.postToast(`推送失败：${resolved.error}`, 'error');
      return;
    }
    const repo = resolved.repo;
    const card = this.findCard(cardId);
    if (!card) {
      this.postToast('卡片不存在', 'error');
      return;
    }
    const body = [
      card.description,
      '',
      '---',
      `来自任务看板 · 卡片 ${card.id} · 优先级 ${card.priority}${card.assignee ? ` · 负责人 ${card.assignee}` : ''}`,
    ]
      .join('\n')
      .trim();
    try {
      if (card.gh) {
        this.ghLog(`push edit repo=${repo} issue=#${card.gh} card=${card.id}`);
        await ghEditIssue(repo, card.gh, card.title, body);
        this.ghLog(`push edit ok repo=${repo} issue=#${card.gh}`);
        this.postToast(`已更新 Issue #${card.gh}（${repo}）`, 'success');
      } else {
        this.ghLog(`push create repo=${repo} card=${card.id}`);
        const number = await ghCreateIssue(repo, card.title, body);
        const labels = Array.from(new Set([...(card.labels || []), 'gh']));
        this.tasks.updateTask(card.id, { labels, gh: number });
        this.postBoard();
        this.ghLog(`push create ok repo=${repo} issue=#${number}`);
        this.postToast(`已创建 Issue #${number}（${repo}）`, 'success');
      }
    } catch (error) {
      this.ghLog(`push failed repo=${repo} card=${card.id}: ${(error as Error).message}`);
      this.postToast(`推送失败：${(error as Error).message}`, 'error');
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
    const index = this.agentHostIndex();
    // The session-state folder is an SDK session; the chat VS Code can open is the one that owns it.
    const ownerId = index.owners.get(sessionId);
    const hasOwner = Boolean(ownerId && ownerId !== sessionId);
    // A text-scanned catalog cannot tell registered sessions from dropped ones, so trust it either way.
    const ownerOpenable = hasOwner && (index.source !== 'sqlite' || index.registered.has(ownerId as string));
    this.output.appendLine(
      `[open-session] ${sessionId}${title ? ` (${title})` : ''} root=${root || '-'} owner=${ownerId ?? '-'} catalog=${index.source}${
        index.note ? ` (${index.note})` : ''
      }`,
    );

    // The owning chat is the only openable resource: the session folder itself is its SDK backing store.
    const ids: Array<{ id: string; origin: 'owner' | 'session' }> = hasOwner
      ? [{ id: ownerId as string, origin: 'owner' }]
      : [{ id: sessionId, origin: 'session' }];
    const attempts = ids.flatMap(({ id, origin }) =>
      sessionUriCandidates(id).map((candidate) => ({ label: `${candidate.label}:${origin}`, uri: vscode.Uri.from(candidate.parts) })),
    );
    // When the Agents window can take over, probe the editor briefly instead of waiting 2 s per shape.
    const tries = hasOwner && ownerOpenable && available.has(OPEN_SESSION_AGENTS_WINDOW) ? 4 : 8;
    for (const attempt of attempts) {
      if (await this.tryOpenInEditor(attempt.label, attempt.uri, available, tries)) return;
    }

    // An Agent Host session is not a chat editor resource: the Agents window is where it lives.
    if (ownerOpenable && available.has(OPEN_SESSION_AGENTS_WINDOW) && (await this.openInAgentsWindow(ownerId as string))) {
      return;
    }

    this.output.appendLine(`[open-session] no tab opened for ${sessionId}; falling back to the session link`);
    const reason = !hasOwner
      ? index.source === 'sqlite'
        ? '该会话没有对应的聊天记录（Agent Host 已不再登记）'
        : 'VS Code 没有登记该会话（可能是旧版 Agent Host 会话）'
      : ownerOpenable
        ? 'Agents 窗口未能接收该会话'
        : '该会话所属聊天未被 Agent Host 登记';
    await this.reportSessionFallback(sessionId, root, hasOwner ? (ownerId as string) : undefined, reason, available);
  }

  /** Ask the Agents window to reveal a session; it is a separate window, so the call cannot be verified. */
  private async openInAgentsWindow(sessionId: string): Promise<boolean> {
    const resource = vscode.Uri.from({ scheme: CLI_SESSION_SCHEME, path: `/${sessionId}` });
    try {
      this.output.appendLine(`[open-session] ${OPEN_SESSION_AGENTS_WINDOW} <- ${resource.toString()}`);
      await vscode.commands.executeCommand(OPEN_SESSION_AGENTS_WINDOW, { sessionResource: resource });
      return true;
    } catch (error) {
      this.output.appendLine(`[open-session] Agents 窗口打开失败：${(error as Error).message}`);
      return false;
    }
  }

  /** Last resort: hand the user the session link and the two things they can still do by hand. */
  private async reportSessionFallback(
    sessionId: string,
    root: string,
    ownerId: string | undefined,
    reason: string,
    available: Set<string>,
  ): Promise<void> {
    const link = sessionLink(sessionId);
    await vscode.env.clipboard.writeText(link);
    const canOpenAgentsWindow = available.has(OPEN_SESSION_AGENTS_WINDOW);
    const actions = [...(canOpenAgentsWindow ? ['在 Agents 窗口打开'] : []), '打开项目文件夹', '仅复制会话 ID'];
    const choice = await vscode.window.showWarningMessage(
      `无法直接打开该会话：${reason}。会话链接已复制。会话 ID：${sessionId}`,
      ...actions,
    );
    if (choice === '在 Agents 窗口打开') await this.openInAgentsWindow(ownerId ?? sessionId);
    else if (choice === '打开项目文件夹') await this.openFolder(root);
    else if (choice === '仅复制会话 ID') await vscode.env.clipboard.writeText(sessionId);
  }

  /** Agent Host catalog, re-read only when the database file changed. */
  private agentHostIndex(): AgentHostIndex {
    if (!this.agentHostDb) return EMPTY_INDEX;
    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(this.agentHostDb).mtimeMs;
    } catch {
      // missing file: readAgentHostIndex reports it
    }
    if (this.indexCache && this.indexCache.mtimeMs === mtimeMs) return this.indexCache.index;
    const index = readAgentHostIndex(this.agentHostDb);
    this.indexCache = { path: this.agentHostDb, mtimeMs, index };
    return index;
  }

  /**
   * Try an editor-group open and confirm the session tab is open. Reopening an already open session
   * adds no tab, so a matching active tab also counts as success.
   */
  private async tryOpenInEditor(label: string, uri: vscode.Uri, available: Set<string>, tries = 8): Promise<boolean> {
    if (!available.has(OPEN_SESSION_EDITOR)) return false;
    const expected = uri.toString();
    const before = this.sessionTabKeys();
    try {
      this.output.appendLine(`[open-session] ${OPEN_SESSION_EDITOR} <- ${label} (${expected})`);
      await vscode.commands.executeCommand(OPEN_SESSION_EDITOR, { resource: uri });
    } catch (error) {
      this.output.appendLine(`[open-session] editor open threw (${label}): ${(error as Error).message}`);
      return false;
    }

    for (let i = 0; i < tries; i += 1) {
      const after = this.sessionTabKeys();
      const revealed = this.activeTabKey() === expected || (!before.has(expected) && after.has(expected));
      if (revealed) {
        this.output.appendLine(`[open-session] opened ${label} -> ${expected}`);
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
        const uri = (tab.input as { uri?: vscode.Uri } | undefined)?.uri;
        if (uri && isSessionScheme(uri.scheme)) keys.add(uri.toString());
      }
    }
    return keys;
  }

  /** Resource of the focused tab, so revealing an already open session still counts as opened. */
  private activeTabKey(): string | undefined {
    const tab = vscode.window.tabGroups?.activeTabGroup?.activeTab;
    const uri = (tab?.input as { uri?: vscode.Uri } | undefined)?.uri;
    return uri?.toString();
  }

  private html(webview: vscode.Webview): string {
    const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    this.autoSchedule();
    return renderHtml(this.snapshot, {
      nonce,
      cspSource: webview.cspSource,
      board: this.tasks.snapshot(),
      feedback: this.tasks.feedback(50).entries,
      schedule: this.tasks.planWeek(this.scheduleOptions()),
    });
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

function localAuthor(): string {
  try {
    return os.userInfo().username || '本机用户';
  } catch {
    return '本机用户';
  }
}

function taskBoardFile(context: vscode.ExtensionContext): string {
  const configured = (vscode.workspace.getConfiguration('agentProgress').get<string>('taskBoardFile', '') || '').trim();
  if (configured) return configured;
  const storage =
    context.globalStorageUri?.fsPath ||
    path.join(os.tmpdir(), 'agent-progress-kanban', String(process.pid));
  return path.join(storage, 'task-board.json');
}

function createTaskStore(context: vscode.ExtensionContext): TaskBoardStore {
  return new TaskBoardStore(taskBoardFile(context), { author: localAuthor() });
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Agent 项目进度');
  console.log('[agent-progress] activating');
  output.appendLine(`[agent-progress] activated (v${context.extension.packageJSON.version as string})`);
  const dashboardStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  dashboardStatusBar.text = '$(dashboard) 看板';
  dashboardStatusBar.tooltip = '打开 Agent 进度与任务看板';
  dashboardStatusBar.command = 'agentProgress.openPanel';
  dashboardStatusBar.show();
  const dashboard = new Dashboard(output, dashboardStatusBar, createTaskStore(context), agentHostDbPath(context));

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
        if (event.affectsConfiguration('agentProgress.taskBoardFile')) {
          dashboard.reloadTaskBoard(createTaskStore(context));
        }
        if (event.affectsConfiguration('agentProgress.githubRepo')) {
          dashboard.reloadGithubRepo();
        }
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
