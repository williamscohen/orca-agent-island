# Agent Island Worker ⇄ Helper 协议（v1）

本文档是 **TypeScript Worker**（`src/protocol.ts`）与 **原生 Helper**（Rust，`helper/src/protocol.rs`）之间 NDJSON 协议的字段级契约。Worker 侧实现与校验逻辑以 `src/protocol.ts` 为准，`test/protocol.test.ts` 覆盖了解码容错、编码与边界情况；Rust 侧逐字段镜像同一套校验，`helper/src/protocol.rs` 的 11 个单测与 `scripts/helper-smoke.mjs` 真实进程冒烟覆盖同等边界。

## 1. 传输方式

- Worker 以子进程方式启动 Helper：`stdio: ['pipe', 'pipe', 'pipe']`，`shell: false`，不经过任何 shell 解释器。
- **Worker → Helper**：写入 Helper 的 `stdin`。
- **Helper → Worker**：写入 Helper 的 `stdout`。
- Helper 的 `stderr` 只保留给自身诊断文本，**不解析为协议消息**；Worker 仅截取末尾若干字节用于启动失败分类（如 macOS Gatekeeper 的 `killed: 9`、Windows SmartScreen / Defender 文案）。
- **不监听、不连接任何 TCP/UDP 端口**，`protocolVersion = 1`。
- Helper 应在父进程退出、`stdin` 到达 EOF 时自行退出（Worker 若 2 秒内未看到退出会升级为 `SIGTERM`/`SIGKILL`）；Worker 主动停止时会先发送 `shutdown` 并关闭 `stdin`。
- Helper 的 **第一条 `stdout` 行必须是 `ready`**（即使 WebView 初始化失败，也会先发 `ready`，再发 `error`）；`stdout` 只输出单行紧凑 JSON，诊断日志只写 `stderr`（有界）。
- Helper 启动时窗口默认隐藏；在收到 `config { visible: true }` 且按 `visibility` 判定满足显示条件之前不会显示。

## 2. 行格式与解码规则

每条消息是**一行 UTF-8 JSON**，以一个 `\n`（LF）结束，不允许一行多条 JSON、不允许跨行美化输出。

解码器（`NdjsonDecoder`，见 `src/protocol.ts`）遵守以下规则，Helper 侧需镜像实现：

| 情况 | 行为 |
| --- | --- |
| 一条消息被拆成多个 chunk 到达 | 缓冲到 `\n` 后整体解析 |
| 一个 chunk 粘连多条消息（`{...}\n{...}\n`） | 按行切分，逐条解析 |
| 行尾为 `\r\n` | 解析前剥离末尾 `\r` |
| 空行 / 仅空白行 | 静默忽略 |
| 单行超过 `MAX_LINE_BYTES`（默认 256 KiB） | 丢弃该行，持续丢弃字节直到下一个 `\n`，随后恢复正常解析 |
| 非法 JSON、非对象、未知 `type`、字段校验失败 | 丢弃该条消息并回调 `onDrop({reason, detail})`，不影响后续行 |
| 已知消息携带未知多余字段 | 忽略多余字段（向前兼容） |

编码侧：

- `encodeWorkerMessage` / `encodeHelperMessage` 先按同一套 schema 校验，序列化为单行 JSON（无多余空白）并以单个 `\n` 结尾。
- 超出上限时抛 `ProtocolError`：
  - `line_too_long`：整行超过 `MAX_LINE_BYTES`；
  - 其他校验失败：`invalid_message`。
- 字符串字段有显式长度上限（见 `src/protocol.ts` 中各字段校验）；Worker 发送前还会用 `toSnapshotItem()` 对标题、问题、ID 等做截断。`snapshot.items` 最多 `MAX_SNAPSHOT_ITEMS = 200` 条。
- **快照字节预算**：`encodeWorkerMessage` 对整行（JSON + 末尾 `\n`）做 UTF-8 字节校验；为避免超长快照被整帧丢弃，`fitSnapshotMessage()` 在序列化前按实际 JSON 转义后的 UTF-8 字节数确定性裁剪：保留 `seq` 与必填字段，先按优先级顺序裁掉尾部低优先级条目，必要时依次精简可选字段 `question` → `subtitle` → `title`（不拆分代理对、保证 JSON 合法）；极端情况下必填字段本身超限时安全降级为空列表且不抛 `line_too_long`。`writeMessage()` 同样校验整行字节数，超限时记录日志并拒绝写入，绝不写出截断行。

