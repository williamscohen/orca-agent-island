// Agent Island — worker entry (`export default activate`).
//
// The worker is the only place that talks to Orca's host APIs, the local
// `orca` CLI and the desktop helper. The panel is a sandboxed HTML frame that
// only calls the request handlers registered here; the helper only exchanges
// NDJSON lines over stdin/stdout. Zero telemetry, zero network listeners.

import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import {
  AgentTracker,
  countItems,
  isTerminalState,
  sortItems,
  type AgentStatusChangedPayload,
  type AgentTransition,
  type HostClient,
  type WorkspaceChangedPayload,
  type WorkspaceCreatedPayload,
  type WorkspaceRemovedPayload
} from './agent-tracker'
import {
  BotTracker,
  type BotAvatarResolver,
  type BotCli,
  type BotTrackerOptions,
  type DiscoveredRemoteBot
} from './bot-tracker'
import {
  RemoteTracker,
  type RemoteCli,
  type RemoteTrackerOptions
} from './remote-tracker'
import {
  BotAvatarStore,
  DEFAULT_MASCOT_BG,
  MASCOT_ID_PATTERN,
  applyBotAvatarFields,
  isWorkspaceInBotFolder,
  listAvailableMascots,
  resolveAvatarSpec,
  type AvatarSpecOptions,
  type BotAvatarRecord,
  type BotAvatarSnapshot
} from './bot-avatar'
import {
  OrcaCliError,
  createOrcaCli,
  isValidEnvironmentSelector,
  localizeCliError,
  type OrcaCli
} from './cli'
import { BRAND_LIGHT_BACKDROP_BG } from './agent-brand'
import {
  botInitialOf,
  remoteBotPlaceholder,
  remotePlaceholderLabel,
  serverAvatarColor
} from './server-avatar'
import { isSemanticBotItem } from './item-rows'
import { cleanupReasonText, helperSummary, normalizeLanguage, t, type MessageKey } from './i18n'
import { agentBrandIconFor, brandAvatarDataUri } from './agent-brand-icons.generated'
import {
  HelperManager,
  type FetchLike,
  type HelperManagerOptions,
  type SpawnImpl
} from './helper-manager'
import type { ChecksumManifest } from './helper-manifest'
import { executeJump, type JumpDeps } from './jump'
import {
  PANEL_REQUEST_NAMES,
  PANEL_STATE_EVENT,
  type IslandDismissInput,
  type IslandJumpInput,
  type IslandRemoteBotAvatarInput,
  type IslandThemeSyncInput,
  type IslandToggleInput
} from './panel-contract'
import {
  MAX_SNAPSHOT_ITEMS,
  PROTOCOL_VERSION,
  clipText,
  fitSnapshotMessage,
  type HelperToWorkerMessage,
  type SnapshotMessage
} from './protocol'
import {
  applySettingsPatch,
  DEFAULT_SETTINGS,
  normalizeHelperPath,
  parseSettings,
  validateSettingsPatch
} from './settings'
import {
  CAPSULE_HISTORY_WINDOW_MS,
  UI_LANGUAGES,
  isAvatarBg,
  isAvatarEmoji,
  isAvatarKey,
  type AvailableMascot,
  type HelperPlatform,
  type HelperStatusView,
  type IslandActionResult,
  type IslandCounts,
  type IslandItemView,
  type IslandPosition,
  type IslandSettings,
  type IslandStateView,
  type JumpResponse,
  type JumpTarget,
  type RemoteBotAvatarOverride,
  type RemoteBotSummary,
  type ThemeMode,
  type UiLanguage
} from './types'

export const STATUS_BAR_ID = 'island'
export const PANEL_ID = 'console'
export const VISIBLE_STORAGE_KEY = 'islandVisible'
export const HELPER_ENABLED_STORAGE_KEY = 'helperEnabled'
export const THEME_STORAGE_KEY = 'islandTheme'
export const POSITION_STORAGE_KEY = 'islandPosition'
export const REMOTE_BOT_AVATARS_STORAGE_KEY = 'remoteBotAvatars'
export const MAX_REMOTE_BOT_AVATAR_OVERRIDES = 64
export const MAX_REMOTE_BOT_AVATAR_KEY_LENGTH = 256
export const MAX_REMOTE_BOT_AVATARS_STORAGE_CHARS = 128 * 1024
export const PANEL_POST_MAX_BYTES_BUDGET = 200 * 1024
export const NOTIFY_COOLDOWN_MS = 1200
export const NOTIFY_BURST_WINDOW_MS = 6_000
export const NOTIFY_CACHE_LIMIT = 128
export const NOTIFY_CACHE_TTL_MS = 60_000
const REMOTE_BOT_KEY_PATTERN = /^[\p{L}\p{N}:._@+-]+$/u
const REMOTE_BOT_KEY_INVALID_RUN = /[^\p{L}\p{N}:._@+-]+/gu
const REMOTE_BOT_KEY_DANGEROUS = new Set(['__proto__', 'prototype', 'constructor'])

function isSafeRemoteBotKeyString(value: string): boolean {
  if (value.length < 1 || value.length > MAX_REMOTE_BOT_AVATAR_KEY_LENGTH) return false
  if (value !== value.trim()) return false
  if (!REMOTE_BOT_KEY_PATTERN.test(value)) return false
  if (REMOTE_BOT_KEY_DANGEROUS.has(value)) return false
  return true
}

/** A storage/request-safe key for one remote Bot. */
export function isValidRemoteBotAvatarKey(value: unknown): value is string {
  return typeof value === 'string' && isSafeRemoteBotKeyString(value)
}

/** Manual overrides only accept a syntactically valid local mascot key. */
export function isValidRemoteBotOverrideAvatar(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('mascot:')) return false
  return MASCOT_ID_PATTERN.test(value.slice('mascot:'.length))
}

/** Bounded cooldown cache eviction: drops expired entries first and then the
 *  oldest ones, never clearing the whole map and losing active cooldowns. */
export function pruneNotifyCache(
  map: Map<string, number>,
  now: number,
  limit: number = NOTIFY_CACHE_LIMIT,
  ttlMs: number = NOTIFY_CACHE_TTL_MS
): void {
  if (map.size < limit) return
  for (const [key, at] of map) {
    if (!Number.isFinite(at) || now < at || now - at >= ttlMs) map.delete(key)
  }
  while (map.size >= limit) {
    let oldestKey: string | null = null
    let oldestAt = Number.POSITIVE_INFINITY
    for (const [key, at] of map) {
      if (at < oldestAt) {
        oldestAt = at
        oldestKey = key
      }
    }
    if (oldestKey === null) break
    map.delete(oldestKey)
  }
}

/** Notification body fallback that never repeats the item title or the
 *  effective displayed title (including clipped / workspace fallback titles):
 *  uses a non-identical subtitle, then agent / workspace context, then
 *  localized default copy. */
export function nonRepeatingNotifyBody(
  item: Pick<IslandItemView, 'title' | 'subtitle' | 'agent' | 'workspaceName'>,
  effectiveTitle: string,
  language: UiLanguage,
  defaultKey: MessageKey
): string {
  const shownTitle = effectiveTitle.trim()
  const itemTitle = (item.title ?? '').trim()
  const subtitle = (item.subtitle ?? '').trim()
  if (subtitle && subtitle !== itemTitle && subtitle !== shownTitle) {
    return clipText(subtitle, 180)
  }
  for (const candidate of [item.agent, item.workspaceName]) {
    const value = candidate?.trim()
    if (value && value !== itemTitle && value !== shownTitle) return clipText(value, 180)
  }
  return clipText(t(language, defaultKey), 180)
}

function sanitizeRemoteKeyPart(value: string): string {
  return value
    .replace(REMOTE_BOT_KEY_INVALID_RUN, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX_REMOTE_BOT_AVATAR_KEY_LENGTH)
}

/** Stable remote Bot key: `bot:<id>` when a Bot id is available, otherwise
 *  `remote:<selector>:<name>`, `remote:<hostLabel>:<name>` or a bounded
 *  `remote:<itemId>` fallback. Always passes `isValidRemoteBotAvatarKey`. */
export function makeRemoteBotKey(parts: {
  botId?: string
  selector?: string
  hostLabel?: string
  name?: string
  itemId?: string
}): string {
  const botId = parts.botId ? sanitizeRemoteKeyPart(parts.botId) : ''
  const name = parts.name ? sanitizeRemoteKeyPart(parts.name) : ''
  const selector = parts.selector ? sanitizeRemoteKeyPart(parts.selector) : ''
  const hostLabel = parts.hostLabel ? sanitizeRemoteKeyPart(parts.hostLabel) : ''
  let key = ''
  if (botId) key = `bot:${botId}`
  else if (selector && name) key = `remote:${selector}:${name}`
  else if (hostLabel && name) key = `remote:${hostLabel}:${name}`
  else if (name) key = `remote:${name}`
  else key = `remote:${sanitizeRemoteKeyPart(parts.itemId ?? 'bot') || 'bot'}`
  if (key.length > MAX_REMOTE_BOT_AVATAR_KEY_LENGTH) {
    key = key.slice(0, MAX_REMOTE_BOT_AVATAR_KEY_LENGTH)
  }
  if (!isSafeRemoteBotKeyString(key)) {
    const cleaned = key
      .replace(REMOTE_BOT_KEY_INVALID_RUN, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, MAX_REMOTE_BOT_AVATAR_KEY_LENGTH)
    key = isSafeRemoteBotKeyString(cleaned) ? cleaned : `remote:${cleaned.length}`
  }
  return key
}

/** Strictly cleans the persisted `remoteBotAvatars` map: <= 64 valid entries,
 *  safe keys, `mascot:<ID>` avatars and `#rrggbb` optional colours. Corrupt,
 *  oversized or malformed values are silently dropped. */
export function sanitizeRemoteBotAvatars(raw: unknown): Record<string, RemoteBotAvatarOverride> {
  let value = raw
  if (typeof value === 'string') {
    if (value.length > MAX_REMOTE_BOT_AVATARS_STORAGE_CHARS) return {}
    try {
      value = JSON.parse(value)
    } catch {
      return {}
    }
  }
  if (!isRecord(value)) return {}
  const out: Record<string, RemoteBotAvatarOverride> = {}
  const keys = Object.keys(value).sort()
  let count = 0
  for (const key of keys) {
    if (count >= MAX_REMOTE_BOT_AVATAR_OVERRIDES) break
    if (!isValidRemoteBotAvatarKey(key)) continue
    const entry = value[key]
    if (!isRecord(entry) || Array.isArray(entry)) continue
    const avatar = entry.avatar
    if (!isValidRemoteBotOverrideAvatar(avatar)) continue
    const rawColor = entry.avatarColor
    let avatarColor: string | undefined
    if (rawColor !== undefined && rawColor !== null) {
      if (!isAvatarBg(rawColor)) continue
      avatarColor = rawColor
    }
    out[key] = avatarColor ? { avatar, avatarColor } : { avatar }
    count += 1
  }
  return out
}

export interface RemoteBotItemDescriptor {
  key: string
  botId?: string
  name: string
  serverName: string
  selector: string
  placeholderText?: string
  placeholderColor?: string
  placeholderServerKey?: string
  meta?: DiscoveredRemoteBot
}

/** Strips only a standalone `远程` / `Remote` prefix token followed by
 *  whitespace; names such as `远程办公` are kept intact. */
export function stripRemotePrefix(label: string): string {
  const trimmed = String(label ?? '').trim()
  const match = /^(?:远程|Remote)\s+(.+)$/.exec(trimmed)
  return match ? match[1].trim() : trimmed
}

function parseStructuredRemoteBotId(id: string): { selector: string; botName?: string } | null {
  const parts = id.split(':')
  if (parts[0] === 'remote' && parts.length >= 4 && (parts[1] === 'bot' || parts[1] === 'bot_home')) {
    const selector = parts[2]
    if (!isValidEnvironmentSelector(selector)) return null
    const botName = parts.slice(3).join(':')
    return { selector, ...(botName ? { botName } : {}) }
  }
  if (parts[0] !== 'bot') return null
  if (parts[1] === 'home') {
    if (parts.length < 4) return null
    const selector = parts[2]
    if (!isValidEnvironmentSelector(selector)) return null
    const botName = parts.slice(3).join(':')
    return { selector, ...(botName ? { botName } : {}) }
  }
  if (parts[1] !== 'item' && parts[1] !== 'chat') return null
  if (parts.length < 5) return null
  const selector = parts[2]
  if (!isValidEnvironmentSelector(selector)) return null
  const botName = parts.slice(3, parts.length - 1).join(':')
  return { selector, ...(botName ? { botName } : {}) }
}

/** True for bot rows that belong to a paired Remote Orca Server. Requires
 *  explicit remote evidence; structured `bot:item:<selector>:...` ids alone
 *  are not enough because a local Bot name may legitimately contain `:`. */
export function isRemoteBotItem(item: IslandItemView): boolean {
  if (item.kind !== 'bot') return false
  if (typeof item.hostLabel === 'string' && item.hostLabel.trim()) return true
  const target = item.target
  if (
    target &&
    typeof target === 'object' &&
    'environment' in target &&
    typeof target.environment === 'string' &&
    target.environment.trim()
  ) {
    return true
  }
  return typeof item.id === 'string' && item.id.startsWith('remote:')
}

/** Reads the optional `botId` that PR #23's RemoteTracker `botHome` rows put
 *  on their `bot_chat` target. Strictly cleaned: string, no control characters,
 *  trimmed, non-empty and bounded like a remote Bot key. */
function readRemoteBotTargetBotId(item: IslandItemView): string | undefined {
  const target = item.target
  if (!target || target.type !== 'bot_chat') return undefined
  if (!('botId' in target)) return undefined
  const raw = (target as { botId?: unknown }).botId
  if (typeof raw !== 'string') return undefined
  if (/[\u0000-\u001f\u007f-\u009f]/.test(raw)) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  return trimmed.slice(0, MAX_REMOTE_BOT_AVATAR_KEY_LENGTH)
}

