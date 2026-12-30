[English](README.md) | **简体中文**

# Agent Island（`agent-island`）

[![CI](https://github.com/williamscohen/orca-agent-island/actions/workflows/ci.yml/badge.svg)](https://github.com/williamscohen/orca-agent-island/actions/workflows/ci.yml)

<p align="center">
  <img src="assets/icon.png" width="104" height="104" alt="Agent Island 图标">
</p>

<p align="center">
  <img src="docs/screenshots/cover.png" alt="Agent Island v0.2.4 商店封面（v0.2.5–v0.2.7 原样沿用）：只显示 Bot 的深色右侧悬浮岛与点击展开的分组卡片、浅色底部悬浮岛，以及 Helper 区块置顶的控制台">
</p>

Agent Island 是一款面向 **Windows** 与 **macOS** 的 **Orca** 悬浮岛插件：在 Orca 最小化或失焦时，于桌面边缘以无边框胶囊悬浮岛实时展示 **Orca Bot**（本机与配对远程主机）的干活进度、完工 / `Needs you` 提醒，并支持一键跳回对应 Bot 对话；终端 Coding Agent 行保留在控制台面板默认折叠的「终端 Agent（追溯）」分组中。

- 零遥测、零统计、零数据上报
- 零网络端口：插件与桌面 Helper 只通过父子进程 `stdin/stdout` 的 NDJSON 通信
- 控制面板零外链：所有样式、脚本与内置图标均内联打包进单文件 `dist/panel.html`
- Helper 不打包 Chromium：复用系统 WebView（Windows WebView2 / macOS WKWebView）
- 没有 Helper 时自动降级：状态栏计数、控制面板、系统通知照常工作
- MIT 许可

> **当前状态：v0.2.7（插件 `0.2.7` 与 Helper `0.2.7`）。** Issue #58 修复 macOS 拖到顶部时的边缘吸附：固定画布 `NSPanel` 子类在拖拽期间返回提议的 frame，让透明画布可以越过可见屏幕边界，同时落定后的胶囊仍齐平留在工作区内。Issue #60 将每次成功 `worktree ps` 轮询得到的全部远程 Bot 首页 folder id 保存在仅用于跳转的索引中，因此即使首页在当前可见列表中处于非活跃隐藏状态，仍能补全 `workspaceId`，点击远程 Bot 头像或条目会通过 `workspace.open` 在当前主窗口打开，而不是回退到独立窗口。插件标记为 `0.2.7`（`package.json`、`package-lock.json`、`orca-plugin.json`、四语言顶栏副标题与 worker banner）；`HELPER_VERSION = '0.2.7'`，`HELPER_SHA256['0.2.7']` 包含 Release workflow run `52687160913` 生成并核验的三项摘要，已发布 `0.1.0`–`0.2.4` 条目保持不变。capabilities 保持 7 项、无新增遥测/外链，网络访问仍仅限用户显式触发的 GitHub Release 下载。测试规模：24 个测试文件 / 929 个 Vitest 用例；Rust 单测 Windows 本地 176 个。
>
> **上一版本：v0.2.6（纯插件侧功能发布）。** Issue #56 新增 **重新下载 Helper** 与 **清理旧版本**，插件标记升至 `0.2.6`，继续复用 Helper `0.2.4`。v0.2.6 原始发布时测试规模为 24 个测试文件 / 919 个 Vitest 用例；Rust 单测 176 个。
>
> **上一版本：v0.2.5（纯插件侧修复发布）。** Issue #51：点击配对远程 Bot 时先聚焦现有主窗口并调用宿主 `workspace.open`（目标为远程 Bot 的 `folder:<id>` 工作区），让 Bot 首页直接在当前主窗口打开而不新开窗口；宿主不支持 `workspace.open` 或调用失败时回退到现有新窗口逻辑。已知局限：只能切到远程 Bot 首页，不能定位某一条具体对话；若该远程 Bot 工作区正被独立 Bot 子窗口拥有，请求可能被路由到子窗口或失败后回退。本机 Bot 跳转行为不变。
>
> **上一版本：v0.2.4（插件与 Helper 均为 `0.2.4`）。** 悬浮岛/Helper 只显示 Bot 行（终端 Agent 保留在控制台默认折叠的 Agent 分组）、远程 Bot 稳定的「服务器色 + Bot 名首字母」占位头像、点击展开的分组卡片（待你确认 → 等待中 → 进行中 → 已完成/失败）与行内二级信息、等待中不再计入待确认、控制台「桌面悬浮岛 Helper」区块置顶并默认折叠（未安装时显示「未安装 Helper」提醒标签）。`HELPER_SHA256['0.2.4']` 包含三项已回填真实摘要，历史 `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` / `0.2.3` 真实摘要逐字不变。

## 截图

下列截图均由真实 `dist/panel.html` 与真实 `helper/src/ui/` 页面配合 **100% 虚构演示数据** 渲染生成（`示例项目` / `示例 Bot` 等），不含任何真实工作区名、用户名、本机路径、私人会话或账号数据。历史遗留的 `docs/screenshots/console-narrow-520.png` 窄屏预览保留不动，不列入商店截图清单。

| 深色桌面 · 右侧停靠 | 浅色桌面 · 底部停靠 |
| --- | --- |
| ![深色桌面上右侧竖向胶囊与点击展开的分组卡片](docs/screenshots/island-dark.png) | ![浅色桌面上底部横向胶囊与点击展开的分组卡片](docs/screenshots/island-light.png) |
| 只显示 Bot 的右侧竖向胶囊 + 点击展开的分组卡片（待你确认 / 等待中 / 进行中 / 默认折叠的已完成与失败），含远程 Bot 服务器色占位头像与演示 Bot 头像。 | 只显示 Bot 的底部横向胶囊 + 点击展开的分组卡片，完整呈现 16px 无裁切柔和阴影与横向布局。 |

| 深色控制台 | 浅色控制台 |
| --- | --- |
| ![深色主题控制台面板，Helper 区块位于顶部并默认折叠、Bot 状态分组（含等待中分组）、默认折叠的终端 Agent 追溯分组与远程 Bot 占位头像](docs/screenshots/console-dark.png) | ![浅色主题控制台面板，Helper 区块位于顶部并默认折叠、Bot 状态分组、默认折叠的终端 Agent 追溯分组与远程 Bot 占位头像](docs/screenshots/console-light.png) |
| 真实控制面板：顶部默认折叠的 Helper 区块、Bot 状态分组、默认折叠的终端 Agent 追溯分组、远程 Bot 占位头像、悬浮岛大小滑块与运行中的 Helper 状态。 | 同一真实控制面板的浅色主题，Helper 区块置顶并展示浅色中性占位。 |

v0.2.4 已用 `node scripts/capture-panel-demo.mjs` 配合 100% 虚构演示数据重新生成商店截图（只显示 Bot 的悬浮岛、点击展开的分组卡片、Helper 区块置顶、远程 Bot 占位头像），不含任何真实工作区/Bot 名、本机路径、IP 或私有数据；历史遗留的 `console-narrow-520.png` 保持不动。v0.2.5 至 v0.2.7 沿用 v0.2.4 商店截图（封面图上的版本标记仍为 v0.2.4），未重新生成截图。

## 功能概览

- **悬浮岛只显示 Bot（v0.2.4，Issue #45）**：悬浮胶囊与 Helper 快照只接收 `kind === 'bot'` 的行（本机 Bot + 配对远程主机 Bot）；终端 Agent 行保留在控制台面板单独的默认折叠「终端 Agent（追溯）」分组中，通知、跳转与 Needs you 逻辑不变。悬停仅通过 CSS 高亮头像与状态环，不再展开卡片；单击岛面展开分组卡片（Windows 仅鼠标；macOS 另支持键盘 `Enter`/`Space` 展开、`Esc` 收起），再次单击、点击卡片外、窗口失焦或 `Esc` 收起，拖拽越过阈值后松手不会误触发展开。结构化 Agent 行与实时 Bot 会话合并后仍按语义 Bot 行处理（标准化为 `kind:'bot'`），不会从悬浮岛消失。卡片按「待你确认 → 等待中 → 进行中 → 已完成/失败（默认折叠并显示计数）」分组，项目名完整换行显示、任务标题单行省略，鼠标移到某行时在该行下方展开项目 / 最近消息 / 消息数与 token 二级信息。
- **远程 Bot 占位头像（v0.2.4，Issue #46）**：无面板手选头像且 `bot list` 未提供合法 `avatar` 的远程 Bot 显示稳定的「服务器色 + Bot 名首字母」占位（同一服务器颜色一致、跨刷新/重启不变，不同服务器颜色由大色彩空间哈希保证可见区分，支持 CJK 与 emoji 代理对；仅独立的 `远程`/`Remote` 前缀会被剥离，`远程办公` 不会与 `办公` 混同；`bot_chat.environment` 透传到 Helper 载荷，两端共享黄金夹具）；优先级为面板手选覆盖 > 宿主 `bot list` 的合法 `avatar`/`avatarColor`（如 `mascot:T1` + `#b3dbf4`，`toBot()` 已解析，零改动前向兼容）> 占位。面板头像选择器仍可用，并提示远程 Bot 头像需等待 Orca 版本支持自动获取。
- **Helper 区块置顶（v0.2.4，Issue #49）**：控制台将「桌面悬浮岛 Helper」作为第一个区块放在概览 KPI 之前，新用户与重置设置后默认折叠（手动展开偏好会记住）。没有可用 Helper 二进制时（未下载、下载失败、平台不支持、自定义路径无效）折叠标题行直接显示提醒色「未安装 Helper」标签与行内「下载并启用」入口；已安装并运行时保持「运行中 · v版本」摘要。
- **Agent 状态机**：把 Orca 的 `working / blocked / waiting / done`（+ `outcome=failure`）统一为五态 `working / blocked / waiting / done / failed`，并追踪：
  - 初始快照（`workspace.list({ includeStatus: true })`、`agents.list({ workspaceId })`、`agent.listSessions({ limit: 50 })`）
  - 4 个实时事件：`agent.status.changed`、`workspace.created`、`workspace.removed`、`workspace.changed`
  - 完工/失败的**未读标记**：在面板点击跳转、显式清除（单条/全部）、或切回目标工作区（`workspace.changed`）时清除；Orca 回到前台不会清空未读
- **原版 Coding Agent 品牌图标**：10 个原版 SVG 图形提取自 Orca（MIT 许可）图标组件（Claude、Codex、Copilot、OpenCode、Grok、Droid、Aider、Pi、OMP、Kilo），35 个原版 PNG favicon 来自 Orca 的 `src/shared/agent-icons`（Antigravity、Hermes、DeepSeek `dsh`、Cursor、Gemini、Kimi、Qwen Code、Trae、Cline、Devin、Kiro、Goose、Amp、Crush、Aug、CodeBuddy、Qoder、Qoder CN、OpenClaw、OpenClaude 素材、MiMo Code、MiniMax Code、Continue、Mistral Vibe、Rovo、Muse、ZCode、JCode、Ante、Autohand、Codebuff、Freebuff、Command Code、Prime Agent、Reasonix），覆盖全部 47 个 Orca `TuiAgent` 标识 + `dsb` 与常见别名（`claude-agent-teams`/`claudecode`/`openclaude`→Claude、`openai`→Codex、`opencode2`→OpenCode、`dsb`/`deepseek`→DeepSeek `dsh`、`qwen`→Qwen Code 等）。100% 离线：`build.mjs` 校验每个 PNG 的魔数与 ≤16 KiB 上限，并把 base64 data URI 编码进提交入库的静态模块 `src/agent-brand-icons.generated.{ts,json}`；运行时不扫盘、不访问任何 URL。SVG 品牌标以内联方式渲染在清爽中性圆底上（浅色主题白色 + 细描边；深色主题柔和深中性 `#222733` + 细描边），保留原版颜色语义（Claude `#D97757`、墨色图形使用 `currentColor`、OMP 使用纯品牌紫避免 gradient id 冲突、Kilo/Droid 保留黑底品牌标）。PNG 品牌标沿用既有头像通道以 `brand:<key>` 键下发（`state.avatars` 仅包含当前条目实际引用的键；Hermes 等深色线稿/浅底标附加 `avatarBg: #f8fafc`），在圆内以 68% 尺寸 `object-fit: contain` 呈现，绝不裁切图形；Bot 头像（`mascot:`/`upload:`/`cartoon:`）保持满铺 `object-fit: cover`。v0.2.0 补齐遗漏的品牌图标并适配 Hermes 与方形 PNG 素材（浅底与等比 contain 呈现），统一中性圆底观感。归属与商标声明见 `assets/agent-icons/NOTICE.md`。
- **Bot 监控与真实头像**：只读调用本机 `orca` CLI（`bot list`、`bot item list`、`bot chats`），展示 `Needs you`（映射为待确认）、进行中事项与活跃 Bot 会话（未关闭、`lastAsked` 非空且尚未回复 `lastSaid`、`lastActivityAt` 有效且距今不超过 5 分钟（默认活跃窗口，容忍 60 秒时钟偏移）的会话，含运行中的 Home 会话）；远端配对 Bot（`server` 字段）不参与本地轮询；悬浮岛隐藏且 Orca 在前台时自适应降低轮询频率。Bot 头像完全本地只读解析（`src/bot-avatar.ts`）：读取 `~/.orca/bots/<folder>/bot.json` 及 Orca 安装资源里的透明吉祥物 WebP（`mascot:<ID>`）或 Bot 目录 `avatar.png`（`upload:<version>:<digest>`），也支持旧式 emoji；只接受经过 magic/大小/符号链接/路径包含校验的 PNG/WebP 与严格 `#rrggbb` 背景，零网络、零 SVG。桌面悬浮岛与面板列表优先显示圆形真实头像，加载失败或缺失时回退到 emoji、原版 Agent 品牌图标（10 个原版 SVG + 35 个内嵌 PNG，覆盖 40+ Coding Agent，见上）或首字母，Bot 条目同样适用——BotTracker 产出且无本地头像/emoji 的条目会回退到 PNG 品牌标（`brand:<key>`），SVG 品牌仍走内联渲染。Bot 显示名优先取 `botName` 而非 `agent`。展示前 `getState()` 会合并同一 canonical Bot chatId 的 Agent 与 Bot 条目：有 `bot_item` 时抑制非失败 Agent 与重复 Bot 会话；有 `bot_chat` 时优先保留活跃/未读/最新 Agent 并补齐真实标题与 Bot 名称；同一 Bot 的历史已读 `done` 条目折叠为最新一条（该 Bot 存在活跃/未读/失败条目时隐藏）；失败 Agent 始终保留。`jumpToItem` 按同一 chatId 富化，合并后的条目 ID 仍可正常跳转与清除未读。`AgentTracker` 条目同样在主进程内与 `BotAvatarStore` 只读索引匹配：工作区路径须严格位于 `<botsRoot>/<record.folder>` 目录边界内（拒绝前缀子串误匹配），否则按 `workspaceName`（或 `agent:pane:` 条目标题）精确匹配，命中后补齐 Bot 头像字段、`botName` 与 `bot_chat` 跳转目标（从 `structured-agent-session-<uuid>:` 提取 chatId），并在匹配到 Bot record 且能从 `paneKey`/`terminalId` 得到 structured chat id 时，把非 `bot_chat` 目标（包括缺失、仅有 `workspace` 回退，或 AgentTracker 在初始/后续 `terminalId` 生成/刷新的 `terminal` 目标）升级为 `bot_chat`（保留已有 `bot_chat` 语义）；普通非结构化 terminal Agent 保持 `terminal` 目标并被纯 Bot 悬浮岛排除；Agent 名称优先取事件或会话元数据，缺失时按标题/`paneKey`/`terminalId` 做安全词边界推断（跳过路径样式文本，避免以项目目录名误判），新建非 Bot 条目仍缺 agent 时按工作区去抖、非阻塞、只读调用 `agents.list({ workspaceId })` 回填；若请求在途期间又有新的回填需求，则以 `dirty` 标记在当前请求完成后合并再跑一轮（同一工作区同时最多一个请求，不丢新条目），错误仅静默记录。完整工作区路径仅保留为内部字段，绝不进入 UI、快照或日志；面板状态与点击跳转（`island.jump`）共用同一富化逻辑，确保面板显示「打开 Bot 会话」的条目点击后确实调用 `openBotChat`。插件激活时先刷新一次头像索引，首帧即可显示本地 Bot 头像；`island.state.avatars` 只下发当前条目实际引用的头像键。
- **v0.2.0 Helper 与面板行为**：
  - **贴边吸附与零位移展开**：停靠或磁性吸附的边缘会把该侧阴影边距收拢为贴边内边距，使胶囊与工作区边缘齐平；展开卡片（v0.2.0–v0.2.3 为悬停、v0.2.4 起为点击）时保持胶囊屏幕坐标不变（零位移）；卡片列表在状态推送期间保留 `.card-list` 节点与滚动偏移，不再回到顶部；未变化的状态推送在重绘前去重。
  - **macOS Dock 行为**：Helper 以辅助应用（`NSApplicationActivationPolicyAccessory`）运行并隐藏 Dock 图标（`set_dock_visibility(false)`），在 tao delegate 运行后重新断言 `Accessory` 策略，因此 Dock 中不会出现通用 `exec` 图标；拖拽轮询与定时器保持协作，拖动更平滑。
  - **Remote Orca Server 监控**：只读调用 `orca worktree ps --environment <selector> --json`，把配对的 Remote Orca Server 工作区、远程 Agent 与远程 Bot Home 工作区投影为带服务器标识的常规悬浮岛条目；远程 Bot 条目可聚焦或打开其本地桌面 Bot 窗口；`enableRemoteMonitor`（默认 `true`）控制远程轮询，失败时静默降级。远程 Bot 可从离线本地吉祥物目录手动选择头像与可选 `#rrggbb` 背景（按 Bot 持久化到 `storage:own` 的 `remoteBotAvatars`），无可用头像的 Bot 回退到稳定的「服务器色 + Bot 名首字母」占位（v0.2.4，Issue #46）而非 Agent 品牌图标。
  - **统一排序与胶囊历史窗口**：Worker 与 Helper 共用一套基于真实活动时间戳的确定性排序；`sortMode` 默认 `status-recent`（另支持 `unread-first`、`recent`），`capsuleHistoryWindow` 控制悬浮胶囊中已读完工条目的保留时长（默认 `24h`，另支持 `7d`、`all`）。
  - **离线四语言界面**：控制台面板、状态栏、桌面通知与悬浮岛 Helper 可在 `en`、`zh-CN`、`ko`、`ja` 之间离线切换（设置项 `language`，默认 `zh-CN`）；Worker 向 Helper 下发 `config.language`，面板本地缓存选择并由 `island.settings.update` 持久化。
  - **控制台顶栏标识**：控制台顶栏使用自定义内联 Agent Island SVG 标识（无外部资源、无 `xmlns`、无旧版悬浮岛图形）。
  - **面板推送预算与状态缓存**：`orca.panels.post` 推送受宿主 256 KiB 上限约束，`buildPanelPushState` 以 200 KiB 为预算（省略 `availableMascots`、裁剪可由目录解析的吉祥物头像，仍超限时再移除剩余头像）；`island.getState` / `island.refresh` 通过 1 MiB 请求通道返回完整状态。面板缓存吉祥物目录与引用头像，为裁剪推送恢复它们，并按缺失头像签名最多触发一次受门控的后台 `island.getState` 补拉（最多记录 64 个签名、防并发、防循环），在吉祥物目录尚未初始化时同样覆盖无法解析的 `mascot:*` 键。
  - **目标校验**：远程 Bot 的 `bot_chat` 目标可省略 `chatId` 以聚焦/打开本地桌面 Bot 窗口；Worker 侧用 `CONTROL_CHARS_PATTERN`（C0、DEL、C1、`U+2028`、`U+2029`）校验 `terminal`（`terminalId` / `workspaceId`）、`workspace`（`workspaceId`）与 `bot_chat`（`bot` / `chatId` / `botId` / `environmentId` / `workspaceId`），Rust `parse_target` 用 Unicode `Cc` 控制字符校验 `terminal` 的 `terminalId` / `workspaceId`、`workspace` 的 `workspaceId`，以及 `bot_chat` 仅解析的 `bot` / `environment` / `chatId`。
- **v0.2.3 面板与 macOS Helper 行为**：
  - **控制台分区折叠**：「实时概览」「悬浮岛控制」「桌面悬浮岛 Helper」分区与「完工与失败」分组可通过标题切换按钮折叠/展开，偏好持久化在本地；每个分区标题实时显示本地化摘要（`{total} 个条目 · 待确认 {needsYou}`、`已开启 · {percent}%` / `已关闭 · {percent}%`、`{summary} · v{version}`、`{count} 条未读`）及本地化收起/展开 aria 标签。Helper 分区仅对真实故障（`error` 阶段、不支持的平台，或忙碌阶段之外的致命 `lastError`）自动展开一次并显示提醒徽标；`downloading/verifying/starting/stopped/idle/ready` 等正常阶段以及健康 → 停止 → 启动中 → 运行中的正常重启保持中性，不会误报降级警告。新增未读完工条目仍会自动展开一次完工分组。
  - **macOS 固定画布平滑悬浮岛**：可见状态下的 macOS 面板在整个生命周期内保持展开画布尺寸；原生阶段（`hidden / showing / collapsed-stable / expanding / expanded-stable / collapsing / hiding`）与槽位 CSS 变量通过 `window.__agentIsland.setPhase` / `setSlots` 下发，展开/收起仅切换合成层透明度/变换阶段而不调用 `SetFrame`。过渡时长（显示 120 ms、展开 160 ms、收起 140 ms、隐藏 120 ms，含 24 ms 显示延迟）在 `prefers-reduced-motion: reduce` 下归零。透明区域点击穿透（`ignoresMouseEvents` 加原生命中区域）；延迟窗口边框提交等待双 rAF `frame_applied` token 确认或 150 ms 兜底，仅在 token 匹配且目标矩形仍与期望布局一致时提交，过期帧直接丢弃，并将 CSS 槽位、命中区域与引擎度量随边框原子提交，使拖拽释放及换朝向/换卡片侧时保持一致。卡片问题气泡限制为 3 行，完整文本通过 title 提示展示。
- **点击跳转**：`orca window focus main` 还原窗口 → host `terminal.focus` / `workspace.open`，或 `orca bot chats open <chat-id> --bot <name> --focus`；失败时按稳定错误码返回原因并自动回退。远程 Bot 会先 best-effort 打开远程对话、若本机存活窗口已显示匹配的 Bot 窗口或精确远程工作区则聚焦它，随后（v0.2.5，Issue #51）聚焦主窗口并调用宿主 `workspace.open { workspaceId: 'folder:<id>' }` 在当前主窗口打开该 Bot 首页，失败或宿主不支持时才回退 `orca open --new-window --bot <bot> --host runtime:<environmentId>` 新窗口逻辑。
- **Helper 重新下载与旧版本清理（v0.2.6，Issue #56）**：控制台 Helper 区块新增 **重新下载 Helper** 与 **清理旧版本**。重新下载会先停止运行中的 Helper，只删除当前 `HELPER_VERSION` 的缓存文件，再从该版本官方 GitHub Release 重新下载、校验 SHA-256 并启动；不下载其他版本、不跳过校验，下载中按钮置灰并显示进度，下载失败复用现有下载错误文案（缓存删除/进程停止失败另有可读错误），旧文件已删除而下载失败时回到「未安装 Helper」状态并保留「下载并启用」入口。清理会列出缓存目录中除 `HELPER_VERSION` 外的版本文件夹及占用空间，只删除 `bin` 缓存根目录下名称形如版本号、非符号链接的文件夹（删除前再次确认当前版本不在列表内），跳过并说明无法删除的条目，不中断且不影响运行中的 Helper；使用自定义 `helperBinaryPath` 时仍可清理缓存旧版本但不触碰自定义文件。
- **桌面 Helper 管理**：按平台从 GitHub Releases 下载（仅允许 HTTPS 且主机为 `github.com` 或 `*.githubusercontent.com`，手动跟随最多 5 次重定向，流式读取超限立即取消并中止）→ 校验 SHA-256（磁盘临时文件，限时覆盖整个响应体读取）→ 原子移入用户缓存目录 → 以无 shell 子进程启动；缓存命中启动前再次复核摘要防止检测后替换，校验不通过绝不执行；Helper 报告 `fatal` 错误时主动终止并回收子进程，不阻塞后续启动/重启。支持自定义 `helperBinaryPath` 供本地开发；被 macOS Gatekeeper / Windows SmartScreen 拦截时给出三步放行指引。
- **Rust 悬浮岛 Helper**：无边框、透明、始终置顶、不抢焦点的原生悬浮窗，WebView 内嵌胶囊与点击展开的分组卡片 UI：
  - 仅在 Orca 最小化 / 失焦 / 始终显示（按 `visibility`）且总开关打开时显示；Orca 窗口最小化、恢复、焦点变化由 OS 钩子（Windows `SetWinEventHook` + 兜底轮询；macOS `NSWorkspace` 通知 + 轮询）驱动，默认隐藏且无 Orca 窗口时绝不显示；双端按严格身份（`Orca.exe` / macOS `com.stablyai.orca*` 或精确 `Orca`/`Orca DEV` 名称）并排除 Helper 自身，聚合全部顶层窗口判定可见与焦点（macOS 以 CoreGraphics 屏幕窗口 `layer == 0` 覆盖 `Cmd+H`/`Cmd+M`）
  - 胶囊按 `dockEdge` 停靠左 / 右（垂直居中）或上 / 下（水平居中，默认 `right`，`bottom` 贴底居中、卡片向上展开），也可从胶囊/槽位任意位置自由拖拽到屏幕任意位置（4 px 启动阈值，松手或 30 秒超时后钳制到所在显示器工作区并上报 `dock_moved { edge, x, y }`）；松手时按自由拖拽落点智能定边（`settle_free_drag`）：落在顶部/底部 96 px（乘 DPI 缩放）横带内且比左右更近则切换水平 `top`/`bottom`，否则按屏幕左右半区保持垂直 `left`/`right`；换向时保留落点的水平中心或垂直中心（贴近边缘时保留侧边位置，切到底部时对齐原底边），**绝不强制回弹到屏幕中心**。自由位置持久化到 `storage:own` 的 `islandPosition`，重启/显示器移除后钳制到最近或主显示器工作区，面板“重置居中”或用户主动更改 `dockEdge` 可恢复边缘居中（拖拽触发的 `dock_moved` 设置回写不会误清自由位置）。展开卡片时保持胶囊屏幕坐标不变，按胶囊中心相对工作区中心自动选择卡片在左/右/上/下哪一侧（底部贴边时卡片向上展开）。双端均使用光标跟踪与非阻塞事件循环轮询（16 ms `WaitUntil`，Windows/macOS 均不阻塞主事件循环），不依赖易竞态的窗口原生拖拽；多显示器与混合 DPI 下按包含光标/目标点的显示器工作区（不含任务栏/Dock）定位，Windows WebView2 以物理像素显式重设尺寸。
  - 显示缩放：设置项 `islandScale`（0.6–1.3，0.01 精度，默认 0.8，面板滑块 `step=1` 实时调节且不静默取整）；同一份 `ScaledMetrics` 用于窗口布局尺寸与内嵌 UI 的 CSS 变量/卡片尺寸，0.8 参考比例下胶囊厚度 48、槽 36、头像 28、徽标 13、卡片 370×482，0.6/0.8/1.0/1.3 单调缩放且不裁切。窗口四周阴影透明边距 `SHADOW_PAD` 固定为 16 逻辑像素（不随 UI 缩放缩小）；内联 CSS 的阴影最大传播范围严格小于该值、移除 `backdrop-filter` 并提高表面不透明度，溢出按钮盒与槽位尺寸对齐，避免卡片阴影与控件在窗口边缘被裁切。
  - 严格逐字段实现 `docs/protocol.md`（256 KiB 行上限、CRLF 剥离、空行忽略、未知字段忽略、非法消息丢弃不退出），首条 stdout 消息为 `ready`。
  - WebView 心跳（2 s）、页面就绪超时（10 s）与进程失败看门狗：自动重建并退避，多次失败后上报 `error { fatal: true }`。
  - 不监听端口、无外链、无遥测；不打包 Chromium。
- **控制台面板**：概览卡片（运行中 / 待确认 / 完工 / 失败）、条目列表（24×24 圆形真实头像、原版 Agent/Bot 品牌图标——10 个原版内联 SVG 置于 24 px 中性圆底内，图形 16 px（约 67%）；35 个内嵌 PNG 品牌标通过 `brand:<key>` data URI 以 68% 尺寸 contain 呈现、永不裁切——或 emoji/首字母、耗时、Token、消息数、提问、跳转、清除未读）、悬浮岛开关与设置（含“悬浮岛大小”滑块 + 重置、自由位置提示 + “重置居中”）、Helper 状态卡片与错误指引；跟随 Orca 的 `--orca-*` 主题变量，适配浅色 / 深色（通过 `island.theme.sync` 持久化最近主题并同步给 Helper），520px–1440px 宽度无横向溢出；采用固定分区骨架 `#slot-*`（真实 flex/块级布局盒，不使用 `display: contents`）与去抖增量更新：按稳定签名仅重绘变化分区，面板状态签名忽略 Bot 轮询时间戳 `lastPolledAt`，`slot-settings` 的 `data-relative-ts` 属性与文本统一归一化；`#slot-items` 按 `data-item-id` keyed 协调 DOM（复用/移动/增量更新 `.item`，内容更新时保留已加载头像节点、分组/排序变化时复用节点，并使用递增游标顺序协调函数避免固定 anchor 造成错排），头部计数与分组可见性原位同步，已聚焦元素跳过重复 `focus()`；耗时/相对时间由 `tick()` 原位更新属性和文本，滑块拖动时保护设置分区，避免周期性轮询导致闪烁与滚动跳动；头像内联 data URI 使用同步解码且不再懒加载；所有动态文本（含 Bot 错误与相对时间）均 HTML 转义，只有严格校验通过的 PNG/WebP base64 data URI 可进入 `<img src>`。
- **命令**：`Agent Island: 切换悬浮岛显示`、`打开控制台`、`重新检测并重启 Helper`、`刷新状态`。
- **设置**：`visibility`（默认 `when-minimized`）、`dockEdge`（`left` / `right` / `top` / `bottom`，默认 `right`）、`enableBotMonitor`（默认 `true`）、`enableRemoteMonitor`（默认 `true`）、`enableNotifications`（默认 `false`；默认关闭，以免与 Orca 原生系统通知重复，并避免在通知标题中暴露当前宿主 `publisher.id` 前缀；开启时涵盖 Agent 失败 / 完工 / 待确认与 Bot 决策通知）、`helperBinaryPath`（默认空）、`islandScale`（number，0.6–1.3，0.01 精度，默认 0.8）、`sortMode`（`status-recent` / `unread-first` / `recent`，默认 `status-recent`）、`capsuleHistoryWindow`（`24h` / `7d` / `all`，默认 `24h`）与 `language`（`en` / `zh-CN` / `ko` / `ja`，默认 `zh-CN`）。此外在 `storage:own` 中持久化 `islandVisible`、`helperEnabled`、`islandTheme`、`islandPosition`（自由位置 `{x,y} | null`）与 `remoteBotAvatars`。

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
- **Helper 分发**：资产名、下载地址、缓存路径、SHA-256 回填与发布注意事项详见 [`docs/helper-release.md`](docs/helper-release.md)。

### 目录结构

```text
orca-plugin.json          Orca 插件清单（manifest v2，trusted-worker，7 项能力，商店 icon/cover/screenshots）
build.mjs                 esbuild 构建：Worker + 单文件内联控制面板
assets/
  icon.png                512x512 插件/商店图标（由 capture-panel-demo.mjs 生成）
  agent-icons/            35 个原版 Orca PNG 品牌图标（原始文件未修改）+ NOTICE.md 归属说明
src/
  main.ts                 Worker 入口 activate/deactivate、状态汇总、事件/命令/面板请求
  agent-tracker.ts        终端 Agent 快照、五态状态机、未读标记、安全 Agent 推断/回填
  agent-brand.ts          静态品牌数据访问、无原型别名解析器、内联 SVG 构建
  agent-brand-data.json   数据源：10 个原版 SVG 图形、35 个 PNG 键与归一化别名表
  agent-brand-icons.generated.ts/.json  build.mjs 生成：离线 PNG data URI 与 agentBrandIconFor
  bot-tracker.ts          Orca Bot 只读轮询与自适应节流
  bot-avatar.ts           Bot 本地头像只读解析（bot.json / mascot WebP / avatar.png / emoji）
  remote-tracker.ts       配对 Remote Orca Server 工作区/Agent/Bot 只读轮询与条目投影
  i18n.ts                 离线四语言词典（en / zh-CN / ko / ja）与格式化函数
  cli.ts                  安全的本地 orca CLI 封装（args 数组、无 shell、超时、输出上限）
  jump.ts                 点击跳转命令编排与错误分类
  protocol.ts             Worker ⇄ Helper NDJSON 协议（校验、编解码、流式容错解码器、快照字节预算裁剪）
  helper-manager.ts       Helper 检测、下载、SHA-256 校验、缓存、进程生命周期、降级
  helper-manifest.ts      资产名、下载 URL、缓存路径、历史 v0.1.0/v0.1.1/v0.2.0/v0.2.1/v0.2.3/v0.2.4 摘要 + v0.2.7 已回填摘要
  helper-errors.ts        启动失败分类与未签名三步放行指引
  settings.ts             设置默认值、校验、补丁合并
  panel-contract.ts       面板请求名、事件名与类型
  types.ts                共享类型
  panel/                  控制台面板（index.html / styles.css / main.ts / format.ts / render.ts / reconcile.ts / state-cache.ts / state-adopt.ts / remote-bot-control.ts / language.ts）
helper/                   Rust Helper crate（orca-agent-island-helper 0.2.7，不提交二进制）
  Cargo.toml / Cargo.lock
  src/main.rs             入口（platform::run）
  src/protocol.rs         协议字段校验、编解码、有界行读取（与 src/protocol.ts 镜像）
  src/visibility.rs       纯函数可见性判定与原因分类
  src/layout.rs           胶囊/卡片缩放尺寸、停靠边缘与自由位置布局、卡片侧选择、工作区钳制、智能定边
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
  validate-plugin.mjs     CI 离线校验：官方插件 JSON Schema 副本 + 打包/LF/能力/UI 网络扫描
  orca-plugin.v2.schema.json  官方 orca-plugin v2 schema 离线副本
  helper-smoke.mjs        Helper 可执行文件 NDJSON 冒烟测试（不扰动画窗）
  capture-panel-demo.mjs  可复现虚构演示资产（静态品牌 JSON、临时文件原子替换）：icon、cover、1440x900 截图
test/                     Vitest 单元与集成测试（不依赖真实 Orca 或网络）
docs/
  protocol.md             协议字段级契约（Worker 与 Rust Helper 对齐）
  helper-release.md       Helper 发布、SHA-256 回填、未签名指引、商店资产说明
  screenshots/            cover + 4 张最新 1440x900 商店截图（另保留历史 console-narrow-520.png）
dist/                     构建产物（需提交）：main.mjs、panel.html
README.md                 英文文档
README.zh-CN.md           简体中文文档（本文件）
.github/workflows/
  ci.yml                  插件检查 + Helper Linux/Windows/macOS 单测 + 三平台 Release 构建
  release.yml             推送 helper-v* tag 时构建资产、生成 SHA256SUMS.txt 并创建 draft Release vX.Y.Z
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

# 全部单元测试（929 个用例，24 个测试文件；不访问真实 Orca / 网络）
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

# Rust 单测（协议/状态/布局/引擎/Orca 识别/拖拽/UI 资源扫描及平台测试；Windows 本地 176 个用例，macOS/Linux 由 CI 矩阵运行）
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
- **接入真实 Orca**：本地端到端测试可通过设置 `helperBinaryPath` 指向 `helper/target/release/orca-agent-island-helper(.exe)`（见下文手动验收清单）。`HELPER_VERSION` 为 `0.2.7`，`HELPER_SHA256['0.2.7']` 已回填 Release `v0.2.7` 的三项已核验摘要（Release workflow run `52687160913`）：默认 `detect()` 离线报告 `manifestReady: true` 并返回当前平台摘要，默认下载并启用指向 `v0.2.7` Release URL 并按内嵌摘要校验（字节不匹配以 `checksum_mismatch` 拒绝）；显式注入的空或畸形清单仍在任何网络请求与进程启动前以 `manifest_placeholder` 拒绝。资产目前在 Draft Release `v0.2.7` 中，待该 Release Publish 后可公开下载。历史 `HELPER_SHA256['0.2.4']`（run `52459497647`）以及 `0.2.3`（run `52285177376`）、`0.2.1`（run `51964063303`）、`0.2.0`、`0.1.1`、`0.1.0` 摘要逐字不变且继续就绪。
- **重新生成截图与商店资产**：在仓库根目录运行 `node scripts/capture-panel-demo.mjs [outDir]`（默认 `outDir` 为 `docs/screenshots`，同时生成 `assets/icon.png`）。脚本使用本地无头 Chromium（可用 `CHROME_PATH` / `EDGE_PATH` 指定，自动探测 Chrome/Edge），从 `src/agent-brand-data.json` 与 `src/agent-brand-icons.generated.json` 静态读取品牌数据（不使用动态代码求值），用 mock 数据渲染真实 `dist/panel.html` 与真实 `helper/src/ui/` 页面，检查浏览器退出码/信号与图片尺寸/字节上限，先写入同目录临时文件再原子 `renameSync` 替换最终文件，并输出每张图的尺寸/字节数；不会启动 Helper 或修改 Orca 设置/存储；历史文件 `console-narrow-520.png` 保持不动。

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

- 首次激活不会自动下载或启动 Helper（只有用户点击「下载并启用桌面悬浮岛」并成功启动后才会记住启用状态）；正常下载会校验 `HELPER_VERSION`（`0.2.7`）对应的内嵌摘要，`0.2.7` 已回填 Release workflow run `52687160913` 的三项已核验摘要，因此默认 `detect()` 报告 `manifestReady: true`，下载目标为 `v0.2.7` Release URL。资产在维护者 Publish 前仍位于 Draft Release `v0.2.7`。历史已发布 `0.2.4`、`0.2.3`、`0.2.1`、`0.2.0`、`0.1.1` 与 `0.1.0` 摘要继续保留且就绪；空或畸形清单（例如显式注入的清单）始终在任何网络请求前以 `manifest_placeholder` 拒绝，自定义 `helperBinaryPath` 仍优先用于本地构建。
- 开发验证期间不会触发真实系统通知：`enableNotifications` 默认为 `false`；显式开启后，通知只在 Agent 状态真正发生 `→ blocked/done/failed`（v0.2.4 起 Waiting 不再作为 Needs you 提醒）转变或 Bot 首次出现新的 `Needs you` 时发送，初始快照与首次轮询保持安静。
- `dist/` 已构建并提交；`.orca/`、`node_modules/`、`helper/target/` 已被 `.gitignore` 忽略，不会提交。
- `docs/screenshots/` 中 manifest 引用的全部图片（`cover.png`、`island-dark.png`、`island-light.png`、`console-dark.png`、`console-light.png`）均由 `scripts/capture-panel-demo.mjs` 使用**虚构演示数据**（`示例项目 Alpha`、`示例项目 Beta`、`示例工作室 Gamma`、`示例 Bot` 等）无头渲染生成，不含任何真实工作区名、路径、PID 或账号信息。历史 `console-narrow-520.png` 保持原样且不列入商店 manifest。

## CI / CD

`.github/workflows/ci.yml`（PR 到 `main`、push 到 `main`、手动触发）：

- **Plugin 任务**（`ubuntu-latest`，Node 24）：`npm ci` → `node build.mjs` → `git diff --exit-code -- dist/`（验证 `dist/` 可复现）→ `npx vitest run` → `node --check helper/src/ui/app.js` → `node scripts/validate-plugin.mjs`（官方插件 JSON Schema 离线副本 + 打包/LF/能力/面板零网络扫描）→ LF 行尾检查 → 禁止提交 Helper 二进制 / `target/` 检查。
- **Helper 测试**（矩阵 `ubuntu-latest / windows-latest / macos-15-intel`）：`cargo fmt --check`（Linux）与 `cargo test --locked`（三平台均真实编译运行平台代码）。
- **Helper 构建**（矩阵 Windows x64、macOS arm64、macOS x64）：`cargo build --release --locked --target ...`，Windows 任务额外以 `HELPER_BIN=<矩阵二进制路径>` 运行 `node scripts/helper-smoke.mjs` 冒烟验证，macOS 二进制执行 ad-hoc `codesign --force --sign -` 并 `codesign --verify`，随后上传资产 artifact。

**如实说明**：CI 中没有官方 `orca` CLI（它随 Orca 桌面端分发，不在 npm 上）。因此 `npm run typecheck`（依赖 `orca plugin types .` 生成的 `.orca/types`）与 `orca plugin validate .` 只在本地执行；CI 用 `scripts/validate-plugin.mjs` 对提交的 schema 副本做离线等价校验，并运行全部 Vitest 测试与构建可复现检查。macOS 二进制在 CI 上真实编译链接，但 macOS 运行时行为在本机（Windows）无法执行，只做了类型检查（`DOCS_RS=1 cargo check --target aarch64-apple-darwin`）。

### v0.2.7 发布说明

- **Stage 1（已合并）：** PR #62 以 squash 方式合入 `main` 得到 **`M1_v027 = 6c2b5baed41035e5d7ff2017fc6c9979d615bf83`**，`main` push CI run [`52686869191`](https://github.com/williamscohen/orca-agent-island/actions/runs/52686869191) 在 attempt 1 通过 7/7 jobs。Stage 1 将插件与 Helper 版本标记同步到 `0.2.7`，新增空 `HELPER_SHA256['0.2.7']` 占位，更新版本绑定的 Rust 协议测试并重建 `dist/`；历史摘要与条目保持不变。
- **Helper 构建与 Draft Release：** annotated tag `helper-v0.2.7`（tag 对象 `7b8492399d9040262f5dc97ad61cb4fb21a3de5d`，message `Release Agent Island helper v0.2.7`，解引用 `M1_v027`，只推一次）触发 Release workflow run [`52687160913`](https://github.com/williamscohen/orca-agent-island/actions/runs/52687160913)（attempt 1，4/4 jobs 成功），创建 Draft Release `v0.2.7`（id `503474779`，name `Agent Island v0.2.7`，`tag_name: v0.2.7`、`draft: true`、`prerelease: false`、`target_commitish: main`，包含 3 个平台 Helper 与 311 字节 `SHA256SUMS.txt` 共 4 个资产）。
- **四重校验：** 四个资产已下载到仓库外，并分别与本地 SHA-256 重算、`SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节核对一致。核验结果：`win32-x64` `2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72`（704,000 字节）、`darwin-arm64` `e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9`（942,384 字节）、`darwin-x64` `120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5`（978,768 字节）、`SHA256SUMS.txt` `c35fd83e8aca03f880afb929cf53ea7c84af5c15ec815202d9bb14616ff86ee7`（311 字节）。本地与 PR 校验完成后已删除临时下载目录。
- **Stage 2（已提交评审，停在合并前）：** 分支 `release/v0.2.7-stage2-checksums` 基于 `M1_v027`，回填 `HELPER_SHA256['0.2.7']`，把默认清单测试恢复为就绪断言，同步发布文档并重建 `dist/`。相对 `M1_v027`，`helper/` 与 `.github/workflows/` 为零 diff，7 项 capabilities 保持不变。
- **STOP 状态：** 未合并 Stage 2 PR，未创建 `v0.2.7` tag，Draft Release `v0.2.7` 未发布；历史已公开 tag/Release 与 Owner 本机插件环境均未改动。
- 测试规模：24 个测试文件 / 929 个 Vitest 用例；Rust 单测 Windows 本地 176 个。

### v0.2.6 发布说明

- **纯插件侧功能发布（Issue #56）：** 新增 **重新下载 Helper**（`island.helper.redownload` → `HelperManager.redownload()`）：运行中先停止，只删除 `<cache root>/<HELPER_VERSION>/<asset>`（缓存根目录在 Windows 为 `%LOCALAPPDATA%\orca-agent-island\bin`，在 macOS 为 `~/Library/Application Support/orca-agent-island/bin`），从同一固定版本的官方 Release 重新下载，校验 SHA-256 后写回缓存并启动；清单缺失/占位时在任何删除或网络请求前拒绝；下载失败复用现有下载错误文案，而缓存删除/进程停止失败有各自的可读错误；旧文件已删除而下载失败时回到「未安装 Helper」状态并保留「下载并启用」入口。删除/写入前会确认当前版本文件夹是缓存根目录内的真实目录，并在删除每个版本文件夹前通过 realpath 按 Windows/macOS 大小写不敏感方式重新比对当前自定义/运行中 Helper 路径，无法确认无关时跳过该版本；旧进程未确认退出时中止且不删除、不启动。新增 **清理旧版本**（`island.helper.cleanup` → `HelperManager.cleanOldVersions()`）：列出 `bin` 缓存根目录中除 `HELPER_VERSION` 外的版本号非符号链接文件夹及递归普通文件大小（`state.helper.oldCacheVersions`），只删除这些文件夹（再次确认不含当前版本、不跟随符号链接、无法删除条目跳过并在结果中说明、不报错中断），返回已删除/跳过版本、跳过文件与释放字节数，保持运行中的 Helper 不受影响；使用自定义 `helperBinaryPath` 时仍可清理缓存旧版本但不触碰自定义文件。UI 增加进度/置灰状态与四语言文案（`en` / `zh-CN` / `ko` / `ja`），capabilities 保持 7 项不变。
- **复用 v0.2.4 Helper：** 插件版本标记为 `0.2.6`（`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json` 的 `version`、控制台顶栏四语言副标题与 `build.mjs` 的 `WORKER_BANNER`；`orca-plugin.json` 的 `cover.alt` 仅为沿用 v0.2.4 截图的说明，不作为 0.2.6 版本标记）；`HELPER_VERSION` 保持 `'0.2.4'`，`HELPER_SHA256` 保留已回填的 `0.2.4` 摘要与历史条目，`helper/` 与 `src/helper-manifest.ts` 零改动（不发布新 Helper）。
- 测试规模：24 个测试文件 / 919 个 Vitest 用例；Rust 单测 Windows 本地 176 个（`helper/` 零改动）。

### v0.2.5 发布说明

- **纯插件侧修复发布（Issue #51）：** `jumpRemoteBotChat` 保留原有的 best-effort 打开远程对话与存活窗口/主窗口工作区聚焦步骤，之后（`openBotWindow` 之前）在目标带远程 folder 工作区且宿主支持 `workspace.open` 时先聚焦主窗口并调用宿主 `workspace.open { workspaceId: target.workspaceId }`；成功记录 `workspace-open` 步骤且不新开窗口，失败或宿主不支持则回退现有新窗口逻辑。BotTracker 的远程 `bot_item` / `bot_chat` 行（最常见的远程任务行）会从匹配的 RemoteTracker Bot 首页行继承 folder `workspaceId`（先排除 `botId` 或 Bot 名冲突的候选，`botId` 相同即视为同一 Bot；双方都有 `environmentId` 时以其为准，缺少时比较环境名且区分大小写；再按 `chatId` → `botId` → Bot 名评分），面板状态与 `findAnyEntry` 同步补齐，因此面板跳转与 Helper `open_bot_chat` 也能在主窗口打开。本机 Bot 跳转行为不变。
- **已知局限：** `workspace.open` 只能把主窗口切到远程 Bot 首页，无法定位具体对话（逐对话远程聚焦接口尚不可用）；若该工作区被独立 Bot 窗口拥有，请求可能被路由到子窗口或失败后回退。
- **复用 v0.2.4 Helper：** 插件版本标记为 `0.2.5`（`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json` 的 `version`、控制台顶栏四语言副标题与 `build.mjs` 的 `WORKER_BANNER`；`orca-plugin.json` 的 `cover.alt` 仅为沿用 v0.2.4 截图的说明，不作为 0.2.5 版本标记）；`HELPER_VERSION` 保持 `'0.2.4'`，`HELPER_SHA256` 保留已回填的 `0.2.4` 摘要与历史条目，`helper/` 零改动（不发布新 Helper）。
- 测试规模：24 个测试文件 / 840 个 Vitest 用例；Rust 单测 Windows 本地 176 个（`helper/` 零改动）。

### v0.2.4 发布说明

- **Stage 1（已合并）：** PR #50 以 squash 方式合入 `main` 得到 **`M1_v024 = 1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83`**（合并于 2026-12-29T05:47:43Z；`Fixes #45, #46, #47, #48, #49`；Issue #45–#49 已自动关闭），`main` push CI run [`52459198699`](https://github.com/williamscohen/orca-agent-island/actions/runs/52459198699) 7/7 jobs 通过。v0.2.4 包含悬浮岛只显示 Bot 行（Issue #45）、远程 Bot 稳定的服务器色 + 首字母占位头像（Issue #46）、点击展开分组卡片（Issue #47）、等待中独立中性分组且不再计入待确认（Issue #48）、控制台 Helper 区块置顶并默认折叠且未安装时显示提醒标签（Issue #49）。capabilities 保持 7 项；`.github/workflows/` 零改动。
- **插件与 Helper 版本标记：** 插件标记为 `0.2.4`（`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json` 的 `version` 与 `cover.alt`、控制台顶栏四语言副标题、`build.mjs` 的 Worker banner）；Helper 标记为 `0.2.4`（`helper/Cargo.toml`、`helper/Cargo.lock` 的 `orca-agent-island-helper` 条目、`src/helper-manifest.ts` 的 `HELPER_VERSION = '0.2.4'`、`helper/README.md` crate 版本）。`docs/screenshots/` 在 Stage 1 已用虚构演示数据重绘。
- **Helper 构建与 Draft Release：** annotated tag `helper-v0.2.4`（tag 对象 `059d9157b88cafabf85d94afa27a1d2e041b064d`，message `Release Agent Island helper v0.2.4`，解引用 `M1_v024`，只推一次）触发 Release workflow run [`52459497647`](https://github.com/williamscohen/orca-agent-island/actions/runs/52459497647)（4/4 jobs 成功），创建 Draft Release `v0.2.4`（id `501934080`，name `Agent Island v0.2.4`，`tag_name: v0.2.4`、`draft: true`、`prerelease: false`、`target_commitish: main`、`published_at: null`，4 个已上传资产：三平台 Helper 与 311 字节 `SHA256SUMS.txt`）。四个资产均已下载到仓库外，并与本地 SHA-256 重算、`SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节核验一致。历史快照：该 draft 后续在 PR #53 合入后已 Publish 为正式 `v0.2.4`；`refs/tags/v0.2.4` 现已存在。
- **Stage 2（已通过 PR #53 合入 `main`，得 `M2_v024 = d731a7dcd3cff41c9d7a7796a83f082e364c251b`）：** 回填 `HELPER_SHA256['0.2.4']` 三项已核验摘要（`win32-x64` `76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43`，704,000 字节；`darwin-arm64` `d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4`，942,320 字节；`darwin-x64` `143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3`，978,704 字节；`SHA256SUMS.txt` 311 字节、SHA-256 `de0777a25fa57c38eee0e3015d9fc3f6f24ff56775e30de335851e78a0804cd0`）。`HELPER_VERSION` 仍为 `'0.2.4'`、版本号保持 `0.2.4`，历史 `0.1.0`、`0.1.1`、`0.2.0`、`0.2.1` 与 `0.2.3` 摘要保持不变且就绪。`test/helper-manifest.test.ts` 与 `test/helper-manager.test.ts` 现在断言默认清单带真实平台摘要且就绪（默认 `detect()` 报告 `manifestReady: true`，不发起网络请求或启动进程；默认下载指向 `v0.2.4` Release URL 并以 `checksum_mismatch` 拒绝不匹配字节），同时保留显式注入空/畸形清单的拒绝回归（`manifest_placeholder`、无 `fetch`、无 `spawn`）与 `readyManifest()` 下载/校验/缓存/启动链路。`helper/`、`package.json`、`package-lock.json`、`orca-plugin.json` 与 `.github/workflows/` 相对 `M1_v024` 零 diff。`dist/` 已重建并内嵌三项真实 `0.2.4` 摘要。
- **发布状态：** Release `Agent Island v0.2.4` 已发布，包含三平台已核验 Helper 资产与 `SHA256SUMS.txt`；`v0.2.4` tag 与历史 `v0.1.0`、`v0.1.1`、`v0.2.0`、`v0.2.1`、`v0.2.2`、`v0.2.3` 的 tag/Release 以及 `helper-v0.1.1`、`helper-v0.2.0`、`helper-v0.2.1`、`helper-v0.2.3` tag 保持不可变（`helper-v0.2.4` 同样不可变）。v0.2.5 复用已发布的 v0.2.4 Helper 资产，不发布新 Helper 二进制。
- 测试规模：24 个测试文件 / 821 个 Vitest 用例；Rust 单测 Windows 本地 176 个（Linux/macOS 由 CI 矩阵运行）。

### v0.2.3 发布说明

- **Stage 1（已合并）：** PR #43 以 squash 方式合入 `main` 得到 **`M1 = 311f3f7b6051079d15d448dbccd6d43bd2034309`**（合并于 2026-12-28T11:26:02Z），`main` push CI run [`52285132647`](https://github.com/williamscohen/orca-agent-island/actions/runs/52285132647) 7/7 jobs 通过。既有历史保持不动：PR #40 已合入得到 `e36b33153fa0ed8eb743f04f3d03855ac4ff936e`（Issue #38、#39 已关闭；社区 PR #36、#37 在保留原作者署名的前提下整合）；PR #41、#42 以 `merge -s ours` 对齐祖先关系（树内容零差异），使社区 PR #36、#37 在 GitHub 上显示为 MERGED；`7d0fd288…` 与 `e36b3315…` 的树内容逐字节一致，`main` push CI run [`52280551822`](https://github.com/williamscohen/orca-agent-island/actions/runs/52280551822) 7/7 jobs 通过。
- **来自 PR #40 的亮点：** 控制台「实时概览 / 悬浮岛控制 / 桌面悬浮岛 Helper」分区与「完工与失败」分组可折叠并显示实时本地化摘要；Helper 生命周期与正常重启状态不再被误报为降级/危险，仅真实故障自动展开 Helper 分区；macOS 固定画布合成层平滑过渡零闪屏、透明区域点击穿透、拖拽释放时边框 / CSS 槽位 / 原生命中区域在换朝向与换卡片侧时保持一致，问题气泡 3 行截断并保留完整文本提示。
- **插件与 Helper 版本标记：** 插件标记为 `0.2.3`（`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json` 的 `version` 与 `cover.alt`、控制台顶栏四语言副标题、`build.mjs` 的 Worker banner 仅 1 行）；Helper 标记为 `0.2.3`（`helper/Cargo.toml`、`helper/Cargo.lock` 的 `orca-agent-island-helper` 条目、`src/helper-manifest.ts` 的 `HELPER_VERSION = '0.2.3'`、`helper/README.md` 的 crate 版本）。无依赖增删或升级；`.github/workflows/`、`orca-plugin.json` 的 `capabilities`、`docs/screenshots/` 与 Helper 运行逻辑相对 `M1` 均未改动（Stage 1 仅适配 Rust `ready_message_shape_is_stable` 测试断言中的版本字面量）。
- **Helper 构建与 Draft Release：** annotated tag `helper-v0.2.3`（tag 对象 `88bc49b4bcbfe6d92bfc5fcbeb4dc105ff5382f8`，message `Build Agent Island Helper v0.2.3`，解引用 `M1`）触发 Release workflow run [`52285177376`](https://github.com/williamscohen/orca-agent-island/actions/runs/52285177376)（4/4 jobs 成功），创建 Draft Release `v0.2.3`（id `500786141`，name `Agent Island v0.2.3`，`tag_name: v0.2.3`、`draft: true`、`prerelease: false`、`target_commitish: main`，4 个已上传资产：三平台 Helper 与 311 字节 `SHA256SUMS.txt`）。历史快照：该 Release 后续在 PR #44 合并回填后已 Publish 为正式 `v0.2.3`，`refs/tags/v0.2.3` 现已存在。四个资产均已下载到仓库外，并与本地 SHA-256 重算、`SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节核验一致。
- **Stage 2（历史快照：当时准备于分支 `release/v0.2.3-stage2-checksums`，基于 `M1`；后续 PR #44 已合并并发布 Release `v0.2.3`）：** 回填 `HELPER_SHA256['0.2.3']` 三项真实摘要（`win32-x64` `01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907`，679,424 字节；`darwin-arm64` `1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f`，925,808 字节；`darwin-x64` `1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b`，953,936 字节；`SHA256SUMS.txt` 311 字节、SHA-256 `e0c61635f5f8c7570ad3fab85120b81e2f3a3b02253c6a3eba5fc8f3cacdfa7c`）。`HELPER_VERSION` 仍为 `'0.2.3'`、版本号保持 `0.2.3`，历史 `0.1.0`、`0.1.1`、`0.2.0` 与 `0.2.1` 摘要保持不变且就绪。`test/helper-manifest.test.ts` 与 `test/helper-manager.test.ts` 现在断言默认清单带真实平台摘要且就绪（默认 `detect()` 报告 `manifestReady: true`，不发起网络请求或启动进程；默认下载指向 `v0.2.3` Release URL 并以 `checksum_mismatch` 拒绝不匹配字节），同时保留显式注入空/畸形清单的拒绝回归（`manifest_placeholder`、无 `fetch`、无 `spawn`）与 `readyManifest()` 下载/校验/缓存/启动链路。`helper/`、`package.json`、`package-lock.json`、`orca-plugin.json` 与 `.github/workflows/` 相对 `M1` 零 diff。`dist/` 已重建并内嵌三项真实 `0.2.3` 摘要。
- **Stage 2 边界与后续步骤（历史快照，PR #44 合并前）：** Stage 2 PR 当时停在 OPEN 等待三方门禁；不合并自身、不启用 auto-merge，不创建或推送 `v0.2.3` 或其他任何 tag，不 Publish Draft Release `v0.2.3` 或触碰任何 Release 资产，也不评论或修改已有 PR/Issue。评审后：合并 Stage 2 到 `main` 得到 `M2` 并等待 `main` push CI 7/7，在 `M2` 上打 annotated tag `v0.2.3`（`release.yml` 仅由 `helper-v*` 触发，不会重建或覆盖已验证资产），随后手动 Publish Draft Release `v0.2.3`，并验证公开下载 URL 与干净缓存下的端到端下载/校验/启动。历史 `v0.1.0`、`v0.1.1`、`v0.2.0`、`v0.2.1` 与 `v0.2.2` 的 tag/Release 以及 `helper-v0.1.0`、`helper-v0.1.1`、`helper-v0.2.0`、`helper-v0.2.1`、`helper-v0.2.3` tag 保持不可变。
- **文档：** `README.md`、`README.zh-CN.md`、`docs/helper-release.md` 与 `docs/protocol.md` 已同步；`docs/protocol.md` 修正 WebView IPC 多余字段说明（已知消息的多余字段被忽略并继续解析已知字段；仅消息超过 8 KiB、非 JSON、非对象、未知 `type` 或已知字段类型不符才返回 `IpcCommand::Ignore`），同时 `protocolVersion` 仍为 `1`，`reduced_motion` / `frame_applied` 命令与 `window.__agentIsland.setPhase` / `setSlots` 桥接保持不变。`docs/screenshots/` 继续沿用 v0.1.1 商店截图（截图脚本仍固定读取 v0.1.1 摘要）。
- 测试规模：23 个测试文件 / 768 个 Vitest 用例；Rust 单测 Windows/Linux 179 个、macOS 182 个。

### v0.2.2 发布说明

- **纯插件侧轻量修复发布：** 基于 `M_PR34 = cc3947f0bdb83f2835f4108fe4b4c159ca99771f`（PR #34 以 squash 方式合入 `main`，`Fixes #33`；Issue #33 已关闭；`main` push CI run [`51981968345`](https://github.com/williamscohen/orca-agent-island/actions/runs/51981968345) 7/7 jobs 通过）。修复系统通知行为：`enableNotifications` 默认关闭且保留显式保存的值；从任务/会话/终端标题回填真实任务标题并保留可升级的工作区/Agent 回退标题；消除通知标题与正文重复以及短时突发重复告警；加固标题匹配（`isDirectoryLikeTitle`）、异步通知守卫、销毁/过期条目检查与去重边界。
- **复用已发布的 v0.2.1 Helper：** 插件版本标记为 `0.2.2`（`package.json`、`package-lock.json` 根条目、`orca-plugin.json` 的 `version` 与 `cover.alt`、控制台顶栏四语言副标题与构建 banner）；`HELPER_VERSION` 仍为 `'0.2.1'`，`helper/`、`src/helper-manifest.ts`、`.github/workflows/` 与 `docs/screenshots/` 相对 `M_PR34` 零 diff。老用户从 v0.2.1 升级无需重新下载已缓存的 Helper；新用户仍从已公开的 `v0.2.1` Release 下载已校验的 v0.2.1 Helper（`HELPER_SHA256['0.2.1']` 保留 run `51964063303` 回填的三项摘要）。不创建 `helper-v0.2.2` tag。
- **已发布：** PR #35（分支 `release/v0.2.2-bump`，基于 `M_PR34`）已以 squash 方式合入 `main` 得到 `4bf638105f13580f7155b586825ceb67f0ff885f`；annotated tag `v0.2.2`（tag 对象 `0ac94550794c178d6a684a365d6854215772d024`，解引用 `4bf63810…`）已打在发布提交上，Release `Agent Island v0.2.2`（id `498708779`，0 个上传资产）已于 2026-12-26T18:07:34Z 发布（`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.2`）；历史 `v0.1.0`、`v0.1.1`、`v0.2.0` 与 `v0.2.1` 的 tag 与 Release 保持不动。
- 测试规模：22 个测试文件 / 725 个 Vitest 用例；159 个 Rust 单测（`helper/` 零改动）。

### v0.2.1 发布说明

- **整合 PR #30（已合并）：** PR #30 以 squash 方式合入 `main` 得到 `c4de020e6a0d93fd4fc29859ecbdb12cdd5ab0e3`（`Fixes #29`、`Refs #24, #25`，并在提交 trailer 中保留对 @Pr1p 与 @YuLinXi 的署名）；PR #24 与 PR #25 已附上合并链接关闭。`main` push CI run [`51961174684`](https://github.com/williamscohen/orca-agent-island/actions/runs/51961174684) 7/7 jobs 全部通过。
- **Stage 1（已合并）：** PR #31 以 squash 方式合入 `main` 得到 `M1_v021 = c8f73ccb9b27ec452aadb9c76b48f8d281ee5ca0`（parent `c4de020e6a0d93fd4fc29859ecbdb12cdd5ab0e3`）；`main` push CI run [`51963794662`](https://github.com/williamscohen/orca-agent-island/actions/runs/51963794662) 7/7 jobs 通过。全部版本号统一为 `0.2.1`（`package.json`、`package-lock.json`、`orca-plugin.json`、`helper/Cargo.toml`、`helper/Cargo.lock`、`HELPER_VERSION`），包含 `HELPER_SHA256['0.2.1']` 空占位、测试与文档更新（Stage 1 时 22 个测试文件 / 695 个 Vitest 用例；159 个 Rust 单测），并同步 `helper/README.md` 的 crate 版本与 Windows 拖拽定时器文案（`8 ms`）。
- **Helper 构建与 Release：** annotated tag `helper-v0.2.1`（tag 对象 `1ed79d911b96da62ccd284364f4b88866d8bbc64`，解引用 `c8f73ccb…`）触发 Release workflow run [`51964063303`](https://github.com/williamscohen/orca-agent-island/actions/runs/51964063303)（4/4 jobs 成功），创建 Draft Release `v0.2.1`（id `RE_kwDOWfmf284dtv5P`，4 个资产）；其 311 字节 `SHA256SUMS.txt`（SHA-256 `5f9bdd205b7e1f7ba150af60129ec3e280fa2e8129bfbed2d7633761cf15d84c`）与全部资产已下载到仓库外，并与本地实算及 GitHub API `assets[].digest` 逐字节核验一致。
- **Stage 2（已合并）：** PR #32 以 squash 方式合入 `main` 得到 `M2_v021 = a97f6844ed7163b2c46ed9b9d7534826551959b5`，回填 `HELPER_SHA256['0.2.1']` 三项已核验摘要（见下表），更新清单/管理器测试并同步文档；`helper/` 相对 `M1_v021` 零 diff。
- **已发布：** annotated tag `v0.2.1`（tag 对象 `a969265e205528eaf492ffe4f5d3ab3e93ce4d3c`，解引用 `M2_v021`）已打在 `M2_v021` 上，Release `Agent Island v0.2.1` 已于 2026-12-26T15:49:17Z 正式发布（`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.1`），包含三平台 Helper 资产与 `SHA256SUMS.txt`；该 tag、Release 与资产保持不可变。
- 历史 `HELPER_SHA256['0.2.0']`、`HELPER_SHA256['0.1.1']` 与 `HELPER_SHA256['0.1.0']` 摘要保持不变且就绪。

### v0.2.0 发布说明

- **Stage 1（已合并）：** PR #27 以 squash 方式合入 `main` 得到 `M1_v020 = 1ebeae0df864622f1224e143b772a31f68b47c65`（parent `983239fa042aca57221d63d2e7e860ae7ed74988`；`M1_v020:helper` 树哈希 `677e26f68b2bbdacd632b1702f5c17bdbf2df8f5`）。全部版本号统一为 `0.2.0`（`package.json`、`package-lock.json`、`orca-plugin.json`、`helper/Cargo.toml`、`helper/Cargo.lock`、`HELPER_VERSION`），包含三项 Stage 1 评审尾项（Rust `parse_target` 控制字符拒绝、吉祥物目录初始化前的面板头像补拉、`adoptPanelState` 接线与不同 URI 头像测试）。
- **Helper 构建与 Draft Release：** annotated tag `helper-v0.2.0`（tag 对象 `27d4df11ed5858d7d297dd9d2d0e4871bdc1741d`，解引用 `1ebeae0d…`）触发 Release workflow run [`51885953197`](https://github.com/williamscohen/orca-agent-island/actions/runs/51885953197)（4/4 jobs 成功），创建 Draft Release `v0.2.0`（id `RE_kwDOWfmf284drn1Z`，4 个资产）；其 311 字节 `SHA256SUMS.txt`（SHA-256 `1c181a2732e655545ac46fb311770ae5c51c166137e19df1f9d2324224f43585`）与全部资产已下载到仓库外逐字节核验。
- **Stage 2（已合并）：** PR #28 回填 `HELPER_SHA256['0.2.0']` 三项已核验摘要，更新清单/管理器/运行时测试，收口评审 P2-1 / P3-1（Worker 侧 `terminal` / `workspace` 目标 ID 控制字符拒绝与 Worker/Rust 校验边界文档），并同步文档；`helper/` 相对 `M1_v020` 零 diff。
- **已正式发布：** annotated tag `v0.2.0`（tag 对象 `0447ed7e8132d866978b124ebee4a5307e25db5f`）位于 `200fbdff8dd00fc745f7bfaa54bb1c7d12f24450`，Release `Agent Island v0.2.0` 已发布于 `https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.0`；其 tag 与资产不可变。
- 历史 `HELPER_SHA256['0.1.0']` 与 `HELPER_SHA256['0.1.1']` 摘要保持不变且就绪。

### v0.1.0 发布说明

- Release workflow run [`51713068677`](https://github.com/williamscohen/orca-agent-island/actions/runs/51713068677) 在 M1（`b8eba5034106b1c5ba754564bbab649dc8b2f312`）上构建并验证了三平台 Helper 资产与 `SHA256SUMS.txt`；三个 SHA-256 已回填到 `src/helper-manifest.ts`（`HELPER_SHA256['0.1.0']`），四个 Release 资产已在本地按 `SHA256SUMS.txt` 下载验证。
- 正式 GitHub Release `Agent Island v0.1.0`（tag `v0.1.0`）发布三平台 Helper 资产与 `SHA256SUMS.txt`。发布 tag `v0.1.0` 打在包含回填摘要与商店资源的发布提交 `M2`（PR #2 合入 `main` 的提交）上。
- `.github/workflows/release.yml` 仅由 `helper-v*` tag 触发，因此在 `M2` 上放置 `v0.1.0` 不会重建或覆盖 run `51713068677` 已验证的资产。已公开/已发布的 tag 绝不再移动、删除或重推，否则重新构建时间戳会改变二进制哈希并破坏已回填摘要。

### v0.1.1 发布说明

- Release workflow run [`51750096278`](https://github.com/williamscohen/orca-agent-island/actions/runs/51750096278)（`helper-v0.1.1`）在 M1 `96cb511ca6b445483a547be44504df11af96b599` 上构建并验证了三平台 Helper 资产与 311 字节 `SHA256SUMS.txt`；三个 SHA-256 已回填到 `src/helper-manifest.ts`（`HELPER_SHA256['0.1.1']`），四个 Release 资产已在本地按 `SHA256SUMS.txt` 下载验证。
- PR #4 回填 `HELPER_SHA256['0.1.1']` 并包含 v0.1.1 的 4 项 P2 收口：BotTracker 无本地头像/emoji 的条目回退到 PNG 品牌标；品牌 token 解析在版本正则前增加长度与非数字结尾守卫；`inferAgentKind` 对常见词别名（`continue`、`factory`、`augment`、`aug`、`muse`、`pi`、`amp`、`kilo`、`goose`、`crush`、`ante`、`droid`）仅在整段标题精确匹配时推断；控制台截图/商店资产与文档同步为真实 v0.1.1 Helper 与 0.1.1 清单摘要。`HELPER_SHA256['0.1.0']` 保持已发布 v0.1.0 的三项摘要不变。
- 正式 GitHub Release `Agent Island v0.1.1`（tag `v0.1.1`）发布三平台 Helper 资产与 `SHA256SUMS.txt`。发布 tag `v0.1.1` 打在包含回填摘要与商店资源的发布提交 `M2`（PR #4 合入 `main` 的提交）上。
- `.github/workflows/release.yml` 仅由 `helper-v*` tag 触发，因此在 `M2` 上放置 `v0.1.1` 不会重建或覆盖 run `51750096278` 已验证的资产。已公开/已发布的 `v0.1.0` tag 与 Release 保持不动；已公开 tag 绝不再移动、删除或重推，否则重新构建时间戳会改变二进制哈希并破坏已回填摘要。

`.github/workflows/release.yml` 仅在推送 `helper-v*` tag 时触发（普通 PR/CI 与普通插件发布 tag 不会触发）：

权限采用最小化配置：顶层 `permissions: contents: read`，仅 `release` 任务单独提升为 `contents: write`，构建与上传 artifact 任务保持只读。

分阶段发版流程：

1. 推送 `helper-vX.Y.Z`：三平台矩阵构建 Helper 二进制，`release` 任务下载全部 artifact 并按固定顺序生成 `SHA256SUMS.txt`，随后创建 draft Release `vX.Y.Z`；
2. 开 PR 回填 SHA-256 摘要与商店资源，并合入 `main`（`M2`）；
3. 将 annotated tag `vX.Y.Z` 打在 `M2` 上（workflow 仅由 `helper-v*` 触发，因此不会触发重建或覆盖资产）并发布 Release `vX.Y.Z`；
4. 社区目录从 `M2` 收录插件；`releases.lock.json` 锁定包含真实摘要与商店图片的完整发布提交。

`release` 步骤包含 tag 安全防护：要求存在 `helper-` 前缀并剥离得到 `RELEASE_TAG`，严格按 SemVer 2.0.0 校验（`^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-((0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?([+]([0-9a-zA-Z-]+(\.[0-9a-zA-Z-]+)*))?$`），拒绝 `v1.2.3.4`、`v01.2.3`、`v1.2.3-`、`v1.2.3-.`、`v1.2.3+`、`v1.2.3-01` 等非法形式，接受 `v1.2.3-rc.1`、`v1.2.3+build.5` 等合法形式；使用 `gh release view "$RELEASE_TAG" --json isDraft -q .isDraft` 查询已有 Release 并捕获 stderr 与退出码：成功时仅当 `isDraft` 为 `true` 才执行 `gh release upload "$RELEASE_TAG" "${ASSETS[@]}" --clobber`，已公开 Release 拒绝覆盖并退出非零；失败时仅当 stderr 匹配 `release not found` 或 `HTTP 404` 才用 `gh release create "$RELEASE_TAG" ... --draft --target main --title "Agent Island ${RELEASE_TAG}" --generate-notes` 新建 draft Release，其它错误（鉴权、网络、API 报错、空错误）一律输出错误并 `exit 1`，不创建也不覆盖任何 Release。

生成的 `SHA256SUMS.txt` 按以下固定顺序包含：

   ```text
   orca-agent-island-helper-win32-x64.exe
   orca-agent-island-helper-darwin-arm64
   orca-agent-island-helper-darwin-x64
   ```

## 下载与 SHA-256 校验（v0.2.7 已回填摘要；保留 v0.2.4 / v0.2.3 / v0.2.1 / v0.2.0 / v0.1.1 / v0.1.0 历史）

支持平台：`win32-x64`、`darwin-arm64`、`darwin-x64`。当前插件与 Helper 版本均为 `0.2.7`：`HELPER_SHA256['0.2.7']` 保留 Release workflow run `52687160913` 在 `M1_v027` 上生成的三项已核验摘要，因此 `digestFor('0.2.7', platform)` / `isDigestReady('0.2.7', platform)` 已就绪，默认 `detect()` 报告 `manifestReady: true`。下载与启用按内嵌摘要校验；显式注入的空或畸形清单仍以 `manifest_placeholder` 拒绝。Draft Release `v0.2.7`（id `503474779`）包含 3 个平台资产与 `SHA256SUMS.txt`，目前尚未 Publish，`v0.2.7` tag 也不存在。四个资产已下载到仓库外，并与本地 SHA-256 重算、`SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节核验一致：

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.7/<asset>
```

| 平台 | Release 资产 | 字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 704,000 | `2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 942,384 | `e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 978,768 | `120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5` |

v0.2.7 的 `SHA256SUMS.txt`（311 字节，SHA-256 `c35fd83e8aca03f880afb929cf53ea7c84af5c15ec815202d9bb14616ff86ee7`，来自 Release workflow run `52687160913`）内容为：

```text
2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72  orca-agent-island-helper-win32-x64.exe
e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9  orca-agent-island-helper-darwin-arm64
120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5  orca-agent-island-helper-darwin-x64
```

**v0.2.4 历史 Helper（已发布且保持不变；v0.2.5 与 v0.2.6 复用该资产）：** `HELPER_SHA256['0.2.4']` 保留 Release `v0.2.4`（Release workflow run `52459497647`，`M1_v024`）的三项已核验摘要；历史 `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` / `0.2.3` 摘要逐字不变。v0.2.4 资产如下：

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/<asset>
```

| 平台 | Release 资产 | 字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 704,000 | `76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 942,320 | `d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 978,704 | `143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3` |

v0.2.4 的 `SHA256SUMS.txt`（311 字节，SHA-256 `de0777a25fa57c38eee0e3015d9fc3f6f24ff56775e30de335851e78a0804cd0`，来自 Release workflow run `52459497647`）内容为：

```text
76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43  orca-agent-island-helper-win32-x64.exe
d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4  orca-agent-island-helper-darwin-arm64
143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3  orca-agent-island-helper-darwin-x64
```

`HELPER_SHA256['0.2.4']` 已回填这三项摘要。以下 v0.2.3 段落作为**历史**保留：v0.2.3 Helper 由 Release workflow run `52285177376` 构建进 Draft Release `v0.2.3`（id `500786141`），三项真实摘要继续内嵌并保持就绪。历史 v0.2.3 资产如下：

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.3/<asset>
```

| 平台 | Release 资产 | 字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 679,424 | `01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 925,808 | `1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 953,936 | `1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b` |

v0.2.3 的 `SHA256SUMS.txt`（311 字节，SHA-256 `e0c61635f5f8c7570ad3fab85120b81e2f3a3b02253c6a3eba5fc8f3cacdfa7c`，来自 Release workflow run `52285177376`）内容为：

```text
01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907  orca-agent-island-helper-win32-x64.exe
1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f  orca-agent-island-helper-darwin-arm64
1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b  orca-agent-island-helper-darwin-x64
```

`HELPER_SHA256['0.2.3']` 已回填这三项历史摘要并保持不变；`HELPER_SHA256['0.2.4']` 已在 Stage 2 回填为上方列出的已核验 v0.2.4 摘要。

已发布的 v0.2.1 Release 资产（由历史 v0.2.2 纯插件侧发布原样复用）仍可从以下地址下载：

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.1/<asset>
```

| 平台 | Release 资产 | 字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 673,280 | `7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 908,960 | `025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 933,008 | `486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e` |

v0.2.1 的 `SHA256SUMS.txt`（311 字节，SHA-256 `5f9bdd205b7e1f7ba150af60129ec3e280fa2e8129bfbed2d7633761cf15d84c`，来自 Release workflow run `51964063303`）内容为：

```text
7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964  orca-agent-island-helper-win32-x64.exe
025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085  orca-agent-island-helper-darwin-arm64
486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e  orca-agent-island-helper-darwin-x64
```

`HELPER_SHA256['0.2.1']` 已回填这三项摘要，因此 `digestFor('0.2.1', platform)` 与 `isDigestReady('0.2.1', platform)` 报告就绪；正常下载会按内嵌摘要校验下载字节。历史 v0.2.2 纯插件侧发布保持 `HELPER_VERSION = '0.2.1'`，继续复用这些已发布资产与摘要；v0.2.3 将 `HELPER_VERSION` 升至 `'0.2.3'`，该条目已回填上文列出的 Release `v0.2.3` 真实摘要（Release `v0.2.3` 已发布）。

已发布的 v0.2.0 Release 资产（保留为历史）可从以下地址下载：

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.0/<asset>
```

| 平台 | Release 资产 | 字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 671,232 | `e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 908,688 | `cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 928,624 | `8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3` |

v0.2.0 的 `SHA256SUMS.txt`（311 字节，SHA-256 `1c181a2732e655545ac46fb311770ae5c51c166137e19df1f9d2324224f43585`，来自 Release workflow run `51885953197`）内容为：

```text
e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858  orca-agent-island-helper-win32-x64.exe
cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04  orca-agent-island-helper-darwin-arm64
8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3  orca-agent-island-helper-darwin-x64
```

`HELPER_SHA256['0.2.0']` 保留这三项历史摘要，因此 `digestFor('0.2.0', platform)` 与 `isDigestReady('0.2.0', platform)` 报告就绪；已发布的下载会按内嵌摘要校验下载字节。

已发布的 v0.1.1 Release 资产（保留为历史）可从以下地址下载：

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.1/<asset>
```

| 平台 | Release 资产 | 字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 637,440 | `a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 875,584 | `e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 895,552 | `54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be` |

`SHA256SUMS.txt`（311 字节，SHA-256 `0823074152f3d4e51af5336a83eb0f5fa6e24727530363e658a89ca8ca5ffe65`）内容为：

```text
a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0  orca-agent-island-helper-win32-x64.exe
e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a  orca-agent-island-helper-darwin-arm64
54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be  orca-agent-island-helper-darwin-x64
```

已发布的 v0.1.0 Release 仍可从 `https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.0/<asset>` 下载；其历史摘要保留在 `HELPER_SHA256['0.1.0']` 中，完整记录见 [`docs/helper-release.md`](docs/helper-release.md)。

下载后可在本地验证（三个文件放同一目录，或验证单平台）：

```bash
# Linux / WSL / Git Bash：按 SHA256SUMS.txt 校验全部已下载资产
sha256sum -c SHA256SUMS.txt

# 仅校验单个资产
grep orca-agent-island-helper-win32-x64.exe SHA256SUMS.txt | sha256sum -c -

# macOS
shasum -a 256 -c SHA256SUMS.txt

# Windows PowerShell
Get-FileHash .\orca-agent-island-helper-win32-x64.exe -Algorithm SHA256
```

插件通过 `digestFor('0.2.4', platform)` / `isDigestReady('0.2.4', platform)` 解析当前 `0.2.4` 条目，返回已回填的真实摘要（就绪）；任何空值或非法摘要（例如显式注入的清单）都会在任何网络请求或进程执行之前以 `manifest_placeholder` 拒绝。历史 `0.2.3`（已回填）、`0.2.1`（已回填）、`0.2.0`、`0.1.1` 与 `0.1.0` 摘要继续通过 `digestFor(...)` 保持可读且就绪；v0.2.2 复用了 v0.2.1 Helper。

校验通过后的缓存位置：

- Windows：`%LOCALAPPDATA%\orca-agent-island\bin\<version>\<asset>`
- macOS：`~/Library/Application Support/orca-agent-island/bin/<version>/<asset>`

发布流程细节、禁止操作规则与后续版本回填步骤见 [`docs/helper-release.md`](docs/helper-release.md)。

## 未签名二进制放行指引

v0.1.0、v0.1.1、v0.2.0、v0.2.1 与 v0.2.3 的 Helper 二进制**未做 Windows 代码签名**，也**未做 Apple 公证**（macOS CI 仅做 ad-hoc 签名）；v0.2.1 沿用同一未签名方案；历史 v0.2.2 纯插件侧发布复用该 v0.2.1 Helper 二进制（不构建新的二进制）；v0.2.3 Helper 已由 `helper-v0.2.3` 在 `M1` 上触发的 Release workflow run `52285177376` 从源码构建并放入 Draft Release `v0.2.3`，沿用同一未签名方案（历史快照：当时仍是 Draft；后续已 Publish 为正式 `v0.2.3`）。首次启动可能被 Gatekeeper 或 SmartScreen/Defender 拦截；控制台会识别这些失败并展示三步放行指引（摘要如下）：

**macOS Gatekeeper**（`macos_gatekeeper_killed`）：进程被 `SIGKILL`（stderr 常见 `zsh: killed ...` / `killed: 9`，或退出码 137 / signal 9）：

1. 打开「系统设置」→「隐私与安全性」，在「安全性」底部找到被阻止的 `orca-agent-island-helper`，点击「仍要打开」；
2. 若仍被拦截，打开「终端」执行 `xattr -dr com.apple.quarantine "<Helper 路径>"` 清除下载隔离标记；
3. 回到 Agent Island 控制台点击「重新检测 / 启动 Helper」。

**Windows SmartScreen / Defender / 拒绝访问**（`windows_smart_screen_blocked`、`windows_defender_blocked`、`windows_access_denied`）：stderr 出现对应文案，或 `EACCES`/`EPERM`，或进程以 `0xC000xxxx` 形式的 NTSTATUS 退出码结束：

1. 打开「Windows 安全中心」→「病毒和威胁防护」→「保护历史记录」，找到被拦截的 `orca-agent-island-helper`，选择「允许在设备上」；
2. 若出现「Windows 已保护你的电脑」（SmartScreen），点击「更多信息」→「仍要运行」（信任本插件时也可在管理员 PowerShell 执行 `Add-MpPreference -ExclusionPath "<Helper 所在目录>"`）；
3. 回到 Agent Island 控制台点击「重新检测 / 启动 Helper」。

其他失败分类（`lastError.code`）：`manifest_placeholder`、`unsupported_platform`、`cache_unavailable`、`download_failed`、`checksum_mismatch`、`cache_delete_failed`、`custom_path_missing`、`custom_path_not_executable`、`binary_missing`、`macos_not_executable`、`helper_exited`、`ready_timeout`、`spawn_failed` 等；无论哪种失败，Worker 都会进入降级模式（状态栏计数 + 控制台 + 系统通知继续可用）。详见 [`docs/helper-release.md`](docs/helper-release.md) 与 [`docs/protocol.md`](docs/protocol.md)。

## 手动验收清单

1. 在 Windows 本机 `cd helper && cargo build --release --locked`，确认生成 `helper/target/release/orca-agent-island-helper.exe`（不提交）。
2. `node scripts/helper-smoke.mjs` 通过且无残留 `orca-agent-island-helper.exe` 进程。
3. `AGENT_ISLAND_PREVIEW=1 helper/target/release/orca-agent-island-helper.exe`：确认悬浮岛以空闲胶囊出现在屏幕右缘、透明无边框、不抢焦点，可拖拽到任意位置（松手不回弹居中）、可拖拽换边（含 `bottom` 底部停靠）。
4. 在真实 Orca 中加载开发版插件，在设置 `helperBinaryPath` 指向本地 Helper；分别验证 `when-minimized`（最小化 Orca 出现、还原消失）、`when-unfocused`（切到其他应用出现、Orca 获得焦点消失）、`always`，以及自由拖拽到任意位置/边缘后重启仍记住、面板“重置居中”与更改停靠边缘清除自由位置。
5. 依次验证：点击运行中条目跳回对应终端/工作区；Bot `Needs you` 显示与点击打开 Bot 会话；Bot 真实头像（mascot/upload/emoji/Agent/Bot 品牌图标）与 Bot 名称显示；同一 Bot 会话不重复出现（Agent 与 Bot 条目合并、历史已读 done 折叠）；原版 Claude、Codex、DeepSeek、Antigravity、Hermes、Gemini、Cursor、OpenCode、Copilot、Kilo、Pi 等品牌图标显示在清爽中性圆底上、可辨识且无裁切；控制台“悬浮岛大小”滑块实时缩放并重置回 80%；完工条目出现“已完成”提示与未读红点；点击条目跳转后未读清除；**单击岛面展开分组卡片且胶囊不动**（Windows 仅鼠标：不抢焦点的窗口无法接收键盘激活；macOS 胶囊还支持 `Enter`/`Space` 展开、`Esc` 收起）；点击卡片外或切到其他应用会收起卡片；行上悬停仅展开行内二级信息；`visible` 总开关关闭后立即隐藏；Helper 卡片显示运行状态与清单摘要。
6. 检查系统通知仅在状态真正变化时出现（初始加载保持安静），悬浮岛内不显示任何真实数据到日志/仓库。
7. 只读检查 `orca plugin logs local.agent-island` 无错误后执行 `orca plugin dev unload .`，确认 Helper 进程随 Worker 退出。
8. 确认 `0.2.7` 清单状态（`HELPER_VERSION = '0.2.7'`）：`HELPER_SHA256['0.2.7']` 已回填 Release workflow run `52687160913` 的三项已核验摘要，因此默认 `detect()` 报告 `manifestReady: true` 并返回当前平台摘要，下载与启用按内嵌摘要校验（字节不匹配以 `checksum_mismatch` 拒绝且不启动进程；显式注入的空或畸形清单仍以 `manifest_placeholder` 拒绝）。确认历史 `0.2.4` / `0.2.3` / `0.2.1` / `0.2.0` / `0.1.1` / `0.1.0` 摘要保持可读、就绪且逐字不变。当前停止点 Release `v0.2.7` 仍为 Draft，且没有 `v0.2.7` tag；Stage 2 合并并由维护者 Publish 后，再核对三个公开下载 URL、`SHA256SUMS.txt` 哈希以及干净缓存下的下载/校验/缓存/启动端到端流程。
9. macOS 实机（Owner 有设备时）：下载 `darwin-arm64` / `darwin-x64` 资产，按 Gatekeeper 三步指引放行，验证悬浮岛显示/隐藏/点击跳转/拖拽与 Orca 窗口层级。
10. 验证 v0.2.0 行为：停靠/吸附的胶囊与工作区边缘齐平；卡片展开（v0.2.0–v0.2.3 为悬停、v0.2.4 起为点击）不移动胶囊且卡片列表在状态推送后保持滚动位置；macOS Helper 不在 Dock 显示图标；Remote Orca Server 工作区与远程 Bot 正常出现，远程 Bot 可从离线吉祥物手选头像并跳转到本地桌面窗口；统一排序（默认 `status-recent`）与 24h 胶囊历史窗口生效；切换 `en` / `zh-CN` / `ko` / `ja` 会同步更新控制台、状态栏、通知与 Helper；面板在 256 KiB 推送预算内仍能恢复吉祥物/头像。
11. 验证 v0.2.1 macOS 行为：从 Finder/Dock 启动的 Orca 能解析内置 `orca` CLI；三指拖移可平滑移动悬浮岛，直到指针松开或 30 s 安全超时；切换 Space 会立即重查 Orca 可见性，显示器/缩放变化会立即重排悬浮岛。（v0.2.1 的 60 ms 悬停展开 / 150 ms 自动收起行为已在 v0.2.4 移除，不再验收。）
12. 验证 v0.2.2 通知行为：`enableNotifications` 默认关闭且显式保存的值保持不变；开启通知后，Agent 失败/完工/待确认与 Bot 决策提醒在有真实任务标题时显示真实标题而非工作区/Agent 回退；通知标题与正文不重复同一段文本；同一 `(workspaceId, state, title)` 的跨窗格短时突发告警被抑制，同时合法再次完成仍会通知；`Fix CI/CD pipeline`、`Update src/main.ts` 等含斜杠的真实标题不会被当作目录回退。
13. 验证 v0.2.3 行为：控制台「实时概览 / 悬浮岛控制 / 桌面悬浮岛 Helper」分区与「完工与失败」分组可折叠/展开，偏好持久化且显示实时本地化摘要；仅真实 Helper 故障（`error` 阶段、不支持平台、致命 `lastError`）自动展开 Helper 分区，忙碌/停止/空闲/就绪阶段以及健康 → 停止 → 启动中 → 运行中的重启保持中性；macOS 上展开/收起使用固定画布合成层、无闪屏且不调用 `SetFrame`，遵循 `prefers-reduced-motion`，透明区域点击穿透，拖拽释放跨朝向/换卡片侧保持一致，长 Bot 提问截断为 3 行且完整文本可通过 tooltip 查看。
14. 验证 v0.2.4 行为（Windows 真机冒烟覆盖仅鼠标交互）：悬浮岛只显示 Bot 行（结构化 Agent 行与实时 Bot 会话合并后即使关闭 Bot 监控也保持可见）；单击岛面展开/收起分组卡片，点击卡片外或切换到其他应用会收起（Windows 通过全局光标/按键采样加窗口失焦）；无头像的远程 Bot 显示可区分的服务器色与首字母（同服务器稳定，`远程办公` 不与 `办公` 混同）；控制台 Helper 区块置顶且默认折叠，未安装时显示提醒色标签与同样禁用条件的「下载并启用」入口；等待中独立中性分组，不显示提醒徽标也不发送 Needs you 通知；macOS 上胶囊/切换按钮聚焦时 `Enter`/`Space`/`Esc` 可用，Windows 明确仅支持鼠标。
15. 验证 v0.2.5 行为：点击带任务项的远程 Bot 行（或 RemoteTracker Bot 首页行），现有主窗口切到该 Bot 首页且不新开窗口（聚焦主窗口 + 宿主 `workspace.open` 作用于该 Bot 的 folder 工作区）；远程机离线或 `workspace.open` 失败时回退到新开 Bot 窗口并给出可读错误；本机 Bot 跳转行为不变；`orca window focus main` 失败后仍继续尝试 `workspace.open`。
16. 验证 v0.2.6 行为（Windows 与 macOS，配合本机已有的旧版本缓存如 `0.1.0`、`0.2.1`、`0.2.3`、`0.2.4`）：点击「重新下载 Helper」后运行中的 Helper 先停止、只替换 `0.2.4` 缓存文件、SHA-256 校验通过并重新启动，面板显示的 Helper 版本仍为 `0.2.4` 且内置清单摘要不变；手动损坏缓存文件后点击「重新下载 Helper」可恢复；删除旧文件后下载失败时给出可读错误并显示「未安装 Helper」提醒与「下载并启用」入口；点击「清理旧版本」后列出旧版本文件夹与占用空间，删除后旧版本文件夹消失、`0.2.4` 保留、运行中的 Helper 不受影响，并显示删除的版本与释放空间；使用自定义 `helperBinaryPath` 时缓存旧版本仍可清理且自定义文件不受影响；无法删除的文件被跳过并在结果中说明，不中断清理。
17. 验证 v0.2.7 行为：macOS 上把自由悬浮岛拖到顶部时，透明固定画布跟随指针越过可见屏幕边界，落定后保持顶部吸附且胶囊齐平留在菜单栏下方；远程 Bot 首页即使因非活跃而隐藏，点击其任务行也通过 `workspace.open` 在当前主窗口打开，而不是新开窗口；默认 `detect()` 报告 Helper `0.2.7` 就绪，并从精确的 `v0.2.7` 资产 URL 下载且校验内嵌 SHA-256。

## 权限说明（capabilities）

清单只声明以下 7 项最小能力，均为对象形式：

| 能力 | 用途 |
| --- | --- |
| `agent:read` | 读取 Agent 状态与事件，用于状态机与提醒 |
| `workspace:read` | `workspace.list` 读取工作区名称/分支/状态 |
| `workspace:write` | 点击跳转时调用 `workspace.open` / `terminal.focus` |
| `history:read` | `agent.listSessions` 读取历史会话的 Token 数与消息数 |
| `notifications:show` | 发送完工 / 待确认 / `Needs you` 系统通知 |
| `settings:own` | 读写本插件自己的 10 项设置 |
| `storage:own` | 持久化悬浮岛开关、Helper 启用状态、最近主题、自由位置与远程 Bot 头像覆盖 |

**不申请** `terminal:send`（不向终端输入任何内容）与 `secrets:own`（不接触任何密钥）。CLI 只调用只读子命令与跳转/打开命令，从不发送消息、不修改 Bot 事项。

## 隐私与安全

- **零遥测**：不收集、不上报任何使用数据、崩溃数据、机器标识或统计信息；没有第三方 SDK。Helper 同样不发起任何网络请求。
- **零端口**：不监听任何 TCP/UDP 端口，不运行本地 HTTP 服务；Worker 与 Helper 仅通过子进程管道交换 NDJSON。Helper 的 WebView 通过 `wry` 的 `with_html` 直接加载内联 HTML 字符串，并使用自定义 IPC（`window.ipc.postMessage`），不加载任何远程 URL。
- **面板与 Helper UI 零外链**：`dist/panel.html` 与 `helper/src/ui/` 不包含任何外部资源引用、`fetch`/XHR/WebSocket 或跳转链接；品牌图标为内联 SVG 与构建期从本地 `assets/agent-icons/*.png` 离线嵌入的 base64 PNG data URI。Rust 单测与 `validate-plugin.mjs` 会扫描资源与 UI 脚本。
- **唯一网络访问**：仅当用户明确点击「下载并启用桌面悬浮岛」或「重新下载 Helper」时，从 `github.com/williamscohen/orca-agent-island` 的 Release 下载 Helper 资产；校验 SHA-256 通过后才执行。Helper 可执行文件本身只在构建/发布时从源码产出，运行时不联网。
- **CLI 安全**：`orca` CLI 调用使用参数数组、`shell: false`；Windows 的 `.cmd` 启动器经 `cmd.exe /d /s /c` 时会先按规则转义参数；每次调用有超时与输出上限。
- **最小权限**：不申请 `terminal:send`、`secrets:own`；不读写其它插件的数据或配置。
- **不可信输入**：Worker 与 Helper 双向校验协议字段（含拒绝跳转目标 ID 中的控制字符）、限制行长（256 KiB），丢弃非法消息而不崩溃；`orca.panels.post` 状态推送通过 Worker 200 KiB 预算稳定落在宿主 256 KiB 上限内，面板状态缓存可恢复被裁剪的吉祥物/头像；Helper 页面脚本完全通过 `textContent`/DOM API 渲染数据，状态通过转义后的内联脚本注入，头像 data URI 经严格 PNG/WebP base64 校验后通过 `setAvatar` 独立注入并在 `<img>` 加载失败时回退到 emoji / 静态内联品牌 SVG / 首字母；控制台面板所有拼入 `innerHTML` 的动态字段与 Bot 提示文本均经 `escapeHtml` 转义；面板增量更新按转义后的稳定签名逐分区比较，`slot-items` 使用 keyed DOM 协调与递增游标顺序协调，`data-elapsed-id`/`data-relative-ts` 属性与文本仅通过属性和 `textContent` 原位更新；品牌 SVG 图形为编译内联静态常量，PNG 品牌标在构建期由本地原始文件离线嵌入（无外部资源、无 `xmlns`），仅通过严格校验的 `brand:<key>` `setAvatar` / `state.avatars` data URI 下发；归属声明见 `assets/agent-icons/NOTICE.md`。
- **本地头像只读**：`src/bot-avatar.ts` 只读取本机 Bot 配置、上传 PNG 与 Orca 安装资源的吉祥物 WebP，不读取 SVG、不访问网络、不写入 Bot 文件，也不在日志中输出 Bot 名称、ID 或本机路径；`AgentEntry` 的完整工作区路径仅作进程内严格目录边界匹配，快照/视图/日志均不输出，`island.state.avatars` 仅包含当前条目引用的键。

## 已知限制与风险

- **Helper 缓存维护的边界情况（v0.2.6）**：以下情况中，路径替换竞态需要同一用户的其他进程并发修改缓存目录，其余三项是状态和等待策略上的限制：检查与删除之间的路径替换竞态（`lstat` 与 `unlink`/`rename` 之间）；运行中刷新不重新扫描旧版本列表；只读探针不重新计算校验值，面板显示「已校验」；插件停用时不等待进行中的下载或清理结束。
- **v0.1.0 / v0.1.1 / v0.2.0 / v0.2.1 / v0.2.3 / v0.2.4 / v0.2.7 Helper 二进制**：未做 Windows 代码签名，也未做 Apple 公证（macOS 仅 ad-hoc 签名），首次启动可能被 Gatekeeper / SmartScreen 拦截；控制台会显示三步放行指引，可执行文件本身需要用户自行信任。历史 v0.2.2 发布不附带新的 Helper 二进制，复用 v0.2.1 Helper；v0.2.3 的 Helper 已由 Release workflow run `52285177376` 在 `M1` 上打 `helper-v0.2.3` 后从源码构建并放入 Draft Release `v0.2.3`（历史快照：后续 PR #44 合并后已 Publish 为正式 `v0.2.3`）；v0.2.4 的 Helper 已由 Release workflow run `52459497647` 在 `M1_v024` 上打 `helper-v0.2.4` 后从源码构建并放入 Draft Release `v0.2.4`，后续 PR #53 合入 Stage 2 回填并已 Publish 为正式 `v0.2.4`；v0.2.7 Helper 已由 Release workflow run `52687160913` 构建进 Draft Release `v0.2.7`，在本次停止点仍为 Draft。
- **macOS 运行时验证**：本机为 Windows，本地运行检查仅覆盖 Windows 与跨目标 `DOCS_RS=1 cargo check --target aarch64-apple-darwin`。PR #30 整合的 macOS 修复包含贡献者在 macOS 26.3.1 arm64 实机上验证过的行为（原生悬停展开、三指拖移、Space/显示器通知与隐藏 Dock 图标），CI 也会编译测试 macOS 目标，但正式发布的 v0.2.1 二进制仍需要在真实 Mac 上实测。PR #40 的 macOS 固定画布合成、点击穿透与拖拽释放一致性修复已由 Rust 单测与 macOS CI 编译覆盖；已发布的 v0.2.4 Helper 仍建议在真实 Mac 上做运行时验收（含键盘 `Enter`/`Space`/`Esc` 与点击外侧收起）。
- **macOS 拖拽实现**：悬浮岛是自定义非激活 `NSPanel`，拖拽通过轮询 `NSEvent` 全局鼠标状态实现，而非 `performWindowDragWithEvent`；实机上极端多显示器切换场景可能有细微延迟。
- **Windows 悬浮岛点击激活**：已通过 `WS_EX_NOACTIVATE`、`WS_EX_TOOLWINDOW`、子类化拦截 `WM_MOUSEACTIVATE` 与 `ShowWindow(SW_SHOWNOACTIVATE)` 尽量防止抢焦点；WebView2 子窗口在部分系统上仍可能短暂获得焦点，若出现可在实机反馈。
- **Bot 监控依赖本机 `orca` CLI**：找不到 CLI、未登录或命令失败时，`botMonitor.lastError` 会展示原因，其余功能不受影响。
- **历史会话字段**：`agent.listSessions` 需要 host API 1.9；旧版 Orca 上 Token / 消息数显示为 `—`。
- **Bot 头像降级**：找不到 `~/.orca/bots`、安装资源目录或头像文件不合法/超大时，桌面悬浮岛与面板自动回退到 emoji、内置 Agent 品牌图标或首字母，不影响 Agent/Bot 条目展示；远程 Bot 优先使用手动设置的吉祥物覆盖，未设置时回退到稳定的「服务器色 + Bot 名首字母」占位。
- **远程监控依赖本机 `orca` CLI 与配对的 Remote Orca Server 连接**：`orca worktree ps --environment <selector>` 失败时本地 Agent/Bot 监控仍正常工作并静默降级；远程 Bot 本地桌面窗口通过 `orca window list` 匹配，匹配不到时会回退到打开新的本地 Bot 窗口。 v0.2.5（Issue #51）起，点击远程 Bot 会先尝试对宿主 `workspace.open` 传入该 Bot 的 folder 工作区以让现有主窗口切到 Bot 首页；该方式不能定位具体对话，且被独立窗口拥有的工作区仍可能优先或失败后回退新窗口。RemoteTracker 会从每次成功的 `worktree ps` 轮询中独立保留所有 Bot 首页的 folder ID，不因可见行过滤（例如首页不活跃、已完成且已读）而丢失；服务器轮询失败或从配对列表移除时丢弃该索引，并在下次成功后恢复。
- **原版品牌图标与商标**：10 个 SVG 图形与 35 个 PNG 文件均来自 MIT 许可的 `stablyai/orca` 图标集（见 [`assets/agent-icons/NOTICE.md`](assets/agent-icons/NOTICE.md)）；第三方名称、商标与图标归各原品牌所有，仅用于标识对应 Coding Agent。`openclaude` 按 Orca 行为归一化到 Claude SVG（其 PNG 素材仍随包保留）；OMP 使用纯品牌紫填充而非 gradient id，避免多实例 DOM 冲突；35 个 PNG 均在构建期离线嵌入（单个 ≤16 KiB，运行时不扫盘）。
- **固定 16px 阴影边距**：窗口透明边距固定为 16 逻辑像素且不随 UI 缩放缩小；布局与 CSS 单测已验证阴影传播范围在其内，真实桌面观感仍建议手动确认。
- **仅支持三个平台**：其他平台（Linux、Windows arm64 等）会报 `unsupported_platform`，但状态栏、控制台与通知仍可用；Linux 上 Rust crate 可编译为无窗口 stub 用于单测，不参与发布。
- **CI 覆盖边界**：CI 不含官方 Orca CLI，因此不做 `orca plugin validate` 与依赖 `.orca/types` 的 `tsc` 类型检查；这两项在本地验证，离线 schema/打包校验由 `scripts/validate-plugin.mjs` 承担。

## 许可

[MIT](LICENSE) © 2026 williamscohen。内置品牌图标归属声明见 [`assets/agent-icons/NOTICE.md`](assets/agent-icons/NOTICE.md)。
