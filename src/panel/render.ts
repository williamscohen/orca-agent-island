// Pure HTML rendering for the Agent Island control panel. Everything here is
// side-effect free (no DOM, no network) so the exact production templates can
// be rendered and inspected in unit tests; `main.ts` wires events and state.

import {
  buildAgentBrandSvgMarkup,
  isFullBleedBrandAvatarKey,
  resolveAgentBrandKey
} from '../agent-brand'
import {
  DEFAULT_ISLAND_SCALE,
  MAX_ISLAND_SCALE,
  MIN_ISLAND_SCALE,
  isAvatarBg,
  isAvatarDataUri,
  isAvatarEmoji,
  isAvatarKey,
  type AvailableMascot,
  type HelperStatusView,
  type IslandItemView,
  type IslandSettings,
  type IslandStateView,
  type RemoteBotSummary
} from '../types'
import {
  CAPSULE_HISTORY_WINDOW_LABELS,
  DOCK_LABELS,
  SORT_MODE_LABELS,
  VISIBILITY_LABELS,
  botHint,
  escapeHtml,
  formatElapsed,
  formatRelativeTime,
  formatTokens,
  isUnreadFinished,
  phaseLabel,
  phaseTone,
  platformLabel,
  remoteHint,
  remoteServerStateLabel,
  remoteServerStateTone,
  sourceLabel,
  stateLabel,
  stateTone,
  targetLabel
} from './format'

export type PanelNoticeTone = 'info' | 'success' | 'warning' | 'danger'

export interface PanelNotice {
  tone: PanelNoticeTone
  text: string
  seq: number
}

export interface PanelRenderContext {
  pending?: ReadonlySet<string>
  notice?: PanelNotice | null
  pathDraft?: string | null
  pathDirty?: boolean
  now?: number
  /** Remote Bot keys whose inline avatar picker is expanded. */
  remoteBotExpanded?: ReadonlySet<string>
  /** Per-remote-Bot readable error text from a failed avatar request. */
  remoteBotErrors?: Readonly<Record<string, string>>
  /** Locally selected mascot keys (kept for color clicks before state refresh). */
  remoteBotSelectedMascots?: Readonly<Record<string, string>>
}

const EMPTY_PENDING: ReadonlySet<string> = new Set()

// ---------------------------------------------------------------------------
// Icons (inline SVG, no external resources)
// ---------------------------------------------------------------------------

/** Static 24px neutral-circle icon for a known Coding Agent; no xmlns, URLs or
 *  links. PNG-only brand marks are delivered through `state.avatars` as
 *  `brand:<key>` data URIs and are not rendered as inline SVG. */
export function renderAgentBrandSvg(agent: string, _bgStyle?: string): string | null {
  const key = resolveAgentBrandKey(agent)
  if (!key) return null
  const svg = buildAgentBrandSvgMarkup(key, 'item-avatar-svg')
  if (!svg) return null
  return `<span class="item-avatar item-avatar-brand" aria-hidden="true">${svg}</span>`
}

const ICON_PATHS: Record<string, string> = {
  refresh:
    '<path d="M20 11a8 8 0 0 0-14.9-3.9"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3.9"/><path d="M20 20v-4h-4"/>',
  restart:
    '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  download:
    '<path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 19h16"/>',
  alert:
    '<path d="M12 3.5L2.8 19a1.2 1.2 0 0 0 1 1.8h16.4a1.2 1.2 0 0 0 1-1.8L12 3.5z"/><path d="M12 9.5v4.5"/><path d="M12 17.2h.01"/>',
  check: '<path d="M4.5 12.5l5 5 10-11"/>',
  close: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  bot:
    '<rect x="4" y="7.5" width="16" height="12" rx="3"/><path d="M12 3v4.5"/><circle cx="9" cy="13" r="1.1"/><circle cx="15" cy="13" r="1.1"/><path d="M9.5 16.6h5"/>',
  shield:
    '<path d="M12 3l7 3v5.5c0 4.4-3 8-7 9.5-4-1.5-7-5.1-7-9.5V6l7-3z"/><path d="M9 12l2.2 2.2L15.2 10"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><path d="M12 7.8h.01"/>',
  terminal:
    '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7 9.5l3 2.5-3 2.5"/><path d="M12.5 15h4.5"/>',
  folder:
    '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5z"/>',
  chat:
    '<path d="M4 5.5h16v10.5H10l-4.5 3.5V16H4V5.5z"/>',
  list:
    '<path d="M8 6.5h12"/><path d="M8 12h12"/><path d="M8 17.5h12"/><path d="M4 6.5h.01"/><path d="M4 12h.01"/><path d="M4 17.5h.01"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4"/><path d="M12 18.8v2.4"/><path d="M2.8 12h2.4"/><path d="M18.8 12h2.4"/><path d="M5.5 5.5l1.7 1.7"/><path d="M16.8 16.8l1.7 1.7"/><path d="M18.5 5.5l-1.7 1.7"/><path d="M7.2 16.8l-1.7 1.7"/>',
  arrow: '<path d="M5 12h13"/><path d="M13 6.5l5.5 5.5-5.5 5.5"/>'
}

function icon(name: string, size = 14): string {
  const paths = ICON_PATHS[name] ?? ICON_PATHS.info
  return `<span class="icon" aria-hidden="true"><svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg></span>`
}

/** Static inline Agent Island brand mark: a task card on the left and a tall
 *  floating capsule with status dots on the right, echoing `assets/icon.png`.
 *  Pure decorative vectors — no xmlns, links, scripts or external resources. */
const BRAND_MARK_SVG =
  '<svg class="brand-mark-svg" viewBox="0 0 30 30" width="30" height="30" aria-hidden="true">' +
  '<rect x="2.2" y="2.2" width="25.6" height="25.6" rx="7.6" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="0.7"/>' +
  '<circle cx="6.4" cy="5.5" r="0.85" fill="#a5d4ff" fill-opacity="0.9"/>' +
  '<circle cx="26.7" cy="24.7" r="0.75" fill="#c7c3ff" fill-opacity="0.85"/>' +
  '<rect x="4.4" y="8.2" width="11.8" height="14.6" rx="2.7" fill="#0b1f3f" stroke="#ffffff" stroke-opacity="0.14" stroke-width="0.55"/>' +
  '<rect x="6" y="10.3" width="7.6" height="1.5" rx="0.75" fill="#eaf2ff"/>' +
  '<rect x="6" y="12.6" width="6.6" height="0.95" rx="0.475" fill="#8fa7c9"/>' +
  '<rect x="6" y="14.1" width="4.6" height="0.95" rx="0.475" fill="#7189ad"/>' +
  '<circle cx="6.95" cy="17.2" r="1.05" fill="#ff7a45"/>' +
  '<rect x="8.65" y="16.72" width="4.9" height="0.95" rx="0.475" fill="#c3d3ea"/>' +
  '<rect x="8.65" y="18.12" width="3" height="0.95" rx="0.475" fill="#8fa7c9"/>' +
  '<circle cx="6.95" cy="20.7" r="1.05" fill="#4d9bff"/>' +
  '<rect x="8.65" y="20.22" width="4.3" height="0.95" rx="0.475" fill="#c3d3ea"/>' +
  '<rect x="8.65" y="21.62" width="2.5" height="0.95" rx="0.475" fill="#8fa7c9"/>' +
  '<rect x="18" y="5.6" width="6.8" height="18.4" rx="3.4" fill="#f7fbff"/>' +
  '<circle cx="21.4" cy="9.6" r="1.8" fill="#ff7a45"/>' +
  '<circle cx="21.4" cy="15" r="2.55" fill="none" stroke="#9fe7df" stroke-width="0.75"/>' +
  '<circle cx="21.4" cy="15" r="1.9" fill="#12b8a6"/>' +
  '<circle cx="21.4" cy="20.4" r="1.8" fill="#3f8cff"/>' +
  '<circle cx="25.2" cy="6.7" r="1.7" fill="#2bd17e" stroke="#e2f1ff" stroke-width="0.9"/>' +
  '</svg>'

