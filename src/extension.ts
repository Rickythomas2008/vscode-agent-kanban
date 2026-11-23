import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { defaultMemoryRoot, defaultSessionStateRoot } from './core/env';
import { collectSnapshot } from './core/scan';
import { SESSION_LINK_SCHEME, isSessionId, sessionUriCandidates } from './core/sessionUri';
import { renderHtml } from './render';
import { Snapshot } from './types';

const OPEN_SESSION_EDITOR = 'workbench.action.chat.openSessionInEditorGroup';
const OPEN_SESSION_AGENTS_WINDOW = 'workbench.action.chat.openSessionInAgentsWindow';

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

  constructor(private readonly output: vscode.OutputChannel) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: WebviewMessage) => this.handleMessage(message));
    view.onDidDispose(() => {
      this.view = undefined;
      this.stopTimer();
    });
    this.schedule();
    if (!this.snapshot) void this.refresh();
  }

  async refresh(): Promise<void> {
    const config = vscode.workspace.getConfiguration('agentProgress');
    this.snapshot = collectSnapshot({
      projectRoots: config.get<string[]>('projectRoots', []),
      sessionStateRoot: config.get<string>('sessionStateRoot', '') || defaultSessionStateRoot(),
      memoryRoot: config.get<string>('memoryRoot', '') || defaultMemoryRoot(),
      sessionLimit: config.get<number>('sessionLimit', 300),
      runLimit: config.get<number>('runLimit', 200),
      activeWindowHours: config.get<number>('activeWindowHours', 24),
    });
    this.output.appendLine(
      `[${new Date().toISOString()}] scan ok: ${this.snapshot.projects.length} projects, ${this.snapshot.recentRuns.length} runs, ${this.snapshot.warnings.length} warnings`,
    );
    for (const warning of this.snapshot.warnings) this.output.appendLine(`  warn: ${warning}`);
    this.render();
  }

  schedule(): void {
    this.stopTimer();
    const minutes = vscode.workspace.getConfiguration('agentProgress').get<number>('refreshIntervalMinutes', 5);
    if (minutes > 0) {
      this.timer = setInterval(() => void this.refresh(), minutes * 60000);
    }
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
    this.panel = vscode.window.createWebviewPanel('agentProgress.panel', 'Agent 项目进度看板', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [context.extensionUri],
    });
    this.panel.webview.html = this.html(this.panel.webview);
    this.panel.webview.onDidReceiveMessage((message: WebviewMessage) => this.handleMessage(message));
    this.panel.onDidDispose(() => {
      this.panel = undefined;
    });
    if (!this.snapshot) void this.refresh();
    else this.render();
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
    if (!this.snapshot) await this.refresh();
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
    this.panel?.dispose();
  }

  private handleMessage(message: WebviewMessage): void {
    switch (message?.type) {
      case 'refresh':
        void this.refresh();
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
    const html = this.view ? this.html(this.view.webview) : undefined;
    if (this.view && html) this.view.webview.html = html;
    if (this.panel) this.panel.webview.html = this.html(this.panel.webview);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Agent 项目进度');
  console.log('[agent-progress] activating');
  output.appendLine(`[agent-progress] activated (v${context.extension.packageJSON.version as string})`);
  const dashboard = new Dashboard(output);

  context.subscriptions.push(
    output,
    vscode.window.registerWebviewViewProvider(Dashboard.viewType, dashboard, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('agentProgress.refresh', () => dashboard.refresh()),
    vscode.commands.registerCommand('agentProgress.openPanel', () => dashboard.openPanel(context)),
    vscode.commands.registerCommand('agentProgress.openSession', (sessionId?: string) => dashboard.openSessionById(sessionId)),
    vscode.commands.registerCommand('agentProgress.exportSnapshot', () => dashboard.exportSnapshot()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('agentProgress')) {
        dashboard.schedule();
        void dashboard.refresh();
      }
    }),
    { dispose: () => dashboard.dispose() },
  );
}

export function deactivate(): void {
  // nothing to clean up: subscriptions handle disposal
}