function matchRemoteBotMeta(
  item: IslandItemView,
  fields: { botId?: string; name: string; selector: string; serverName: string },
  metas: readonly DiscoveredRemoteBot[]
): DiscoveredRemoteBot | undefined {
  const itemBotId = typeof item.botId === 'string' ? item.botId.trim() : ''
  const botId = itemBotId || readRemoteBotTargetBotId(item) || fields.botId || ''
  if (botId) {
    const match = metas.find((meta) => meta.id && meta.id === botId)
    if (match) return match
  }
  const name = fields.name.trim().toLowerCase()
  if (!name) return undefined
  if (fields.selector) {
    const match = metas.find(
      (meta) => meta.name.trim().toLowerCase() === name && meta.selector === fields.selector
    )
    if (match) return match
  }
  if (fields.serverName) {
    const server = fields.serverName.trim().toLowerCase()
    const match = metas.find(
      (meta) =>
        meta.name.trim().toLowerCase() === name &&
        (meta.server.name || meta.selector).trim().toLowerCase() === server
    )
    if (match) return match
  }
  const byName = metas.filter((meta) => meta.name.trim().toLowerCase() === name)
  return byName.length === 1 ? byName[0] : undefined
}

/** Derives the stable key and display metadata for one remote Bot row. */
export function describeRemoteBotItem(
  item: IslandItemView,
  metas: readonly DiscoveredRemoteBot[] = []
): RemoteBotItemDescriptor {
  const parsed = parseStructuredRemoteBotId(item.id)
  const target = item.target
  const targetSelector =
    target &&
    'environment' in target &&
    typeof target.environment === 'string' &&
    isValidEnvironmentSelector(target.environment.trim())
      ? target.environment.trim()
      : ''
  const hostLabel = typeof item.hostLabel === 'string' ? item.hostLabel.trim() : ''
  const strippedHostLabel = stripRemotePrefix(hostLabel)
  const selector =
    targetSelector ||
    parsed?.selector ||
    (strippedHostLabel && isValidEnvironmentSelector(strippedHostLabel)
      ? strippedHostLabel
      : '')
  const botName =
    (typeof item.botName === 'string' ? item.botName.trim() : '') ||
    (parsed?.botName ? parsed.botName.trim() : '') ||
    (item.title ? item.title.trim() : '') ||
    'Bot'
  const rawServerName = strippedHostLabel || selector
  const botId =
    (typeof item.botId === 'string' ? item.botId.trim() : '') ||
    readRemoteBotTargetBotId(item) ||
    undefined
  const meta = matchRemoteBotMeta(
    item,
    { ...(botId ? { botId } : {}), name: botName, selector, serverName: rawServerName },
    metas
  )
  const finalName = meta?.name?.trim() || botName
  const finalSelector = meta?.selector || selector
  const finalServerName =
    (meta ? meta.server.name || meta.selector : '') || rawServerName || finalSelector || ''
  const finalBotId = meta?.id?.trim() || botId
  const key = meta
    ? makeRemoteBotKey({
        ...(meta.id ? { botId: meta.id } : {}),
        selector: meta.selector,
        name: meta.name,
        hostLabel: meta.server.name || meta.selector
      })
    : makeRemoteBotKey({
        ...(finalBotId ? { botId: finalBotId } : {}),
        selector: finalSelector,
        hostLabel: strippedHostLabel || hostLabel,
        name: finalName,
        itemId: item.id
      })
  // Preview identity must match the row/Helper placeholder exactly: use the
  // shared label/server-key derivation rather than summary-only name fallbacks.
  const placeholder = remoteBotPlaceholder({ ...item, kind: 'bot' })
  const fallbackServerKey = stripRemotePrefix(finalServerName || finalSelector)
  const placeholderServerKey = placeholder?.serverKey || fallbackServerKey
  const placeholderText = placeholder?.text || botInitialOf(remotePlaceholderLabel(item))
  const placeholderColor = placeholderServerKey
    ? placeholder?.color || serverAvatarColor(placeholderServerKey)
    : ''
  return {
    key,
    ...(finalBotId ? { botId: finalBotId } : {}),
    name: finalName,
    serverName: finalServerName,
    selector: finalSelector,
    ...(placeholderServerKey
      ? {
          placeholderText,
          placeholderColor,
          placeholderServerKey
        }
      : {}),
    ...(meta ? { meta } : {})
  }
}

interface RemoteBotVisual {
  avatarKey?: string
  avatarBg?: string
  avatarEmoji?: string
  dataUri?: string
  hasOverride: boolean
}

function resolveRemoteBotVisual(
  key: string,
  autoAvatar: unknown,
  autoAvatarColor: unknown,
  overrides: Readonly<Record<string, RemoteBotAvatarOverride>>,
  options: AvatarSpecOptions
): RemoteBotVisual {
  const hasOverride = Object.prototype.hasOwnProperty.call(overrides, key)
  const override = hasOverride ? overrides[key] : undefined
  if (override && isValidRemoteBotOverrideAvatar(override.avatar)) {
    const resolved = resolveAvatarSpec(override.avatar, override.avatarColor ?? undefined, options)
    if (resolved?.avatarKey && resolved.dataUri) {
      return {
        avatarKey: resolved.avatarKey,
        avatarBg: isAvatarBg(resolved.avatarBg) ? resolved.avatarBg : DEFAULT_MASCOT_BG,
        dataUri: resolved.dataUri,
        hasOverride
      }
    }
    // A manual override wins even if its local mascot asset is missing: the
    // row falls back to the dedicated Bot glyph instead of silently switching
    // to the auto avatar.
    return { hasOverride }
  }
  if (typeof autoAvatar === 'string' && autoAvatar.trim()) {
    const resolved = resolveAvatarSpec(autoAvatar, autoAvatarColor ?? undefined, options)
    if (resolved?.avatarKey && resolved.dataUri) {
      return {
        avatarKey: resolved.avatarKey,
        ...(isAvatarBg(resolved.avatarBg) ? { avatarBg: resolved.avatarBg } : {}),
        dataUri: resolved.dataUri,
        hasOverride
      }
    }
    if (resolved?.avatarEmoji) {
      return { avatarEmoji: resolved.avatarEmoji, hasOverride }
    }
  }
  return { hasOverride }
}

function applyRemoteBotVisual(item: IslandItemView, visual: RemoteBotVisual): IslandItemView {
  const existingNonBrandKey =
    item.avatarKey && !item.avatarKey.startsWith('brand:') ? item.avatarKey : ''
  if (!visual.avatarKey && !visual.avatarEmoji && existingNonBrandKey) return item
  const next: IslandItemView = { ...item }
  delete next.avatarKey
  delete next.avatarBg
  delete next.avatarEmoji
  if (visual.avatarKey) {
    next.avatarKey = visual.avatarKey
    if (isAvatarBg(visual.avatarBg)) next.avatarBg = visual.avatarBg
  } else if (visual.avatarEmoji) {
    next.avatarEmoji = visual.avatarEmoji
  }
  return next
}

function remoteBotSummary(
  descriptor: {
    key: string
    botId?: string
    name: string
    serverName: string
    selector: string
    placeholderText?: string
    placeholderColor?: string
    placeholderServerKey?: string
    meta?: DiscoveredRemoteBot
  },
  visual: RemoteBotVisual
): RemoteBotSummary {
  return {
    key: descriptor.key,
    ...(descriptor.botId ? { botId: descriptor.botId } : {}),
    name: descriptor.name,
    serverName: descriptor.serverName,
    selector: descriptor.selector,
    ...(descriptor.placeholderServerKey
      ? {
          placeholderText: descriptor.placeholderText,
          placeholderColor: descriptor.placeholderColor,
          placeholderServerKey: descriptor.placeholderServerKey
        }
      : {}),
    ...(descriptor.meta
      ? {
          autoAvatar: descriptor.meta.avatar ?? null,
          autoAvatarColor: descriptor.meta.avatarColor ?? null
        }
      : {}),
    ...(visual.avatarKey ? { effectiveAvatarKey: visual.avatarKey } : {}),
    ...(visual.avatarKey && isAvatarBg(visual.avatarBg) ? { effectiveAvatarBg: visual.avatarBg } : {}),
    ...(visual.avatarEmoji ? { effectiveAvatarEmoji: visual.avatarEmoji } : {}),
    hasOverride: visual.hasOverride
  }
}

const BOT_CHAT_PANE_PATTERN = /^structured-agent-session-([0-9a-f-]{36}):/i

/** Extracts the structured Bot chat id from a pane key / entry id, if any. */
export function botChatIdFromPane(
  item: Pick<IslandItemView, 'id' | 'terminalId'>,
  paneKey?: string
): string | null {
  const candidates: (string | undefined)[] = [
    paneKey,
    item.terminalId,
    item.id.startsWith('agent:pane:') ? item.id.slice('agent:pane:'.length) : undefined,
    item.id
  ]
  for (const candidate of candidates) {
    if (!candidate) continue
    const match = BOT_CHAT_PANE_PATTERN.exec(candidate)
    if (match) return match[1]
  }
  return null
}

/** Picks the local Bot record for an AgentTracker item: workspace path first,
 *  then exact workspace name, then (pane-only entries without a workspace
 *  name) the exact title. */
export function matchBotRecordForAgentItem(
  item: Pick<IslandItemView, 'id' | 'title' | 'workspaceName'>,
  workspacePath: string | undefined,
  snapshot: BotAvatarSnapshot | null | undefined
): BotAvatarRecord | undefined {
  if (!snapshot) return undefined
  if (workspacePath && snapshot.botsRoot) {
    const seen = new Set<string>()
    const records: BotAvatarRecord[] = []
    for (const record of [...snapshot.byId.values(), ...snapshot.byName.values()]) {
      const key = `${record.id}\u0000${record.folder}`
      if (seen.has(key)) continue
      seen.add(key)
      records.push(record)
    }
    for (const record of records) {
      if (isWorkspaceInBotFolder(workspacePath, snapshot.botsRoot, record.folder)) return record
    }
  }
  if (item.workspaceName) {
    return snapshot.byName.get(item.workspaceName)
  }
  if (item.id.startsWith('agent:pane:')) {
    return snapshot.byName.get(item.title)
  }
  return undefined
}

/** Builds the state payload posted through `orca.panels.post`, whose host
 *  limit is 256 KiB. The panel requests the full state through the 1 MiB
 *  request channel and caches static mascot/avatar data, so the push always
 *  omits `availableMascots`, drops `mascot:*` avatars the panel can resolve
 *  from that catalog, and finally omits `avatars` entirely when still over
 *  the byte budget. Never mutates the input state. */
export function buildPanelPushState(
  state: IslandStateView,
  maxBytes: number = PANEL_POST_MAX_BYTES_BUDGET
): IslandStateView {
  const pushState: IslandStateView = { ...state }
  const catalogMascotKeys = new Set<string>()
  if (Array.isArray(state.availableMascots)) {
    for (const mascot of state.availableMascots) {
      if (mascot && typeof mascot.key === 'string' && mascot.key.startsWith('mascot:')) {
        catalogMascotKeys.add(mascot.key)
      }
    }
  }
  // 1. Static catalog is fetched via island.getState / island.refresh.
  delete pushState.availableMascots
  // 2. Mascot avatars present in the catalog are re-resolved by the panel.
  if (state.avatars && typeof state.avatars === 'object' && !Array.isArray(state.avatars)) {
    const avatars: Record<string, string> = { ...state.avatars }
    for (const key of Object.keys(avatars)) {
      if (key.startsWith('mascot:') && catalogMascotKeys.has(key)) delete avatars[key]
    }
    pushState.avatars = avatars
  }
  // 3. Over budget (e.g. large upload:* images): omit avatars entirely.
  if (Buffer.byteLength(JSON.stringify(pushState), 'utf8') > maxBytes) {
    delete pushState.avatars
  }
  return pushState
}

/** Stable panel-state signature: ignores generatedAt and clock-derived
 *  nonterminal elapsed times so no-op pushes do not post duplicates. */
export function panelStateSignature(state: IslandStateView): string {
  const items = state.items.map((item) => {
    const terminal = item.state === 'done' || item.state === 'failed'
    if (terminal) return item
    const copy: Omit<IslandItemView, 'elapsedMs'> & { elapsedMs?: number } = { ...item }
    delete copy.elapsedMs
    return copy
  })
  const avatars = state.avatars
    ? Object.keys(state.avatars)
        .sort()
        .map((key) => [key, state.avatars?.[key] ?? ''])
    : []
  // `lastPolledAt` advances on every successful Bot poll even when no visible
  // item changed. Keep it out of the panel dedupe signature so a quiet poll
  // does not post an identical state and rebuild the panel.
  const botMonitor = { ...state.botMonitor } as Omit<
    IslandStateView['botMonitor'],
    'lastPolledAt'
  > & { lastPolledAt?: number | null }
  delete botMonitor.lastPolledAt
  // Remote polling timestamps advance every successful poll; strip volatile
  // clock fields so quiet remote polls do not rebuild the panel.
  const remoteMonitor = state.remoteMonitor
    ? {
        ...state.remoteMonitor,
        lastPolledAt: undefined,
        serverList: (Array.isArray(state.remoteMonitor.serverList)
          ? state.remoteMonitor.serverList
          : []
        ).map((server) => ({
          ...server,
          lastOkAt: undefined
        }))
      }
    : undefined
  const remoteBots = state.remoteBots ?? []
  const availableMascots = (state.availableMascots ?? [])
    .map((mascot) => mascot.key)
    .sort()
  return JSON.stringify({
    settings: state.settings,
    islandVisible: state.islandVisible,
    counts: state.counts,
    items,
    helper: state.helper,
    botMonitor,
    remoteMonitor,
    remoteBots,
    availableMascots,
    degraded: state.degraded,
    degradedReason: state.degradedReason,
    protocolVersion: state.protocolVersion,
    platform: state.platform,
    helperVersion: state.helperVersion,
    customPosition: state.customPosition,
    avatars
  })
}

function canonicalBotChatId(chatId: string | undefined): string | null {
  if (typeof chatId !== 'string') return null
  const trimmed = chatId.trim()
  return trimmed ? trimmed.toLowerCase() : null
}

/** Stable environment identity for remote rows: prefer the environment id
 *  (so BotTracker `runtime:env-a` and RemoteTracker `remote-a` cross-spellings
 *  dedupe together) and only fall back to the raw selector string. */
function itemBotChatEnvironmentKey(item: IslandItemView): string {
  if (item.target?.type !== 'bot_chat') return ''
  const selector = typeof item.target.environment === 'string' ? item.target.environment.trim() : ''
  if (!selector) return ''
  const environmentId =
    typeof item.target.environmentId === 'string' ? item.target.environmentId.trim() : ''
  return environmentId ? `env:${environmentId.toLowerCase()}` : selector
}

/** Matching key for Bot conversation dedupe:
 *   * local rows keep the original chat-id-only identity;
 *   * remote rows are keyed by `(environment, botName, chatId)` so separate
 *     servers (and same-named Bots) never collide. */
