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
  DEFAULT_UI_LANGUAGE,
  MAX_ISLAND_SCALE,
  MIN_ISLAND_SCALE,
  UI_LANGUAGES,
  isAvatarBg,
  isAvatarDataUri,
  isAvatarEmoji,
  isAvatarKey,
  type AvailableMascot,
  type HelperStatusView,
  type IslandItemView,
  type IslandSettings,
  type IslandStateView,
  type RemoteBotSummary,
  type UiLanguage
} from '../types'
import { cleanupReasonText, helperSummary, languageLabel, normalizeLanguage, t, tPlural } from '../i18n'
import {
  botInitialOf,
  remoteBotPlaceholder,
  serverAvatarColor,
  stripRemotePrefix
} from '../server-avatar'
import { isSemanticBotItem } from '../item-rows'
import {
  CAPSULE_HISTORY_WINDOW_LABELS,
  DOCK_LABELS,
  SORT_MODE_LABELS,
  VISIBILITY_LABELS,
  capsuleHistoryWindowLabel,
  sortModeLabel,
  botHint,
  dockLabel,
  escapeHtml,
  formatBytes,
  formatElapsed,
  formatRelativeTime,
  formatTokens,
  isUnreadFinished,
  phaseLabel,
  platformLabel,
  remoteHint,
  remoteServerStateLabel,
  remoteServerStateTone,
  sourceLabel,
  stateLabel,
  stateTone,
  targetLabel,
  visibilityLabel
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
  finishedExpanded?: boolean
  agentsExpanded?: boolean
  advancedPathExpanded?: boolean
}

const INVALID_CUSTOM_PATH_CODES: ReadonlySet<string> = new Set([
  'custom_path_missing',
  'custom_path_not_executable'
])

export function isInvalidCustomPathCode(code: string | null | undefined): boolean {
  return typeof code === 'string' && INVALID_CUSTOM_PATH_CODES.has(code)
}

export const PANEL_MAIN_SECTION_IDS = ['overview', 'settings', 'helper'] as const

export type PanelMainSectionId = (typeof PANEL_MAIN_SECTION_IDS)[number]

const CHEVRON_SVG =
  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5"/></svg>'

export function sectionToggleAriaLabel(
  language: UiLanguage,
  expanded: boolean,
  label: string
): string {
  return t(language, 'section.toggleAriaLabel', {
    action: t(language, expanded ? 'section.collapse' : 'section.expand'),
    label
  })
}

export function helperPanelTone(state: IslandStateView): 'neutral' | 'warning' | 'danger' {
  // Issue #49: a missing/unusable Helper binary is highlighted with the
  // reminder (warning) tone in the collapsed header; other genuine failures
  // keep danger. Normal lifecycle states stay neutral even though
  // `state.degraded` is true whenever the helper is not running.
  if (isHelperNotInstalled(state.helper)) return 'warning'
  return isHelperErrorForPanel(state) ? 'danger' : 'neutral'
}

/** True when no usable Helper binary is installed (never downloaded, download
 *  failed, unsupported platform, invalid custom path or unreadable cache).
 *  Busy lifecycle phases and a running helper are never "not installed". */
export function isHelperNotInstalled(h: HelperStatusView): boolean {
  if (h.running) return false
  if (!h.supported) return true
  if (h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting') {
    return false
  }
  if (h.phase === 'error') {
    if (!h.binaryPath) return true
    const code = h.lastError?.code ?? ''
    if (
      isInvalidCustomPathCode(code) ||
      code === 'binary_missing' ||
      code === 'manifest_placeholder' ||
      code === 'cache_unavailable' ||
      code === 'download_failed' ||
      code === 'unsupported_platform'
    ) {
      return true
    }
    return !(h.source === 'cache' || h.source === 'custom')
  }
  // idle / ready / stopped: a usable binary comes from the download cache or a
  // validated custom path.
  return !(h.source !== 'none' && Boolean(h.binaryPath))
}

/** True only for genuine Helper failures that warrant auto-expanding the
 *  Helper section once and showing the `section.expandHelperOnError` badge.
 *  Busy lifecycle phases and a cleanly stopped/idle/ready helper are not
 *  errors. Unsupported platforms are always treated as an error. */
export function isHelperErrorForPanel(state: IslandStateView): boolean {
  const h = state.helper
  if (!h.supported) return true
  if (h.phase === 'error') return true
  const busy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  // Defensive: a fatal `lastError` recorded outside a busy lifecycle phase
  // (the helper manager clears it before entering busy phases) is an error.
  return !busy && !h.running && h.lastError !== null
}

export function panelSectionHeaderInfo(
  state: IslandStateView,
  id: PanelMainSectionId
): { title: string; summary: string; tone: 'neutral' | 'warning' | 'danger' } {
  const language = languageOf(state)
  if (id === 'overview') {
    return {
      title: t(language, 'items.title'),
      summary: t(language, 'section.overviewSummary', {
        total: state.counts.total,
        needsYou: state.counts.needsYou
      }),
      tone: 'neutral'
    }
  }
  if (id === 'settings') {
    const rawScale = state.settings.islandScale
    const scale =
      typeof rawScale === 'number' &&
      Number.isFinite(rawScale) &&
      rawScale >= MIN_ISLAND_SCALE &&
      rawScale <= MAX_ISLAND_SCALE
        ? rawScale
        : DEFAULT_ISLAND_SCALE
    return {
      title: t(language, 'settings.title'),
      summary: t(language, state.islandVisible ? 'section.settingsSummaryOn' : 'section.settingsSummaryOff', {
        percent: Math.round(scale * 100)
      }),
      tone: 'neutral'
    }
  }
  if (isHelperNotInstalled(state.helper)) {
    return {
      title: t(language, 'helper.title'),
      summary: t(language, 'section.helperNotInstalled'),
      tone: 'warning'
    }
  }
  const base = helperSummary(state.helper, language)
  const summary = state.helper.helperVersion
    ? t(language, 'section.helperSummary', { summary: base, version: state.helper.helperVersion })
    : base
  return { title: t(language, 'helper.title'), summary, tone: helperPanelTone(state) }
}

const EMPTY_PENDING: ReadonlySet<string> = new Set()

/** Safe UI language for a state snapshot (unknown/missing falls back to zh-CN). */
function languageOf(state: Pick<IslandStateView, 'settings'>): UiLanguage {
  return normalizeLanguage(state.settings?.language)
}

function languageOptionsHtml(selected: UiLanguage): string {
  return UI_LANGUAGES.map(
    (code) =>
      `<option value="${escapeHtml(code)}"${selected === code ? ' selected' : ''}>${escapeHtml(languageLabel(code))}</option>`
  ).join('')
}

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
  trash:
    '<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7l1 12.5h9l1-12.5"/><path d="M10 11v5"/><path d="M14 11v5"/>',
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

