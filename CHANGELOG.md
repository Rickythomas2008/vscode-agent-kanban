# Changelog

## 0.8.0 - 2026-12-29

- 插件启用 / 打开 Dashboard 时默认显示 **任务看板** 标签页：`renderHtml` 初始把 `data-tab="tasks"` 置为 active 并隐藏 `#view-progress`，webview 客户端默认 `tab: 'tasks'` 并在 init 调 `setTab(state.tab)` 应用；「项目进度」标签页仍可一键切换（任务看板默认视图下不再自动聚焦隐藏的项目筛选框）。基于 0.7.0 调和（reconcile）PR #2，保留 0.7.0 的刷新 / 排期 / Issues 改动。

## 0.7.0 - 2026-12-29

- **待办池 / 本周待办分类与排期**：`待办池` 作为总池与第一步认领队列，按卡片首次录入时间（`createdAt`）FIFO 排队，最老的先执行（卡片显示 `队列 #N`，待办池列按 FIFO 展示与存储）；`本周待办` 作为储备与排期，按周容量自动分类：`周容量 = floor(有效并发 × 每周工时 ÷ 平均任务时长)`，有效并发 = `min(teamConcurrency, rosterSize × agentConcurrency)`，平均任务时长取历史完成卡片 `claim/delegate → execute/accept` 时长均值（无历史用 `scheduleDefaultTaskHours`），每周工时默认 168h（24×7）。已占用容量 = 本周已完成 + 评审/验收 + 进行中 + 待办里已领取；超空位的未领取卡片（最新优先）退回待办池，再从待办池按 FIFO 补足空位，自动写 `schedule` 活动。
- 新设置：`agentProgress.scheduleAuto`（默认 true）、`scheduleAgentConcurrency`（默认 1）、`scheduleTeamConcurrency`（默认 4）、`scheduleDefaultTaskHours`（默认 8）、`scheduleWeekHours`（默认 168）。任务看板工具栏新增「排期本周」按钮与周容量 / 并发 / 平均耗时 / 空位 / 待办池提示（含公式 tooltip），`taskBoard` webview 消息与首屏脚本携带 `schedule` 计划；新增 `boardSchedule` 消息。实现位于 `src/core/taskSchedule.ts` 与 `TaskBoardStore.scheduleWeek()`。
- Fix `describeGhFailure` typing so `tsc` accepts `ExecFileException.code` (`string | number | null`) and the extension builds cleanly.
- Throttle dashboard auto-refresh to at most once every 30 s: file-watch refreshes now share the same 30 s floor (`WATCH_MIN_INTERVAL_MS` 5 s → 30 s, renamed `MIN_AUTO_REFRESH_MS`) and `agentProgress.activeCheckSeconds` defaults to 30 s instead of 20 s. `progressCheckSeconds` stays at 30 s.
- Add a **刷新** button to the 任务看板 toolbar (next to 导出 / 导入) that refreshes immediately: it re-scans the snapshot, re-pushes the task board and shows a 「已刷新」 toast. The 项目进度 刷新 button now also re-pushes the task board and toasts.
- GitHub Issues 同步修复：`agentProgress.githubRepo` 现接受 `owner/repo`、`https://github.com/owner/repo(.git)`、`git@github.com:owner/repo` 写法；非字符串 / 空 / 格式无效返回可理解的错误提示（不再 unhandledRejection 导致点击无反应）；新增 `[gh]` 日志；工具栏 chip 显示实际仓库；配置变更时推送 `ghConfig` 并清空 Issues 缓存。新增 `test/github.test.js`。

## 0.6.0 - 2026-12-29