function itemBotChatKey(item: IslandItemView): string | null {
  if (item.target?.type !== 'bot_chat') return null
  const chatId = canonicalBotChatId(item.target.chatId)
  if (!chatId) return null
  const environment = itemBotChatEnvironmentKey(item)
  if (!environment) return `local\u0000${chatId}`
  const botName = (item.botName ?? item.target.bot ?? '').trim().toLowerCase()
  return `remote\u0000${environment}\u0000${botName}\u0000${chatId}`
}

function remoteBotTargetEnvironmentMatches(
  a: Extract<JumpTarget, { type: 'bot_chat' }>,
  b: Extract<JumpTarget, { type: 'bot_chat' }>
): boolean {
  const aId = (a.environmentId ?? '').trim()
  const bId = (b.environmentId ?? '').trim()
  if (aId && bId) return aId === bId
  const aSelector = (a.environment ?? '').trim()
  const bSelector = (b.environment ?? '').trim()
  return Boolean(aSelector && bSelector && aSelector === bSelector)
}

/** Finds the folder `workspaceId` of the remote Bot home row that matches a
 *  BotTracker remote target. Environment ids take precedence when both rows
 *  carry one; otherwise environment names are compared case-sensitively.
 *  Candidates whose Bot id or Bot name conflicts with the target are excluded
 *  before scoring (equal Bot ids always count as the same Bot);
 *  remaining candidates are scored by exact conversation chat id, then Bot id,
 *  then Bot name. */
export function remoteBotWorkspaceIdForTarget(
  item: IslandItemView,
  target: Extract<JumpTarget, { type: 'bot_chat' }>,
  remoteItems: readonly IslandItemView[]
): string | undefined {
  if (!target.environment && !target.environmentId) return undefined
  const chatId = canonicalBotChatId(target.chatId)
  const botId = (target.botId ?? '').trim()
  const botName = (item.botName ?? target.bot ?? '').trim().toLowerCase()
  let best: { score: number; updatedAt: number; id: string; workspaceId: string } | undefined
  for (const candidate of remoteItems) {
    const home = candidate.target
    if (home?.type !== 'bot_chat') continue
    if (!remoteBotTargetEnvironmentMatches(target, home)) continue
    const workspaceId = (home.workspaceId ?? '').trim()
    if (!workspaceId) continue
    const homeChatId = canonicalBotChatId(home.chatId)
    const homeBotId = (home.botId ?? '').trim()
    const homeBotName = (candidate.botName ?? home.bot ?? '').trim().toLowerCase()
    // Reject a candidate that clearly belongs to a different Bot before
    // scoring; a shared chat id must never bridge two Bots. Equal Bot ids
    // identify the same Bot even when raw/trimmed display names differ.
    if (botId && homeBotId) {
      if (botId !== homeBotId) continue
    } else if (botName && homeBotName && botName !== homeBotName) {
      continue
    }
    let score = 0
    if (chatId && homeChatId && chatId === homeChatId) score = 3
    else if (botId && homeBotId && botId === homeBotId) score = 2
    else if (botName && homeBotName && botName === homeBotName) score = 1
    if (score === 0) continue
    const updatedAt = candidate.updatedAt ?? 0
    if (
      !best ||
      score > best.score ||
      (score === best.score &&
        (updatedAt > best.updatedAt ||
          (updatedAt === best.updatedAt && candidate.id < best.id)))
    ) {
      best = { score, updatedAt, id: candidate.id, workspaceId }
    }
  }
  return best?.workspaceId
}

/** Carries the remote Bot home row's folder workspace onto a BotTracker remote
 *  `bot_item` / `bot_chat` target so jumps can open the Bot home in the main
 *  window (`workspace.open`) instead of always spawning a new window. */
export function withRemoteBotWorkspace(
  item: IslandItemView,
  remoteItems: readonly IslandItemView[]
): IslandItemView {
  if (item.target?.type !== 'bot_chat') return item
  if (item.target.workspaceId) return item
  const workspaceId = remoteBotWorkspaceIdForTarget(item, item.target, remoteItems)
  if (!workspaceId) return item
  return { ...item, target: { ...item.target, workspaceId } }
}

/** History folding key: local rows keep the original Bot-name key; remote rows
 *  include the stable environment identity to keep same-named remote Bots
 *  separate. */
function botHistoryKey(item: IslandItemView): string | null {
  const botName = (item.botName ?? '').trim()
  if (!botName) return null
  const environment = itemBotChatEnvironmentKey(item)
  return environment
    ? `remote\u0000${environment}\u0000${botName.toLowerCase()}`
    : `local\u0000${botName}`
}

const PLACEHOLDER_BOT_CHAT_TITLES = new Set(
  UI_LANGUAGES.map((language) => t(language, 'tracker.unnamedBotChat').toLowerCase())
)

function isPlaceholderBotChatTitle(title: string | undefined, botName: string | undefined): boolean {
  const trimmed = (title ?? '').trim()
  if (!trimmed) return true
  if (PLACEHOLDER_BOT_CHAT_TITLES.has(trimmed.toLowerCase())) return true
  if (/^(未命名(?: ?Bot)? ?会话|新会话|new chat|untitled(?: chat)?|chat)$/i.test(trimmed)) return true
  if (botName && trimmed.toLowerCase() === botName.trim().toLowerCase()) return true
  return false
}

function mergedAgentBotChat(agent: IslandItemView, botChat: IslandItemView): IslandItemView {
  const botName = agent.botName ?? botChat.botName
  const title = isPlaceholderBotChatTitle(botChat.title, botName) ? agent.title : botChat.title
  // An SVG brand mark is rendered inline from the live Agent's own kind, so
  // it counts as that row's own avatar and takes priority over an inherited
  // Bot chat avatar (local or PNG brand mark). PNG brand marks arrive as
  // `avatarKey` on the Agent row and are covered by `agent.avatarKey`.
  const agentHasOwnAvatar = Boolean(
    agent.avatarKey || agent.avatarEmoji || agentBrandIconFor(agent.agent)?.kind === 'svg'
  )
  return {
    ...agent,
    title,
    ...(botChat.subtitle ? { subtitle: botChat.subtitle } : {}),
    ...(agent.agent ? {} : botChat.agent ? { agent: botChat.agent } : {}),
    ...(agent.botName ? {} : botChat.botName ? { botName: botChat.botName } : {}),
    // The live Agent row keeps its own avatar fields; only an Agent without any
    // avatar or SVG brand inherits the Bot chat's resolved avatar.
    ...(agentHasOwnAvatar
      ? {}
      : {
          ...(botChat.avatarKey ? { avatarKey: botChat.avatarKey } : {}),
          ...(botChat.avatarBg ? { avatarBg: botChat.avatarBg } : {}),
          ...(botChat.avatarEmoji ? { avatarEmoji: botChat.avatarEmoji } : {})
        })
  }
}

/** Agents without a local avatar/emoji get their original PNG brand mark
 *  (SVG brand marks are rendered inline by the panel/helper). Bot rows never
 *  receive a Coding Agent brand icon: they resolve remote/manual avatars
 *  separately or fall back to the dedicated Bot glyph in the panel/helper. */
export function withBrandAvatarFallback(item: IslandItemView): IslandItemView {
  if (item.kind === 'bot') return item
  if (item.avatarKey || item.avatarEmoji) return item
  const brand = agentBrandIconFor(item.agent)
  if (!brand || brand.kind !== 'png') return item
  return {
    ...item,
    avatarKey: brand.avatarKey,
    ...(brand.lightBackdrop ? { avatarBg: BRAND_LIGHT_BACKDROP_BG } : {})
  }
}

/** Removes duplicate Bot representations before the state is sorted, counted
 *  and sent to the helper/panel:
 *   1. An enriched structured-pane Agent item (`source: terminal`, target
 *      `bot_chat`) shadows the same Bot conversation from BotTracker. When a
 *      richer `bot_item` exists for that chat, keep the item (and only keep a
 *      failed agent); when a realtime `bot_chat` exists, merge its title,
 *      subtitle and agent into the Agent item so its live state/unread flow
 *      and id stay authoritative.
 *   2. Historical read/done structured panes for the same Bot name collapse
 *      to the newest one, and disappear entirely while that Bot has any
 *      active/unread/failed row. Ordinary Coding Agent rows (no matching Bot
 *      chat) are never folded. */
export function dedupeBotItems(
  agentItems: readonly IslandItemView[],
  botItems: readonly IslandItemView[],
  remoteItems: readonly IslandItemView[] = []
): IslandItemView[] {
  const botItemsByChat = new Map<string, IslandItemView>()
  const botChatsByChat = new Map<string, IslandItemView[]>()
  for (const botItem of botItems) {
    const chatKey = itemBotChatKey(botItem)
    if (!chatKey) continue
    if (botItem.source === 'bot_item') {
      if (!botItemsByChat.has(chatKey)) botItemsByChat.set(chatKey, botItem)
    } else if (botItem.source === 'bot_chat') {
      const list = botChatsByChat.get(chatKey)
      if (list) list.push(botItem)
      else botChatsByChat.set(chatKey, [botItem])
    }
  }

  type CandidateBucket = 'agent' | 'remote'
  interface ChatCandidate {
    bucket: CandidateBucket
    index: number
    item: IslandItemView
  }
  const candidatesByChat = new Map<string, ChatCandidate[]>()
  const addCandidate = (bucket: CandidateBucket, index: number, item: IslandItemView): void => {
    const chatKey = itemBotChatKey(item)
    if (!chatKey) return
    const candidate: ChatCandidate = { bucket, index, item }
    const list = candidatesByChat.get(chatKey)
    if (list) list.push(candidate)
    else candidatesByChat.set(chatKey, [candidate])
  }
  agentItems.forEach((item, index) => {
    if (item.source !== 'terminal' || item.target?.type !== 'bot_chat') return
    addCandidate('agent', index, item)
  })
  // RemoteTracker Bot home rows participate in the same conversation dedupe;
  // non-Bot remote rows (terminal/workspace targets) pass through untouched.
  remoteItems.forEach((item, index) => {
    if (item.target?.type !== 'bot_chat') return
    addCandidate('remote', index, item)
  })

  const suppressedAgents = new Set<number>()
  const suppressedRemote = new Set<number>()
  const suppressedBotChatIds = new Set<string>()
  const mergedAgents = new Map<number, IslandItemView>()
  const mergedRemote = new Map<number, IslandItemView>()
  const suppressCandidate = (candidate: ChatCandidate): void => {
    if (candidate.bucket === 'agent') suppressedAgents.add(candidate.index)
    else suppressedRemote.add(candidate.index)
  }
  const setMergedCandidate = (candidate: ChatCandidate, value: IslandItemView): void => {
    if (candidate.bucket === 'agent') mergedAgents.set(candidate.index, value)
    else mergedRemote.set(candidate.index, value)
  }

  for (const [chatKey, candidates] of candidatesByChat) {
    const botItem = botItemsByChat.get(chatKey)
    const botChats = botChatsByChat.get(chatKey)
    if (botItem) {
      // The Bot item carries the real task title, item number and state.
      // Never hide a failed agent/remote row.
      for (const candidate of candidates) {
        if (candidate.item.state !== 'failed') suppressCandidate(candidate)
      }
      for (const botChat of botChats ?? []) suppressedBotChatIds.add(botChat.id)
      continue
    }
    if (!botChats || botChats.length === 0) continue
    // Prefer the live/unread Agent row as the surviving realtime identity;
    // tie-break by newest update and then id so the choice is deterministic.
    let primaryCandidate = candidates[0]
    let primaryLive = primaryCandidate.item.state !== 'done' || primaryCandidate.item.unread
    for (const candidate of candidates.slice(1)) {
      const live = candidate.item.state !== 'done' || candidate.item.unread
      const better =
        (live && !primaryLive) ||
        (live === primaryLive &&
          (candidate.item.updatedAt > primaryCandidate.item.updatedAt ||
            (candidate.item.updatedAt === primaryCandidate.item.updatedAt &&
              candidate.item.id < primaryCandidate.item.id)))
      if (better) {
        primaryCandidate = candidate
        primaryLive = live
      }
    }
    const botChat = [...botChats].sort((a, b) => {
      if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })[0]
    setMergedCandidate(primaryCandidate, mergedAgentBotChat(primaryCandidate.item, botChat))
    for (const candidate of candidates) {
      if (candidate !== primaryCandidate && candidate.item.state !== 'failed') {
        suppressCandidate(candidate)
      }
    }
    for (const chat of botChats) suppressedBotChatIds.add(chat.id)
  }

  const merged: IslandItemView[] = []
  agentItems.forEach((item, index) => {
    if (suppressedAgents.has(index)) return
    merged.push(mergedAgents.get(index) ?? item)
  })
  for (const botItem of botItems) {
    if (botItem.source === 'bot_chat' && suppressedBotChatIds.has(botItem.id)) continue
    merged.push(botItem)
  }
  remoteItems.forEach((item, index) => {
    if (suppressedRemote.has(index)) return
    merged.push(mergedRemote.get(index) ?? item)
  })

  // Collapse stale read-done structured-pane / remote Bot home history per
  // matched Bot (local rows keyed by Bot name; remote rows also include the
  // environment selector).
  const activeBotKeys = new Set<string>()
  for (const item of merged) {
    if (item.botName && (item.state !== 'done' || item.unread)) {
      const key = botHistoryKey(item)
      if (key) activeBotKeys.add(key)
    }
  }
  const bestHistoryByBot = new Map<string, IslandItemView>()
  for (const item of merged) {
    if (
      item.source !== 'terminal' ||
      item.target?.type !== 'bot_chat' ||
      !item.botName ||
      item.state !== 'done' ||
      item.unread
    ) {
      continue
    }
    const key = botHistoryKey(item)
    if (!key || activeBotKeys.has(key)) continue
    const best = bestHistoryByBot.get(key)
    if (
      !best ||
      item.updatedAt > best.updatedAt ||
      (item.updatedAt === best.updatedAt && item.id < best.id)
    ) {
      bestHistoryByBot.set(key, item)
    }
  }
  return merged.filter((item) => {
    if (
      item.source === 'terminal' &&
      item.target?.type === 'bot_chat' &&
      item.botName &&
      item.state === 'done' &&
      !item.unread
    ) {
      const key = botHistoryKey(item)
      if (!key) return true
      if (activeBotKeys.has(key)) return false
      return bestHistoryByBot.get(key)?.id === item.id
    }
    return true
  })
}

