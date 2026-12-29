// Shared, plain-JSON data types used by the worker, the helper NDJSON
// protocol, the panel contract and the tests. No Node or DOM APIs live here.

/** Unified state machine shared by terminal agents and Orca Bot entries. */
export type AgentState = 'working' | 'blocked' | 'waiting' | 'done' | 'failed'

/** Where the floating island docks on screen. */
export type DockEdge = 'left' | 'right' | 'top' | 'bottom'

/** When the floating island is shown while the helper is running. */
export type VisibilityMode = 'when-minimized' | 'when-unfocused' | 'always'

/** Ordering rule shared by the panel and the floating-island helper snapshot. */
export type SortMode = 'status-recent' | 'unread-first' | 'recent'

/** Age window for read finished entries forwarded to the floating capsule. */
export type CapsuleHistoryWindow = '24h' | '7d' | 'all'

/** Color scheme shared by the Orca panel and the floating-island helper. */
export type ThemeMode = 'light' | 'dark'

/** UI language shared by the panel, status bar, notifications and helper. */
export type UiLanguage = 'en' | 'zh-CN' | 'ko' | 'ja'

export const UI_LANGUAGES: readonly UiLanguage[] = ['en', 'zh-CN', 'ko', 'ja']
export const DEFAULT_UI_LANGUAGE: UiLanguage = 'zh-CN'

export function isUiLanguage(value: unknown): value is UiLanguage {
  return typeof value === 'string' && (UI_LANGUAGES as readonly string[]).includes(value)
}

/** Release platforms the helper is built for (Phase 2/3). */
export type HelperPlatform = 'win32-x64' | 'darwin-arm64' | 'darwin-x64'

/** Where an item was observed. */
export type ItemKind = 'agent' | 'bot'
export type ItemSource = 'terminal' | 'bot_item' | 'bot_chat'

/** A jump target the worker can execute (whether the click came from the
 *  helper, the panel, or a test). */
export type JumpTarget =
  | { type: 'terminal'; workspaceId?: string; terminalId: string; environment?: string }
  | { type: 'workspace'; workspaceId: string; environment?: string }
  | {
      type: 'bot_chat'
      bot: string
      chatId?: string
      environment?: string
      botId?: string
      environmentId?: string
      workspaceId?: string
    }

/** One tracked agent or bot row shown in the panel and sent to the helper. */
export interface IslandItemView {
  /** Stable key: `agent:<workspaceId>:<terminalId>` or `bot:item:<n>` / `bot:chat:<bot>:<chatId>`. */
  id: string
  kind: ItemKind
  source: ItemSource
  state: AgentState
  /** True for a finished (done/failed) entry the person has not seen yet. */
  unread: boolean
  title: string
  subtitle?: string
  agent?: string
  workspaceId?: string
  workspaceName?: string
  terminalId?: string
  sessionId?: string
  tokens?: number
  messageCount?: number
  startedAt: number
  updatedAt: number
  finishedAt?: number
  /** Milliseconds spent in the current state (working) or since start. */
  elapsedMs: number
  target?: JumpTarget
  /** Bot `Needs you` question / item description, when available. */
  question?: string
  botName?: string
  /** Stable Orca Bot id, when the host exposes one. */
  botId?: string
  itemNumber?: number
  /** Remote server display name for paired Remote Orca Server entries. */
  hostLabel?: string
  /** Stable key for a raster avatar sent separately via the `avatar` message. */
  avatarKey?: string
  /** Background colour for a transparent mascot avatar (`#rrggbb`). */
  avatarBg?: string
  /** Legacy emoji avatar (small, sanitized). */
  avatarEmoji?: string
}

/** Free-drag screen coordinates (capsule top-left anchor in logical pixels). */
export interface IslandPosition {
  x: number
  y: number
}

export interface IslandCounts {
  working: number
  blocked: number
  waiting: number
  done: number
  failed: number
  /** done + failed entries whose unread flag is set. */
  unreadDone: number
  /** blocked (needs-you) entries only; waiting is tracked separately (Issue #48). */
  needsYou: number
  total: number
}

export interface IslandSettings {
  visibility: VisibilityMode
  dockEdge: DockEdge
  enableBotMonitor: boolean
  /** Poll paired Remote Orca Servers (remote bots + remote workspaces/agents). */
  enableRemoteMonitor: boolean
  enableNotifications: boolean
  helperBinaryPath: string
  /** Floating-island display scale, 0.6..1.3 (default 0.8). */
  islandScale: number
  /** Ordering rule for merged Agent/Bot items (default `status-recent`). */
  sortMode: SortMode
  /** How far back read finished entries stay in the floating capsule (default `24h`). */
  capsuleHistoryWindow: CapsuleHistoryWindow
  /** Panel, status bar, notification and helper UI language (default zh-CN). */
  language: UiLanguage
}

