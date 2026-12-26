// Agent Island worker <-> helper NDJSON protocol (v1).
//
// Transport: the helper is spawned as a child process with `stdio: 'pipe'`.
// Every message is ONE line of UTF-8 JSON ending in `\n` (LF), written by the
// worker to the helper's stdin and by the helper to its stdout. Nothing opens
// a TCP/HTTP port, so there is no firewall prompt; when the worker exits, the
// helper's stdin reaches EOF and the helper exits on its own.
//
// Direction names below are from the plugin's point of view:
//   * WorkerToHelperMessage: sent by the Orca plugin worker on helper stdin.
//   * HelperToWorkerMessage: sent by the Rust helper on its stdout.
// stderr is reserved for the helper's own diagnostic text and is never parsed
// as protocol data.
//
// Decoding rules (implemented in `NdjsonDecoder` and mirrored in Rust):
//   * A partial chunk is buffered until its `\n`; one chunk may carry several
//     lines, and one line may arrive across several chunks.
//   * A trailing `\r` before `\n` is stripped, so CRLF peers still work.
//   * Blank lines are ignored silently.
//   * A line over `maxLineBytes` (default 256 KiB) is dropped, and bytes are
//     discarded until the next `\n`; decoding resumes on the following line.
//   * Invalid JSON, a non-object, an unknown `type`, or a payload whose fields
//     fail validation is dropped; the decoder reports it through `onDrop` and
//     keeps decoding. A malformed or unknown line never crashes either side.
//   * Unknown extra fields on a known message type are ignored (forward
//     compatibility).
//
// See docs/protocol.md for the field-by-field contract for the Phase 2 Rust
// helper.

import { StringDecoder } from 'node:string_decoder'
import {
  DOCK_EDGES,
  HELPER_PLATFORMS,
  ISLAND_STATES,
  MAX_ISLAND_SCALE,
  MIN_ISLAND_SCALE,
  VISIBILITY_MODES,
  isAvatarBg,
  isAvatarDataUri,
  isAvatarEmoji,
  isAvatarKey,
  isIslandPosition,
  isUiLanguage,
  type AgentState,
  type DockEdge,
  type HelperPlatform,
  type IslandCounts,
  type IslandItemView,
  type IslandPosition,
  type JumpTarget,
  type UiLanguage,
  type VisibilityMode
} from './types'

export const PROTOCOL_VERSION = 1
export const MAX_LINE_BYTES = 256 * 1024
export const MAX_SNAPSHOT_ITEMS = 200

// ---------------------------------------------------------------------------
// Worker -> Helper messages
// ---------------------------------------------------------------------------

/** Full state snapshot for the island's capsule and hover card. */
export interface SnapshotMessage {
  type: 'snapshot'
  /** Monotonic per-worker sequence number; the helper ignores older snapshots. */
  seq: number
  generatedAt: number
  counts: IslandCounts
  items: IslandItemView[]
}

/** How the helper should present and position itself. */
export interface ConfigMessage {
  type: 'config'
  revision: number
  /** Master switch: when false the helper hides its window (if `visibleMode`
   *  applies only while Orca is hidden/unfocused, the helper still decides
   *  using `orca_visibility_changed` events). */
  visible: boolean
  visibility: VisibilityMode
  dockEdge: DockEdge
  monitorBot: boolean
  locale: 'zh-CN'
  /** Optional UI language for the helper webview; absent/old workers default to
   *  zh-CN and older helpers ignore the unknown field. */
  language?: UiLanguage
  /** Free-drag capsule anchor; null/absent means dock-edge centered. */
  position?: IslandPosition | null
  /** Floating-island display scale, 0.6..1.3 (default 0.8). */
  scale?: number
}

/** Raster avatar payload keyed by `avatarKey` (PNG/WebP data URI only). */
export interface AvatarMessage {
  type: 'avatar'
  key: string
  dataUri: string
}

/** Theme hint so the helper can match Orca light/dark accents. */
export interface ThemeMessage {
  type: 'theme'
  mode: 'light' | 'dark'
}

/** Ask the helper to quit. The helper must exit promptly (within ~500 ms). */
export interface ShutdownMessage {
  type: 'shutdown'
  reason?: string
}

export type WorkerToHelperMessage =
  | SnapshotMessage
  | ConfigMessage
  | AvatarMessage
  | ThemeMessage
  | ShutdownMessage

export type WorkerToHelperType = WorkerToHelperMessage['type']

// ---------------------------------------------------------------------------
// Helper -> Worker messages
// ---------------------------------------------------------------------------

/** The person clicked a terminal item. */
export interface FocusTerminalMessage {
  type: 'focus_terminal'
  itemId?: string
  workspaceId?: string
  terminalId: string
}

/** The person clicked a workspace item. */
export interface FocusWorkspaceMessage {
  type: 'focus_workspace'
  itemId?: string
  workspaceId: string
}

/** The person clicked a Bot item or Needs you item. */
export interface OpenBotChatMessage {
  type: 'open_bot_chat'
  itemId?: string
  bot: string
  chatId?: string
}