export interface RuntimeOverrides {
  /** Helper platform override (`null` = unsupported, for tests). */
  platform?: HelperPlatform | null
  nodePlatform?: NodeJS.Platform
  arch?: string
  env?: Record<string, string | undefined>
  homeDir?: string
  manifest?: ChecksumManifest
  fetch?: FetchLike
  spawn?: SpawnImpl
  cli?: OrcaCli
  helper?: HelperManager
  /** Skip the persisted `islandVisible`/`helperEnabled` reads (tests). */
  now?: () => number
  botPollIntervalMs?: number
  botThrottledIntervalMs?: number
  botActiveChatWindowMs?: number
  remotePollIntervalMs?: number
  remoteThrottledIntervalMs?: number
  helperReadyTimeoutMs?: number
  helperStopTimeoutMs?: number
  /** Disable the initial host snapshot (tests that build state by hand). */
  skipSnapshot?: boolean
  /** Extra BotTracker options (tests). */
  botTrackerOptions?: Partial<BotTrackerOptions>
  /** Extra RemoteTracker options (tests). */
  remoteTrackerOptions?: Partial<RemoteTrackerOptions>
  /** Local Bot avatar resolver override (tests); defaults to BotAvatarStore. */
  avatarResolver?: BotAvatarResolver
  /** Explicit Orca assets dir(s) for local mascot lookup in tests. */
  avatarAssetsDir?: string | string[]
}

function describeError(error: unknown, language: UiLanguage = 'zh-CN'): string {
  if (error instanceof OrcaCliError) return localizeCliError(error, language).message
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; code?: unknown }
    if (typeof record.message === 'string' && record.message) return record.message
    if (typeof record.code === 'string') return record.code
  }
  return String(error ?? t(language, 'panel.unknownError'))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Clamps an item into the bounds the NDJSON protocol validates, so a long
 *  task title can never make the whole snapshot undeliverable. */
function finiteClamped(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.max(-100000, Math.min(100000, value))
}

/** Reads a persisted free-drag position, clamping coordinates and rejecting junk. */
export function sanitizeStoredPosition(value: unknown): IslandPosition | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const x = finiteClamped(record.x)
  const y = finiteClamped(record.y)
  if (x === null || y === null) return null
  return { x, y }
}

function samePosition(a: IslandPosition | null, b: IslandPosition | null): boolean {
  return a?.x === b?.x && a?.y === b?.y
}

export function toSnapshotItem(item: IslandItemView): IslandItemView {
  const kind: IslandItemView['kind'] = isSemanticBotItem(item) ? 'bot' : item.kind
  const out: IslandItemView = {
    id: clipText(item.id, 512) || 'item',
    kind,
    source: item.source,
    state: item.state,
    unread: item.unread,
    title: clipText(item.title, 1990),
    startedAt: item.startedAt,
    updatedAt: item.updatedAt,
    elapsedMs: item.elapsedMs
  }
  if (item.subtitle !== undefined) out.subtitle = clipText(item.subtitle, 1990)
  if (item.agent !== undefined) out.agent = clipText(item.agent, 250)
  if (item.workspaceId !== undefined) out.workspaceId = clipText(item.workspaceId, 500)
  if (item.workspaceName !== undefined) out.workspaceName = clipText(item.workspaceName, 500)
  if (item.terminalId !== undefined) out.terminalId = clipText(item.terminalId, 500)
  if (item.sessionId !== undefined) out.sessionId = clipText(item.sessionId, 500)
  if (item.tokens !== undefined) out.tokens = item.tokens
  if (item.messageCount !== undefined) out.messageCount = item.messageCount
  if (item.finishedAt !== undefined) out.finishedAt = item.finishedAt
  if (item.question !== undefined) out.question = clipText(item.question, 3990)
  if (item.botName !== undefined) out.botName = clipText(item.botName, 250)
  if (item.itemNumber !== undefined) out.itemNumber = item.itemNumber
  if (item.hostLabel !== undefined) out.hostLabel = clipText(item.hostLabel, 200)
  if (isAvatarKey(item.avatarKey)) out.avatarKey = item.avatarKey
  if (isAvatarBg(item.avatarBg)) out.avatarBg = item.avatarBg
  if (isAvatarEmoji(item.avatarEmoji)) out.avatarEmoji = item.avatarEmoji
  const target = sanitizeJumpTarget(item.target)
  if (target) out.target = target
  return out
}

function sanitizeJumpTarget(target: JumpTarget | undefined): JumpTarget | undefined {
  if (!target) return undefined
  const environment =
    typeof target.environment === 'string' && isValidEnvironmentSelector(target.environment)
      ? target.environment
      : undefined
  if (target.type === 'terminal') {
    const terminalId = sanitizeTargetId(target.terminalId, 512)
    if (!terminalId) return undefined
    const workspaceId = sanitizeTargetId(target.workspaceId, 512)
    return {
      type: 'terminal',
      terminalId,
      ...(workspaceId ? { workspaceId } : {}),
      ...(environment ? { environment } : {})
    }
  }
  if (target.type === 'workspace') {
    const workspaceId = sanitizeTargetId(target.workspaceId, 512)
    return workspaceId
      ? { type: 'workspace', workspaceId, ...(environment ? { environment } : {}) }
      : undefined
  }
  if (target.type === 'bot_chat') {
    const bot = sanitizeTargetId(target.bot, 256)
    if (!bot) return undefined
    const rawChatId = sanitizeTargetId(target.chatId, 512)
    // Chat ids that look like flags are rejected (positional CLI safety).
    const chatId = rawChatId && !rawChatId.startsWith('-') ? rawChatId : undefined
    // Remote targets may omit chatId (opening the Bot's desktop window);
    // local targets still require a specific chat id.
    if (!environment && !chatId) return undefined
    const botId = sanitizeTargetId(target.botId, 256)
    const environmentId = sanitizeTargetId(target.environmentId, 256)
    const workspaceId = sanitizeTargetId(target.workspaceId, 512)
    return {
      type: 'bot_chat',
      bot,
      ...(chatId ? { chatId } : {}),
      ...(environment ? { environment } : {}),
      ...(botId ? { botId } : {}),
      ...(environmentId ? { environmentId } : {}),
      ...(workspaceId ? { workspaceId } : {})
    }
  }
  return undefined
}

function sanitizeTargetId(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  // Reject raw control characters before `clipText` collapses whitespace, so
  // newlines/tabs/line separators can never slip into a jump target id.
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value)) return undefined
  const cleaned = clipText(value, max)
  if (!cleaned) return undefined
  return cleaned
}

export class AgentIslandRuntime {
  private readonly orca: OrcaWorkerApi
  private readonly overrides: RuntimeOverrides
  private readonly now: () => number
  private readonly host: HostClient
  private readonly tracker: AgentTracker
  private readonly botTracker: BotTracker
  private readonly remoteTracker: RemoteTracker
  private readonly helper: HelperManager
  private readonly cli: OrcaCli | null
  private readonly disposables: { dispose(): void }[] = []

  private readonly botAvatars: BotAvatarResolver
  private initialAvatarSnapshot: BotAvatarSnapshot | null = null
  private suppressDockEdgeClear: string | null = null
  private lastPanelStateSignature: string | null = null
  private batchingAdaptive = false
  private adaptiveChanged = false
  private settings: IslandSettings = { ...DEFAULT_SETTINGS }
  private customPosition: IslandPosition | null = null
  private remoteBotAvatars: Record<string, RemoteBotAvatarOverride> = {}
  private islandVisible = true
  private helperEnabled = false
  private theme: ThemeMode = 'dark'
  private orcaVisible = true
  private orcaFocused = true
  private snapshotSeq = 0
  private disposed = false
  private activated = false
  private lastNotifyAt = new Map<string, number>()
  private lastTerminalNotifySignature = new Map<string, string>()
  private lastAgentBurstAt = new Map<string, { at: number; entryId: string }>()
  private cliResolveError: unknown = null
  private actionInFlight: Promise<unknown> | null = null
  private helperMaintenanceInFlight = new Set<Promise<unknown>>()

  constructor(orca: OrcaWorkerApi, overrides: RuntimeOverrides = {}) {
    this.orca = orca
    this.overrides = overrides
    this.now = overrides.now ?? (() => Date.now())
    const log = (message: string): void => this.log(message)

    // Typed facade over the dynamic host surface. Every caller checks
    // `host.has` first and catches rejections.
    this.host = {
      has: (method: string): boolean => {
        try {
          return this.orca.host.has(method)
        } catch {
          return false
        }
      },
      call: async <T>(method: string, params?: unknown): Promise<T> => {
        const call = this.orca.host.call.bind(this.orca.host) as unknown as (
          m: string,
          p?: unknown
        ) => Promise<unknown>
        return (await call(method, params)) as T
      }
    }

    this.cli = overrides.cli ?? null

    const helperOptions: HelperManagerOptions = {
      ...(overrides.platform !== undefined ? { platform: overrides.platform } : {}),
      ...(overrides.nodePlatform ? { nodePlatform: overrides.nodePlatform } : {}),
      ...(overrides.arch ? { arch: overrides.arch } : {}),
      ...(overrides.env ? { env: overrides.env } : {}),
      ...(overrides.homeDir ? { homeDir: overrides.homeDir } : {}),
      ...(overrides.manifest ? { manifest: overrides.manifest } : {}),
      ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
      ...(overrides.spawn ? { spawn: overrides.spawn } : {}),
      ...(overrides.helperReadyTimeoutMs !== undefined
        ? { readyTimeoutMs: overrides.helperReadyTimeoutMs }
        : {}),
      ...(overrides.helperStopTimeoutMs !== undefined
        ? { stopTimeoutMs: overrides.helperStopTimeoutMs }
        : {}),
      now: this.now,
      log,
      getLanguage: () => this.uiLanguage(),
      onChange: (reason) => this.onHelperChange(reason),
      onMessage: (message) => this.onHelperMessage(message)
    }
    this.helper =
      overrides.helper ??
      new HelperManager(helperOptions)

    this.tracker = new AgentTracker({
      host: this.host,
      now: this.now,
      log,
      getLanguage: () => this.uiLanguage(),
      onChange: (reason) => this.pushState(`agent:${reason}`)
    })

    this.botAvatars =
      overrides.avatarResolver ??
      new BotAvatarStore({
        ...(overrides.homeDir !== undefined ? { homeDir: overrides.homeDir } : {}),
        ...(overrides.env ? { env: overrides.env } : {}),
        ...(overrides.nodePlatform ? { platform: overrides.nodePlatform } : {}),
        ...(overrides.avatarAssetsDir !== undefined
          ? { orcaAssetsDir: overrides.avatarAssetsDir }
          : {}),
        log: (message) => log(message)
      })
    const cliBridge: BotCli = {
      listBots: () => this.getCli().listBots(),
      listItems: (bot, options) => this.getCli().listItems(bot, options),
      listChats: (bot, options) => this.getCli().listChats(bot, options)
    }
    let remoteTrackerForBot: RemoteTracker | undefined
    this.botTracker = new BotTracker({
      cli: cliBridge,
      avatars: this.botAvatars,
      now: this.now,
      log,
      getLanguage: () => this.uiLanguage(),
      onChange: (reason) => this.onTrackerChange('bot', reason),
      onNeedsYou: (items) => this.notifyNeedsYou(items),
      resolveEnvironmentId: (selector) => {
        const tracker = remoteTrackerForBot
        if (!tracker || !selector) return undefined
        try {
          for (const server of tracker.getServers()) {
            if (!server.id) continue
            if (
              server.selector === selector ||
              server.name === selector ||
              `runtime:${server.id}` === selector
            ) {
              return server.id
            }
          }
        } catch {
          // Discovery must never break Bot polling.
        }
        return undefined
      },
      enabled: true,
      ...(overrides.botPollIntervalMs !== undefined
        ? { baseIntervalMs: overrides.botPollIntervalMs }
        : {}),
      ...(overrides.botThrottledIntervalMs !== undefined
        ? { throttledIntervalMs: overrides.botThrottledIntervalMs }
        : {}),
      ...(overrides.botActiveChatWindowMs !== undefined
        ? { activeChatWindowMs: overrides.botActiveChatWindowMs }
        : {}),
      adaptive: { islandVisible: false, orcaVisible: true, orcaFocused: true },
      ...(overrides.botTrackerOptions ?? {})
    })
    const remoteCli: RemoteCli = {
      listEnvironments: async () => {
        const cli = this.getCli()
        return typeof cli.listEnvironments === 'function' ? cli.listEnvironments() : []
      },
      listWorktreePs: async (environment) => {
        const cli = this.getCli()
        return typeof cli.listWorktreePs === 'function' ? cli.listWorktreePs(environment) : []
      }
    }
    this.remoteTracker = new RemoteTracker({
      cli: remoteCli,
      now: this.now,
      log,
      onChange: (reason) => this.onTrackerChange('remote', reason),
      onUnreadDone: (items) => this.notifyRemoteDone(items),
      enabled: true,
      discoverBotServers: async () => {
        const known = this.botTracker.getRemoteServers()
        if (known.length > 0) return known
        if (!this.settings.enableBotMonitor) return []
        // Before BotTracker's first poll completes, read `bot list` directly so
        // bot-only remote servers are discovered on the very first remote poll.
        if (this.botTracker.getStatus().lastPolledAt !== null) return []
        try {
          const bots = await this.getCli().listBots()
          return bots.flatMap((bot) => (bot.remote && bot.server ? [bot.server] : []))
        } catch {
          return []
        }
      },
      getRemoteBotCount: () => this.botTracker.getStatus().remoteBots ?? 0,
      resolveBotId: (selector, botName) => this.botTracker.getRemoteBotId(selector, botName),
      ...(overrides.remotePollIntervalMs !== undefined
        ? { baseIntervalMs: overrides.remotePollIntervalMs }
        : {}),
      ...(overrides.remoteThrottledIntervalMs !== undefined
        ? { throttledIntervalMs: overrides.remoteThrottledIntervalMs }
        : {}),
      adaptive: { islandVisible: false, orcaVisible: true, orcaFocused: true },
      ...(overrides.remoteTrackerOptions ?? {})
    })
    remoteTrackerForBot = this.remoteTracker
  }

  // -------------------------------------------------------------------------
  // Activation / deactivation
  // -------------------------------------------------------------------------

