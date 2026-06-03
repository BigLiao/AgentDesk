# AgentDesk

[![npm version](https://img.shields.io/npm/v/agentdesk.svg)](https://www.npmjs.com/package/agentdesk)
[![npm downloads](https://img.shields.io/npm/dm/agentdesk.svg)](https://www.npmjs.com/package/agentdesk)

`agentdesk` 是一个面向 Coding Agent 的 PTY 管理工具。它把本机或远端 Worker 上的 Claude、Codex、shell、ssh、npm dev 等交互式终端会话接入 Master，由 Web Dashboard 统一观察、提醒和接管输入。

## 功能

- Master/Worker 主从架构，Master 负责 Dashboard、事件历史、监控和通知，Worker 持有真实 PTY。
- 支持 `agentdesk` 启动交互式 shell，也支持 `agentdesk run <command>` 直接启动命令。
- Dashboard 实时查看终端输出，刷新后恢复最近输出历史。
- Dashboard 支持直接在 Web terminal 输入，也支持多行自定义输入组件和常用快捷键。
- Web 端只观察真实 PTY 尺寸，缩放只影响显示字号，不改变 Worker 终端布局。
- Worker 综合会话输入 idle 和系统 idle 上报用户活跃状态，默认 10 分钟无终端操作且整机无操作视为不活跃。
- Analyzer 基于 PTY 输出识别常见确认、审批和等待用户输入场景。
- 企业微信机器人通知，支持通知开关、Webhook 配置和会话静音。
- SQLite 保存 session、event、snapshot、alert、notification 和 settings。

## 快速开始

需要 Node.js `>=22.19.0`。

```bash
npm install -g agentdesk
```

启动 Master：

```bash
agentdesk server
```

启动 Worker 终端：

```bash
agentdesk
```

也可以直接启动指定命令：

```bash
agentdesk run claude
agentdesk run codex
agentdesk run npm run dev
```

Master 启动后会打印 Dashboard 地址和 Worker 连接方式：

```text
AgentDesk master started
Dashboard: http://127.0.0.1:17321/dashboard?token=...
Worker auto-connect file: .agentdesk/server.json
Worker command: agentdesk --server-url http://127.0.0.1:17321 --token ...
```

同一工作目录下，Worker 会自动读取 `.agentdesk/server.json` 连接 Master。

## 常用命令

### Master

```bash
agentdesk server
agentdesk server --host 0.0.0.0 --port 17321
agentdesk server --public-base-url http://192.168.1.10:17321
agentdesk server --token <token>
agentdesk server --data-dir ./.agentdesk
```

Master token 优先级：

1. `--token`
2. `AGENTDESK_TOKEN`
3. `.agentdesk/server.json` 中已保存的 token
4. 首次启动时自动生成并写入 `.agentdesk/server.json`

因此只要地址和 token 不变，Master 重启后，仍在运行的 Worker 会自动重连并重新注册原 session。

### Worker

```bash
agentdesk
agentdesk run <command> [...args]
agentdesk --server-url http://127.0.0.1:17321 --token <token>
agentdesk --name my-session
agentdesk --cwd /path/to/project
agentdesk --shell /bin/zsh
agentdesk --node-name build-host-1
```

Worker 会上报 `userActivity` 状态：

- `active`：会话近期有输入，或整机仍有键鼠活动。
- `inactive`：会话输入 idle 和整机 idle 都超过阈值。
- `unknown`：会话输入 idle 超过阈值，但当前平台无法读取整机 idle。

默认阈值为 600 秒，可通过 `AGENTDESK_USER_IDLE_SECONDS` 调整。macOS 使用系统 `IOHIDSystem` idle；Linux 在安装 `xprintidle` 时可读取整机 idle，否则返回 `unknown`。

## Dashboard

Dashboard 提供：

- session 列表、状态、最近输出时间和提醒原因。
- 用户活跃状态，包括会话输入 idle 和整机 idle。
- 单个 session 的实时终端输出。
- exited session 会自动从 Dashboard 移除，并清理对应事件、快照、提醒和通知记录。
- Web terminal 直接输入。
- 多行输入框，使用 `Cmd/Ctrl + Enter` 发送。
- `Y`、`N`、`Enter`、`Esc`、`Ctrl+C`、方向键等快捷按钮。
- 视觉缩放，不影响真实 PTY 尺寸。
- mute/unmute、kill session。
- Public URL、企业微信 Webhook 和通知开关配置。

## 通知

企业微信机器人可以通过环境变量配置：

```bash
AGENTDESK_WECOM_WEBHOOK_URL=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...
agentdesk server
```

也可以在 Dashboard Settings 中填写 Webhook。手机需要访问 Dashboard 时，请把 `publicBaseUrl` 配置为局域网 IP 或内网穿透地址，而不是 `127.0.0.1`。

## 数据目录

默认数据目录为当前工作目录下的 `.agentdesk`：

```text
.agentdesk/
  agentdesk.sqlite
  server.json
```

- `agentdesk.sqlite` 保存会话状态、事件、快照、提醒、通知和设置。
- `server.json` 保存 Master URL 和 token，供同机 Worker 自动连接。

可以通过 `--data-dir` 或 `AGENTDESK_DATA_DIR` 修改数据目录。

## 安全说明

AgentDesk Dashboard 可以向真实终端写入输入，因此默认只监听 `127.0.0.1`。如果需要局域网或公网访问，请显式配置 host、public URL 和 token，并确保不要把长期有效 token 泄露到公开渠道。

## 开发说明

安装依赖：

```bash
npm install
```

常用开发命令：

```bash
npm run dev -- server
npm run dev
npm run dev -- run node -e "console.log('hello')"
npm run typecheck
npm test
npm run build
npm run check
```

更多设计文档见 [docs/README.md](./docs/README.md)。

## License

MIT
