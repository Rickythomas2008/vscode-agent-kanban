# vscode-agent-kanban

在 VS Code 里一眼看到「多个项目现在做到哪一步」——聚合 agent 会话、待办进度、Git 状态与收工台账，只读本地数据，不上传任何内容。

## 为什么自建

试过 `disrei.vscode-kanban-agent`（OpenCode Kanban Board）：看板好看，但它是 **OpenCode 编排器**——必须有 OpenCode 服务与 Token，卡片与真实项目/会话无映射，配置项零文档，跨项目视图也不存在。本扩展只做一件事：把已经在磁盘上的真实进度数据（会话、todo、收工记录、Git）汇总成一个可筛选的看板。

## 功能

| 区域 | 内容 |
|---|---|
| 版面 | 上下两个独立滚动区：上「项目进度」（项目卡片），下「最近收工台账」，两区各自滚动、标题吸顶，互不挤占 |
| 顶部工具条 | 更新于时间 + 项目/收工计数；关键词筛选（匹配名称、路径、分支）；刷新按钮 |
| 项目卡片 | 名称、路径、Git 分支、未提交文件数、活跃会话数；点名称/路径 → 在新窗口打开该项目文件夹（已在当前窗口则定位到资源管理器） |
| 会话列表 | 每个项目最近 4 个会话（标题 + 更新时间，绿点=活跃窗口内，默认 24h，由 `activeWindowHours` 控制）；多于 4 个时显示「另有 N 个更早会话」；点一行 → 在编辑器标签页打开该 Copilot 会话 |
| 待办进度 | 四色进度条 + 待办/进行/完成/阻塞计数 + 数据来源 |
| 收工台账 | 右栏列出最近 12 条 `run.json`（agent / 任务 / outcome / 时间）；项目卡片内另按项目名匹配最多 3 条相关记录 |
| 导出 | 命令面板「导出进度快照 (JSON)」把当前聚合结果（`Snapshot`）保存为 JSON |
| 扫描提示 | 目录不存在、无法读取等降级信息 |

### 会话链接实现方式（实测）

点会话行时按顺序尝试，编辑器路径每步都验证「真的出现了新的会话标签页」：

1. `workbench.action.chat.openSessionInEditorGroup` + `agent-host-session://local/<sessionId>`（VS Code 1.144 实测可开出会话标签页）
2. 同上 + `agent-host-copilotcli://local/<sessionId>`
3. 同上 + `vscode-chat-session://local/<base64url(sessionId)>`

会话所属项目不是当前窗口打开的文件夹时，先试 `workbench.action.chat.openSessionInAgentsWindow`（该路径无法从标签页核对，只记录命令结果），然后再回到上面的编辑器路径。全部失败 → 复制会话链接（弹窗可改为仅复制会话 ID）并打开项目文件夹。

命令面板另有 `打开 Copilot 会话`（`agentProgress.openSession`），可传参或从列表选。

## 数据源（全部本地只读）

| 来源 | 路径 | 取什么 |
|---|---|---|
| Copilot 会话状态 | `%USERPROFILE%\.copilot\session-state\<id>\workspace.yaml` | cwd / git_root / branch / repository / 会话标题 / 更新时间 |
| 会话待办 | `…\session-state\<id>\session.db`（SQLite `todos` 表，只读每个项目**最近**一个会话） | pending / in_progress / done / blocked 计数；表为空时继续用下面的项目本地待办 |
| 团队记忆收工 | `%USERPROFILE%\.copilot\memory\agents\*\runs\*\run.json` | agent / task / outcome / closed_at / summary |
| 项目本地待办 | `<repo>\.copilot\todos.json`、`TODO.md`、`AGENTS.md` | 复选框计数（`.copilot/todos.json` 按 `status` 字段计数） |
| Git | `git -C <repo>`（status / log / branch） | 分支、未提交数、最近提交时间（用于「最近活动」排序） |

`session.db` 读取优先用宿主 Node 的 `node:sqlite`；宿主不支持时自动回退到 `node -e` 子进程，再回退到 Electron 自带 Node（`ELECTRON_RUN_AS_NODE=1`），都不行就跳过（记为无待办数据）。

项目卡片内的收工记录按项目名（≥3 字符）在 `task`/`summary`/`slug` 中做子串匹配，项目名与任务描述不对应时匹配不到属正常。

## 使用

1. 安装：`code --install-extension agent-progress-kanban-0.1.1.vsix`
2. 活动栏点 **项目进度**（或在命令面板执行 `刷新进度`）。
3. 需要更大空间时执行 `在新标签页打开进度看板`。

## 配置（`Settings → agentProgress`）

| 设置 | 默认 | 说明 |
|---|---|---|
| `projectRoots` | `D:\GitHub`、`F:\数据库` | 根目录本身是项目则直接收录，否则收录下一级子目录中的项目（`.git`/`AGENTS.md`/`package.json`/`pyproject.toml`/`Cargo.toml`/`.copilot` 任一存在即算项目，每个根目录最多收录 80 个子目录） |
| `sessionStateRoot` | 空（自动） | 会话状态目录 |
| `memoryRoot` | 空（自动） | 团队记忆目录 |
| `sessionLimit` | 300 | 最多扫描的会话数 |
| `runLimit` | 200 | 最多读取的收工记录数 |
| `activeWindowHours` | 24 | 活跃会话判定窗口 |
| `refreshIntervalMinutes` | 5 | 自动刷新间隔，0 关闭 |

## 开发与验证

```powershell
npm install
npm run compile      # tsc
npm test             # 编译 + 7 个测试（CLI 快照 / HTML / 会话 URI / 待办回退 / 扩展激活与点击链路）
node out/cli.js      # 打印聚合摘要 JSON
node out/cli.js --full                    # 完整快照
node out/cli.js --html out/dashboard.html # 生成静态看板
npm run package      # 打包 VSIX
```

CLI 另支持覆盖本机默认值：`--roots "D:\GitHub;F:\数据库"`、`--sessions <dir>`、`--memory <dir>`、`--session-limit 300`、`--run-limit 200`、`--active-hours 24`。

F5 可直接进入扩展开发宿主调试（`.vscode/launch.json`）。

`test/verify-ext/` 是临时探针扩展：在开发宿主里实测「哪个命令 + 哪种 URI 能真开出会话标签页」，用于确定会话链接协议（已跑通，结果 `agent-host-session://local/<id>`）。

## 路线

- [x] v0.1.0：会话 + todo + Git + 收工台账聚合，侧边栏与标签页面板
- [x] v0.1.1：项目/会话可点击跳转（开文件夹、开会话），会话打开结果自校验
- [ ] 项目级人工 todo（`.copilot/todos.json` 写入与勾选）
- [ ] 会话运行中状态（读 `events.jsonl` 的活动任务）
- [ ] 按阶段/里程碑分组与趋势（每天快照对比）
- [ ] 多工作区 root 树形展示与自定义排序
