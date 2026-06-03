# Analyzer 与通知设计

## Analyzer 的职责

Analyzer 负责从 PTY 事件中判断会话是否需要用户参与。

它不负责：

- 自动确认。
- 自动输入命令。
- 判断业务代码是否正确。
- 替代 Claude/Codex 的内部状态。

## 输入来源

Analyzer 可以订阅以下事件：

```text
pty.output
pty.input
session.created
session.exited
session.resized
```

对 `pty.output`，建议同时提供三种形式：

```text
raw_text
plain_text
screen_snapshot
```

说明：

- `raw_text` 保留 ANSI 控制符。
- `plain_text` 去除 ANSI 控制符。
- `screen_snapshot` 表示当前屏幕内容。

Claude/Codex 这类程序常常刷新同一块终端区域，只保存 append log 可能导致误判，所以 screen snapshot 很重要。

## 第一版规则

### 英文确认类

示例：

```text
Do you want to continue?
Are you sure?
Proceed?
Confirm
Approve
Press Enter to continue
Continue? [y/N]
```

### 中文确认类

示例：

```text
是否继续
是否确认
需要确认
请确认
按回车继续
允许执行
```

### 权限和审批类

示例：

```text
permission required
requires approval
approval required
allow this command
```

### 长时间等待

如果满足以下条件，可以标记为疑似等待：

- 进程仍在运行。
- 一段时间无输出。
- 最近屏幕内容包含提示符或问题。
- 最近没有用户输入。

长时间等待规则容易误判，第一版应降低优先级，最好只在 Dashboard 展示，不一定立即通知。

## 状态转换

建议状态：

```text
running
waiting_user
muted
exited
error
```

简化状态机：

```text
running -> waiting_user
waiting_user -> running
running -> exited
waiting_user -> exited
```

触发 `waiting_user`：

- Analyzer 命中确认规则。
- 或人工在 Dashboard 标记。

恢复 `running`：

- 用户输入后。
- 或 Analyzer 检测到输出继续明显变化。
- 或人工在 Dashboard 标记已处理。

## 防抖策略

必须避免企业微信被刷屏。

建议第一版规则：

- 同一 session 同一 rule，在 5 分钟内最多通知一次。
- 同一 session 进入 `waiting_user` 后，如果没有恢复 `running`，不重复通知。
- 用户输入后清除当前 waiting reason。
- mute 状态下不发送通知。
- 如果通知渠道需要避开用户正在电脑前的场景，可以读取 session 的 `userActivity`：只有 `inactive` 表示会话输入和整机输入都超过阈值；`unknown` 不应当被当作明确离开。

## 通知事件结构

```text
id
session_id
level
reason
rule_id
message
dashboard_url
created_at
sent_at
status
```

`level` 第一版可以只有：

```text
info
needs_user
error
```

## 企业微信机器人

第一版只支持企业微信机器人 webhook。

配置项：

```text
wecom.webhook_url
notifications.enabled
notifications.cooldown_seconds
public_base_url
```

通知内容建议：

```text
[AgentDesk] 需要用户处理

会话：project-a
状态：waiting_user
原因：检测到确认提示
时间：2026-06-02 15:30

打开 Dashboard：
http://127.0.0.1:17321/sessions/abc123?token=...
```

如果用户需要手机访问，`public_base_url` 不能是 `127.0.0.1`。第一版可以先要求用户自行配置局域网 IP 或内网穿透地址。

## 隐私和安全

通知不应该发送大量终端内容。原因：

- 终端输出可能包含密钥、路径、业务代码和隐私信息。
- 企业微信机器人消息可能被转发或留存。

建议默认通知只包含：

- 会话名。
- 触发原因。
- 短摘要。
- Dashboard 链接。

最近终端内容默认只展示在 Dashboard 内。

## 后续扩展

Analyzer 后续可以插件化：

```text
rules
http_webhook
local_script
llm
```

通知渠道后续可以扩展：

```text
wecom
telegram
email
sms
desktop
push
```
