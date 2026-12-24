# Agent Island（`agent-island`）

一款面向 **Windows** 与 **macOS** 的 Orca 悬浮岛插件：在 Orca 最小化或失焦时，于桌面边缘以垂直胶囊悬浮岛实时展示 **Orca 终端 Agent** 与 **Orca Bot** 的干活进度、完工 / `Needs you` 提醒，并支持一键跳回对应终端或 Bot 对话。

- 零遥测、零统计、零数据上报
- 零网络端口：插件与桌面 Helper 只通过父子进程 `stdin/stdout` 的 NDJSON 通信
- 控制面板零外链：所有样式、脚本、图标均内联打包进单文件 `dist/panel.html`
- 没有 Helper 时自动降级：状态栏计数、控制面板、系统通知照常工作
- MIT 许可

> 当前状态：**v0.1 Phase 1（TypeScript 插件核心）**。Worker、控制面板、本地 `orca` CLI 封装、跳转逻辑、Helper 下载/校验/进程管理与协议已实现并有完整单元测试；Rust 原生 Helper 与 Release 资产属于后续阶段，本仓库不包含 Helper 二进制。

## 功能概览

- **Agent 状态机**：把 Orca 的 `working / blocked / waiting / done`（+ `outcome=failure`）统一为五态 `working / blocked / waiting / done / failed`，并追踪：
  - 初始快照（`workspace.list({ includeStatus: true })`、`agents.list({ workspaceId })`、`agent.listSessions({ limit: 50 })`）
  - 4 个实时事件：`agent.status.changed`、`workspace.created`、`workspace.removed`、`workspace.changed`
  - 完工/失败的**未读标记**：在面板点击跳转、清除、或 Orca 回到前台 / 切回目标工作区时清除
- **Bot 监控**：只读调用本机 `orca` CLI（`bot list`、`bot item list`、`bot chats`），展示 `Needs you`（映射为待确认）、进行中事项与活跃 Bot 会话；悬浮岛隐藏且 Orca 在前台时自适降低轮询频率。
- **点击跳转**：`orca window focus main` 还原窗口 → host `terminal.focus` / `workspace.open`，或 `orca bot chats open <chat-id> --bot <name> --focus`；失败时按稳定错误码返回原因并自动回退。
- **桌面 Helper 管理**：按平台从 GitHub Releases 下载 → 校验 SHA-256（磁盘临时文件）→ 原子移入用户缓存目录 → 以无 shell 子进程启动；校验不通过绝不执行。支持自定义 `helperBinaryPath` 供本地开发；被 macOS Gatekeeper / Windows SmartScreen 拦截时给出三步放行指引。
- **控制台面板**：概览卡片（运行中 / 待确认 / 完工 / 失败）、条目列表（耗时、Token、消息数、提问、跳转、清除未读）、悬浮岛开关与设置、Helper 状态卡片与错误指引；跟随 Orca 的 `--orca-*` 主题变量，适配浅色 / 深色，520px–1440px 宽度无横向溢出。
- **命令**：`Agent Island: 切换悬浮岛显示`、`打开控制台`、`重新检测并重启 Helper`、`刷新状态`。
- **设置**：`visibility`（默认 `when-minimized`）、`dockEdge`（默认 `right`）、`enableBotMonitor`（默认 `true`）、`enableNotifications`（默认 `true`）、`helperBinaryPath`（默认空）。

## 架构

```text
┌────────────────────────── Orca Host ──────────────────────────┐
│  host APIs: workspace.list / agents.list / agent.listSessions │
│             terminal.focus / workspace.open / notifications   │
│  events: agent.status.changed, workspace.*                    │
│  settings / storage / panels                                  │
└───────────────┬──────────────────────────────┬────────────────┘
                │ OrcaWorkerApi                │ window.orca (frame)
        ┌───────▼────────┐            ┌────────▼─────────┐
        │ Worker 进程     │            │ panel.html 面板   │
        │ dist/main.mjs  │◄─plugin────┤ (沙箱 HTML frame) │
        │  AgentTracker  │  .request  │  仅内联资源       │
        │  BotTracker    │  /on state └──────────────────┘
        │  HelperManager │
        │  jump / CLI    │      stdin/stdout NDJSON（无端口）
        └───┬────────┬───┘───────────────────────────────┐
            │        │                                   │
     ┌──────▼───┐ ┌──▼──────────────┐          ┌─────────▼────────┐
     │ orca CLI │ │ Helper 进程      │          │ 用户缓存目录      │
     │ (只读)   │ │ Rust 原生悬浮岛   │◄─下载校验─┤ %LOCALAPPDATA% / │
     └──────────┘ │ (Phase 2)        │  SHA-256 │ Application      │
                  └─────────────────┘          │ Support          │
                                               └──────────────────┘
```

