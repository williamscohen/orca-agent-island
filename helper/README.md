# orca-agent-island-helper

Agent Island 的原生桌面悬浮岛 Helper（Rust 2021，crate 版本 `0.2.4`，最低 Rust 1.92）。它由插件 Worker 以子进程方式启动，通过 `stdin/stdout` 的 NDJSON 协议（见 [`../docs/protocol.md`](../docs/protocol.md)）接收快照、配置与主题，用系统 WebView 渲染无边框、透明、始终置顶、不抢焦点的悬浮胶囊与点击展开的分组详情卡片（只显示 Orca Bot；悬停仅做纯 CSS 高亮）。

- **不打包 Chromium**：Windows 使用系统 WebView2，macOS 使用 WKWebView。
- **零网络**：不监听端口、不发起请求；UI 资源在编译期经 `include_str!` 内嵌，页面本身也无外链。
- **二进制不提交**：`target/` 已忽略；发布资产由 `.github/workflows/release.yml` 在 `helper-v*` tag 上构建。
- **不自动启动**：只有 Worker 收到用户操作后才会启动 Helper。

## 目录

```text
Cargo.toml / Cargo.lock
src/main.rs          入口：platform::run()
src/lib.rs           模块导出（便于集成测试与跨平台单测）
src/protocol.rs      Worker⇄Helper 协议：字段级校验、编解码、有界行读取
src/visibility.rs    纯函数：should_show / transition_reason
src/layout.rs        胶囊/卡片尺寸、边缘停靠与工作区钳制、自由拖拽落点智能定边（settle_free_drag）
src/state.rs         SessionState：config revision / snapshot seq 单调、主题、展开态、Orca 可见性
src/engine.rs        平台无关引擎：UI payload、IPC 命令、WebView 心跳/重建看门狗
src/ipc.rs           WebView → Rust 页内 IPC 命令解析
src/ui.rs            build_page_html / 状态脚本转义与打包
src/orca.rs          平台无关的 Orca 进程/窗口严格分类与多窗口聚合
src/drag.rs          平台无关拖拽阈值、光标位移与吸附几何
src/native_hover.rs  平台无关指针状态机（不再悬停展开；仅检测点击卡片外收起）
src/ui/              index.html、styles.css、app.js
src/platform/mod.rs  UserEvent 定义、平台名与分发
src/platform/win.rs  Windows：tao 窗口 + wry(WebView2) + SetWinEventHook + Orca 检测
src/platform/mac.rs  macOS：自定义非激活 NSPanel + wry(WKWebView) + NSWorkspace 监听
src/platform/stub.rs 其他平台（Linux 等）无窗口 stub，仅用于单测/协议冒烟
```

## 构建与测试

```bash
cd helper

cargo test --locked                # 176 个 Rust 单测（当前 Windows 本地，含 win.rs 平台测试；macOS/Linux 由 CI 矩阵验证）
cargo fmt --all -- --check
cargo build --release --locked     # 当前平台 Release 构建
```

Release profile：`opt-level = "z"`、`lto = true`、`codegen-units = 1`、`panic = "abort"`、`strip = true`。Windows x64 本地 v0.1.1 构建产物 `target/release/orca-agent-island-helper.exe` 实测 640,000 字节（0.610 MiB）；v0.2.0 本地构建产物实测 **674,304 字节（0.643 MiB）**（较 v0.1.1 +34,304 字节，来自四种离线界面语言（`en` / `zh-CN` / `ko` / `ja`）文案、贴边吸附与零位移展开布局、悬停列表滚动保持、统一排序与 24h 胶囊历史窗口、品牌图标补全及远程 Bot 回退图形等；35 个 PNG 品牌标仍由 Worker 通过既有 `avatar` 消息下发，不打包进 Helper 二进制）。

跨目标类型检查（本地无 Apple 工具链时）：

```bash
DOCS_RS=1 cargo check --target aarch64-apple-darwin   # 跳过 objc2-exception-helper 的 C 构建脚本
cargo check --target x86_64-unknown-linux-gnu         # Linux 仅编译 stub 路径
```

macOS 目标依赖 `objc2` / `objc2-app-kit` / `objc2-foundation` / `block2` / `core-graphics` / `core-foundation`；CI 的 `ci.yml` 与 `release.yml` 会在真实 macOS runner 上编译链接，并对产物执行 ad-hoc `codesign`。

