# vscode-agent-kanban

在 VS Code 里一眼看到「多个项目现在做到哪一步」——聚合 agent 会话、待办进度、Git 状态与收工台账，只读本地数据，不上传任何内容。

## 为什么自建

试过 `disrei.vscode-kanban-agent`（OpenCode Kanban Board）：看板好看，但它是 **OpenCode 编排器**——必须有 OpenCode 服务与 Token，卡片与真实项目/会话无映射，配置项零文档，跨项目视图也不存在。本扩展只做一件事：把已经在磁盘上的真实进度数据（会话、todo、收工记录、Git）汇总成一个可筛选的看板。

## 功能

| 区域 | 内容 |
|---|---|
| 版面 | 左右两栏同层展示：左栏「项目进度」（项目卡片），右栏「最近收工台账」；宽度不足 760px（如侧边栏）自动改为上下堆叠 |
| 项目卡片 | 名称、路径、Git 分支、未提交文件数、活跃会话数；点名称/路径 → 在新窗口打开该项目文件夹（已在当前窗口则定位到资源管理器） |
| 会话列表 | 每个项目最近 4 个会话（标题 + 更新时间，绿点=24h 内活跃）；点一行 → 在编辑器标签页打开该 Copilot 会话 |
| 待办进度 | 四色进度条 + 待办/进行/完成/阻塞计数 + 数据来源 |
| 收工台账 | 最近 12 条 `run.json`（agent / 任务 / outcome / 时间） |
| 扫描提示 | 目录不存在、无法读取等降级信息 |

### 会话链接实现方式（实测）

点会话行时按顺序尝试，每一步都验证「真的出现了新的会话标签页」：

1. `workbench.action.chat.openSessionInEditorGroup` + `agent-host-session://local/<sessionId>`（VS Code 1.144 实测可开出会话标签页）
2. 同上 + `agent-host-copilotcli://local/<sessionId>`
3. 同上 + `vscode-chat-session://local/<base64url(sessionId)>`
4. `workbench.action.chat.openSessionInAgentsWindow`（会话属于别的窗口时）
5. 全部失败 → 复制会话链接（可粘贴到聊天里打开）并打开项目文件夹

命令面板另有 `打开 Copilot 会话`（`agentProgress.openSession`），可传参或从列表选。

## 数据源（全部本地只读）

| 来源 | 路径 | 取什么 |
|---|---|---|
| Copilot 会话状态 | `%USERPROFILE%\.copilot\session-state\<id>\workspace.yaml` | cwd / git_root / branch / repository / 会话标题 / 更新时间 |
| 会话待办 | `…\session-state\<id>\session.db`（SQLite `todos` 表） | pending / in_progress / done / blocked 计数 |
| 团队记忆收工 | `%USERPROFILE%\.copilot\memory\agents\*\runs\*\run.json` | agent / task / outcome / closed_at / summary |
| 项目本地待办 | `<repo>\.copilot\todos.json`、`TODO.md`、`AGENTS.md` | 复选框计数 |
| Git | `git -C <repo>`（status / log / branch） | 分支、未提交数、最近提交 |

`session.db` 读取优先用宿主 Node 的 `node:sqlite`；宿主不支持时自动回退到 `node -e` 子进程，再不行就跳过（记为无待办数据）。

## 使用

1. 安装：`code --install-extension agent-progress-kanban-0.1.0.vsix`
2. 活动栏点 **项目进度**（或在命令面板执行 `刷新进度`）。
3. 需要更大空间时执行 `在新标签页打开进度看板`。

## 配置（`Settings → agentProgress`）

| 设置 | 默认 | 说明 |
|---|---|---|
| `projectRoots` | `D:\GitHub`、`F:\数据库` | 根目录本身是项目则直接收录，否则收录下一级子目录中的项目（`.git`/`AGENTS.md`/`package.json`/`pyproject.toml`/`.copilot` 任一存在即算项目） |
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
npm test             # 编译 + 5 个测试（CLI 快照 / HTML / 会话 URI / 扩展激活与点击链路）
node out/cli.js      # 打印聚合摘要 JSON
node out/cli.js --full                    # 完整快照
node out/cli.js --html out/dashboard.html # 生成静态看板
npm run package      # 打包 VSIX
```

F5 可直接进入扩展开发宿主调试（`.vscode/launch.json`）。

`test/verify-ext/` 是临时探针扩展：在开发宿主里实测「哪个命令 + 哪种 URI 能真开出会话标签页」，用于确定会话链接协议（已跑通，结果 `agent-host-session://local/<id>`）。

## 路线

- [x] v0.1.0：会话 + todo + Git + 收工台账聚合，侧边栏与标签页面板
- [x] v0.1.1：项目/会话可点击跳转（开文件夹、开会话），会话打开结果自校验
- [ ] 项目级人工 todo（`.copilot/todos.json` 写入与勾选）
- [ ] 会话运行中状态（读 `events.jsonl` 的活动任务）
- [ ] 按阶段/里程碑分组与趋势（每天快照对比）
- [ ] 多工作区 root 树形展示与自定义排序