- **Worker**（`src/main.ts`）是唯一接触 Orca host API、本机 `orca` CLI 与 Helper 进程的地方；所有 host 方法调用前都先 `host.has(...)` 检查，失败统一记录日志并降级，不产生未处理拒绝。
- **面板**（`src/panel/`）是 Orca 沙箱中的 HTML frame，只通过 `orca.plugin.request` 与 Worker 通信（`island.getState / refresh / toggle / dismiss / jump / settings.update / helper.download / helper.restart`），并通过 `island.state` 事件接收状态推送。
- **Helper 协议**：严格类型化的单行 JSON（NDJSON）协议 v1，详见 [`docs/protocol.md`](docs/protocol.md)。
- **Helper 分发**：资产名、下载地址、缓存路径与 SHA-256 回填流程详见 [`docs/helper-release.md`](docs/helper-release.md)。

### 目录结构

```text
orca-plugin.json          Orca 插件清单（manifest v2, trusted-worker, 7 项能力）
build.mjs                 esbuild 构建：Worker + 单文件内联控制面板
src/
  main.ts                 Worker 入口 activate/deactivate、状态汇总、事件/命令/面板请求
  agent-tracker.ts        终端 Agent 快照、五态状态机、未读标记
  bot-tracker.ts          Orca Bot 只读轮询与自适应节流
  cli.ts                  安全的本地 orca CLI 封装（args 数组、无 shell、超时、输出上限）
  jump.ts                 点击跳转命令编排与错误分类
  protocol.ts             Worker ⇄ Helper NDJSON 协议（校验、编解码、流式容错解码器）
  helper-manager.ts       Helper 检测、下载、SHA-256 校验、缓存、进程生命周期、降级
  helper-manifest.ts      资产名、下载 URL、缓存路径、内嵌 SHA-256 清单（含 TODO(release)）
  helper-errors.ts        启动失败分类与未签名三步放行指引
  settings.ts             设置默认值、校验、补丁合并
  panel-contract.ts       面板请求名、事件名与类型
  types.ts                共享类型
  panel/                  控制台面板（index.html / styles.css / main.ts / format.ts）
test/                     Vitest 单元与集成测试（不依赖真实 Orca 或网络）
docs/
  protocol.md             协议字段级契约（Phase 2 Rust Helper 对齐用）
  helper-release.md       Helper 发布、SHA-256 回填、未签名指引
  screenshots/            控制台浅色 / 深色截图（可选）
dist/                     构建产物（需提交）：main.mjs、panel.html
```

## 开发与构建

环境要求：

- Node.js ≥ 20（本仓库在 Node 26 下开发与验证），npm
- Orca 桌面端 ≥ 1.4.260（清单 `engines.orca`；实际使用的最高 host API 为 1.10 的 `agents.list({ workspaceId })`，`Since` 标注见 Orca 生成的类型 `.orca/types`）
- 本机可用 `orca` CLI（`orca plugin validate / dev load / shot` 等）

```bash
# 安装依赖（仅开发依赖：typescript、esbuild、vitest、@types/node；无运行时依赖）
npm ci

# 生成 Orca host 插件类型（输出到 .orca/types，已被 git 忽略）
npm run types

# 类型检查（源码 + 测试）
npm run typecheck

# 构建：dist/main.mjs（Worker）与 dist/panel.html（内联面板）
npm run build

# 全部单元测试（211 个用例，11 个测试文件；不访问真实 Orca / 网络）
npm run test

# 清单校验
npm run validate          # 等价于 orca plugin validate .

# 一键：类型检查 + 构建 + 测试 + 校验
npm run verify
```

### 在真实 Orca 中加载调试

```bash
# 加载开发版插件（首次需按提示加 --approve <fingerprint>）
orca plugin dev load .

# 查看 Worker 日志
orca plugin logs <plugin-key>

# 截取控制台面板截图（浅色 / 深色）
orca plugin shot . --panel console --theme light --out docs/screenshots/console-light.png --width 1280 --height 900 --json
orca plugin shot . --panel console --theme dark  --out docs/screenshots/console-dark.png  --width 1280 --height 900 --json
```

说明：

- 首次激活不会自动下载或启动 Helper（只有用户点击「下载并启用桌面悬浮岛」并成功启动后才会记住启用状态）；在 Helper 校验清单仍为占位时，下载按钮会给出明确中文提示且不会发起网络请求。
- 开发验证期间不会触发真实系统通知：通知只在 Agent 状态真正发生 `→ blocked/waiting/done/failed` 转变或 Bot 首次出现新的 `Needs you` 时发送，初始快照与首次轮询保持安静。
- `dist/` 已构建并提交；`.orca/`、`node_modules/`、`helper/target/` 已被 `.gitignore` 忽略，不会提交。