export type HelperPhase =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'starting'
  | 'running'
  | 'stopped'
  | 'error'

export interface HelperErrorInfo {
  code: string
  title: string
  message: string
  /** True when the panel should show the unsigned-binary three-step guide. */
  unsignedGuidance: boolean
  steps?: string[]
  detail?: string
  at: number
}

/** One cached Helper version entry under `<cache root>/<version>/`
 *  (`%LOCALAPPDATA%\orca-agent-island\bin\<version>\` on Windows,
 *  `~/Library/Application Support/orca-agent-island/bin/<version>/` on macOS). */
export interface HelperCacheVersionInfo {
  version: string
  /** Total bytes of regular files inside the folder (symlinks are not followed). */
  bytes: number
  /** `protected` / `skipped` entries are listed but never deleted. */
  status?: 'removable' | 'protected' | 'skipped'
  /** Localizable reason code when status is `protected` or `skipped`. */
  reasonCode?: string
  reasonDetail?: string
}

/** Outcome of cleaning old cached Helper versions (never includes the pinned version). */
export interface HelperCleanupResult {
  removedVersions: string[]
  /** Versions whose folder could not be fully removed (partial or failed). */
  skippedVersions: string[]
  freedBytes: number
  /** Individual entries that could not be deleted; the rest of the cleanup continued. */
  skippedFiles: { version: string; file: string; code: string; detail?: string }[]
  /** Version-level skip reasons (custom/running path protection, symlink, race, ...). */
  skippedReasons: { version: string; code: string; detail?: string }[]
  /** Error code (localized by the panel) when the cache root could not be read or the operation was busy. */
  error?: string
  errorDetail?: string
}

/** Explicit outcome of re-downloading the pinned Helper. */
export interface HelperRedownloadResult {
  ok: boolean
  status: HelperStatusView
}

export interface HelperStatusView {
  phase: HelperPhase
  platform: HelperPlatform | null
  supported: boolean
  version: string
  /** Executable that would run (custom path or cached download), when known. */
  binaryPath: string | null
  source: 'none' | 'custom' | 'cache'
  cached: boolean
  customPath: string
  /** False while the embedded SHA-256 manifest has no digest for this version/platform. */
  manifestReady: boolean
  manifestDigest: string | null
  running: boolean
  pid: number | null
  readyAt: number | null
  helperVersion: string | null
  lastError: HelperErrorInfo | null
  /** Human readable one-line status for the panel. */
  summary: string
  /** Version folders in the cache directory other than the pinned `version`. */
  oldCacheVersions?: HelperCacheVersionInfo[]
  /** Error code when the cache root scan failed (null/undefined when the scan succeeded). */
  oldCacheError?: string | null
  oldCacheErrorDetail?: string | null
}

export interface BotMonitorView {
  enabled: boolean
  ok: boolean
  bots: number
  /** Remote paired bots included in `bots` when remote monitoring is enabled. */
  remoteBots?: number
  needsYou: number
  items: number
  lastPolledAt: number | null
  lastError: string | null
  pollIntervalMs: number
  throttled: boolean
}

/** Per-server remote polling health for the console panel. */
export type RemoteServerState = 'online' | 'backoff' | 'offline'

export interface RemoteServerStatusView {
  id: string
  name: string
  state: RemoteServerState
  consecutiveFailures: number
  nextRetryAt: number | null
  lastOkAt: number | null
  lastError: string | null
  agents: number
}

export interface RemoteMonitorView {
  enabled: boolean
  ok: boolean
  servers: number
  online: number
  backoff: number
  agents: number
  bots: number
  items: number
  lastPolledAt: number | null
  lastError: string | null
  pollIntervalMs: number
  throttled: boolean
  serverList: RemoteServerStatusView[]
}

/** Manual mascot override chosen in the console for one remote Bot. */
export interface RemoteBotAvatarOverride {
  avatar: string
  avatarColor?: string
}

/** Console-only summary of a discovered remote Bot and its effective avatar. */
export interface RemoteBotSummary {
  key: string
  botId?: string
  name: string
  serverName: string
  selector: string
  autoAvatar?: string | null
  autoAvatarColor?: string | null
  effectiveAvatarKey?: string
  effectiveAvatarBg?: string
  effectiveAvatarEmoji?: string
  /** Shared placeholder identity for remote Bots without an effective avatar. */
  placeholderText?: string
  placeholderColor?: string
  placeholderServerKey?: string
  hasOverride: boolean
}

/** One locally installed Orca mascot offered in the console picker. */
export interface AvailableMascot {
  id: string
  key: string
  dataUri: string
}

