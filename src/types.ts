// Shared, plain-JSON data types used by the worker, the helper NDJSON
// protocol, the panel contract and the tests. No Node or DOM APIs live here.

/** Unified state machine shared by terminal agents and Orca Bot entries. */
export type AgentState = 'working' | 'blocked' | 'waiting' | 'done' | 'failed'

/** Where the floating island docks on screen. */
export type DockEdge = 'left' | 'right' | 'top'

/** When the floating island is shown while the helper is running. */
export type VisibilityMode = 'when-minimized' | 'when-unfocused' | 'always'

/** Color scheme shared by the Orca panel and the floating-island helper. */
export type ThemeMode = 'light' | 'dark'

/** Release platforms the helper is built for (Phase 2/3). */
export type HelperPlatform = 'win32-x64' | 'darwin-arm64' | 'darwin-x64'

/** Where an item was observed. */
export type ItemKind = 'agent' | 'bot'
export type ItemSource = 'terminal' | 'bot_item' | 'bot_chat'

/** A jump target the worker can execute (whether the click came from the
 *  helper, the panel, or a test). */
export type JumpTarget =
  | { type: 'terminal'; workspaceId?: string; terminalId: string }
  | { type: 'workspace'; workspaceId: string }
  | { type: 'bot_chat'; bot: string; chatId: string }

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
  itemNumber?: number
}

export interface IslandCounts {
  working: number
  blocked: number
  waiting: number
  done: number
  failed: number
  /** done + failed entries whose unread flag is set. */
  unreadDone: number
  /** blocked + waiting entries, plus Bot `Needs you` (which map to blocked). */
  needsYou: number
  total: number
}

export interface IslandSettings {
  visibility: VisibilityMode
  dockEdge: DockEdge
  enableBotMonitor: boolean
  enableNotifications: boolean
  helperBinaryPath: string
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
}

export interface BotMonitorView {
  enabled: boolean
  ok: boolean
  bots: number
  needsYou: number
  items: number
  lastPolledAt: number | null
  lastError: string | null
  pollIntervalMs: number
  throttled: boolean
}

export interface IslandStateView {
  generatedAt: number
  settings: IslandSettings
  islandVisible: boolean
  counts: IslandCounts
  items: IslandItemView[]
  helper: HelperStatusView
  botMonitor: BotMonitorView
  /** True when the floating island helper is not running; the plugin still
   *  works through the status bar, panel and notifications. */
  degraded: boolean
  degradedReason: string | null
  protocolVersion: number
  platform: HelperPlatform | null
  helperVersion: string
}

/** Response shape every panel mutation returns. */
export interface IslandActionResult {
  ok: boolean
  error?: string
  state: IslandStateView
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

export const DOCK_EDGES: readonly DockEdge[] = ['left', 'right', 'top']

export const HELPER_PLATFORMS: readonly HelperPlatform[] = [
  'win32-x64',
  'darwin-arm64',
  'darwin-x64'
]
