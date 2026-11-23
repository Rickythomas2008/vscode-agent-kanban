import { ProjectInfo, SessionRef, Snapshot } from './types';

export type RenderOptions = {
  nonce: string;
  cspSource: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function relativeTime(iso: string): string {
  if (!iso) return '无活动记录';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const diff = Date.now() - ms;
  const minute = 60000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  return new Date(ms).toISOString().slice(0, 10);
}

function outcomeClass(outcome: string): string {
  if (outcome === 'success') return 'ok';
  if (outcome === 'partial') return 'warn';
  if (outcome === 'failed') return 'bad';
  return 'muted';
}

function renderTodoBlock(project: ProjectInfo): string {
  const todos = project.todos;
  if (!todos || todos.total === 0) {
    return '<div class="counts muted">无待办数据</div>';
  }
  const pct = (n: number) => `${Math.round((n / todos.total) * 100)}%`;
  const segments = [
    todos.pending ? `<span class="seg pending" style="width:${pct(todos.pending)}"></span>` : '',
    todos.inProgress ? `<span class="seg progress" style="width:${pct(todos.inProgress)}"></span>` : '',
    todos.done ? `<span class="seg done" style="width:${pct(todos.done)}"></span>` : '',
    todos.blocked ? `<span class="seg blocked" style="width:${pct(todos.blocked)}"></span>` : '',
  ].join('');
  return `
    <div class="bar" title="${todos.done}/${todos.total} 完成">${segments}</div>
    <div class="counts">
      <span class="pill pending">待办 ${todos.pending}</span>
      <span class="pill progress">进行 ${todos.inProgress}</span>
      <span class="pill done">完成 ${todos.done}</span>
      <span class="pill blocked">阻塞 ${todos.blocked}</span>
      <span class="muted">来源 ${escapeHtml(project.todoSource || '未知')}</span>
    </div>`;
}

function sessionLabel(session: SessionRef): string {
  const title = session.title.trim();
  if (!title) return `会话 ${session.id.slice(0, 8)}`;
  return title;
}

function renderSessions(project: ProjectInfo, limit: number): string {
  if (project.sessions.length === 0) {
    return `<div class="sessions-empty muted">暂无会话记录（<span class="link" data-action="open-folder" data-path="${escapeHtml(
      project.root,
    )}" role="button" tabindex="0">打开项目文件夹</span>）</div>`;
  }
  const shown = project.sessions.slice(0, limit);
  const rows = shown
    .map((session) => {
      const label = sessionLabel(session);
      return `<button type="button" class="session${session.active ? ' active' : ''}"
        data-action="open-session"
        data-id="${escapeHtml(session.id)}"
        data-root="${escapeHtml(project.root)}"
        data-title="${escapeHtml(label)}"
        title="点击打开该会话&#10;${escapeHtml(session.id)}&#10;${escapeHtml(session.cwd)}">
        <span class="dot"></span>
        <span class="session-title">${escapeHtml(label)}</span>
        <span class="session-time">${relativeTime(session.updatedAt)}</span>
      </button>`;
    })
    .join('');
  const more =
    project.sessions.length > limit
      ? `<div class="sessions-more muted">另有 ${project.sessions.length - limit} 个更早会话</div>`
      : '';
  return `<div class="sessions">${rows}${more}</div>`;
}

function renderProject(project: ProjectInfo): string {
  const branch = project.git?.branch || project.branch || '';
  const dirty = project.git?.dirty ?? 0;
  const runs = project.runs
    .slice(0, 3)
    .map(
      (run) =>
        `<div class="run-line"><span class="badge ${outcomeClass(run.outcome)}">${escapeHtml(run.outcome)}</span> ${escapeHtml(
          run.agent,
        )} · ${escapeHtml(run.task)}</div>`,
    )
    .join('');

  return `
  <article class="card" data-search="${escapeHtml(`${project.name} ${project.root} ${branch}`.toLowerCase())}">
    <div class="card-head">
      <button type="button" class="pname link" data-action="open-folder" data-path="${escapeHtml(
        project.root,
      )}" title="在新窗口打开 ${escapeHtml(project.root)}">${escapeHtml(project.name)}</button>
      ${branch ? `<span class="badge branch">${escapeHtml(branch)}</span>` : ''}
      ${dirty > 0 ? `<span class="badge dirty">${dirty} 待提交</span>` : '<span class="badge clean">干净</span>'}
      ${project.activeSessions > 0 ? `<span class="badge live">${project.activeSessions} 活跃会话</span>` : ''}
    </div>
    <button type="button" class="path link" data-action="open-folder" data-path="${escapeHtml(project.root)}" title="在新窗口打开项目文件夹">${escapeHtml(
      project.root,
    )}</button>
    ${renderTodoBlock(project)}
    <div class="foot">会话 ${project.sessions.length} · 最近活动 ${relativeTime(project.lastActivity)}</div>
    ${renderSessions(project, 4)}
    ${runs}
  </article>`;
}

function renderRunsList(snapshot: Snapshot): string {
  if (snapshot.recentRuns.length === 0) {
    return '<div class="empty muted">暂无收工记录</div>';
  }
  const rows = snapshot.recentRuns
    .map(
      (run) => `<div class="run-line">
        <span class="badge ${outcomeClass(run.outcome)}">${escapeHtml(run.outcome)}</span>
        <span class="muted run-agent" title="${escapeHtml(run.agent)}">${escapeHtml(run.agent)}</span>
        <span class="run-task" title="${escapeHtml(run.task)}">${escapeHtml(run.task)}</span>
        <span class="muted run-time">${relativeTime(run.closedAt)}</span>
      </div>`,
    )
    .join('');
  return `<div class="runs">${rows}</div>`;
}

function renderLayout(snapshot: Snapshot): string {
  const projects = snapshot.projects.length
    ? snapshot.projects.map(renderProject).join('')
    : '<div class="empty">未发现项目。请在设置 agentProgress.projectRoots 中添加项目目录。</div>';
  return `
    <div class="layout">
      <section class="column" aria-labelledby="column-progress">
        <h2 class="column-title" id="column-progress">项目进度<span class="column-count">${snapshot.projects.length}</span></h2>
        <main id="list">${projects}</main>
        ${renderWarnings(snapshot)}
      </section>
      <section class="column column-runs" aria-labelledby="column-runs">
        <h2 class="column-title" id="column-runs">最近收工台账<span class="column-count">${snapshot.recentRuns.length}</span></h2>
        ${renderRunsList(snapshot)}
      </section>
    </div>`;
}

function renderWarnings(snapshot: Snapshot): string {
  if (snapshot.warnings.length === 0) return '';
  const items = snapshot.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('');
  return `<section class="panel warn"><h2>扫描提示</h2><ul>${items}</ul></section>`;
}

export function renderHtml(snapshot: Snapshot | undefined, options: RenderOptions): string {
  const body = snapshot ? renderLayout(snapshot) : '<div class="empty">正在扫描…</div>';

  const header = snapshot
    ? `<div class="meta">更新于 ${relativeTime(snapshot.generatedAt)} · ${snapshot.projects.length} 个项目 · ${
        snapshot.recentRuns.length
      } 条收工记录</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${options.cspSource} 'unsafe-inline'; script-src 'nonce-${options.nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  :root {
    --accent: var(--vscode-charts-blue, #3794ff);
    --ok: var(--vscode-charts-green, #89d185);
    --warn: var(--vscode-charts-yellow, #cca700);
    --bad: var(--vscode-charts-red, #f14c4c);
  }
  body {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    height: 100vh;
    margin: 0;
    padding: 10px 12px 8px;
    overflow: hidden;
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size, 13px);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background, transparent);
  }
  header { flex: 0 0 auto; padding-bottom: 8px; background: var(--vscode-sideBar-background, var(--vscode-editor-background)); }
  .title { font-weight: 600; font-size: 1.05em; }
  .meta, .muted { color: var(--vscode-descriptionForeground); }
  .row { display: flex; gap: 6px; margin-top: 8px; }
  input { flex: 1; min-width: 0; padding: 3px 6px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); border-radius: 3px; font-family: inherit; }
  button { padding: 3px 10px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: none; border-radius: 3px; cursor: pointer; font-family: inherit; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  .link { padding: 0; background: none; border: none; color: var(--vscode-textLink-foreground); cursor: pointer; font: inherit; text-align: left; }
  .link:hover { background: none; color: var(--vscode-textLink-activeForeground); text-decoration: underline; }
  .link:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .card { padding: 8px 10px; margin-bottom: 8px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.35)); border-radius: 5px; background: var(--vscode-editorWidget-background, transparent); }
  .card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .pname { font-weight: 600; }
  .path { display: block; max-width: 100%; margin-top: 2px; font-size: .85em; color: var(--vscode-descriptionForeground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .path:hover { color: var(--vscode-textLink-foreground); }
  .badge { padding: 0 6px; border-radius: 8px; font-size: .78em; border: 1px solid currentColor; }
  .badge.branch { color: var(--accent); }
  .badge.dirty { color: var(--warn); }
  .badge.clean { color: var(--ok); }
  .badge.live { color: var(--ok); font-weight: 600; }
  .badge.ok { color: var(--ok); }
  .badge.warn { color: var(--warn); }
  .badge.bad { color: var(--bad); }
  .badge.muted { color: var(--vscode-descriptionForeground); }
  .bar { display: flex; height: 6px; margin: 8px 0 6px; border-radius: 3px; overflow: hidden; background: var(--vscode-progressBar-background, rgba(128,128,128,.25)); }
  .seg.pending { background: var(--accent); }
  .seg.progress { background: var(--warn); }
  .seg.done { background: var(--ok); }
  .seg.blocked { background: var(--bad); }
  .counts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: .85em; }
  .pill.pending { color: var(--accent); }
  .pill.progress { color: var(--warn); }
  .pill.done { color: var(--ok); }
  .pill.blocked { color: var(--bad); }
  .foot { margin-top: 6px; font-size: .85em; color: var(--vscode-descriptionForeground); }
  .sessions { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; }
  .sessions-empty { margin-top: 4px; font-size: .85em; }
  .sessions-more { font-size: .8em; }
  .session {
    display: flex; align-items: center; gap: 6px; width: 100%;
    padding: 3px 4px; border-radius: 3px; text-align: left; font: inherit; font-size: .88em;
    color: var(--vscode-foreground); background: transparent; border: none; cursor: pointer;
  }
  .session:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.16)); }
  .session:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .session .dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--vscode-descriptionForeground); opacity: .45; }
  .session.active .dot { background: var(--ok); opacity: 1; }
  .session-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .session-time { flex: 0 0 auto; color: var(--vscode-descriptionForeground); font-size: .92em; }
  .run-line { display: flex; gap: 6px; align-items: baseline; padding: 2px 0; font-size: .85em; }
  .run-agent { flex: 0 0 auto; white-space: nowrap; }
  .run-time { flex: 0 0 auto; }
  .run-task { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .layout {
    flex: 1 1 auto;
    min-height: 0;
    display: grid;
    grid-template-rows: minmax(0, 1.5fr) minmax(0, 1fr);
    gap: 0;
  }
  .column {
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: 10px;
  }
  .column + .column {
    padding-top: 6px;
    border-top: 1px solid var(--vscode-widget-border, rgba(128, 128, 128, .28));
  }
  .column-title {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin: 0 0 6px;
    padding: 2px 0 6px;
    font-size: .9em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: .04em;
    color: var(--vscode-descriptionForeground);
    background: var(--vscode-sideBar-background, var(--vscode-editor-background));
  }
  .column-count { font-size: .95em; font-weight: 400; letter-spacing: 0; opacity: .8; }
  .panel { margin-top: 14px; }
  .panel h2 { font-size: .9em; text-transform: uppercase; letter-spacing: .04em; color: var(--vscode-descriptionForeground); margin: 0 0 6px; }
  .panel.warn ul { margin: 0; padding-left: 18px; color: var(--warn); font-size: .85em; }
  .empty { padding: 16px 4px; color: var(--vscode-descriptionForeground); }
</style>
</head>
<body>
<header>
  <div class="title">进度总览</div>
  ${header}
  <div class="row">
    <input id="filter" type="search" placeholder="筛选项目…" aria-label="筛选项目">
    <button id="refresh" type="button">刷新</button>
  </div>
</header>
${body}
<script nonce="${options.nonce}">
  const vscode = acquireVsCodeApi();
  const refresh = document.getElementById('refresh');
  if (refresh) refresh.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
  const filter = document.getElementById('filter');
  if (filter) {
    filter.addEventListener('input', () => {
      const needle = filter.value.trim().toLowerCase();
      for (const card of document.querySelectorAll('.card')) {
        card.style.display = !needle || (card.dataset.search || '').includes(needle) ? '' : 'none';
      }
    });
    filter.focus();
  }
  document.addEventListener('click', (event) => {
    const target = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'open-folder') {
      event.preventDefault();
      vscode.postMessage({ type: 'openFolder', path: target.dataset.path || '' });
    } else if (action === 'open-session') {
      event.preventDefault();
      vscode.postMessage({
        type: 'openSession',
        sessionId: target.dataset.id || '',
        root: target.dataset.root || '',
        title: target.dataset.title || '',
      });
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target;
    if (!target || target.dataset === undefined || target.dataset.action !== 'open-folder') return;
    event.preventDefault();
    vscode.postMessage({ type: 'openFolder', path: target.dataset.path || '' });
  });
</script>
</body>
</html>`;
}
