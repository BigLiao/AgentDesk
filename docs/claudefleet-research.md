# ClaudeFleet 调研与 AgentDesk 路线建议

本文记录对 `references/claudefleet` 的功能与设计调研，并沉淀为 AgentDesk 的能力路线。ClaudeFleet 已经验证了“远程观察、提醒、接管、并行任务、多设备管理”这一类 Coding Agent 工作流的价值，但它的实现强依赖 tmux、Claude/CodeBuddy Hook 和企业微信。AgentDesk 的核心仍应保持通用 PTY 中间层定位，把这些能力拆成通用能力与可选适配器。

## 结论

ClaudeFleet 的核心产品闭环值得吸收：

- 远程查看终端状态。
- 检测 Agent 等待用户参与。
- 通过企业微信提醒用户。
- 用户从手机或 Web Dashboard 接管输入。
- 多会话统一管理。
- Git worktree 并行任务、diff 审查和合并。
- 多设备 Fleet 统一看板。

但 AgentDesk 不应照搬 ClaudeFleet 的底层方式：

- 不以 tmux 作为核心会话层，而应继续使用 PTY Bridge。
- 不默认注入 Claude/CodeBuddy 权限 Hook。
- 不默认自动审批或自动放行危险工具。
- 不把企业微信协议、Dashboard、任务管理和设备代理混入一个大单体。
- 不用 `/tmp/*.json` 作为长期状态来源，核心状态应进入内存模型和 SQLite。

## 能力对照

| 能力 | ClaudeFleet 做法 | AgentDesk 建议 |
| --- | --- | --- |
| 终端查看 | `tmux capture-pane` 截屏 | PTY screen snapshot + Web Terminal |
| 远程输入 | `tmux send-keys` 注入文本和特殊按键 | PTY write API |
| 等待用户提醒 | Hook + tmux 活跃检测 | Analyzer 规则 + 会话状态机 + 防抖 |
| 权限审批 | Hook 阻塞等待，企微按钮写决策文件 | 后续作为 Claude/Codex Adapter，可选启用 |
| 选项选择 | AskUserQuestion 转企微按钮，点击后注入方向键/Enter | 后续转为 Dashboard 快捷操作，但保持用户显式输入 |
| 会话管理 | tmux window + registry + 模糊 label | Session Manager 原生管理 |
| 自动发现会话 | 扫描 tmux panes | AgentDesk 自己创建/管理 PTY，无需扫描 |
| 并行任务 | Git worktree + 新 tmux window + 全自动模式 | `Task Workspace`，作为 V1.5 高级能力 |
| Diff / Merge | `task-diff`、`task-merge`、`task-drop` | Dashboard Git 面板 |
| Web Dashboard | 自包含 HTML + 轮询 API | React + xterm.js + WebSocket |
| 企业微信 | webhook + aibot 双通道 | MVP 先 webhook，后续通知插件化 |
| Fleet 多设备 | server/client 心跳和代理 API | V2 能力 |
| NLU 指令 | CLI `-p` 翻译自然语言为命令，按钮确认 | 可选 AI refine / command palette |

## 路线建议

### MVP：通用 PTY 远程接管闭环

目标是先验证最短闭环：

```text
用户在 AgentDesk 里运行 Claude/Codex
AgentDesk 监控 PTY 输出
Analyzer 检测到需要用户参与
企业微信 webhook 发送提醒
用户打开 Web Dashboard
用户输入处理事务
Agent 继续运行
```

MVP 应包含：

- CLI 启动 `agentdesk`。
- 单个 PTY shell 会话。
- 本地终端输入输出保持接近原生体验。
- Dashboard 查看实时终端。
- Dashboard 向 PTY 输入文本。
- Analyzer 规则检测确认、审批、继续、等待输入等提示。
- 企业微信 webhook 通知。
- Dashboard 短期 token 鉴权。
- mute/unmute 当前会话。
- SQLite 或清晰的内存状态模型，避免分散临时文件。

MVP 不做：

