# Agent Island Worker ⇄ Helper 协议（v1）

本文档是 **TypeScript Worker**（`src/protocol.ts`）与 **原生 Helper**（Rust，`helper/src/protocol.rs`）之间 NDJSON 协议的字段级契约。Worker 侧实现与校验逻辑以 `src/protocol.ts` 为准，`test/protocol.test.ts` 覆盖了解码容错、编码与边界情况；Rust 侧逐字段镜像同一套校验，`helper/src/protocol.rs` 协议单测与 `scripts/helper-smoke.mjs` 真实进程冒烟覆盖同等边界。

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

### Worker → Helper（5 种）

| `type` | 作用 |
| --- | --- |
| `snapshot` | 完整状态快照（胶囊与点击展开卡片的数据源） |
| `config` | 显示开关、可见时机、停靠边缘、自由位置、缩放比例、区域设置 |
| `avatar` | 按 `avatarKey` 下发经过校验的 PNG/WebP 头像 data URI |
| `theme` | `light` / `dark` |
| `shutdown` | 请求 Helper 退出 |

### Helper → Worker（8 种）

| `type` | 作用 |
| --- | --- |
| `focus_terminal` | 点击了终端 Agent 条目 |
| `focus_workspace` | 点击了工作区条目 |
| `open_bot_chat` | 点击了 Bot 事项或 Bot 会话 |
| `dismiss_done` | 清除一条或全部“完工未读”标记 |
| `dock_moved` | 用户拖拽结束：上报停靠边缘与（可选）自由位置坐标 |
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
| `items` | `IslandItemView[]` | 已按 `sortMode` 优先级排序（默认 `status-recent`：待确认/blocked > 等待中/waiting > 运行中 > 未读完工/失败 > 已读历史，同层按最近活跃倒序）；v0.2.4（Issue #45）起 Worker 只向 Helper 下发语义 Bot 行（`kind:'bot'`，以及 `target.type==='bot_chat'` 且带 `botName` 的合并结构化会话行，统一经 `toSnapshotItem` 规范为 `kind:'bot'`），终端 Agent 行仅保留在控制台面板 |

`IslandCounts`：

```ts
{
  working: number
  blocked: number
  waiting: number
  done: number
  failed: number
  unreadDone: number // done + failed 中 unread 的数量
  needsYou: number   // 仅 blocked（真正等待 Owner 确认）；waiting 单独计数（Issue #48）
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
  target?: JumpTarget        // { type:'terminal', terminalId, workspaceId?, environment? } | { type:'workspace', workspaceId, environment? } | { type:'bot_chat', bot, chatId?, environment?, botId?, environmentId?, workspaceId? }
  question?: string          // Bot Needs you 的提问/描述
  botName?: string
  itemNumber?: number
  avatarKey?: string          // 1..128 字符，^[A-Za-z0-9:._-]+$；仅作本地头像映射键，不含 URL
  avatarBg?: string           // 严格 #rrggbb；不合法时忽略
  avatarEmoji?: string        // 最多 16 个 UTF-16 码元，不含控制字符
  hostLabel?: string          // 远程服务器显示名；Helper 用它生成稳定的「服务器色 + Bot 首字母」占位头像（Issue #46）
}
```

