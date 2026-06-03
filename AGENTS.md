# AGENTS.md

## 项目概述

`agentdesk` 是一个基于 Node.js 的 PTY 管理工具，用于把 Coding Agent 的终端会话接入 Web Dashboard，支持观察、提醒和远程接管输入。

- **语言**: TypeScript
- **模块格式**: CommonJS 输出
- **构建输出**: `dist/`
- **包名**: `agentdesk`
- **CLI 命令**: `agentdesk`
- **运行要求**: Node.js `>=22.19.0`
- **关键依赖**: `node-pty`、`ws`、`@xterm/xterm`、内置 `node:sqlite`

## 常用命令

```bash
npm run dev -- server      # 开发模式启动 Master
npm run dev                # 开发模式启动 Worker shell
npm run dev -- run <cmd>   # 开发模式启动 Worker 命令
npm run typecheck          # TypeScript 类型检查
npm test                   # 当前等价于类型检查
npm run build              # 清理并编译到 dist/
npm run check              # typecheck + test + build + 前端语法检查
npm pack --dry-run         # 检查 npm 包内容
```

提交行为变更前通常需要执行：

```bash
npm run check
```

## 项目结构

```text
.
├── src/
│   ├── cli.ts             # CLI 入口，区分 server/worker 模式
│   ├── app.ts             # Master 应用协调层
│   ├── server.ts          # HTTP API、Dashboard 静态资源、WebSocket
│   ├── worker.ts          # Worker PTY 客户端，连接 Master
│   ├── sessionManager.ts  # session 生命周期、输入转发、输出记录
│   ├── analyzer.ts        # PTY 输出规则分析和 waiting_user 状态
│   ├── notifier.ts        # 企业微信通知
│   ├── storage.ts         # SQLite 持久化
│   ├── screenBuffer.ts    # 终端输出快照缓冲
│   ├── config.ts          # 配置和 URL 生成
│   ├── eventBus.ts        # 进程内事件总线
│   ├── types.ts           # 共享类型契约
│   └── util.ts            # 通用工具函数
├── public/
│   ├── index.html         # Dashboard 页面
│   ├── app.js             # Dashboard 行为
│   └── styles.css         # Dashboard 样式
├── scripts/
│   └── fix-node-pty-spawn-helper.cjs
├── docs/                  # 设计和调研文档
└── .github/workflows/     # CI/CD
```

## 架构边界

### Master

Master 由 `agentdesk server` 启动，负责：

- Dashboard、HTTP API 和 WebSocket。
- session 元信息、事件历史、屏幕快照、提醒和设置持久化。
- Analyzer 和通知。
- 将 Dashboard 输入转发给对应 Worker。
- 保存 `.agentdesk/server.json`，复用 token 以支持 Worker 自动重连。

Master 不创建真实 PTY。

### Worker

Worker 由 `agentdesk` 或 `agentdesk run <command>` 启动，负责：

- 连接 Master 的 `/ws/agents`。
- 创建并持有真实 `node-pty`。
- 将本地终端输入写入 PTY。
- 将 Dashboard 输入写入 PTY。
- 将 PTY 输出、输入、resize、exit 上报给 Master。
- Master 重启后按固定 URL/token 自动重连。

Worker 不直接写 SQLite，不加载 Master 存储层。

### Dashboard

Dashboard 是观察和接管界面：

- 可以显示真实 PTY 输出并通过 Web terminal 或多行输入框发送输入。
- 可以做视觉缩放。
- 不应该改变 Worker 的真实 PTY 尺寸。
- Enter 输入必须规范为 PTY 需要的 `\r`。

## 数据和运行文件

- 默认数据目录: 当前工作目录下 `.agentdesk/`
- SQLite: `.agentdesk/agentdesk.sqlite`
- Master 连接信息: `.agentdesk/server.json`
- 构建输出: `dist/`

这些目录和文件默认不提交。

## 开发约定

- 优先保持 Master/Worker 边界清晰，不要让 Worker 依赖 `storage.ts`、`app.ts` 或 Master-only 模块。
- Web Dashboard 可以发送输入，但不能发送真实 PTY resize。
- 新增用户可见行为时同步检查 `README.md`、`docs/*` 和 `CHANGELOG.md`。
- 修改 CLI 参数、数据路径、环境变量、发布流程或架构边界时同步更新 `AGENTS.md`。
- 对输入、通知和日志保持敏感信息意识；不要在通知中发送大段终端内容。
- `references/` 是外部参考项目目录，不作为 AgentDesk 源码提交。
- `dist/` 由构建生成，npm 发布前由 CI 构建并通过 `files` 字段打包。

### Git 规范

- 一个提交只包含一个清晰主题，避免混入无关重构或临时文件。
- 提交前查看 `git status --short` 和 `git diff --stat`。
- 不要回滚或覆盖他人的未提交改动。
- 提交信息使用 Conventional Commits，例如 `feat: add worker reconnect`、`fix: normalize dashboard enter`、`docs: add release guide`。

### 提交前检查

```bash
npm run check
```

如果只改文档，也至少运行：

```bash
npm run typecheck
```

## 发布流程

### 前置准备

1. 在 npm 生成 Automation Access Token。
2. 在 GitHub 仓库 `Settings -> Secrets and variables -> Actions` 添加：
   - `NPM_TOKEN`

### 发布新版本

发布前必须根据 git 差异更新 `CHANGELOG.md`。

```bash
# 1. 确认上一个版本 tag
PREV_TAG=$(git describe --tags --abbrev=0)

# 2. 更新 package 版本，不自动创建 commit/tag
npm version patch --no-git-tag-version
npm version minor --no-git-tag-version
npm version major --no-git-tag-version

# 3. 准备版本变量
VERSION=$(node -p "require('./package.json').version")
NEW_TAG="v${VERSION}"

# 4. 检查上个版本到当前的提交和差异
git log --oneline "${PREV_TAG}..HEAD"
git diff --stat "${PREV_TAG}..HEAD"
git diff "${PREV_TAG}..HEAD"

# 5. 更新 CHANGELOG.md
#    将 Unreleased 内容整理到 ## [${VERSION}] - YYYY-MM-DD

# 6. 验证
npm run check
npm pack --dry-run

# 7. 创建发布提交和 tag
git add package.json package-lock.json CHANGELOG.md
git commit -m "chore: release ${NEW_TAG}"
git tag "${NEW_TAG}"

# 8. 推送代码和 tag
git push && git push --tags
```

推送 `v*` tag 后，GitHub Actions 会自动构建、校验包内容、发布到 npm，并创建 GitHub Release。

### CHANGELOG.md 格式

```markdown
# CHANGELOG.md

## [Unreleased]

## [x.y.z] - YYYY-MM-DD

### Added

- 新增能力。

### Changed

- 行为或体验变化。

### Fixed

- 修复问题。

### Docs

- 文档变化。

### Internal

- 内部重构、测试、构建或发布流程变化。
```

- `Unreleased` 必须位于顶部。
- 发布时只保留非空分类。
- 内容必须来自 `git log <上个tag>..HEAD`、`git diff <上个tag>..HEAD` 和实际代码变更，不要只复制提交标题。
