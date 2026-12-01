# Agent 项目进度看板

在 VS Code 编辑器标签页查看多个项目的 Agent 会话、待办、Git 状态与近期交付。Dashboard 只读本地数据，不将数据上传到网络。

English: A read-only, local-first Kanban dashboard for project activity, todos, Git status, and recent agent runs in VS Code.

## 功能

- VS Code 启动后在编辑器标签页打开 Dashboard；Activity Bar 的 **项目进度看板** 入口可查看侧栏看板，并用视图标题栏按钮重新打开编辑器标签页或刷新。
- 近实时刷新：监听会话状态目录和团队记忆目录，会话一写入（transcript、session.db、收工记录）就自动刷新看板，约 1–2 秒生效；有会话正在运行时每 20 秒再复查一次，无会话运行时按 `progressCheckSeconds`（默认 300 秒）兜底检查。状态栏显示上次检查时间与运行中的会话数。
- 刷新采用原地更新：只替换看板主体，保留筛选关键词与滚动位置，不会把视图弹回顶部。
- Kanban 泳道：待办、进行中、已阻塞、已完成、未跟踪。
- 按项目查看 Git 分支、未提交变更、待办统计、活跃会话与近期交付。
- 过滤项目与任务；可打开项目目录或 Copilot 会话。
- 导出聚合进度快照 JSON。
- 数据只在本机扫描；不需要账号、API key 或远端服务。

### 项目状态推导

项目卡片按已有数据归列，不创建或改写任务：阻塞待办优先；全部待办完成则归「已完成」；否则有进行中待办或运行中会话则归「进行中」；有其他待办则归「待办」；无待办数据则归「未跟踪」。session 数据库中标为阻塞、但其记录的全部前置任务已完成的待办，会按待办状态统计，避免依赖完成后仍残留阻塞。此推导只用于展示，不回写数据库。WIP 数量是进行中项目数的提示，不是任务吞吐或团队绩效指标。

会话活动时间取 `workspace.yaml` 的 `updated_at`、会话记录 `events.jsonl`、`session.db`（含 `-wal`/`-shm`）与会话目录时间中最新的一项：`updated_at` 只在工作区变更时重写，恢复旧会话时会明显滞后。正在工作的宿主会在会话目录留下 `inuse.<pid>.lock`，只要该进程仍存在，会话即计为「运行中」——这比时间窗口更准，尤其是 transcript 暂时安静时。近 24 小时内有活动的会话记为「近 24h 活跃」，近 `runningWindowMinutes`（默认 30 分钟）内有实际写入的会话也记为「运行中」，只有运行中会话才把项目推入「进行中」泳道。项目卡片会显示「正在执行」的会话标题。

项目待办按最近活跃的会话聚合：同一项目常有多个并行会话，只读最新一条会把别处已完成的工作算成未开始。聚合以 `session.db` 中待办的 id 合并，较新会话的同 id 状态覆盖较旧记录；超出活跃窗口的历史会话不计入，只有在没有活跃会话时才回落到该项目最近一条会话的待办。


### 本地数据与隐私

扩展仅读取这些来源（按配置及本机可用情况）：

- Copilot session-state 中的工作区路径、会话标题、分支和更新时间；相关 session 数据库中的 todo 状态。
- 用户配置的项目根目录中的 Git 分支、未提交文件数与最近提交。
- 项目 `.copilot/todos.json`、`TODO.md` 或 `AGENTS.md` 中的待办。
- 可选的 Copilot memory `agents/*/runs/*/run.json` 交付记录。

读取的数据用于本机 Dashboard 与用户主动导出的 JSON。插件本身不发送遥测、不上传数据。项目扫描根目录默认为空；Copilot 会话仍可用于发现关联项目。用户可在 Settings 中配置 `agentProgress.projectRoots`、`agentProgress.sessionStateRoot` 和 `agentProgress.memoryRoot`。

> **兼容性说明：** 打开 Copilot 会话依赖 VS Code 提供的会话命令与 URI scheme；VS Code 可能改变这些接口。若无法打开会话，扩展会提供复制会话链接或打开项目目录的回退选项。

## 使用

1. 安装扩展并重载 VS Code。
2. Dashboard 会在启动时打开；关闭后点击 Activity Bar 的 **项目进度看板**，再用视图标题栏按钮重开编辑器标签页。
3. 如需查看项目目录中的待办，在 Settings 中添加 `agentProgress.projectRoots`。

## 设置

| 设置 | 默认值 | 说明 |
|---|---:|---|
| `agentProgress.projectRoots` | `[]` | 扫描根目录。根目录自身是项目时直接收录，否则扫描其一级子目录。 |
| `agentProgress.sessionStateRoot` | 自动 | Copilot session-state 目录。 |
| `agentProgress.memoryRoot` | 自动 | Copilot memory 目录。 |
| `agentProgress.sessionLimit` | 300 | 扫描的最近会话数。 |
| `agentProgress.runLimit` | 200 | 读取的最近交付记录数。 |
| `agentProgress.activeWindowHours` | 24 | 会话活跃时间窗口。 |
| `agentProgress.runningWindowMinutes` | 30 | 会话在该分钟数内有实际活动时计为「运行中」，并计入「进行中」泳道。 |
| `agentProgress.progressCheckSeconds` | 300 | 兜底检查间隔（秒），0 关闭。有会话运行或文件变化时不等它。 |
| `agentProgress.activeCheckSeconds` | 20 | 有会话正在运行时额外复查的间隔（秒），0 关闭。 |
| `agentProgress.watchSessionFiles` | `true` | 监听会话状态与团队记忆目录，文件写入后约 1–2 秒自动刷新。 |
| `agentProgress.refreshIntervalMinutes` | 5 | 已弃用，仅当未设置 `progressCheckSeconds` 时生效。 |

## 命令

- **打开项目进度看板**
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