export function renderBrandMark(): string {
  return `<div class="brand-mark" aria-hidden="true">${BRAND_MARK_SVG}</div>`
}

/** Six soft Orca-style mascot background colours offered by the picker. */
export const REMOTE_BOT_AVATAR_COLORS = [
  '#b3dbf4',
  '#f4c4cf',
  '#c9b8e8',
  '#bfe5c8',
  '#f7dfb0',
  '#d6d9e0'
] as const

export const REMOTE_BOT_MASCOT_KEY_PATTERN = /^mascot:[A-Z][0-9]{1,2}$/

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

function visibilityHint(mode: IslandSettings['visibility']): string {
  switch (mode) {
    case 'when-minimized':
      return '仅当 Orca 窗口最小化或被遮挡时显示悬浮岛。'
    case 'when-unfocused':
      return 'Orca 仍在屏幕上但失去焦点时显示悬浮岛。'
    case 'always':
      return '无论 Orca 是否在前台都显示悬浮岛。'
  }
}

function initialOf(value: string): string {
  const chars = Array.from(value.trim())
  return chars.length > 0 ? chars[0].slice(0, 2).toUpperCase() : '?'
}

/** Only a strictly validated base64 PNG/WebP data URI may become an `<img>` src. */
export function isSafePanelAvatarUri(value: unknown): value is string {
  return isAvatarDataUri(value)
}

/** Resolves one avatar key for the panel: `state.avatars` (own properties,
 *  validated) wins, then the sanitized local mascot catalog. Returns undefined
 *  unless the final URI passes the strict base64 PNG/WebP data-URI check. */
export function lookupPanelAvatarUri(
  key: unknown,
  state: IslandStateView,
  mascots?: readonly AvailableMascot[]
): string | undefined {
  if (!isAvatarKey(key)) return undefined
  const rawAvatars = state.avatars
  const avatars =
    rawAvatars !== null && typeof rawAvatars === 'object' && !Array.isArray(rawAvatars)
      ? rawAvatars
      : {}
  const avatarUri = Object.prototype.hasOwnProperty.call(avatars, key)
    ? avatars[key]
    : undefined
  if (isSafePanelAvatarUri(avatarUri)) return avatarUri
  const list = mascots ?? sanitizePanelMascots(state)
  const mascotUri = list.find((mascot) => mascot.key === key)?.dataUri
  return isSafePanelAvatarUri(mascotUri) ? mascotUri : undefined
}

/** Static inline Bot glyph for dedicated Bot fallbacks (no xmlns, URLs or
 *  handlers; reuses the existing neutral `bot` icon path). */
function renderBotFallbackGlyph(className: string): string {
  return `<span class="${className}" aria-hidden="true"><svg class="item-avatar-bot-svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS.bot}</svg></span>`
}

function renderPanelAvatar(item: IslandItemView, state: IslandStateView): string {
  const key = isAvatarKey(item.avatarKey) ? item.avatarKey : ''
  const uri = lookupPanelAvatarUri(key, state)
  const bg = isAvatarBg(item.avatarBg) ? item.avatarBg : ''
  const bgStyle = bg ? ` style="background-color:${bg}"` : ''
  const isBrandKey = key.startsWith('brand:')
  if (isSafePanelAvatarUri(uri)) {
    if (isBrandKey) {
      const fullBleedClass = isFullBleedBrandAvatarKey(key)
        ? ' item-avatar-brand-fullbleed'
        : ''
      return `<span class="item-avatar item-avatar-brand-img${fullBleedClass}" aria-hidden="true"${bgStyle}><img class="item-avatar-img" src="${escapeHtml(uri)}" alt="" width="24" height="24" decoding="sync"></span>`
    }
    return `<span class="item-avatar" aria-hidden="true"${bgStyle}><img class="item-avatar-img" src="${escapeHtml(uri)}" alt="" width="24" height="24" decoding="sync"></span>`
  }
  if (isAvatarEmoji(item.avatarEmoji)) {
    return `<span class="item-avatar item-avatar-emoji" aria-hidden="true"${bgStyle}>${escapeHtml(item.avatarEmoji)}</span>`
  }
  if (item.kind === 'bot') {
    // Bots never fall back to a Coding Agent brand mark; use the dedicated
    // Bot glyph on a soft circular badge (theme-aware via CSS).
    return renderBotFallbackGlyph('item-avatar item-avatar-bot-fallback')
  }
  if (isBrandKey) {
    // Brand PNG data URI not delivered yet: neutral placeholder, never the
    // legacy hand-drawn brand glyph. The keyed row updates when avatars arrive.
    const label = item.agent || item.botName || item.title || '?'
    return `<span class="item-avatar item-avatar-brand-pending" aria-hidden="true">${escapeHtml(initialOf(label))}</span>`
  }
  if (item.agent) {
    const brand = renderAgentBrandSvg(item.agent, bgStyle)
    if (brand) return brand
  }
  const label = item.botName || item.agent || item.title || '?'
  return `<span class="item-avatar item-avatar-initial" aria-hidden="true"${bgStyle}>${escapeHtml(initialOf(label))}</span>`
}

function dockHint(edge: IslandSettings['dockEdge'], custom: { x: number; y: number } | null): string {
  if (custom) {
    return `当前为自定义拖拽位置（${Math.round(custom.x)}, ${Math.round(custom.y)}）；选择停靠边缘或将位置重置为居中会恢复吸附。`
  }
  switch (edge) {
    case 'left':
      return '悬浮岛吸附在屏幕左边缘。'
    case 'right':
      return '悬浮岛吸附在屏幕右边缘。'
    case 'top':
      return '悬浮岛吸附在屏幕顶部居中位置。'
    case 'bottom':
      return '悬浮岛吸附在屏幕底部居中位置。'
  }
}

function sortModeHint(mode: IslandSettings['sortMode']): string {
  switch (mode) {
    case 'unread-first':
      return '需要你 > 未读完工/失败 > 运行中 > 已读历史，同层按最近活跃倒序。'
    case 'recent':
      return '需要你优先，其余条目统一按最近活跃倒序。'
    case 'status-recent':
    default:
      return '需要你（待确认/等待）> 运行中 > 未读完工/失败 > 已读历史，同层按最近活跃倒序。'
  }
}

function capsuleHistoryWindowHint(window: IslandSettings['capsuleHistoryWindow']): string {
  switch (window) {
    case '7d':
      return '悬浮岛胶囊隐藏超过 7 天的已读完工/失败记录；活跃与未读条目始终保留。'
    case 'all':
      return '悬浮岛胶囊显示全部已读历史；活跃与未读条目始终保留。'
    case '24h':
    default:
      return '悬浮岛胶囊隐藏超过 24 小时的已读完工/失败记录；活跃与未读条目始终保留。'
  }
}