  async activate(): Promise<void> {
    if (this.activated) return
    this.activated = true

    await this.loadSettings()
    await this.loadStorageFlags()

    // Refresh the local Bot avatar index once before the first state frame so
    // AgentTracker rows already have Bot avatars/names even when the Bot
    // monitor is disabled or its first poll has not completed yet.
    try {
      this.initialAvatarSnapshot = await this.botAvatars.refresh()
    } catch {
      this.log('本地 Bot 头像索引初始化失败，已忽略')
    }

    this.registerCommandHandlers()
    this.registerPanelHandlers()
    this.registerEventHandlers()
    this.registerThemeAndSettingsListeners()

    try {
      await this.helper.detect()
    } catch (error) {
      this.log(`Helper 检测失败：${describeError(error)}`)
    }

    if (!this.overrides.skipSnapshot) {
      try {
        await this.tracker.init()
      } catch (error) {
        this.log(`初始快照失败：${describeError(error)}`)
      }
    }

    this.applySettingsSideEffects(this.settings, this.settings, true)
    this.pushState('activate')

    // Start the Bot and Remote Server monitor loops (no-ops until enabled).
    // The first poll never notifies, so activation is quiet.
    this.botTracker.start()
    this.remoteTracker.start()

    if (this.helperEnabled && this.islandVisible) {
      try {
        await this.tryStartIfAvailable()
      } catch (error) {
        this.log(`自动启动 Helper 失败：${describeError(error)}`)
      }
    }
    this.pushState('activated')
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.botTracker.stop()
    this.tracker.dispose()
    this.remoteTracker.stop()
    for (const disposable of this.disposables.splice(0)) {
      try {
        disposable.dispose()
      } catch {
        // Disposal is best effort.
      }
    }
    try {
      await this.helper.dispose()
    } catch (error) {
      this.log(`停止 Helper 失败：${describeError(error)}`)
    }
  }

  /** Test helper: resolves after pending microtasks of an action settle. */
  async flushState(): Promise<void> {
    if (this.actionInFlight) {
      try {
        await this.actionInFlight
      } catch {
        // Callers inspect the returned action result instead.
      }
    }
    this.pushState('flush')
  }

  private log(message: string): void {
    try {
      this.orca.log(`[agent-island] ${message}`)
    } catch {
      // Logging must never throw.
    }
  }

  /** Current UI language (unknown/missing values fall back to zh-CN). */
  private uiLanguage(): UiLanguage {
    return normalizeLanguage(this.settings.language)
  }

  private getCli(): OrcaCli {
    if (this.cli) return this.cli
    if (!this.cliInstance) {
      try {
        this.cliInstance = createOrcaCli({
          ...(this.overrides.env ? { env: this.overrides.env } : {}),
          ...(this.overrides.nodePlatform ? { platform: this.overrides.nodePlatform } : {})
        })
        this.cliResolveError = null
      } catch (error) {
        this.cliResolveError = error
        throw error
      }
    }
    return this.cliInstance
  }
  private cliInstance: OrcaCli | null = null

  // -------------------------------------------------------------------------
  // Settings & storage
  // -------------------------------------------------------------------------

  private async loadSettings(): Promise<void> {
    let raw: unknown = null
    if (this.host.has('settings.get')) {
      try {
        const result = await this.host.call<{ settings?: Record<string, JsonValue> }>('settings.get')
        raw = isRecord(result) ? result.settings : null
      } catch (error) {
        this.log(`读取设置失败：${describeError(error)}`)
      }
    }
    this.settings = parseSettings(raw ?? this.settings)
    this.helper.setCustomPath(this.settings.helperBinaryPath)
  }

  private async loadStorageFlags(): Promise<void> {
    try {
      const visible = await this.orca.storage.get(VISIBLE_STORAGE_KEY)
      if (typeof visible === 'boolean') this.islandVisible = visible
    } catch (error) {
      this.log(`读取 islandVisible 失败：${describeError(error)}`)
    }
    try {
      const enabled = await this.orca.storage.get(HELPER_ENABLED_STORAGE_KEY)
      if (typeof enabled === 'boolean') this.helperEnabled = enabled
    } catch (error) {
      this.log(`读取 helperEnabled 失败：${describeError(error)}`)
    }
    try {
      const theme = await this.orca.storage.get(THEME_STORAGE_KEY)
      if (theme === 'light' || theme === 'dark') this.theme = theme
    } catch (error) {
      this.log(`读取 islandTheme 失败：${describeError(error)}`)
    }
    try {
      const position = await this.orca.storage.get(POSITION_STORAGE_KEY)
      this.customPosition = sanitizeStoredPosition(position)
    } catch (error) {
      this.log(`读取 islandPosition 失败：${describeError(error)}`)
    }
    try {
      const remoteBotAvatars = await this.orca.storage.get(REMOTE_BOT_AVATARS_STORAGE_KEY)
      this.remoteBotAvatars = sanitizeRemoteBotAvatars(remoteBotAvatars)
    } catch (error) {
      this.log(`读取 ${REMOTE_BOT_AVATARS_STORAGE_KEY} 失败：${describeError(error)}`)
    }
  }

  /** Local mascot/asset options shared by the resolver and picker cache. */
  private avatarSpecOptions(): AvatarSpecOptions {
    const overrides = this.overrides
    return {
      ...(overrides.homeDir !== undefined ? { homeDir: overrides.homeDir } : {}),
      ...(overrides.env ? { env: overrides.env } : {}),
      ...(overrides.nodePlatform ? { platform: overrides.nodePlatform } : {}),
      ...(overrides.avatarAssetsDir !== undefined
        ? { orcaAssetsDir: overrides.avatarAssetsDir }
        : {})
    }
  }

  private async persistRemoteBotAvatars(): Promise<void> {
    try {
      const safe = sanitizeRemoteBotAvatars(this.remoteBotAvatars)
      this.remoteBotAvatars = safe
      await this.orca.storage.set(
        REMOTE_BOT_AVATARS_STORAGE_KEY,
        safe as unknown as JsonValue
      )
    } catch (error) {
      this.log(`写入 ${REMOTE_BOT_AVATARS_STORAGE_KEY} 失败：${describeError(error)}`)
    }
  }

  private async persistPosition(position: IslandPosition | null): Promise<void> {
    try {
      await this.orca.storage.set(POSITION_STORAGE_KEY, position as unknown as JsonValue)
    } catch (error) {
      this.log(`写入 ${POSITION_STORAGE_KEY} 失败：${describeError(error)}`)
    }
  }

  private async persistTheme(mode: ThemeMode): Promise<void> {
    try {
      await this.orca.storage.set(THEME_STORAGE_KEY, mode)
    } catch (error) {
      this.log(`写入 ${THEME_STORAGE_KEY} 失败：${describeError(error)}`)
    }
  }

  private async persistFlag(key: string, value: boolean): Promise<void> {
    try {
      await this.orca.storage.set(key, value)
    } catch (error) {
      this.log(`写入 ${key} 失败：${describeError(error)}`)
    }
  }

  private async writeSetting(key: keyof IslandSettings, value: JsonValue): Promise<void> {
    if (!this.host.has('settings.set')) return
    try {
      await this.host.call('settings.set', { key, value })
    } catch (error) {
      this.log(`写入设置 ${key} 失败：${describeError(error)}`)
    }
  }

  private registerThemeAndSettingsListeners(): void {
    try {
      const disposable = this.orca.settings.onDidChange(() => {
        void (async () => {
          const previous = this.settings
          await this.loadSettings()
          this.applySettingsSideEffects(previous, this.settings, false)
        })().catch((error) => this.log(`设置变更处理失败：${describeError(error)}`))
      })
      this.disposables.push(disposable)
    } catch (error) {
      this.log(`订阅设置变更失败：${describeError(error)}`)
    }
  }

  private applySettingsSideEffects(
    previous: IslandSettings,
    next: IslandSettings,
    initial: boolean
  ): void {
    this.botTracker.setEnabled(next.enableBotMonitor)
    this.botTracker.setRemoteMonitorEnabled(next.enableRemoteMonitor)
    this.remoteTracker.setEnabled(next.enableRemoteMonitor)
    this.helper.setCustomPath(next.helperBinaryPath)
    this.updateBotAdaptive()
    if (!initial && previous.dockEdge !== next.dockEdge) {
      if (this.suppressDockEdgeClear === next.dockEdge) {
        this.suppressDockEdgeClear = null
      } else {
        this.suppressDockEdgeClear = null
        this.customPosition = null
        void this.persistPosition(null)
      }
    } else if (
      !initial &&
      this.suppressDockEdgeClear !== null &&
      next.dockEdge === this.suppressDockEdgeClear
    ) {
      // The helper write echo arrived without an edge delta (the runtime had
      // already applied dock_moved synchronously); consume the marker.
      this.suppressDockEdgeClear = null
    }
    if (!initial && previous.helperBinaryPath !== next.helperBinaryPath) {
      void this.handleCustomPathChanged().catch((error) =>
        this.log(`应用 Helper 路径失败：${describeError(error)}`)
      )
    }
    if (!initial) this.pushState('settings')
  }

  private trackHelperMaintenance<T>(run: () => Promise<T>): Promise<T> {
    const promise = run()
    this.helperMaintenanceInFlight.add(promise)
    const clear = (): void => {
      this.helperMaintenanceInFlight.delete(promise)
    }
    void promise.then(clear, clear)
    return promise
  }

