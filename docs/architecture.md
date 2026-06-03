# AgentDesk 架构设计

## 总体结构

```text
Web Dashboard / Mobile Browser
            |
      HTTP + WebSocket
            |
      AgentDesk Master
            |
 Session Manager / Event Bus / Analyzer / Notifier
            |
      Agent WebSocket
            |
      AgentDesk Worker
            |
          PTY
            |
zsh / bash / claude / codex / ssh / npm dev
```

AgentDesk 采用主从架构。Master 是控制面，负责 Dashboard、状态、事件历史、Analyzer 和通知；Worker 是执行面，负责真实 PTY、当前终端输入输出和进程生命周期。第一阶段 Worker 通常和 Master 在同一台机器上，后续可以部署到其他机器，通过 WebSocket 连接 Master。

## 关键设计原则

### 低侵入

AgentDesk 默认不改变用户的工作方式。用户先进入 AgentDesk 提供的 shell，再照常运行 Claude、Codex 或其他命令。

### 观察优先

AgentDesk 第一阶段只观察、提醒和提供接管入口。除非用户明确输入，否则系统不替用户做确认、不自动执行命令。

### Worker PTY 是事实来源

第一版不依赖 Claude/Codex 的内部协议或私有 API。所有状态判断主要来自 Worker 上报的 PTY 可见内容、最近输出、当前屏幕快照和进程状态。

### 会话历史持久化，PTY 不持久化

明确不使用 tmux 持久化。Master 可以保存事件历史和屏幕快照，Dashboard 刷新后应能恢复最近输出；但真实 PTY 仍由 Worker 持有，不承诺 Master 或 Worker 退出后的自动恢复。

## 模块划分

### CLI Entry

负责启动 AgentDesk：

```text
agentdesk server
agentdesk
agentdesk run claude
```

Master 命令：

```text
agentdesk server
```

行为：

- 启动 AgentDesk Master。
- 启动 Dashboard、API、WebSocket、Analyzer、Notifier。
- 写入 `.agentdesk/server.json`，供同机 Worker 自动连接。
- 如果 `.agentdesk/server.json` 已有 token，则默认复用，保证 Master 重启后 Worker 可以继续重连。
- 不创建 PTY。

Worker 命令：

```text
agentdesk
agentdesk run claude
agentdesk run codex
```

行为：

- 读取 `.agentdesk/server.json` 或 `--server-url`。
- 连接 Master。
- 创建本机 PTY。
- 当前终端 attach 到这个 PTY。
- 将 PTY 输出、输入、resize、exit 上报给 Master。
- 综合会话输入 idle 和本机系统 idle，上报用户活跃状态。

后续分布式场景中，Worker 可以在其他机器上通过 `--server-url` 和 `--token` 连接 Master。

### AgentDesk Server

Master 提供 HTTP 和 WebSocket 服务：

- Dashboard 静态资源。
- 会话列表 API。
- 会话详情 API。
- Dashboard 观察 WebSocket。
- Worker Agent WebSocket。
- 通知配置 API。

第一版默认监听本机或局域网地址，具体策略后续根据安全设计决定。

### Session Manager

管理会话生命周期：

- 注册 Worker 上报的远端 PTY 会话。
- 记录会话元信息。
- 处理窗口大小变化。
- 处理 Worker attach/detach。
- 将 Dashboard 输入转发给对应 Worker。
- 标记运行状态。
- 处理退出事件。
- 自动删除退出后的 session，并清理对应事件、快照、提醒和通知数据。

状态示例：

```text
starting
running
waiting_user
exited
error
```

### PTY Bridge

运行在 Worker 侧，负责真实 PTY 转发：

- 将本地终端输入写入 PTY。
- 接收 Master 转发的 Dashboard 输入并写入 PTY。
- 从 PTY 读取输出。
- 将输出写回本地终端。
- 将输入输出上报给 Master。
- 定期上报用户活跃状态：会话输入 idle 来自本 Worker/Dashboard 输入记录，系统 idle 来自 Worker 所在机器的 OS 能力。
- 维护最近输出缓冲。

需要注意 ANSI 控制符。Claude/Codex 可能会刷新当前屏幕，而不是简单追加文本。

### Event Bus

内部事件流，供 Analyzer、日志、Dashboard 状态更新使用。

第一版可以是进程内事件总线，不需要引入外部消息队列。

### Analyzer

订阅事件，判断当前会话是否需要用户参与。

第一版采用规则匹配：

- 纯文本匹配。
- 去 ANSI 后匹配。
- 最近 N 行匹配。
- 防抖和冷却时间。

后续可以支持外部 Analyzer：

- HTTP webhook。
- 本地脚本。
- LLM 判断器。

### Notifier

通知渠道插件。第一版只实现企业微信机器人。

插件接口应保持简单：

```text
send(notification)
```

通知本身应包含：

- 会话名。
- 触发原因。
- 最近屏幕内容摘要。
- Dashboard 链接。
- 时间。

### Dashboard

Web Dashboard 的第一版功能：

- 查看会话列表。
- 查看单个会话的实时终端。
- 通过自定义输入组件向会话发送输入。
- 查看最近提醒。
- 配置通知 webhook。
- mute/unmute 当前会话。
- 对终端内容做视觉缩放。

Dashboard 只观察 Worker 的真实 PTY 尺寸，不向 PTY 发起 resize。Web 端的缩放只改变显示字号，不改变 Worker 终端布局。

移动端重点支持“收到提醒后打开链接处理事务”，不是完整替代桌面终端。

## 推荐技术栈

后端：

- Node.js
- TypeScript
- node-pty
- Fastify
- ws 或 Socket.IO
- SQLite

前端：

- React
- Vite
- xterm.js

这里推荐 Node.js 的主要原因是 node-pty 和 xterm.js 的生态成熟，MVP 实现成本低。

## 数据流

用户输入：

```text
Local Terminal
        |
    Worker PTY Bridge
        |
    PTY process

Dashboard
        |
    Master WebSocket
        |
    Worker Agent WebSocket
        |
    PTY process
```

程序输出：

```text
PTY process
        |
    Worker PTY Bridge
        |
 Local Terminal + Master Event Bus + Dashboard
        |
 Analyzer
        |
 Notifier
```

## 安全注意事项

AgentDesk 实际上暴露了一个可操作本地终端的 Web 接口，因此默认安全策略必须谨慎：

- 默认只监听 `127.0.0.1`。
- 局域网访问需要显式开启。
- Dashboard 接管输入需要 token。
- 企业微信通知链接不能泄露长期有效控制权限。
- WebSocket 写入 PTY 必须鉴权。

第一版可以首次启动时生成本地随机 token，并写入 `.agentdesk/server.json`。后续同工作区重启 Master 时默认复用该 token；显式 `--token` 或 `AGENTDESK_TOKEN` 可以覆盖。