export function renderTopbar(state: IslandStateView, pending: ReadonlySet<string> = EMPTY_PENDING): string {
  const h = state.helper
  const busy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  const pillTone = h.running ? 'success' : busy ? 'accent' : 'warning'
  const pillText = h.running ? '悬浮岛运行中' : busy ? phaseLabel(h.phase) : '降级模式'
  return `<header class="topbar">
    <div class="brand">
      ${renderBrandMark()}
      <div class="brand-text">
        <span class="brand-title">Agent Island</span>
        <span class="brand-sub">v0.1.1 · 协议 v${escapeHtml(state.protocolVersion)} · ${escapeHtml(platformLabel(state.platform))}</span>
      </div>
    </div>
    <div class="topbar-spacer"></div>
    <div class="topbar-actions">
      <span class="pill" data-tone="${pillTone}"><span class="pill-dot"></span>${escapeHtml(pillText)}</span>
      <button class="btn btn-sm" data-action="refresh" ${pending.has('refresh') ? 'disabled' : ''}>${icon('refresh', 13)}${pending.has('refresh') ? '刷新中…' : '刷新状态'}</button>
    </div>
  </header>`
}

export function renderNotice(notice: PanelNotice | null = null): string {
  if (!notice) return ''
  const tone = notice.tone
  const iconName = tone === 'danger' || tone === 'warning' ? 'alert' : tone === 'success' ? 'check' : 'info'
  return `<div class="notice" data-tone="${tone}" role="status">
    <span class="notice-icon">${icon(iconName, 14)}</span>
    <div class="notice-body">${escapeHtml(notice.text)}</div>
    <button class="notice-close" type="button" data-action="dismiss-notice" aria-label="关闭提示">${icon('close', 13)}</button>
  </div>`
}

export function renderBanner(): string {
  return `<div class="banner" data-tone="warning" role="status">
    <span class="banner-icon">${icon('alert', 15)}</span>
    <div class="banner-body"><span class="banner-title">降级模式</span> <span class="banner-text">桌面悬浮岛 Helper 未运行；状态栏计数、本控制台与系统通知仍然可用。</span></div>
    <button class="btn btn-sm btn-ghost" type="button" data-action="focus-helper">查看 Helper</button>
  </div>`
}

export function renderKpis(state: IslandStateView): string {
  const { counts, items } = state
  const doneUnread = items.filter((item) => item.state === 'done' && item.unread).length
  const failedUnread = items.filter((item) => item.state === 'failed' && item.unread).length
  const kpis: { label: string; value: number; sub: string; tone: string }[] = [
    {
      label: '运行中',
      value: counts.working,
      sub: counts.working > 0 ? '正在执行任务' : '暂无运行中的 Agent',
      tone: 'accent'
    },
    {
      label: '待确认',
      value: counts.needsYou,
      sub: `待确认 ${counts.blocked} · 等待 ${counts.waiting}`,
      tone: 'warning'
    },
    {
      label: '完工',
      value: counts.done,
      sub: doneUnread > 0 ? `其中 ${doneUnread} 条未读` : '均已查看',
      tone: 'success'
    },
    {
      label: '失败',
      value: counts.failed,
      sub: failedUnread > 0 ? `其中 ${failedUnread} 条未读` : counts.failed > 0 ? '请查看失败原因' : '暂无失败',
      tone: 'danger'
    }
  ]
  return `<div class="kpi-grid">${kpis
    .map(
      (kpi) => `<div class="kpi" data-tone="${kpi.tone}">
        <div class="kpi-head"><span class="kpi-dot"></span>${kpi.label}</div>
        <div class="kpi-value">${escapeHtml(kpi.value)}</div>
        <div class="kpi-sub">${escapeHtml(kpi.sub)}</div>
      </div>`
    )
    .join('')}</div>`
}