`JumpTarget` 校验规则（Worker 与 Helper 边界）：`terminal` 的 `terminalId` 必填、`workspaceId` 可选，`workspace` 的 `workspaceId` 必填，均须为非空安全文本（1..512 字符、无控制字符）；`bot_chat` 的 `bot` 必填；本地目标（无 `environment`）必须带非空安全 `chatId`，远程目标（`environment` 为合法选择器）可省略 `chatId` 以表示打开/聚焦该远程 Bot 的本地桌面窗口；`botId`、`environmentId`、`workspaceId` 可选，均须为非空安全文本（1..256/512 字符、无控制字符），`chatId` 还不能以 `-` 开头。**Worker 侧**（`src/protocol.ts` 的 `isJumpTarget` / `sanitizeSnapshotTarget`、`src/main.ts` 的 `sanitizeJumpTarget`、`src/jump.ts` 的 `isJumpTarget`）使用 `CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/`：拒绝 C0 控制字符、DEL（U+007F）、C1 控制字符（U+0080–U+009F）以及行/段分隔符 `U+2028` / `U+2029`；`sanitizeSnapshotTarget` / `sanitizeJumpTarget` 对可选字段逐项丢弃（例如带控制字符的 `workspaceId` 仅移除该字段，仍保留有效的 `terminalId`），必填字段无效时整个目标丢弃。**Rust Helper 侧**（`helper/src/protocol.rs` 的 `parse_target`）逐字段校验 `terminal` 的 `terminalId` / 可选 `workspaceId`、`workspace` 的 `workspaceId`，以及 `bot_chat` 的 `bot` / 可选 `environment` / 可选 `chatId`（`bot` 非空、`environment`/`chatId` 非空且不能以 `-` 开头）；Rust 的 `bot_chat` 解析**只读取这三个字段**，不读取也不校验 TS 侧用于跳转决策的 `botId`、`environmentId`、`workspaceId`（未知字段按向前兼容忽略）；其中通过校验的 `environment` 会保留在 `JumpTarget::BotChat` 并随快照序列化进 WebView 状态脚本（`target.environment`），供悬浮岛占位头像与面板使用同一服务器键。Rust 的控制字符判断为 `char::is_control`（Unicode 类别 `Cc`：`U+0000`–`U+001F` 与 `U+007F`–`U+009F`，如 `\u0000`、换行、DEL、C1 控制字符），不把 `U+2028` / `U+2029`（类别 `Zl` / `Zp`）视为控制字符；因此 Worker 侧比 Rust 侧额外拒绝 `U+2028` / `U+2029`，两侧都接受不含控制字符的正常 UUID 与短 ID。远程行的去重/历史折叠优先使用 `environmentId`（`env:<id>`），缺少时回退 `environment` 选择器，使 BotTracker 的 `runtime:<id>` 与 RemoteTracker 的环境名跨写法保持一致。

Bot 头像字段均由 Worker 的只读本地解析器填充（`src/bot-avatar.ts`）：读取 `~/.orca/bots/<folder>/bot.json`，绝不访问网络、绝不把 SVG 传入 Web UI；面向 UI 的品牌图标由两部分组成：10 个 Worker 面板与 Helper 各自编译内联的原版 SVG 常量（不经过头像 data URI），以及 35 个构建期嵌入 PNG（`avatarKey = 'brand:<key>'`，经既有 avatar 通道下发 data URI，同样适用于无本地头像/emoji 的 Bot 条目）。`AgentTracker` 条目在 `island.state` 与 `island.jump` 中复用同一富化方法：按工作区目录边界/名称匹配本地 Bot，补齐 `botName`、头像字段，并把非 `bot_chat` 目标（缺失、`workspace` 回退，或结构化 pane 已有的 `terminal` 目标——后续事件带入 `terminalId` 时亦然）在能从 `paneKey`/`terminalId` 得到 structured chat id 时升级为 `{ type: "bot_chat", bot, chatId }`；普通非结构化 terminal Agent 保持 `terminal` 目标并被纯 Bot 悬浮岛排除，使面板展示与点击跳转目标一致。Agent 名称优先取事件 `agent` 字段或 `listSessions` 会话元数据，缺失时按标题/`paneKey`/`terminalId` 做安全词边界推断（跳过路径样式文本）；新建非 Bot 条目仍缺 agent 时按 `workspaceId` 去抖、非阻塞、只读调用 `agents.list({ workspaceId })` 回填，匹配 `terminalId`/`sessionId`/标题，错误只记录通用日志。`island.state` 输出前会按 canonical Bot chatId 合并重复条目：同一 chatId 存在 `bot_item` 时抑制非失败 Agent 与重复 Bot 会话；存在 `bot_chat` 时优先保留活跃/未读/最新 Agent 并合并真实标题、副标题、Bot 名称等字段；同一 Bot 的历史已读 `done` 条目折叠为最新一条且在同 Bot 有活跃/未读/失败条目时隐藏，失败项始终保留。`mascot:<ID>` 对应 Orca 安装资源中的透明 WebP，`upload:<version>:<digest>` 对应 Bot 目录内上传的 PNG，旧式 emoji 进入 `avatarEmoji`；`fitSnapshotMessage()` 与 Rust 解码器都会严格校验这些字段，非法值被丢弃而不是原样下发。

### `config`