  private async waitForHelperMaintenanceIdle(): Promise<void> {
    // Wait for every in-flight maintenance operation AND the manager's own
    // maintenance flags before applying a path change.
    while (this.helperMaintenanceInFlight.size > 0 || this.helper.isMaintenanceBusy) {
      const pending = [...this.helperMaintenanceInFlight]
      if (pending.length > 0) {
        await Promise.allSettled(pending)
        continue
      }
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }

  private async handleCustomPathChanged(): Promise<void> {
    // Serialize path changes behind any in-flight download/redownload/cleanup/restart.
    await this.waitForHelperMaintenanceIdle()
    const before = this.helper.getStatus()
    if (before.running || before.phase === 'starting' || this.helper.hasTrackedProcess) {
      // stop() waits for an in-progress start to settle and for a confirmed exit.
      const stopped = await this.helper.stop('custom-path-changed')
      if (this.helper.hasBlockedTrackedProcess) {
        // Stop was not confirmed: wait once for the real exit, then retry once.
        await this.helper.waitForTrackedProcessExit(5000)
      }
      if (this.helper.hasTrackedProcess) {
        // Still tracked: keep the visible stop_failed state and do not start.
        this.pushState('custom-path')
        return
      }
      void stopped
    }
    // Wait again before detecting in case another maintenance operation started.
    await this.waitForHelperMaintenanceIdle()
    let status = await this.helper.detect()
    if (this.helper.hasBlockedTrackedProcess) {
      await this.helper.waitForTrackedProcessExit(5000)
      if (this.helper.hasTrackedProcess) {
        this.pushState('custom-path')
        return
      }
      await this.waitForHelperMaintenanceIdle()
      status = await this.helper.detect()
    }
    if (status.phase === 'ready' && this.helperEnabled && this.islandVisible) {
      // Wait again before starting; re-validate the ready state against the
      // current custom path after any wait.
      await this.waitForHelperMaintenanceIdle()
      status = this.helper.getStatus()
      if (status.phase !== 'ready' || !this.helper.isReadyStateValid()) {
        status = await this.helper.detect()
      }
      if (status.phase === 'ready' && this.helper.isReadyStateValid()) {
        const started = await this.helper.start()
        if (started.phase === 'running') {
          await this.persistFlag(HELPER_ENABLED_STORAGE_KEY, true)
        }
      }
    }
    this.pushState('custom-path')
  }

  // -------------------------------------------------------------------------
  // Helper bridge
  // -------------------------------------------------------------------------

  private onHelperChange(reason: string): void {
    this.pushState(`helper:${reason}`)
  }

  private onHelperMessage(message: HelperToWorkerMessage): void {
    switch (message.type) {
      case 'focus_terminal': {
        if (message.itemId) this.markItemRead(message.itemId)
        const entry = message.itemId ? this.findAnyEntry(message.itemId) : undefined
        const environment =
          entry?.target &&
          (entry.target.type === 'terminal' || entry.target.type === 'workspace') &&
          entry.target.environment
            ? entry.target.environment
            : undefined
        const target: JumpTarget = {
          type: 'terminal',
          terminalId: message.terminalId,
          ...(message.workspaceId
            ? { workspaceId: message.workspaceId }
            : entry?.target?.type === 'terminal' && entry.target.workspaceId
              ? { workspaceId: entry.target.workspaceId }
              : {}),
          ...(environment ? { environment } : {})
        }
        void this.runJump(target).catch((error) => this.log(`focus_terminal 失败：${describeError(error)}`))
        break
      }
      case 'focus_workspace': {
        if (message.itemId) this.markItemRead(message.itemId)
        const entry = message.itemId ? this.findAnyEntry(message.itemId) : undefined
        const environment =
          entry?.target && entry.target.type === 'workspace' ? entry.target.environment : undefined
        void this.runJump({
          type: 'workspace',
          workspaceId: message.workspaceId,
          ...(environment ? { environment } : {})
        }).catch((error) => this.log(`focus_workspace 失败：${describeError(error)}`))
        break
      }
      case 'open_bot_chat': {
        if (message.itemId) this.markItemRead(message.itemId)
        const entry = message.itemId ? this.findAnyEntry(message.itemId) : undefined
        const entryTarget =
          entry?.target && entry.target.type === 'bot_chat' ? entry.target : undefined
        const environment = entryTarget?.environment
        void this.runJump({
          type: 'bot_chat',
          bot: message.bot,
          ...(message.chatId ? { chatId: message.chatId } : {}),
          ...(environment ? { environment } : {}),
          ...(entryTarget?.botId ? { botId: entryTarget.botId } : {}),
          ...(entryTarget?.environmentId ? { environmentId: entryTarget.environmentId } : {}),
          ...(entryTarget?.workspaceId ? { workspaceId: entryTarget.workspaceId } : {})
        }).catch((error) => this.log(`open_bot_chat 失败：${describeError(error)}`))
        break
      }
      case 'dismiss_done': {
        if (message.all === true) {
          this.tracker.markAllRead()
          this.remoteTracker.markAllRead()
        } else if (message.itemId) {
          this.markItemRead(message.itemId)
        }
        break
      }
      case 'dock_moved': {
        const edgeChanged = this.settings.dockEdge !== message.edge
        const hasCoords =
          typeof message.x === 'number' &&
          Number.isFinite(message.x) &&
          typeof message.y === 'number' &&
          Number.isFinite(message.y)
        const nextPosition = hasCoords
          ? sanitizeStoredPosition({ x: message.x, y: message.y })
          : null
        const positionChanged = !samePosition(this.customPosition, nextPosition)
        if (!edgeChanged && !positionChanged) break
        if (edgeChanged) {
          this.settings = applySettingsPatch(this.settings, { dockEdge: message.edge })
          this.suppressDockEdgeClear = message.edge
        }
        // Update customPosition synchronously before writing settings so the
        // asynchronous settings.onDidChange echo can never clear it.
        this.customPosition = nextPosition
        void this.persistPosition(nextPosition)
        if (edgeChanged) {
          void this.writeSetting('dockEdge', message.edge).catch(() => {})
        }
        this.pushState('dock-moved')
        break
      }
      case 'orca_visibility_changed': {
        // Returning to Orca must not clear unread items; only explicit
        // dismiss / jump or leaving a workspace clears them.
        this.orcaVisible = message.orcaVisible
        this.orcaFocused = message.orcaFocused
        this.updateBotAdaptive()
        this.pushState('orca-visibility')
        break
      }
      case 'ready': {
        this.log(`Helper 就绪：v${message.helperVersion} (${message.platform})`)
        this.pushState('helper-ready')
        break
      }
      case 'error': {
        this.log(`Helper 报告错误：${message.code} ${message.message}`)
        this.pushState('helper-error')
        break
      }
    }
  }

  private onTrackerChange(scope: string, reason: string): void {
    if (this.batchingAdaptive && reason === 'adaptive') {
      this.adaptiveChanged = true
      return
    }
    this.pushState(`${scope}:${reason}`)
  }

  private updateBotAdaptive(): void {
    const adaptive = {
      islandVisible: this.computeIslandShown(),
      orcaVisible: this.orcaVisible,
      orcaFocused: this.orcaFocused
    }
    // Update both trackers as one batch so an adaptive transition produces a
    // single panel push instead of one per tracker.
    this.batchingAdaptive = true
    this.adaptiveChanged = false
    try {
      this.botTracker.setAdaptiveState(adaptive)
      this.remoteTracker.setAdaptiveState(adaptive)
    } finally {
      this.batchingAdaptive = false
    }
    if (this.adaptiveChanged) {
      this.adaptiveChanged = false
      this.pushState('adaptive')
    }
  }

  /** Whether the floating island is actually on screen right now. */
  private computeIslandShown(): boolean {
    if (!this.islandVisible) return false
    if (!this.helper.getStatus().running) return false
    switch (this.settings.visibility) {
      case 'always':
        return true
      case 'when-unfocused':
        return !this.orcaFocused
      case 'when-minimized':
      default:
        return !this.orcaVisible
    }
  }

  private async tryStartIfAvailable(): Promise<HelperStatusView> {
    let status = this.helper.getStatus()
    if (
      status.running ||
      status.phase === 'starting' ||
      status.phase === 'downloading' ||
      status.phase === 'verifying'
    ) {
      return status
    }
    if (this.helper.hasBlockedTrackedProcess) {
      await this.helper.waitForTrackedProcessExit(5000)
      status = this.helper.getStatus()
      if (this.helper.hasTrackedProcess) return status
    }
    if (status.phase !== 'ready' || !this.helper.isReadyStateValid()) {
      status = await this.helper.detect()
    }
    if (this.helper.hasBlockedTrackedProcess) {
      await this.helper.waitForTrackedProcessExit(5000)
      if (this.helper.hasTrackedProcess) return this.helper.getStatus()
      status = await this.helper.detect()
    }
    if (status.phase === 'ready' && this.helper.isReadyStateValid()) {
      status = await this.helper.start()
      if (status.phase === 'running') {
        this.helperEnabled = true
        await this.persistFlag(HELPER_ENABLED_STORAGE_KEY, true)
      }
    }
    return status
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  private registerEventHandlers(): void {
    const on = (event: 'agent.status.changed' | 'workspace.created' | 'workspace.removed' | 'workspace.changed', handler: (payload: never) => void): void => {
      try {
        const disposable = this.orca.events.on(event, handler as (payload: unknown) => void)
        this.disposables.push(disposable)
      } catch (error) {
        this.log(`订阅事件 ${event} 失败：${describeError(error)}`)
      }
    }
    on('agent.status.changed', (payload: AgentStatusChangedPayload) => {
      void this.onAgentStatusChanged(payload).catch((error) =>
        this.log(`agent.status.changed 处理失败：${describeError(error)}`)
      )
    })
    on('workspace.created', (payload: WorkspaceCreatedPayload) => {
      void this.tracker
        .handleWorkspaceCreated(payload)
        .catch((error) => this.log(`workspace.created 处理失败：${describeError(error)}`))
    })
    on('workspace.removed', (payload: WorkspaceRemovedPayload) => {
      try {
        this.tracker.handleWorkspaceRemoved(payload)
      } catch (error) {
        this.log(`workspace.removed 处理失败：${describeError(error)}`)
      }
    })
    on('workspace.changed', (payload: WorkspaceChangedPayload) => {
      try {
        this.tracker.handleWorkspaceChanged(payload)
      } catch (error) {
        this.log(`workspace.changed 处理失败：${describeError(error)}`)
      }
    })
  }

  private async onAgentStatusChanged(payload: AgentStatusChangedPayload): Promise<void> {
    let transition: AgentTransition
    try {
      transition = this.tracker.handleAgentEvent(payload)
    } catch (error) {
      this.log(`agent.status.changed 处理失败：${describeError(error)}`)
      return
    }
    if (this.disposed || !this.settings.enableNotifications) return
    const entry = transition.entry
    const terminalSignature = transition.enteredTerminal
      ? `${entry.state}:${entry.finishedAt ?? entry.updatedAt}`
      : null
    if (
      terminalSignature &&
      this.lastTerminalNotifySignature.get(entry.id) === terminalSignature
    ) {
      return
    }
    if (
      transition.enteredTerminal &&
      this.tracker.hasTitleFallback(entry.id) &&
      this.host.has('agents.list')
    ) {
      try {
        await this.tracker.resolveTitleForNotification(entry.id)
      } catch {
        // Best-effort title backfill: never block or drop the notification.
      }
    }
    if (this.disposed || !this.settings.enableNotifications) return
    const live = this.tracker.getEntry(entry.id)
    if (!live) return
    if (
      transition.enteredTerminal &&
      (live.state !== transition.state || !isTerminalState(live.state))
    ) {
      return
    }
    const language = this.uiLanguage()
    if (transition.enteredTerminal) {
      this.notifyAgentEntry(live, 'terminal', language)
    } else if (transition.enteredNeedsAttention) {
      this.notifyAgentEntry(live, 'attention', language)
    }
  }

  private notifyAgentEntry(
    entry: IslandItemView,
    kind: 'terminal' | 'attention',
    language: UiLanguage
  ): void {
    if (this.disposed || !this.settings.enableNotifications) return
    const itemTitle =
      entry.title?.trim() || entry.workspaceName?.trim() || t(language, 'notify.agentFallback')
    const title = clipText(itemTitle, 70)
    const now = this.now()
    let cooldownKey: string
    let titleKey: MessageKey
    let bodyKey: MessageKey
    let signature: string | undefined
    if (kind === 'terminal') {
      if (!isTerminalState(entry.state)) return
      signature = `${entry.state}:${entry.finishedAt ?? entry.updatedAt}`
      if (this.lastTerminalNotifySignature.get(entry.id) === signature) return
      cooldownKey = `agent-terminal:${entry.id}`
      titleKey = entry.state === 'failed' ? 'notify.agentFailedTitle' : 'notify.agentDoneTitle'
      bodyKey = entry.state === 'failed' ? 'notify.agentFailedBody' : 'notify.agentDoneBody'
    } else {
      cooldownKey = `agent-attention:${entry.id}`
      titleKey = entry.state === 'blocked' ? 'notify.agentBlockedTitle' : 'notify.agentWaitingTitle'
      bodyKey = 'notify.agentAttentionBody'
    }
    const workspaceId = entry.workspaceId?.trim() ?? ''
    const burstKey = workspaceId ? `${workspaceId}\u0000${entry.state}\u0000${title}` : ''
    const previousBurst = burstKey ? this.lastAgentBurstAt.get(burstKey) : undefined
    const burstSuppressed =
      Boolean(burstKey) &&
      previousBurst !== undefined &&
      previousBurst.entryId !== entry.id &&
      now >= previousBurst.at &&
      now - previousBurst.at < NOTIFY_BURST_WINDOW_MS
    if (burstSuppressed) {
      if (signature) this.recordTerminalNotifySignature(entry.id, signature)
      return
    }
    const body = nonRepeatingNotifyBody(entry, title, language, bodyKey)
    const sent = this.notify(cooldownKey, t(language, titleKey, { title }), body)
    if (signature) this.recordTerminalNotifySignature(entry.id, signature)
    if (sent && burstKey) this.recordAgentBurst(burstKey, entry.id, now)
  }

  private recordTerminalNotifySignature(entryId: string, signature: string): void {
    if (this.lastTerminalNotifySignature.size >= NOTIFY_CACHE_LIMIT) {
      const oldest = this.lastTerminalNotifySignature.keys().next().value
      if (oldest !== undefined) this.lastTerminalNotifySignature.delete(oldest)
    }
    this.lastTerminalNotifySignature.set(entryId, signature)
  }

  private recordAgentBurst(key: string, entryId: string, now: number): void {
    if (this.lastAgentBurstAt.size >= NOTIFY_CACHE_LIMIT) {
      for (const [burstKey, value] of this.lastAgentBurstAt) {
        if (now < value.at || now - value.at >= NOTIFY_BURST_WINDOW_MS) {
          this.lastAgentBurstAt.delete(burstKey)
        }
      }
      while (this.lastAgentBurstAt.size >= NOTIFY_CACHE_LIMIT) {
        const oldest = this.lastAgentBurstAt.keys().next().value
        if (oldest === undefined) break
        this.lastAgentBurstAt.delete(oldest)
      }
    }
    this.lastAgentBurstAt.set(key, { at: now, entryId })
  }

  private notifyNeedsYou(items: IslandItemView[]): void {
    if (!this.settings.enableNotifications) return
    const language = this.uiLanguage()
    for (const item of items) {
      const bot = item.botName
        ? t(language, 'notify.botName', { name: item.botName })
        : t(language, 'notify.botFallback')
      const number = item.itemNumber !== undefined ? ` #${item.itemNumber}` : ''
      this.notify(
        `bot-needs-you:${item.id}`,
        clipText(t(language, 'notify.botNeedsYouTitle', { bot, number }), 70),
        clipText(item.question || item.title || t(language, 'notify.botNeedsYouBody'), 180)
      )
    }
  }

  private notifyRemoteDone(items: IslandItemView[]): void {
    if (!this.settings.enableNotifications) return
    const language = this.uiLanguage()
    for (const item of items) {
      if (item.state !== 'done' && item.state !== 'failed') continue
      const server = item.hostLabel
        ? t(language, 'notify.remoteServerSuffix', { host: item.hostLabel })
        : ''
      const title = clipText(
        item.title ||
          item.workspaceName ||
          t(language, 'notify.remoteAgentFallback'),
        60
      )
      if (item.state === 'failed') {
        this.notify(
          `remote-terminal:${item.id}`,
          t(language, 'notify.remoteFailedTitle', { server, title }),
          nonRepeatingNotifyBody(item, title, language, 'notify.remoteFailedBody')
        )
      } else {
        this.notify(
          `remote-terminal:${item.id}`,
          t(language, 'notify.remoteDoneTitle', { server, title }),
          nonRepeatingNotifyBody(item, title, language, 'notify.remoteDoneBody')
        )
      }
    }
  }

  private notify(key: string, title: string, body: string): boolean {
    if (!this.settings.enableNotifications) return false
    if (!this.host.has('notifications.show')) return false
    const now = this.now()
    const last = this.lastNotifyAt.get(key) ?? 0
    if (now - last < NOTIFY_COOLDOWN_MS) return false
    pruneNotifyCache(this.lastNotifyAt, now)
    this.lastNotifyAt.set(key, now)
    void this.host
      .call('notifications.show', { title: clipText(title, 120), body: clipText(body, 300) })
      .catch((error) => this.log(`notifications.show 失败：${describeError(error)}`))
    return true
  }

  // -------------------------------------------------------------------------
  // State & push
  // -------------------------------------------------------------------------

  /** Current local Bot avatar index for agent-item enrichment. */
  private currentAvatarSnapshot(): BotAvatarSnapshot | null | undefined {
    return (
      this.botTracker.getAvatarSnapshot() ??
      this.botAvatars.getSnapshot?.() ??
      this.initialAvatarSnapshot
    )
  }

  /** Enriches an AgentTracker item with local Bot avatar fields/name and a
   *  bot_chat jump target when the raw entry has no target or only a workspace
   *  fallback. Shared by panel state and jump handling so what the panel shows
   *  is exactly what clicking it opens. */
  private enrichAgentItem(
    raw: IslandItemView,
    avatarSnapshot: BotAvatarSnapshot | null | undefined
  ): IslandItemView {
    const workspacePath = this.tracker.getEntryWorkspacePath(raw.id)
    const record = matchBotRecordForAgentItem(raw, workspacePath, avatarSnapshot)
    let item = raw
    if (record) {
      item = applyBotAvatarFields(raw, record)
      if (!item.botName) item = { ...item, botName: record.name }
      const target = item.target
      // A structured Bot pane keeps its structured-agent-session chat id even
      // when AgentTracker also gives it a terminalId (initial or upgraded
      // target). Promote terminal/workspace targets to bot_chat so semantic
      // Bot filtering never drops an active Bot session from the island.
      const chatId = botChatIdFromPane(item, this.tracker.getEntryPaneKey(raw.id))
      if (chatId && (!target || target.type !== 'bot_chat')) {
        item = { ...item, target: { type: 'bot_chat', bot: record.name, chatId } }
      }
    }
    // Agents without a Bot avatar get their original PNG brand mark (SVG brand
    // marks are rendered inline by the panel/helper from the agent name).
    return withBrandAvatarFallback(item)
  }

  /** Builds the state view shown in the panel. */
  getState(): IslandStateView {
    const avatarSnapshot = this.currentAvatarSnapshot()
    const avatarOptions = this.avatarSpecOptions()
    const overrides = this.remoteBotAvatars
    const remoteBotMetas = this.botTracker.getRemoteBots()
    const visualByKey = new Map<string, RemoteBotVisual>()
    const remoteAvatarDataUris: Record<string, string> = {}
    const summaries = new Map<string, RemoteBotSummary>()

    const visualFor = (
      key: string,
      autoAvatar: unknown,
      autoAvatarColor: unknown
    ): RemoteBotVisual => {
      const cached = visualByKey.get(key)
      if (cached) return cached
      const visual = resolveRemoteBotVisual(
        key,
        autoAvatar,
        autoAvatarColor,
        overrides,
        avatarOptions
      )
      visualByKey.set(key, visual)
      if (visual.avatarKey && visual.dataUri) {
        remoteAvatarDataUris[visual.avatarKey] = visual.dataUri
      }
      return visual
    }

    for (const meta of remoteBotMetas) {
      const key = makeRemoteBotKey({
        ...(meta.id ? { botId: meta.id } : {}),
        selector: meta.selector,
        name: meta.name,
        hostLabel: meta.server.name || meta.selector
      })
      if (summaries.has(key)) continue
      const visual = visualFor(key, meta.avatar, meta.avatarColor)
      // Match RemoteTracker hostLabel normalization (collapse whitespace, cap 120).
      const metaServerName = clipText(meta.server.name || meta.selector || '', 120) || meta.selector || ''
      const metaPlaceholder = remoteBotPlaceholder({
        id: `remote:bot:${meta.selector}:${meta.name}`,
        kind: 'bot',
        title: '',
        botName: meta.name,
        hostLabel: metaServerName,
        target: { type: 'bot_chat', bot: meta.name, environment: meta.selector }
      })
      summaries.set(
        key,
        remoteBotSummary(
          {
            key,
            ...(meta.id ? { botId: meta.id } : {}),
            name: meta.name,
            serverName: metaServerName,
            selector: meta.selector,
            ...(metaPlaceholder
              ? {
                  placeholderText: metaPlaceholder.text,
                  placeholderColor: metaPlaceholder.color,
                  placeholderServerKey: metaPlaceholder.serverKey
                }
              : {}),
            meta
          },
          visual
        )
      )
    }

    const enrichRemoteBot = (item: IslandItemView): IslandItemView => {
      if (!isRemoteBotItem(item)) return item
      const descriptor = describeRemoteBotItem(item, remoteBotMetas)
      const meta = descriptor.meta
      const visual = visualFor(
        descriptor.key,
        meta ? meta.avatar : undefined,
        meta ? meta.avatarColor : undefined
      )
      const existing = summaries.get(descriptor.key)
      if (!existing) {
        summaries.set(descriptor.key, remoteBotSummary(descriptor, visual))
      } else {
        // A real row always wins for the placeholder identity (meta prefill
        // may differ in name/server whitespace); keep meta-derived visual /
        // override flags from the existing summary.
        const updated = { ...existing }
        if (descriptor.placeholderServerKey) {
          updated.placeholderText = descriptor.placeholderText
          updated.placeholderColor = descriptor.placeholderColor
          updated.placeholderServerKey = descriptor.placeholderServerKey
        } else {
          delete updated.placeholderText
          delete updated.placeholderColor
          delete updated.placeholderServerKey
        }
        summaries.set(descriptor.key, updated)
      }
      return applyRemoteBotVisual(item, visual)
    }

    const agentItems = this.tracker
      .getEntries()
      .map((raw) => this.enrichAgentItem(raw, avatarSnapshot))
    const remoteEntries = this.remoteTracker.getEntries()
    const remoteBotHomes = this.remoteTracker.getBotHomeEntries()
    const botItems = this.botTracker
      .getEntries()
      .map((item) => withRemoteBotWorkspace(item, remoteBotHomes))
      .map(enrichRemoteBot)
      .map(withBrandAvatarFallback)
    const remoteItems = remoteEntries
      .map(enrichRemoteBot)
      .map(withBrandAvatarFallback)
    const items = sortItems(dedupeBotItems(agentItems, botItems, remoteItems), this.settings.sortMode)
    const counts = countItems(items)
    const referencedAvatarKeys = new Set(
      items
        .map((item) => item.avatarKey)
        .filter((key): key is string => typeof key === 'string' && key.length > 0)
    )
    const avatarSource = avatarSnapshot?.dataUris ?? this.botTracker.getAvatarDataUris()
    const avatars: Record<string, string> = {}
    for (const key of [...referencedAvatarKeys].sort()) {
      const uri = brandAvatarDataUri(key) ?? remoteAvatarDataUris[key] ?? avatarSource[key]
      if (typeof uri === 'string' && uri.length > 0) avatars[key] = uri
    }
    const remoteBots = [...summaries.values()]
    const availableMascots = listAvailableMascots(avatarOptions)
    const helper = this.helper.getStatus()
    const botMonitor = this.botTracker.getStatus()
    const remoteMonitor = this.remoteTracker.getStatus()
    const language = this.uiLanguage()
    const degraded = !helper.running
    let degradedReason: string | null = null
    if (degraded) {
      degradedReason = helper.lastError
        ? t(language, 'error.degradedWithError', {
            title: helper.lastError.title,
            message: helper.lastError.message
          })
        : t(language, 'error.degradedReason', { summary: helperSummary(helper, language) })
    }
    return {
      generatedAt: this.now(),
      settings: { ...this.settings },
      islandVisible: this.islandVisible,
      counts,
      items,
      helper,
      botMonitor,
      remoteMonitor,
      remoteBots,
      availableMascots,
      degraded,
      degradedReason,
      protocolVersion: PROTOCOL_VERSION,
      platform: helper.platform,
      helperVersion: helper.version,
      customPosition: this.customPosition ? { ...this.customPosition } : null,
      avatars
    }
  }

  /** Sends the latest snapshot/config/theme to the helper, updates the status
   *  bar and posts the state to every open panel. Never throws. */
  pushState(reason = 'change'): void {
    if (this.disposed) return
    try {
      const state = this.getState()
      const historyWindowMs =
        CAPSULE_HISTORY_WINDOW_MS[this.settings.capsuleHistoryWindow] ??
        CAPSULE_HISTORY_WINDOW_MS['24h']
      // Issue #45: the floating island and Helper only render Orca Bot rows.
      // Terminal Agent rows stay in `state.items` for the console panel.
      const helperItems = state.items
        .filter(isSemanticBotItem)
        .filter((item) => {
          const active =
            item.state === 'working' || item.state === 'blocked' || item.state === 'waiting'
          if (active || item.unread) return true
          if (!Number.isFinite(historyWindowMs)) return true
          return state.generatedAt - item.updatedAt <= historyWindowMs
        })
        .slice(0, MAX_SNAPSHOT_ITEMS)
      const candidate: SnapshotMessage = {
        type: 'snapshot',
        seq: ++this.snapshotSeq,
        generatedAt: state.generatedAt,
        counts: countItems(helperItems),
        items: helperItems.map(toSnapshotItem)
      }
      const snapshot = fitSnapshotMessage(candidate)
      this.helper.setConfig({
        visible: this.islandVisible,
        visibility: this.settings.visibility,
        dockEdge: this.settings.dockEdge,
        monitorBot: this.settings.enableBotMonitor,
        position: this.customPosition ? { ...this.customPosition } : null,
        scale: this.settings.islandScale,
        language: this.uiLanguage()
      })
      this.helper.setTheme(this.theme)
      this.helper.setSnapshot(snapshot)
      this.helper.setAvatars(state.avatars ?? {})
      void this.updateStatusBar(state).catch((error) =>
        this.log(`statusBar.update 失败：${describeError(error)}`)
      )
      const panelSignature = panelStateSignature(state)
      if (panelSignature !== this.lastPanelStateSignature) {
        this.lastPanelStateSignature = panelSignature
        try {
          this.orca.panels.post(PANEL_STATE_EVENT, buildPanelPushState(state))
        } catch (error) {
          this.log(`panels.post 失败：${describeError(error)}`)
        }
      }
      this.updateBotAdaptive()
      void reason
    } catch (error) {
      this.log(`状态推送失败：${describeError(error)}`)
    }
  }

  private async updateStatusBar(state: IslandStateView): Promise<void> {
    if (!this.host.has('statusBar.update')) return
    const language = normalizeLanguage(state.settings.language)
    const counts: IslandCounts = state.counts
    const parts: string[] = []
    if (counts.needsYou > 0) {
      parts.push(t(language, 'statusBar.needsYou', { count: counts.needsYou }))
    }
    if (counts.unreadDone > 0) {
      parts.push(t(language, 'statusBar.done', { count: counts.unreadDone }))
    }
    if (counts.working > 0) {
      parts.push(t(language, 'statusBar.working', { count: counts.working }))
    }
    const text = parts.length > 0 ? t(language, 'statusBar.text', { parts: parts.join(' · ') }) : 'Agent Island'
    const tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' =
      counts.needsYou > 0
        ? 'warning'
        : counts.unreadDone > 0
          ? 'success'
          : counts.working > 0
            ? 'accent'
            : 'neutral'
    const helperLabel = state.helper.running
      ? t(language, 'statusBar.running')
      : helperSummary(state.helper, language)
    const off = this.islandVisible ? '' : t(language, 'statusBar.offSuffix')
    const tooltip = t(language, 'statusBar.tooltip', { helper: helperLabel, off })
    await this.host.call('statusBar.update', {
      id: STATUS_BAR_ID,
      text: clipText(text, 60),
      icon: 'agent',
      tone,
      tooltip: clipText(tooltip, 240),
      visible: true
    })
  }

  // -------------------------------------------------------------------------
  // Panel requests
  // -------------------------------------------------------------------------

  private registerPanelHandlers(): void {
    const handlers: Record<
      (typeof PANEL_REQUEST_NAMES)[number],
      (input: unknown) => Promise<unknown> | unknown
    > = {
      'island.getState': () => this.getState(),
      'island.refresh': () => this.handleRefreshRequest(),
      'island.toggle': (input) => this.handleToggleRequest(input),
      'island.dismiss': (input) => this.handleDismissRequest(input),
      'island.jump': (input) => this.handleJumpRequest(input),
      'island.settings.update': (input) => this.handleSettingsUpdateRequest(input),
      'island.theme.sync': (input) => this.handleThemeSyncRequest(input),
      'island.helper.download': () => this.handleHelperDownloadRequest(),
      'island.helper.restart': () => this.handleHelperRestartRequest(),
      'island.helper.redownload': () => this.handleHelperRedownloadRequest(),
      'island.helper.cleanup': () => this.handleHelperCleanupRequest(),
      'island.position.reset': () => this.handlePositionResetRequest(),
      'island.remoteBotAvatar.set': (input) => this.handleRemoteBotAvatarSetRequest(input)
    }
    for (const name of PANEL_REQUEST_NAMES) {
      try {
        const handler = (input: unknown): unknown => {
          const run = async (): Promise<unknown> => {
            try {
              return await handlers[name](input)
            } catch (error) {
              this.log(`请求 ${name} 失败：${describeError(error)}`)
              const language = this.uiLanguage()
              if (name === 'island.getState' || name === 'island.refresh') {
                return this.getState()
              }
              if (name === 'island.jump') {
                const failure: JumpResponse = {
                  ok: false,
                  target: null,
                  steps: [],
                  error: {
                    code: 'action_failed',
                    message: t(language, 'error.actionFailed', {
                      detail: describeError(error, language)
                    })
                  },
                  state: this.getState()
                }
                return failure
              }
              const failure: IslandActionResult = {
                ok: false,
                error: t(language, 'error.actionFailed', {
                  detail: describeError(error, language)
                }),
                state: this.getState()
              }
              return failure
            }
          }
          const promise = run()
          this.actionInFlight = promise
          void promise.finally(() => {
            if (this.actionInFlight === promise) this.actionInFlight = null
          })
          return promise
        }
        const disposable = this.orca.panels.handle(name, handler as never)
        this.disposables.push(disposable)
      } catch (error) {
        this.log(`注册面板请求 ${name} 失败：${describeError(error)}`)
      }
    }
  }

  private async handleRefreshRequest(): Promise<IslandStateView> {
    try {
      await this.tracker.refresh()
    } catch (error) {
      this.log(`刷新 Agent 状态失败：${describeError(error)}`)
    }
    if (this.settings.enableBotMonitor) {
      try {
        await this.botTracker.pollNow()
      } catch (error) {
        this.log(`刷新 Bot 状态失败：${describeError(error)}`)
      }
    }
    if (this.settings.enableRemoteMonitor) {
      try {
        await this.remoteTracker.pollNow()
      } catch (error) {
        this.log(`刷新远程服务器状态失败：${describeError(error)}`)
      }
    }
    const status = this.helper.getStatus()
    if (
      !status.running &&
      status.phase !== 'starting' &&
      status.phase !== 'downloading' &&
      status.phase !== 'verifying'
    ) {
      try {
        await this.helper.detect()
      } catch (error) {
        this.log(`重新检测 Helper 失败：${describeError(error)}`)
      }
    }
    this.pushState('refresh')
    return this.getState()
  }

  private async handleToggleRequest(input: unknown): Promise<IslandActionResult> {
    if (!isRecord(input) || typeof (input as Partial<IslandToggleInput>).visible !== 'boolean') {
      return {
        ok: false,
        error: t(this.uiLanguage(), 'error.missingVisible'),
        state: this.getState()
      }
    }
    return this.setIslandVisible((input as unknown as IslandToggleInput).visible)
  }

  private async handleDismissRequest(input: unknown): Promise<IslandActionResult> {
    const language = this.uiLanguage()
    let id: string | undefined
    let all = false
    if (input !== undefined && input !== null) {
      if (!isRecord(input)) {
        return { ok: false, error: t(language, 'error.invalidParams'), state: this.getState() }
      }
      const typed = input as IslandDismissInput
      if (typed.id !== undefined) {
        if (typeof typed.id !== 'string' || !typed.id.trim()) {
          return { ok: false, error: t(language, 'error.idRequired'), state: this.getState() }
        }
        id = typed.id
      }
      if (typed.all !== undefined) {
        if (typeof typed.all !== 'boolean') {
          return { ok: false, error: t(language, 'error.allBoolean'), state: this.getState() }
        }
        all = typed.all
      }
    }
    if (all) {
      this.tracker.markAllRead()
      this.remoteTracker.markAllRead()
    } else if (id) {
      this.markItemRead(id)
    } else {
      this.tracker.markAllRead()
      this.remoteTracker.markAllRead()
    }
    this.pushState('dismiss')
    return { ok: true, state: this.getState() }
  }

  private async handleJumpRequest(input: unknown): Promise<JumpResponse> {
    const id = isRecord(input) && typeof input.id === 'string' ? input.id.trim() : ''
    if (!id) {
      return {
        ok: false,
        target: null,
        steps: [],
        error: { code: 'invalid_params', message: t(this.uiLanguage(), 'error.missingItemId') },
        state: this.getState()
      }
    }
    return this.jumpToItem(id)
  }

  private async handleSettingsUpdateRequest(input: unknown): Promise<IslandActionResult> {
    const validated = validateSettingsPatch(input, this.uiLanguage())
    if (!validated.ok) {
      return { ok: false, error: validated.error, state: this.getState() }
    }
    const patch = validated.patch
    const previous = this.settings
    // Persist first so the Settings page and the panel never disagree.
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      await this.writeSetting(key as keyof IslandSettings, value as JsonValue)
    }
    this.settings = applySettingsPatch(this.settings, patch)
    this.applySettingsSideEffects(previous, this.settings, false)
    this.pushState('settings-update')
    return { ok: true, state: this.getState() }
  }

  private async handleThemeSyncRequest(input: unknown): Promise<IslandActionResult> {
    const language = this.uiLanguage()
    if (!isRecord(input)) {
      return { ok: false, error: t(language, 'error.invalidThemeInput'), state: this.getState() }
    }
    const mode = (input as Partial<IslandThemeSyncInput>).mode
    if (mode !== 'light' && mode !== 'dark') {
      return { ok: false, error: t(language, 'error.invalidThemeMode'), state: this.getState() }
    }
    await this.persistTheme(mode)
    if (this.theme !== mode) {
      this.theme = mode
      this.pushState('theme-sync')
    }
    return { ok: true, state: this.getState() }
  }

  private async handleHelperDownloadRequest(): Promise<IslandActionResult> {
    return this.downloadAndEnableHelper()
  }

  private async handleHelperRestartRequest(): Promise<IslandActionResult> {
    return this.restartHelper()
  }

  private async handleHelperRedownloadRequest(): Promise<IslandActionResult> {
    return this.redownloadHelper()
  }

  private async handleHelperCleanupRequest(): Promise<IslandActionResult> {
    return this.cleanupOldHelperVersions()
  }

  private async handlePositionResetRequest(): Promise<IslandActionResult> {
    this.customPosition = null
    await this.persistPosition(null)
    this.pushState('position-reset')
    return { ok: true, state: this.getState() }
  }

  private async handleRemoteBotAvatarSetRequest(input: unknown): Promise<IslandActionResult> {
    const language = this.uiLanguage()
    if (!isRecord(input)) {
      return {
        ok: false,
        error: t(language, 'remoteBots.errorInvalidInput'),
        state: this.getState()
      }
    }
    const rawKey = (input as Partial<IslandRemoteBotAvatarInput>).key
    if (!isValidRemoteBotAvatarKey(rawKey)) {
      return { ok: false, error: t(language, 'remoteBots.errorInvalidKey'), state: this.getState() }
    }
    const key = rawKey
    if (!Object.prototype.hasOwnProperty.call(input, 'avatar')) {
      return {
        ok: false,
        error: t(language, 'remoteBots.errorMissingAvatar'),
        state: this.getState()
      }
    }
    const typed = input as Partial<IslandRemoteBotAvatarInput>
    const rawColor = typed.avatarColor
    let avatarColor: string | undefined
    if (rawColor !== undefined && rawColor !== null) {
      if (!isAvatarBg(rawColor)) {
        return {
          ok: false,
          error: t(language, 'remoteBots.errorInvalidColor'),
          state: this.getState()
        }
      }
      avatarColor = rawColor
    }
    const rawAvatar = typed.avatar
    if (rawAvatar === null) {
      if (Object.prototype.hasOwnProperty.call(this.remoteBotAvatars, key)) {
        const next = { ...this.remoteBotAvatars }
        delete next[key]
        this.remoteBotAvatars = next
        await this.persistRemoteBotAvatars()
        this.pushState('remote-bot-avatar')
      }
      return { ok: true, state: this.getState() }
    }
    if (!isValidRemoteBotOverrideAvatar(rawAvatar)) {
      return {
        ok: false,
        error: t(language, 'remoteBots.errorInvalidMascot'),
        state: this.getState()
      }
    }
    if (
      !Object.prototype.hasOwnProperty.call(this.remoteBotAvatars, key) &&
      Object.keys(this.remoteBotAvatars).length >= MAX_REMOTE_BOT_AVATAR_OVERRIDES
    ) {
      return {
        ok: false,
        error: t(language, 'remoteBots.errorTooManyOverrides', {
          max: MAX_REMOTE_BOT_AVATAR_OVERRIDES
        }),
        state: this.getState()
      }
    }
    const next = { ...this.remoteBotAvatars }
    next[key] = avatarColor ? { avatar: rawAvatar, avatarColor } : { avatar: rawAvatar }
    this.remoteBotAvatars = sanitizeRemoteBotAvatars(next)
    await this.persistRemoteBotAvatars()
    this.pushState('remote-bot-avatar')
    return { ok: true, state: this.getState() }
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  private async setIslandVisible(visible: boolean): Promise<IslandActionResult> {
    this.islandVisible = visible
    await this.persistFlag(VISIBLE_STORAGE_KEY, visible)
    if (visible && this.helperEnabled) {
      try {
        await this.tryStartIfAvailable()
      } catch (error) {
        this.log(`启动 Helper 失败：${describeError(error)}`)
      }
    }
    this.pushState('toggle-island')
    return { ok: true, state: this.getState() }
  }

  private downloadAndEnableHelper(): Promise<IslandActionResult> {
    return this.trackHelperMaintenance(async () => {
      const status = await this.helper.downloadAndEnable()
      if (status.phase === 'running') {
        this.helperEnabled = true
        this.islandVisible = true
        await this.persistFlag(HELPER_ENABLED_STORAGE_KEY, true)
        await this.persistFlag(VISIBLE_STORAGE_KEY, true)
      }
      this.pushState('helper-download')
      const language = this.uiLanguage()
      const error =
        status.phase === 'running'
          ? undefined
          : status.lastError
            ? t(language, 'error.degradedWithError', {
                title: status.lastError.title,
                message: status.lastError.message
              })
            : t(language, 'error.helperStartFailed')
      return {
        ok: status.phase === 'running',
        ...(error ? { error } : {}),
        state: this.getState()
      }
    })
  }

  private restartHelper(): Promise<IslandActionResult> {
    return this.trackHelperMaintenance(async () => {
      const status = await this.helper.restart()
      if (status.phase === 'running') {
        this.helperEnabled = true
        this.islandVisible = true
        await this.persistFlag(HELPER_ENABLED_STORAGE_KEY, true)
        await this.persistFlag(VISIBLE_STORAGE_KEY, true)
      }
      this.pushState('helper-restart')
      const language = this.uiLanguage()
      const error =
        status.phase === 'running'
          ? undefined
          : status.lastError
            ? t(language, 'error.degradedWithError', {
                title: status.lastError.title,
                message: status.lastError.message
              })
            : t(language, 'error.helperNotStarted')
      return {
        ok: status.phase === 'running',
        ...(error ? { error } : {}),
        state: this.getState()
      }
    })
  }

  private redownloadHelper(): Promise<IslandActionResult> {
    return this.trackHelperMaintenance(async () => {
      const result = await this.helper.redownload()
      const status = result.status
      if (result.ok) {
        this.helperEnabled = true
        this.islandVisible = true
        await this.persistFlag(HELPER_ENABLED_STORAGE_KEY, true)
        await this.persistFlag(VISIBLE_STORAGE_KEY, true)
      }
      this.pushState('helper-redownload')
      const language = this.uiLanguage()
      const error = result.ok
        ? undefined
        : status.lastError
          ? t(language, 'error.degradedWithError', {
              title: status.lastError.title,
              message: status.lastError.message
            })
          : t(language, 'error.helperStartFailed')
      return {
        ok: result.ok,
        ...(error ? { error } : {}),
        state: this.getState()
      }
    })
  }

  private cleanupOldHelperVersions(): Promise<IslandActionResult> {
    return this.trackHelperMaintenance(async () => {
      const cleanup = await this.helper.cleanOldVersions()
      this.pushState('helper-cleanup')
      if (cleanup.error) {
        const language = this.uiLanguage()
        return {
          ok: false,
          error: cleanupReasonText(language, cleanup.error, cleanup.errorDetail),
          cleanup,
          state: this.getState()
        }
      }
      return { ok: true, cleanup, state: this.getState() }
    })
  }

  private jumpDeps(): JumpDeps {
    const cli = this.getCli()
    return {
      focusWindow: () => cli.focusMainWindow(),
      hasHost: (method) => this.host.has(method),
      callHost: (method, params) => this.host.call(method, params),
      openBotChat: (chatId, bot, environment) => cli.openBotChat(chatId, bot, environment),
      ...(typeof cli.listWindows === 'function'
        ? { listWindows: () => cli.listWindows() }
        : {}),
      ...(typeof cli.focusWindow === 'function'
        ? { focusWindowByKey: (windowKey: string) => cli.focusWindow(windowKey) }
        : {}),
      ...(typeof cli.openBotWindow === 'function'
        ? { openBotWindow: (bot: string, host?: string) => cli.openBotWindow(bot, host) }
        : {}),
      log: (message) => this.log(message)
    }
  }

  /** Executes a jump target (item id from the panel, or target from helper). */
  private findAnyEntry(id: string): IslandItemView | undefined {
    const rawEntry = this.tracker.getEntry(id)
    if (rawEntry) return this.enrichAgentItem(rawEntry, this.currentAvatarSnapshot())
    const botEntry = this.botTracker.getEntries().find((item) => item.id === id)
    if (botEntry) return withRemoteBotWorkspace(botEntry, this.remoteTracker.getBotHomeEntries())
    return this.remoteTracker.getEntries().find((item) => item.id === id)
  }

  private markItemRead(id: string): void {
    this.tracker.markRead(id)
    this.remoteTracker.markRead(id)
  }

  async jumpToItem(id: string): Promise<JumpResponse> {
    const entry = this.findAnyEntry(id)
    if (!entry) {
      return {
        ok: false,
        target: null,
        steps: [],
        error: { code: 'unknown_item', message: t(this.uiLanguage(), 'error.itemNotFound') },
        state: this.getState()
      }
    }
    if (entry.unread) this.markItemRead(entry.id)
    const target = entry.target
    if (!target) {
      return {
        ok: false,
        target: null,
        steps: [],
        error: { code: 'no_target', message: t(this.uiLanguage(), 'error.noTarget') },
        state: this.getState()
      }
    }
    return this.runJump(target)
  }

  /** Runs the click-to-jump sequence and pushes the latest state. Never throws. */
  async runJump(target: JumpTarget): Promise<JumpResponse> {
    let result: JumpResponse
    try {
      result = await executeJump(this.jumpDeps(), target, this.uiLanguage())
    } catch (error) {
      const language = this.uiLanguage()
      result = {
        ok: false,
        target,
        steps: [],
        error: {
          code: 'action_failed',
          message: t(language, 'error.jumpFailed', { detail: describeError(error, language) })
        }
      }
    }
    this.pushState('jump')
    return { ...result, state: this.getState() }
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  private registerCommandHandlers(): void {
    const register = (id: string, handler: () => Promise<string> | string): void => {
      try {
        const disposable = this.orca.commands.register(id, () => {
          const run = async (): Promise<string> => {
            try {
              return await handler()
            } catch (error) {
              this.log(`命令 ${id} 失败：${describeError(error)}`)
              const language = this.uiLanguage()
              return t(language, 'error.actionFailed', {
                detail: describeError(error, language)
              })
            }
          }
          const promise = run()
          this.actionInFlight = promise
          void promise.finally(() => {
            if (this.actionInFlight === promise) this.actionInFlight = null
          })
          return promise
        })
        this.disposables.push(disposable)
      } catch (error) {
        this.log(`注册命令 ${id} 失败：${describeError(error)}`)
      }
    }

    register('agent-island.toggle', async () => {
      const result = await this.setIslandVisible(!this.islandVisible)
      const helper = result.state.helper
      const language = this.uiLanguage()
      if (!this.islandVisible) return t(language, 'command.toggleOff')
      if (helper.running) return t(language, 'command.toggleOn')
      return t(language, 'command.toggleOnDegraded', {
        summary: helperSummary(helper, language)
      })
    })

    register('agent-island.open', async () => {
      return this.openConsole()
    })

    register('agent-island.helper.restart', async () => {
      const result = await this.restartHelper()
      const language = this.uiLanguage()
      if (result.ok) return t(language, 'command.helperRestarted')
      return t(language, 'command.helperNotStarted', {
        detail: result.error ?? helperSummary(result.state.helper, language)
      })
    })

    register('agent-island.refresh', async () => {
      const state = await this.handleRefreshRequest()
      const { counts } = state
      return t(normalizeLanguage(state.settings.language), 'command.refreshed', {
        needsYou: counts.needsYou,
        working: counts.working,
        unreadDone: counts.unreadDone,
        total: counts.total
      })
    })
  }

  private async openConsole(): Promise<string> {
    const cli = this.getCli()
    const language = this.uiLanguage()
    let key: string | null = null
    try {
      const plugins = await cli.listPlugins()
      const match = plugins.find(
        (plugin) => plugin.name === 'Agent Island' || /orca-agent-island/i.test(plugin.repository)
      )
      if (match) key = match.pluginKey
    } catch (error) {
      this.log(`查找插件 key 失败：${describeError(error)}`)
    }
    if (!key) return t(language, 'command.consoleNotFound')
    try {
      await cli.openPanel(key, PANEL_ID)
      return t(language, 'command.consoleOpened')
    } catch (error) {
      this.log(`打开控制台失败：${describeError(error)}`)
      return t(language, 'command.consoleOpenFailed', {
        detail: describeError(error, language)
      })
    }
  }
}

// ---------------------------------------------------------------------------
// Worker entry points
// ---------------------------------------------------------------------------

let activeRuntime: AgentIslandRuntime | null = null
let runtimeOverrides: RuntimeOverrides = {}

/** Test seam: overrides applied to the next `activate`. */
export function setRuntimeOverrides(overrides: RuntimeOverrides): void {
  runtimeOverrides = overrides
}

export async function activateWith(orca: OrcaWorkerApi, overrides: RuntimeOverrides = {}): Promise<AgentIslandRuntime> {
  if (activeRuntime) await activeRuntime.dispose()
  const runtime = new AgentIslandRuntime(orca, overrides)
  activeRuntime = runtime
  await runtime.activate()
  return runtime
}

/** Orca calls the DEFAULT export once when the worker starts. */
export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  try {
    await activateWith(orca, runtimeOverrides)
    runtimeOverrides = {}
  } catch (error) {
    try {
      orca.log(`[agent-island] 激活失败：${describeError(error)}`)
    } catch {
      // Nothing else to do.
    }
  }
}

/** Awaited by Orca (up to 2 s) before it stops the worker. */
export async function deactivate(): Promise<void> {
  const runtime = activeRuntime
  activeRuntime = null
  if (!runtime) return
  try {
    await runtime.dispose()
  } catch {
    // Best effort.
  }
}

export { normalizeHelperPath }