export function renderItem(item: IslandItemView, state: IslandStateView): string {
  const tone = stateTone(item.state)
  const unread = isUnreadFinished(item)
  const clickable = Boolean(item.target)
  const jumpLabel = targetLabel(item)
  const subParts: string[] = []
  if (item.workspaceName) subParts.push(item.workspaceName)
  if (item.agent) subParts.push(item.agent)
  if (item.subtitle) subParts.push(item.subtitle)
  const sub = subParts.join(' · ')
  const showQuestion =
    Boolean(item.question) && item.question !== item.title && !item.subtitle?.includes(item.question ?? '')
  const jumpIcon = item.target?.type === 'terminal' ? 'terminal' : item.target?.type === 'workspace' ? 'folder' : 'chat'
  return `<div class="item" data-item-id="${escapeHtml(item.id)}" data-clickable="${clickable}" data-unread="${unread}"${clickable ? ` data-jump-id="${escapeHtml(item.id)}"` : ''}>
    ${renderPanelAvatar(item, state)}
    <span class="item-dot" data-tone="${tone}" aria-hidden="true"></span>
    <div class="item-main">
      <div class="item-title-row">
        <span class="item-title">${escapeHtml(item.title || '未命名任务')}</span>
        <span class="badge" data-tone="${tone}">${escapeHtml(stateLabel(item.state))}</span>
        ${item.kind === 'bot' ? `<span class="badge" data-tone="neutral">Bot${item.botName ? ` · ${escapeHtml(item.botName)}` : ''}</span>` : ''}
        ${item.hostLabel ? `<span class="badge" data-tone="neutral">远程 · ${escapeHtml(item.hostLabel)}</span>` : ''}
        ${unread ? '<span class="badge" data-tone="success">未读</span>' : ''}
      </div>
      ${sub ? `<div class="item-sub">${escapeHtml(sub)}</div>` : ''}
      ${showQuestion ? `<div class="item-question">${escapeHtml(item.question ?? '')}</div>` : ''}
      <div class="item-meta">
        <span>${icon('clock', 12)} <span data-elapsed-id="${escapeHtml(item.id)}">${escapeHtml(formatElapsed(item.elapsedMs))}</span></span>
        ${item.tokens !== undefined ? `<span>${escapeHtml(formatTokens(item.tokens))} tokens</span>` : ''}
        ${item.messageCount !== undefined ? `<span>${escapeHtml(item.messageCount)} 条消息</span>` : ''}
        ${item.itemNumber !== undefined ? `<span>#${escapeHtml(item.itemNumber)}</span>` : ''}
      </div>
    </div>
    <div class="item-actions">
      ${
        clickable
          ? `<button class="btn btn-sm" type="button" data-action="jump" data-id="${escapeHtml(item.id)}">${icon(jumpIcon, 12)}${escapeHtml(jumpLabel || '跳转')}</button>`
          : ''
      }
      ${
        unread
          ? `<button class="btn btn-sm btn-ghost" type="button" data-action="dismiss" data-id="${escapeHtml(item.id)}">标为已读</button>`
          : ''
      }
    </div>
  </div>`
}

export type PanelItemGroupKey = 'attention' | 'working' | 'finished'

export interface PanelItemGroup {
  key: PanelItemGroupKey
  title: string
  tone: string
  items: IslandItemView[]
}

/** Stable group classification shared by full rendering and the panel's keyed
 *  DOM coordinator. */
export function panelItemGroups(state: IslandStateView): PanelItemGroup[] {
  return [
    {
      key: 'attention',
      title: '需要你处理',
      tone: 'warning',
      items: state.items.filter((item) => item.state === 'blocked' || item.state === 'waiting')
    },
    {
      key: 'working',
      title: '运行中',
      tone: 'accent',
      items: state.items.filter((item) => item.state === 'working')
    },
    {
      key: 'finished',
      title: '完工与失败',
      tone: 'success',
      items: state.items.filter((item) => item.state === 'done' || item.state === 'failed')
    }
  ]
}

export function renderGroup(
  title: string,
  tone: string,
  items: IslandItemView[],
  state: IslandStateView,
  groupKey?: PanelItemGroupKey
): string {
  if (items.length === 0) return ''
  return `<div class="group"${groupKey ? ` data-group="${groupKey}"` : ''}>
    <div class="group-head"><span class="item-dot" data-tone="${tone}"></span>${escapeHtml(title)}<span class="group-count">${escapeHtml(items.length)}</span></div>
    ${items.map((item) => renderItem(item, state)).join('')}
  </div>`
}

export function renderItems(state: IslandStateView, pending: ReadonlySet<string> = EMPTY_PENDING): string {
  const groups = panelItemGroups(state)
  const unreadTotal = state.items.filter(isUnreadFinished).length
  const body =
    state.items.length === 0
      ? '<div class="empty">岛上很安静：暂无正在运行、待确认或已完工的 Agent / Bot 条目。</div>'
      : groups
          .map((group) => renderGroup(group.title, group.tone, group.items, state, group.key))
          .join('')
  return `<section class="card" id="items-card">
    <div class="card-header">
      <div class="card-title">${icon('list', 14)}实时概览 <span class="card-subtitle">${escapeHtml(state.counts.total)} 个条目${state.botMonitor.enabled ? ' · 含 Orca Bot' : ''}</span></div>
      ${unreadTotal > 0 ? `<button class="btn btn-sm btn-ghost" type="button" data-action="dismiss-all" ${pending.has('dismiss-all') ? 'disabled' : ''}>全部标为已读（${escapeHtml(unreadTotal)}）</button>` : ''}
    </div>
    ${body}
  </section>`
}

/** Normalized single-row signature: identical rows (including unchanged rows
 *  with the same state/contents) produce the same signature even when the
 *  clock-derived elapsed text advances. */
export function itemRowSignature(item: IslandItemView, state: IslandStateView): string {
  return normalizePanelSectionHtml('slot-items', renderItem(item, state))
}

export interface KeyedItemRowSnapshot {
  id: string
  group: PanelItemGroupKey
  signature: string
  avatarSignature: string
}

export interface KeyedItemRowPlan extends KeyedItemRowSnapshot {
  action: 'keep' | 'create' | 'update' | 'move'
  updateContent: boolean
  preserveAvatar: boolean
}

export interface KeyedItemPlan {
  rows: KeyedItemRowPlan[]
  removeIds: string[]
}

/** Side-effect-free keyed row plan. Unchanged rows are `keep` (the DOM
 *  coordinator performs zero writes); content changes are `update` and retain
 *  the existing avatar node when its rendered markup/key/URI is unchanged;
 *  group or positional reorders are `move` and reuse the row node. */
export function keyedItemRowSnapshots(state: IslandStateView): KeyedItemRowSnapshot[] {
  const rows: KeyedItemRowSnapshot[] = []
  for (const group of panelItemGroups(state)) {
    for (const item of group.items) {
      rows.push({
        id: item.id,
        group: group.key,
        signature: itemRowSignature(item, state),
        avatarSignature: renderPanelAvatar(item, state)
      })
    }
  }
  return rows
}

export function planKeyedItemRows(
  previous: readonly KeyedItemRowSnapshot[],
  state: IslandStateView
): KeyedItemPlan {
  const next = keyedItemRowSnapshots(state)
  const prevById = new Map(previous.map((row) => [row.id, row]))
  const nextIds = new Set(next.map((row) => row.id))
  const previousIdsByGroup = new Map<PanelItemGroupKey, string[]>()
  for (const row of previous) {
    if (!nextIds.has(row.id)) continue
    const list = previousIdsByGroup.get(row.group)
    if (list) list.push(row.id)
    else previousIdsByGroup.set(row.group, [row.id])
  }
  const nextIdsByGroup = new Map<PanelItemGroupKey, string[]>()
  for (const row of next) {
    if (!prevById.has(row.id)) continue
    const list = nextIdsByGroup.get(row.group)
    if (list) list.push(row.id)
    else nextIdsByGroup.set(row.group, [row.id])
  }
  const reorderedGroups = new Set<PanelItemGroupKey>()
  for (const groupKey of ['attention', 'working', 'finished'] as const) {
    const before = previousIdsByGroup.get(groupKey) ?? []
    const after = nextIdsByGroup.get(groupKey) ?? []
    if (before.join('\u0000') !== after.join('\u0000')) reorderedGroups.add(groupKey)
  }
  const rows: KeyedItemRowPlan[] = next.map((row) => {
    const prev = prevById.get(row.id)
    if (!prev) {
      return {
        ...row,
        action: 'create',
        updateContent: true,
        preserveAvatar: false
      }
    }
    const contentChanged = prev.signature !== row.signature
    const moved = prev.group !== row.group || reorderedGroups.has(row.group)
    const action: KeyedItemRowPlan['action'] = moved
      ? 'move'
      : contentChanged
        ? 'update'
        : 'keep'
    return {
      ...row,
      action,
      updateContent: contentChanged,
      preserveAvatar: prev.avatarSignature === row.avatarSignature
    }
  })
  return {
    rows,
    removeIds: previous.map((row) => row.id).filter((id) => !nextIds.has(id))
  }
}

export function renderSettings(
  state: IslandStateView,
  options: { pending?: ReadonlySet<string>; pathDirty?: boolean; now?: number } = {}
): string {
  const s = state.settings
  const pending = options.pending ?? EMPTY_PENDING
  const pathDirty = options.pathDirty === true
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const toggleDisabled = pending.has('toggle')
  const visibilityDisabled = pending.has('visibility')
  const dockDisabled = pending.has('dockEdge')
  const sortDisabled = pending.has('sortMode')
  const capsuleWindowDisabled = pending.has('capsuleHistoryWindow')
  const botDisabled = pending.has('botMonitor')
  const remoteDisabled = pending.has('remoteMonitor')
  const notifyDisabled = pending.has('notifications')
  const visibilityOptions = (Object.keys(VISIBILITY_LABELS) as IslandSettings['visibility'][])
    .map(
      (mode) =>
        `<option value="${escapeHtml(mode)}"${s.visibility === mode ? ' selected' : ''}>${escapeHtml(VISIBILITY_LABELS[mode])}</option>`
    )
    .join('')
  const dockOptions = (Object.keys(DOCK_LABELS) as IslandSettings['dockEdge'][])
    .map(
      (edge) =>
        `<option value="${escapeHtml(edge)}"${s.dockEdge === edge ? ' selected' : ''}>${escapeHtml(DOCK_LABELS[edge])}</option>`
    )
    .join('')
  const sortOptions = (Object.keys(SORT_MODE_LABELS) as IslandSettings['sortMode'][])
    .map(
      (mode) =>
        `<option value="${escapeHtml(mode)}"${s.sortMode === mode ? ' selected' : ''}>${escapeHtml(SORT_MODE_LABELS[mode])}</option>`
    )
    .join('')
  const capsuleWindowOptions = (
    Object.keys(CAPSULE_HISTORY_WINDOW_LABELS) as IslandSettings['capsuleHistoryWindow'][]
  )
    .map(
      (range) =>
        `<option value="${escapeHtml(range)}"${s.capsuleHistoryWindow === range ? ' selected' : ''}>${escapeHtml(CAPSULE_HISTORY_WINDOW_LABELS[range])}</option>`
    )
    .join('')
  const customPosition = state.customPosition ?? null
  const scaleValue =
    typeof s.islandScale === 'number' &&
    Number.isFinite(s.islandScale) &&
    s.islandScale >= MIN_ISLAND_SCALE &&
    s.islandScale <= MAX_ISLAND_SCALE
      ? s.islandScale
      : DEFAULT_ISLAND_SCALE
  const scalePct = Math.round(scaleValue * 100)
  const scaleIsDefault = scalePct === Math.round(DEFAULT_ISLAND_SCALE * 100)
  const positionResetPending = pending.has('position-reset')
  return `<section class="card" id="settings-card">
    <div class="card-header">
      <div class="card-title">${icon('settings', 14)}悬浮岛控制</div>
      <span class="pill" data-tone="${state.islandVisible ? 'accent' : 'neutral'}"><span class="pill-dot"></span>${state.islandVisible ? '已开启' : '已关闭'}</span>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">启用悬浮岛</div>
        <div class="setting-hint">${state.islandVisible ? '总开关已开启；Helper 运行时按显示时机自动显隐。' : '已关闭：不显示桌面悬浮窗，状态栏、控制台与系统通知仍可用。'}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-island" type="checkbox" data-action="toggle-island" aria-label="启用悬浮岛" ${state.islandVisible ? 'checked' : ''} ${toggleDisabled ? 'disabled' : ''}>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">显示时机</div>
        <div class="setting-hint">${escapeHtml(visibilityHint(s.visibility))}</div>
      </div>
      <div class="setting-control">
        <select class="select" id="setting-visibility" data-setting="visibility" aria-label="显示时机" ${visibilityDisabled ? 'disabled' : ''}>${visibilityOptions}</select>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">停靠位置</div>
        <div class="setting-hint">${escapeHtml(dockHint(s.dockEdge, customPosition))}</div>
      </div>
      <div class="setting-control setting-control-inline">
        <select class="select" id="setting-dockEdge" data-setting="dockEdge" aria-label="停靠位置" ${dockDisabled ? 'disabled' : ''}>${dockOptions}</select>
        ${
          customPosition
            ? `<button class="btn btn-sm btn-ghost" type="button" data-action="reset-position" ${positionResetPending ? 'disabled' : ''}>重置居中</button>`
            : ''
        }
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">悬浮岛大小</div>
        <div class="setting-hint">调整桌面悬浮岛的显示大小（60%–130%，默认 80%）；拖动即时生效。</div>
      </div>
      <div class="setting-control setting-control-range">
        <div class="range-row">
          <input class="range" id="setting-islandScale" type="range" min="60" max="130" step="1" value="${escapeHtml(scalePct)}" data-setting="islandScale" aria-label="悬浮岛大小">
          <span class="range-value" id="setting-islandScale-value">${escapeHtml(scalePct)}%</span>
          ${
            scaleIsDefault
              ? ''
              : `<button class="btn btn-sm btn-ghost" type="button" data-action="reset-scale">重置</button>`
          }
        </div>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">默认排序规则</div>
        <div class="setting-hint">${escapeHtml(sortModeHint(s.sortMode))}</div>
      </div>
      <div class="setting-control">
        <select class="select" id="setting-sortMode" data-setting="sortMode" aria-label="默认排序规则" ${sortDisabled ? 'disabled' : ''}>${sortOptions}</select>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">悬浮岛胶囊历史范围</div>
        <div class="setting-hint">${escapeHtml(capsuleHistoryWindowHint(s.capsuleHistoryWindow))}</div>
      </div>
      <div class="setting-control">
        <select class="select" id="setting-capsuleHistoryWindow" data-setting="capsuleHistoryWindow" aria-label="悬浮岛胶囊历史范围" ${capsuleWindowDisabled ? 'disabled' : ''}>${capsuleWindowOptions}</select>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">Orca Bot 监控</div>
        <div class="setting-hint">${botHint(state.botMonitor, now)}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-bot-monitor" type="checkbox" data-action="toggle-bot-monitor" aria-label="Orca Bot 监控" ${s.enableBotMonitor ? 'checked' : ''} ${botDisabled ? 'disabled' : ''}>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">远程服务器监控</div>
        <div class="setting-hint">${s.enableRemoteMonitor ? '通过本机 orca CLI 只读轮询已配对 Remote Orca Server 的远程工作区与远程 Bot；离线服务器按 30/60/120 秒独立退避。' : '已关闭：不会轮询远程服务器的工作区与远程 Bot。'}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-remote-monitor" type="checkbox" data-action="toggle-remote-monitor" aria-label="远程服务器监控" ${s.enableRemoteMonitor ? 'checked' : ''} ${remoteDisabled ? 'disabled' : ''}>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">系统通知</div>
        <div class="setting-hint">${s.enableNotifications ? 'Agent 完工、失败、需要确认以及 Bot 需要你确认时发送系统通知。' : '已关闭：不会发送任何系统通知。'}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-notifications" type="checkbox" data-action="toggle-notifications" aria-label="系统通知" ${s.enableNotifications ? 'checked' : ''} ${notifyDisabled ? 'disabled' : ''}>
      </div>
    </div>
  </section>`
}

export function renderHelperError(h: HelperStatusView): string {
  const err = h.lastError
  if (!err) return ''
  const steps =
    err.unsignedGuidance && err.steps && err.steps.length > 0
      ? `<div class="steps"><div class="steps-title">未签名二进制的放行步骤</div><ol>${err.steps
          .map((step) => `<li>${escapeHtml(step)}</li>`)
          .join('')}</ol></div>`
      : ''
  return `<div class="error-box" role="alert" data-code="${escapeHtml(err.code)}">
    <div class="error-head">${icon('alert', 14)}<span>${escapeHtml(err.title)}</span></div>
    <div class="error-msg">${escapeHtml(err.message)}</div>
    ${err.detail ? `<div class="error-detail mono">${escapeHtml(err.detail)}</div>` : ''}
    ${steps}
  </div>`
}

export function renderHelper(
  state: IslandStateView,
  options: { pending?: ReadonlySet<string>; pathDraft?: string | null; pathDirty?: boolean } = {}
): string {
  const h = state.helper
  const pending = options.pending ?? EMPTY_PENDING
  const pathDraft = options.pathDraft ?? null
  const pathDirty = options.pathDirty === true
  const phaseBusy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  const downloadPending = pending.has('helper-download') || phaseBusy
  const restartPending = pending.has('helper-restart')
  const pathPending = pending.has('path')
  const pathValue = pathDraft ?? state.settings.helperBinaryPath
  const hasCustomPath = state.settings.helperBinaryPath.trim() !== ''
  let downloadLabel = hasCustomPath ? '启用桌面悬浮岛' : '下载并启用桌面悬浮岛'
  if (h.phase === 'downloading') downloadLabel = '正在下载…'
  else if (h.phase === 'verifying') downloadLabel = '正在校验 SHA-256…'
  else if (h.phase === 'starting') downloadLabel = '正在启动…'
  else if (pending.has('helper-download')) downloadLabel = '处理中…'
  const manifestText = h.manifestDigest
    ? escapeHtml(h.manifestDigest)
    : '不可用 — 内置 SHA-256 清单为空或不合法'
  const placeholderHint =
    !h.manifestReady && !hasCustomPath
      ? `<div class="hint-box"><strong>内置 SHA-256 校验清单不可用：</strong>当前版本内置的 SHA-256 校验清单为空或不合法。点击“下载并启用悬浮岛”会明确提示并拒绝下载，绝不会下载或执行未经校验的文件。请检查发布清单，或在下方填写本地自编译的 Helper 路径进行调试。</div>`
      : ''
  const downloadDisabled = downloadPending || pathPending || !h.supported
  const restartDisabled = restartPending || phaseBusy || pathPending || !h.supported
  return `<section class="card" id="helper-card">
    <div class="card-header">
      <div class="card-title">${icon('shield', 14)}桌面悬浮岛 Helper</div>
      <span class="badge" data-tone="${phaseTone(h.phase)}">${escapeHtml(phaseLabel(h.phase))}</span>
    </div>
    <div class="helper-status-line">
      <span class="helper-summary">${escapeHtml(h.summary)}</span>
      ${h.running && h.pid !== null ? `<span class="pill" data-tone="success"><span class="pill-dot"></span>PID ${escapeHtml(h.pid)}</span>` : ''}
      ${h.helperVersion ? `<span class="pill" data-tone="neutral">Helper v${escapeHtml(h.helperVersion)}</span>` : ''}
    </div>
    <dl class="kv-grid">
      <div class="kv"><dt>平台</dt><dd>${escapeHtml(platformLabel(h.platform))}${h.supported ? '' : '（不支持）'}</dd></div>
      <div class="kv"><dt>版本</dt><dd>v${escapeHtml(h.version)}</dd></div>
      <div class="kv"><dt>来源</dt><dd>${escapeHtml(sourceLabel(h.source))}</dd></div>
      <div class="kv"><dt>进程状态</dt><dd>${h.running ? '运行中' : '未运行'}</dd></div>
      <div class="kv kv-wide"><dt>可执行文件</dt><dd class="mono">${h.binaryPath ? escapeHtml(h.binaryPath) : '—'}</dd></div>
      <div class="kv kv-wide"><dt>内置 SHA-256 清单</dt><dd class="mono">${manifestText}</dd></div>
    </dl>
    ${placeholderHint}
    ${renderHelperError(h)}
    <div class="actions-row">
      ${
        !h.running
          ? `<button class="btn btn-primary" type="button" data-action="helper-download" ${downloadDisabled ? 'disabled' : ''}>${icon(phaseBusy ? 'refresh' : 'download', 14)}${escapeHtml(downloadLabel)}</button>`
          : ''
      }
      <button class="btn" type="button" data-action="helper-restart" ${restartDisabled ? 'disabled' : ''}>${icon('restart', 14)}${restartPending ? '处理中…' : h.running ? '重启 Helper' : '重新检测 / 启动 Helper'}</button>
    </div>
    <div class="path-form">
      <label class="field-label" for="helper-path-input">自定义 Helper 路径（高级）</label>
      <div class="path-row">
        <input id="helper-path-input" class="input" type="text" maxlength="1024" spellcheck="false" autocomplete="off" placeholder="例如 C:\\Tools\\orca-agent-island-helper.exe 或 /usr/local/bin/orca-agent-island-helper" value="${escapeHtml(pathValue)}" ${pathPending ? 'disabled' : ''}>
        <button class="btn btn-sm" type="button" data-action="save-path" ${pathPending ? 'disabled' : ''}>保存路径</button>
        ${pathValue.trim() !== '' ? `<button class="btn btn-sm btn-ghost" type="button" data-action="clear-path" ${pathPending ? 'disabled' : ''}>清除</button>` : ''}
      </div>
      <div class="field-hint">非空时直接使用该可执行文件，跳过下载与 SHA-256 校验（仅用于本地自编译调试）；留空则恢复使用已校验的缓存版本。${pathDirty ? ' 有未保存的修改。' : ''}</div>
    </div>
    <div class="hint-box"><strong>降级模式说明：</strong>Helper 负责绘制桌面悬浮窗；它未运行时 Agent Island 仍通过状态栏计数、本控制台与系统通知工作。点击列表条目可跳转到对应的终端、工作区或 Bot 会话。</div>
  </section>`
}

export interface RemoteServerRenderOptions {
  now?: number
  expandedRemoteBots?: ReadonlySet<string>
  remoteBotErrors?: Readonly<Record<string, string>>
  remoteBotSelectedMascots?: Readonly<Record<string, string>>
}

export function sanitizePanelMascots(state: IslandStateView): AvailableMascot[] {
  const raw = Array.isArray(state.availableMascots) ? state.availableMascots : []
  const seen = new Set<string>()
  const out: AvailableMascot[] = []
  for (const mascot of raw) {
    if (!mascot || typeof mascot !== 'object') continue
    const key = mascot.key
    if (!isAvatarKey(key) || !REMOTE_BOT_MASCOT_KEY_PATTERN.test(key)) continue
    if (!isSafePanelAvatarUri(mascot.dataUri)) continue
    if (seen.has(key)) continue
    seen.add(key)
    const id = typeof mascot.id === 'string' && mascot.id ? mascot.id : key.slice('mascot:'.length)
    out.push({ id, key, dataUri: mascot.dataUri })
  }
  return out
}

function renderRemoteBotPreview(
  bot: RemoteBotSummary,
  state: IslandStateView,
  mascots: readonly AvailableMascot[]
): string {
  const key = isAvatarKey(bot.effectiveAvatarKey) ? bot.effectiveAvatarKey : ''
  // Idle remote Bots have no row in `state.items`, so `state.avatars` (which
  // intentionally only carries referenced keys) may omit their key. The shared
  // lookup falls back to the already-sanitized available mascot list.
  const uri = lookupPanelAvatarUri(key, state, mascots)
  if (isSafePanelAvatarUri(uri)) {
    const bg = isAvatarBg(bot.effectiveAvatarBg) ? bot.effectiveAvatarBg : ''
    const bgStyle = bg ? ` style="background-color:${bg}"` : ''
    return `<span class="remote-bot-avatar-preview" aria-hidden="true"${bgStyle}><img class="item-avatar-img" src="${escapeHtml(uri)}" alt="" width="24" height="24" decoding="sync"></span>`
  }
  if (isAvatarEmoji(bot.effectiveAvatarEmoji)) {
    return `<span class="remote-bot-avatar-preview remote-bot-avatar-emoji" aria-hidden="true">${escapeHtml(bot.effectiveAvatarEmoji)}</span>`
  }
  return renderBotFallbackGlyph('remote-bot-avatar-preview remote-bot-avatar-fallback')
}

function renderRemoteBotPicker(
  bot: RemoteBotSummary,
  mascots: readonly AvailableMascot[],
  selectedMascotKey: string,
  keyAttr: string
): string {
  const mascotButtons = mascots
    .map((mascot) => {
      const selected = selectedMascotKey === mascot.key
      return `<button class="mascot-option" type="button" data-action="remote-bot-avatar-mascot" data-remote-bot-key="${keyAttr}" data-mascot-key="${escapeHtml(mascot.key)}" data-selected="${selected ? 'true' : 'false'}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="选择吉祥物 ${escapeHtml(mascot.id)}" title="${escapeHtml(mascot.id)}${selected ? '（当前）' : ''}"><img class="item-avatar-img" src="${escapeHtml(mascot.dataUri)}" alt="" width="28" height="28" decoding="sync"></button>`
    })
    .join('')
  const noMascots = mascots.length === 0
  const currentBg = isAvatarBg(bot.effectiveAvatarBg) ? bot.effectiveAvatarBg.toLowerCase() : ''
  const swatches = REMOTE_BOT_AVATAR_COLORS.map((color) => {
    const current = currentBg === color
    return `<button class="color-swatch" type="button" data-action="remote-bot-avatar-color" data-remote-bot-key="${keyAttr}" data-avatar-color="${escapeHtml(color)}" style="background-color:${color}" aria-label="背景色 ${escapeHtml(color)}" title="${escapeHtml(color)}"${current ? ' data-current="true"' : ''}${noMascots ? ' disabled' : ''}></button>`
  }).join('')
  return `<div class="remote-bot-picker" data-remote-bot-key="${keyAttr}">
    ${
      noMascots
        ? `<div class="remote-bot-hint">未发现可用的本地 Orca 吉祥物；安装后即可更换头像与背景色。</div>`
        : `<div class="mascot-grid" role="group" aria-label="本地 Orca 吉祥物">${mascotButtons}</div>`
    }
    <div class="color-swatches" role="group" aria-label="吉祥物背景色">${swatches}</div>
  </div>`
}

