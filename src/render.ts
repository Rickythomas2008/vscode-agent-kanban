import { ProjectInfo, SessionRef, Snapshot } from './types';

export type RenderOptions = {
  nonce: string;
  cspSource: string;
};

const WIP_LIMIT = 3;

type LaneId = 'pending' | 'in-progress' | 'blocked' | 'done' | 'untracked';

const LANES: Array<{ id: LaneId; title: string }> = [
  { id: 'pending', title: '待办' },
  { id: 'in-progress', title: '进行中' },
  { id: 'blocked', title: '已阻塞' },
  { id: 'done', title: '已完成' },
  { id: 'untracked', title: '未跟踪' },
];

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
  const sessionCount = project.todoSessions ?? 0;
  const source =
    project.todoSource === 'session.db' && sessionCount > 1
      ? `${project.todoSource}（${sessionCount} 个会话）`
      : project.todoSource || '未知';
  return `
    <div class="bar" title="${todos.done}/${todos.total} 完成">${segments}</div>
    <div class="counts">
      <span class="pill pending">待办 ${todos.pending}</span>
      <span class="pill progress">进行 ${todos.inProgress}</span>
      <span class="pill done">完成 ${todos.done}</span>
      <span class="pill blocked">阻塞 ${todos.blocked}</span>
      <span class="muted">来源 ${escapeHtml(source)}</span>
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
      return `<button type="button" class="session${session.active ? ' active' : ''}${session.live ? ' live' : ''}"
        data-action="open-session"
        data-id="${escapeHtml(session.id)}"
        data-root="${escapeHtml(project.root)}"
        data-title="${escapeHtml(label)}"
        title="点击打开该会话&#10;${escapeHtml(session.id)}&#10;${session.live ? '运行中 · ' : ''}最近活动 ${escapeHtml(
          session.updatedAt,
        )}&#10;${escapeHtml(session.cwd)}">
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

function laneForProject(project: ProjectInfo): LaneId {
  const todos = project.todos;
  if (todos?.blocked) return 'blocked';
  if (todos && todos.total > 0 && todos.done === todos.total) return 'done';
  // "In progress" must mean work that is actually moving: an in-progress todo, or a session that
  // produced activity inside the running window. Sessions merely touched in the last 24h are idle.
  if (todos?.inProgress || project.runningSessions > 0) return 'in-progress';
  if (todos && todos.total > 0) return 'pending';
  return 'untracked';
}

function renderLiveLine(project: ProjectInfo): string {
  const current = project.current;
  if (!current) return '';
  const title = current.title.length > 90 ? `${current.title.slice(0, 90)}…` : current.title;
  return `<div class="live-line" title="${escapeHtml(`${current.title}\n${current.cwd}`)}">
      <span class="dot live"></span>
      <span class="live-label">正在执行</span>
      <span class="live-title">${escapeHtml(title)}</span>
      <span class="muted">${relativeTime(current.updatedAt)}</span>
    </div>`;
}

function renderProject(project: ProjectInfo): string {
  const branch = project.git?.branch || project.branch || '';
  const dirty = project.git?.dirty ?? 0;
  const search = `${project.name} ${project.root} ${branch} ${project.current?.title ?? ''} ${project.runs
    .map((run) => `${run.task} ${run.summary}`)
    .join(' ')}`;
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
  <article class="card" data-state="${laneForProject(project)}" data-search="${escapeHtml(search.toLowerCase())}">
    <div class="card-head">
      <button type="button" class="pname link" data-action="open-folder" data-path="${escapeHtml(
        project.root,
      )}" title="在新窗口打开 ${escapeHtml(project.root)}">${escapeHtml(project.name)}</button>
      ${branch ? `<span class="badge branch">${escapeHtml(branch)}</span>` : ''}
      ${dirty > 0 ? `<span class="badge dirty">${dirty} 待提交</span>` : '<span class="badge clean">干净</span>'}
      ${
        project.runningSessions > 0
          ? `<span class="badge live" title="正在运行${project.current ? `：${escapeHtml(project.current.title)}` : '（最近有会话活动）'}">${project.runningSessions} 运行中</span>`
          : ''
      }
      ${
        project.activeSessions > project.runningSessions
          ? `<span class="badge active" title="近 24 小时有过会话活动（不代表正在运行）">${project.activeSessions} 近 24h 活跃</span>`
          : ''
      }
    </div>
    <button type="button" class="path link" data-action="open-folder" data-path="${escapeHtml(project.root)}" title="在新窗口打开项目文件夹">${escapeHtml(
      project.root,
    )}</button>
    ${renderLiveLine(project)}
    ${renderTodoBlock(project)}
    <div class="foot">会话 ${project.sessions.length}${
      project.runningSessions > 0 ? ` · 运行中 ${project.runningSessions}` : ''
    } · 最近活动 ${relativeTime(project.lastActivity)}</div>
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