## Helper 分发与 SHA-256 回填（摘要）

- 支持平台：`win32-x64`、`darwin-arm64`、`darwin-x64`。
- Release 资产名：
  - `orca-agent-island-helper-win32-x64.exe`
  - `orca-agent-island-helper-darwin-arm64`
  - `orca-agent-island-helper-darwin-x64`
  - 以及 `SHA256SUMS.txt`
- 下载地址：`https://github.com/williamscohen/orca-agent-island/releases/download/v<version>/<asset>`
- 缓存路径：Windows `%LOCALAPPDATA%\orca-agent-island\bin\<version>\<asset>`；macOS `~/Library/Application Support/orca-agent-island/bin/<version>/<asset>`。
- **SHA-256 回填位置**：`src/helper-manifest.ts` 中的 `HELPER_SHA256['0.1.0']`（当前三项为空占位，带 `TODO(release)` 标记）。空值或非 64 位小写十六进制会被判定为占位并**拒绝下载与执行**。
- 回填后需要重新执行 `npm run build` 并提交 `dist/`；详细发布清单见 [`docs/helper-release.md`](docs/helper-release.md)。

## 权限说明（capabilities）

清单只声明以下 7 项最小能力，均为对象形式：

| 能力 | 用途 |
| --- | --- |
| `agent:read` | 读取 Agent 状态与事件，用于状态机与提醒 |
| `workspace:read` | `workspace.list` 读取工作区名称/分支/状态 |
| `workspace:write` | 点击跳转时调用 `workspace.open` / `terminal.focus` |
| `history:read` | `agent.listSessions` 读取历史会话的 Token 数与消息数 |
| `notifications:show` | 发送完工 / 待确认 / `Needs you` 系统通知 |
| `settings:own` | 读写本插件自己的 5 项设置 |
| `storage:own` | 持久化悬浮岛开关与 Helper 启用状态 |

**不申请** `terminal:send`（不向终端输入任何内容）与 `secrets:own`（不接触任何密钥）。CLI 只调用只读子命令与跳转/打开命令，从不发送消息、不修改 Bot 事项。

## 隐私与安全

- **零遥测**：不收集、不上报任何使用数据、崩溃数据、机器标识或统计信息；没有第三方 SDK。
- **零端口**：不监听任何 TCP/UDP 端口，不运行本地 HTTP 服务；Worker 与 Helper 仅通过子进程管道交换 NDJSON。
- **面板零外链**：`dist/panel.html` 不包含任何外部资源引用、`fetch`/XHR 或跳转链接；图标为内联 SVG。
- **唯一网络访问**：仅当用户明确点击「下载并启用桌面悬浮岛」时，从 `github.com/williamscohen/orca-agent-island` 的 Release 下载 Helper 资产；校验 SHA-256 通过后才执行。
- **CLI 安全**：`orca` CLI 调用使用参数数组、`shell: false`；Windows 的 `.cmd` 启动器经 `cmd.exe /d /s /c` 时会先按规则转义参数；每次调用有超时与输出上限。
- **最小权限**：不申请 `terminal:send`、`secrets:own`；不读写其它插件的数据或配置。

## 已知限制与占位

- **Helper 尚未发布**：`src/helper-manifest.ts` 中 `HELPER_SHA256['0.1.0']` 三个平台的值为空占位，因此「下载并启用桌面悬浮岛」当前会返回 `manifest_placeholder` 并保持降级模式；本地开发可通过 `helperBinaryPath` 指向自建 Helper。
- **Rust Helper 属于 Phase 2**：仓库目前没有 `helper/` 源码与 Release workflow；协议契约已在 `docs/protocol.md` 固化。
- **未签名二进制**：v0.1 阶段 Helper 可能未做 Apple 公证 / Windows 代码签名，首次启动可能被 Gatekeeper / SmartScreen 拦截；控制台会显示三步放行指引，可执行文件本身需要用户自行信任。
- **Bot 监控依赖本机 `orca` CLI**：找不到 CLI、未登录或命令失败时，`botMonitor.lastError` 会展示原因，其余功能不受影响。
- **历史会话字段**：`agent.listSessions` 需要 host API 1.9；旧版 Orca 上 Token / 消息数显示为 `—`。
- **仅支持三个平台**：其他平台（Linux、Windows arm64 等）会报 `unsupported_platform`，但状态栏、控制台与通知仍可用。

## 许可

[MIT](LICENSE) © 2026 williamscohen
