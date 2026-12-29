// Pure presentation helpers for the control panel (also covered by tests).
// Every text helper accepts an optional UI language (defaults to zh-CN so the
// historical behaviour stays unchanged for callers that omit it).

import {
  DEFAULT_ISLAND_SCALE,
  type AgentState,
  type BotMonitorView,
  type CapsuleHistoryWindow,
  type DockEdge,
  type HelperCleanupResult,
  type HelperPhase,
  type HelperPlatform,
  type IslandItemView,
  type RemoteMonitorView,
  type RemoteServerState,
  type SortMode,
  type UiLanguage,
  type VisibilityMode
} from '../types'
import {
  cleanupReasonText,
  t,
  botHintIn,
  dockLabelIn,
  formatElapsedIn,
  formatRelativeTimeIn,
  phaseLabelIn,
  platformLabelIn,
  sourceLabelIn,
  stateLabelIn,
  targetLabelIn,
  visibilityLabelIn
} from '../i18n'

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Compact elapsed time: "42 秒", "3 分 12 秒", "2 小时 5 分", "3 天 4 小时". */
export function formatElapsed(ms: number, language: UiLanguage = 'zh-CN'): string {
  return formatElapsedIn(ms, language)
}

/** Compact byte size: "0 B", "512 B", "12.3 KiB", "4.25 MiB".
 *  Rounds at unit boundaries so 1023.6 B becomes 1.0 KiB and 1023.999 KiB
 *  becomes 1.00 MiB instead of "1024 B" / "1024.0 KiB". */
export function formatBytes(bytes: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) {
    const rounded = Math.round(bytes)
    return rounded < 1024 ? `${rounded} B` : '1.0 KiB'
  }
  const kib = bytes / 1024
  if (kib < 1024) {
    const roundedKib = Math.round(kib * 10) / 10
    return roundedKib < 1024 ? `${roundedKib.toFixed(1)} KiB` : '1.00 MiB'
  }
  const mib = kib / 1024
  if (mib < 1024) {
    const roundedMib = Math.round(mib * 100) / 100
    return roundedMib < 1024 ? `${roundedMib.toFixed(2)} MiB` : '1.00 GiB'
  }
  const gib = mib / 1024
  const roundedGib = Math.round(gib * 100) / 100
  return `${roundedGib.toFixed(2)} GiB`
}

/** Builds the user-visible notice for a cleanup result, including skipped
 *  versions/files and their reasons. When nothing was removed, no empty
 *  placeholder is shown. */
export function cleanupResultNotice(
  language: UiLanguage,
  cleanup: HelperCleanupResult
): { tone: 'info' | 'success' | 'warning'; text: string } {
  const removed = Array.isArray(cleanup.removedVersions) ? cleanup.removedVersions : []
  const skipped = Array.isArray(cleanup.skippedVersions) ? cleanup.skippedVersions : []
  const skippedFiles = Array.isArray(cleanup.skippedFiles) ? cleanup.skippedFiles : []
  const skippedReasons = Array.isArray(cleanup.skippedReasons) ? cleanup.skippedReasons : []
  const size = formatBytes(cleanup.freedBytes ?? 0)
  const detailsList: string[] = []
  for (const entry of skippedReasons) {
    detailsList.push(
      t(language, 'panel.helperCleanupDetail', {
        target: entry.version,
        reason: cleanupReasonText(language, entry.code, entry.detail)
      })
    )
  }
  for (const entry of skippedFiles) {
    detailsList.push(
      t(language, 'panel.helperCleanupDetail', {
        target: `${entry.version}/${entry.file}`,
        reason: cleanupReasonText(language, entry.code, entry.detail)
      })
    )
  }
  const details = detailsList.join('; ')
  if (removed.length === 0 && skipped.length === 0 && detailsList.length === 0) {
    return { tone: 'info', text: t(language, 'panel.helperCleanupNothing') }
  }
  if (removed.length === 0) {
    const skippedLabel =
      skipped.length > 0
        ? skipped.join(', ')
        : [...new Set(skippedFiles.map((entry) => entry.version))].join(', ')
    return {
      tone: 'warning',
      text: t(language, 'panel.helperCleanupSkipped', { skipped: skippedLabel, details })
    }
  }
  if (skipped.length > 0 || detailsList.length > 0) {
    const skippedLabel =
      skipped.length > 0
        ? skipped.join(', ')
        : [...new Set(skippedFiles.map((entry) => entry.version))].join(', ')
    return {
      tone: 'warning',
      text: t(language, 'panel.helperCleanupPartial', {
        versions: removed.join(', '),
        size,
        skipped: skippedLabel,
        details
      })
    }
  }
  return {
    tone: 'success',
    text: t(language, 'panel.helperCleanupDone', { versions: removed.join(', '), size })
  }
}