function renderLane(lane: { id: LaneId; title: string }, projects: ProjectInfo[]): string {
  const cards = projects.length ? projects.map(renderProject).join('') : '<div class="lane-empty muted">无项目</div>';
  const wipCount = lane.id === 'in-progress' ? projects.length : undefined;
  const wip =
    wipCount === undefined
      ? ''
      : `<span class="wip${wipCount > WIP_LIMIT ? ' over-limit' : ''}" data-wip-count>${wipCount} / ${WIP_LIMIT} WIP</span>`;
  return `<section class="lane" data-lane="${lane.id}" aria-labelledby="lane-${lane.id}">
    <h3 class="lane-title" id="lane-${lane.id}">${lane.title}<span class="lane-count" data-lane-count>${projects.length}</span>${wip}</h3>
    <div class="lane-body">${cards}</div>
  </section>`;
}

function renderBoard(snapshot: Snapshot): string {
  if (snapshot.projects.length === 0) {
    return '<div class="empty">未发现项目。请在设置 agentProgress.projectRoots 中添加项目目录。</div>';
  }
  const lanes = LANES.map((lane) =>
    renderLane(
      lane,
      snapshot.projects.filter((project) => laneForProject(project) === lane.id),
    ),
  ).join('');
  const inProgressCount = snapshot.projects.filter((project) => laneForProject(project) === 'in-progress').length;
  return `<div class="board-wrap">
    <div class="method-note">轻量 Kanban · 项目卡按待办、会话与阻塞数据归列 · 只读</div>
    <div class="board" data-wip-over="${inProgressCount > WIP_LIMIT}">${lanes}</div>
  </div>`;
}