## 运行与预览

普通启动（由 Worker 管理）：

```text
stdin : 单行 JSON（snapshot / config / theme / shutdown），256 KiB 行上限
stdout: 首行 ready，其后 ready/error/orca_visibility_changed/dock_moved/focus_*/open_bot_chat/dismiss_done
stderr: 有界诊断文本（最多保留尾部若干字节，不参与协议）
```

环境变量 `AGENT_ISLAND_PREVIEW=1` 时，启动后以空闲态显示悬浮岛（不依赖 Orca 窗口），便于查看外观；未设置时默认隐藏。

协议冒烟（仓库根目录）：

```bash
node scripts/helper-smoke.mjs                                   # 默认 target/release 二进制
node scripts/helper-smoke.mjs path/to/orca-agent-island-helper  # 指定二进制
```

脚本会断言首行 `ready`（protocol=1、平台名、capabilities）、`config/theme/snapshot` 与畸形行的容错、退出码 0（`shutdown` 与 stdin EOF 两种路径）以及无残留 `orca-agent-island-helper` 进程。

## 平台行为摘要

- **Windows**（`win.rs`）：`tao` 无边框/透明/始终置顶/跳过任务栏窗口，扩展样式 `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST`，子类化窗口过程拦截 `WM_MOUSEACTIVATE` 返回 `MA_NOACTIVATE`；以 `ShowWindow(SW_SHOWNOACTIVATE)` + `SetWindowPos(... SWP_NOACTIVATE | SWP_SHOWWINDOW)` 显示，`SW_HIDE` 隐藏；布局变化时以物理像素显式调用 `webview.set_bounds`。通过 `SetWinEventHook`（前台/最小化/移动尺寸结束）加 700 ms 兜底轮询检测 Orca：仅匹配 `Orca.exe`（开发版 `electron.exe` 仅严格标题 `Orca` / `— Orca` / `- Orca` / `Orca DEV...`），排除 Helper 自身 PID 与工具窗口，聚合全部无 owner 顶层窗口；`orcaVisible = 任一匹配窗口可见且未最小化`，`orcaFocused = 前台窗口属于任一匹配窗口/进程或其根祖先 PID`（`orca.rs` 纯函数）。位置按 `MonitorFromWindow` + `GetMonitorInfoW.rcWork` + `GetDpiForWindow` 计算。拖拽为非阻塞光标跟踪（8 ms 定时器、`GetCursorPos` + `GetAsyncKeyState(VK_LBUTTON)`、30 秒超时、`SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE`），拖拽期间跳过 `sync_window` 防回弹，松手后调用 `settle_free_drag` 智能定边、更新引擎停靠边缘与自由位置并上报 `dock_moved { edge, x, y }`。另有全局光标/按键采样线程（`HoverPoll`，窗口显示时 20 ms、隐藏时退避 250 ms，与 macOS 按可见性门控一致）接入与 macOS 相同的 `NativeHoverTracker`：卡片展开后新一次主键按下落在窗口外即收起；页面 `window blur` 在未拖拽时也会发送 `hover:false` 作为兜底。**Windows 仅支持鼠标交互**：由于 `WS_EX_NOACTIVATE` + `WM_MOUSEACTIVATE → MA_NOACTIVATE` 永不激活窗口，WebView 无法稳定获得键盘焦点，因此不提供 `Enter`/`Space`/`Esc` 键盘展开/收起路径（`tabindex` 与键盘处理仅在 macOS 与合成 DOM 测试中可用）。WebView2 `ProcessFailed` 事件接入看门狗。
- **macOS**（`mac.rs`）：不创建 tao 窗口，使用自定义 `NSPanel`（`Borderless | NonactivatingPanel`，`setFloatingPanel`、`setBecomesKeyOnlyIfNeeded`、`setHidesOnDeactivate(false)`、`setReleasedWhenClosed(false)`、透明背景、无阴影、`NSFloatingWindowLevel`、`CanJoinAllSpaces | FullScreenAuxiliary | Stationary | IgnoresCycle`），应用策略 `ActivationPolicy::Accessory` 并调用 `set_dock_visibility(false)`，且在 tao delegate 运行后重新断言 `Accessory`，因此 Dock 中不会出现通用 `exec` 图标；拖拽轮询与定时器保持协作，不再饿死定时器。`wry::WebViewBuilder::build_as_child` 挂在内容 `NSView` 上。显示 `orderFrontRegardless`，隐藏 `orderOut`。Orca 检测通过 `NSWorkspace.runningApplications` / `frontmostApplication` 与 CoreGraphics `CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements)`：严格匹配 bundle id `com.stablyai.orca` / `.dev` / `.local` 或精确本地化名称 `Orca` / `Orca DEV...`，排除 Helper 自身 PID 与 `orca-agent-island-helper` 身份；`orcaVisible` 要求匹配 PID 存在屏幕可见的 `layer == 0` 常规窗口（同时覆盖 `Cmd+H` 与 `Cmd+M`），`orcaFocused` 要求最前台应用为 Orca 且非 Helper（`orca.rs` 纯函数）。监听 `NSWorkspace` 激活/隐藏与 `NSWorkspaceActiveSpaceDidChangeNotification` 通知（Space 切换立即重查 Orca 可见性），并通过 `NSNotificationCenter` 监听 `NSApplicationDidChangeScreenParametersNotification`（清空缓存 rect 并按新屏幕参数重排）。v0.2.4（Issue #47）移除了悬停展开：`NativeHoverTracker` 只跟踪全局主键按下状态，展开卡片后新一次点击落在卡片/胶囊命中区域之外时收起，不再因光标进入而自动展开。**与 Windows 的真实差异**：macOS 额外支持键盘可聚焦路径（胶囊 `tabindex=0` + 独立 `#island-toggle` 切换按钮持有 `aria-expanded`/`aria-controls`，`Enter`/`Space` 展开、`Esc` 收起）、固定画布合成层阶段与 `prefers-reduced-motion` 归零过渡；Windows 仅鼠标点击展开/收起，卡片外点击由全局采样收起，窗口失焦由页面 `blur` 发送 `hover:false` 收起，无键盘激活路径。两侧共同的鼠标行为：点击岛面切换展开/收起，拖拽越过 4px 阈值后的首个 click 被抑制（抑制窗口按松手/原生落定刷新 600 ms，`pointercancel`/`blur`/无拖拽清理立即清除），点击卡片外收起。拖拽通过轮询 `NSEvent` 全局鼠标按键与位置实现，使用物理按键 latch 兼容三指拖移（无物理按键位时依赖 WebView `drag_end` IPC 或 30 s 安全超时结束；物理左键仍按下时忽略误发的 `drag_end`），松手后调用 `settle_free_drag` 智能定边、更新引擎停靠边缘与自由位置并上报 `dock_moved { edge, x, y }`。屏幕工作区取 `NSScreen.visibleFrame` 并转换坐标。
- **其他平台**（`stub.rs`）：无窗口，仅做 stdin/stdout 协议循环与立即退出，使 Linux CI 能运行 `cargo test`。