/** Dismiss the unread mark of one finished item, or all of them. */
export interface DismissDoneMessage {
  type: 'dismiss_done'
  itemId?: string
  all?: boolean
}

/** The person dragged the island to another edge. */
export interface DockMovedMessage {
  type: 'dock_moved'
  edge: DockEdge
  x?: number
  y?: number
}

/** The helper's OS hooks observed Orca minimize / restore / focus changes. */
export interface OrcaVisibilityChangedMessage {
  type: 'orca_visibility_changed'
  orcaVisible: boolean
  orcaFocused: boolean
  islandVisible?: boolean
  reason?: string
}

/** First message after the helper started; the worker waits for it before
 *  treating the helper as running. */
export interface ReadyMessage {
  type: 'ready'
  protocol: typeof PROTOCOL_VERSION
  helperVersion: string
  platform: HelperPlatform
  capabilities?: string[]
}

/** The helper hit a problem. `fatal: true` means it is exiting and the worker
 *  should classify the failure and offer recovery guidance. */
export interface HelperErrorMessage {
  type: 'error'
  code: string
  message: string
  fatal?: boolean
  itemId?: string
}

export type HelperToWorkerMessage =
  | FocusTerminalMessage
  | FocusWorkspaceMessage
  | OpenBotChatMessage
  | DismissDoneMessage
  | DockMovedMessage
  | OrcaVisibilityChangedMessage
  | ReadyMessage
  | HelperErrorMessage

export type HelperToWorkerType = HelperToWorkerMessage['type']

export const WORKER_TO_HELPER_TYPES: readonly WorkerToHelperType[] = [
  'snapshot',
  'config',
  'avatar',
  'theme',
  'shutdown'
]

export const HELPER_TO_WORKER_TYPES: readonly HelperToWorkerType[] = [
  'focus_terminal',
  'focus_workspace',
  'open_bot_chat',
  'dismiss_done',
  'dock_moved',
  'orca_visibility_changed',
  'ready',
  'error'
]

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

type Rec = Record<string, unknown>

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown, min = 0, max = 2048): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max
}

function isOptionalText(value: unknown, max = 2048): value is string | undefined {
  return value === undefined || isText(value, 0, max)
}

const CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

function hasControlChars(value: string): boolean {
  return CONTROL_CHARS_PATTERN.test(value)
}

/** Non-empty, bounded text without control characters (mirrors the worker's
 *  jump-target validation for IDs crossing the protocol boundary). */
function isBoundedSafeText(value: unknown, max: number): value is string {
  return isText(value, 1, max) && value.trim() !== '' && !hasControlChars(value)
}

/** Chat ids are positional CLI arguments; reject values that look like flags. */
function isSafeChatId(value: unknown, max = 512): value is string {
  return isBoundedSafeText(value, max) && !value.trim().startsWith('-')
}

/** Mirrors `isValidEnvironmentSelector` (allowlist) without pulling Node-only
 *  CLI code into the panel/helper bundle: 1..128 chars from `A-Za-z0-9._:@+-`
 *  and the first character must not be `-`. */
function isEnvironmentSelector(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 128 &&
    !value.startsWith('-') &&
    !/[^A-Za-z0-9._:@+-]/.test(value)
  )
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonNegativeInt(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean'
}

function isAgentState(value: unknown): value is AgentState {
  return typeof value === 'string' && (ISLAND_STATES as readonly string[]).includes(value)
}

function isDockEdge(value: unknown): value is DockEdge {
  return typeof value === 'string' && (DOCK_EDGES as readonly string[]).includes(value)
}

function isVisibilityMode(value: unknown): value is VisibilityMode {
  return typeof value === 'string' && (VISIBILITY_MODES as readonly string[]).includes(value)
}

function isHelperPlatform(value: unknown): value is HelperPlatform {
  return typeof value === 'string' && (HELPER_PLATFORMS as readonly string[]).includes(value)
}

function isJumpTarget(value: unknown): value is JumpTarget {
  if (!isRecord(value)) return false
  if (value.environment !== undefined && !isEnvironmentSelector(value.environment)) return false
  if (value.type === 'terminal') {
    return (
      isText(value.terminalId, 1, 512) &&
      (value.workspaceId === undefined || isText(value.workspaceId, 1, 512))
    )
  }
  if (value.type === 'workspace') {
    return isText(value.workspaceId, 1, 512)
  }
  if (value.type === 'bot_chat') {
    if (!isBoundedSafeText(value.bot, 256)) return false
    const remote = value.environment !== undefined
    if (value.chatId !== undefined && !isSafeChatId(value.chatId)) return false
    if (!remote && value.chatId === undefined) return false
    if (value.botId !== undefined && !isBoundedSafeText(value.botId, 256)) return false
    if (value.environmentId !== undefined && !isBoundedSafeText(value.environmentId, 256)) {
      return false
    }
    if (value.workspaceId !== undefined && !isBoundedSafeText(value.workspaceId, 512)) return false
    return true
  }
  return false
}

