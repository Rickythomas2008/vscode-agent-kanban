/** Markup + styles for the embedded Team Task Board (ported from team-task-dashboard). */

export const TASK_BOARD_CSS = `
  /* ---------- header view tabs ---------- */
  .header-top { display: flex; align-items: center; gap: 8px; }
  .view-tabs { display: flex; gap: 4px; margin-left: auto; }
  .view-tab {
    padding: 3px 10px; border-radius: 4px; font: inherit; font-size: .85em; cursor: pointer;
    color: var(--vscode-foreground); background: transparent;
    border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.35));
  }
  .view-tab:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.16)); }
  .view-tab.active {
    color: var(--vscode-button-foreground); background: var(--vscode-button-background);
    border-color: var(--vscode-button-background);
  }
  .view-tab:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }

  #view-progress, #view-tasks { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
  #view-progress[hidden], #view-tasks[hidden] { display: none; }
  .progress-tools { flex: 0 0 auto; display: flex; gap: 6px; margin: 0 0 8px; }
  #progress-body { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }

  /* ---------- task board shell ---------- */
  #view-tasks {
    --t-border: var(--vscode-widget-border, rgba(128,128,128,.35));
    --t-muted: var(--vscode-descriptionForeground);
    --t-red: var(--vscode-charts-red, #f14c4c);
    --t-orange: var(--vscode-charts-orange, #d18616);
    --t-blue: var(--vscode-charts-blue, #3794ff);
    --t-green: var(--vscode-charts-green, #89d185);
    min-height: 0;
  }
  .t-toolbar { flex: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 0 0 8px; }
  .t-input {
    padding: 3px 7px; min-width: 0; font: inherit; font-size: .88em; color: var(--vscode-input-foreground);
    background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); border-radius: 4px;
  }
  .t-input:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .t-btn {
    padding: 3px 10px; font: inherit; font-size: .85em; cursor: pointer; border-radius: 4px;
    color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 1px solid transparent;
  }
  .t-btn:hover { background: var(--vscode-button-hoverBackground, var(--vscode-button-background)); }
  .t-btn.t-ghost {
    color: var(--vscode-foreground); background: transparent;
    border-color: var(--vscode-widget-border, rgba(128,128,128,.35));
  }
  .t-btn.t-ghost:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.16)); }
  .t-btn.t-ghost.t-on { color: var(--t-green); border-color: currentColor; font-weight: 600; }
  .t-btn.t-primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .t-btn.t-danger { background: var(--t-red); color: #fff; }
  .t-btn.t-link { background: none; border: none; color: var(--vscode-textLink-foreground); padding: 2px 4px; }
  .t-btn.t-link:hover { background: none; text-decoration: underline; }
  .t-btn:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
  .t-sync { font-size: .8em; color: var(--t-muted); }
  .t-sync.t-ok { color: var(--t-green); }
  .t-sync.t-bad { color: var(--t-red); }
  .t-hidden { display: none !important; }

  .t-board { flex: 1 1 auto; min-height: 0; display: flex; align-items: flex-start; gap: 10px; overflow: auto; padding-bottom: 8px; }
  .t-board.t-list-mode, .t-board.t-calendar-mode, .t-board.t-issues-mode, .t-board.t-activity-mode { display: block; }

  .t-column {
    flex: 0 0 264px; max-height: 100%; display: flex; flex-direction: column;
    padding: 6px; border-radius: 6px; border: 1px solid var(--t-border);
    background: var(--vscode-sideBar-background, rgba(128,128,128,.08));
  }
  .t-column.t-drop-target { outline: 2px dashed var(--t-blue); outline-offset: -2px; }
  .t-column-head { display: flex; align-items: center; gap: 6px; padding: 2px 4px 6px; }
  .t-column-name { flex: 1 1 auto; margin: 0; font-size: .9em; font-weight: 600; word-break: break-word; }
  .t-count { flex: 0 0 auto; font-size: .8em; color: var(--t-muted); white-space: nowrap; }
  .t-col-del {
    flex: 0 0 auto; border: 0; background: transparent; color: var(--t-muted); cursor: pointer;
    font-size: 1em; line-height: 1; padding: 1px 4px; border-radius: 4px; visibility: hidden;
  }
  .t-column:hover .t-col-del { visibility: visible; }
  .t-col-del:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.18)); color: var(--t-red); }
  .t-cards { display: flex; flex-direction: column; gap: 6px; overflow-y: auto; min-height: 4px; padding: 1px; }
  .t-card {
    padding: 7px 9px; border-radius: 5px; cursor: pointer;
    border: 1px solid var(--t-border); background: var(--vscode-editor-background, transparent);
    box-shadow: 0 1px 1px rgba(9, 30, 66, .18);
  }
  .t-card:hover { border-color: var(--vscode-textLink-foreground); }
  .t-card.t-dragging { opacity: .45; transform: rotate(2deg); }
  .t-card, .t-column-name { user-select: none; -webkit-user-select: none; }
  .t-drag-ghost {
    position: fixed; z-index: 30; pointer-events: none; opacity: .92; transform: rotate(2deg);
    padding: 7px 9px; border-radius: 5px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.4));
    background: var(--vscode-editorWidget-background, var(--vscode-editor-background));
    box-shadow: 0 8px 24px rgba(0, 0, 0, .35);
  }
  .t-card-title { margin: 0 0 5px; font-size: .92em; font-weight: 600; word-break: break-word; }
  .t-card-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; font-size: .78em; color: var(--t-muted); }
  .t-chip {
    display: inline-flex; align-items: center; padding: 0 5px; border-radius: 4px; font-size: .92em; line-height: 1.6;
    border: 1px solid currentColor;
  }
  .t-chip.P0 { color: var(--t-red); }
  .t-chip.P1 { color: var(--t-orange); }
  .t-chip.P2 { color: var(--t-blue); }
  .t-chip.P3 { color: var(--t-muted); }
  .t-chip.t-queue { color: var(--t-green); }
  .t-label {
    border-radius: 999px; padding: 0 6px; font-size: .92em; line-height: 1.6;
    color: var(--t-blue); border: 1px solid var(--t-blue);
  }
  .t-chip.t-due.t-soon { color: var(--t-orange); }
  .t-chip.t-due.t-overdue { color: var(--t-red); font-weight: 600; }
  .t-avatar {
    width: 18px; height: 18px; border-radius: 50%; display: inline-grid; place-items: center;
    color: #fff; font-size: 9px; font-weight: 700; flex: 0 0 auto;
  }
  .t-column-foot { flex: 0 0 auto; padding: 4px 1px 0; }
  .t-add-card {
    width: 100%; text-align: left; border: 0; background: transparent; color: var(--t-muted);
    cursor: pointer; padding: 5px; border-radius: 4px; font: inherit; font-size: .88em;
  }
  .t-add-card:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.16)); color: var(--vscode-foreground); }
  .t-compose textarea {
    width: 100%; resize: vertical; padding: 6px; font: inherit; font-size: .9em;
    color: var(--vscode-input-foreground); background: var(--vscode-input-background);
    border: 1px solid var(--vscode-focusBorder); border-radius: 4px;
  }
  .t-new-col-input { width: 100%; }

  /* ---------- list / calendar / issues / activity ---------- */
  .t-list-wrap, .t-cal-wrap, .t-issues-wrap, .t-activity-wrap { max-width: 1100px; margin: 0 auto; padding-bottom: 10px; }
  .t-table { width: 100%; border-collapse: collapse; border-radius: 6px; overflow: hidden; border: 1px solid var(--t-border); }
  .t-table th, .t-table td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--t-border); font-size: .88em; vertical-align: top; }
  .t-table th { font-size: .78em; color: var(--t-muted); background: var(--vscode-sideBar-background, rgba(128,128,128,.08)); }
  .t-table tbody tr { cursor: pointer; }
  .t-table tbody tr:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.12)); }
  .t-cell-title { font-weight: 600; }
  .t-cell-col, .t-num { color: var(--t-muted); white-space: nowrap; }
  .t-state { border-radius: 4px; padding: 0 5px; font-size: .9em; border: 1px solid currentColor; }
  .t-state.t-open { color: var(--t-green); }
  .t-state.t-closed { color: var(--t-blue); }
  .t-cal-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .t-cal-title { margin: 0; font-size: .95em; }
  .t-cal-note { margin-left: auto; font-size: .8em; color: var(--t-muted); }
  .t-cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 5px; }
  .t-cal-dow { text-align: center; font-size: .78em; color: var(--t-muted); padding: 3px 0; }
  .t-cal-cell { min-height: 72px; padding: 5px; border-radius: 5px; border: 1px solid var(--t-border); background: var(--vscode-editor-background, transparent); }
  .t-cal-cell.t-cal-empty { border-color: transparent; background: transparent; }
  .t-cal-cell.t-cal-today { outline: 2px solid var(--t-blue); outline-offset: -2px; }
  .t-cal-day { margin-bottom: 3px; font-size: .78em; color: var(--t-muted); }
  .t-cal-item { margin-bottom: 2px; padding: 2px 4px; border-radius: 4px; font-size: .8em; cursor: pointer; border: 1px solid var(--t-border); }
  .t-cal-item:hover { border-color: var(--t-blue); }
  .t-issues-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 6px; }
  .t-issues-filters { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px; }
  .t-issues-note { margin: 4px 0 8px; font-size: .88em; color: var(--t-muted); }
  .t-issues-chart { margin-bottom: 8px; padding: 8px 10px; border-radius: 6px; border: 1px solid var(--t-border); }
  .t-bar-row { display: flex; align-items: center; gap: 6px; padding: 2px 0; cursor: pointer; }
  .t-bar-label { flex: 0 0 auto; min-width: 80px; max-width: 200px; font-size: .82em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .t-bar-track { flex: 1 1 auto; height: 10px; border-radius: 5px; overflow: hidden; background: var(--vscode-progressBar-background, rgba(128,128,128,.25)); }
  .t-bar-fill { display: block; height: 100%; border-radius: 5px; background: var(--t-blue); }
  .t-bar-n { flex: 0 0 auto; min-width: 18px; text-align: right; font-size: .82em; color: var(--t-muted); }
  .t-activity-list { border-radius: 6px; border: 1px solid var(--t-border); overflow: hidden; }
  .t-activity-item { display: flex; align-items: baseline; gap: 6px; padding: 6px 10px; border-bottom: 1px solid var(--t-border); font-size: .88em; cursor: pointer; }
  .t-activity-item:hover { background: var(--vscode-list-hoverBackground, rgba(128,128,128,.12)); }
  .t-activity-kind { flex: 0 0 auto; border-radius: 4px; padding: 0 5px; font-size: .92em; border: 1px solid currentColor; }
  .t-activity-kind.t-cm { color: var(--t-muted); }
  .t-activity-kind.t-move { color: var(--t-blue); }
  .t-activity-kind.t-manual { color: var(--t-green); }
  .t-activity-who { flex: 0 0 auto; color: var(--t-muted); }
  .t-activity-card { flex: 0 1 auto; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .t-activity-text { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--t-muted); }

  /* ---------- dialogs ---------- */
  .t-modal {
    padding: 0; border-radius: 8px; width: min(540px, 94vw);
    color: var(--vscode-foreground); background: var(--vscode-editorWidget-background, var(--vscode-editor-background));
    border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.4));
    box-shadow: 0 12px 32px rgba(0, 0, 0, .35);
  }
  .t-modal.t-small { width: min(380px, 92vw); }
  .t-modal::backdrop { background: rgba(0, 0, 0, .4); }
  .t-modal-form { display: flex; flex-direction: column; gap: 10px; padding: 14px; }
  .t-modal-title { margin: 0; font-size: 1em; }
  .t-field { display: flex; flex-direction: column; gap: 3px; font-size: .78em; color: var(--t-muted); }
  .t-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .t-modal-actions { display: flex; align-items: center; gap: 6px; margin-top: 2px; }
  .t-spacer { flex: 1 1 auto; }
  .t-thread { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--t-border); }
  .t-thread-title { margin: 0; font-size: .82em; font-weight: 600; color: var(--t-muted); }
  .t-thread-list { display: flex; flex-direction: column; gap: 5px; max-height: 170px; overflow: auto; }
  .t-thread-empty { font-size: .8em; color: var(--t-muted); }
  .t-thread-item { font-size: .8em; border-radius: 5px; padding: 4px 7px; background: var(--vscode-sideBar-background, rgba(128,128,128,.1)); }
  .t-thread-item.t-act { color: var(--t-muted); }
  .t-thread-head { display: flex; align-items: center; gap: 5px; }
  .t-thread-time { font-size: .92em; color: var(--t-muted); }
  .t-thread-body { margin-top: 2px; white-space: pre-wrap; word-break: break-word; }
  .t-thread-del { margin-left: auto; border: 0; background: transparent; color: var(--t-muted); cursor: pointer; font-size: .95em; padding: 0 3px; border-radius: 4px; }
  .t-thread-del:hover { color: var(--t-red); background: var(--vscode-list-hoverBackground, rgba(128,128,128,.18)); }
  .t-thread-compose { display: flex; align-items: flex-end; gap: 6px; }
  .t-thread-compose textarea { flex: 1 1 auto; resize: vertical; }
  .t-alert-list { display: flex; flex-direction: column; gap: 5px; max-height: 50vh; overflow: auto; }
  .t-alert-group { margin: 4px 0 0; font-size: .85em; color: var(--t-muted); }
  .t-alert-item { padding: 5px 7px; border-radius: 5px; cursor: pointer; font-size: .85em; border: 1px solid var(--t-border); }
  .t-alert-item:hover { border-color: var(--t-blue); }
  .t-alert-when { color: var(--t-muted); font-size: .92em; }
  .t-confirm-text { margin: 0; font-size: .9em; white-space: pre-wrap; }
  .t-toast {
    position: fixed; right: 14px; bottom: 14px; z-index: 60; max-width: 420px;
    padding: 8px 12px; border-radius: 6px; font-size: .85em;
    color: var(--vscode-notifications-foreground, var(--vscode-foreground));
    background: var(--vscode-notifications-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-notifications-border, var(--vscode-widget-border, rgba(128,128,128,.4)));
    box-shadow: 0 6px 18px rgba(0, 0, 0, .3); white-space: pre-wrap;
  }
  .t-toast.t-error { border-color: var(--t-red); }
  .t-toast.t-success { border-color: var(--t-green); }
`;

