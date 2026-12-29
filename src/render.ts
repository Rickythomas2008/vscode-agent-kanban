import { LiveTodo, ProjectInfo, SessionRef, Snapshot, TaskBoardCard, TaskBoardSnapshot, TeamAgentRow, TeamSession, TeamSlot, TeamSnapshot, TeamTicket } from './types';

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

function liveTodoLabel(status: string): string {
  if (status === 'in_progress' || status === 'doing' || status === 'active') return '进行中';
  if (status === 'blocked') return '阻塞';
  return '待办';
}

function liveTodoClass(status: string): string {
  if (status === 'in_progress' || status === 'doing' || status === 'active') return 'progress';
  if (status === 'blocked') return 'blocked';
  return 'pending';
}

/** Open todos of sessions that are running right now; clicking one opens that session. */
function renderLiveTodos(todos: LiveTodo[]): string {
  if (todos.length === 0) {
    return '<div class="empty muted">暂无进行中会话的待办</div>';
  }
  const rows = todos
    .map(
      (todo) => `<button type="button" class="live-todo"
        data-action="open-session"
        data-id="${escapeHtml(todo.sessionId)}"
        data-root="${escapeHtml(todo.projectRoot)}"
        data-title="${escapeHtml(todo.sessionTitle)}"
        title="点击打开该会话&#10;${escapeHtml(todo.title)}&#10;${escapeHtml(todo.projectName)} · ${escapeHtml(
          todo.sessionTitle,
        )}">
        <span class="pill ${liveTodoClass(todo.status)}">${liveTodoLabel(todo.status)}</span>
        <span class="live-todo-title">${escapeHtml(todo.title)}</span>
        <span class="live-todo-meta">${escapeHtml(todo.projectName)}</span>
      </button>`,
    )
    .join('');
  return `<div class="live-todos">${rows}</div>`;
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

const TEAM_PHASES: Array<{ id: string; title: string }> = [
  { id: 'human/delivery-failed', title: '投递失败' },
  { id: 'human/awaiting-answer', title: '待回答' },
  { id: 'human/awaiting-review', title: '待审阅' },
  { id: 'human/blocked-or-failed', title: '受阻/失败' },
  { id: 'working/queued', title: '排队' },
  { id: 'idle', title: '空闲' },
  { id: 'working', title: '工作中' },
  { id: 'ended', title: '已结束' },
];

const TEAM_PHASE_TITLES = new Map(TEAM_PHASES.map((phase) => [phase.id, phase.title]));

const TEAM_BANDS: Array<{ id: string; title: string; phases: string[] }> = [
  { id: 'human', title: '人工待决', phases: ['human/delivery-failed', 'human/awaiting-answer', 'human/awaiting-review', 'human/blocked-or-failed'] },
  { id: 'active', title: '执行中', phases: ['working/queued', 'idle', 'working'] },
  { id: 'ended', title: '已结束', phases: ['ended'] },
];

function renderTeamTicket(ticket: TeamTicket): string {
  const deps = ticket.dependencies.length ? `<span class="muted">依赖 ${escapeHtml(ticket.dependencies.join(', '))}</span>` : '';
  return `<article class="team-item" data-ticket="${escapeHtml(ticket.id)}">
    <div class="team-item-title">${escapeHtml(ticket.title)}</div>
    <div class="team-item-meta"><span class="muted">${escapeHtml(ticket.id)}</span>${ticket.executor ? ` · ${escapeHtml(ticket.executor)}` : ''}</div>
    ${ticket.humanAction ? `<div class="team-human">待决：${escapeHtml(ticket.humanAction)}</div>` : ''}
    ${deps}
  </article>`;
}

function renderTeamSession(session: TeamSession): string {
  return `<button type="button" class="team-item team-session" data-session="${escapeHtml(session.id)}"
    data-action="open-session" data-id="${escapeHtml(session.id)}" data-root="${escapeHtml(session.root)}" data-title="${escapeHtml(session.title)}"
    title="点击打开该会话&#10;${escapeHtml(session.id)}&#10;${escapeHtml(session.root)}">
    <span class="team-session-title"><span class="dot"></span>${escapeHtml(session.title || `会话 ${session.id.slice(0, 8)}`)}</span>
    <span class="team-item-meta"><span class="muted">${escapeHtml(session.project || session.root)}</span>${session.attached ? ' · 已附着运行中' : ' · 近期活动'} · ${escapeHtml(relativeTime(session.updatedAt))}</span>
  </button>`;
}

function renderTeamKpi(value: string, label: string, note: string): string {
  return `<div class="team-kpi">
    <div class="kpi-value">${escapeHtml(value)}</div>
    <div class="kpi-label">${escapeHtml(label)}</div>
    <div class="kpi-note">${escapeHtml(note)}</div>
  </div>`;
}

function renderTeamAgent(agent: TeamAgentRow): string {
  const kind = agent.kind === 'orchestrator' ? 'router' : 'worker';
  const domains = agent.domains.length ? agent.domains.join(', ') : '未登记';
  const skills = agent.skills.length
    ? `${agent.skills.slice(0, 3).join(', ')}${agent.skills.length > 3 ? ` +${agent.skills.length - 3}` : ''}`
    : '无';
  return `<div class="team-agent" data-agent="${escapeHtml(agent.agent)}">
    <div class="team-agent-head">
      <strong>${escapeHtml(agent.name || agent.agent)}</strong>
      <span class="muted">${escapeHtml(agent.agent)}</span>
      <span class="badge kind-${kind}">${kind}</span>
    </div>
    <div class="team-agent-meta muted" title="domains: ${escapeHtml(agent.domains.join(', '))} · skills: ${escapeHtml(agent.skills.join(', '))}">${escapeHtml(domains)} · 技能 ${escapeHtml(skills)}</div>
    <div class="team-agent-stats">
      <span class="chip open">open ${agent.open}</span>
      <span class="chip review">待审阅 ${agent.review}</span>
      <span class="chip blocked">受阻 ${agent.blocked}</span>
      <span class="chip failed">失败 ${agent.failed}</span>
      <span class="muted">收工 ${agent.totalRuns}</span>
      ${agent.boardCards ? `<span class="chip board">看板 ${agent.boardCards} · 未完成 ${agent.boardOpen}${agent.boardOverdue ? ` · 逾期 ${agent.boardOverdue}` : ''}</span>` : ''}
    </div>
  </div>`;
}

const DUE_LABELS: Record<TaskBoardCard['dueState'], string> = {
  overdue: '逾期',
  today: '今日到期',
  soon: '即将到期',
  later: '',
  none: '',
};

function renderTaskBoardCard(card: TaskBoardCard): string {
  const priority = card.priority || 'P2';
  const due = card.due
    ? `<span class="tb-due ${card.dueState}">${DUE_LABELS[card.dueState] ? `${DUE_LABELS[card.dueState]} · ` : ''}${escapeHtml(card.due)}</span>`
    : '';
  const counts = [
    card.commentCount ? `<span class="tb-count" title="评论">评 ${card.commentCount}</span>` : '',
    card.activityCount ? `<span class="tb-count" title="活动记录">动 ${card.activityCount}</span>` : '',
  ].join('');
  return `<article class="tb-card prio-${escapeHtml(priority)}" data-card="${escapeHtml(card.id)}">
    <div class="tb-card-head">
      <span class="tb-prio ${escapeHtml(priority)}">${escapeHtml(priority)}</span>
      <span class="tb-card-title">${escapeHtml(card.title)}</span>
      ${card.gh ? `<span class="muted">#${escapeHtml(card.gh)}</span>` : ''}
    </div>
    <div class="tb-card-meta">
      ${card.assignee ? `<span class="tb-assignee">${escapeHtml(card.assignee)}</span>` : '<span class="muted">未指派</span>'}
      ${card.labels.map((label) => `<span class="tb-label">${escapeHtml(label)}</span>`).join('')}
      ${due}
      ${counts}
    </div>
    ${card.description ? `<div class="tb-card-desc muted">${escapeHtml(card.description)}</div>` : ''}
    ${card.lastMove ? `<div class="tb-card-move muted">最近：${escapeHtml(card.lastMove)}</div>` : ''}
  </article>`;
}

function renderTaskBoard(board: TaskBoardSnapshot | undefined): string {
  if (!board) return '';
  const heading = '任务看板（Team Task Dashboard）';
  if (!board.available) {
    const warnings = (board.warnings ?? []).map((w) => `<li>${escapeHtml(w)}</li>`).join('');
    return `<section class="team-zone" data-zone="board">
      <h2 class="team-zone-title">4 · ${heading} <span class="team-zone-note">team-task-dashboard · data/board.json</span></h2>
      <div class="empty">未发现 Team Task Dashboard 数据。在设置 <code>agentProgress.taskBoardPath</code> 指向 team-task-dashboard 仓库或它的 data 目录后即可显示看板列、卡片、到期提醒与手动调整回传。</div>
      ${warnings ? `<ul class="team-warnings">${warnings}</ul>` : ''}
    </section>`;
  }

  const counts = board.counts;
  const kpis = [
    renderTeamKpi(String(counts.cards), '看板卡片', `未完成 ${counts.open} · 已完成 ${counts.done}`),
    renderTeamKpi(String(counts.overdue), '逾期卡片', counts.overdue ? '需要优先处理' : '无逾期'),
    renderTeamKpi(String(counts.dueToday), '今日到期', counts.dueToday ? '今日需完成' : '无今日到期'),
    renderTeamKpi(String(counts.unassigned), '未指派', `花名册 ${board.roster.length} 人`),
    renderTeamKpi(String(counts.comments), '评论', `活动流 ${board.feed.length} 条 · 最近更新 ${board.updatedAt ? board.updatedAt.slice(0, 10) : '—'}`),
    renderTeamKpi(String(board.feedbackTotal), '手动调整回传', 'team-feedback.jsonl（拖拽/换列）'),
    renderTeamKpi(
      Object.entries(board.priorities).map(([p, n]) => `${p} ${n}`).join(' · ') || '—',
      '优先级分布',
      board.labels.slice(0, 5).map((l) => `${l.label} ${l.count}`).join(' · ') || '无标签',
    ),
  ].join('');

  const columns = board.columns
    .map((column) => {
      const cards = column.cards.length
        ? column.cards.map(renderTaskBoardCard).join('')
        : '<div class="lane-empty">—</div>';
      return `<div class="tb-column${column.done ? ' done' : ''}" data-column="${escapeHtml(column.id)}">
        <h4 class="tb-column-title">${escapeHtml(column.name)}<span class="column-count">${column.cards.length}</span></h4>
        <div class="tb-column-body">${cards}</div>
      </div>`;
    })
    .join('');

  const bucketList = (title: string, cards: TaskBoardCard[], cls: string): string =>
    cards.length
      ? `<div class="tb-bucket ${cls}"><h4 class="tb-bucket-title">${escapeHtml(title)}<span class="column-count">${cards.length}</span></h4><ul>${cards
          .map((card) => `<li><span class="tb-prio ${escapeHtml(card.priority)}">${escapeHtml(card.priority)}</span> ${escapeHtml(card.title)} <span class="muted">${escapeHtml(card.assignee || '未指派')} · ${escapeHtml(card.due)}</span></li>`)
          .join('')}</ul></div>`
      : '';
  const alerts = [
    bucketList('已逾期', board.dueBuckets.overdue, 'overdue'),
    bucketList('今日到期', board.dueBuckets.today, 'today'),
    bucketList('未来 7 天', board.dueBuckets.soon, 'soon'),
  ].join('');
  const alertHtml = alerts ? `<div class="tb-buckets">${alerts}</div>` : '';

  const assigneeRows = board.assignees
    .slice(0, 15)
    .map((row) => `<div class="tb-assignee-row">
      <span class="tb-assignee-name">${escapeHtml(row.assignee)}</span>
      ${row.agent ? `<span class="badge domain">${escapeHtml(row.agent)}</span>` : '<span class="muted">未匹配成员</span>'}
      <span class="muted">总 ${row.total} · 未完成 ${row.open} · 完成 ${row.done}${row.overdue ? ` · <span class="tb-due overdue">逾期 ${row.overdue}</span>` : ''}</span>
    </div>`)
    .join('') || '<div class="empty">暂无负责人统计。</div>';

  const feedRows = board.feed
    .slice(0, 12)
    .map((item) => `<div class="tb-feed-row">
      <span class="run-time muted">${escapeHtml((item.at || '').slice(0, 10))}</span>
      <span class="badge ${item.type === 'move' ? 'domain' : 'muted'}">${escapeHtml(item.type === 'comment' ? '评论' : item.type === 'move' ? '移动' : item.type)}</span>
      <span class="tb-feed-card">${escapeHtml(item.cardTitle)}</span>
      <span class="tb-feed-text">${escapeHtml(item.text)}</span>
      <span class="muted">${escapeHtml(item.author)}</span>
    </div>`)
    .join('') || '<div class="empty">暂无评论与移动记录。</div>';

  const feedbackRows = board.feedback
    .slice()
    .reverse()
    .slice(0, 10)
    .map((entry) => `<div class="tb-feed-row">
      <span class="run-time muted">${escapeHtml((entry.at || '').slice(0, 16).replace('T', ' '))}</span>
      <span class="tb-feed-card">${escapeHtml(entry.title)}</span>
      <span class="tb-feed-text muted">${escapeHtml(entry.from)} → ${escapeHtml(entry.to)}</span>
      <span class="muted">${escapeHtml(entry.author)}</span>
    </div>`)
    .join('') || '<div class="empty">暂无手动调整回传。</div>';

  return `<section class="team-zone" data-zone="board">
    <h2 class="team-zone-title">4 · ${heading} <span class="team-zone-note">${escapeHtml(board.title)} · ${escapeHtml(board.path)}</span></h2>
    <div class="team-kpis">${kpis}</div>
    ${alertHtml}
    <div class="tb-columns">${columns}</div>
    <div class="team-bottom">
      <div class="team-pane">
        <h3 class="team-subtitle">负责人负载<span class="column-count">${board.assignees.length}</span></h3>
        <div class="tb-assignees">${assigneeRows}</div>
      </div>
      <div class="team-pane">
        <h3 class="team-subtitle">活动流<span class="column-count">${board.feed.length}</span></h3>
        <div class="tb-feed">${feedRows}</div>
        <h3 class="team-subtitle">手动调整回传（team-feedback.jsonl）<span class="column-count">${board.feedbackTotal}</span></h3>
        <div class="tb-feed">${feedbackRows}</div>
      </div>
    </div>
  </section>`;
}

function renderTeam(team: TeamSnapshot | undefined): string {
  if (!team) {
    return `<section id="team-view" class="team-view" hidden><div class="empty">暂无团队数据。</div></section>`;
  }
  const warningHtml = team.warnings.length
    ? `<ul class="team-warnings">${team.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`
    : '';

  const runningSessions = team.runningSessions ?? [];
  const bandCounts = new Map<string, number>();
  const bands = TEAM_BANDS.map((band) => {
    const lanes = band.phases
      .map((phaseId) => {
        const tickets = team.tickets.filter((ticket) => ticket.phase === phaseId);
        const sessions = phaseId === 'working' ? runningSessions : [];
        const items = `${sessions.map(renderTeamSession).join('')}${tickets.map(renderTeamTicket).join('')}`;
        const count = tickets.length + sessions.length;
        const sessionNote = sessions.length ? `<span class="team-lane-note">含 ${sessions.length} 个运行中会话</span>` : '';
        return `<div class="team-lane" data-phase="${escapeHtml(phaseId)}">
          <h4 class="team-lane-title">${escapeHtml(TEAM_PHASE_TITLES.get(phaseId) ?? phaseId)}<span class="column-count">${count}</span>${sessionNote}</h4>
          <div class="team-lane-body">${items || '<div class="lane-empty">—</div>'}</div>
        </div>`;
      })
      .join('');
    const count =
      band.phases.reduce((n, phaseId) => n + team.tickets.filter((ticket) => ticket.phase === phaseId).length, 0) +
      (band.phases.includes('working') ? runningSessions.length : 0);
    bandCounts.set(band.id, count);
    return `<div class="team-band" data-band="${band.id}">
      <h3 class="team-band-title">${escapeHtml(band.title)}<span class="column-count">${count}</span></h3>
      <div class="team-band-lanes">${lanes}</div>
    </div>`;
  }).join('');

  const memberCount = team.groups.reduce((n, group) => n + group.agents.length, 0);
  const metric = team.metrics.interruptionsPerFinishedTask === null
    ? `样本不足（${team.metrics.finishedTickets}/${team.metrics.minSample}）`
    : `${(team.metrics.interruptionsPerFinishedTask * 100).toFixed(1)}%（${team.metrics.finishedTickets} 张结束工单）`;

  const overview = [
    renderTeamKpi(
      String(team.tickets.length),
      '工单总数',
      `人工待决 ${bandCounts.get('human') ?? 0} · 执行中 ${bandCounts.get('active') ?? 0} · 已结束 ${bandCounts.get('ended') ?? 0}`,
    ),
    renderTeamKpi(
      String(runningSessions.length),
      '运行中会话',
      `host lock 或近期活动（${team.slots.busy.length} 个槽位占用）`,
    ),
    renderTeamKpi(
      `${team.slots.regular - team.slots.free.length}/${team.slots.regular}`,
      '常规槽位占用',
      `另有 ${team.slots.reserved} 保留槽（人工跟进） · 活跃占用 ${team.slots.busy.length}`,
    ),
    renderTeamKpi(
      String(team.pending.length),
      '待决 human_action',
      team.pending.length ? '需要人才能解除阻塞' : '当前无待人工决定',
    ),
    renderTeamKpi(
      `${team.groups.length} 组 / ${memberCount} 人`,
      '团队编制',
      '按 domain / 主职分组，含零活动成员',
    ),
    renderTeamKpi(
      team.metrics.interruptionsPerFinishedTask === null ? '样本不足' : `${(team.metrics.interruptionsPerFinishedTask * 100).toFixed(1)}%`,
      '干预率',
      metric,
    ),
    ...(team.taskBoard?.available
      ? [
          renderTeamKpi(
            String(team.taskBoard.counts.open),
            '看板未完成',
            `共 ${team.taskBoard.counts.cards} 卡 · 逾期 ${team.taskBoard.counts.overdue} · 今日 ${team.taskBoard.counts.dueToday}`,
          ),
        ]
      : []),
  ].join('');

  const slotByNumber = new Map<number, TeamSlot>();
  for (const row of team.slots.busy) if (!slotByNumber.has(row.slot)) slotByNumber.set(row.slot, row);
  const slotChips: string[] = [];
  for (let slot = 1; slot <= team.slots.regular; slot += 1) {
    const row = slotByNumber.get(slot);
    slotChips.push(
      row
        ? `<div class="slot-chip busy"><span class="slot-no">槽 ${slot}</span><span class="slot-state">${escapeHtml(row.state)}</span>
            <div class="slot-ticket">${escapeHtml(row.ticket)}</div><div class="slot-exec muted">${escapeHtml(row.executor)}</div></div>`
        : `<div class="slot-chip free"><span class="slot-no">槽 ${slot}</span><span class="muted">空闲</span></div>`,
    );
  }
  const extraBusy = team.slots.busy.filter((row) => row.slot < 1 || row.slot > team.slots.regular);
  slotChips.push(`<div class="slot-chip reserved"><span class="slot-no">保留槽</span><span class="muted">人工跟进 / 状态查询</span>${extraBusy
    .map((row) => `<div class="slot-ticket">${escapeHtml(row.ticket)} · ${escapeHtml(row.executor)} · ${escapeHtml(row.state)}</div>`)
    .join('')}</div>`);

  const pendingRows = team.pending
    .map((row) => `<li><strong>${escapeHtml(row.title)}</strong> — ${escapeHtml(row.humanAction)} <span class="muted">(${escapeHtml(row.ticket)})</span></li>`)
    .join('');

  const groupCards = team.groups
    .map((group) => {
      const counts = group.counts;
      return `<article class="team-group" data-group="${escapeHtml(group.id)}">
        <div class="team-group-title">${escapeHtml(group.title)}<span class="column-count">${counts.agents} 人</span></div>
        <div class="team-group-desc muted">${escapeHtml(group.description)}</div>
        <div class="team-group-meta">
          ${group.domains.map((domain) => `<span class="badge domain">${escapeHtml(domain)}</span>`).join('')}
          <span class="muted">open ${counts.open} · 待审阅 ${counts.review} · 受阻 ${counts.blocked} · 失败 ${counts.failed} · 收工 ${counts.runs}${counts.boardOpen || counts.boardOverdue ? ` · 看板未完成 ${counts.boardOpen}${counts.boardOverdue ? `（逾期 ${counts.boardOverdue}）` : ''}` : ''}</span>
        </div>
        <div class="team-group-agents">${group.agents.map(renderTeamAgent).join('') || '<div class="empty">无成员</div>'}</div>
      </article>`;
    })
    .join('') || '<div class="empty">尚未发现团队成员（需要 memory/agents/&lt;slug&gt;/profile.md 或收工记录）。</div>';

  const assets = team.assets;
  const registryTypes = Object.entries(assets.registryByType)
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => `${type} ${count}`)
    .join(' · ');
  const assetTiles = [
    renderTeamKpi(String(assets.l0), 'L0 摘要', 'append-only 收工回流'),
    renderTeamKpi(String(assets.l1), 'L1 原子', '带来源与生命周期'),
    renderTeamKpi(String(assets.l2), 'L2 场景', '域知识条目'),
    renderTeamKpi(String(assets.skills), '技能引用', '团队编制内使用'),
    renderTeamKpi(String(assets.tools), '工具卡', '可复用工具记录'),
    renderTeamKpi(String(assets.runs), '收工运行', 'run.json 记录'),
    renderTeamKpi(String(assets.registry), '资产登记', registryTypes || 'registry.md 无类型行'),
    renderTeamKpi(
      team.graph ? `${team.graph.nodes}/${team.graph.edges}` : '—',
      '图谱节点/边',
      team.graph
        ? `L1 ${team.graph.atoms} · runs ${team.graph.runs} · tools ${team.graph.tools} · derived_from ${team.graph.derivedFrom} · supersedes ${team.graph.supersedes} · conflict ${team.graph.conflict}`
        : '未找到 graph.json',
    ),
  ].join('');

  const recentRuns = (team.recentRuns ?? []).slice(0, 20);
  const recentHtml = recentRuns.length
    ? recentRuns
        .map((run) => `<div class="run-line">
          <span class="run-time muted">${escapeHtml((run.closedAt || '').slice(0, 10))}</span>
          <span class="run-agent">${escapeHtml(run.agent)}</span>
          <span class="run-task">${escapeHtml(run.task)}</span>
          <span class="badge ${outcomeClass(run.outcome)}">${escapeHtml(run.outcome || '—')}</span>
        </div>`)
        .join('')
    : '<div class="empty">暂无收工记录。</div>';

  return `<section id="team-view" class="team-view" hidden>
    <div class="team-head">
      <div class="title">团队视图 · 工单 / 团队分组 / 任务看板 / 调度控制 / 记忆资产</div>
      <div class="meta">${team.available ? `工单 ${team.tickets.length} 张` : '工单库不可用'} · 运行中会话 ${runningSessions.length} 个 · ${team.groups.length} 组 ${memberCount} 人${team.taskBoard?.available ? ` · 看板 ${team.taskBoard.counts.open}/${team.taskBoard.counts.cards} 卡未完成（逾期 ${team.taskBoard.counts.overdue}）` : ''} · 槽位可用 ${team.slots.free.length}/${team.slots.regular}（+${team.slots.reserved} 保留） · 待决 ${team.pending.length} · 干预率 ${metric}</div>
      ${warningHtml}
    </div>
    <section class="team-zone" data-zone="overview">
      <h2 class="team-zone-title">1 · 团队概览 <span class="team-zone-note">KPI（样本不足报 null）</span></h2>
      <div class="team-kpis">${overview}</div>
    </section>
    <section class="team-zone" data-zone="tickets">
      <h2 class="team-zone-title">2 · 工单流转 <span class="team-zone-note">人工待决 → 执行中 → 已结束</span></h2>
      ${bands}
    </section>
    <section class="team-zone" data-zone="teams">
      <h2 class="team-zone-title">3 · 团队分组 <span class="team-zone-note">${team.groups.length} 组 · ${memberCount} 人 · 按 domain / 主职</span></h2>
      <div class="team-groups">${groupCards}</div>
    </section>
    ${renderTaskBoard(team.taskBoard)}
    <section class="team-zone" data-zone="control">
      <h2 class="team-zone-title">5 · 调度控制 <span class="team-zone-note">槽位占用与人工待决</span></h2>
      <div class="team-bottom">
        <div class="team-pane">
          <h3 class="team-subtitle">槽位占用（${team.slots.regular} 常规 + ${team.slots.reserved} 保留）</h3>
          <div class="slot-grid">${slotChips.join('')}</div>
        </div>
        <div class="team-pane">
          <h3 class="team-subtitle">待决 human_action<span class="column-count">${team.pending.length}</span></h3>
          ${pendingRows ? `<ul class="team-list">${pendingRows}</ul>` : '<div class="empty">无待决问题。</div>'}
        </div>
      </div>
    </section>
    <section class="team-zone" data-zone="assets">
      <h2 class="team-zone-title">6 · 记忆资产与关系 <span class="team-zone-note">L0–L3 · 技能 · 图谱 · 登记</span></h2>
      <div class="team-kpis">${assetTiles}</div>
    </section>
    <section class="team-zone" data-zone="runs">
      <h2 class="team-zone-title">7 · 最近收工 <span class="team-zone-note">最近 ${recentRuns.length} 条（共 ${assets.runs} 条）</span></h2>
      <div class="team-recent">${recentHtml}</div>
    </section>
  </section>`;
}

function renderLayout(snapshot: Snapshot): string {
  const liveTodos = snapshot.liveTodos ?? [];
  return `
    <div class="layout">
      <section class="column column-progress" aria-labelledby="column-progress">
        <h2 class="column-title" id="column-progress">项目进度 · Kanban<span class="column-count">${snapshot.projects.length}</span></h2>
        <main id="board-container">${renderBoard(snapshot)}</main>
        ${renderWarnings(snapshot)}
      </section>
      <section class="column column-runs">
        <div class="runs-split">
          <div class="runs-pane" role="region" aria-labelledby="column-live-todos">
            <h2 class="column-title" id="column-live-todos">进行中会话待办<span class="column-count">${liveTodos.length}</span></h2>
            <div class="pane-body">${renderLiveTodos(liveTodos)}</div>
          </div>
          <div class="runs-pane" role="region" aria-labelledby="column-runs">
            <h2 class="column-title" id="column-runs">最近收工台账<span class="column-count">${snapshot.recentRuns.length}</span></h2>
            <div class="pane-body">${renderRunsList(snapshot)}</div>
          </div>
        </div>
      </section>
    </div>${renderTeam(snapshot.team)}`;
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
  /* Zero flex-basis: with auto the basis is the full content height, so a long lane or todo
     list shrinks the whole column to 0 and everything overflows instead of scrolling. */
  #content { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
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
  #board-container { flex: 1 1 0; min-height: 0; }
  .board-wrap { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .method-note { flex: 0 0 auto; padding: 0 0 6px; color: var(--vscode-descriptionForeground); font-size: .8em; }
  .board { display: grid; grid-template-columns: repeat(5, minmax(220px, 1fr)); gap: 8px; flex: 1 1 0; min-height: 0; overflow: auto; align-items: stretch; }
  .lane { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 6px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.28)); border-radius: 5px; background: var(--vscode-editor-background, transparent); }
  .lane-title { display: flex; flex: 0 0 auto; align-items: center; gap: 6px; margin: 0 0 6px; font-size: .85em; font-weight: 600; }
  .lane-count { color: var(--vscode-descriptionForeground); font-weight: 400; }
  .lane-body { flex: 1 1 0; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .lane-empty { padding: 12px 4px; font-size: .85em; text-align: center; }
  .wip { margin-left: auto; color: var(--vscode-descriptionForeground); font-size: .78em; font-weight: 400; white-space: nowrap; }
  .wip.over-limit { color: var(--bad); font-weight: 600; }
  .board[data-wip-over="true"] .lane[data-lane="in-progress"] { border-color: var(--bad); }
  .column-progress { display: flex; flex-direction: column; }
  .column-progress > .column-title { flex: 0 0 auto; }
  .layout {
    flex: 1 1 0;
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
  .column-runs { display: flex; flex-direction: column; overflow: hidden; padding-bottom: 0; }
  .runs-split { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: minmax(0, 1fr); column-gap: 10px; flex: 1 1 0; min-height: 0; }
  .runs-pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .runs-pane + .runs-pane { padding-left: 10px; border-left: 1px dashed var(--vscode-widget-border, rgba(128,128,128,.28)); }
  /* Two columns need room; the sidebar webview is too narrow for them, so fall back to rows there. */
  @media (max-width: 720px) {
    .runs-split { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) minmax(0, 1fr); }
    .runs-pane + .runs-pane { padding-left: 0; padding-top: 4px; border-left: none; border-top: 1px dashed var(--vscode-widget-border, rgba(128,128,128,.28)); }
  }
  .pane-body { flex: 1 1 0; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding-bottom: 6px; }
  .live-todos { display: flex; flex-direction: column; gap: 2px; }
  .live-todo {
    display: flex; align-items: baseline; gap: 6px; width: 100%;
    padding: 3px 4px; border: none; border-radius: 3px; text-align: left; font: inherit; font-size: .88em;
    color: var(--vscode-foreground); background: transparent; cursor: pointer;
  }
  .live-todo:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.16)); }
  .live-todo:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .live-todo-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .live-todo-meta { flex: 0 0 auto; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--vscode-descriptionForeground); font-size: .92em; }
  .panel { margin-top: 14px; }
  .panel h2 { font-size: .9em; text-transform: uppercase; letter-spacing: .04em; color: var(--vscode-descriptionForeground); margin: 0 0 6px; }
  .panel.warn ul { margin: 0; padding-left: 18px; color: var(--warn); font-size: .85em; }
  .empty { padding: 16px 4px; color: var(--vscode-descriptionForeground); }
  .team-view { flex: 1 1 0; min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: 8px; padding-bottom: 8px; }
  .team-view[hidden] { display: none; }
  .team-head { flex: 0 0 auto; }
  .team-meta { margin-top: 4px; font-size: .8em; color: var(--vscode-descriptionForeground); }
  .team-warnings { margin: 4px 0 0; padding-left: 18px; color: var(--warn); font-size: .82em; }
  .team-zone { flex: 0 0 auto; min-width: 0; padding: 7px 9px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.28)); border-radius: 6px; background: var(--vscode-editorWidget-background, transparent); }
  .team-zone-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; margin: 0 0 6px; font-size: .86em; font-weight: 600; }
  .team-zone-note, .team-subtitle { font-size: .82em; font-weight: 400; color: var(--vscode-descriptionForeground); }
  .team-subtitle { display: flex; align-items: baseline; gap: 6px; margin: 0 0 4px; font-weight: 600; }
  .team-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 6px; }
  .team-kpi { min-width: 0; padding: 5px 7px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.22)); border-radius: 5px; }
  .kpi-value { font-size: 1.25em; font-weight: 600; line-height: 1.2; }
  .kpi-label { font-size: .8em; color: var(--vscode-descriptionForeground); }
  .kpi-note { margin-top: 2px; font-size: .76em; color: var(--vscode-descriptionForeground); overflow-wrap: anywhere; }
  .team-band + .team-band { margin-top: 8px; }
  .team-band-title { display: flex; align-items: baseline; gap: 6px; margin: 0 0 4px; font-size: .82em; font-weight: 600; color: var(--vscode-descriptionForeground); }
  .team-band-lanes { display: grid; grid-template-columns: repeat(4, minmax(150px, 1fr)); gap: 6px; }
  .team-band[data-band="active"] .team-band-lanes { grid-template-columns: repeat(3, minmax(150px, 1fr)); }
  .team-band[data-band="ended"] .team-band-lanes { grid-template-columns: minmax(0, 1fr); }
  .team-lane { min-width: 0; min-height: 64px; padding: 5px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.28)); border-radius: 5px; background: var(--vscode-editor-background, transparent); }
  .team-lane-title { display: flex; align-items: baseline; gap: 6px; margin: 0 0 4px; font-size: .8em; font-weight: 600; color: var(--vscode-descriptionForeground); }
  .team-lane-body { display: flex; flex-direction: column; gap: 4px; }
  .team-item { padding: 4px 5px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.25)); border-radius: 4px; font-size: .82em; }
  .team-item-title { font-weight: 600; overflow-wrap: anywhere; }
  .team-item-meta { color: var(--vscode-descriptionForeground); font-size: .9em; }
  .team-human { color: var(--warn); margin-top: 2px; }
  .team-lane-note { margin-left: auto; font-size: .85em; font-weight: 400; color: var(--ok); }
  .team-session { display: block; width: 100%; text-align: left; font: inherit; font-size: .82em; color: var(--vscode-foreground); background: transparent; cursor: pointer; }
  .team-session:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.16)); }
  .team-session:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .team-session-title { display: flex; align-items: center; gap: 5px; font-weight: 600; overflow-wrap: anywhere; }
  .team-session .dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--ok); }
  .team-groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 8px; align-items: start; }
  .team-group { min-width: 0; padding: 6px 7px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.24)); border-radius: 5px; background: var(--vscode-editor-background, transparent); }
  .team-group-title { display: flex; align-items: baseline; gap: 6px; font-size: .88em; font-weight: 600; }
  .team-group-desc { margin-top: 2px; font-size: .78em; }
  .team-group-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 4px 0 6px; font-size: .78em; }
  .badge.domain, .badge.kind-router, .badge.kind-worker { font-size: .9em; }
  .badge.domain { color: var(--accent); }
  .badge.kind-router { color: var(--ok); }
  .badge.kind-worker { color: var(--vscode-descriptionForeground); }
  .team-group-agents { display: flex; flex-direction: column; gap: 4px; }
  .team-agent { padding: 4px 5px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.22)); border-radius: 4px; font-size: .82em; }
  .team-agent-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px; }
  .team-agent-meta { margin-top: 1px; font-size: .85em; overflow-wrap: anywhere; }
  .team-agent-stats { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 2px; font-size: .85em; }
  .chip.open { color: var(--accent); }
  .chip.review { color: var(--warn); }
  .chip.blocked, .chip.failed { color: var(--bad); }
  .team-bottom { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
  .team-pane { min-width: 0; }
  .slot-grid { display: flex; flex-wrap: wrap; gap: 6px; }
  .slot-chip { flex: 1 1 120px; min-width: 0; padding: 5px 7px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.25)); border-radius: 5px; font-size: .82em; }
  .slot-chip.busy { border-color: var(--accent); }
  .slot-chip.free { color: var(--vscode-descriptionForeground); }
  .slot-chip.reserved { border-style: dashed; }
  .slot-no { font-weight: 600; margin-right: 5px; }
  .slot-state { color: var(--warn); }
  .slot-ticket { font-size: .92em; margin-top: 2px; overflow-wrap: anywhere; }
  .slot-exec { font-size: .88em; }
  .team-list { margin: 0; padding-left: 18px; font-size: .85em; }
  .team-list li + li { margin-top: 3px; }
  .team-recent { display: flex; flex-direction: column; gap: 1px; }
  .chip.board { color: var(--accent); }
  .tb-columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 6px; margin: 8px 0; }
  .tb-column { min-width: 0; padding: 5px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.28)); border-radius: 5px; background: var(--vscode-editor-background, transparent); }
  .tb-column.done { border-color: var(--ok); }
  .tb-column-title { display: flex; align-items: baseline; gap: 6px; margin: 0 0 4px; font-size: .8em; font-weight: 600; color: var(--vscode-descriptionForeground); }
  .tb-column-body { display: flex; flex-direction: column; gap: 4px; }
  .tb-card { padding: 4px 5px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.25)); border-left-width: 3px; border-radius: 4px; font-size: .82em; }
  .tb-card.prio-P0 { border-left-color: var(--bad); }
  .tb-card.prio-P1 { border-left-color: var(--warn); }
  .tb-card.prio-P2 { border-left-color: var(--accent); }
  .tb-card.prio-P3 { border-left-color: var(--vscode-descriptionForeground); }
  .tb-card-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; }
  .tb-card-title { font-weight: 600; overflow-wrap: anywhere; }
  .tb-card-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; margin-top: 2px; font-size: .9em; }
  .tb-card-desc { margin-top: 2px; font-size: .88em; overflow-wrap: anywhere; }
  .tb-card-move { margin-top: 2px; font-size: .82em; }
  .tb-prio { padding: 0 4px; border-radius: 3px; font-size: .78em; font-weight: 600; border: 1px solid currentColor; }
  .tb-prio.P0 { color: var(--bad); }
  .tb-prio.P1 { color: var(--warn); }
  .tb-prio.P2 { color: var(--accent); }
  .tb-prio.P3 { color: var(--vscode-descriptionForeground); }
  .tb-assignee { font-weight: 600; }
  .tb-label { padding: 0 4px; border-radius: 8px; font-size: .82em; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.35)); color: var(--vscode-descriptionForeground); }
  .tb-due { font-size: .86em; }
  .tb-due.overdue { color: var(--bad); font-weight: 600; }
  .tb-due.today { color: var(--warn); font-weight: 600; }
  .tb-due.soon { color: var(--warn); }
  .tb-count { color: var(--vscode-descriptionForeground); font-size: .86em; }
  .tb-buckets { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 6px; margin-bottom: 6px; }
  .tb-bucket { padding: 5px 7px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.25)); border-radius: 5px; font-size: .82em; }
  .tb-bucket.overdue { border-color: var(--bad); }
  .tb-bucket.today { border-color: var(--warn); }
  .tb-bucket-title { display: flex; align-items: baseline; gap: 6px; margin: 0 0 3px; font-size: .95em; }
  .tb-bucket ul { margin: 0; padding-left: 16px; }
  .tb-bucket li + li { margin-top: 2px; }
  .tb-assignees, .tb-feed { display: flex; flex-direction: column; gap: 1px; margin-bottom: 8px; }
  .tb-assignee-row, .tb-feed-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px; padding: 2px 0; font-size: .82em; }
  .tb-assignee-name { font-weight: 600; }
  .tb-feed-card { font-weight: 600; }
  .tb-feed-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
  @media (max-width: 720px) {
    .team-band-lanes, .team-band[data-band="active"] .team-band-lanes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .team-band[data-band="ended"] .team-band-lanes { grid-template-columns: minmax(0, 1fr); }
    .team-bottom { grid-template-columns: minmax(0, 1fr); }
  }
</style>
</head>
<body>
<header>
  <div class="title">进度总览</div>
  <div class="meta" id="meta">${escapeHtml(content.summary)}</div>
  <div class="row">
    <input id="filter" type="search" placeholder="筛选项目…" aria-label="筛选项目">
    <button id="team-toggle" type="button" aria-pressed="false">团队</button>
    <button id="refresh" type="button">刷新</button>
  </div>
</header>
<div id="content">${content.body}</div>
<script nonce="${options.nonce}">
  const vscode = acquireVsCodeApi();
  const refresh = document.getElementById('refresh');
  if (refresh) refresh.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
  const filter = document.getElementById('filter');
  const teamToggle = document.getElementById('team-toggle');
  let teamOpen = false;
  function applyTeamView() {
    const view = document.getElementById('team-view');
    const layout = document.querySelector('.layout');
    if (!view) return;
    view.hidden = !teamOpen;
    if (layout) layout.style.display = teamOpen ? 'none' : '';
    if (teamToggle) {
      teamToggle.textContent = teamOpen ? '项目进度' : '团队';
      teamToggle.setAttribute('aria-pressed', String(teamOpen));
    }
  }
  if (teamToggle) {
    teamToggle.addEventListener('click', () => {
      teamOpen = !teamOpen;
      applyTeamView();
    });
  }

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
    const paneScrolls = Array.from(document.querySelectorAll('.pane-body')).map((el) => el.scrollTop);
    const columnScrolls = Array.from(document.querySelectorAll('.column')).map((el) => el.scrollTop);
    const teamView = document.getElementById('team-view');
    const teamScroll = teamView ? teamView.scrollTop : 0;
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
    document.querySelectorAll('.pane-body').forEach((el, index) => {
      if (paneScrolls[index] !== undefined) el.scrollTop = paneScrolls[index];
    });
    document.querySelectorAll('.column').forEach((el, index) => {
      if (columnScrolls[index] !== undefined) el.scrollTop = columnScrolls[index];
    });
    applyTeamView();
    applyFilter();
    const nextTeam = document.getElementById('team-view');
    if (nextTeam && teamScroll) nextTeam.scrollTop = teamScroll;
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