function isIslandItem(value: unknown): value is IslandItemView {
  if (!isRecord(value)) return false
  if (!isText(value.id, 1, 512) || !isText(value.title, 0, 2000)) return false
  if (value.kind !== 'agent' && value.kind !== 'bot') return false
  if (value.source !== 'terminal' && value.source !== 'bot_item' && value.source !== 'bot_chat') {
    return false
  }
  if (!isAgentState(value.state) || !isBoolean(value.unread)) return false
  if (!isFiniteNumber(value.startedAt) || !isFiniteNumber(value.updatedAt)) return false
  if (!isFiniteNumber(value.elapsedMs)) return false
  if (!isOptionalText(value.subtitle, 2000)) return false
  if (!isOptionalText(value.agent, 256)) return false
  if (!isOptionalText(value.workspaceId, 512)) return false
  if (!isOptionalText(value.workspaceName, 512)) return false
  if (!isOptionalText(value.terminalId, 512)) return false
  if (!isOptionalText(value.sessionId, 512)) return false
  if (value.tokens !== undefined && !isFiniteNumber(value.tokens)) return false
  if (value.messageCount !== undefined && !isFiniteNumber(value.messageCount)) return false
  if (value.finishedAt !== undefined && !isFiniteNumber(value.finishedAt)) return false
  if (value.target !== undefined && !isJumpTarget(value.target)) return false
  if (!isOptionalText(value.question, 4000)) return false
  if (!isOptionalText(value.botName, 256)) return false
  if (value.itemNumber !== undefined && !isFiniteNumber(value.itemNumber)) return false
  if (!isOptionalText(value.hostLabel, 256)) return false
  if (value.avatarKey !== undefined && !isAvatarKey(value.avatarKey)) return false
  if (value.avatarBg !== undefined && !isAvatarBg(value.avatarBg)) return false
  if (value.avatarEmoji !== undefined && !isAvatarEmoji(value.avatarEmoji)) return false
  return true
}

function isIslandCounts(value: unknown): value is IslandCounts {
  if (!isRecord(value)) return false
  for (const key of ['working', 'blocked', 'waiting', 'done', 'failed', 'unreadDone', 'needsYou', 'total']) {
    if (!isNonNegativeInt(value[key])) return false
  }
  return true
}

function parseWorkerToHelper(value: Rec): WorkerToHelperMessage | null {
  switch (value.type) {
    case 'snapshot': {
      if (!isNonNegativeInt(value.seq) || !isFiniteNumber(value.generatedAt)) return null
      if (!isIslandCounts(value.counts)) return null
      if (!Array.isArray(value.items) || value.items.length > MAX_SNAPSHOT_ITEMS) return null
      if (!value.items.every(isIslandItem)) return null
      return {
        type: 'snapshot',
        seq: value.seq,
        generatedAt: value.generatedAt,
        counts: value.counts,
        items: value.items as IslandItemView[]
      }
    }
    case 'config': {
      if (!isNonNegativeInt(value.revision) || !isBoolean(value.visible)) return null
      if (!isVisibilityMode(value.visibility) || !isDockEdge(value.dockEdge)) return null
      if (!isBoolean(value.monitorBot) || value.locale !== 'zh-CN') return null
      if (
        value.position !== undefined &&
        value.position !== null &&
        !isIslandPosition(value.position)
      ) {
        return null
      }
      if (
        value.scale !== undefined &&
        !(
          typeof value.scale === 'number' &&
          Number.isFinite(value.scale) &&
          value.scale >= MIN_ISLAND_SCALE &&
          value.scale <= MAX_ISLAND_SCALE
        )
      ) {
        return null
      }
      const message: ConfigMessage = {
        type: 'config',
        revision: value.revision,
        visible: value.visible,
        visibility: value.visibility,
        dockEdge: value.dockEdge,
        monitorBot: value.monitorBot,
        locale: 'zh-CN'
      }
      if (value.language !== undefined) {
        // Unknown/illegal language values safely fall back to zh-CN.
        message.language = isUiLanguage(value.language) ? value.language : 'zh-CN'
      }
      if (value.position !== undefined) {
        message.position =
          value.position === null
            ? null
            : { x: (value.position as IslandPosition).x, y: (value.position as IslandPosition).y }
      }
      if (value.scale !== undefined) message.scale = value.scale
      return message
    }
    case 'avatar': {
      if (!isAvatarKey(value.key) || !isAvatarDataUri(value.dataUri)) return null
      return { type: 'avatar', key: value.key, dataUri: value.dataUri }
    }
    case 'theme': {
      if (value.mode !== 'light' && value.mode !== 'dark') return null
      return { type: 'theme', mode: value.mode }
    }
    case 'shutdown': {
      if (!isOptionalText(value.reason, 500)) return null
      return value.reason === undefined
        ? { type: 'shutdown' }
        : { type: 'shutdown', reason: value.reason }
    }
    default:
      return null
  }
}