```json
{
  "type": "config",
  "revision": 3,
  "visible": true,
  "visibility": "when-minimized",
  "dockEdge": "right",
  "monitorBot": true,
  "locale": "zh-CN",
  "language": "zh-CN",
  "position": { "x": 120.5, "y": -240 },
  "scale": 0.8
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `revision` | 整数 ≥ 1 | Worker 侧单调递增；Helper 忽略旧 revision |
| `visible` | boolean | 悬浮岛总开关（面板/命令切换） |
| `visibility` | `'when-minimized' \| 'when-unfocused' \| 'always'` | 何时显示 |
| `dockEdge` | `'left' \| 'right' \| 'top' \| 'bottom'` | 停靠边缘（左/右垂直居中，上/下水平居中；无自由坐标时按边缘居中，并作为卡片展开方向的基准） |
| `monitorBot` | boolean | 是否启用 Bot 监控（仅展示用提示） |
| `locale` | `'zh-CN'` | v0.1 固定中文（兼容保留） |
| `language` | 可选 `'en' \| 'zh-CN' \| 'ko' \| 'ja'` | 悬浮岛 UI 语言；旧 Worker 不传时保持 `zh-CN`，未知/非法值安全回退为 `zh-CN`。旧 Helper 忽略该未知字段 |
| `position` | 可选 `{ x, y } \| null` | 自由拖拽后胶囊窗口左上角的屏幕坐标（有限数值，Worker 存储时钳制在 `[-100000, 100000]`）；缺失或 `null` 表示按 `dockEdge` 边缘居中。Rust 侧拒绝非有限/非数值坐标 |
| `scale` | 可选 number | 悬浮岛缩放比例，`0.6..=1.3`，缺省 `0.8`；非法值在 TS/Rust 两侧均判为无效消息。Helper 用它计算胶囊、槽位、头像、徽标与卡片的像素尺寸并通过 UI payload 的 `scale` + `metrics` 下发 |

> 可见性判定：Worker 把 `visible`、`visibility` 与最新 `orca_visibility_changed` 结合后决定是否真正显示；Helper 也按收到的 `config` 与最近一次采集到的 Orca 窗口状态自行判定当前是否应显示（`when-minimized` 且 Orca 不可见；`when-unfocused` 且 Orca 失焦；`always` 始终显示；`visible: false` 一律隐藏）。在 Helper 尚未获得 Orca 状态前一律隐藏。找不到 Orca 窗口或进程时，Helper 上报 `orcaVisible: false`、`orcaFocused: false`。`config.revision` 与 `snapshot.seq` 分别单调：小于等于已见值的消息被忽略并丢弃，不触发 UI 更新。
>
> 自由定位：当 `position` 存在时，Helper 以该坐标为胶囊锚点自由放置（不再强制吸附最近边缘），并随缩放/DPI 钳制到所在显示器工作区内；展开卡片时保持胶囊在屏幕上的位置不变，按胶囊中心相对工作区中心的位置自动选择卡片在左/右/上/下哪一侧并钳制整窗，Worker 随后在 `island.state` / UI payload 的 `cardSide` 中同步该方向。用户主动更改 `dockEdge` 设置会清除 Worker 持久化的 `islandPosition` 并回到边缘居中；Helper 上报 `dock_moved` 引发的 `dockEdge` 设置回写不会清除同次上报的自由位置。面板提供“重置居中”（`island.position.reset`）。

### `avatar`

```json
{
  "type": "avatar",
  "key": "mascot:A1",
  "dataUri": "data:image/webp;base64,UklGR..."
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `key` | string | 与 `IslandItemView.avatarKey` 对应的头像键：1..128 字符，仅允许 `^[A-Za-z0-9:._-]+$` |
| `dataUri` | string | 仅允许 `^data:image/(png\|webp);base64,[A-Za-z0-9+/=]+$`，总长度不超过 `220 * 1024` 字符；拒绝 SVG、HTTP(S)、javascript:、裸 data 与非 base64 负载 |

Worker 侧 `HelperManager.setAvatars()` 只把通过校验的键值保留在内存映射中；同一 Helper 进程内每个唯一 `key -> dataUri` 仅写一次，进程重启或新进程启动后在 `ready` 时经 `flushState()` 全量补发；uri 变化时重新下发；更新目标集合时同步移除已不在目标集合中的 `sentAvatars` 记账，使被移出后又重新出现的键可以再次下发。Rust 侧 `SessionState` 以最多 128 条（`MAX_AVATARS = 128`）的表格保存头像，超过容量时优先淘汰未被当前 `snapshot.items` 引用的最旧项（其次才淘汰最旧项），`Engine` 以独立脚本 `window.__agentIsland.setAvatar(key, dataUri)` 增量注入并在页面重建或 `ready` 后重放，避免把 base64 头像塞进每次 `snapshot` 状态脚本。Helper UI 只接受校验通过的键与 PNG/WebP data URI；品牌头像分两类：10 个原版内联 SVG 图形（Claude、Codex、Copilot、OpenCode、Grok、Droid、Aider、Pi、OMP、Kilo）由面板/Helper 直接内联渲染，35 个原版 PNG 品牌标以 `avatarKey = 'brand:<key>'` 经既有 avatar 通道下发 data URI；`<img>` 加载失败或缺失时回退到 emoji / 品牌图标 / 首字母（Bot 与 Agent 条目均适用，品牌覆盖 Claude、Codex/OpenAI、DeepSeek `dsh`/`reasonix`、Antigravity `agy`、Gemini、Cursor、OpenCode、Hermes、Copilot、Kimi、Qwen 等 40+ Coding Agent，零 `xmlns`/网络）。PNG 品牌标在 dataUri 尚未到达时显示中性 pending 占位（稳定首字母，不绘制旧手绘图），到达后以 `object-fit: contain`、68% 尺寸居中放入中性圆底以防裁切（深色墨色 PNG 使用 `avatarBg = #f8fafc` 浅色圆底，其余使用柔和深色中性圆底）；Bot 真实头像（`mascot:`/`upload:`/`cartoon:`）仍保持全幅 `object-fit: cover`。Bot 名称到达后更新显示名。v0.2.4（Issue #46）起，无手动覆盖且 `bot list` 未提供合法 `avatar`/`avatarColor` 的远程 Bot 在面板与 Helper 均显示稳定的「服务器色 + Bot 名首字母」占位头像（颜色由 server selector / `hostLabel` 的混合 32-bit 哈希映射到 HSL 色彩空间决定（仅独立 `远程`/`Remote` 前缀 token 会被剥离）；`helper/src/ui/app.js` 与 `src/server-avatar.ts` 使用同一哈希与 HSL 算法）；合法 `avatar`（如上游未来输出的 `mascot:T1` + `avatarColor`）与面板手动覆盖仍优先于占位。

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

远程 Bot（无 `chatId`，通过 `itemId` 关联条目）：

```json
{ "type": "open_bot_chat", "itemId": "remote:agent:remote-a:pane-bot", "bot": "RemoteAlpha" }
```

本地 Bot 会话（带 `chatId`）：

```json
{ "type": "open_bot_chat", "itemId": "bot:item:reviewer:7", "bot": "reviewer", "chatId": "chat-9" }
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `bot` | 是 | 非空安全文本（1..256 字符，无控制字符） |
| `chatId` | 否 | 提供时必须为非空安全文本（1..512 字符，无控制字符、不能以 `-` 开头）；仅当 `itemId` 存在时允许省略（用于打开/聚焦远程 Bot 窗口） |
| `itemId` | 否 | 非空安全文本（无控制字符）；若提供，Worker 会先清除该条目的未读标记，并从该条目的跳转目标补全远程 `environment`/`botId`/`environmentId`/`workspaceId` 等信息 |

Worker 动作：

- **本地 Bot 会话**（无远程环境）：既有流程为 `orca window focus main --json` → `orca bot chats open <chat-id> --bot <name> --focus --json`；若 `orca window list --json` 中存在存活的本地 Bot 副窗口 claim（`hostId: "local"`，按 `botId`/`workspaceId`/标题匹配），则先聚焦该副窗口（不先抢回主窗口）再打开会话，副窗口聚焦失败时回退主窗口流程。
- **远程 Bot**（有 `environment`）：先 best-effort 调用 `orca bot chats open <chat-id> --bot <name> --environment <selector> --focus --json`（若带 `chatId`；失败仍继续），随后用 `orca window list --json` 查找存活且 claim 指向 `runtime:<environmentId>` 并匹配 `botId`/`homeWorkspaceKey`（或标题匹配）的 Bot 窗口并聚焦；若没有独立副窗口但存活主窗口的 `view.activeWorkspace` 恰好是该远程工作区，则聚焦主窗口。以上都未命中时（v0.2.5，Issue #51），若目标的远程 Bot 行带有首页 folder `workspaceId` 且宿主支持 `workspace.open`：先 best-effort 执行 `orca window focus main --json`（失败不阻断），再调用宿主 `workspace.open { workspaceId }` 让现有主窗口切到 Bot 首页；成功记录 `workspace-open` 步骤并返回（不新开窗口），失败（远程离线、`workspace_not_found`、`owned-by-other-window` 等）继续回退。最后调用 `orca open --new-window --bot <botId|bot> [--host runtime:<environmentId>] --json` 打开本地 Bot 窗口（`environmentId` 未知时回退原始 `environment` selector）。RemoteTracker 在每次成功的 `orca worktree ps` 轮询后，独立保留所有 `botHome: true` 工作区的 folder `workspaceId` 跳转索引；即使该首页因不活跃、已读或已完成而不满足可见行过滤，也不会丢失跳转所需 ID。服务器轮询失败或从配对列表移除时丢弃该索引，待下次成功后恢复。Worker 匹配该索引时，先排除 `botId` 或 Bot 名冲突的候选（`botId` 相等即视为同一 Bot），双方都有 `environmentId` 时以其为准，缺少时比较环境名且区分大小写，再按 `chatId` → `botId` → Bot 名评分；随后把首页的 folder `workspaceId` 补齐到 BotTracker 的远程 `bot_item` / `bot_chat` 目标（`remoteBotWorkspaceIdForTarget` / `withRemoteBotWorkspace`，面板状态与 `findAnyEntry` 均生效，Helper `open_bot_chat` 同样使用补齐后的目标）。已知局限：`workspace.open` 只能切到 Bot 首页，不能定位具体对话；工作区被独立 Bot 窗口拥有时可能被路由到该窗口或失败后回退。
- 既无 `chatId` 又无法从 `itemId` 条目补全远程环境的目标会被 `isJumpTarget` 干净拒绝并返回 `invalid_target`，不会抛出未捕获异常。Rust Helper 与 TS Worker 均接受该消息省略 `chatId`；Rust 侧序列化时省略 `"chatId"` 字段。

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

`edge` 必填（`left`/`right`/`top`/`bottom`）；`x`、`y` 是可选有限数值，表示拖拽结束后 Helper 调用 `settle_free_drag` 根据落点智能定边并钳制到所在（或最近）显示器工作区内的胶囊窗口左上角屏幕坐标：落点距顶/底 ≤ 96 px（乘 DPI 缩放）且比左右更近时切为水平 `top`/`bottom`，否则按屏幕左右半区保持垂直 `left`/`right`；换向时保留原水平/垂直中心（贴边保留侧边位置、切到底部对齐原底边），绝不强制回弹居中。Worker 收到后：
- **先同步**用 `edge` 更新本地 `dockEdge` 与（存在 `x`/`y` 时）自由位置，再调用 `settings.set('dockEdge', edge)` 持久化；这次由 `dock_moved` 引发的异步设置变更回写绝不能清除同次上报的 `islandPosition`/`customPosition`；只有用户在面板或设置页主动修改 `dockEdge` 才清除自由位置；
- 若 `x`、`y` 同时存在，校验并钳制到 `[-100000, 100000]` 后保存为自由位置，持久化到 `storage:own` 的 `islandPosition`（`null` 表示无自由位置）；缺失坐标时清除自由位置；
- 推送新的 `config`（含 `position`），并在 `island.state` 中暴露 `customPosition` 供面板显示与重置。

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
  "helperVersion": "0.2.7",
  "platform": "win32-x64",
  "capabilities": ["dock", "focus", "dismiss", "visibility", "webview"]
}
```

必须作为 Helper 启动后的第一条消息发送。`protocol` 必须等于 `1`；`platform` 必须是 `win32-x64` / `darwin-arm64` / `darwin-x64` 之一；`capabilities` 可选（字符串数组，忽略未知值）。Rust Helper v0.1 上报的 `capabilities` 为 `["dock", "focus", "dismiss", "visibility", "webview"]`。Worker 在 `ready` 到达或进程退出/超时之前不会认为 Helper 已运行；`ready` 后 Worker 会立即补发当前 `config`、`theme`、最近一次 `snapshot` 与全部已缓存头像（`avatar`）。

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
- **无端口**：协议仅存在于父子进程的管道上；Helper 不得自行打开监听端口，Worker 也不连接任何网络服务（唯一的网络访问是用户显式点击“下载并启用桌面悬浮岛”或“重新下载 Helper”时从 GitHub Releases 下载 Helper）。
- **零遥测**：协议消息只包含本机 Agent/Bot 状态，不携带机器标识、账号、路径之外的身份信息，也不向任何远端发送。
- **Helper 输出字段**：`HelperMessage` 序列化为紧凑单行 JSON + `\n`；可选字段缺失时不输出（不输出 `null`）；Java/JSON 数值仅接受非负整数，`text` 等可选字符串若提供必须非空且满足长度上限（按 UTF-16 码元计数，与 JS `String.length` 一致）。`snapshot` 最多 200 条；`config.locale` v0.1 只接受 `zh-CN`；`config.language` 可选，仅接受 `en` / `zh-CN` / `ko` / `ja`，缺省或非法值回退为 `zh-CN`；`config.dockEdge` 只接受 `left` / `right` / `top` / `bottom`；`config.position` 只接受有限 `x`/`y` 或 `null`；`config.scale` 只接受 `0.6..=1.3`；`avatar` 的键与 PNG/WebP data URI 按上表严格校验。
- **头像本地来源与安全**：Worker 只读扫描 `<home>/.orca/bots/*/bot.json`（最多单层 64 个目录、`lstat` 拒绝符号链接、路径包含检查、`bot.json <= 64 KiB`），mascot 资源只接受匹配 `<ID>-*.webp` 且不含 `-rim-`/`-cut-`、`<= 64 KiB`、WebP magic、非符号链接的普通文件；上传头像只接受同目录 `avatar.png`、`<= 160 KiB`、PNG magic、非符号链接的普通文件；资源目录优先级为 `process.resourcesPath` → CLI/可执行文件推导路径 → 系统安装默认路径。缓存按 `bot.json` 与资源文件的 mtime/size 失效。无效/超大/非法头像静默降级到 emoji/品牌图标/首字母，只记录不含 Bot 名称、ID 或本机路径的简短通用日志；外部/Bot 目录中的 SVG 永不读取或内嵌，内置品牌图标为两端源码内的静态常量 SVG（10 个）与构建期离线嵌入的本地 PNG data URI（35 个，≤16 KiB/个，`brand:<key>` 经既有 avatar 通道下发）。
- **缩放与卡片侧 UI payload（Helper 内部）**：`ui.rs` 生成的状态脚本包含 `scale`、`metrics`（同一份 `ScaledMetrics` 同时用于布局窗口尺寸与 CSS 变量 `--capsule-thickness`、`--capsule-pad`、`--slot-size`、`--avatar-size`、`--badge-size`、`--card-width`、`--card-height`、`--card-gap`、`--shadow-pad` 等）、`position`、`language` 与 `cardSide`；0.8 参考比例下 `capsule_thickness=48`、`capsule_pad=8`、`slot=36`、`avatar=28`、`idle_slot=30`、`badge=13`、`shadow_pad=16`、`card_gap=6`；v0.2.4（Issue #47）起 `card_width` 为 360–400px（0.6/0.8/1.0/1.3 分别约 362/370/382/398），`card_height=482` 且由平台布局钳制为不超过屏幕工作区高度的 60%，超出由卡片内部 `.card-list` 滚动；`shadow_pad` 固定为 16 逻辑像素而不随 `ui_scale` 缩小，内联 CSS 阴影最大传播范围（offset + blur）严格小于 16，且溢出按钮盒与 `--slot-size` 对齐。头像 data URI 不进入状态脚本，只通过独立的 `setAvatar` 脚本增量注入。
- **WebView IPC（Helper 内部，不属于 Worker⇄Helper 协议）**：Helper 页面通过 `window.ipc.postMessage` 发送 JSON 命令 `ready / heartbeat / hover / pointer_press / drag_start / drag_end / jump / dismiss / dismiss_all`；命令只影响本机窗口与 Helper→Worker 消息，不接受任意脚本或 URL。v0.2.4（Issue #47）起移除所有悬停展开路径（`HOVER_ENTER_DELAY_MS` 与 `pointerenter`/`mouseenter` 不再发送 `hover`；悬停仅做 0 延迟纯 CSS 高亮），`hover` 由左键单击岛面（展开/收起）、点击卡片外、按 `Esc`、键盘 `Enter`/`Space`（仅 macOS）或溢出切换手动触发，均携带 `manual:true`；仅拖拽越过阈值后的 `{ hovered: false }` 与窗口 `blur` 触发的 `{ hovered: false }` 不带 `manual`。语义：`#capsule` 保持 `role="toolbar"`、`tabindex="0"`、`aria-controls="card"`（不在 toolbar 上挂 `aria-expanded`）；独立切换按钮 `#island-toggle` 持有 `aria-expanded`（初始 `false`）与 `aria-controls="card"`；胶囊 `keydown` 只处理 `event.target === capsule` 自身，不劫持聚焦 `.slot`/`.overflow` 按钮的原生激活。**键盘支持范围**：macOS 支持胶囊/切换按钮聚焦后的 `Enter`/`Space` 展开与 `Esc` 收起；Windows 仅有鼠标交互（非激活窗口不提供可靠键盘聚焦路径）。两侧均通过 `NativeHoverTracker` 在展开后新一次主键点击落在卡片/胶囊命中区域外时收起：macOS 使用 `IslandHitView` 命中区域，Windows 在窗口显示时以 20 ms、隐藏时退避 250 ms 采样 `GetAsyncKeyState(VK_LBUTTON)`/`GetCursorPos` 并与展开窗口矩形比较；页面 `blur` 在未拖拽时也会发送 `hover:false` 作为兜底。拖拽后的首击抑制窗口按松手/原生落定时刻刷新 600 ms（`pointerup` 与 `applyState` 落定清理保留并刷新），`pointercancel`、`blur`、无拖拽清理立即清除，键盘/辅助激活（`detail === 0`）永不消费该抑制。页面上的胶囊任意位置（含 `.slot`）按下均可成为拖拽起点：`pointerdown`（有效主指针；拖拽进行中或 `isPrimary === false` 的二次按下会被忽略）立即发送 `pointer_press:true`，移动 `< 4px` 仍作为点击（不调用 `setPointerCapture`），`>= 4px` 才发送 `hover:false` + `drag_start`、对胶囊调用 `setPointerCapture` 并仅抑制本次拖拽后的第一个 click（拖拽松手不得误触发展开）；`clearDragState()` 释放已捕获的指针并在已发送 `pointer_press:true` 时补发 `pointer_press:false`。拖拽状态在 `pointerup` / `pointercancel` / `blur`，或收到不同 `dockEdge`/`position` 的新状态时清除；后一种状态清理同样释放指针捕获并在拖拽已启动时发送 `pointer_press:false` + `drag_end`，同方向的自由拖拽不会泄漏到下一次手势。`drag_end` 仅在拖拽真正启动（越过 4 px 阈值）后于 `pointerup` / `pointercancel` / `blur` 或状态清理时发送，未启动拖拽的短按从不发送；原生端在物理左键仍按下时忽略误发的 `drag_end`。条目多于胶囊槽位时滚轮（`deltaY`/`deltaX`）调整固定高度的滚动偏移，溢出区为可点击 `<button class="overflow">`（数量或 `▲`/`全部` 动态文案），点击立即展开可滚动的完整详情卡片（同样遵守拖拽后的首击抑制）。卡片按状态分组：待你确认（blocked）→ 等待中（waiting，中性色）→ 进行中（working）→ 已完成/失败（默认折叠 + 计数）；每行左侧状态色条 + 头像 + Bot 名，项目名完整换行显示、任务标题单行省略，鼠标移入行时在该行下方展开项目 / 最近消息 / 消息数与 token 的二级信息（不改变卡片尺寸，列表滚动位置会被钳制）。

- **WebView IPC 新增命令（v0.2.3 / PR #40，向后兼容）**：Helper 页面通过 `window.ipc.postMessage` 发送的 JSON 命令在既有 `ready / heartbeat / hover / pointer_press / drag_start / drag_end / jump / dismiss / dismiss_all` 基础上新增 `reduced_motion` 与 `frame_applied`，仍只影响本机窗口，不接受任意脚本或 URL。整条 IPC 文本上限保持 `MAX_IPC_MESSAGE_BYTES = 8 * 1024`（8 KiB）；仅当消息超过 8 KiB、非 JSON、非对象、未知 `type` 或已知字段类型不符时按 `IpcCommand::Ignore` 安全忽略（`helper/src/ipc.rs` 的 `parse_ipc`）；已知消息的多余字段会被忽略并继续解析已知字段（向前兼容），与本文第 2 节的解码规则一致。
  - `reduced_motion`：`{"type":"reduced_motion","reduced":<bool>}`，`reduced` 必须为布尔值，否则忽略。页面启动时在发送 `ready` 之前用 `window.matchMedia('(prefers-reduced-motion: reduce)')` 上报初值并监听变化；macOS 原生侧收到后更新阶段机的 `reduced_motion` 并立即运行到期动画，所有阶段过渡时长（显示 / 展开 / 收起 / 隐藏）归零，CSS 的 `@media (prefers-reduced-motion: reduce)` 同时把固定画布合成层过渡时长置零。
  - `frame_applied`：`{"type":"frame_applied","token":<u64 非负整数>}`，`token` 必须为非负整数（拒绝缺失、负数、小数与字符串），否则忽略。macOS 延迟窗口边框提交时递增 token，并在页面双 `requestAnimationFrame` 后回传该 token；仅当 token 等于当前 pending frame 的 token 且该 pending frame 的目标 rect 仍等于当前期望展开布局 rect 时才提交（`PendingCommit::Commit`）；token 匹配但期望 rect 已变化时丢弃过期 pending frame 且不提交（`PendingCommit::DropStale`）；无 pending frame 或 token 不匹配则忽略（`PendingCommit::Idle`）。同一 pending frame 另有 150 ms（`FRAME_ACK_TIMEOUT`）超时兜底按相同规则提交或丢弃。
  - 兼容性：新增命令不影响 Worker⇄Helper NDJSON 协议，`protocolVersion` 仍为 `1`，8 KiB 上限与严格类型校验保持不变；旧 Helper 的 `parse_ipc` 对未知 `type` 返回 `Ignore`，收到新命令会安全忽略，新 Helper 对旧页面发出的既有命令保持原行为。
- **原生 → WebView JS 桥接（macOS 固定画布）**：Helper 通过单次 `evaluate_script` 调用 `window.__agentIsland` 上的 `applyState`、`setAvatar`、`setPhase(phaseName)` 与 `setSlots(leftCss, topCss, cardLeftCss, cardTopCss, capsuleWCss, capsuleHCss, toastLeftCss, toastTopCss)`（另含只读 `messages` / `t`）。`setPhase` 仅接受非空字符串，首次调用在 `<html>` 设置 `data-native-phase="1"` 并在 `#shell` 设置 `data-phase`，阶段取值为 `hidden` / `showing` / `collapsed-stable` / `expanding` / `expanded-stable` / `collapsing` / `hiding`；该标记只启用 macOS 固定画布 CSS（默认 Windows CSS 不变），阶段切换控制合成层透明度与卡片 `pointer-events`，展开/收起仅在阶段间切换而不触发 `SetFrame`。`setSlots` 前四个参数必须为字符串（否则 no-op），依次写入 `--capsule-left`、`--capsule-top`、`--card-left`、`--card-top`；后四个可选字符串分别写入 `--capsule-w`、`--capsule-h`、`--toast-left`、`--toast-top`，用于让 WebView 槽位与原生窗口边框、命中区域在同一提交批次内保持几何一致。

## 7. 测试与参考实现

- Worker 侧：`src/protocol.ts`、`test/protocol.test.ts`（编码、解码、粘包/拆包、超长行、空行、CRLF、非法 JSON、未知类型、字段校验、`terminal` / `workspace` / `bot_chat` 目标 ID 控制字符拒绝、200 条长快照字节预算裁剪与退化）；`src/jump.ts` / `test/jump.test.ts` 与 `src/main.ts` / `test/runtime.test.ts` 覆盖同一套跳转目标 ID 控制字符拒绝（含 `U+0000`、换行、`U+2028`、`U+2029`、DEL、C1）。
- Helper 侧：`helper/src/protocol.rs`（同一套边界与字段校验，含 `bottom`）、`helper/src/state.rs`（revision/seq 单调、可见性状态机、超过 128 个头像时优先淘汰未引用项且被淘汰键可重发）、`helper/src/ipc.rs`（WebView IPC 8 KiB 上限、`reduced_motion` / `frame_applied` 严格类型校验与未知命令忽略）、`helper/src/island_phase.rs`（固定画布阶段机、`frame_applied` token 校验与 150 ms 超时兜底、`setSlots` 脚本）、`helper/src/platform/mac.rs`（固定画布边框 / 槽位 / 命中区域提交与点击穿透）、`helper/src/layout.rs`（布局、`bottom` 向上展开、`place_fixed_canvas` 与 `settle_free_drag` 智能定边）、`helper/src/ui.rs`（内嵌资源零网络扫描与脚本转义）；端到端互通由 `scripts/helper-smoke.mjs` 启动真实 Helper 可执行文件验证。
- 测试规模：Worker 侧 `test/` 共 24 个测试文件 929 个 Vitest 用例；Helper 侧 Windows 本地 176 个 Rust 单测（macOS/Linux 由 CI 矩阵运行，含 `parse_target` 各字段控制字符拒绝用例、`native_hover` 状态机与 Windows 全局点击外侧收起、`parse_ipc` 原有与新增命令校验、固定画布阶段机与 `decide_frame_applied` / `drag` 加固用例、共享远程占位夹具跨端解码/载荷测试）。