/** Compact "远程 Bot 头像" area shown inside the remote server card. Every
 *  dynamic field is escaped and only validated local data URIs become images. */
export function renderRemoteBotAvatars(
  state: IslandStateView,
  options: RemoteServerRenderOptions = {}
): string {
  const bots = Array.isArray(state.remoteBots) ? state.remoteBots : []
  if (bots.length === 0) return ''
  const expanded = options.expandedRemoteBots ?? EMPTY_PENDING
  const errors = options.remoteBotErrors ?? {}
  const selectedMascots = options.remoteBotSelectedMascots ?? {}
  const mascots = sanitizePanelMascots(state)
  const mascotKeys = new Set(mascots.map((mascot) => mascot.key))
  const rows = bots
    .map((bot) => {
      const key = typeof bot.key === 'string' ? bot.key : ''
      if (!key) return ''
      const keyAttr = escapeHtml(key)
      const isExpanded = expanded.has(key)
      const selectedCandidate = selectedMascots[key] || bot.effectiveAvatarKey || ''
      const selectedMascotKey = mascotKeys.has(selectedCandidate) ? selectedCandidate : ''
      const error = typeof errors[key] === 'string' ? errors[key] : ''
      return `<div class="remote-bot-row" data-remote-bot-key="${keyAttr}" data-remote-bot-override="${bot.hasOverride ? 'true' : 'false'}">
        <div class="remote-bot-main">
          ${renderRemoteBotPreview(bot, state, mascots)}
          <div class="remote-bot-text">
            <div class="remote-bot-name">${escapeHtml(bot.name || 'Bot')}</div>
            <div class="remote-bot-server">${escapeHtml(bot.serverName || bot.selector || '远程服务器')}</div>
          </div>
          <div class="remote-bot-actions">
            <button class="btn btn-sm${isExpanded ? '' : ' btn-ghost'}" type="button" data-action="remote-bot-avatar-toggle" data-remote-bot-key="${keyAttr}" aria-expanded="${isExpanded ? 'true' : 'false'}">更换头像</button>
            ${
              bot.hasOverride
                ? `<button class="btn btn-sm btn-ghost" type="button" data-action="remote-bot-avatar-reset" data-remote-bot-key="${keyAttr}">恢复自动</button>`
                : ''
            }
          </div>
        </div>
        ${error ? `<div class="remote-bot-error" role="alert">${escapeHtml(error)}</div>` : ''}
        ${isExpanded ? renderRemoteBotPicker(bot, mascots, selectedMascotKey, keyAttr) : ''}
      </div>`
    })
    .filter(Boolean)
    .join('')
  return `<div class="remote-bots" id="remote-bots">
    <div class="remote-bots-title">远程 Bot 头像</div>
    <div class="remote-bots-hint">为远程 Bot 选择本地 Orca 吉祥物与背景色；未设置时自动使用 Bot 同步的头像，否则显示专属 Bot 图标。</div>
    ${rows}
  </div>`
}