export interface IslandStateView {
  generatedAt: number
  settings: IslandSettings
  islandVisible: boolean
  counts: IslandCounts
  items: IslandItemView[]
  helper: HelperStatusView
  botMonitor: BotMonitorView
  /** Paired Remote Orca Server polling status (panel console). */
  remoteMonitor?: RemoteMonitorView
  /** Remote Bot avatar metadata for the console panel only (never sent to the helper). */
  remoteBots?: RemoteBotSummary[]
  /** Local Orca mascot thumbnails for the console panel only (never sent to the helper). */
  availableMascots?: AvailableMascot[]
  /** True when the floating island helper is not running; the plugin still
   *  works through the status bar, panel and notifications. */
  degraded: boolean
  degradedReason: string | null
  protocolVersion: number
  platform: HelperPlatform | null
  helperVersion: string
  /** True when the person dragged the island away from the dock edge. */
  customPosition: IslandPosition | null
  /** Validated raster avatar data URIs keyed by `avatarKey` (panel preview). */
  avatars?: Record<string, string>
}

/** Response shape every panel mutation returns. */
export interface IslandActionResult {
  ok: boolean
  error?: string
  state: IslandStateView
  /** Present on `island.helper.cleanup` responses. */
  cleanup?: HelperCleanupResult
}

export interface JumpResponse {
  ok: boolean
  /** Null only when the requested item no longer exists. */
  target: JumpTarget | null
  steps: { step: string; ok: boolean; detail?: string }[]
  error?: JumpFailure
  state?: IslandStateView
}

export interface JumpFailure {
  code: string
  message: string
}

export const MAX_HELPER_PATH_LENGTH = 1024
export const MAX_AVATAR_KEY_CHARS = 128
export const MAX_AVATAR_EMOJI_CHARS = 16
export const MAX_AVATAR_DATA_URI_CHARS = 220 * 1024
export const AVATAR_KEY_PATTERN = /^[A-Za-z0-9:._-]+$/
export const AVATAR_BG_PATTERN = /^#[0-9a-fA-F]{6}$/
export const AVATAR_DATA_URI_PATTERN = /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+$/
export const AVATAR_EMOJI_PATTERN = /^[^\u0000-\u001f\u007f]*$/

export function isAvatarKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_AVATAR_KEY_CHARS &&
    AVATAR_KEY_PATTERN.test(value)
  )
}

export function isAvatarBg(value: unknown): value is string {
  return typeof value === 'string' && AVATAR_BG_PATTERN.test(value)
}

export function isAvatarEmoji(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_AVATAR_EMOJI_CHARS &&
    AVATAR_EMOJI_PATTERN.test(value)
  )
}

/** Accepts only base64 PNG/WebP data URIs within the protocol's size cap. */
export function isAvatarDataUri(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_AVATAR_DATA_URI_CHARS &&
    AVATAR_DATA_URI_PATTERN.test(value)
  )
}

export function isIslandPosition(value: unknown): value is IslandPosition {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const x = record.x
  const y = record.y
  return (
    typeof x === 'number' &&
    typeof y === 'number' &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= -100000 &&
    x <= 100000 &&
    y >= -100000 &&
    y <= 100000
  )
}

export const MIN_ISLAND_SCALE = 0.6
export const DEFAULT_ISLAND_SCALE = 0.8
export const MAX_ISLAND_SCALE = 1.3

export const ISLAND_STATES: readonly AgentState[] = [
  'working',
  'blocked',
  'waiting',
  'done',
  'failed'
]

export const HELPER_PHASES: readonly HelperPhase[] = [
  'idle',
  'downloading',
  'verifying',
  'ready',
  'starting',
  'running',
  'stopped',
  'error'
]

export const VISIBILITY_MODES: readonly VisibilityMode[] = [
  'when-minimized',
  'when-unfocused',
  'always'
]

export const DOCK_EDGES: readonly DockEdge[] = ['left', 'right', 'top', 'bottom']

export const SORT_MODES: readonly SortMode[] = ['status-recent', 'unread-first', 'recent']
export const DEFAULT_SORT_MODE: SortMode = 'status-recent'

export const CAPSULE_HISTORY_WINDOWS: readonly CapsuleHistoryWindow[] = ['24h', '7d', 'all']
export const DEFAULT_CAPSULE_HISTORY_WINDOW: CapsuleHistoryWindow = '24h'

/** Milliseconds for each capsule history window; `all` never filters. */
export const CAPSULE_HISTORY_WINDOW_MS: Readonly<Record<CapsuleHistoryWindow, number>> = {
  '24h': 86_400_000,
  '7d': 604_800_000,
  all: Number.POSITIVE_INFINITY
}

export const HELPER_PLATFORMS: readonly HelperPlatform[] = [
  'win32-x64',
  'darwin-arm64',
  'darwin-x64'
]