function parseHelperToWorker(value: Rec): HelperToWorkerMessage | null {
  switch (value.type) {
    case 'focus_terminal': {
      if (!isText(value.terminalId, 1, 512)) return null
      if (!isOptionalText(value.workspaceId, 512)) return null
      if (value.workspaceId === '') return null
      if (!isOptionalText(value.itemId, 512)) return null
      if (value.itemId === '') return null
      const message: FocusTerminalMessage = { type: 'focus_terminal', terminalId: value.terminalId }
      if (value.workspaceId !== undefined) message.workspaceId = value.workspaceId
      if (value.itemId !== undefined) message.itemId = value.itemId
      return message
    }
    case 'focus_workspace': {
      if (!isText(value.workspaceId, 1, 512)) return null
      if (!isOptionalText(value.itemId, 512) || value.itemId === '') return null
      const message: FocusWorkspaceMessage = { type: 'focus_workspace', workspaceId: value.workspaceId }
      if (value.itemId !== undefined) message.itemId = value.itemId
      return message
    }
    case 'open_bot_chat': {
      if (!isBoundedSafeText(value.bot, 256)) return null
      if (value.itemId !== undefined && !isBoundedSafeText(value.itemId, 512)) return null
      if (value.chatId !== undefined && !isSafeChatId(value.chatId)) return null
      // A chat-less command is only meaningful for an existing item (used to
      // focus a remote Bot window); an item-less command still needs a chat.
      if (value.chatId === undefined && value.itemId === undefined) return null
      const message: OpenBotChatMessage = { type: 'open_bot_chat', bot: value.bot }
      if (value.itemId !== undefined) message.itemId = value.itemId
      if (value.chatId !== undefined) message.chatId = value.chatId
      return message
    }
    case 'dismiss_done': {
      if (value.itemId !== undefined && !isText(value.itemId, 1, 512)) return null
      if (value.all !== undefined && !isBoolean(value.all)) return null
      if (value.itemId === undefined && value.all !== true) return null
      const message: DismissDoneMessage = { type: 'dismiss_done' }
      if (value.itemId !== undefined) message.itemId = value.itemId
      if (value.all === true) message.all = true
      return message
    }
    case 'dock_moved': {
      if (!isDockEdge(value.edge)) return null
      if (value.x !== undefined && !isFiniteNumber(value.x)) return null
      if (value.y !== undefined && !isFiniteNumber(value.y)) return null
      const message: DockMovedMessage = { type: 'dock_moved', edge: value.edge }
      if (value.x !== undefined) message.x = value.x
      if (value.y !== undefined) message.y = value.y
      return message
    }
    case 'orca_visibility_changed': {
      if (!isBoolean(value.orcaVisible) || !isBoolean(value.orcaFocused)) return null
      if (value.islandVisible !== undefined && !isBoolean(value.islandVisible)) return null
      if (!isOptionalText(value.reason, 200)) return null
      const message: OrcaVisibilityChangedMessage = {
        type: 'orca_visibility_changed',
        orcaVisible: value.orcaVisible,
        orcaFocused: value.orcaFocused
      }
      if (value.islandVisible !== undefined) message.islandVisible = value.islandVisible
      if (value.reason !== undefined) message.reason = value.reason
      return message
    }
    case 'ready': {
      if (value.protocol !== PROTOCOL_VERSION) return null
      if (!isText(value.helperVersion, 1, 64) || !isHelperPlatform(value.platform)) return null
      if (value.capabilities !== undefined) {
        if (
          !Array.isArray(value.capabilities) ||
          value.capabilities.length > 32 ||
          !value.capabilities.every((entry) => isText(entry, 1, 64))
        ) {
          return null
        }
      }
      const message: ReadyMessage = {
        type: 'ready',
        protocol: PROTOCOL_VERSION,
        helperVersion: value.helperVersion,
        platform: value.platform
      }
      if (value.capabilities !== undefined) {
        message.capabilities = value.capabilities as string[]
      }
      return message
    }
    case 'error': {
      if (!isText(value.code, 1, 128) || !isText(value.message, 0, 1000)) return null
      if (value.fatal !== undefined && !isBoolean(value.fatal)) return null
      if (!isOptionalText(value.itemId, 512)) return null
      const message: HelperErrorMessage = {
        type: 'error',
        code: value.code,
        message: value.message
      }
      if (value.fatal !== undefined) message.fatal = value.fatal
      if (value.itemId !== undefined) message.itemId = value.itemId
      return message
    }
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Line encode / decode
// ---------------------------------------------------------------------------

export type DecodeFailureReason =
  | 'empty'
  | 'too_long'
  | 'invalid_json'
  | 'unknown_type'
  | 'invalid_payload'

export type DecodeResult<T> =
  | { ok: true; message: T }
  | { ok: false; reason: DecodeFailureReason; detail?: string }

export class ProtocolError extends Error {
  constructor(
    readonly code: 'line_too_long' | 'invalid_message' | 'encode_failed',
    message: string
  ) {
    super(message)
    this.name = 'ProtocolError'
  }
}

function decodeLine<T>(
  line: string,
  direction: 'worker' | 'helper',
  maxLineBytes: number
): DecodeResult<T> {
  if (line.endsWith('\r')) line = line.slice(0, -1)
  if (line.trim() === '') return { ok: false, reason: 'empty' }
  if (Buffer.byteLength(line, 'utf8') > maxLineBytes) {
    return { ok: false, reason: 'too_long', detail: `line exceeds ${maxLineBytes} bytes` }
  }
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return { ok: false, reason: 'invalid_json' }
  }
  if (!isRecord(value)) {
    return { ok: false, reason: 'invalid_payload', detail: 'message must be a JSON object' }
  }
  if (!isText(value.type, 1, 64)) {
    return { ok: false, reason: 'invalid_payload', detail: 'message.type must be a string' }
  }
  const known =
    direction === 'worker'
      ? (WORKER_TO_HELPER_TYPES as readonly string[]).includes(value.type)
      : (HELPER_TO_WORKER_TYPES as readonly string[]).includes(value.type)
  if (!known) {
    return { ok: false, reason: 'unknown_type', detail: `unknown type: ${value.type}` }
  }
  const parsed =
    direction === 'worker' ? parseWorkerToHelper(value) : parseHelperToWorker(value)
  if (!parsed) {
    return { ok: false, reason: 'invalid_payload', detail: `invalid payload for ${value.type}` }
  }
  return { ok: true, message: parsed as T }
}

/** Decode one line written by the worker (helper side / tests). */
export function decodeWorkerLine(
  line: string,
  options: { maxLineBytes?: number } = {}
): DecodeResult<WorkerToHelperMessage> {
  return decodeLine<WorkerToHelperMessage>(line, 'worker', options.maxLineBytes ?? MAX_LINE_BYTES)
}

/** Decode one line written by the helper (worker side / tests). */
export function decodeHelperLine(
  line: string,
  options: { maxLineBytes?: number } = {}
): DecodeResult<HelperToWorkerMessage> {
  return decodeLine<HelperToWorkerMessage>(line, 'helper', options.maxLineBytes ?? MAX_LINE_BYTES)
}

function encodeChecked<T>(
  message: T,
  validate: (value: Rec) => T | null,
  type: string
): string {
  if (!isRecord(message) || validate(message) === null) {
    throw new ProtocolError('invalid_message', `refusing to encode an invalid ${type} message`)
  }
  let json: string
  try {
    json = JSON.stringify(message)
  } catch (error) {
    throw new ProtocolError('encode_failed', `could not encode ${type}: ${String(error)}`)
  }
  if (json.includes('\n') || json.includes('\r')) {
    throw new ProtocolError('encode_failed', 'encoded message must be a single line')
  }
  if (Buffer.byteLength(json, 'utf8') > MAX_LINE_BYTES) {
    throw new ProtocolError('line_too_long', `${type} message exceeds ${MAX_LINE_BYTES} bytes`)
  }
  return `${json}\n`
}

/** Encode a worker -> helper message as one JSON line ending in `\n`. */
export function encodeWorkerMessage(message: WorkerToHelperMessage): string {
  if (
    message.type === 'config' &&
    message.language !== undefined &&
    !isUiLanguage(message.language)
  ) {
    throw new ProtocolError('invalid_message', 'refusing to encode an invalid config message')
  }
  return encodeChecked(message, parseWorkerToHelper, message.type)
}

/** Encode a helper -> worker message as one JSON line ending in `\n`. */
export function encodeHelperMessage(message: HelperToWorkerMessage): string {
  return encodeChecked(message, parseHelperToWorker, message.type)
}

// ---------------------------------------------------------------------------
// Streaming NDJSON decoder (chunk-safe: handles split and glued lines)
// ---------------------------------------------------------------------------

export interface DecodeDrop {
  reason: DecodeFailureReason
  detail?: string
}

export interface NdjsonDecoderOptions<T> {
  /** Per-line byte cap; defaults to MAX_LINE_BYTES. */
  maxLineBytes?: number
  decode: (line: string, options: { maxLineBytes: number }) => DecodeResult<T>
  onMessage: (message: T) => void
  /** Called for every dropped non-blank line. Never throws into the stream. */
  onDrop?: (drop: DecodeDrop) => void
}

/**
 * Incremental NDJSON decoder. Feed it string chunks or raw UTF-8 bytes; it
 * emits complete lines through `onMessage` and never throws on bad input.
 */
export class NdjsonDecoder<T> {
  private readonly maxLineBytes: number
  private readonly decode: NdjsonDecoderOptions<T>['decode']
  private readonly onMessage: NdjsonDecoderOptions<T>['onMessage']
  private readonly onDrop: NdjsonDecoderOptions<T>['onDrop']
  private stringDecoder: StringDecoder | null = null
  private buffer = ''
  private discarding = false

  constructor(options: NdjsonDecoderOptions<T>) {
    this.maxLineBytes = options.maxLineBytes ?? MAX_LINE_BYTES
    this.decode = options.decode
    this.onMessage = options.onMessage
    this.onDrop = options.onDrop
  }

  /** Feed one chunk: a decoded string or raw bytes (UTF-8, may split a char). */
  push(chunk: string | Uint8Array): void {
    const text =
      typeof chunk === 'string'
        ? chunk
        : (this.stringDecoder ??= new StringDecoder('utf8')).write(Buffer.from(chunk))
    this.consume(text)
  }

  /** Flush the streaming decoder and any final line that had no trailing `\n`. */
  end(): void {
    if (this.stringDecoder) {
      const rest = this.stringDecoder.end()
      this.stringDecoder = null
      if (rest) this.consume(rest)
    }
    if (this.buffer.length > 0) {
      const line = this.buffer
      this.buffer = ''
      if (this.discarding) {
        this.discarding = false
      } else {
        this.processLine(line)
      }
    }
    this.discarding = false
  }

  /** Drop any buffered partial line and start over. */
  reset(): void {
    this.stringDecoder = null
    this.buffer = ''
    this.discarding = false
  }

  private consume(text: string): void {
    this.buffer += text
    let searchFrom = 0
    for (;;) {
      const newline = this.buffer.indexOf('\n', searchFrom)
      if (newline === -1) break
      const line = this.buffer.slice(0, newline)
      this.buffer = this.buffer.slice(newline + 1)
      searchFrom = 0
      if (this.discarding) {
        this.discarding = false
        continue
      }
      this.processLine(line)
    }
    // No newline yet: if the pending line already exceeds the cap, drop it now
    // instead of buffering without bound, and discard the rest until `\n`.
    if (!this.discarding && Buffer.byteLength(this.buffer, 'utf8') > this.maxLineBytes) {
      this.buffer = ''
      this.discarding = true
      this.reportDrop({ reason: 'too_long', detail: `line exceeds ${this.maxLineBytes} bytes` })
    }
  }

  private processLine(raw: string): void {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (line.trim() === '') return
    const result = this.decode(line, { maxLineBytes: this.maxLineBytes })
    if (result.ok) {
      this.onMessage(result.message)
    } else if (result.reason !== 'empty') {
      this.reportDrop(
        result.detail === undefined
          ? { reason: result.reason }
          : { reason: result.reason, detail: result.detail }
      )
    }
  }

  private reportDrop(drop: DecodeDrop): void {
    try {
      this.onDrop?.(drop)
    } catch {
      // A listener error must never break decoding.
    }
  }
}

export function createWorkerMessageDecoder(
  options: Omit<NdjsonDecoderOptions<WorkerToHelperMessage>, 'decode'>
): NdjsonDecoder<WorkerToHelperMessage> {
  return new NdjsonDecoder({ ...options, decode: decodeWorkerLine })
}

export function createHelperMessageDecoder(
  options: Omit<NdjsonDecoderOptions<HelperToWorkerMessage>, 'decode'>
): NdjsonDecoder<HelperToWorkerMessage> {
  return new NdjsonDecoder({ ...options, decode: decodeHelperLine })
}

/** Truncates a string to at most `max` UTF-16 code units without splitting a
 *  surrogate pair, for values lifted from CLI output or session titles. */
export function clipText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (normalized.length <= max) return normalized
  let end = max - 1
  const code = normalized.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return `${normalized.slice(0, Math.max(0, end))}…`
}