/** Concise Remote Orca Server status block: online/backoff state, remote
 *  agent/bot counts, last poll time and sanitized per-server errors. Every
 *  dynamic field is HTML-escaped. */
export function renderRemoteServers(
  state: IslandStateView,
  options: RemoteServerRenderOptions = {}
): string {
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const remote = state.remoteMonitor
  const enabled = remote ? remote.enabled : state.settings.enableRemoteMonitor
  const servers = Array.isArray(remote?.serverList) ? remote.serverList : []
  const online = servers.filter((server) => server.state === 'online').length
  const hint = remote
    ? remoteHint(remote, now)
    : state.settings.enableRemoteMonitor
      ? '尚未发现已配对的 Remote Orca Server。'
      : '已关闭：不会轮询远程 Orca Server 的工作区与远程 Bot。'
  const pillTone = !enabled ? 'neutral' : servers.length === 0 ? 'neutral' : online === servers.length ? 'success' : 'warning'
  const pillText = !enabled ? '已关闭' : servers.length === 0 ? '未发现' : `${online}/${servers.length} 在线`
  const rows = servers
    .map((server) => {
      const tone = remoteServerStateTone(server.state)
      const label = remoteServerStateLabel(server.state)
      const parts: string[] = []
      if (server.agents > 0) parts.push(`${escapeHtml(server.agents)} 个 Agent`)
      if (server.consecutiveFailures > 0) {
        parts.push(`连续失败 ${escapeHtml(server.consecutiveFailures)} 次`)
      }
      if (server.nextRetryAt !== null) {
        parts.push(
          `下次重试 <span data-remote-retry-ts="${escapeHtml(server.nextRetryAt)}">${escapeHtml(formatRelativeTime(server.nextRetryAt, now))}</span>`
        )
      }
      return `<div class="setting-row" data-remote-server="true" data-server-state="${escapeHtml(server.state)}">
        <div class="setting-text">
          <div class="setting-label">${escapeHtml(server.name || server.id || '远程服务器')}</div>
          <div class="setting-hint">${parts.length > 0 ? parts.join(' · ') : '暂无远程 Agent'}</div>
          ${server.lastError ? `<div class="remote-error mono">${escapeHtml(server.lastError)}</div>` : ''}
        </div>
        <div class="setting-control">
          <span class="badge" data-tone="${tone}">${escapeHtml(label)}</span>
        </div>
      </div>`
    })
    .join('')
  const botAvatars = renderRemoteBotAvatars(state, options)
  return `<section class="card" id="remote-card">
    <div class="card-header">
      <div class="card-title">${icon('shield', 14)}远程服务器 <span class="card-subtitle">${escapeHtml(pillText)}</span></div>
      <span class="pill" data-tone="${pillTone}"><span class="pill-dot"></span>${escapeHtml(pillText)}</span>
    </div>
    <div class="remote-hint">${hint}</div>
    ${rows}
    ${botAvatars}
  </section>`
}