function renderLayout(snapshot: Snapshot): string {
  return `
    <div class="layout">
      <section class="column column-progress" aria-labelledby="column-progress">
        <h2 class="column-title" id="column-progress">项目进度 · Kanban<span class="column-count">${snapshot.projects.length}</span></h2>
        <main id="board-container">${renderBoard(snapshot)}</main>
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

/** Snapshot fragment the webview swaps in place, so refresh keeps scroll position and the filter. */
export type DashboardContent = {
  summary: string;
  body: string;
};

export function renderContent(snapshot: Snapshot | undefined): DashboardContent {
  if (!snapshot) return { summary: '正在扫描…', body: '<div class="empty">正在扫描…</div>' };
  return {
    summary: `更新于 ${relativeTime(snapshot.generatedAt)} · ${snapshot.projects.length} 个项目 · ${snapshot.recentRuns.length} 条收工记录`,
    body: renderLayout(snapshot),
  };
}

export function renderHtml(snapshot: Snapshot | undefined, options: RenderOptions): string {
  const content = renderContent(snapshot);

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
  #content { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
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
  .live-line { display: flex; align-items: center; gap: 6px; margin-top: 6px; font-size: .85em; color: var(--ok); }
  .live-line .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ok); }
  .live-label { font-weight: 600; }
  .live-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge.active { color: var(--vscode-descriptionForeground); }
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
  .session.active .dot { background: var(--vscode-descriptionForeground); opacity: .75; }
  .session.live .dot { background: var(--ok); opacity: 1; }
  .session-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .session-time { flex: 0 0 auto; color: var(--vscode-descriptionForeground); font-size: .92em; }
  .run-line { display: flex; gap: 6px; align-items: baseline; padding: 2px 0; font-size: .85em; }
  .run-agent { flex: 0 0 auto; white-space: nowrap; }
  .run-time { flex: 0 0 auto; }
  .run-task { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #board-container { flex: 1 1 auto; min-height: 0; }
  .board-wrap { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .method-note { flex: 0 0 auto; padding: 0 0 6px; color: var(--vscode-descriptionForeground); font-size: .8em; }
  .board { display: grid; grid-template-columns: repeat(5, minmax(220px, 1fr)); gap: 8px; min-height: 0; height: 100%; overflow: auto; align-items: stretch; }
  .lane { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 6px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.28)); border-radius: 5px; background: var(--vscode-editor-background, transparent); }
  .lane-title { display: flex; flex: 0 0 auto; align-items: center; gap: 6px; margin: 0 0 6px; font-size: .85em; font-weight: 600; }
  .lane-count { color: var(--vscode-descriptionForeground); font-weight: 400; }
  .lane-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .lane-empty { padding: 12px 4px; font-size: .85em; text-align: center; }
  .wip { margin-left: auto; color: var(--vscode-descriptionForeground); font-size: .78em; font-weight: 400; white-space: nowrap; }
  .wip.over-limit { color: var(--bad); font-weight: 600; }
  .board[data-wip-over="true"] .lane[data-lane="in-progress"] { border-color: var(--bad); }
  .column-progress { display: flex; flex-direction: column; }
  .column-progress > .column-title { flex: 0 0 auto; }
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
  <div class="meta" id="meta">${escapeHtml(content.summary)}</div>
  <div class="row">
    <input id="filter" type="search" placeholder="筛选项目…" aria-label="筛选项目">
    <button id="refresh" type="button">刷新</button>
  </div>
</header>
<div id="content">${content.body}</div>
<script nonce="${options.nonce}">
  const vscode = acquireVsCodeApi();
  const refresh = document.getElementById('refresh');
  if (refresh) refresh.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
  const filter = document.getElementById('filter');

  function applyFilter() {
    const needle = filter ? filter.value.trim().toLowerCase() : '';
    for (const card of document.querySelectorAll('.card')) {
      card.hidden = Boolean(needle) && !(card.dataset.search || '').includes(needle);
    }
    for (const lane of document.querySelectorAll('.lane')) {
      const visibleCount = lane.querySelectorAll('.card:not([hidden])').length;
      const count = lane.querySelector('[data-lane-count]');
      if (count) count.textContent = String(visibleCount);
      const wip = lane.querySelector('[data-wip-count]');
      if (wip) {
        wip.textContent = String(visibleCount) + ' / ${WIP_LIMIT} WIP';
        wip.classList.toggle('over-limit', visibleCount > ${WIP_LIMIT});
        const board = lane.closest('.board');
        if (board) board.dataset.wipOver = String(visibleCount > ${WIP_LIMIT});
      }
    }
  }

  // In-place refresh: replace the dashboard body and keep filter text and scroll offsets, so a
  // background update never yanks the view away from where the user is reading.
  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || message.type !== 'snapshot') return;
    const meta = document.getElementById('meta');
    if (meta) meta.textContent = message.summary || '';
    const board = document.querySelector('.board');
    const boardScroll = board ? { left: board.scrollLeft, top: board.scrollTop } : undefined;
    const laneScrolls = Array.from(document.querySelectorAll('.lane-body')).map((el) => el.scrollTop);
    const columnScrolls = Array.from(document.querySelectorAll('.column')).map((el) => el.scrollTop);
    const content = document.getElementById('content');
    if (!content) return;
    content.innerHTML = message.body || '';
    const nextBoard = document.querySelector('.board');
    if (nextBoard && boardScroll) {
      nextBoard.scrollLeft = boardScroll.left;
      nextBoard.scrollTop = boardScroll.top;
    }
    document.querySelectorAll('.lane-body').forEach((el, index) => {
      if (laneScrolls[index] !== undefined) el.scrollTop = laneScrolls[index];
    });
    document.querySelectorAll('.column').forEach((el, index) => {
      if (columnScrolls[index] !== undefined) el.scrollTop = columnScrolls[index];
    });
    applyFilter();
  });

  if (filter) {
    filter.addEventListener('input', applyFilter);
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