## 布局常量（`layout.rs`）

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `CAPSULE_THICKNESS_AT_DEFAULT` | 48 | 0.8 默认比例下胶囊厚度（逻辑单位） |
| `SLOT_AT_DEFAULT` / `IDLE_SLOT_AT_DEFAULT` | 36 / 30 | 单个条目槽位 / 空闲态槽位 |
| `CAPSULE_PAD_AT_DEFAULT` | 8 | 胶囊两端内边距 |
| `CARD_MIN_WIDTH` / `CARD_MAX_WIDTH` | 360 / 400 | 分组卡片宽度范围（随 `islandScale` 在 362–398 间单调取值） |
| `CARD_HEIGHT_AT_DEFAULT` | 482 | 分组卡片高度；平台布局再按工作区高度 60% 钳制，超出由 `.card-list` 滚动 |
| `CARD_GAP` | 6 | 卡片与胶囊间距 |
| `EDGE_MARGIN_AT_SCALE_ONE` | 10 | 距工作区边缘的边距（按缩放计算） |
| `SHADOW_PAD` | 16 | 窗口四周固定留给阴影/抗锯齿的透明边距（逻辑像素，不随 UI 缩放缩小；CSS 阴影 offset+blur 严格小于该值） |

窗口逻辑尺寸在胶囊/卡片外统一加上固定 16 逻辑像素阴影边距，CSS 阴影传播范围小于该边距，溢出按钮盒与槽位尺寸一致，避免卡片阴影和控件被裁切。v0.2.0 起停靠（以及磁性吸附）的边缘会把该侧阴影边距收拢为贴边内边距，使已停靠/吸附的胶囊与工作区边缘齐平，而展开卡片时保持胶囊屏幕坐标不变（零位移）；卡片列表在状态推送期间保留 `.card-list` 节点与滚动偏移，不会回到顶部；未变化的状态推送在重绘前去重。停靠左/右时胶囊垂直居中贴边，顶部/底部停靠时水平居中贴顶/贴底（`bottom` 为默认居底，卡片向上展开）；自由拖拽松手由 `settle_free_drag` 智能定边：落点距顶/底 ≤ 96 px（乘 DPI 缩放）且比左右更近时切为水平 `top`/`bottom`，否则保持垂直 `left`/`right`（按屏幕左右半区）；换向时保留落点水平/垂直中心（贴边时保留侧边位置、切到底部时对齐原底边），绝不回弹居中；窗口大于工作区时钳制到工作区起点；多显示器混合 DPI 通过平台传入的缩放因子换算。