/** Token counts as compact text: 950, 1.2k, 12.3k, 1.25M. */
export function formatTokens(tokens: number | undefined | null): string {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens < 0) return '—'
  const n = Math.round(tokens)
  if (n < 1000) return String(n)
  if (n < 1_000_000) {
    const k = n / 1000
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}k`
  }
  const m = n / 1_000_000
  return `${m >= 100 ? Math.round(m) : m.toFixed(2).replace(/\.?0+$/, '')}M`
}

/** Relative time; `null`/invalid renders the fallback. */
export function formatRelativeTime(
  ts: number | null | undefined,
  now: number,
  fallback = '—',
  language: UiLanguage = 'zh-CN'
): string {
  return formatRelativeTimeIn(ts, now, fallback, language)
}

export const STATE_LABELS: Record<AgentState, string> = {
  working: '运行中',
  blocked: '待确认',
  waiting: '等待中',
  done: '完工',
  failed: '失败'
}

export function stateLabel(state: AgentState, language: UiLanguage = 'zh-CN'): string {
  const label = stateLabelIn(state, language)
  return label || state
}

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export function stateTone(state: AgentState): Tone {
  switch (state) {
    case 'working':
      return 'accent'
    case 'blocked':
      return 'warning'
    case 'waiting':
      return 'neutral'
    case 'done':
      return 'success'
    case 'failed':
      return 'danger'
    default:
      return 'neutral'
  }
}

export const PHASE_LABELS: Record<HelperPhase, string> = {
  idle: '未下载',
  downloading: '下载中',
  verifying: '校验中',
  ready: '已就绪',
  starting: '启动中',
  running: '运行中',
  stopped: '已停止',
  error: '错误'
}

export function phaseLabel(phase: HelperPhase, language: UiLanguage = 'zh-CN'): string {
  const label = phaseLabelIn(phase, language)
  return label || phase
}

export function phaseTone(phase: HelperPhase): Tone {
  switch (phase) {
    case 'running':
      return 'success'
    case 'ready':
    case 'starting':
    case 'downloading':
    case 'verifying':
      return 'accent'
    case 'error':
      return 'danger'
    case 'stopped':
      return 'warning'
    case 'idle':
    default:
      return 'neutral'
  }
}

/** Converts the panel slider's integer percentage input (60..130) to the
 *  persisted 0.01-step scale. `114` -> `1.14`; invalid input keeps fallback. */
export function parseScaleInputValue(
  raw: string,
  fallback: number = DEFAULT_ISLAND_SCALE
): number {
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  const numeric = Number(trimmed)
  if (!Number.isFinite(numeric)) return fallback
  const pct = Math.max(60, Math.min(130, Math.round(numeric)))
  return Math.round(pct) / 100
}

export const VISIBILITY_LABELS: Record<VisibilityMode, string> = {
  'when-minimized': '仅 Orca 最小化时',
  'when-unfocused': 'Orca 失去焦点时',
  always: '始终显示'
}

export function visibilityLabel(
  mode: VisibilityMode,
  language: UiLanguage = 'zh-CN'
): string {
  return visibilityLabelIn(mode, language) || mode
}

export const DOCK_LABELS: Record<DockEdge, string> = {
  left: '左侧',
  right: '右侧',
  top: '顶部',
  bottom: '底部'
}

export const SORT_MODE_LABELS: Record<SortMode, string> = {
  'status-recent': '按状态与最近活跃',
  'unread-first': '未读优先',
  recent: '仅按最近活跃'
}

export const CAPSULE_HISTORY_WINDOW_LABELS: Record<CapsuleHistoryWindow, string> = {
  '24h': '最近 24 小时',
  '7d': '最近 7 天',
  all: '全部历史'
}

export function sortModeLabel(mode: SortMode, language: UiLanguage = 'zh-CN'): string {
  switch (mode) {
    case 'status-recent':
      return t(language, 'sortMode.status-recent')
    case 'unread-first':
      return t(language, 'sortMode.unread-first')
    case 'recent':
      return t(language, 'sortMode.recent')
    default:
      return SORT_MODE_LABELS[mode] ?? mode
  }
}

export function capsuleHistoryWindowLabel(
  range: CapsuleHistoryWindow,
  language: UiLanguage = 'zh-CN'
): string {
  switch (range) {
    case '24h':
      return t(language, 'history.24h')
    case '7d':
      return t(language, 'history.7d')
    case 'all':
      return t(language, 'history.all')
    default:
      return CAPSULE_HISTORY_WINDOW_LABELS[range] ?? range
  }
}

export function dockLabel(edge: DockEdge, language: UiLanguage = 'zh-CN'): string {
  return dockLabelIn(edge, language) || edge
}

export function platformLabel(
  platform: HelperPlatform | null,
  language: UiLanguage = 'zh-CN'
): string {
  return platformLabelIn(platform, language)
}

export function sourceLabel(
  source: 'none' | 'custom' | 'cache',
  language: UiLanguage = 'zh-CN'
): string {
  return sourceLabelIn(source, language)
}

export function targetLabel(
  item: Pick<IslandItemView, 'target'>,
  language: UiLanguage = 'zh-CN'
): string {
  return targetLabelIn(item, language)
}

/** Whether an item is a finished (done/failed) entry whose unread badge can be cleared. */
export function isUnreadFinished(item: Pick<IslandItemView, 'state' | 'unread'>): boolean {
  return item.unread && (item.state === 'done' || item.state === 'failed')
}

/** Bot monitor hint text. Every dynamic field (including `lastError` and
 *  relative timestamps) is HTML-escaped because the panel injects it into
 *  innerHTML. */
export function botHint(
  bot: BotMonitorView,
  now: number,
  language: UiLanguage = 'zh-CN'
): string {
  return botHintIn(bot, now, language)
}

/** Elapsed time right now: finished entries are fixed, other rows keep
 *  counting from the state's `generatedAt`. */
export function currentElapsed(
  item: Pick<IslandItemView, 'state' | 'elapsedMs'>,
  generatedAt: number,
  now: number
): number {
  if (item.state === 'done' || item.state === 'failed') return Math.max(0, item.elapsedMs)
  const drift = Number.isFinite(generatedAt) ? Math.max(0, now - generatedAt) : 0
  return Math.max(0, item.elapsedMs) + drift
}

export const REMOTE_SERVER_STATE_LABELS: Record<RemoteServerState, string> = {
  online: '在线',
  backoff: '退避中',
  offline: '离线'
}

export function remoteServerStateLabel(
  state: RemoteServerState,
  language: UiLanguage = 'zh-CN'
): string {
  switch (state) {
    case 'online':
      return t(language, 'remote.state.online')
    case 'backoff':
      return t(language, 'remote.state.backoff')
    case 'offline':
      return t(language, 'remote.state.offline')
    default:
      return REMOTE_SERVER_STATE_LABELS[state] ?? state
  }
}

export function remoteServerStateTone(state: RemoteServerState): Tone {
  switch (state) {
    case 'online':
      return 'success'
    case 'backoff':
      return 'warning'
    case 'offline':
    default:
      return 'danger'
  }
}

/** Remote server monitor hint text. Every dynamic field is HTML-escaped
 *  because the panel injects it into innerHTML. */
export function remoteHint(
  remote: RemoteMonitorView | undefined,
  now: number,
  language: UiLanguage = 'zh-CN'
): string {
  if (!remote) return t(language, 'remote.hint.noServer')
  if (!remote.enabled) return t(language, 'remote.hint.disabled')
  if (remote.servers === 0) {
    return remote.lastError
      ? t(language, 'remote.hint.noServerError', { error: escapeHtml(remote.lastError) })
      : t(language, 'remote.hint.noServer')
  }
  const parts: string[] = []
  parts.push(
    t(language, 'remote.hint.onlineSummary', {
      online: escapeHtml(remote.online),
      total: escapeHtml(remote.servers)
    })
  )
  parts.push(
    t(language, 'remote.hint.counts', {
      agents: escapeHtml(remote.agents),
      bots: escapeHtml(remote.bots)
    })
  )
  if (remote.throttled) {
    const seconds = Math.max(1, Math.round(remote.pollIntervalMs / 1000))
    parts.push(t(language, 'remote.hint.throttled', { seconds: escapeHtml(seconds) }))
  }
  if (remote.lastPolledAt !== null) {
    parts.push(
      t(language, 'remote.hint.lastPolled', {
        ts: escapeHtml(remote.lastPolledAt),
        relative: escapeHtml(formatRelativeTime(remote.lastPolledAt, now, '—', language))
      })
    )
  } else {
    parts.push(t(language, 'remote.hint.neverPolled'))
  }
  if (remote.lastError) parts.push(t(language, 'remote.hint.error', { error: escapeHtml(remote.lastError) }))
  return parts.join(' · ')
}
