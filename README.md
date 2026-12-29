# Agent 进度与团队任务看板

在 VS Code 编辑器标签页里同时查看多个项目的 Agent 会话、待办、团队视图与近期交付，并用内置的团队任务看板（Trello 式列 / 卡片）管理手工任务。项目进度与团队视图只读本地数据；任务看板写入本机 JSON 文件，不将数据上传到网络。

English: A local-first VS Code dashboard combining the project progress Kanban (sessions, todos, team view, Git, runs) with a Team Task Dashboard-style board (columns, cards, priorities, comments, views, GitHub Issues) in one webview.

## 功能

- VS Code 启动后在编辑器标签页打开 Dashboard；Activity Bar 的 **Agent 看板** 入口可查看侧栏看板，并用视图标题栏按钮重新打开编辑器标签页或刷新。
- 顶部标签页在 **任务看板**（插件启用时默认显示）与 **项目进度** 之间切换；项目进度内的「团队 / 项目进度」按钮切换团队视图。
- 节流刷新：自动刷新（监听会话状态目录和团队记忆目录、运行中会话复查、兜底检查）最快每 30 秒一次；有会话正在运行时每 `activeCheckSeconds`（默认 30 秒）复查一次，无会话运行时按 `progressCheckSeconds`（默认 30 秒）兜底检查。页面上的「刷新」按钮可立即手动刷新（项目进度与任务看板两个标签页都有）。状态栏显示上次检查时间与运行中的会话数。
- 刷新采用原地更新：只替换看板主体，保留筛选关键词与滚动位置，不会把视图弹回顶部。
- Kanban 泳道：待办、进行中、已阻塞、已完成、未跟踪。
- 按项目查看 Git 分支、未提交变更、待办统计、活跃会话与近期交付。
- 看板下方为「进行中会话待办 / 最近收工台账」左右各半的两列：左列列出正在运行会话里未完成的事项，点击条目即可打开对应会话；面板过窄（宽度 < 720px，例如侧边栏）时自动回退为上下两行。
- **团队视图**：标题栏「团队 / 项目进度」按钮切换。按功能分成 7 个区：① 团队概览 KPI（工单、槽位、待决、编制、干预率、看板未完成，样本不足报 null）；② 工单流转（人工待决 → 执行中 → 已结束三段泳道；「工作中」同时列出当前运行中的会话卡片，点击打开会话）；③ 团队分组（按 `memory/agents/<slug>/profile.md` 的 `domains` 把代理分成调度与编排 / 软件产品交付 / 数据与佐证 / 报告与演示 / 工程设计与仿真 / 专项分析，未登记成员兜底；每人显示 router/worker、domain、技能、open / 待审阅 / 受阻 / 失败 / 收工 / 看板卡片）；④ **任务看板（Team Task Dashboard）**：只读融合 team-task-dashboard 的 `data/board.json`——列与卡片（优先级 P0–P3、负责人、标签、截止日期、评论/活动计数）、逾期/今日/未来 7 天到期提醒、负责人负载（并匹配到团队成员）、聚合活动流与 `team-feedback.jsonl` 手动调整回传；⑤ 调度控制（3+1 槽位占用与待决 `human_action`）；⑥ 记忆资产（L0/L1/L2、技能引用、工具卡、收工运行、资产登记类型与图谱关系）；⑦ 最近收工。数据来自 `agentProgress.memoryRoot` 下的 `agents/*/profile.md`、`tickets/tickets.db`（只读）、`graph/graph.json`、`assets/registry.md` 与 `l0/l1/l2`，以及可选的 `agentProgress.taskBoardPath`，缺失时只告警不崩溃。
- 过滤项目与任务；可打开项目目录或 Copilot 会话。
- 项目卡片上的「＋ 加入任务看板」会在任务看板「待办池」创建一张跟进卡片（带上项目目录与当前会话标题）。
- 导出聚合进度快照 JSON。
- 数据只在本机扫描；不需要账号、API key 或远端服务。

### 团队任务看板