## 安全边界

- 协议输入全部按不可信数据校验：未知字段忽略，非法 JSON / 未知 `type` / 字段不合法 / 超长行丢弃且不退出；不执行任何外部命令或网络请求。
- 页面只处理已经过 `escape_script_json` 转义的状态 JSON；DOM 渲染使用 `textContent`（品牌 SVG 常量除外，为静态编译内容），不拼接 HTML；状态脚本与资源均内嵌，无 `http(s)`、`fetch`、XHR、WebSocket 或 `xmlns`/外链（`ui.rs` 单测会扫描）；10 个原版 SVG 品牌图形是 `app.js` 内的静态常量（与 `src/agent-brand-data.json` 路径/颜色一致，清爽中性圆底 + `currentColor`/原版品牌色），其余 35 个原版 PNG 品牌标由 Worker 以 `brand:<key>` 键通过既有 `avatar` 消息下发，WebView 仅接受严格校验的 PNG/WebP data URI 并按 68% `object-fit: contain` 渲染；Bot 真实头像仍保持满铺 `object-fit: cover`。
- WebView IPC 命令白名单：`ready / heartbeat / hover / pointer_press / drag_start / drag_end / jump / dismiss / dismiss_all`（另含 v0.2.3 起的 `reduced_motion` / `frame_applied`）；`hover` 由点击/键盘/溢出/点击卡片外触发并带 `manual:true`（不再有悬停展开），仅拖拽越过阈值和窗口 `blur` 发送不带 `manual` 的 `{ hovered: false }`，`pointer_press` 的 `pressed` 必须为布尔值否则忽略；`jump` 与 `dismiss` 的 `itemId` 长度上限 512，Engine 只对当前快照中合法条目生成跳转/清除消息；拖拽真正启动后状态清理会补发 `drag_end`。悬浮岛只显示语义 Bot 行（Worker 侧已按 `target.type === 'bot_chat'` + `botName` 等语义判定过滤并统一规范为 `kind: 'bot'`，UI 再按 `kind === 'bot'` 防御性过滤），按状态分组为「待你确认 → 等待中（中性色）→ 进行中 → 已完成/失败（默认折叠）」，行内二级信息在行下方展开。
- `stdin` 读到 EOF 立即退出并清理全局钩子；`shutdown` 消息使进程正常退出；WebView 心跳 2 s，8 s 无心跳或 10 s 页面未就绪触发重建（300 ms → 1000 ms 退避，最多连续 4 次后上报 `error { fatal: true }` 并退出）。

## 已知限制

- macOS 运行时尚未在本机（Windows）实测；已通过 macOS 目标类型检查与 CI 编译，需在 macOS 实机验证 NSPanel 层级、拖拽轮询、NSWorkspace 通知与 CoreGraphics 屏幕窗口检测。
- Windows WebView2 子窗口在部分系统上仍可能短暂获得焦点（已通过父窗口样式与 `WM_MOUSEACTIVATE` 拦截尽量规避）。
- 暂无 Windows arm64 / Linux 发布二进制；Linux 仅 stub 单测。