- tmux 持久化。
- 多设备 Fleet。
- Git worktree 并行任务。
- 自动审批。
- Claude/Codex 专用 Hook 注入。
- 复杂 NLU 命令系统。

### V1：Agent 适配器与更好的远程操作

在通用 PTY 闭环稳定后，再增加面向 Coding Agent 的可选增强。

建议能力：

- Claude/Codex/CodeBuddy Adapter。
- 针对常见权限提示、Plan Mode、AskUserQuestion 的结构化识别。
- Dashboard 上提供快捷操作按钮，例如 `y`、`n`、`Enter`、`Esc`、方向键。
- 企业微信通知中可以附带“打开 Dashboard 处理”的精确链接。
- 最近屏幕摘要、最近输入来源、最近提醒原因。
- 会话列表支持多会话，并显示状态、命令、cwd、last activity。
- 通知插件接口抽象出来，企业微信只是第一个实现。

这一阶段仍应保持一个底线：系统可以建议操作，但默认不替用户自动确认高风险动作。

### V1.5：Task Workspace

ClaudeFleet 的 Git worktree 并行任务是最值得后续吸收的高级能力。AgentDesk 可以把它设计成独立任务层，而不是塞进基础会话层。

建议能力：

- `agentdesk task <描述>` 或 Dashboard 创建任务。
- 基于当前 Git 仓库创建 worktree。
- 每个任务启动独立 AgentDesk PTY session。
- 记录任务状态：creating、running、waiting_user、completed、failed。
- Dashboard 展示任务终端、分支、耗时、状态。
- Diff 查看器展示 worktree 改动。
- Drop 删除 worktree 和任务分支。
- Merge 在明确确认后执行。
- 后续可支持 task-main：基于远端 main/master 创建分支并推送。

注意事项：

- 不默认使用全自动危险权限。
- worktree 清理和分支删除必须有明确确认。
- 合并前必须展示 diff 和 git status。

### V2：Fleet 多设备

Fleet 应在单机体验稳定后再做。它可以复用 ClaudeFleet 的 server/client 心跳思路，但 API 和鉴权要更清晰。

建议能力：

- 每个 AgentDesk 节点上报心跳。
- 注册中心维护设备表。
- Fleet Dashboard 聚合设备、会话、任务和告警。
- 远程设备状态只读优先，写操作后续再开放。
- 设备间使用共享 secret 或更强的 token 机制。
- Dashboard 链接继续使用短期 token。

第一版 Fleet 可以只做：

- 设备 online/offline。
- 每台设备会话数、任务数、等待用户处理数。
- 点击设备跳转该设备 Dashboard。

### 后续可选：NLU 与智能调度

ClaudeFleet 的 NLU 命令翻译很实用，但它不是基础能力。AgentDesk 可以在核心体验稳定后做成可选功能。

建议方向：

- Command palette 支持自然语言精炼为明确输入。
- 用户确认后再发送到 PTY。
- 支持把自然语言映射为 AgentDesk 内置命令，如打开会话、创建任务、查看 diff。
- Fleet 阶段可以考虑智能调度任务到空闲设备。

## 可复用设计点

ClaudeFleet 中值得借鉴的工程设计：

- Dashboard 链接使用短期 token，首次打开后签发 Cookie。
- 通知需要强防抖，同一会话同一原因不要反复刷屏。
- 通知内容要短，详细终端内容留在 Dashboard。
- 多客户端差异用 Profile/Adapter 封装。
- 会话和任务都需要用户可读 label，并支持模糊匹配。
- 任务完成后保留一段时间终端屏幕，方便用户继续查看。
- Diff 需要包含未跟踪文件，否则 Agent 新增文件容易漏看。

## 风险与约束

- Dashboard 本质上暴露本地终端写权限，必须默认本机监听或强 token 鉴权。
- 企业微信通知可能被转发或留存，默认不要发送大段代码、密钥、完整终端输出。
- 移动端输入要明确标识来源，避免电脑端和手机端同时输入造成混乱。
- 自动审批能力只应作为高级可选项，并且需要独立风险提示和审计记录。
- 多设备代理写操作风险高，V2 初期应以只读为主。

