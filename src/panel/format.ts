// Pure presentation helpers for the control panel (also covered by tests).

import {
  DEFAULT_ISLAND_SCALE,
  type AgentState,
  type BotMonitorView,
  type CapsuleHistoryWindow,
  type DockEdge,
  type HelperPhase,
  type HelperPlatform,
  type IslandItemView,
  type RemoteMonitorView,
  type RemoteServerState,
  type SortMode,
  type VisibilityMode
} from '../types'

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Compact Chinese elapsed time: "42 秒", "3 分 12 秒", "2 小时 5 分", "3 天 4 小时". */
export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0
  if (total < 60) return `${total} 秒`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  if (hours < 24) return remMinutes > 0 ? `${hours} 小时 ${remMinutes} 分` : `${hours} 小时`
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `${days} 天 ${remHours} 小时` : `${days} 天`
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

/** Relative time in Chinese; `null`/invalid renders the fallback. */
export function formatRelativeTime(ts: number | null | undefined, now: number, fallback = '—'): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return fallback
  const diff = now - ts
  if (diff < 0) {
    const future = Math.abs(diff)
    if (future < 60_000) return '即将'
    if (future < 3_600_000) return `${Math.floor(future / 60_000)} 分钟后`
    if (future < 86_400_000) return `${Math.floor(future / 3_600_000)} 小时后`
    return `${Math.floor(future / 86_400_000)} 天后`
  }
  if (diff < 10_000) return '刚刚'
  if (diff < 60_000) return `${Math.floor(diff / 1000)} 秒前`
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return `${Math.floor(diff / 86_400_000)} 天前`
}

export const STATE_LABELS: Record<AgentState, string> = {
  working: '运行中',
  blocked: '待确认',
  waiting: '等待中',
  done: '完工',
  failed: '失败'
}

export function stateLabel(state: AgentState): string {
  return STATE_LABELS[state] ?? state
}

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export function stateTone(state: AgentState): Tone {
  switch (state) {
    case 'working':
      return 'accent'
    case 'blocked':
      return 'warning'
    case 'waiting':
      return 'warning'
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

export function phaseLabel(phase: HelperPhase): string {
  return PHASE_LABELS[phase] ?? phase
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

export function platformLabel(platform: HelperPlatform | null): string {
  switch (platform) {
    case 'win32-x64':
      return 'Windows x64'
    case 'darwin-arm64':
      return 'macOS Apple Silicon (arm64)'
    case 'darwin-x64':
      return 'macOS Intel (x64)'
    default:
      return '不支持的平台'
  }
}

export function sourceLabel(source: 'none' | 'custom' | 'cache'): string {
  switch (source) {
    case 'custom':
      return '自定义路径'
    case 'cache':
      return '缓存版本（已校验）'
    default:
      return '尚未就绪'
  }
}

export function targetLabel(item: Pick<IslandItemView, 'target'>): string {
  const target = item.target
  if (!target) return ''
  if (target.type === 'terminal') return '跳转到终端'
  if (target.type === 'workspace') return '打开工作区'
  return '打开 Bot 会话'
}

/** Whether an item is a finished (done/failed) entry whose unread badge can be cleared. */
export function isUnreadFinished(item: Pick<IslandItemView, 'state' | 'unread'>): boolean {
  return item.unread && (item.state === 'done' || item.state === 'failed')
}

/** Bot monitor hint text. Every dynamic field (including `lastError` and
 *  relative timestamps) is HTML-escaped because the panel injects it into
 *  innerHTML. */
export function botHint(bot: BotMonitorView, now: number): string {
  if (!bot.enabled) return '已关闭：不会轮询 orca bot 列表。'
  if (bot.lastError) {
    const relative = bot.lastPolledAt
      ? `（上次成功 <span data-relative-ts="${escapeHtml(bot.lastPolledAt)}">${escapeHtml(formatRelativeTime(bot.lastPolledAt, now))}</span>）`
      : ''
    return `轮询异常：${escapeHtml(bot.lastError)}${relative}`
  }
  const parts: string[] = []
  parts.push(`已监控 ${escapeHtml(bot.bots)} 个 Bot · ${escapeHtml(bot.items)} 条可见事项`)
  if (bot.throttled) {
    const seconds = Math.max(1, Math.round(bot.pollIntervalMs / 1000))
    parts.push(`悬浮岛隐藏且 Orca 在前台：已自适应降频至 ${escapeHtml(seconds)} 秒`)
  }
  if (bot.lastPolledAt !== null) {
    parts.push(
      `上次轮询 <span data-relative-ts="${escapeHtml(bot.lastPolledAt)}">${escapeHtml(formatRelativeTime(bot.lastPolledAt, now))}</span>`
    )
  } else {
    parts.push('尚未轮询')
  }
  return parts.join(' · ')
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

export function remoteServerStateLabel(state: RemoteServerState): string {
  return REMOTE_SERVER_STATE_LABELS[state] ?? state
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
export function remoteHint(remote: RemoteMonitorView | undefined, now: number): string {
  if (!remote) return '尚未发现已配对的 Remote Orca Server。'
  if (!remote.enabled) return '已关闭：不会轮询远程 Orca Server 的工作区与远程 Bot。'
  if (remote.servers === 0) {
    return remote.lastError
      ? `尚未发现已配对的 Remote Orca Server；发现异常：${escapeHtml(remote.lastError)}`
      : '尚未发现已配对的 Remote Orca Server。'
  }
  const parts: string[] = []
  parts.push(`在线 ${escapeHtml(remote.online)}/${escapeHtml(remote.servers)} 台服务器`)
  parts.push(`远程 Agent ${escapeHtml(remote.agents)} · 远程 Bot ${escapeHtml(remote.bots)}`)
  if (remote.throttled) {
    const seconds = Math.max(1, Math.round(remote.pollIntervalMs / 1000))
    parts.push(`悬浮岛隐藏且 Orca 在前台：已自适应降频至 ${escapeHtml(seconds)} 秒`)
  }
  if (remote.lastPolledAt !== null) {
    parts.push(
      `上次轮询 <span data-remote-relative-ts="${escapeHtml(remote.lastPolledAt)}">${escapeHtml(formatRelativeTime(remote.lastPolledAt, now))}</span>`
    )
  } else {
    parts.push('尚未轮询')
  }
  if (remote.lastError) parts.push(`异常：${escapeHtml(remote.lastError)}`)
  return parts.join(' · ')
}