function visibilityHint(mode: IslandSettings['visibility'], language: UiLanguage): string {
  switch (mode) {
    case 'when-minimized':
      return t(language, 'settings.visibilityHint.when-minimized')
    case 'when-unfocused':
      return t(language, 'settings.visibilityHint.when-unfocused')
    case 'always':
      return t(language, 'settings.visibilityHint.always')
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
  if (isSemanticBotItem(item)) {
    // Remote Bots without an override or auto avatar get a stable server-colour
    // + Bot-initial placeholder instead of an empty grey slot.
    const placeholder = remoteBotPlaceholder({ ...item, kind: 'bot' })
    if (placeholder) {
      return `<span class="item-avatar item-avatar-initial item-avatar-remote-initial" aria-hidden="true" style="background-color:${placeholder.color}">${escapeHtml(placeholder.text)}</span>`
    }
    if (isBrandKey && item.kind !== 'bot') {
      const label = item.agent || item.botName || item.title || '?'
      return `<span class="item-avatar item-avatar-brand-pending" aria-hidden="true">${escapeHtml(initialOf(label))}</span>`
    }
    // A semantic structured pane merged with a Bot chat keeps its own Agent
    // SVG brand (matching the floating-island Helper) before Bot fallback.
    if (item.source === 'terminal' && item.agent) {
      const brand = renderAgentBrandSvg(item.agent, bgStyle)
      if (brand) return brand
    }
    // Local Bots never fall back to a Coding Agent brand mark; use the
    // dedicated Bot glyph on a soft circular badge (theme-aware via CSS).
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

function dockHint(
  edge: IslandSettings['dockEdge'],
  custom: { x: number; y: number } | null,
  language: UiLanguage
): string {
  if (custom) {
    return t(language, 'settings.dockHint.custom', {
      x: Math.round(custom.x),
      y: Math.round(custom.y)
    })
  }
  switch (edge) {
    case 'left':
      return t(language, 'settings.dockHint.left')
    case 'right':
      return t(language, 'settings.dockHint.right')
    case 'top':
      return t(language, 'settings.dockHint.top')
    case 'bottom':
      return t(language, 'settings.dockHint.bottom')
  }
}

function sortModeHint(
  mode: IslandSettings['sortMode'],
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  switch (mode) {
    case 'unread-first':
      return t(language, 'settings.sortModeHint.unread-first')
    case 'recent':
      return t(language, 'settings.sortModeHint.recent')
    case 'status-recent':
    default:
      return t(language, 'settings.sortModeHint.status-recent')
  }
}

function capsuleHistoryWindowHint(
  window: IslandSettings['capsuleHistoryWindow'],
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  switch (window) {
    case '7d':
      return t(language, 'settings.capsuleHistoryHint.7d')
    case 'all':
      return t(language, 'settings.capsuleHistoryHint.all')
    case '24h':
    default:
      return t(language, 'settings.capsuleHistoryHint.24h')
  }
}

export function renderTopbar(state: IslandStateView, pending: ReadonlySet<string> = EMPTY_PENDING): string {
  const h = state.helper
  const language = languageOf(state)
  const busy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  const pillTone = h.running ? 'success' : busy ? 'accent' : 'warning'
  const pillText = h.running
    ? t(language, 'topbar.running')
    : busy
      ? phaseLabel(h.phase, language)
      : t(language, 'topbar.degraded')
  const subtitle = t(language, 'topbar.subtitle', {
    version: state.protocolVersion,
    platform: platformLabel(state.platform, language)
  })
  return `<header class="topbar">
    <div class="brand">
      ${renderBrandMark()}
      <div class="brand-text">
        <span class="brand-title">Agent Island</span>
        <span class="brand-sub">${escapeHtml(subtitle)}</span>
      </div>
    </div>
    <div class="topbar-spacer"></div>
    <div class="topbar-actions">
      <select class="select lang-select" id="topbar-language" data-setting="language" aria-label="${escapeHtml(t(language, 'lang.label'))}" ${pending.has('language') ? 'disabled' : ''}>${languageOptionsHtml(language)}</select>
      <span class="pill" data-tone="${pillTone}"><span class="pill-dot"></span>${escapeHtml(pillText)}</span>
      <button class="btn btn-sm" data-action="refresh" ${pending.has('refresh') ? 'disabled' : ''}>${icon('refresh', 13)}${pending.has('refresh') ? t(language, 'topbar.refreshing') : t(language, 'topbar.refresh')}</button>
    </div>
  </header>`
}

export function renderNotice(
  notice: PanelNotice | null = null,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  if (!notice) return ''
  const tone = notice.tone
  const iconName = tone === 'danger' || tone === 'warning' ? 'alert' : tone === 'success' ? 'check' : 'info'
  return `<div class="notice" data-tone="${tone}" role="status">
    <span class="notice-icon">${icon(iconName, 14)}</span>
    <div class="notice-body">${escapeHtml(notice.text)}</div>
    <button class="notice-close" type="button" data-action="dismiss-notice" aria-label="${escapeHtml(t(language, 'notice.dismiss'))}">${icon('close', 13)}</button>
  </div>`
}

export function renderBanner(language: UiLanguage = DEFAULT_UI_LANGUAGE): string {
  return `<div class="banner" data-tone="warning" role="status">
    <span class="banner-icon">${icon('alert', 15)}</span>
    <div class="banner-body"><span class="banner-title">${escapeHtml(t(language, 'topbar.degraded'))}</span> <span class="banner-text">${escapeHtml(t(language, 'banner.text'))}</span></div>
    <button class="btn btn-sm btn-ghost" type="button" data-action="focus-helper">${escapeHtml(t(language, 'banner.viewHelper'))}</button>
  </div>`
}

export function renderKpis(state: IslandStateView): string {
  const { counts, items } = state
  const language = languageOf(state)
  const doneUnread = items.filter((item) => item.state === 'done' && item.unread).length
  const failedUnread = items.filter((item) => item.state === 'failed' && item.unread).length
  const kpis: { label: string; value: number; sub: string; tone: string }[] = [
    {
      label: t(language, 'kpi.working'),
      value: counts.working,
      sub: counts.working > 0 ? t(language, 'kpi.workingSub') : t(language, 'kpi.workingSubIdle'),
      tone: 'accent'
    },
    {
      label: t(language, 'kpi.needsYou'),
      value: counts.needsYou,
      sub:
        counts.waiting > 0
          ? t(language, 'kpi.needsYouSub', { blocked: counts.blocked, waiting: counts.waiting })
          : t(language, 'kpi.needsYouSubIdle'),
      tone: 'warning'
    },
    {
      label: t(language, 'kpi.done'),
      value: counts.done,
      sub: doneUnread > 0 ? t(language, 'kpi.unreadSub', { count: doneUnread }) : t(language, 'kpi.allSeen'),
      tone: 'success'
    },
    {
      label: t(language, 'kpi.failed'),
      value: counts.failed,
      sub:
        failedUnread > 0
          ? t(language, 'kpi.unreadSub', { count: failedUnread })
          : counts.failed > 0
            ? t(language, 'kpi.failedHint')
            : t(language, 'kpi.failedNone'),
      tone: 'danger'
    }
  ]
  return `<div class="kpi-grid">${kpis
    .map(
      (kpi) => `<div class="kpi" data-tone="${kpi.tone}">
        <div class="kpi-head"><span class="kpi-dot"></span>${escapeHtml(kpi.label)}</div>
        <div class="kpi-value">${escapeHtml(kpi.value)}</div>
        <div class="kpi-sub">${escapeHtml(kpi.sub)}</div>
      </div>`
    )
    .join('')}</div>`
}

export function renderItem(item: IslandItemView, state: IslandStateView): string {
  const language = languageOf(state)
  const tone = stateTone(item.state)
  const unread = isUnreadFinished(item)
  const clickable = Boolean(item.target)
  const jumpLabel = targetLabel(item, language)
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
        <span class="item-title">${escapeHtml(item.title || t(language, 'item.untitled'))}</span>
        <span class="badge" data-tone="${tone}">${escapeHtml(stateLabel(item.state, language))}</span>
        ${isSemanticBotItem(item) ? `<span class="badge" data-tone="neutral">Bot${item.botName ? ` · ${escapeHtml(item.botName)}` : ''}</span>` : ''}
        ${item.hostLabel ? `<span class="badge" data-tone="neutral">${escapeHtml(t(language, 'item.remoteBadge', { host: item.hostLabel }))}</span>` : ''}
        ${unread ? `<span class="badge" data-tone="success">${escapeHtml(t(language, 'item.unread'))}</span>` : ''}
      </div>
      ${sub ? `<div class="item-sub">${escapeHtml(sub)}</div>` : ''}
      ${showQuestion ? `<div class="item-question">${escapeHtml(item.question ?? '')}</div>` : ''}
      <div class="item-meta">
        <span>${icon('clock', 12)} <span data-elapsed-id="${escapeHtml(item.id)}">${escapeHtml(formatElapsed(item.elapsedMs, language))}</span></span>
        ${item.tokens !== undefined ? `<span>${escapeHtml(tPlural(language, item.tokens, 'item.tokens.one', 'item.tokens.other', { count: formatTokens(item.tokens) }))}</span>` : ''}
        ${item.messageCount !== undefined ? `<span>${escapeHtml(tPlural(language, item.messageCount, 'item.messages.one', 'item.messages.other', { count: item.messageCount }))}</span>` : ''}
        ${item.itemNumber !== undefined ? `<span>#${escapeHtml(item.itemNumber)}</span>` : ''}
      </div>
    </div>
    <div class="item-actions">
      ${
        clickable
          ? `<button class="btn btn-sm" type="button" data-action="jump" data-id="${escapeHtml(item.id)}">${icon(jumpIcon, 12)}${escapeHtml(jumpLabel || t(language, 'item.jump'))}</button>`
          : ''
      }
      ${
        unread
          ? `<button class="btn btn-sm btn-ghost" type="button" data-action="dismiss" data-id="${escapeHtml(item.id)}">${escapeHtml(t(language, 'item.markRead'))}</button>`
          : ''
      }
    </div>
  </div>`
}

export type PanelItemGroupKey = 'attention' | 'waiting' | 'working' | 'finished' | 'agents'

export interface PanelItemGroup {
  key: PanelItemGroupKey
  title: string
  tone: string
  items: IslandItemView[]
}

/** Stable group classification shared by full rendering and the panel's keyed
 *  DOM coordinator. Bot rows (the same rows shown on the floating island) are
 *  grouped by status; terminal Agent rows stay available in a separate
 *  collapsed-by-default reference group. */
export function panelItemGroups(state: IslandStateView): PanelItemGroup[] {
  const language = languageOf(state)
  const bots = state.items.filter(isSemanticBotItem)
  const agents = state.items.filter((item) => !isSemanticBotItem(item))
  const waitingItems = bots.filter((item) => item.state === 'waiting')
  const groups: PanelItemGroup[] = [
    {
      key: 'attention',
      title: t(language, 'group.attention'),
      tone: 'warning',
      items: bots.filter((item) => item.state === 'blocked')
    },
    ...(waitingItems.length > 0
      ? [
          {
            key: 'waiting' as const,
            title: t(language, 'group.waiting'),
            tone: 'neutral',
            items: waitingItems
          }
        ]
      : []),
    {
      key: 'working',
      title: t(language, 'group.working'),
      tone: 'accent',
      items: bots.filter((item) => item.state === 'working')
    },
    {
      key: 'finished',
      title: t(language, 'group.finished'),
      tone: 'success',
      items: bots.filter((item) => item.state === 'done' || item.state === 'failed')
    }
  ]
  if (agents.length > 0) {
    groups.push({
      key: 'agents',
      title: t(language, 'group.agents'),
      tone: 'neutral',
      items: agents
    })
  }
  return groups
}

export function renderGroup(
  title: string,
  tone: string,
  items: IslandItemView[],
  state: IslandStateView,
  groupKey?: PanelItemGroupKey,
  finishedExpanded?: boolean,
  agentsExpanded?: boolean
): string {
  if (items.length === 0) return ''
  const rowsHtml = items.map((item) => renderItem(item, state)).join('')
  if (groupKey === 'agents') {
    const language = languageOf(state)
    const expanded = agentsExpanded ?? false
    return `<div class="group group-collapsible group-agents" data-group="agents" data-collapsed="${!expanded}">
    <div class="group-head group-head-collapsible">
      <button type="button" class="group-toggle" data-group-toggle="agents" aria-expanded="${expanded}" aria-controls="agents-group-body" aria-label="${escapeHtml(sectionToggleAriaLabel(language, expanded, title))}">
        <span class="section-chevron" aria-hidden="true">${CHEVRON_SVG}</span>
        <span class="item-dot" data-tone="${escapeHtml(tone)}"></span>
        <span class="group-title">${escapeHtml(title)}</span>
        <span class="group-count">${escapeHtml(items.length)}</span>
      </button>
    </div>
    <div class="group-body" id="agents-group-body"${expanded ? '' : ' hidden'}>${rowsHtml}</div>
  </div>`
  }
  if (groupKey === 'finished') {
    const language = languageOf(state)
    const unreadCount = items.filter(isUnreadFinished).length
    const expanded = finishedExpanded ?? unreadCount > 0
    const label = t(language, 'group.finished')
    return `<div class="group group-collapsible" data-group="finished" data-collapsed="${!expanded}">
    <div class="group-head group-head-collapsible">
      <button type="button" class="group-toggle" data-group-toggle="finished" aria-expanded="${expanded}" aria-controls="finished-group-body" aria-label="${escapeHtml(sectionToggleAriaLabel(language, expanded, label))}">
        <span class="section-chevron" aria-hidden="true">${CHEVRON_SVG}</span>
        <span class="item-dot" data-tone="${escapeHtml(tone)}"></span>
        <span class="group-title">${escapeHtml(label)}</span>
        <span class="group-count">${escapeHtml(items.length)}</span>
        <span class="badge group-unread-badge" data-tone="success" data-finished-unread${unreadCount > 0 ? '' : ' hidden'}>${escapeHtml(t(language, 'section.unreadSummary', { count: unreadCount }))}</span>
      </button>
    </div>
    <div class="group-body" id="finished-group-body"${expanded ? '' : ' hidden'}>${rowsHtml}</div>
  </div>`
  }
  return `<div class="group"${groupKey ? ` data-group="${groupKey}"` : ''}>
    <div class="group-head"><span class="item-dot" data-tone="${tone}"></span>${escapeHtml(title)}<span class="group-count">${escapeHtml(items.length)}</span></div>
    ${rowsHtml}
  </div>`
}

export function renderItems(
  state: IslandStateView,
  pending: ReadonlySet<string> = EMPTY_PENDING,
  options: { finishedExpanded?: boolean; agentsExpanded?: boolean } = {}
): string {
  const language = languageOf(state)
  const groups = panelItemGroups(state)
  const unreadTotal = state.items.filter(isUnreadFinished).length
  const showMetaBar = state.botMonitor.enabled || unreadTotal > 0
  const body =
    state.items.length === 0
      ? `<div class="empty">${escapeHtml(t(language, 'items.empty'))}</div>`
      : groups
          .map((group) =>
            renderGroup(
              group.title,
              group.tone,
              group.items,
              state,
              group.key,
              group.key === 'finished' ? options.finishedExpanded : undefined,
              group.key === 'agents' ? options.agentsExpanded : undefined
            )
          )
          .join('')
  return `<section class="card" id="items-card">
    ${
      showMetaBar
        ? `<div class="card-header items-meta-bar">
      ${state.botMonitor.enabled ? `<span class="card-subtitle items-meta-note">${escapeHtml(t(language, 'items.subtitleBot'))}</span>` : ''}
      ${unreadTotal > 0 ? `<button class="btn btn-sm btn-ghost" type="button" data-action="dismiss-all" ${pending.has('dismiss-all') ? 'disabled' : ''}>${escapeHtml(t(language, 'items.dismissAll', { count: unreadTotal }))}</button>` : ''}
    </div>`
        : ''
    }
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
  for (const groupKey of ['attention', 'waiting', 'working', 'finished', 'agents'] as const) {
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
  const language = languageOf(state)
  const pending = options.pending ?? EMPTY_PENDING
  const pathDirty = options.pathDirty === true
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const toggleDisabled = pending.has('toggle')
  const visibilityDisabled = pending.has('visibility')
  const dockDisabled = pending.has('dockEdge')
  const sortDisabled = pending.has('sortMode')
  const capsuleWindowDisabled = pending.has('capsuleHistoryWindow')
  const languageDisabled = pending.has('language')
  const botDisabled = pending.has('botMonitor')
  const remoteDisabled = pending.has('remoteMonitor')
  const notifyDisabled = pending.has('notifications')
  const visibilityOptions = ['when-minimized', 'when-unfocused', 'always']
    .map(
      (mode) =>
        `<option value="${escapeHtml(mode)}"${s.visibility === mode ? ' selected' : ''}>${escapeHtml(visibilityLabel(mode as IslandSettings['visibility'], language))}</option>`
    )
    .join('')
  const dockOptions = ['left', 'right', 'top', 'bottom']
    .map(
      (edge) =>
        `<option value="${escapeHtml(edge)}"${s.dockEdge === edge ? ' selected' : ''}>${escapeHtml(dockLabel(edge as IslandSettings['dockEdge'], language))}</option>`
    )
    .join('')
  const sortOptions = (Object.keys(SORT_MODE_LABELS) as IslandSettings['sortMode'][])
    .map(
      (mode) =>
        `<option value="${escapeHtml(mode)}"${s.sortMode === mode ? ' selected' : ''}>${escapeHtml(sortModeLabel(mode, language))}</option>`
    )
    .join('')
  const capsuleWindowOptions = (
    Object.keys(CAPSULE_HISTORY_WINDOW_LABELS) as IslandSettings['capsuleHistoryWindow'][]
  )
    .map(
      (range) =>
        `<option value="${escapeHtml(range)}"${s.capsuleHistoryWindow === range ? ' selected' : ''}>${escapeHtml(capsuleHistoryWindowLabel(range, language))}</option>`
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
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.enableIsland'))}</div>
        <div class="setting-hint">${escapeHtml(state.islandVisible ? t(language, 'settings.enableIslandHintOn') : t(language, 'settings.enableIslandHintOff'))}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-island" type="checkbox" data-action="toggle-island" aria-label="${escapeHtml(t(language, 'settings.enableIsland'))}" ${state.islandVisible ? 'checked' : ''} ${toggleDisabled ? 'disabled' : ''}>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.visibility'))}</div>
        <div class="setting-hint">${escapeHtml(visibilityHint(s.visibility, language))}</div>
      </div>
      <div class="setting-control">
        <select class="select" id="setting-visibility" data-setting="visibility" aria-label="${escapeHtml(t(language, 'settings.visibility'))}" ${visibilityDisabled ? 'disabled' : ''}>${visibilityOptions}</select>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'lang.label'))}</div>
        <div class="setting-hint">${escapeHtml(t(language, 'lang.hint'))}</div>
      </div>
      <div class="setting-control">
        <select class="select lang-select" id="setting-language" data-setting="language" aria-label="${escapeHtml(t(language, 'lang.label'))}" ${languageDisabled ? 'disabled' : ''}>${languageOptionsHtml(language)}</select>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.dock'))}</div>
        <div class="setting-hint">${escapeHtml(dockHint(s.dockEdge, customPosition, language))}</div>
      </div>
      <div class="setting-control setting-control-inline">
        <select class="select" id="setting-dockEdge" data-setting="dockEdge" aria-label="${escapeHtml(t(language, 'settings.dock'))}" ${dockDisabled ? 'disabled' : ''}>${dockOptions}</select>
        ${
          customPosition
            ? `<button class="btn btn-sm btn-ghost" type="button" data-action="reset-position" ${positionResetPending ? 'disabled' : ''}>${escapeHtml(t(language, 'settings.resetPosition'))}</button>`
            : ''
        }
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.scale'))}</div>
        <div class="setting-hint">${escapeHtml(t(language, 'settings.scaleHint'))}</div>
      </div>
      <div class="setting-control setting-control-range">
        <div class="range-row">
          <input class="range" id="setting-islandScale" type="range" min="60" max="130" step="1" value="${escapeHtml(scalePct)}" data-setting="islandScale" aria-label="${escapeHtml(t(language, 'settings.scale'))}">
          <span class="range-value" id="setting-islandScale-value">${escapeHtml(scalePct)}%</span>
          ${
            scaleIsDefault
              ? ''
              : `<button class="btn btn-sm btn-ghost" type="button" data-action="reset-scale">${escapeHtml(t(language, 'settings.reset'))}</button>`
          }
        </div>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.sortMode'))}</div>
        <div class="setting-hint">${escapeHtml(sortModeHint(s.sortMode, language))}</div>
      </div>
      <div class="setting-control">
        <select class="select" id="setting-sortMode" data-setting="sortMode" aria-label="${escapeHtml(t(language, 'settings.sortMode'))}" ${sortDisabled ? 'disabled' : ''}>${sortOptions}</select>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.capsuleHistoryWindow'))}</div>
        <div class="setting-hint">${escapeHtml(capsuleHistoryWindowHint(s.capsuleHistoryWindow, language))}</div>
      </div>
      <div class="setting-control">
        <select class="select" id="setting-capsuleHistoryWindow" data-setting="capsuleHistoryWindow" aria-label="${escapeHtml(t(language, 'settings.capsuleHistoryWindow'))}" ${capsuleWindowDisabled ? 'disabled' : ''}>${capsuleWindowOptions}</select>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.botMonitor'))}</div>
        <div class="setting-hint">${botHint(state.botMonitor, now, language)}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-bot-monitor" type="checkbox" data-action="toggle-bot-monitor" aria-label="${escapeHtml(t(language, 'settings.botMonitor'))}" ${s.enableBotMonitor ? 'checked' : ''} ${botDisabled ? 'disabled' : ''}>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.remoteMonitor'))}</div>
        <div class="setting-hint">${escapeHtml(s.enableRemoteMonitor ? t(language, 'settings.remoteMonitorHintOn') : t(language, 'settings.remoteMonitorHintOff'))}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-remote-monitor" type="checkbox" data-action="toggle-remote-monitor" aria-label="${escapeHtml(t(language, 'settings.remoteMonitor'))}" ${s.enableRemoteMonitor ? 'checked' : ''} ${remoteDisabled ? 'disabled' : ''}>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-label">${escapeHtml(t(language, 'settings.notifications'))}</div>
        <div class="setting-hint">${escapeHtml(s.enableNotifications ? t(language, 'settings.notificationsHintOn') : t(language, 'settings.notificationsHintOff'))}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-notifications" type="checkbox" data-action="toggle-notifications" aria-label="${escapeHtml(t(language, 'settings.notifications'))}" ${s.enableNotifications ? 'checked' : ''} ${notifyDisabled ? 'disabled' : ''}>
      </div>
    </div>
  </section>`
}

export function renderHelperError(
  h: HelperStatusView,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  const err = h.lastError
  if (!err) return ''
  const steps =
    err.unsignedGuidance && err.steps && err.steps.length > 0
      ? `<div class="steps"><div class="steps-title">${escapeHtml(t(language, 'helper.unsignedStepsTitle'))}</div><ol>${err.steps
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

/** Shared disabled condition for the Helper "Download & enable" actions
 *  (body button and the collapsed header shortcut must stay in sync). */
export function helperDownloadDisabled(
  h: HelperStatusView,
  pending: ReadonlySet<string>
): boolean {
  const phaseBusy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  const invalidCustomPath =
    h.customPath.trim() !== '' &&
    h.phase === 'error' &&
    isInvalidCustomPathCode(h.lastError?.code)
  return (
    pending.has('helper-download') ||
    pending.has('helper-redownload') ||
    pending.has('helper-cleanup') ||
    pending.has('helper-restart') ||
    phaseBusy ||
    pending.has('path') ||
    !h.supported ||
    invalidCustomPath
  )
}

/** Disabled condition for the "Re-download Helper" action. A custom helper
 *  path is used directly and is never replaced by the cache download. */
export function helperRedownloadDisabled(
  h: HelperStatusView,
  pending: ReadonlySet<string>,
  hasCustomPath: boolean = h.customPath.trim() !== ''
): boolean {
  const phaseBusy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  const invalidCustomPath =
    hasCustomPath &&
    h.phase === 'error' &&
    isInvalidCustomPathCode(h.lastError?.code)
  return (
    pending.has('helper-redownload') ||
    pending.has('helper-download') ||
    pending.has('helper-cleanup') ||
    pending.has('helper-restart') ||
    phaseBusy ||
    pending.has('path') ||
    !h.supported ||
    hasCustomPath ||
    invalidCustomPath
  )
}

/** Disabled condition for the "Clean up old versions" action. */
export function helperCleanupDisabled(
  h: HelperStatusView,
  pending: ReadonlySet<string>
): boolean {
  const phaseBusy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  const oldVersions = Array.isArray(h.oldCacheVersions) ? h.oldCacheVersions : []
  return (
    pending.has('helper-cleanup') ||
    pending.has('helper-download') ||
    pending.has('helper-redownload') ||
    pending.has('helper-restart') ||
    pending.has('path') ||
    phaseBusy ||
    !h.supported ||
    Boolean(h.oldCacheError) ||
    oldVersions.length === 0
  )
}

export function renderHelper(
  state: IslandStateView,
  options: {
    pending?: ReadonlySet<string>
    pathDraft?: string | null
    pathDirty?: boolean
    pathExpanded?: boolean
  } = {}
): string {
  const h = state.helper
  const language = languageOf(state)
  const pending = options.pending ?? EMPTY_PENDING
  const pathDraft = options.pathDraft ?? null
  const pathDirty = options.pathDirty === true
  const phaseBusy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  const downloadPending = pending.has('helper-download') || phaseBusy
  const restartPending = pending.has('helper-restart')
  const pathPending = pending.has('path')
  const maintenancePending =
    downloadPending ||
    pending.has('helper-redownload') ||
    pending.has('helper-cleanup') ||
    restartPending
  const pathControlsDisabled = pathPending || maintenancePending
  const pathValue = pathDraft ?? state.settings.helperBinaryPath
  const hasCustomPath = state.settings.helperBinaryPath.trim() !== ''
  let downloadLabel = t(language, hasCustomPath ? 'helper.downloadWithCustom' : 'helper.download')
  if (h.phase === 'downloading') downloadLabel = t(language, 'helper.downloading')
  else if (h.phase === 'verifying') downloadLabel = t(language, 'helper.verifying')
  else if (h.phase === 'starting') downloadLabel = t(language, 'helper.starting')
  else if (pending.has('helper-download')) downloadLabel = t(language, 'helper.processing')
  let redownloadLabel = t(language, 'helper.redownload')
  if (pending.has('helper-redownload')) {
    if (h.phase === 'downloading') redownloadLabel = t(language, 'helper.redownloading')
    else if (h.phase === 'verifying') redownloadLabel = t(language, 'helper.verifying')
    else if (h.phase === 'starting') redownloadLabel = t(language, 'helper.starting')
    else redownloadLabel = t(language, 'helper.processing')
  }
  const oldVersions = Array.isArray(h.oldCacheVersions) ? h.oldCacheVersions : []
  const oldVersionsBytes = oldVersions.reduce(
    (sum, entry) => {
      if (entry.status === 'protected' || entry.status === 'skipped') return sum
      return sum + (typeof entry.bytes === 'number' && Number.isFinite(entry.bytes) ? entry.bytes : 0)
    },
    0
  )
  const cleanupPending = pending.has('helper-cleanup')
  const cleanupLabel = cleanupPending ? t(language, 'helper.cleaning') : t(language, 'helper.cleanup')
  const oldCacheError = typeof h.oldCacheError === 'string' && h.oldCacheError ? h.oldCacheError : ''
  const oldCacheErrorText = oldCacheError
    ? cleanupReasonText(language, oldCacheError, h.oldCacheErrorDetail)
    : ''
  const oldVersionItems = oldVersions
    .map((entry) => {
      const status = entry.status === 'protected' || entry.status === 'skipped' ? entry.status : ''
      const badge = status
        ? `<span class="badge" data-tone="warning" data-old-version-status="${status}" title="${escapeHtml(cleanupReasonText(language, entry.reasonCode ?? '', entry.reasonDetail))}">${escapeHtml(t(language, status === 'protected' ? 'helper.oldVersionProtected' : 'helper.oldVersionSkipped'))}</span>`
        : ''
      return `<li data-old-version="${escapeHtml(entry.version)}"${status ? ` data-old-version-state="${status}"` : ''}><span class="mono">${escapeHtml(entry.version)}</span>${badge}<span class="cache-old-bytes">${escapeHtml(formatBytes(entry.bytes))}</span></li>`
    })
    .join('')
  const manifestText = h.manifestDigest
    ? escapeHtml(h.manifestDigest)
    : escapeHtml(t(language, 'helper.manifestUnavailable'))
  const placeholderHint =
    !h.manifestReady && !hasCustomPath
      ? `<div class="hint-box"><strong>${escapeHtml(t(language, 'helper.manifestWarningStrong'))}</strong>${escapeHtml(t(language, 'helper.manifestWarningText'))}</div>`
      : ''
  const downloadDisabled = helperDownloadDisabled(h, pending)
  const redownloadDisabled = helperRedownloadDisabled(h, pending, hasCustomPath)
  const cleanupDisabled = helperCleanupDisabled(h, pending)
  const restartDisabled =
    restartPending ||
    pending.has('helper-download') ||
    pending.has('helper-redownload') ||
    pending.has('helper-cleanup') ||
    phaseBusy ||
    pathPending ||
    !h.supported
  const pathHint = `${t(language, 'helper.pathHint')}${pathDirty ? t(language, 'helper.pathDirty') : ''}`
  const pathExpanded = options.pathExpanded ?? (pathDirty || pathValue.trim() !== '')
  const pathLabel = t(language, 'helper.pathLabel')
  return `<section class="card" id="helper-card">
    <div class="helper-status-line">
      <span class="helper-summary">${escapeHtml(helperSummary(h, language))}</span>
      ${h.running && h.pid !== null ? `<span class="pill" data-tone="success"><span class="pill-dot"></span>PID ${escapeHtml(h.pid)}</span>` : ''}
      ${h.helperVersion ? `<span class="pill" data-tone="neutral">Helper v${escapeHtml(h.helperVersion)}</span>` : ''}
    </div>
    <dl class="kv-grid">
      <div class="kv"><dt>${escapeHtml(t(language, 'helper.platform'))}</dt><dd>${escapeHtml(platformLabel(h.platform, language))}${h.supported ? '' : escapeHtml(t(language, 'helper.unsupportedSuffix'))}</dd></div>
      <div class="kv"><dt>${escapeHtml(t(language, 'helper.version'))}</dt><dd>v${escapeHtml(h.version)}</dd></div>
      <div class="kv"><dt>${escapeHtml(t(language, 'helper.source'))}</dt><dd>${escapeHtml(sourceLabel(h.source, language))}</dd></div>
      <div class="kv"><dt>${escapeHtml(t(language, 'helper.processState'))}</dt><dd>${escapeHtml(t(language, h.running ? 'helper.running' : 'helper.notRunning'))}</dd></div>
      <div class="kv kv-wide"><dt>${escapeHtml(t(language, 'helper.executable'))}</dt><dd class="mono">${h.binaryPath ? escapeHtml(h.binaryPath) : '—'}</dd></div>
      <div class="kv kv-wide"><dt>${escapeHtml(t(language, 'helper.manifest'))}</dt><dd class="mono">${manifestText}</dd></div>
    </dl>
    ${placeholderHint}
    ${renderHelperError(h, language)}
    <div class="actions-row">
      ${
        !h.running
          ? `<button class="btn btn-primary" type="button" data-action="helper-download" ${downloadDisabled ? 'disabled' : ''}>${icon(phaseBusy ? 'refresh' : 'download', 14)}${escapeHtml(downloadLabel)}</button>`
          : ''
      }
      <button class="btn" type="button" data-action="helper-redownload" ${redownloadDisabled ? 'disabled' : ''}${hasCustomPath ? ` title="${escapeHtml(t(language, 'helper.redownloadCustomHint'))}"` : ''}>${icon(phaseBusy || pending.has('helper-redownload') ? 'refresh' : 'download', 14)}${escapeHtml(redownloadLabel)}</button>
      <button class="btn" type="button" data-action="helper-restart" ${restartDisabled ? 'disabled' : ''}>${icon('restart', 14)}${escapeHtml(restartPending ? t(language, 'helper.processing') : h.running ? t(language, 'helper.restart') : t(language, 'helper.redetect'))}</button>
    </div>
    <div class="cache-old" data-helper-old-cache>
      <div class="cache-old-head">
        <span class="cache-old-title">${escapeHtml(t(language, 'helper.oldVersionsTitle'))}</span>
        ${oldVersions.length > 0 ? `<span class="cache-old-size">${escapeHtml(t(language, 'helper.cleanupSize', { size: formatBytes(oldVersionsBytes) }))}</span>` : ''}
      </div>
      ${
        oldCacheError
          ? `<div class="cache-old-empty" data-cache-error="true">${escapeHtml(t(language, 'helper.oldVersionsError', { detail: oldCacheErrorText }))}</div>`
          : oldVersions.length > 0
            ? `<ul class="cache-old-list">${oldVersionItems}</ul>`
            : `<div class="cache-old-empty">${escapeHtml(t(language, 'helper.oldVersionsNone'))}</div>`
      }
      <div class="cache-old-actions">
        <button class="btn btn-sm" type="button" data-action="helper-cleanup" ${cleanupDisabled ? 'disabled' : ''}>${icon(cleanupPending ? 'refresh' : 'trash', 13)}${escapeHtml(cleanupLabel)}</button>
        ${hasCustomPath ? `<span class="cache-old-note">${escapeHtml(t(language, 'helper.cleanupNote'))}</span>` : ''}
      </div>
    </div>
    <div class="path-form">
      <div class="path-form-head">
        <button type="button" class="path-form-toggle" data-path-toggle="true" aria-expanded="${pathExpanded}" aria-controls="helper-path-body" aria-label="${escapeHtml(sectionToggleAriaLabel(language, pathExpanded, pathLabel))}">
          <span class="section-chevron" aria-hidden="true">${CHEVRON_SVG}</span>
          <span class="field-label">${escapeHtml(pathLabel)}</span>
        </button>
      </div>
      <div class="path-form-body" id="helper-path-body"${pathExpanded ? '' : ' hidden'}>
        <div class="path-row">
          <input id="helper-path-input" class="input" type="text" maxlength="1024" spellcheck="false" autocomplete="off" aria-label="${escapeHtml(pathLabel)}" placeholder="${escapeHtml(t(language, 'helper.pathPlaceholder'))}" value="${escapeHtml(pathValue)}" ${pathControlsDisabled ? 'disabled' : ''}>
          <button class="btn btn-sm" type="button" data-action="save-path" ${pathControlsDisabled ? 'disabled' : ''}>${escapeHtml(t(language, 'helper.savePath'))}</button>
          ${pathValue.trim() !== '' ? `<button class="btn btn-sm btn-ghost" type="button" data-action="clear-path" ${pathControlsDisabled ? 'disabled' : ''}>${escapeHtml(t(language, 'helper.clear'))}</button>` : ''}
        </div>
        <div class="field-hint">${escapeHtml(pathHint)}</div>
      </div>
    </div>
    <div class="hint-box"><strong>${escapeHtml(t(language, 'helper.degradedStrong'))}</strong>${escapeHtml(t(language, 'helper.degradedText'))}</div>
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
  const serverKey = bot.placeholderServerKey || stripRemotePrefix(bot.serverName || bot.selector || '')
  if (serverKey) {
    const color = isAvatarBg(bot.placeholderColor)
      ? bot.placeholderColor
      : serverAvatarColor(serverKey)
    const initial = bot.placeholderText || botInitialOf(bot.name || 'Bot')
    return `<span class="remote-bot-avatar-preview remote-bot-avatar-placeholder" aria-hidden="true" style="background-color:${color}">${escapeHtml(initial)}</span>`
  }
  return renderBotFallbackGlyph('remote-bot-avatar-preview remote-bot-avatar-fallback')
}

function renderRemoteBotPicker(
  bot: RemoteBotSummary,
  mascots: readonly AvailableMascot[],
  selectedMascotKey: string,
  keyAttr: string,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  const mascotButtons = mascots
    .map((mascot) => {
      const selected = selectedMascotKey === mascot.key
      return `<button class="mascot-option" type="button" data-action="remote-bot-avatar-mascot" data-remote-bot-key="${keyAttr}" data-mascot-key="${escapeHtml(mascot.key)}" data-selected="${selected ? 'true' : 'false'}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="${escapeHtml(t(language, 'remoteBots.selectMascot', { id: mascot.id }))}" title="${escapeHtml(mascot.id)}${selected ? escapeHtml(t(language, 'remoteBots.currentSuffix')) : ''}"><img class="item-avatar-img" src="${escapeHtml(mascot.dataUri)}" alt="" width="28" height="28" decoding="sync"></button>`
    })
    .join('')
  const noMascots = mascots.length === 0
  const currentBg = isAvatarBg(bot.effectiveAvatarBg) ? bot.effectiveAvatarBg.toLowerCase() : ''
  const swatches = REMOTE_BOT_AVATAR_COLORS.map((color) => {
    const current = currentBg === color
    return `<button class="color-swatch" type="button" data-action="remote-bot-avatar-color" data-remote-bot-key="${keyAttr}" data-avatar-color="${escapeHtml(color)}" style="background-color:${color}" aria-label="${escapeHtml(t(language, 'remoteBots.swatchLabel', { color }))}" title="${escapeHtml(color)}"${current ? ' data-current="true"' : ''}${noMascots ? ' disabled' : ''}></button>`
  }).join('')
  return `<div class="remote-bot-picker" data-remote-bot-key="${keyAttr}">
    ${
      noMascots
        ? `<div class="remote-bot-hint">${escapeHtml(t(language, 'remoteBots.pickerNoMascots'))}</div>`
        : `<div class="mascot-grid" role="group" aria-label="${escapeHtml(t(language, 'remoteBots.mascotGroup'))}">${mascotButtons}</div>`
    }
    <div class="color-swatches" role="group" aria-label="${escapeHtml(t(language, 'remoteBots.swatchGroup'))}">${swatches}</div>
  </div>`
}

/** Compact "远程 Bot 头像" area shown inside the remote server card. Every
 *  dynamic field is escaped and only validated local data URIs become images. */
export function renderRemoteBotAvatars(
  state: IslandStateView,
  options: RemoteServerRenderOptions = {}
): string {
  const language = languageOf(state)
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
            <div class="remote-bot-server">${escapeHtml(bot.serverName || bot.selector || t(language, 'remote.serverFallback'))}</div>
          </div>
          <div class="remote-bot-actions">
            <button class="btn btn-sm${isExpanded ? '' : ' btn-ghost'}" type="button" data-action="remote-bot-avatar-toggle" data-remote-bot-key="${keyAttr}" aria-expanded="${isExpanded ? 'true' : 'false'}">${escapeHtml(t(language, 'remoteBots.changeAvatar'))}</button>
            ${
              bot.hasOverride
                ? `<button class="btn btn-sm btn-ghost" type="button" data-action="remote-bot-avatar-reset" data-remote-bot-key="${keyAttr}">${escapeHtml(t(language, 'remoteBots.resetAuto'))}</button>`
                : ''
            }
          </div>
        </div>
        ${error ? `<div class="remote-bot-error" role="alert">${escapeHtml(error)}</div>` : ''}
        ${isExpanded ? renderRemoteBotPicker(bot, mascots, selectedMascotKey, keyAttr, language) : ''}
      </div>`
    })
    .filter(Boolean)
    .join('')
  return `<div class="remote-bots" id="remote-bots">
    <div class="remote-bots-title">${escapeHtml(t(language, 'remoteBots.title'))}</div>
    <div class="remote-bots-hint">${escapeHtml(t(language, 'remoteBots.hint'))}</div>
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
  const language = languageOf(state)
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const remote = state.remoteMonitor
  const enabled = remote ? remote.enabled : state.settings.enableRemoteMonitor
  const servers = Array.isArray(remote?.serverList) ? remote.serverList : []
  const online = servers.filter((server) => server.state === 'online').length
  const hint = remote
    ? remoteHint(remote, now, language)
    : state.settings.enableRemoteMonitor
      ? t(language, 'remote.hint.noServer')
      : t(language, 'remote.hint.disabled')
  const pillTone = !enabled ? 'neutral' : servers.length === 0 ? 'neutral' : online === servers.length ? 'success' : 'warning'
  const pillText = !enabled
    ? t(language, 'remote.pillOff')
    : servers.length === 0
      ? t(language, 'remote.pillNone')
      : t(language, 'remote.pillOnline', { online, total: servers.length })
  const rows = servers
    .map((server) => {
      const tone = remoteServerStateTone(server.state)
      const label = remoteServerStateLabel(server.state, language)
      const parts: string[] = []
      if (server.agents > 0) {
        parts.push(escapeHtml(t(language, 'remote.agentsCount', { count: server.agents })))
      }
      if (server.consecutiveFailures > 0) {
        parts.push(
          escapeHtml(
            t(language, 'remote.consecutiveFailures', { count: server.consecutiveFailures })
          )
        )
      }
      if (server.nextRetryAt !== null) {
        parts.push(
          `${escapeHtml(t(language, 'remote.nextRetryLabel'))} <span data-remote-retry-ts="${escapeHtml(server.nextRetryAt)}">${escapeHtml(formatRelativeTime(server.nextRetryAt, now, '—', language))}</span>`
        )
      }
      return `<div class="setting-row" data-remote-server="true" data-server-state="${escapeHtml(server.state)}">
        <div class="setting-text">
          <div class="setting-label">${escapeHtml(server.name || server.id || t(language, 'remote.serverFallback'))}</div>
          <div class="setting-hint">${parts.length > 0 ? parts.join(' · ') : escapeHtml(t(language, 'remote.noAgents'))}</div>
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
      <div class="card-title">${icon('shield', 14)}${escapeHtml(t(language, 'remote.title'))} <span class="card-subtitle">${escapeHtml(pillText)}</span></div>
      <span class="pill" data-tone="${pillTone}"><span class="pill-dot"></span>${escapeHtml(pillText)}</span>
    </div>
    <div class="remote-hint">${hint}</div>
    ${rows}
    ${botAvatars}
  </section>`
}

export function renderView(state: IslandStateView, context: PanelRenderContext = {}): string {
  const language = languageOf(state)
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
  ${renderNotice(notice, language)}
  ${state.degraded ? renderBanner(language) : ''}
  ${renderHelper(state, { pending, pathDraft, pathDirty, pathExpanded: context.advancedPathExpanded })}
  <div class="layout">
    <div class="col">
      ${renderKpis(state)}
      ${renderItems(state, pending, { finishedExpanded: context.finishedExpanded, agentsExpanded: context.agentsExpanded })}
    </div>
    <div class="col">
      ${renderSettings(state, { pending, pathDirty, now })}${renderRemoteServers(state, remoteOptions)}
    </div>
  </div>
  ${renderFooter(language)}`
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

export const PANEL_FOOTER_HTML = `<div class="footer-note">${escapeHtml(
  t('zh-CN', 'footer.privacy')
)}</div>`

/** Fixed, stable panel skeleton: every later update replaces only the
 *  `#slot-*` container whose real content actually changed. */
function renderSectionShell(
  id: PanelMainSectionId,
  expanded: boolean,
  bodyHtml: string,
  language: UiLanguage
): string {
  const info =
    id === 'overview'
      ? t(language, 'items.title')
      : id === 'settings'
        ? t(language, 'settings.title')
        : t(language, 'helper.title')
  const helperAction =
    id === 'helper'
      ? `<button type="button" class="btn btn-sm section-header-action" data-action="helper-download" data-helper-install-action hidden>${escapeHtml(t(language, 'section.helperInstall'))}</button>`
      : ''
  return `<section class="panel-section" id="section-${id}" data-section-id="${id}" data-collapsed="${!expanded}" data-tone="neutral">
      <h2 class="section-header">
        <button type="button" class="section-toggle" data-section-toggle="${id}" aria-expanded="${expanded}" aria-controls="section-${id}-body" aria-label="${escapeHtml(sectionToggleAriaLabel(language, expanded, info))}">
          <span class="section-chevron" aria-hidden="true">${CHEVRON_SVG}</span>
          <span class="section-title">${escapeHtml(info)}</span>
          <span class="section-summary" data-section-summary="${id}"></span>
          <span class="section-attention" data-section-attention="${id}" hidden></span>
        </button>
        ${helperAction}
      </h2>
      <div id="section-${id}-body" class="section-body"${expanded ? '' : ' hidden'}>
        ${bodyHtml}
      </div>
    </section>`
}

export function renderPanelSkeleton(language: UiLanguage = DEFAULT_UI_LANGUAGE): string {
  return `<div id="panel-skeleton">
    <div id="slot-topbar"></div>
    <div id="slot-notice"></div>
    <div id="slot-banner"></div>
    ${renderSectionShell('helper', false, '<div id="slot-helper"></div>', language)}
    <div class="layout">
      <div class="col">
        ${renderSectionShell('overview', true, '<div id="slot-kpis"></div>\n        <div id="slot-items"></div>', language)}
      </div>
      <div class="col">
        ${renderSectionShell('settings', true, '<div id="slot-settings"></div>', language)}
      </div>
    </div>
    <div id="slot-footer"></div>
  </div>`
}

export function renderFooter(language: UiLanguage = DEFAULT_UI_LANGUAGE): string {
  if (normalizeLanguage(language) === 'zh-CN') return PANEL_FOOTER_HTML
  return `<div class="footer-note">${escapeHtml(t(language, 'footer.privacy'))}</div>`
}

export function renderPanelSections(
  state: IslandStateView,
  context: PanelRenderContext = {}
): Record<PanelSlotId, string> {
  const language = languageOf(state)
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
    'slot-notice': renderNotice(notice, language),
    'slot-banner': state.degraded ? renderBanner(language) : '',
    'slot-kpis': renderKpis(state),
    'slot-items': renderItems(state, pending, {
      finishedExpanded: context.finishedExpanded,
      agentsExpanded: context.agentsExpanded
    }),
    'slot-settings': `${renderSettings(state, { pending, pathDirty, now })}${renderRemoteServers(state, remoteOptions)}`,
    'slot-helper': renderHelper(state, {
      pending,
      pathDraft,
      pathDirty,
      pathExpanded: context.advancedPathExpanded
    }),
    'slot-footer': renderFooter(language)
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

export function renderLoading(
  loading: boolean,
  connectError: string | null,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  if (connectError) {
    return `<div class="loading"><div class="fatal-card">
      <div class="fatal-title">${escapeHtml(t(language, 'loading.connectTitle'))}</div>
      <div class="fatal-text">${escapeHtml(connectError)}</div>
      <div class="actions-row actions-center">
        <button class="btn btn-primary" type="button" data-action="retry-connect">${escapeHtml(t(language, 'loading.retry'))}</button>
      </div>
    </div></div>`
  }
  if (!loading) {
    return `<div class="loading"><div class="fatal-card"><div class="fatal-title">${escapeHtml(t(language, 'loading.emptyTitle'))}</div><div class="fatal-text">${escapeHtml(t(language, 'loading.emptyText'))}</div><div class="actions-row actions-center"><button class="btn btn-primary" type="button" data-action="retry-connect">${escapeHtml(t(language, 'loading.retry'))}</button></div></div></div>`
  }
  return `<div class="loading"><div class="loading-card"><div class="spinner"></div><div class="fatal-title">${escapeHtml(t(language, 'loading.title'))}</div><div class="fatal-text">${escapeHtml(t(language, 'loading.text'))}</div></div></div>`
}

export function renderFatalNoOrca(language: UiLanguage = DEFAULT_UI_LANGUAGE): string {
  return `<div class="loading"><div class="fatal-card">
    <div class="fatal-title">${escapeHtml(t(language, 'fatal.noOrcaTitle'))}</div>
    <div class="fatal-text">${escapeHtml(t(language, 'fatal.noOrcaText'))}</div>
  </div></div>`
}