- Merge the local 0.5.0 task-board work with the remote 0.5.1 line from `origin/main` (PR #1 diff review + reconciliation):
  - Keep the 0.5.1 team-view **任务看板（Team Task Dashboard）** zone (read-only `data/board.json` integration via `agentProgress.taskBoardPath`, due buckets, assignee workload matched to team members, activity feed, manual-move feedback), per-member 看板 chips, per-group 看板未完成 counts and the 看板未完成 KPI.
  - Keep the interactive **任务看板** tab (local board store, columns/cards/comments/activity, drag-and-drop, list / calendar / issues / activity views, presets, due alerts and notifications, manual-move feedback, import/export with backups, optional GitHub Issues sync) and the **＋ 加入任务看板** project-card action, plus `agentProgress.taskBoardFile` and `agentProgress.githubRepo`.
  - Split the two task-board modules to avoid the add/add collision: `src/core/taskBoard.ts` stays the read-only Team Task Dashboard reader; the editable store lives in `src/core/taskBoardStore.ts` (tests in `test/taskBoardStore.test.js`).
  - 30-second fallback check default, team view, live todos pane and Agent Host chat opening are unchanged.

## 0.5.1 - 2026-12-29

- Change the fallback progress check interval (`agentProgress.progressCheckSeconds`) default from 300 s to 30 s; explicit user settings and the legacy `refreshIntervalMinutes` fallback are unchanged. Update docs and tests to the 30 s default.

## 0.5.0 - 2026-12-29

- Integrate the **team-task-dashboard** artifact into the team view as a new 任务看板 zone (read-only): columns and cards from `data/board.json` with P0–P3 priority, assignee, labels, due date, comment / activity counts and latest move; overdue / due-today / next-7-days reminders; priority and label distribution; assignee workload (`team.assignees`) matched to team members (including the `FreeCAD Cooling Designer` alias); aggregated comment + activity feed; and the `team-feedback.jsonl` manual-move feedback log.
- New setting `agentProgress.taskBoardPath` (also `--board` / `--task-board` CLI flags; when empty, auto-discovers `TTD_BOARD_PATH` / `TTD_DATA_DIR`, a `team-task-dashboard` folder beside project roots, under the same drive's `repos` / `GitHub` folders, or under the user's `repos` / `projects` folders). The board data folder is watched so external dashboard edits refresh the view.
- Carry board assignments into the existing 0.4.x team view: per-member 看板 / 未完成 / 逾期 chips, per-group 看板未完成 counts, and an overview KPI for open board cards. Missing or invalid board data degrades to an in-zone hint without breaking the team view.
- Add `taskBoard.test.js` covering board parsing, due buckets, feedback feed, assignee matching, rendering and `--team --board` CLI output.

## 0.4.2 - 2026-12-21

- Fill the team view **工作中** lane with the sessions running right now (in addition to `phase = working` tickets): each running session is a card with title, project, attached/recent marker and relative time, clickable to open the chat. The lane count, the 执行中 band count and the header meta now include running sessions.
- Add a **运行中会话** KPI to 团队概览 and expose `runningSessions` on the `--team` JSON snapshot. `--team` now reuses the scanned snapshot instead of re-reading tickets separately, so it stays consistent with the project board.
- Add a test covering the working lane cards, counts and open-session attributes.

## 0.4.1 - 2026-12-21

- Rework the **团队视图** into six functional zones: 团队概览 KPI, 工单流转（人工待决 → 执行中 → 已结束）, 团队分组, 调度控制（3+1 槽位 + 待决 `human_action`）, 记忆资产（L0/L1/L2、技能引用、工具卡、收工运行、资产登记类型、图谱关系）and 最近收工.
- Group agents by the `domains` recorded in `memory/agents/<slug>/profile.md` instead of showing a flat list: 调度与编排 / 软件产品交付 / 数据与佐证 / 报告与演示 / 工程设计与仿真 / 专项分析, with 未登记成员 as fallback. The roster now includes agents with no runs or tickets, shows router/worker (from `_tools/agent_catalog.py`), domains, skills and per-agent open / 待审阅 / 受阻 / 失败 / 收工 counts.
- Extend the team JSON snapshot with `groups`, `assets` (including registry counts by type) and `recentRuns`; ignore the `_template` run record; keep team scroll offset and the toggle's `aria-pressed` state across in-place refresh.
- Add tests for domain grouping, the ungrouped fallback, asset counts and the six zone markers.

## 0.4.0 - 2026-12-21

- Add a **团队视图** (toggle button in the dashboard header): read-only ticket lanes for the seven auto-delegation phases plus ended, 3+1 slot occupancy, pending `human_action` decisions, and per-agent recent closeouts / blocked / failed counts.
- Read team data from `~/.copilot/memory/tickets/tickets.db` with `node:sqlite` in read-only mode, plus `memory/graph/graph.json` and `memory/assets/registry.md`; missing or older databases degrade with a warning instead of breaking the dashboard. Metrics with fewer than 10 finished tickets report a null interruption rate.
- Add CLI `--team [--memory <root>]` to print the team snapshot JSON, and include a compact `team` summary in `--full`/summary output.
- Keep the existing project board, in-place refresh, filter, scroll retention and local-only privacy behavior unchanged. Add team tests to the smoke suite.

## 0.3.1 - 2026-12-08

- Lay out「进行中会话待办」and「最近收工台账」as two equal columns instead of two stacked rows; each pane keeps its own scroll, and a panel narrower than 720px (the sidebar webview) falls back to the stacked layout.

- Fix session links still dead for Agent Host sessions: a session-state folder is an SDK session, not a chat, so `copilotcli:/<folder id>` is refused by VS Code ("Session identity was not advertised by its agent host"). The extension now reads the Agent Host catalog (`<globalStorage>/agent-host.db`, `chats_v2.provider_data.sdkSessionId` → `owner_session_uri`) through `node:sqlite`, with a text-scan fallback for hosts without it, and opens **the chat that owns the session**. On this machine that maps 331 sessions to their chats, 137 of them registered and openable.
- Ask the Agents window (`workbench.action.chat.openSessionInAgentsWindow`) to reveal the chat when no editor tab appears; the fallback dialog now states the reason and only opens the project folder when you pick that action (it used to open a window unconditionally, after claiming it already had).
- Log the resolved owner and catalog source on every open attempt, so the output channel explains a dead click instead of repeating the generic warning.

## 0.3.0 - 2026-12-01

- Split the bottom-right region in half: the new "进行中会话待办" pane lists the open todos (titles, not just counts) of sessions that are running right now, ranked in-progress → blocked → pending, up to 60 items; clicking an item opens its session.
- Fix session links doing nothing: a session resource is `copilotcli:/<sessionId>` (or `agent-host-copilotcli:/<sessionId>`) and carries **no authority**. The previous `…://local/<sessionId>` shape never resolved, so clicking a todo or session row revealed nothing. The command is now verified by the session tab it opens, and revealing an already open session counts as success.
- Read the `title` column of the session todo table (falling back to the todo id when a row has no title) so the running list can show what each todo actually is.
- Keep each pane's scroll position when the dashboard refreshes in place.
- Fix the collapsed height chain (`flex-basis` was the full content height) that let lanes and the ledger spill out of their boxes; the board and the two stacked panes now fill the viewport and scroll internally.
- Document where the project todo counts come from (sources, merge rule, status buckets, blocked-dependency relaxation).

## 0.2.0 - 2026-12-01

- Watch the Copilot session-state and team-memory folders and refresh the board about 1–2 s after a session writes its transcript, todo database or run record; the 300 s timer is now only a fallback.
- Re-check every `agentProgress.activeCheckSeconds` (default 20 s) while any session is running, so progress keeps moving even when no file change is observed.
- Treat `inuse.<pid>.lock` with a live process as "running", so a working session is not missed when its transcript is quiet or its timestamps are stale; a lock left by a closed host is ignored.
- Show the currently executing session title on the project card ("正在执行"), and add the running session count to the status bar.
- Include `session.db-wal` / `session.db-shm` in activity timestamps and in the todo cache key, and keep the last good todos when a read races a writer.
- Refresh in place: only the board body is replaced, so the filter text and scroll position survive background updates.
- New settings: `agentProgress.watchSessionFiles` (default on) and `agentProgress.activeCheckSeconds` (default 20).

## 0.1.9 - 2026-11-27

- Check project progress on a background timer every 300 seconds (`agentProgress.progressCheckSeconds`), including while the dashboard is closed; the status bar shows the last check time and cadence.
- Log every check with its trigger and duration, and skip overlapping checks instead of queuing them.
- Deprecate `refreshIntervalMinutes`; it is still honoured when explicitly set.

## 0.1.8 - 2026-11-27

- Derive session activity from the newest of `workspace.yaml`, `events.jsonl`, `session.db` and folder timestamps so resumed conversations no longer look days old.
- Add a "running" state (default 30 minutes of real activity) and only send running projects to the in-progress lane; day-long activity is labelled separately.
- Aggregate project todos over the recently active sessions instead of the newest session only, merging repeated todo ids with the newest status.

## 0.1.7 - 2026-11-27

- Treat a blocked session todo as pending once all of its recorded prerequisites are complete; keep session data read-only.

## 0.1.6 - 2026-11-27

- Restore an Activity Bar sidebar view with actions to reopen the editor dashboard and refresh data.
- Run the local-data extension in the UI host to avoid remote-host path mismatches.

## 0.1.5 - 2026-11-26

- Add a persistent status bar shortcut to reopen the dashboard after its editor tab is closed.

## 0.1.4 - 2026-11-26

- Remove machine-specific project-root defaults.
- Add Marketplace metadata, privacy details, a PNG listing icon, and release documentation.

## 0.1.3 - 2026-11-26

- Open the dashboard in an editor tab when the extension activates.
- Remove the Activity Bar container and sidebar view.
- Keep the dashboard command for reopening the tab.

## 0.1.2 - 2026-11-26

- Add read-only Kanban lanes for pending, in-progress, blocked, completed, and untracked projects.
- Show an in-progress WIP indicator and prioritize blocked projects.
- Filter projects by recent execution records.

## 0.1.1

- Open project folders and Copilot sessions from the dashboard.
- Verify editor-tab session opening and provide fallback actions.

## 0.1.0

- Aggregate local project, session, todo, Git, and closeout data.
- Add the VS Code dashboard and JSON snapshot export.
