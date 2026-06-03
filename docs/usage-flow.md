# 用户流程

## 默认流程

### 1. 启动 Master

用户在项目目录或任意工作目录执行：

```text
agentdesk server
```

AgentDesk 启动后：

- 启动 Master、Dashboard、Analyzer 和通知服务。
- 输出 Web Dashboard 地址。
- 写入 `.agentdesk/server.json`，用于同机 Worker 自动连接。
- 后续重启 Master 时默认复用 `.agentdesk/server.json` 里的 token。

示例启动信息：

```text
AgentDesk master started
Dashboard: http://127.0.0.1:17321/dashboard?token=...
Worker command: agentdesk --server-url http://127.0.0.1:17321 --token ...
```

### 2. 启动 Worker 终端

用户打开另一个终端，在同一工作目录执行：

```text
agentdesk
```

如果 `.agentdesk/server.json` 存在，Worker 会自动连接 Master。也可以显式连接：

```text
agentdesk --server-url http://127.0.0.1:17321 --token ...
```

Worker 启动后：

- 连接 Master。
- 创建真实 PTY shell。
- 当前终端进入这个 shell。
- 将 PTY 输入输出上报给 Master。

如果 Master 重启，只要地址不变且 token 被复用，Worker 会继续重连并重新注册原 session。

### 3. 用户照常启动 Agent

用户在 Worker shell 中运行：

```text
claude
```

或：

```text
codex
```

也可以运行其他交互式程序：

```text
npm run dev
ssh user@host
zsh
```

也可以直接启动指定命令：

```text
agentdesk run claude
agentdesk run codex
agentdesk run npm run dev
```

### 4. AgentDesk 观察会话

Worker 和 Master 协作执行：

- Worker 捕获 PTY 输出。
- Worker 转发输出到本机终端。
- Worker 将输出、输入、resize、exit 上报给 Master。
- Master 广播输出给 Dashboard。
- Master 将输出送入 Analyzer。

用户不需要主动操作 Dashboard。

### 5. 检测到需要用户参与

Analyzer 发现类似提示：

```text
Do you want to continue?
是否继续？
Approve this command?
Press Enter to continue
```

AgentDesk 将 session 标记为：

```text
waiting_user
```

如果通知未被静音，则发送企业微信提醒。

### 6. 手机处理

企业微信通知包含 Dashboard 链接。用户在手机上打开后，可以看到：

- 当前会话名称。
- 最近终端输出。
- 自定义输入框和快捷输入按钮。
- 继续、确认或手动输入。

Dashboard 只观察终端，不改变 Worker 的真实 PTY 尺寸。Web 端可以调整整体显示缩放，但这是视觉缩放，不会影响本机终端布局。第一版不设计自动确认按钮，避免误操作。用户应明确输入需要的内容。

### 7. 回到电脑

电脑端 Worker 终端仍然连接同一个 PTY。用户回到电脑后可以继续正常使用。

## 交互原则

### 不改变用户肌肉记忆

用户仍然输入 `claude`、`codex`、`npm run dev`，AgentDesk 不要求用户从 Web UI 创建任务。

### 不干扰原生终端

Worker 不应该频繁打印自己的状态信息到 PTY 内部，避免污染 Claude/Codex 的上下文或终端界面。Master 的状态信息应打印到启动 master 的控制台或 Dashboard。

### 明确接管状态

如果 Web Dashboard 正在输入，同一个会话应该有清晰状态，避免电脑和手机两端同时输入造成混乱。

第一版可以只做轻量提示：

```text
attached_clients: 2
last_input_source: dashboard
```

### 通知要克制

通知应该有冷却时间。一次等待用户处理的状态，只发一次或少量提醒。

建议规则：

- 同一个 session 同一个 reason，5 分钟内只提醒一次。
- 用户处理后状态恢复为 running。
- 如果出现新的 reason，可以再次提醒。

## Dashboard 页面建议

### 会话列表

展示：

- session name
- command 或当前前台程序推断
- status
- created time
- last activity
- unread alert count

### 会话详情

展示：

- Web terminal 观察视图。
- 当前状态。
- 最近提醒原因。
- mute/unmute。
- copy link。
- 视觉缩放控制。

### 设置页

展示：

- 企业微信 webhook。
- 通知开关。
- Dashboard 访问地址。
- token 状态。

## 移动端重点

移动端不需要完整替代桌面 IDE。第一版重点是：

- 能看清最近发生了什么。
- 能输入确认或补充指令。
- 能让 Agent 继续运行。

移动端终端体验可以逐步优化，不应阻塞 MVP。
