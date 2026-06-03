# MVP 范围

## MVP 目标

MVP 的目标是验证一个闭环：

```text
用户在 AgentDesk 里运行 Claude/Codex
AgentDesk 监控 PTY 输出
检测到需要用户参与
企业微信机器人提醒
用户打开 Web Dashboard
用户继续输入处理事务
```

## 第一阶段必须包含

### 1. Master/Worker CLI 启动

Master 命令：

```text
agentdesk server
```

行为：

- 启动本地 Master 服务。
- 启动 Dashboard、Analyzer、Notifier。
- 写入 `.agentdesk/server.json`。
- 重启时默认复用 `.agentdesk/server.json` 中的 token。
- 打印 Dashboard URL 和 Worker 连接方式。

Worker 命令：

```text
agentdesk
agentdesk run <command> [...args]
```

行为：

- 连接 Master。
- 创建 PTY shell 或指定命令。
- 当前终端 attach 到 PTY。
- 将输入输出、resize、exit 上报给 Master。

### 2. PTY 会话

必须支持：

- 创建 shell PTY。
- stdin 写入 PTY。
- PTY 输出写回当前终端。
- PTY 输出广播给 Web Dashboard。
- Worker resize 事件上报给 Master。
- 进程退出状态展示。

Web Dashboard 不负责改变真实 PTY 尺寸；Web 端只做观察和视觉缩放。

### 3. Web Dashboard

必须支持：

- 会话列表。
- 单个会话终端视图。
- 实时输出。
- 通过自定义输入组件发送输入。
- 显示当前会话状态。
- 显示最近提醒事件。
- 刷新页面后恢复最近终端输出历史。

移动端需要能完成基本输入，不要求体验与桌面完全一致。

### 4. Analyzer

第一版规则匹配即可。

需要覆盖：

- 英文确认提示。
- 中文确认提示。
- Claude/Codex 常见继续、确认、审批语句。
- 长时间等待输入的状态。

检测结果应更新会话状态为：

```text
waiting_user
```

### 5. 企业微信机器人通知

必须支持：

- 配置 webhook。
- 发送 Markdown 或文本通知。
- 通知包含 Dashboard 链接。
- 防抖，避免同一会话反复刷屏。

### 6. 基础存储

第一版建议用 SQLite，记录：

- sessions
- events
- notifications
- settings

如果想进一步降低 MVP 复杂度，也可以先只做内存状态加文件日志，但需要尽早补 SQLite。

## 第一阶段不做

- 不做 tmux。
- 不做会话崩溃恢复。
- 不做多用户权限。
- 不做云同步。
- 不做复杂团队协作。
- 不做自动确认。
- 不做 Claude/Codex 专用插件。
- 不做完整审计平台。

## 开发阶段建议

### Milestone 1: Master/Worker PTY 闭环

验收标准：

- `agentdesk server` 能启动 Dashboard 和监控服务。
- `agentdesk` 能连接 Master 并进入 shell。
- 用户可以在 shell 里运行 `claude` 或 `codex`。
- 用户输入输出正常。
- Worker 可以复制输出到 Master 事件流。

### Milestone 2: Web Terminal

验收标准：

- Dashboard 可以看到同一个 PTY 输出。
- Dashboard 可以输入。
- 本机 Worker 终端和 Dashboard 都能观察当前会话。
- 刷新 Dashboard 后最近输出仍可见。
- Web 端缩放不改变 Worker PTY 布局。

### Milestone 3: Analyzer

验收标准：

- 检测到确认提示后，会话状态变为 `waiting_user`。
- Dashboard 显示等待处理。
- 相同提示不会重复触发大量事件。

### Milestone 4: 企业微信提醒

验收标准：

- 检测到 `waiting_user` 后发送企业微信机器人通知。
- 通知包含会话、原因、链接。
- 手机打开链接可以处理会话。

### Milestone 5: 可用性打磨

验收标准：

- 移动端基础可用。
- Dashboard 链接有 token。
- 支持 mute/unmute。
- 支持查看最近事件。

## 成功标准

MVP 成功不等于功能很多，而是以下流程稳定：

1. 开发者启动 AgentDesk Master。
2. 开发者启动 AgentDesk Worker。
3. 开发者在 Worker 终端里启动 Claude/Codex。
4. 开发者离开电脑。
5. Agent 需要确认时，手机收到提醒。
6. 开发者手机打开链接。
7. 开发者完成输入，Agent 继续运行。