export function renderView(state: IslandStateView, context: PanelRenderContext = {}): string {
  const pending = context.pending ?? EMPTY_PENDING
  const notice = context.notice ?? null
  const pathDraft = context.pathDraft ?? null
  const pathDirty = context.pathDirty === true
  const now = typeof context.now === 'number' && Number.isFinite(context.now) ? context.now : Date.now()
  const remoteOptions: RemoteServerRenderOptions = {
    now,
    ...(context.remoteBotExpanded ? { expandedRemoteBots: context.remoteBotExpanded } : {}),
    ...(context.remoteBotErrors ? { remoteBotErrors: context.remoteBotErrors } : {}),
    ...(context.remoteBotSelectedMascots
      ? { remoteBotSelectedMascots: context.remoteBotSelectedMascots }
      : {})
  }
  return `${renderTopbar(state, pending)}
  ${renderNotice(notice)}
  ${state.degraded ? renderBanner() : ''}
  <div class="layout">
    <div class="col">
      ${renderKpis(state)}
      ${renderItems(state, pending)}
    </div>
    <div class="col">
      ${`${renderSettings(state, { pending, pathDirty, now })}${renderRemoteServers(state, remoteOptions)}`}
      ${renderHelper(state, { pending, pathDraft, pathDirty })}
    </div>
  </div>
  <div class="footer-note">Agent Island 不收集任何数据：零遥测、面板零外链、无网络监听端口；Worker 仅在本机通过 stdin/stdout NDJSON 与 Helper 通信。</div>`
}