数据模型与交互沿用 [team-task-dashboard](https://github.com/Rickythomas2008/team-task-dashboard)（每列卡片、评论 / 活动时间线），但直接运行在 VS Code webview 中，不需要启动本地 HTTP 服务：

- **列**：新建列、双击标题重命名、删除空列。
- **卡片**：行内快速添加（回车保存）、弹窗编辑标题 / 描述 / 优先级 P0–P3 / 负责人 / 标签 / 截止日期、删除；列间拖拽与列内排序，松手即持久化。
- **评论 / 活动流**：卡片弹窗内评论（Ctrl+Enter 发送、可删除）+ 移动事件时间线；卡片显示 💬 计数。
- **搜索与筛选**：按标题 / 描述 / 标签搜索，按负责人筛选；视图预设（搜索 + 成员筛选 + 视图模式，存在本地）。
- **多视图**：看板 / 列表 / 日历（按截止日期）/ Issues（`gh` CLI）/ 动态（聚合移动、评论与手动调整）。
- **到期提醒**：逾期 / 今日到期高亮与明细弹窗；有新到期卡片时发送一次 VS Code 通知。
- **手动调整回传**：拖拽移动写入同目录的 `team-feedback.jsonl`，顶栏「手动调整」显示未读数量。
- **导入 / 导出**：导出任务看板 JSON；导入替换前自动快照到 `backups/board-<时间戳>.json`，可直接导入原 team-task-dashboard 的 `data/board.json`。
- **GitHub Issues 同步**（可选）：配置 `agentProgress.githubRepo` 且本机 `gh` 已登录时，可从 GitHub 导入 open issues、在 Issues 视图批量/单条导入看板，并把卡片推送为 Issue（按 `gh` 编号幂等）。
- **待办池 / 本周待办排期**：`待办池` 是总池与第一步任务认领队列（卡片上显示 `队列 #N`，按首次录入时间从老到新排列）；`本周待办` 是按周容量计算的储备与排期。工具栏显示「周容量 / 并发 / 平均耗时 / 空位 / 待办池」并可点「排期本周」立即重排；`agentProgress.scheduleAuto` 默认开启，任务看板每次变更或打开时自动把最老的待办池卡片排入本周待办。
- **成员名册**：默认内置 22 个团队 sub-agent 名称作为负责人候选。

> 任务看板标签页编辑的是本机任务看板文件（`agentProgress.taskBoardFile`）；团队视图里的「任务看板（Team Task Dashboard）」分区只读展示 team-task-dashboard 的 `data/board.json`（`agentProgress.taskBoardPath`）。两者数据源独立，可在看板标签页点「导入」把后者的 board.json 复制进本机任务看板再编辑。

### 待办池与本周待办

两列的分工与自动分类口径：

- **待办池 Backlog 是总池**，也是第一步认领位置。卡片按**首次录入时间**（`createdAt`）排队，**最老的卡片先执行**；看板把待办池按 FIFO 排序并在卡片上标 `队列 #N`，认领 / 排期都按这个顺序取卡。数组顺序在排期时同步为 FIFO 顺序（同时间戳按卡片 id 稳定排序）。
- **本周待办 To Do 是本周的储备与排期**：当各 sub-agent / 团队已认领、正在执行的任务达到并发上限时，本周待办存放接下来要做的卡片，其数量由周容量约束。
- **周容量** = `有效并发 × 每周工时 ÷ 平均任务时长`，向下取整：
  - 每周工时默认 `168 h`（24×7 天，`agentProgress.scheduleWeekHours`）；
  - 平均任务时长取历史上已完成卡片（评审 / 验收、已完成）从**领取（claim / delegate）到执行完成（execute / accept）**的时长均值；没有历史时用 `agentProgress.scheduleDefaultTaskHours`（默认 8 h）；
  - 有效并发 = `min(团队并发上限, 成员数 × 每成员并发上限)`：`scheduleTeamConcurrency` 默认 4（3 常规槽 + 1 保留槽；0 = 不设团队上限），`scheduleAgentConcurrency` 默认 1（每名成员同时执行的任务数上限）。
- **已占用容量** = 本周已完成（`done` 且验收时间落在本周，周一 00:00 起）+ 评审 / 验收 + 进行中 + 本周待办里已领取（有负责人）的卡片；剩余空位用于本周待办。
- **排期动作**（自动或点「排期本周」）：先保留已领取的卡片；未领取的本周待办超过空位时，**最新的**超出卡片退回待办池；再从待办池按 FIFO 取最老的卡片补足空位。移动写入 `activity`（`type: schedule`），不写手动调整回传。

### 项目状态推导

项目卡片按已有数据归列，不创建或改写任务：阻塞待办优先；全部待办完成则归「已完成」；否则有进行中待办或运行中会话则归「进行中」；有其他待办则归「待办」；无待办数据则归「未跟踪」。session 数据库中标为阻塞、但其记录的全部前置任务已完成的待办，会按待办状态统计，避免依赖完成后仍残留阻塞。此推导只用于展示，不回写数据库。WIP 数量是进行中项目数的提示，不是任务吞吐或团队绩效指标。

会话活动时间取 `workspace.yaml` 的 `updated_at`、会话记录 `events.jsonl`、`session.db`（含 `-wal`/`-shm`）与会话目录时间中最新的一项：`updated_at` 只在工作区变更时重写，恢复旧会话时会明显滞后。正在工作的宿主会在会话目录留下 `inuse.<pid>.lock`，只要该进程仍存在，会话即计为「运行中」——这比时间窗口更准，尤其是 transcript 暂时安静时。近 24 小时内有活动的会话记为「近 24h 活跃」，近 `runningWindowMinutes`（默认 30 分钟）内有实际写入的会话也记为「运行中」，只有运行中会话才把项目推入「进行中」泳道。项目卡片会显示「正在执行」的会话标题。

### 待办计数口径

项目卡片上的 `N` 来自 `session.db` 的 `todos` 表，不是本插件另建的清单：

- 统计范围：该项目最近 `activeWindowHours`（默认 24 小时）内有活动的会话，最多 12 个；无活跃会话时只读最近一条会话，都没有时才回落到项目内的 `.copilot/todos.json`、`TODO.md`、`AGENTS.md` 复选框。
- 合并方式：以待办 id 合并多个会话，较新会话的同 id 状态覆盖较旧记录；超出活跃窗口的历史会话不计入。
- 状态归类：`done` / `completed` / `complete` 计入「完成」；`in_progress` / `doing` / `active` 计入「进行」；`blocked` 计入「阻塞」；其余状态（含 `pending`）计入「待办」。`total` 是全部记录数。
- 阻塞修正：标为 `blocked` 但 `todo_deps` 中记录的全部前置任务已完成时，按「待办」统计；只用于展示，不回写数据库。

### 进行中会话待办

看板下方「进行中会话待办」与「最近收工台账」左右各占 50% 宽度，左列是「进行中会话待办」：只读当前正在运行（`inuse.<pid>.lock` 存活或在 `runningWindowMinutes` 内写入）的会话，列出其中未完成的待办标题，按「进行中 → 阻塞 → 待办」排序，已完成的条目不显示，最多 60 条。点条目会打开它所属的 Copilot 会话，末尾的浅色文字是项目名。该列表只读，不修改任何待办状态。面板宽度不足 720px 时两列自动回退为上下两行。


### 本地数据与隐私

扩展仅读取这些来源（按配置及本机可用情况）：

- Copilot session-state 中的工作区路径、会话标题、分支和更新时间；相关 session 数据库中的 todo 状态。
- 用户配置的项目根目录中的 Git 分支、未提交文件数与最近提交。
- 项目 `.copilot/todos.json`、`TODO.md` 或 `AGENTS.md` 中的待办。
- 可选的 Copilot memory `agents/*/runs/*/run.json` 交付记录。

读取的数据用于本机 Dashboard 与用户主动导出的 JSON。插件本身不发送遥测、不上传数据。项目扫描根目录默认为空；Copilot 会话仍可用于发现关联项目。用户可在 Settings 中配置 `agentProgress.projectRoots`、`agentProgress.sessionStateRoot`、`agentProgress.memoryRoot` 和 `agentProgress.taskBoardPath`。

任务看板数据保存在 `agentProgress.taskBoardFile`（默认为扩展全局存储目录下的 `task-board.json`）；移动记录追加到同目录的 `team-feedback.jsonl`，导入快照写入同目录 `backups/`。仅当你在界面中点击 GitHub Issues 相关按钮且配置了 `agentProgress.githubRepo` 时，扩展才会调用本机 `gh` CLI 访问 GitHub。

> **兼容性说明：** 打开 Copilot 会话依赖 VS Code 提供的会话命令与 URI scheme；VS Code 可能改变这些接口。会话资源形如 `copilotcli:/<会话 ID>`（Agents 窗口为 `agent-host-copilotcli:/<会话 ID>`），**不带 authority**；带 `//local/` 的写法会让 VS Code 查不到会话而静默无反应。若仍无法打开会话，扩展会提供复制会话链接或打开项目目录的回退选项。

> **会话 ID 与聊天不是同一个 ID：** session-state 目录（`~/.copilot/session-state/<id>`）是 SDK 会话的存储，直接把它当会话资源打开会被 VS Code 拒绝（"Session identity was not advertised by its agent host"）。真正的聊天 ID 记在 VS Code 的 Agent Host 目录 `<globalStorage>/agent-host.db` 的 `chats_v2`（`provider_data.sdkSessionId` ↔ `owner_session_uri`）里，扩展会先用 `node:sqlite` 读它、读不到再退回文本扫描，然后用"拥有该会话的聊天"去打开；只有聊天 ID 未被登记时才继续尝试会话 ID，最后才交给 Agents 窗口（`workbench.action.chat.openSessionInAgentsWindow`）。打开失败时扩展会说明原因，并只在你选择时才打开项目目录。

## 使用

1. 安装扩展并重载 VS Code。
2. Dashboard 会在启动时打开；关闭后点击 Activity Bar 的 **Agent 看板**，再用视图标题栏按钮重开编辑器标签页。
3. 顶部标签页切换 **项目进度** / **任务看板**；任务看板首次打开会创建空看板（5 列 + 团队名册）。
4. 如需查看项目目录中的待办，在 Settings 中添加 `agentProgress.projectRoots`。
5. 复用原 team-task-dashboard 数据：在任务看板工具栏点「导入」选择其 `data/board.json`，或在设置中把 `agentProgress.taskBoardFile` 指向它。

## 设置

| 设置 | 默认值 | 说明 |
|---|---:|---|
| `agentProgress.projectRoots` | `[]` | 扫描根目录。根目录自身是项目时直接收录，否则扫描其一级子目录。 |
| `agentProgress.sessionStateRoot` | 自动 | Copilot session-state 目录。 |
| `agentProgress.memoryRoot` | 自动 | Copilot memory 目录。 |
| `agentProgress.taskBoardPath` | 空 | Team Task Dashboard（team-task-dashboard）仓库目录、`data` 目录或 `board.json` 路径；留空时自动尝试 `TTD_BOARD_PATH` / `TTD_DATA_DIR`、项目根旁、同盘 `repos` / `GitHub` 目录及用户目录 `repos` / `projects` 下的 `team-task-dashboard`。 |
| `agentProgress.sessionLimit` | 300 | 扫描的最近会话数。 |
| `agentProgress.runLimit` | 200 | 读取的最近交付记录数。 |
| `agentProgress.activeWindowHours` | 24 | 会话活跃时间窗口。 |
| `agentProgress.runningWindowMinutes` | 30 | 会话在该分钟数内有实际活动时计为「运行中」，并计入「进行中」泳道。 |
| `agentProgress.progressCheckSeconds` | 30 | 兜底检查间隔（秒），0 关闭。自动刷新最快每 30 秒一次。 |
| `agentProgress.activeCheckSeconds` | 30 | 有会话正在运行时复查的间隔（秒），0 关闭。 |
| `agentProgress.watchSessionFiles` | `true` | 监听会话状态与团队记忆目录，文件变化后自动刷新（最快每 30 秒一次）。 |
| `agentProgress.refreshIntervalMinutes` | 5 | 已弃用，仅当未设置 `progressCheckSeconds` 时生效。 |
| `agentProgress.taskBoardFile` | 空（全局存储） | 任务看板 JSON 路径；留空时使用扩展全局存储目录下的 `task-board.json`。 |
| `agentProgress.githubRepo` | 空（禁用） | GitHub Issues 同步仓库 `owner/repo`，需本机 `gh` 已登录。 |
| `agentProgress.scheduleAuto` | `true` | 任务看板变更或打开时自动按周容量把待办池排入本周待办；关闭后只点「排期本周」时排期。 |
| `agentProgress.scheduleAgentConcurrency` | 1 | 每名团队成员（sub-agent）可同时执行的任务数上限。 |
| `agentProgress.scheduleTeamConcurrency` | 4 | 团队可同时执行的任务数上限（3 常规槽 + 1 保留槽）；0 = 按成员数 × 每成员上限。 |
| `agentProgress.scheduleDefaultTaskHours` | 8 | 没有历史任务时长时的默认单任务耗时（小时）。 |
| `agentProgress.scheduleWeekHours` | 168 | 周容量计算的每周可用工时（24×7 = 168 小时）。 |

## 命令

- **打开 Agent 进度与任务看板**
- **刷新进度**
- **打开 Copilot 会话**
- **导出进度快照 (JSON)**

## 开发

需要 Node.js 与 npm。

```sh
npm ci
npm test
npm run package
```

版本记录见 [CHANGELOG.md](CHANGELOG.md)。

## 许可

MIT，详见 [LICENSE](LICENSE)。