// ---------------------------------------------------------------------------
// Snapshot UTF-8 budget
// ---------------------------------------------------------------------------

export interface SnapshotBudgetOptions {
  /** Whole-line byte limit including the terminating LF; defaults to 256 KiB. */
  maxLineBytes?: number
  /** Maximum number of items to keep; defaults to MAX_SNAPSHOT_ITEMS. */
  maxItems?: number
}

function jsonByteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

/** UTF-16-safe truncation that preserves the original characters (including
 *  newlines/control chars) and never splits a surrogate pair. */
function clipRawText(value: unknown, max: number): string {
  if (typeof value !== 'string' || max <= 0) return ''
  if (value.length <= max) return value
  let end = max - 1
  const code = value.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return `${value.slice(0, Math.max(0, end))}…`
}

/** Clips a snapshot target id and drops values with control characters. */
function cleanSnapshotTargetId(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const clipped = clipRawText(value, max)
  if (!clipped.trim() || hasControlChars(clipped)) return undefined
  return clipped
}

/** Same as `cleanSnapshotTargetId`, also rejecting flag-like chat ids. */
function cleanSnapshotChatId(value: unknown, max: number): string | undefined {
  const id = cleanSnapshotTargetId(value, max)
  return id && !id.trim().startsWith('-') ? id : undefined
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function sanitizeSnapshotTarget(target: JumpTarget | undefined): JumpTarget | undefined {
  if (!target || typeof target !== 'object') return undefined
  const environment =
    target.environment !== undefined && isEnvironmentSelector(target.environment)
      ? target.environment
      : undefined
  const withEnvironment = <T extends JumpTarget>(next: T): T =>
    environment ? ({ ...next, environment } as T) : next
  if (target.type === 'terminal') {
    const terminalId = clipRawText(target.terminalId ?? '', 512)
    if (!terminalId.trim()) return undefined
    const workspaceId = target.workspaceId === undefined ? undefined : clipRawText(target.workspaceId, 512)
    if (workspaceId !== undefined) {
      return workspaceId.trim()
        ? withEnvironment({ type: 'terminal', terminalId, workspaceId })
        : withEnvironment({ type: 'terminal', terminalId })
    }
    return withEnvironment({ type: 'terminal', terminalId })
  }
  if (target.type === 'workspace') {
    const workspaceId = clipRawText(target.workspaceId ?? '', 512)
    return workspaceId.trim()
      ? withEnvironment({ type: 'workspace', workspaceId })
      : undefined
  }
  if (target.type === 'bot_chat') {
    const bot = cleanSnapshotTargetId(target.bot, 256)
    if (!bot) return undefined
    const chatId = cleanSnapshotChatId(target.chatId, 512) ?? ''
    if (!environment && !chatId.trim()) return undefined
    const botId = cleanSnapshotTargetId(target.botId, 256) ?? ''
    const environmentId = cleanSnapshotTargetId(target.environmentId, 256) ?? ''
    const workspaceId = cleanSnapshotTargetId(target.workspaceId, 512) ?? ''
    return withEnvironment({
      type: 'bot_chat',
      bot,
      ...(chatId.trim() ? { chatId } : {}),
      ...(botId.trim() ? { botId } : {}),
      ...(environmentId.trim() ? { environmentId } : {}),
      ...(workspaceId.trim() ? { workspaceId } : {})
    })
  }
  return undefined
}

function sanitizeSnapshotItem(item: IslandItemView): IslandItemView | null {
  if (!item || typeof item !== 'object') return null
  const kind = item.kind === 'agent' || item.kind === 'bot' ? item.kind : null
  const source =
    item.source === 'terminal' || item.source === 'bot_item' || item.source === 'bot_chat'
      ? item.source
      : null
  if (!kind || !source || !isAgentState(item.state)) return null
  const id = clipRawText(item.id, 512)
  if (!id.trim()) return null
  const out: IslandItemView = {
    id,
    kind,
    source,
    state: item.state,
    unread: item.unread === true,
    title: clipRawText(item.title, 2000),
    startedAt: finiteOr(item.startedAt, 0),
    updatedAt: finiteOr(item.updatedAt, 0),
    elapsedMs: finiteOr(item.elapsedMs, 0)
  }
  const optionalText = (
    key:
      | 'subtitle'
      | 'agent'
      | 'workspaceId'
      | 'workspaceName'
      | 'terminalId'
      | 'sessionId'
      | 'question'
      | 'botName'
      | 'hostLabel',
    max: number
  ): void => {
    const value = item[key]
    if (value !== undefined) out[key] = clipRawText(value, max)
  }
  optionalText('subtitle', 2000)
  optionalText('agent', 256)
  optionalText('workspaceId', 512)
  optionalText('workspaceName', 512)
  optionalText('terminalId', 512)
  optionalText('sessionId', 512)
  optionalText('question', 4000)
  optionalText('botName', 256)
  optionalText('hostLabel', 256)
  if (isAvatarKey(item.avatarKey)) out.avatarKey = item.avatarKey
  if (isAvatarBg(item.avatarBg)) out.avatarBg = item.avatarBg
  if (isAvatarEmoji(item.avatarEmoji)) out.avatarEmoji = item.avatarEmoji
  for (const key of ['tokens', 'messageCount', 'finishedAt', 'itemNumber'] as const) {
    const value = item[key]
    if (value !== undefined && typeof value === 'number' && Number.isFinite(value)) out[key] = value
  }
  const target = sanitizeSnapshotTarget(item.target)
  if (target) out.target = target
  return out
}

function sanitizeSnapshotCounts(counts: IslandCounts): IslandCounts {
  const source = (counts ?? {}) as Partial<Record<keyof IslandCounts, unknown>>
  const read = (key: keyof IslandCounts): number => {
    const value = source[key]
    return isNonNegativeInt(value) ? value : 0
  }
  return {
    working: read('working'),
    blocked: read('blocked'),
    waiting: read('waiting'),
    done: read('done'),
    failed: read('failed'),
    unreadDone: read('unreadDone'),
    needsYou: read('needsYou'),
    total: read('total')
  }
}

const TRIMMABLE_ITEM_FIELDS = ['question', 'subtitle', 'title'] as const

/** Shrinks `question`, then `subtitle`, then `title` by whole Unicode code
 *  points until the item's actual JSON-escaped UTF-8 bytes fit `budgetBytes`.
 *  Returns null when even the required fields cannot fit. */
function fitItemToJsonBudget(item: IslandItemView, budgetBytes: number): IslandItemView | null {
  if (jsonByteLength(item) <= budgetBytes) return item
  let candidate: IslandItemView = { ...item }
  for (const field of TRIMMABLE_ITEM_FIELDS) {
    if (jsonByteLength(candidate) <= budgetBytes) return candidate
    const value = candidate[field]
    if (typeof value !== 'string') continue
    if (field === 'title') {
      const emptyTrial: IslandItemView = { ...candidate, title: '' }
      if (jsonByteLength(emptyTrial) > budgetBytes) return null
    } else {
      const without: IslandItemView = { ...candidate }
      delete without[field]
      if (jsonByteLength(without) > budgetBytes) {
        // Removing this whole field still leaves too much; drop it and let
        // the following fields be trimmed too.
        delete candidate[field]
        continue
      }
    }
    const codePoints = Array.from(value)
    let lo = 0
    let hi = codePoints.length
    let best = field === 'title' ? 0 : -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const probe: IslandItemView = { ...candidate }
      ;(probe as unknown as Record<string, unknown>)[field] = codePoints.slice(0, mid).join('')
      if (jsonByteLength(probe) <= budgetBytes) {
        best = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    if (field === 'title') {
      candidate = { ...candidate, title: codePoints.slice(0, Math.max(0, best)).join('') }
    } else if (best <= 0) {
      delete candidate[field]
    } else {
      candidate = {
        ...candidate,
        [field]: codePoints.slice(0, best).join('')
      }
    }
  }
  return jsonByteLength(candidate) <= budgetBytes ? candidate : null
}

/**
 * Produces a protocol-valid snapshot whose encoded NDJSON line (including the
 * trailing LF) is guaranteed to fit the helper's line limit.
 *
 * The budget is measured with `JSON.stringify` + UTF-8 bytes, so multi-byte
 * Chinese text, astral emoji/surrogate pairs, quotes, backslashes and control
 * character escapes are all accounted for exactly. Long optional fields are
 * trimmed first (by code point, never splitting surrogate pairs); if the frame
 * still does not fit, lower-priority tail items are dropped. `seq` and
 * `generatedAt` are preserved so the helper can still reject stale snapshots.
 */
export function fitSnapshotMessage(
  snapshot: SnapshotMessage,
  options: SnapshotBudgetOptions = {}
): SnapshotMessage {
  const maxLineBytes =
    typeof options.maxLineBytes === 'number' && Number.isFinite(options.maxLineBytes)
      ? Math.max(0, Math.floor(options.maxLineBytes))
      : MAX_LINE_BYTES
  const maxItems =
    typeof options.maxItems === 'number' && Number.isFinite(options.maxItems)
      ? Math.min(MAX_SNAPSHOT_ITEMS, Math.max(0, Math.floor(options.maxItems)))
      : MAX_SNAPSHOT_ITEMS
  // encodeWorkerMessage appends `\n`; keep the whole line within the limit.
  const jsonBudget = Math.max(0, maxLineBytes - 1)
  const seq = isNonNegativeInt(snapshot.seq) ? snapshot.seq : 0
  const generatedAt = finiteOr(snapshot.generatedAt, 0)
  const counts = sanitizeSnapshotCounts(snapshot.counts)
  const base = {
    type: 'snapshot' as const,
    seq,
    generatedAt,
    counts,
    items: [] as IslandItemView[]
  }
  const baseBytes = jsonByteLength(base)
  if (baseBytes > jsonBudget) {
    const empty = {
      type: 'snapshot' as const,
      seq,
      generatedAt,
      counts: sanitizeSnapshotCounts({} as IslandCounts),
      items: [] as IslandItemView[]
    }
    return validateBoundedSnapshot(empty, jsonBudget) ?? empty
  }

  const fitted: IslandItemView[] = []
  let usedBytes = baseBytes
  const rawItems = Array.isArray(snapshot.items) ? snapshot.items : []
  for (const rawItem of rawItems.slice(0, maxItems)) {
    const item = sanitizeSnapshotItem(rawItem)
    if (!item) continue
    const separator = fitted.length > 0 ? 1 : 0
    const fullBytes = jsonByteLength(item)
    if (usedBytes + separator + fullBytes <= jsonBudget) {
      fitted.push(item)
      usedBytes += separator + fullBytes
      continue
    }
    const remaining = jsonBudget - usedBytes - separator
    if (remaining <= 0) break
    const trimmed = fitItemToJsonBudget(item, remaining)
    if (!trimmed) break
    const trimmedBytes = jsonByteLength(trimmed)
    if (usedBytes + separator + trimmedBytes > jsonBudget) break
    fitted.push(trimmed)
    usedBytes += separator + trimmedBytes
  }

  const result: SnapshotMessage = {
    type: 'snapshot',
    seq,
    generatedAt,
    counts,
    items: fitted
  }
  const validated = validateBoundedSnapshot(result, jsonBudget)
  if (validated) return validated
  // Extremely defensive fallback: drop tail items until valid.
  while (result.items.length > 0) {
    result.items.pop()
    const check = validateBoundedSnapshot(result, jsonBudget)
    if (check) return check
  }
  return base
}

function validateBoundedSnapshot(snapshot: SnapshotMessage, jsonBudget: number): SnapshotMessage | null {
  if (jsonByteLength(snapshot) > jsonBudget) return null
  if (Buffer.byteLength(`${JSON.stringify(snapshot)}\n`, 'utf8') > jsonBudget + 1) return null
  if (parseWorkerToHelper(snapshot as unknown as Rec) === null) return null
  return snapshot
}