## 3. 消息类型总览

### Worker → Helper（4 种）

| `type` | 作用 |
| --- | --- |
| `snapshot` | 完整状态快照（胶囊与悬停卡片的数据源） |
| `config` | 显示开关、可见时机、停靠边缘、区域设置 |
| `theme` | `light` / `dark` |
| `shutdown` | 请求 Helper 退出 |

### Helper → Worker（8 种）

| `type` | 作用 |
| --- | --- |
| `focus_terminal` | 点击了终端 Agent 条目 |
| `focus_workspace` | 点击了工作区条目 |
| `open_bot_chat` | 点击了 Bot 事项或 Bot 会话 |
| `dismiss_done` | 清除一条或全部“完工未读”标记 |
| `dock_moved` | 用户把悬浮岛拖到了另一条边缘 |
| `orca_visibility_changed` | Helper 的 OS 钩子观察到 Orca 最小化/恢复/焦点变化 |
| `ready` | Helper 启动完成；Worker 收到后才认为“运行中” |
| `error` | Helper 报告问题；`fatal: true` 表示即将退出 |

## 4. Worker → Helper 字段

### `snapshot`

```json
{
  "type": "snapshot",
  "seq": 12,
  "generatedAt": 1700000000000,
  "counts": {
    "working": 1, "blocked": 0, "waiting": 0, "done": 1, "failed": 0,
    "unreadDone": 1, "needsYou": 0, "total": 2
  },
  "items": [ /* IslandItemView[]，最多 200 条 */ ]
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `seq` | 整数 ≥ 1 | 每个 Worker 生命周期内单调递增；Helper 应忽略比已见 `seq` 更旧的快照 |
| `generatedAt` | epoch ms | 生成时间；Helper 用它推算运行中条目的已用时长 |
| `counts` | `IslandCounts` | 见下 |
| `items` | `IslandItemView[]` | 已按优先级排序（待确认 > 未读完工 > 未读失败 > 运行中 > 等待中 > 已读失败 > 已读完工） |

`IslandCounts`：

```ts
{
  working: number
  blocked: number
  waiting: number
  done: number
  failed: number
  unreadDone: number // done + failed 中 unread 的数量
  needsYou: number   // blocked + waiting
  total: number
}
```

`IslandItemView`（`src/types.ts` 定义，`toSnapshotItem` 截断后写入协议）：

```ts
{
  id: string                 // agent:<workspaceId>:<terminalId> | agent:pane:<paneKey> | bot:item:<bot>:<n> | bot:chat:<bot>:<chatId>
  kind: 'agent' | 'bot'
  source: 'terminal' | 'bot_item' | 'bot_chat'
  state: 'working' | 'blocked' | 'waiting' | 'done' | 'failed'
  unread: boolean            // 仅完工/失败条目可为 true
  title: string
  startedAt: number          // epoch ms
  updatedAt: number          // epoch ms
  elapsedMs: number
  subtitle?: string
  agent?: string
  workspaceId?: string
  workspaceName?: string
  terminalId?: string
  sessionId?: string
  tokens?: number
  messageCount?: number
  finishedAt?: number
  target?: JumpTarget        // { type:'terminal', terminalId, workspaceId? } | { type:'workspace', workspaceId } | { type:'bot_chat', bot, chatId }
  question?: string          // Bot Needs you 的提问/描述
  botName?: string
  itemNumber?: number
}
```

### `config`

```json
{
  "type": "config",
  "revision": 3,
  "visible": true,
  "visibility": "when-minimized",
  "dockEdge": "right",
  "monitorBot": true,
  "locale": "zh-CN"
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `revision` | 整数 ≥ 1 | Worker 侧单调递增；Helper 忽略旧 revision |
| `visible` | boolean | 悬浮岛总开关（面板/命令切换） |
| `visibility` | `'when-minimized' \| 'when-unfocused' \| 'always'` | 何时显示 |
| `dockEdge` | `'left' \| 'right' \| 'top'` | 停靠边缘 |
| `monitorBot` | boolean | 是否启用 Bot 监控（仅展示用提示） |
| `locale` | `'zh-CN'` | v0.1 固定中文 |

> 可见性判定：Worker 把 `visible`、`visibility` 与最新 `orca_visibility_changed` 结合后决定是否真正显示；Helper 也按收到的 `config` 与最近一次采集到的 Orca 窗口状态自行判定当前是否应显示（`when-minimized` 且 Orca 不可见；`when-unfocused` 且 Orca 失焦；`always` 始终显示；`visible: false` 一律隐藏）。在 Helper 尚未获得 Orca 状态前一律隐藏。找不到 Orca 窗口或进程时，Helper 上报 `orcaVisible: false`、`orcaFocused: false`。`config.revision` 与 `snapshot.seq` 分别单调：小于等于已见值的消息被忽略并丢弃，不触发 UI 更新。

### `theme`

```json
{ "type": "theme", "mode": "dark" }
```

`mode` 为 `'light'` 或 `'dark'`。面板的当前浅色/深色方案通过面板请求 `island.theme.sync` 报给 Worker；Worker 将最近主题持久化到 `storage:own`（键 `islandTheme`），在激活时恢复，并在变化或 Helper 启动时下发 `theme` 消息。

### `shutdown`

```json
{ "type": "shutdown", "reason": "deactivate" }
```

`reason` 可选，仅用于日志。Helper 收到后应在约 500 ms 内退出；Worker 随后关闭 `stdin` 并等待退出。

## 5. Helper → Worker 字段

### `focus_terminal`

```json
{ "type": "focus_terminal", "itemId": "agent:w1:t1", "workspaceId": "w1", "terminalId": "t1" }
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `terminalId` | 是 | 要聚焦的终端；为空字符串会被判为无效消息 |
| `workspaceId` | 否 | 终端所在工作区；缺失时 Worker 会尝试从 `itemId` 对应条目的跳转目标补齐 |
| `itemId` | 否 | 若提供，Worker 会先清除该条目的未读标记 |

Worker 动作：`orca window focus main --json` → host `terminal.focus`（失败或 `{focused:false}` 且存在工作区时回退 `workspace.open`）。

### `focus_workspace`

```json
{ "type": "focus_workspace", "itemId": "agent:w1:t1", "workspaceId": "w1" }
```

`workspaceId` 必填；`itemId` 可选（用于清未读）。Worker 动作：`orca window focus main --json` → host `workspace.open`。

### `open_bot_chat`

```json
{ "type": "open_bot_chat", "itemId": "bot:item:reviewer:7", "bot": "reviewer", "chatId": "chat-9" }
```

`bot`、`chatId` 必填；`itemId` 可选。Worker 动作：`orca window focus main --json` → `orca bot chats open <chat-id> --bot <name> --focus --json`。

### `dismiss_done`

```json
{ "type": "dismiss_done", "itemId": "agent:w1:t1" }
```

或：

```json
{ "type": "dismiss_done", "all": true }
```

`all === true` 清除全部完工/失败未读；否则按 `itemId` 清除单条；两者都缺失时为无害空操作。

### `dock_moved`

```json
{ "type": "dock_moved", "edge": "left", "x": 12, "y": 640 }
```

`edge` 必填（`left`/`right`/`top`）；`x`、`y` 可选，仅作日志/调试。Worker 会更新本地设置（与 `settings.set('dockEdge', edge)` 同步持久化），并推送新的 `config`。

### `orca_visibility_changed`

```json
{ "type": "orca_visibility_changed", "orcaVisible": false, "orcaFocused": false, "islandVisible": true, "reason": "minimize" }
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `orcaVisible` | 是 | 是否存在屏幕可见的 Orca 窗口：Windows 为任一匹配的无 owner 顶层窗口 `IsWindowVisible && !IsIconic`；macOS 为 CoreGraphics 屏幕窗口列表中匹配 PID 存在 `layer == 0` 的常规窗口（`Cmd+H` 与 `Cmd+M` 均为 `false`） |
| `orcaFocused` | 是 | 最前台/当前焦点应用是否为 Orca（Windows 按前台窗口、进程或其根祖先 PID 属于匹配窗口/进程；macOS 要求 `frontmostApplication` 是 Orca 且不是 Helper 自身） |
| `islandVisible` | 否 | Helper 当前是否实际显示（仅供日志/诊断） |
| `reason` | 否 | 触发原因：`minimize`、`restore`、`focus`、`blur` 或 `poll`（无法区分事件时的兜底轮询/首次采集） |

Worker 用它更新自适应轮询（悬浮岛隐藏且 Orca 在前台时降频）。Orca 回到前台不会清除任何未读标记；未读只在面板点击跳转、显式 dismiss（单条/全部）或 `workspace.changed` 离开目标工作区时清除。Helper 只在 `(orcaVisible, orcaFocused)` 相对上一次发生变化（或首次获得状态）时上报；隐藏/恢复导致悬浮岛收起时发送对应原因。

### `ready`

```json
{
  "type": "ready",
  "protocol": 1,
  "helperVersion": "0.1.0",
  "platform": "win32-x64",
  "capabilities": ["dock", "focus", "dismiss", "visibility", "webview"]
}
```

必须作为 Helper 启动后的第一条消息发送。`protocol` 必须等于 `1`；`platform` 必须是 `win32-x64` / `darwin-arm64` / `darwin-x64` 之一；`capabilities` 可选（字符串数组，忽略未知值）。Rust Helper v0.1 上报的 `capabilities` 为 `["dock", "focus", "dismiss", "visibility", "webview"]`。Worker 在 `ready` 到达或进程退出/超时之前不会认为 Helper 已运行；`ready` 后 Worker 会立即补发当前 `config`、`theme` 与最近一次 `snapshot`。

### `error`

```json
{ "type": "error", "code": "draw_failed", "message": "无法创建悬浮窗", "fatal": false, "itemId": "agent:w1:t1" }
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `code` | 是 | 稳定的短错误码（如 `draw_failed`、`hook_failed`），用于日志与分类 |
| `message` | 是 | 中文可读描述 |
| `fatal` | 否 | `true` 表示 Helper 即将退出；Worker 以 `helper_<code>` 记录 `lastError` 并进入降级模式。缺省/false 仅记录日志 |
| `itemId` | 否 | 相关条目（如有） |

## 6. 行为约定与边界

- **Worker 不信任 Helper 输入**：任何未知 `type`、缺失必填字段、类型不对、超长行都会被静默丢弃并记录 `onDrop`，不会让 Worker 崩溃或产生未处理拒绝。
- **Helper 不信任 Worker 输入**：同样应校验 `type` 与字段并忽略未知字段；遇到非法行不得退出。
- **单行上限**：两侧都应按 256 KiB 处理；Worker 发送端本身不会生成超限行（编码时若超限会抛 `ProtocolError`，由调用方降级）。
- **无端口**：协议仅存在于父子进程的管道上；Helper 不得自行打开监听端口，Worker 也不连接任何网络服务（唯一的网络访问是用户显式点击“下载并启用桌面悬浮岛”时从 GitHub Releases 下载 Helper）。
- **零遥测**：协议消息只包含本机 Agent/Bot 状态，不携带机器标识、账号、路径之外的身份信息，也不向任何远端发送。
- **Helper 输出字段**：`HelperMessage` 序列化为紧凑单行 JSON + `\n`；可选字段缺失时不输出（不输出 `null`）；Java/JSON 数值仅接受非负整数，`text` 等可选字符串若提供必须非空且满足长度上限（按 UTF-16 码元计数，与 JS `String.length` 一致）。`snapshot` 最多 200 条；`config.locale` v0.1 只接受 `zh-CN`；`config.dockEdge` 只接受 `left` / `right` / `top`。
- **WebView IPC（Helper 内部，不属于 Worker⇄Helper 协议）**：Helper 页面通过 `window.ipc.postMessage` 发送 JSON 命令 `ready / heartbeat / hover / drag_start / jump / dismiss / dismiss_all`；命令只影响本机窗口与 Helper→Worker 消息，不接受任意脚本或 URL。

## 7. 测试与参考实现

- Worker 侧：`src/protocol.ts`、`test/protocol.test.ts`（编码、解码、粘包/拆包、超长行、空行、CRLF、非法 JSON、未知类型、字段校验、200 条长快照字节预算裁剪与退化）。
- Helper 侧：`helper/src/protocol.rs`（同一套边界与字段校验，11 个单测）、`helper/src/state.rs`（revision/seq 单调、可见性状态机）、`helper/src/layout.rs`（布局与边缘吸附）、`helper/src/ui.rs`（内嵌资源零网络扫描与脚本转义）；端到端互通由 `scripts/helper-smoke.mjs` 启动真实 Helper 可执行文件验证。
