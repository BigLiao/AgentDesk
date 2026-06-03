# AgentDesk 开发文档

AgentDesk 是一个面向 Coding Agent 的 PTY 终端中间层。它的目标不是替代 Claude Code、Codex CLI 或开发者现有终端，而是在真实终端程序和用户之间增加一个低侵入的管理层，让 Agent 运行过程可观察、可提醒、可在 Web 或手机端接管。

## 一句话定位

AgentDesk 用 Worker 侧 PTY 包住开发者的终端会话，并由 Master 统一提供 Dashboard、监控和通知，把 Claude、Codex、shell、ssh、npm dev 等交互式程序变成可观察、可提醒、可接管的工作流。

## 典型使用方式

推荐入口是先启动 Master，再启动一个或多个 Worker 终端：

```text
agentdesk server
agentdesk
claude
codex
npm run dev
ssh user@host
```

也可以直接从 Worker 启动命令：

```text
agentdesk run claude
agentdesk run codex
```

这种方式保持用户原有习惯。AgentDesk 不要求用户从 Web Dashboard 创建 Claude 或 Codex 任务，也不要求改变 Claude/Codex 的命令行参数。

## 核心目标

- Master 提供 Dashboard、会话状态、事件历史、Analyzer 和通知。
- Worker 提供真实 PTY，会话体验应尽量接近原生 shell。
- 将 Worker PTY 输入和输出复制到 Master 事件流，供 Web Dashboard 和 Analyzer 使用。
- 在检测到需要用户参与时发出提醒。
- 第一阶段通知渠道先支持企业微信机器人。
- Web Dashboard 可以查看会话、实时终端输出，并在必要时通过自定义输入组件接管输入。
- 设计上保留未来支持多通知渠道、多 Analyzer、多会话的能力。

## 非目标

第一版不做以下能力：

- 不做 tmux 持久化。
- 不保证 AgentDesk 进程退出后会话可恢复。
- 不替代 Claude/Codex 的内部状态管理。
- 不自动替用户确认高风险操作。
- 不做完整多用户权限系统。
- 不做公网 SaaS 平台。
- 不对 Claude/Codex 做侵入式修改或注入插件。

## 第一版产品边界

第一版可以理解成：

```text
当前运行中的 Agent Worker 会话监控与接管工具
```

Master 保存历史和状态，Worker 持有真实 PTY。Worker 进程活着，会话就活着。第一版不承诺 Worker 崩溃后的 PTY 自动恢复；Master 刷新 Dashboard 时应能恢复最近输出历史。

## 文档结构

- [architecture.md](./architecture.md)：整体架构和模块边界。
- [mvp.md](./mvp.md)：MVP 范围和开发阶段。
- [usage-flow.md](./usage-flow.md)：用户使用流程和交互原则。
- [analyzer-and-notifications.md](./analyzer-and-notifications.md)：Analyzer 与通知设计。
- [data-model.md](./data-model.md)：核心数据结构和事件模型。
- [claudefleet-research.md](./claudefleet-research.md)：ClaudeFleet 调研结论与 AgentDesk 路线建议。
