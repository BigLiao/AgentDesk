# 数据模型

本文档描述 AgentDesk 第一版可以采用的核心数据结构。具体数据库 schema 可以在实现阶段再落地。

## Session

表示一个被 AgentDesk 管理的 PTY 会话。

```text
id
name
cwd
shell
command
origin
agent_id
node_name
status
created_at
updated_at
exited_at
exit_code
last_activity_at
last_input_at
last_output_at
mute_notifications
user_activity_status
user_activity_terminal_idle_ms
user_activity_system_idle_ms
user_activity_threshold_ms
user_activity_inactive_since
user_activity_updated_at
```

字段说明：

- `id`：会话唯一 ID。
- `name`：用户可读名称，默认可以使用目录名或启动时间。
- `cwd`：会话启动目录。
- `shell`：启动的 shell，例如 zsh 或 bash。
- `command`：实际启动命令。
- `origin`：会话来源，第一版通常是 `remote`，表示真实 PTY 在 Worker 侧。
- `agent_id`：当前连接的 Worker WebSocket ID，用于输入转发和断线标记。
- `node_name`：Worker 所在机器名，后续分布式部署时用于区分来源。
- `status`：running、waiting_user、exited、error。
- `mute_notifications`：是否静音当前会话通知。
- `user_activity_*`：Worker 上报的用户活跃状态。只有会话输入 idle 和系统 idle 都超过阈值时才认为 `inactive`；系统 idle 不可用时为 `unknown`。

第一版默认 session 是 Worker 进程生命周期内的运行对象。数据库记录用于 Dashboard 展示和事件回溯，不承诺可恢复 PTY。Master 重启后可以保留历史记录，但真实 PTY 必须由仍在运行的 Worker 重新注册。

退出后的 session 会自动清理，不继续保留在 Dashboard 或数据库中。清理范围包括 session、events、screen snapshot、alerts 和 notifications。

## PtyEvent

表示 PTY 输入输出事件。

```text
id
session_id
type
source
raw_text
plain_text
created_at
```

`type` 示例：

```text
pty.input
pty.output
pty.resize
session.created
session.exited
session.status_changed
```

`source` 示例：

```text
local_terminal
dashboard
system
pty
```

注意：`pty.input` 可能包含敏感内容。实现时需要考虑是否默认落库、是否可配置脱敏。

## ScreenSnapshot

表示某个时刻的终端屏幕内容。

```text
id
session_id
cols
rows
text
cursor_x
cursor_y
created_at
```

第一版可以只保留最近一次 snapshot，不一定每次都落库。

## AnalyzerRule

表示一条 Analyzer 规则。

```text
id
name
enabled
pattern
pattern_type
severity
cooldown_seconds
created_at
updated_at
```

`pattern_type` 示例：

```text
plain_text
regex
screen_snapshot
```

第一版规则可以内置在代码里，后续再进入数据库或配置文件。

## Alert

表示一次需要用户注意的事件。

```text
id
session_id
rule_id
level
status
reason
summary
created_at
resolved_at
resolved_by
```

`status` 示例：

```text
open
resolved
ignored
```

当 Analyzer 命中规则时创建 Alert。Notifier 根据 Alert 决定是否发通知。

## Notification

表示一次实际通知发送记录。

```text
id
alert_id
session_id
channel
target
status
error_message
created_at
sent_at
```

`channel` 第一版只有：

```text
wecom_robot
```

`status` 示例：

```text
pending
sent
failed
skipped
```

## Settings

表示 AgentDesk 配置。

```text
key
value
updated_at
```

第一版常见配置：

```text
server.host
server.port
server.public_base_url
auth.token
notifications.enabled
notifications.cooldown_seconds
wecom.webhook_url
```

## 事件关系

典型关系：

```text
Session
  -> PtyEvent
  -> Analyzer
  -> Alert
  -> Notification
```

Dashboard 主要读取：

- Session
- 最近 PtyEvent
- 当前 ScreenSnapshot
- Alert
- Notification

## 敏感数据策略

PTY 事件可能包含敏感信息，因此实现阶段需要明确：

- 是否保存用户输入。
- 保存多少输出历史。
- 是否支持清空历史。
- 是否对通知内容做脱敏。
- SQLite 文件保存在哪里。

建议 MVP 默认策略：

- 输出保留有限历史。
- 输入可以记录来源和时间，但不默认长期保存完整内容。
- 通知不包含大段终端输出。
- 提供清空会话历史的能力。
