# Agent Island（`agent-island`）

[![CI](https://github.com/williamscohen/orca-agent-island/actions/workflows/ci.yml/badge.svg)](https://github.com/williamscohen/orca-agent-island/actions/workflows/ci.yml)

一款面向 **Windows** 与 **macOS** 的 Orca 悬浮岛插件：在 Orca 最小化或失焦时，于桌面边缘以垂直胶囊悬浮岛实时展示 **Orca 终端 Agent** 与 **Orca Bot** 的干活进度、完工 / `Needs you` 提醒，并支持一键跳回对应终端或 Bot 对话。

- 零遥测、零统计、零数据上报
- 零网络端口：插件与桌面 Helper 只通过父子进程 `stdin/stdout` 的 NDJSON 通信
- 控制面板零外链：所有样式、脚本、图标均内联打包进单文件 `dist/panel.html`
- Helper 不打包 Chromium：复用系统 WebView（Windows WebView2 / macOS WKWebView）
- 没有 Helper 时自动降级：状态栏计数、控制面板、系统通知照常工作
- MIT 许可

> 当前状态：**v0.1**。TypeScript Worker、控制面板、本地 `orca` CLI 封装、跳转逻辑、Helper 下载/校验/进程管理（`src/`）；Rust 原生悬浮岛 Helper（`helper/`）；CI 与 Release workflow（`.github/workflows/`）均已实现。Helper 二进制**不提交进仓库**，由 Release workflow 构建分发。`src/helper-manifest.ts` 中 `HELPER_SHA256['0.1.0']` 仍为占位：在 Owner 打 tag 触发 Release 并回填真实 SHA-256 之前，插件不会下载或执行 Helper（保持降级模式）。

## 功能概览

- **Agent 状态机**：把 Orca 的 `working / blocked / waiting / done`（+ `outcome=failure`）统一为五态 `working / blocked / waiting / done / failed`，并追踪：
  - 初始快照（`workspace.list({ includeStatus: true })`、`agents.list({ workspaceId })`、`agent.listSessions({ limit: 50 })`）
  - 4 个实时事件：`agent.status.changed`、`workspace.created`、`workspace.removed`、`workspace.changed`
  - 完工/失败的**未读标记**：在面板点击跳转、显式清除（单条/全部）、或切回目标工作区（`workspace.changed`）时清除；Orca 回到前台不会清空未读
- **Bot 监控与真实头像**：只读调用本机 `orca` CLI（`bot list`、`bot item list`、`bot chats`），展示 `Needs you`（映射为待确认）、进行中事项与活跃 Bot 会话（未关闭、`lastAsked` 非空且尚未回复 `lastSaid`、`lastActivityAt` 有效且距今不超过 5 分钟（默认活跃窗口，容忍 60 秒时钟偏移）的会话，含运行中的 Home 会话）；远端配对 Bot（`server` 字段）不参与本地轮询；悬浮岛隐藏且 Orca 在前台时自适应降低轮询频率。Bot 头像完全本地只读解析（`src/bot-avatar.ts`）：读取 `~/.orca/bots/<folder>/bot.json` 及 Orca 安装资源里的透明吉祥物 WebP（`mascot:<ID>`）或 Bot 目录 `avatar.png`（`upload:<version>:<digest>`），也支持旧式 emoji；只接受经过 magic/大小/符号链接/路径包含校验的 PNG/WebP 与严格 `#rrggbb` 背景，零网络、零 SVG。桌面悬浮岛与面板列表优先显示圆形真实头像，加载失败或缺失时回退到 emoji、内置 Agent 品牌图标或首字母；品牌图标覆盖 Claude、Codex/OpenAI、DeepSeek（`dsh`/`reasonix`）、Antigravity（`agy`）、Gemini、Cursor、OpenCode、Hermes、Copilot、Kimi、Qwen 等，双端均为高辨识度静态内联 SVG + 严格 `#rrggbb` 品牌底色、白色前景，零网络/零 `xmlns`，Bot 条目同样适用。Bot 显示名优先取 `botName` 而非 `agent`。展示前 `getState()` 会合并同一 Bot chatId 的 Agent 与 Bot 条目：有 Bot 事项时仅保留失败 Agent，有 Bot 会话时优先保留活跃/未读/最新 Agent 并补齐真实标题与 Bot 名称；同一 Bot 的历史已读 `done` 条目折叠为最新一条（存在活跃/未读/失败条目时隐藏），`jumpToItem` 继续按相同 chatId 富化且合并后的条目 ID 可正常跳转与清除未读。`AgentTracker` 条目同样在主进程内与 `BotAvatarStore` 只读索引匹配：工作区路径须严格位于 `<botsRoot>/<record.folder>` 目录边界内（拒绝前缀子串误匹配），否则按 `workspaceName`（或 `agent:pane:` 条目标题）精确匹配，命中后补齐 Bot 头像字段、`botName` 与 `bot_chat` 跳转目标（从 `structured-agent-session-<uuid>:` 提取 chatId），并在后续事件带入 `terminalId` 时把缺失或仅有 `workspace` 的回退目标升级为终端/Bot 会话目标；Agent 名称优先取事件或会话元数据，缺失时按标题/终端 ID 做安全词边界推断（跳过路径样式文本，避免以项目目录名误判），新建非 Bot 条目仍缺 agent 时按工作区去抖、非阻塞、只读调用 `agents.list({ workspaceId })` 回填，错误仅记日志；完整工作区路径仅保留为内部字段，绝不进入 UI、快照或日志；面板状态与点击跳转（`island.jump`）共用同一富化逻辑，确保面板显示「打开 Bot 会话」的条目点击后确实调用 `openBotChat`。插件激活时先刷新一次头像索引，首帧即可显示本地 Bot 头像；`island.state.avatars` 只下发当前条目实际引用的头像键。
- **点击跳转**：`orca window focus main` 还原窗口 → host `terminal.focus` / `workspace.open`，或 `orca bot chats open <chat-id> --bot <name> --focus`；失败时按稳定错误码返回原因并自动回退。
- **桌面 Helper 管理**：按平台从 GitHub Releases 下载（仅允许 HTTPS 且主机为 `github.com` 或 `*.githubusercontent.com`，手动跟随最多 5 次重定向，流式读取超限立即取消并中止）→ 校验 SHA-256（磁盘临时文件，限时覆盖整个响应体读取）→ 原子移入用户缓存目录 → 以无 shell 子进程启动；缓存命中启动前再次复核摘要防止检测后替换，校验不通过绝不执行；Helper 报告 `fatal` 错误时主动终止并回收子进程，不阻塞后续启动/重启。支持自定义 `helperBinaryPath` 供本地开发；被 macOS Gatekeeper / Windows SmartScreen 拦截时给出三步放行指引。
- **Rust 悬浮岛 Helper**：无边框、透明、始终置顶、不抢焦点的原生悬浮窗，WebView 内嵌胶囊与悬停卡片 UI：
  - 仅在 Orca 最小化 / 失焦 / 始终显示（按 `visibility`）且总开关打开时显示；Orca 窗口最小化、恢复、焦点变化由 OS 钩子（Windows `SetWinEventHook` + 兜底轮询；macOS `NSWorkspace` 通知 + 轮询）驱动，默认隐藏且无 Orca 窗口时绝不显示；双端按严格身份（`Orca.exe` / macOS `com.stablyai.orca*` 或精确 `Orca`/`Orca DEV` 名称）并排除 Helper 自身，聚合全部顶层窗口判定可见与焦点（macOS 以 CoreGraphics 屏幕窗口 `layer == 0` 覆盖 `Cmd+H`/`Cmd+M`）
  - 胶囊按 `dockEdge` 停靠左 / 右（垂直居中）或上 / 下（水平居中，默认 `right`，`bottom` 贴底居中），也可从胶囊/槽位任意位置自由拖拽到屏幕任意位置（4 px 启动阈值，松手或 30 秒超时后钳制到所在显示器工作区并上报 `dock_moved { edge, x, y }`）；松手时按自由拖拽落点智能定边（`settle_free_drag`）：落在顶部/底部 96 px（乘 DPI 缩放）横带内且比左右更近则切换水平 `top`/`bottom`，否则按屏幕左右半区保持垂直 `left`/`right`；换向时保留落点的水平中心或垂直中心（贴近边缘时保留侧边位置，切到底部时对齐原底边），**绝不强制回弹到屏幕中心**。自由位置持久化到 `storage:own` 的 `islandPosition`，重启/显示器移除后钳制到最近或主显示器工作区，面板“重置居中”或用户主动更改 `dockEdge` 可恢复边缘居中（拖拽触发的 `dock_moved` 设置回写不会误清自由位置）。悬停展开卡片时保持胶囊屏幕坐标不变，按胶囊中心相对工作区中心自动选择卡片在左/右/上/下哪一侧（底部贴边时卡片向上展开）。双端均使用光标跟踪与非阻塞事件循环轮询（16 ms `WaitUntil`，Windows/macOS 均不阻塞主事件循环），不依赖易竞态的窗口原生拖拽；多显示器与混合 DPI 下按包含光标/目标点的显示器工作区（不含任务栏/Dock）定位，Windows WebView2 以物理像素显式重设尺寸。
  - 显示缩放：设置项 `islandScale`（0.6–1.3，0.01 精度，默认 0.8，面板滑块 `step=1` 实时调节且不静默取整）；同一份 `ScaledMetrics` 用于窗口布局尺寸与内嵌 UI 的 CSS 变量/悬停卡片尺寸，0.8 参考比例下胶囊厚度 48、槽 36、头像 28、徽标 13、卡片 286×286，0.6/0.8/1.0/1.3 单调缩放且不裁切。窗口四周阴影透明边距 `SHADOW_PAD` 固定为 16 逻辑像素（不随 UI 缩放缩小）；内联 CSS 的阴影最大传播范围严格小于该值、移除 `backdrop-filter` 并提高表面不透明度，溢出按钮盒与槽位尺寸对齐，避免悬停卡片阴影与控件在窗口边缘被裁切
  - 严格逐字段实现 `docs/protocol.md`（256 KiB 行上限、CRLF 剥离、空行忽略、未知字段忽略、非法消息丢弃不退出），首条 stdout 消息为 `ready`
  - WebView 心跳（2 s）、页面就绪超时（10 s）与进程失败看门狗：自动重建并退避，多次失败后上报 `error { fatal: true }`
  - 不监听端口、无外链、无遥测；不打包 Chromium
- **控制台面板**：概览卡片（运行中 / 待确认 / 完工 / 失败）、条目列表（24×24 圆形真实头像、内置 Agent/Bot 品牌静态 SVG 图标——白色图形居中于 15×15 品牌色圆底，覆盖 Claude / Codex / DeepSeek / Antigravity / Gemini / Cursor / OpenCode / Hermes / Copilot / Kimi / Qwen 等——或 emoji/首字母、耗时、Token、消息数、提问、跳转、清除未读）、悬浮岛开关与设置（含“悬浮岛大小”滑块 + 重置、自由位置提示 + “重置居中”）、Helper 状态卡片与错误指引；跟随 Orca 的 `--orca-*` 主题变量，适配浅色 / 深色（通过 `island.theme.sync` 持久化最近主题并同步给 Helper），520px–1440px 宽度无横向溢出；采用固定分区骨架 `#slot-*`（真实 flex/块级布局盒，不使用 `display: contents`）与去抖增量更新：按稳定签名仅重绘变化分区，面板状态签名忽略 Bot 轮询时间戳 `lastPolledAt`，`slot-settings` 的 `data-relative-ts` 属性与文本统一归一化；`#slot-items` 按 `data-item-id` keyed 协调 DOM（复用/移动/增量更新 `.item`，内容更新时保留已加载头像节点并在分组/排序变化时复用节点），头部计数与分组可见性原位同步，已聚焦元素跳过重复 `focus()`；耗时/相对时间由 `tick()` 原位更新属性和文本，滑块拖动时保护设置分区，避免周期性轮询导致闪烁与滚动跳动；头像内联 data URI 使用同步解码且不再懒加载；所有动态文本（含 Bot 错误与相对时间）均 HTML 转义，只有严格校验通过的 PNG/WebP base64 data URI 可进入 `<img src>`。
- **命令**：`Agent Island: 切换悬浮岛显示`、`打开控制台`、`重新检测并重启 Helper`、`刷新状态`。
- **设置**：`visibility`（默认 `when-minimized`）、`dockEdge`（`left` / `right` / `top` / `bottom`，默认 `right`）、`enableBotMonitor`（默认 `true`）、`enableNotifications`（默认 `true`）、`helperBinaryPath`（默认空）、`islandScale`（number，0.6–1.3，0.01 精度，默认 0.8）。此外在 `storage:own` 中持久化 `islandVisible`、`helperEnabled`、`islandTheme` 与 `islandPosition`（自由位置 `{x,y} | null`）。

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
     └──────────┘ │ (tao + wry)     │  SHA-256 │ Application      │
                  └─────────────────┘          │ Support          │
                                               └──────────────────┘
```

- **Worker**（`src/main.ts`）是唯一接触 Orca host API、本机 `orca` CLI 与 Helper 进程的地方；所有 host 方法调用前都先 `host.has(...)` 检查，失败统一记录日志并降级，不产生未处理拒绝。
- **面板**（`src/panel/`）是 Orca 沙箱中的 HTML frame，只通过 `orca.plugin.request` 与 Worker 通信（`island.getState / refresh / toggle / dismiss / jump / settings.update / theme.sync / helper.download / helper.restart / position.reset`），并通过 `island.state` 事件接收状态推送。
- **Helper**（`helper/`，Rust 2021）：独立可执行文件，由 Worker 以子进程启动（`shell: false`）。`stdin` 接收 `snapshot / config / avatar / theme / shutdown`，`stdout` 输出 `ready / error / orca_visibility_changed / dock_moved / focus_* / open_bot_chat / dismiss_done`，`stderr` 仅作诊断。平台层：Windows `tao` + `wry`（WebView2）+ `windows-sys`；macOS `tao` + `wry`（WKWebView）+ `objc2` 自定义非激活 `NSPanel`；其他平台为无窗口 stub（供 CI/Linux 单测）。
- **Helper 协议**：严格类型化的单行 JSON（NDJSON）协议 v1，字段级契约与校验以 `src/protocol.ts` / `docs/protocol.md` 为准；Rust 侧 `helper/src/protocol.rs` 逐字段镜像，并由 `scripts/helper-smoke.mjs` 做真实可执行文件互通冒烟。
- **Helper 分发**：资产名、下载地址、缓存路径与 SHA-256 回填流程详见 [`docs/helper-release.md`](docs/helper-release.md)。

### 目录结构

```text
orca-plugin.json          Orca 插件清单（manifest v2, trusted-worker, 7 项能力）
build.mjs                 esbuild 构建：Worker + 单文件内联控制面板
src/
  main.ts                 Worker 入口 activate/deactivate、状态汇总、事件/命令/面板请求
  agent-tracker.ts        终端 Agent 快照、五态状态机、未读标记
  bot-tracker.ts          Orca Bot 只读轮询与自适应节流
  bot-avatar.ts           Bot 本地头像只读解析（bot.json / mascot WebP / avatar.png / emoji，严格校验与缓存）
  cli.ts                  安全的本地 orca CLI 封装（args 数组、无 shell、超时、输出上限）
  jump.ts                 点击跳转命令编排与错误分类
  protocol.ts             Worker ⇄ Helper NDJSON 协议（校验、编解码、流式容错解码器、快照字节预算裁剪）
  helper-manager.ts       Helper 检测、下载、SHA-256 校验、缓存、进程生命周期、降级
  helper-manifest.ts      资产名、下载 URL、缓存路径、内嵌 SHA-256 清单（含 TODO(release)）
  helper-errors.ts        启动失败分类与未签名三步放行指引
  settings.ts             设置默认值、校验、补丁合并
  panel-contract.ts       面板请求名、事件名与类型
  types.ts                共享类型
  panel/                  控制台面板（index.html / styles.css / main.ts / format.ts / render.ts）
helper/                   Rust Helper crate（orca-agent-island-helper 0.1.0，不提交二进制）
  Cargo.toml / Cargo.lock
  src/main.rs             入口（platform::run）
  src/protocol.rs         协议字段校验、编解码、有界行读取（与 src/protocol.ts 镜像）
  src/visibility.rs       纯函数可见性判定与原因分类
  src/layout.rs           胶囊/卡片缩放尺寸、停靠边缘与自由位置布局、卡片侧选择、工作区钳制、最近边缘吸附
  src/state.rs            revision/seq 单调、配置/主题/快照/Orca 可见性状态机
  src/engine.rs           UI 更新、IPC 命令、心跳/重建看门狗（平台无关，可单测）
  src/ipc.rs              WebView → Rust 页内 IPC 命令解析
  src/ui.rs               内嵌资源打包、转义、状态 payload 构造
  src/ui/                 index.html / styles.css / app.js（经 include_str! 内嵌）
  src/platform/mod.rs     事件循环事件定义与平台分派
  src/platform/win.rs     Windows 窗口/WebView2/Orca 检测/全局钩子
  src/platform/mac.rs     macOS NSPanel/WKWebView/NSWorkspace 监听
  src/platform/stub.rs    非 Windows/macOS 的无窗口 stub（Linux 单测）
scripts/
  validate-plugin.mjs     CI 用离线校验：官方插件 JSON Schema 副本 + 打包/LF/能力/UI 网络扫描
  orca-plugin.v2.schema.json  官方 orca-plugin v2 schema 离线副本
  helper-smoke.mjs        Helper 可执行文件 NDJSON 冒烟测试（不扰动画窗）
  capture-panel-demo.mjs  用虚构演示数据无头渲染控制台截图（脱敏）
test/                     Vitest 单元与集成测试（不依赖真实 Orca 或网络）
docs/
  protocol.md             协议字段级契约（Worker 与 Rust Helper 对齐）
  helper-release.md       Helper 发布、SHA-256 回填、未签名指引
  screenshots/            控制台浅色 / 深色 / 窄屏截图（虚构演示数据）
dist/                     构建产物（需提交）：main.mjs、panel.html
.github/workflows/
  ci.yml                  插件检查 + Helper Linux/Windows/macOS 单测 + 三平台 Release 构建
  release.yml             推送 v* tag 时构建资产、生成 SHA256SUMS.txt 并创建 draft Release
```

## 开发与构建

环境要求：

- Node.js ≥ 20（本仓库在 Node 26 下开发与验证），npm
- Orca 桌面端 ≥ 1.4.260（清单 `engines.orca`；实际使用的最高 host API 为 1.10 的 `agents.list({ workspaceId })`，`Since` 标注见 Orca 生成的类型 `.orca/types`）
- 本机可用 `orca` CLI（`orca plugin validate / dev load / shot / types` 等，随 Orca 桌面端安装）
- Rust ≥ 1.92（`rustup` stable；本地验证使用 1.100.0），Windows 需 WebView2 Runtime（Windows 11 自带）

```bash
# 安装依赖（仅开发依赖：typescript、esbuild、vitest、@types/node；无运行时依赖）
npm ci

# 生成 Orca host 插件类型（输出到 .orca/types，已被 git 忽略）
npm run types

# 类型检查（源码 + 测试；依赖 .orca/types）
npm run typecheck

# 构建：dist/main.mjs（Worker）与 dist/panel.html（内联面板）
npm run build

# 全部单元测试（337 个用例，14 个测试文件；不访问真实 Orca / 网络）
npm run test

# 清单校验（本地使用随 Orca 安装的官方 CLI）
npm run validate          # 等价于 orca plugin validate .

# 离线校验（CI 同款，不依赖 orca CLI）
node scripts/validate-plugin.mjs

# 一键：类型检查 + 构建 + 测试 + 校验
npm run verify
```

### Helper 构建、测试与预览

```bash
cd helper

# 平台无关单测（协议/状态/布局/引擎/Orca 识别/拖拽/UI 资源扫描等；Windows 本地 103 个用例）
cargo test --locked

# 格式检查
cargo fmt --all -- --check

# 构建当前平台 Release 二进制
cargo build --release --locked
# Windows 产物：helper/target/release/orca-agent-island-helper.exe
# macOS 产物：  helper/target/release/orca-agent-island-helper

# 跨目标类型检查（无需 Apple 工具链；CI 会在真实 macOS runner 上编译链接）
DOCS_RS=1 cargo check --target aarch64-apple-darwin
cargo check --target x86_64-unknown-linux-gnu
```

- **预览悬浮岛**：设置环境变量 `AGENT_ISLAND_PREVIEW=1` 启动 Helper，会以空闲态显示悬浮岛（无 Orca 窗口也可查看外观）；正常启动则默认隐藏，等待 Orca 窗口状态与 `config`。
- **协议冒烟**：在仓库根目录运行 `node scripts/helper-smoke.mjs`（默认使用 `helper/target/release/orca-agent-island-helper.exe` / 无扩展名 macOS 路径）。脚本启动真实 Helper，断言首行 `ready`、发送 `config/theme/snapshot` 与畸形行、验证 JSON 输出与退出码，并检查无残留进程。可传位置参数指定其他构建路径（例如 `node scripts/helper-smoke.mjs helper/target/release/orca-agent-island-helper.exe`）。
- **接入真实 Orca**：Worker 会在 Helper 校验清单为占位时拒绝下载；本地通过设置 `helperBinaryPath` 指向 `helper/target/release/orca-agent-island-helper(.exe)` 即可测试完整联动（需 Owner 在本机手动验证，见下文清单）。

### 在真实 Orca 中加载调试

```bash
# 加载开发版插件（首次需按提示加 --approve <fingerprint>）
orca plugin dev load .

# 查看 Worker 日志
orca plugin logs local.agent-island

# 截取控制台面板截图（浅色 / 深色；需要时先把 Orca 窗口最小化以应用主题）
orca plugin shot local.agent-island --panel console --theme light --out .orca/shots/console-light.png --json
orca plugin shot local.agent-island --panel console --theme dark  --out .orca/shots/console-dark.png  --json

# 卸载开发版插件
orca plugin dev unload .
```

说明：

- 首次激活不会自动下载或启动 Helper（只有用户点击「下载并启用桌面悬浮岛」并成功启动后才会记住启用状态）；在 Helper 校验清单仍为占位时，下载按钮会给出明确中文提示且不会发起网络请求。
- 开发验证期间不会触发真实系统通知：通知只在 Agent 状态真正发生 `→ blocked/waiting/done/failed` 转变或 Bot 首次出现新的 `Needs you` 时发送，初始快照与首次轮询保持安静。
- `dist/` 已构建并提交；`.orca/`、`node_modules/`、`helper/target/` 已被 `.gitignore` 忽略，不会提交。
- `docs/screenshots/` 下的三张图由 `scripts/capture-panel-demo.mjs` 使用**虚构演示数据**无头渲染生成（`示例项目` / `Claude 示例` / `Codex 示例` / `示例 Bot` 等），不含任何真实工作区名、路径、PID 或账号信息。

## CI / CD

`.github/workflows/ci.yml`（PR 到 `main`、push 到 `main`、手动触发）：

- **Plugin 任务**（`ubuntu-latest`，Node 24）：`npm ci` → `node build.mjs` → `git diff --exit-code -- dist/`（验证 `dist/` 可复现）→ `npx vitest run` → `node --check helper/src/ui/app.js` → `node scripts/validate-plugin.mjs`（官方插件 JSON Schema 离线副本 + 打包/LF/能力/面板零网络扫描）→ LF 行尾检查 → 禁止提交 Helper 二进制 / `target/` 检查。
- **Helper 测试**（矩阵 `ubuntu-latest / windows-latest / macos-15-intel`）：`cargo fmt --check`（Linux）与 `cargo test --locked`（三平台均真实编译运行平台代码）。
- **Helper 构建**（矩阵 Windows x64、macOS arm64、macOS x64）：`cargo build --release --locked --target ...`，Windows 任务额外以 `HELPER_BIN=<矩阵二进制路径>` 运行 `node scripts/helper-smoke.mjs` 冒烟验证，macOS 二进制执行 ad-hoc `codesign --force --sign -` 并 `codesign --verify`，随后上传资产 artifact。

**如实说明**：CI 中没有官方 `orca` CLI（它随 Orca 桌面端分发，不在 npm 上）。因此 `npm run typecheck`（依赖 `orca plugin types .` 生成的 `.orca/types`）与 `orca plugin validate .` 只在本地执行；CI 用 `scripts/validate-plugin.mjs` 对提交的 schema 副本做离线等价校验，并运行全部 Vitest 测试与构建可复现检查。macOS 二进制在 CI 上真实编译链接，但 macOS 运行时行为在本机（Windows）无法执行，只做了类型检查（`DOCS_RS=1 cargo check --target aarch64-apple-darwin`）。

`.github/workflows/release.yml`（仅推送 `v*` tag 时触发，**不会**在 PR/CI 中触发）：

权限采用最小化配置：顶层 `permissions: contents: read`，仅 `release` 任务单独提升为 `contents: write`，构建与上传 artifact 任务保持只读。

1. 三平台矩阵构建 Release 二进制并上传 artifact；
2. `release` 任务下载全部 artifact，按固定顺序生成 `SHA256SUMS.txt`：

   ```text
   orca-agent-island-helper-win32-x64.exe
   orca-agent-island-helper-darwin-arm64
   orca-agent-island-helper-darwin-x64
   ```

3. 使用 `gh release create "$TAG" ... --draft` 创建 **draft** Release 并上传 3 个二进制与 `SHA256SUMS.txt`（若同名 Release 已存在则 `gh release upload --clobber`）。

> v0.1 目前**没有**打 tag、没有创建 Release；Owner 发布时按 [`docs/helper-release.md`](docs/helper-release.md) 打 tag、从 draft 校验资产、回填 `src/helper-manifest.ts` 的 SHA-256、重新构建并提交 `dist/`，再发布 Release。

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
- 回填后需要更新 `test/helper-manifest.test.ts` 的占位断言，重新执行 `npm run build` 并提交 `dist/`；详细发布清单见 [`docs/helper-release.md`](docs/helper-release.md)。

## Owner 本机实测清单（v0.1 发布前）

1. 在 Windows 本机 `cd helper && cargo build --release --locked`，确认生成 `helper/target/release/orca-agent-island-helper.exe`（不提交）。
2. `node scripts/helper-smoke.mjs` 通过且无残留 `orca-agent-island-helper.exe` 进程。
3. `AGENT_ISLAND_PREVIEW=1 helper/target/release/orca-agent-island-helper.exe`：确认悬浮岛以空闲胶囊出现在屏幕右缘、透明无边框、不抢焦点，可拖拽到任意位置（松手不回弹居中）、可拖拽换边。
4. 在真实 Orca 中加载开发版插件，在设置 `helperBinaryPath` 指向本地 Helper；分别验证 `when-minimized`（最小化 Orca 出现、还原消失）、`when-unfocused`（切到其他应用出现、Orca 获得焦点消失）、`always`，以及自由拖拽到任意位置/边缘后重启仍记住、面板“重置居中”与更改停靠边缘清除自由位置。
5. 依次验证：点击运行中条目跳回对应终端/工作区；Bot `Needs you` 显示与点击打开 Bot 会话；Bot 真实头像（mascot/upload/emoji/Agent/Bot 品牌图标）与 Bot 名称显示；同一 Bot 会话不重复出现（Agent 与 Bot 条目合并、历史已读 done 折叠）；Claude/Codex/DeepSeek/Antigravity/Gemini/Cursor/OpenCode/Hermes/Copilot/Kimi/Qwen 品牌图标可辨识且无裁切；控制台“悬浮岛大小”滑块实时缩放并重置回 80%；完工条目出现“已完成”提示与未读红点；点击条目跳转后未读清除；悬停展开卡片保持胶囊不动、移出收起；`visible` 总开关关闭后立即隐藏。
6. 检查系统通知仅在状态真正变化时出现（初始加载保持安静），悬浮岛内不显示任何真实数据到日志/仓库。
7. 只读检查 `orca plugin logs local.agent-island` 无错误后执行 `orca plugin dev unload .`，确认 Helper 进程随 Worker 退出。
8. 发布时：打 `v0.1.0` tag 触发 `release.yml`，等待 draft Release 资产齐全，下载并核对 `SHA256SUMS.txt` 与二进制哈希，再按 `docs/helper-release.md` 回填 SHA-256 并提交 `dist/`，最后手动发布 Release。
9. macOS 实机（Owner 有设备时）：下载 `darwin-arm64` / `darwin-x64` 资产，按 Gatekeeper 三步指引放行，验证悬浮岛显示/隐藏/点击跳转/拖拽与 Orca 窗口层级。

## 权限说明（capabilities）

清单只声明以下 7 项最小能力，均为对象形式：

| 能力 | 用途 |
| --- | --- |
| `agent:read` | 读取 Agent 状态与事件，用于状态机与提醒 |
| `workspace:read` | `workspace.list` 读取工作区名称/分支/状态 |
| `workspace:write` | 点击跳转时调用 `workspace.open` / `terminal.focus` |
| `history:read` | `agent.listSessions` 读取历史会话的 Token 数与消息数 |
| `notifications:show` | 发送完工 / 待确认 / `Needs you` 系统通知 |
| `settings:own` | 读写本插件自己的 6 项设置 |
| `storage:own` | 持久化悬浮岛开关、Helper 启用状态、最近主题与自由位置 |

**不申请** `terminal:send`（不向终端输入任何内容）与 `secrets:own`（不接触任何密钥）。CLI 只调用只读子命令与跳转/打开命令，从不发送消息、不修改 Bot 事项。

## 隐私与安全

- **零遥测**：不收集、不上报任何使用数据、崩溃数据、机器标识或统计信息；没有第三方 SDK。Helper 同样不发起任何网络请求。
- **零端口**：不监听任何 TCP/UDP 端口，不运行本地 HTTP 服务；Worker 与 Helper 仅通过子进程管道交换 NDJSON。Helper 的 WebView 通过 `wry` 的 `with_html` 直接加载内联 HTML 字符串，并使用自定义 IPC（`window.ipc.postMessage`），不加载任何远程 URL。
- **面板与 Helper UI 零外链**：`dist/panel.html` 与 `helper/src/ui/` 不包含任何外部资源引用、`fetch`/XHR/WebSocket 或跳转链接；图标为内联 SVG。Rust 单测与 `validate-plugin.mjs` 会扫描资源与 UI 脚本。
- **唯一网络访问**：仅当用户明确点击「下载并启用桌面悬浮岛」时，从 `github.com/williamscohen/orca-agent-island` 的 Release 下载 Helper 资产；校验 SHA-256 通过后才执行。Helper 可执行文件本身只在构建/发布时从源码产出，运行时不联网。
- **CLI 安全**：`orca` CLI 调用使用参数数组、`shell: false`；Windows 的 `.cmd` 启动器经 `cmd.exe /d /s /c` 时会先按规则转义参数；每次调用有超时与输出上限。
- **最小权限**：不申请 `terminal:send`、`secrets:own`；不读写其它插件的数据或配置。
- **不可信输入**：Worker 与 Helper 双向校验协议字段、限制行长（256 KiB），丢弃非法消息而不崩溃；Helper 页面脚本完全通过 `textContent`/DOM API 渲染数据，状态通过转义后的内联脚本注入，头像 data URI 经严格 PNG/WebP base64 校验后通过 `setAvatar` 独立注入并在 `<img>` 加载失败时回退到 emoji / 静态内联品牌 SVG / 首字母；控制台面板所有拼入 `innerHTML` 的动态字段与 Bot 提示文本均经 `escapeHtml` 转义；面板增量更新按转义后的稳定签名逐分区比较，`slot-items` 使用 keyed DOM 协调，`data-elapsed-id`/`data-relative-ts` 属性与文本仅通过属性和 `textContent` 原位更新；品牌图标仅为编译内联静态 SVG 常量，不引入外部资源或 `xmlns`。
- **本地头像只读**：`src/bot-avatar.ts` 只读取本机 Bot 配置、上传 PNG 与 Orca 安装资源的吉祥物 WebP，不读取 SVG、不访问网络、不写入 Bot 文件，也不在日志中输出 Bot 名称、ID 或本机路径；`AgentEntry` 的完整工作区路径仅作进程内严格目录边界匹配，快照/视图/日志均不输出，`island.state.avatars` 仅包含当前条目引用的键。

## 已知限制与占位

- **Helper 尚未发布**：`src/helper-manifest.ts` 中 `HELPER_SHA256['0.1.0']` 三个平台的值为空占位，因此「下载并启用桌面悬浮岛」当前会返回 `manifest_placeholder` 并保持降级模式；本地开发可通过 `helperBinaryPath` 指向自建 Helper。
- **macOS 运行时未经本机实测**：本机为 Windows。macOS 后端已实现并通过 `DOCS_RS=1 cargo check --target aarch64-apple-darwin` 类型检查与 CI 真实编译，但未在 macOS 实机上运行；`darwin-arm64` / `darwin-x64` 的交互（非激活 `NSPanel` 层级、全局拖拽轮询、NSWorkspace 通知）需 Owner 在有 macOS 设备时按上文清单验证。
- **macOS 拖拽实现**：悬浮岛是自定义非激活 `NSPanel`，拖拽通过轮询 `NSEvent` 全局鼠标状态实现，而非 `performWindowDragWithEvent`；实机上极端多显示器切换场景可能有细微延迟。
- **Windows 悬浮岛点击激活**：已通过 `WS_EX_NOACTIVATE`、`WS_EX_TOOLWINDOW`、子类化拦截 `WM_MOUSEACTIVATE` 与 `ShowWindow(SW_SHOWNOACTIVATE)` 尽量防止抢焦点；WebView2 子窗口在部分系统上仍可能短暂获得焦点，若出现可在实机反馈。
- **未签名二进制**：v0.1 阶段 Helper 可能未做 Apple 公证 / Windows 代码签名（CI 仅对 macOS 做 ad-hoc 签名），首次启动可能被 Gatekeeper / SmartScreen 拦截；控制台会显示三步放行指引，可执行文件本身需要用户自行信任。
- **Bot 监控依赖本机 `orca` CLI**：找不到 CLI、未登录或命令失败时，`botMonitor.lastError` 会展示原因，其余功能不受影响。
- **历史会话字段**：`agent.listSessions` 需要 host API 1.9；旧版 Orca 上 Token / 消息数显示为 `—`。
- **Bot 头像降级**：找不到 `~/.orca/bots`、安装资源目录或头像文件不合法/超大时，桌面悬浮岛与面板自动回退到 emoji、内置 Agent 品牌图标或首字母，不影响任务与 Bot 条目展示；远程配对 Bot 的本地配置不在本机时不显示真实头像。
- **仅支持三个平台**：其他平台（Linux、Windows arm64 等）会报 `unsupported_platform`，但状态栏、控制台与通知仍可用；Linux 上 Rust crate 可编译为无窗口 stub 用于单测，不参与发布。
- **CI 覆盖边界**：CI 不含官方 Orca CLI，因此不做 `orca plugin validate` 与依赖 `.orca/types` 的 `tsc` 类型检查；这两项在本地验证，离线 schema/打包校验由 `scripts/validate-plugin.mjs` 承担。

## 许可

[MIT](LICENSE) © 2026 williamscohen