export const PANEL_SLOT_IDS = [
  'slot-topbar',
  'slot-notice',
  'slot-banner',
  'slot-kpis',
  'slot-items',
  'slot-settings',
  'slot-helper',
  'slot-footer'
] as const

export type PanelSlotId = (typeof PANEL_SLOT_IDS)[number]

export const PANEL_FOOTER_HTML =
  '<div class="footer-note">Agent Island 不收集任何数据：零遥测、面板零外链、无网络监听端口；Worker 仅在本机通过 stdin/stdout NDJSON 与 Helper 通信。</div>'

/** Fixed, stable panel skeleton: every later update replaces only the
 *  `#slot-*` container whose real content actually changed. */
export function renderPanelSkeleton(): string {
  return `<div id="panel-skeleton">
    <div id="slot-topbar"></div>
    <div id="slot-notice"></div>
    <div id="slot-banner"></div>
    <div class="layout">
      <div class="col">
        <div id="slot-kpis"></div>
        <div id="slot-items"></div>
      </div>
      <div class="col">
        <div id="slot-settings"></div>
        <div id="slot-helper"></div>
      </div>
    </div>
    <div id="slot-footer"></div>
  </div>`
}

export function renderFooter(): string {
  return PANEL_FOOTER_HTML
}

export function renderPanelSections(
  state: IslandStateView,
  context: PanelRenderContext = {}
): Record<PanelSlotId, string> {
  const pending = context.pending ?? EMPTY_PENDING
  const notice = context.notice ?? null
  const pathDraft = context.pathDraft ?? null
  const pathDirty = context.pathDirty === true
  const now = typeof context.now === 'number' && Number.isFinite(context.now) ? context.now : Date.now()
  const remoteOptions: RemoteServerRenderOptions = {
    now,
    ...(context.remoteBotExpanded ? { expandedRemoteBots: context.remoteBotExpanded } : {}),
    ...(context.remoteBotErrors ? { remoteBotErrors: context.remoteBotErrors } : {}),
    ...(context.remoteBotSelectedMascots
      ? { remoteBotSelectedMascots: context.remoteBotSelectedMascots }
      : {})
  }
  return {
    'slot-topbar': renderTopbar(state, pending),
    'slot-notice': renderNotice(notice),
    'slot-banner': state.degraded ? renderBanner() : '',
    'slot-kpis': renderKpis(state),
    'slot-items': renderItems(state, pending),
    'slot-settings': `${renderSettings(state, { pending, pathDirty, now })}${renderRemoteServers(state, remoteOptions)}`,
    'slot-helper': renderHelper(state, { pending, pathDraft, pathDirty }),
    'slot-footer': renderFooter()
  }
}

/** Removes clock-only text so unchanged sections keep a stable signature:
 *  elapsed spans are refreshed in place by `tick()`, and relative-time text
 *  follows the timestamp attribute (which remains part of the signature). */
export function normalizePanelSectionHtml(slot: PanelSlotId, html: string): string {
  if (slot === 'slot-items') {
    return html.replace(
      /(<span data-elapsed-id="[^"]*">)[^<]*(<\/span>)/g,
      '$1·$2'
    )
  }
  if (slot === 'slot-settings') {
    return html
      .replace(
        /<span data-relative-ts="[^"]*">[^<]*<\/span>/g,
        '<span data-relative-ts="·">·</span>'
      )
      .replace(
        /<span data-remote-relative-ts="[^"]*">[^<]*<\/span>/g,
        '<span data-remote-relative-ts="·">·</span>'
      )
      .replace(
        /<span data-remote-retry-ts="[^"]*">[^<]*<\/span>/g,
        '<span data-remote-retry-ts="·">·</span>'
      )
  }
  return html
}

export function panelSectionSignature(slot: PanelSlotId, html: string): string {
  return normalizePanelSectionHtml(slot, html)
}

export interface PanelSlotUpdate {
  slot: PanelSlotId
  html: string
}

/** Pure incremental plan: only sections whose normalized HTML signature
 *  changed are returned for innerHTML replacement; unchanged sections keep
 *  their existing DOM untouched. While the scale slider is dragged the
 *  settings slot is left pending unchanged. */
export function planPanelSlotUpdates(
  previous: Partial<Record<PanelSlotId, string>>,
  sections: Record<PanelSlotId, string>,
  options: { skipSettings?: boolean } = {}
): { signatures: Partial<Record<PanelSlotId, string>>; updates: PanelSlotUpdate[] } {
  const signatures: Partial<Record<PanelSlotId, string>> = { ...previous }
  const updates: PanelSlotUpdate[] = []
  for (const slot of PANEL_SLOT_IDS) {
    if (slot === 'slot-settings' && options.skipSettings === true) continue
    const html = sections[slot]
    const signature = panelSectionSignature(slot, html)
    if (previous[slot] === signature) continue
    signatures[slot] = signature
    updates.push({ slot, html })
  }
  return { signatures, updates }
}

export function renderLoading(loading: boolean, connectError: string | null): string {
  if (connectError) {
    return `<div class="loading"><div class="fatal-card">
      <div class="fatal-title">无法连接到 Agent Island worker</div>
      <div class="fatal-text">${escapeHtml(connectError)}</div>
      <div class="actions-row actions-center">
        <button class="btn btn-primary" type="button" data-action="retry-connect">重试连接</button>
      </div>
    </div></div>`
  }
  if (!loading) return '<div class="loading"><div class="fatal-card"><div class="fatal-title">暂无状态</div><div class="fatal-text">worker 尚未返回状态，请点击重试。</div><div class="actions-row actions-center"><button class="btn btn-primary" type="button" data-action="retry-connect">重试连接</button></div></div></div>'
  return `<div class="loading"><div class="loading-card"><div class="spinner"></div><div class="fatal-title">正在加载 Agent Island…</div><div class="fatal-text">正在向插件 worker 获取当前状态。</div></div></div>`
}

export function renderFatalNoOrca(): string {
  return `<div class="loading"><div class="fatal-card">
    <div class="fatal-title">请在 Orca 中打开此控制台</div>
    <div class="fatal-text">Agent Island 控制台是一个受沙箱保护的 Orca 面板，需要通过 Orca 的插件系统加载后才能读取状态。</div>
  </div></div>`
}