export function renderTaskBoardView(): string {
  return `
<div id="view-tasks" hidden>
  <div class="t-toolbar" role="toolbar" aria-label="任务看板工具栏">
    <input id="t-search" class="t-input" type="search" placeholder="搜索任务…" autocomplete="off" aria-label="搜索任务">
    <select id="t-assignee" class="t-input" title="按成员筛选" aria-label="按成员筛选"></select>
    <select id="t-preset" class="t-input" title="视图预设：保存 / 应用过滤组合" aria-label="视图预设"></select>
    <button id="t-preset-del" class="t-btn t-ghost t-hidden" type="button" title="删除当前预设">×</button>
    <button id="t-view-toggle" class="t-btn t-ghost" type="button" title="切换 看板 / 列表 / 日历 / Issues / 动态 视图">列表视图</button>
    <button id="t-add-column" class="t-btn t-ghost" type="button">＋ 新建列</button>
    <button id="t-export" class="t-btn t-ghost" type="button" title="导出任务看板 JSON">导出</button>
    <button id="t-import" class="t-btn t-ghost" type="button" title="导入任务看板 JSON（自动快照）">导入</button>
    <button id="t-refresh" class="t-btn t-ghost" type="button" title="立即重新扫描并刷新看板（自动刷新最快每 30 秒一次）">刷新</button>
    <button id="t-sync-issues" class="t-btn t-ghost" type="button" title="从 GitHub 导入 open issues（需配置仓库）">同步 Issues</button>
    <button id="t-schedule-run" class="t-btn t-ghost" type="button" title="按周容量与首次录入时间重排：待办池 → 本周待办">排期本周</button>
    <button id="t-alert-chip" class="t-btn t-ghost t-hidden" type="button" title="逾期 / 今日到期任务">到期提醒</button>
    <button id="t-feedback-chip" class="t-btn t-ghost t-hidden" type="button" title="手动拖拽的任务调整记录">手动调整</button>
    <span id="t-sync-status" class="t-sync t-bad" title="在设置中填写 agentProgress.githubRepo（owner/repo）后可用">GitHub 未配置</span>
    <span id="t-schedule-info" class="t-sync" aria-live="polite"></span>
  </div>
  <div id="t-board" class="t-board" aria-label="任务看板"></div>

  <dialog id="t-card-modal" class="t-modal">
    <form id="t-card-form" class="t-modal-form">
      <h2 class="t-modal-title">编辑任务卡片</h2>
      <label class="t-field">标题
        <input id="t-f-title" class="t-input" required>
      </label>
      <label class="t-field">描述
        <textarea id="t-f-desc" class="t-input" rows="4" placeholder="补充背景、验收点、链接…"></textarea>
      </label>
      <div class="t-grid2">
        <label class="t-field">优先级
          <select id="t-f-priority" class="t-input">
            <option value="P0">P0 紧急</option>
            <option value="P1">P1 高</option>
            <option value="P2" selected>P2 中</option>
            <option value="P3">P3 低</option>
          </select>
        </label>
        <label class="t-field">负责人
          <select id="t-f-assignee" class="t-input"></select>
        </label>
        <label class="t-field">截止日期
          <input id="t-f-due" class="t-input" type="date">
        </label>
        <label class="t-field">标签（逗号分隔）
          <input id="t-f-labels" class="t-input" placeholder="v2, 集成">
        </label>
        <label class="t-field">移动到
          <select id="t-f-column" class="t-input"></select>
        </label>
      </div>
      <div class="t-thread">
        <h3 class="t-thread-title">评论 / 活动</h3>
        <div id="t-thread-list" class="t-thread-list"></div>
        <div class="t-thread-compose">
          <textarea id="t-comment-text" class="t-input" rows="2" placeholder="写评论…（Ctrl+Enter 发送）"></textarea>
          <button id="t-comment-send" class="t-btn t-primary" type="button">发送</button>
        </div>
      </div>
      <div class="t-modal-actions">
        <button id="t-push-issue" class="t-btn t-ghost" type="button" title="创建 / 更新 GitHub Issue">推送 Issue</button>
        <button id="t-delete-card" class="t-btn t-danger" type="button">删除</button>
        <span class="t-spacer"></span>
        <button id="t-cancel-card" class="t-btn t-ghost" type="button">取消</button>
        <button id="t-save-card" class="t-btn t-primary" type="submit">保存</button>
      </div>
    </form>
  </dialog>

  <dialog id="t-alert-modal" class="t-modal">
    <div class="t-modal-form">
      <h2 class="t-modal-title">到期提醒</h2>
      <div id="t-alert-list" class="t-alert-list"></div>
      <div class="t-modal-actions">
        <span class="t-spacer"></span>
        <button id="t-alert-close" class="t-btn t-ghost" type="button">关闭</button>
      </div>
    </div>
  </dialog>

  <dialog id="t-feedback-modal" class="t-modal">
    <div class="t-modal-form">
      <h2 class="t-modal-title">手动调整（回传团队）</h2>
      <div id="t-feedback-list" class="t-alert-list"></div>
      <div class="t-modal-actions">
        <span class="t-spacer"></span>
        <button id="t-feedback-close" class="t-btn t-ghost" type="button">关闭</button>
        <button id="t-feedback-read" class="t-btn t-primary" type="button">标为已读</button>
      </div>
    </div>
  </dialog>

  <dialog id="t-confirm-modal" class="t-modal t-small">
    <div class="t-modal-form">
      <p id="t-confirm-text" class="t-confirm-text"></p>
      <div class="t-modal-actions">
        <span class="t-spacer"></span>
        <button id="t-confirm-cancel" class="t-btn t-ghost" type="button">取消</button>
        <button id="t-confirm-ok" class="t-btn t-primary" type="button">确定</button>
      </div>
    </div>
  </dialog>

  <dialog id="t-prompt-modal" class="t-modal t-small">
    <form id="t-prompt-form" class="t-modal-form">
      <p id="t-prompt-text" class="t-confirm-text"></p>
      <input id="t-prompt-input" class="t-input" autocomplete="off">
      <div class="t-modal-actions">
        <span class="t-spacer"></span>
        <button id="t-prompt-cancel" class="t-btn t-ghost" type="button">取消</button>
        <button class="t-btn t-primary" type="submit">确定</button>
      </div>
    </form>
  </dialog>
</div>
<div id="t-toast" class="t-toast t-hidden" role="status" aria-live="polite"></div>`;
}
