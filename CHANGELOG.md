# CHANGELOG.md

本文件记录 `agentdesk` 的用户可见变更和重要内部变更。

格式约定：

- 顶部保留 `## [Unreleased]`，记录尚未发布的变更。
- 发布时将 `Unreleased` 内容移动到 `## [x.y.z] - YYYY-MM-DD`。
- 每个版本按需使用 `Added`、`Changed`、`Fixed`、`Docs`、`Internal` 分类。
- 每条变更使用简短中文描述，必要时补充对应提交或模块名。
- 空分类不保留。

## [Unreleased]

### Added

- Worker 上报用户活跃状态，综合会话输入 idle 和整机 idle 判断用户是否不活跃。

### Changed

- exited session 会自动从 Dashboard 移除，并清理对应持久化数据。

## [0.1.0] - 2026-06-03

### Added

- 新增 AgentDesk Master/Worker 主从架构，Master 提供 Dashboard、监控、通知和事件历史，Worker 持有真实 PTY。
- 支持 `agentdesk server` 启动 Master，支持 `agentdesk` 和 `agentdesk run <command>` 启动 Worker。
- Dashboard 支持 session 列表、实时终端输出、历史输出恢复、Web terminal 输入和多行自定义输入。
- 支持企业微信机器人通知、通知开关、Public URL 配置和 session 静音。
- Analyzer 支持识别常见确认、审批和等待用户输入提示。
- 使用 SQLite 保存 session、event、snapshot、alert、notification 和 settings。
- Master token 写入 `.agentdesk/server.json` 并在重启时复用，支持 Worker 自动重连。

### Fixed

- 修复 `node-pty` 预构建 `spawn-helper` 缺少可执行权限导致无法启动 PTY 的问题。
- 修复 Dashboard 刷新后终端内容丢失的问题。
- 修复 Dashboard 端 Enter 被当作换行而不是 PTY 执行输入的问题。

### Docs

- 增加架构、MVP、用户流程、数据模型、Analyzer/通知设计和 ClaudeFleet 调研文档。

### Internal

- 增加 TypeScript 构建、package lock、npm 发布元数据和基础工程忽略规则。
