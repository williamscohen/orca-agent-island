// Agent Island control panel — a sandboxed HTML frame. It only talks to the
// worker through `orca.plugin.request` / `orca.plugin.on('island.state')` and
// never opens links, loads remote assets or makes network requests.

import type { OrcaFrameApi } from 'orca/frame'
import '../panel-contract'
import type { IslandDismissInput, IslandRemoteBotAvatarInput } from '../panel-contract'
import {
  DEFAULT_ISLAND_SCALE,
  isUiLanguage,
  type HelperStatusView,
  type IslandActionResult,
  type IslandItemView,
  type IslandSettings,
  type IslandStateView,
  type JumpResponse,
  type UiLanguage
} from '../types'
import { languageLabel, normalizeLanguage, t } from '../i18n'
import {
  CAPSULE_HISTORY_WINDOW_LABELS,
  DOCK_LABELS,
  SORT_MODE_LABELS,
  VISIBILITY_LABELS,
  capsuleHistoryWindowLabel,
  sortModeLabel,
  currentElapsed,
  dockLabel,
  formatBytes,
  formatElapsed,
  formatRelativeTime,
  isUnreadFinished,
  parseScaleInputValue,
  visibilityLabel
} from './format'
import {
  PANEL_MAIN_SECTION_IDS,
  PANEL_SLOT_IDS,
  keyedItemRowSnapshots,
  isHelperErrorForPanel,
  helperDownloadDisabled,
  isHelperNotInstalled,
  panelItemGroups,
  panelSectionHeaderInfo,
  planKeyedItemRows,
  planPanelSlotUpdates,
  renderFatalNoOrca,
  renderItem,
  renderLoading,
  renderPanelSections,
  renderPanelSkeleton,
  sectionToggleAriaLabel,
  type KeyedItemRowSnapshot,
  type PanelMainSectionId,
  type PanelItemGroupKey,
  type PanelSlotId
} from './render'
import { reconcileChildOrder } from './reconcile'
import {
  applyRemoteBotAvatarOutcome,
  buildColorSetInput,
  buildMascotSetInput,
  buildResetInput,
  createRemoteBotControlState,
  recordRemoteBotAvatarError,
  rememberRemoteBotSelection,
  remoteBotErrorsRecord,
  remoteBotExpandedSet,
  remoteBotSelectedMascotsRecord,
  toggleRemoteBotPicker,
  type RemoteBotControlState
} from './remote-bot-control'
import { handlePanelLanguageChange } from './language'
import {
  beginMissingAvatarFetch,
  completeMissingAvatarFetch,
  createMissingAvatarFetchGate,
  createPanelStateCache,
  type MissingAvatarFetchGate,
  type PanelStateCache
} from './state-cache'
import { adoptPanelState, commitPanelState } from './state-adopt'

// `window.orca` is injected by Orca's frame shell; when the file is opened
// outside Orca we show a friendly message instead of throwing.
const frame: OrcaFrameApi | undefined = (globalThis as { orca?: OrcaFrameApi }).orca
const root: HTMLElement | null =
  typeof document !== 'undefined' ? document.getElementById('app') : null

const NOTICE_MS = 6500
let current: IslandStateView | null = null
let loading = true
let connectError: string | null = null
let notice: { tone: 'info' | 'success' | 'warning' | 'danger'; text: string; seq: number } | null = null
let noticeSeq = 0
let noticeTimer: ReturnType<typeof setTimeout> | null = null
let pathDraft: string | null = null
let pathDirty = false
const pending = new Set<string>()
const SCALE_LIVE_SEND_MS = 70
let sliderDragging = false
let scaleDraft: number | null = null
let scaleLiveTimer: ReturnType<typeof setTimeout> | null = null
let scaleLiveValue: number | null = null
let scaleRequestSeq = 0
let skeletonMounted = false
const sectionSignatures: Partial<Record<PanelSlotId, string>> = {}
let keyedItemSnapshots: KeyedItemRowSnapshot[] = []
const remoteBotControl: RemoteBotControlState = createRemoteBotControlState()
let itemsLanguage: UiLanguage | null = null
const LANGUAGE_CACHE_KEY = 'agentIslandPanelLanguage'

function readCachedLanguage(): UiLanguage {
  try {
    const value = globalThis.localStorage?.getItem(LANGUAGE_CACHE_KEY)
    if (isUiLanguage(value)) return value
  } catch {
    // Sandboxed frames without storage keep the default language.
  }
  return 'zh-CN'
}

function writeCachedLanguage(language: UiLanguage): void {
  try {
    globalThis.localStorage?.setItem(LANGUAGE_CACHE_KEY, language)
  } catch {
    // Best-effort only; the worker remains the source of truth.
  }
}

export const PANEL_SECTIONS_STORAGE_KEY = 'agentIslandPanelSections.v1'

const SECTION_PREF_KEYS = ['overview', 'settings', 'helper', 'finished', 'agents', 'advancedPath'] as const
type SectionPrefKey = (typeof SECTION_PREF_KEYS)[number]
export type PanelSectionPrefs = Partial<Record<SectionPrefKey, boolean>>

function sanitizeSectionPrefs(value: unknown): PanelSectionPrefs {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const record = value as Record<string, unknown>
  const prefs: PanelSectionPrefs = {}
  for (const key of SECTION_PREF_KEYS) {
    if (typeof record[key] === 'boolean') prefs[key] = record[key]
  }
  return prefs
}

export function readPanelSectionPrefs(): PanelSectionPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(PANEL_SECTIONS_STORAGE_KEY)
    if (!raw) return {}
    return sanitizeSectionPrefs(JSON.parse(raw))
  } catch {
    return {}
  }
}

export function writePanelSectionPrefs(prefs: PanelSectionPrefs): void {
  try {
    globalThis.localStorage?.setItem(
      PANEL_SECTIONS_STORAGE_KEY,
      JSON.stringify(sanitizeSectionPrefs(prefs))
    )
  } catch {
    // Sandboxed frames without storage fall back to memorySectionPrefs.
  }
}

let memorySectionPrefs: PanelSectionPrefs = {}
let sectionPrefsLoaded = false
let collapsibleReady = false
const sectionExpanded: Record<PanelMainSectionId, boolean> = {
  overview: true,
  settings: true,
  helper: false
}
let finishedExpanded = false
let agentsExpanded = false
let advancedPathExpanded = false
let prevHelperError = false
let prevUnreadFinished = 0
let prevPathAutoOpen = false
let helperAttention = false
let collapsibleDomState: IslandStateView | null = null

function loadSectionPrefs(): PanelSectionPrefs {
  if (!sectionPrefsLoaded) {
    memorySectionPrefs = readPanelSectionPrefs()
    sectionPrefsLoaded = true
  }
  return memorySectionPrefs
}

function storeSectionPref(key: SectionPrefKey, value: boolean): void {
  memorySectionPrefs = { ...loadSectionPrefs(), [key]: value }
  writePanelSectionPrefs(memorySectionPrefs)
}

function unreadFinishedCount(state: IslandStateView): number {
  return state.items.filter(isUnreadFinished).length
}

function pathAutoOpenCondition(state: IslandStateView): boolean {
  const savedPath = state.settings.helperBinaryPath.trim()
  const draftPath = (pathDraft ?? savedPath).trim()
  const customPathError =
    state.helper.lastError !== null &&
    (state.helper.source === 'custom' || savedPath !== '')
  return pathDirty || draftPath !== '' || customPathError
}

function initCollapsibleState(state: IslandStateView): void {
  const prefs = loadSectionPrefs()
  sectionExpanded.overview = prefs.overview ?? true
  sectionExpanded.settings = prefs.settings ?? true
  // Issue #49: new users and reset prefs start with the Helper section collapsed.
  sectionExpanded.helper = prefs.helper ?? false
  finishedExpanded = prefs.finished ?? unreadFinishedCount(state) > 0
  agentsExpanded = prefs.agents ?? false
  advancedPathExpanded = prefs.advancedPath ?? pathAutoOpenCondition(state)
  prevHelperError = isHelperErrorForPanel(state)
  prevUnreadFinished = unreadFinishedCount(state)
  prevPathAutoOpen = pathAutoOpenCondition(state)
  helperAttention = false
  collapsibleReady = true
  collapsibleDomState = state
}

function updateCollapsibleMemory(state: IslandStateView): void {
  collapsibleDomState = state
  if (!collapsibleReady) {
    initCollapsibleState(state)
    return
  }
  const helperError = isHelperErrorForPanel(state)
  if (helperError && !prevHelperError) {
    sectionExpanded.helper = true
    helperAttention = true
  } else if (!helperError) {
    helperAttention = false
  }
  prevHelperError = helperError

  const unreadNow = unreadFinishedCount(state)
  if (unreadNow > prevUnreadFinished) finishedExpanded = true
  prevUnreadFinished = unreadNow

  const pathNow = pathAutoOpenCondition(state)
  if (pathNow && !prevPathAutoOpen) advancedPathExpanded = true
  prevPathAutoOpen = pathNow
}

function setTextIfChanged(el: HTMLElement | null, text: string): void {
  if (el && el.textContent !== text) el.textContent = text
}

function applyCollapsibleDom(state: IslandStateView): void {
  if (typeof document === 'undefined') return
  const language = normalizeLanguage(state.settings.language)
  for (const id of PANEL_MAIN_SECTION_IDS) {
    const sectionEl = document.getElementById(`section-${id}`)
    if (!sectionEl) continue
    const expanded = sectionExpanded[id]
    const info = panelSectionHeaderInfo(state, id)
    const toggle = sectionEl.querySelector<HTMLButtonElement>('.section-toggle')
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(expanded))
      toggle.setAttribute('aria-label', sectionToggleAriaLabel(language, expanded, info.title))
    }
    const body = sectionEl.querySelector<HTMLElement>('.section-body')
    if (body && body.hidden !== !expanded) body.hidden = !expanded
    sectionEl.setAttribute('data-collapsed', String(!expanded))
    sectionEl.setAttribute('data-tone', info.tone)
    setTextIfChanged(sectionEl.querySelector<HTMLElement>('.section-title'), info.title)
    setTextIfChanged(sectionEl.querySelector<HTMLElement>('[data-section-summary]'), info.summary)
    const attentionEl = sectionEl.querySelector<HTMLElement>('[data-section-attention]')
    const showAttention = id === 'helper' && helperAttention
    if (attentionEl) {
      attentionEl.hidden = !showAttention
      setTextIfChanged(attentionEl, showAttention ? t(language, 'section.expandHelperOnError') : '')
    }
    if (id === 'helper') {
      sectionEl.setAttribute('data-attention', String(showAttention))
      const installAction = sectionEl.querySelector<HTMLElement>('[data-helper-install-action]')
      if (installAction) {
        const notInstalled = isHelperNotInstalled(state.helper)
        const installDisabled = helperDownloadDisabled(state.helper, pending)
        installAction.hidden = !notInstalled
        ;(installAction as HTMLButtonElement).disabled = installDisabled
        setTextIfChanged(installAction, t(language, 'section.helperInstall'))
      }
    }
  }

  const finishedGroup = document.querySelector<HTMLElement>('.group[data-group="finished"]')
  if (finishedGroup) {
    const toggle = finishedGroup.querySelector<HTMLButtonElement>('[data-group-toggle]')
    const body = finishedGroup.querySelector<HTMLElement>('.group-body')
    const label = t(language, 'group.finished')
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(finishedExpanded))
      toggle.setAttribute('aria-label', sectionToggleAriaLabel(language, finishedExpanded, label))
    }
    if (body && body.hidden !== !finishedExpanded) body.hidden = !finishedExpanded
    finishedGroup.setAttribute('data-collapsed', String(!finishedExpanded))
    const unread = unreadFinishedCount(state)
    const badge = finishedGroup.querySelector<HTMLElement>('[data-finished-unread]')
    if (badge) {
      badge.hidden = unread === 0
      setTextIfChanged(badge, unread > 0 ? t(language, 'section.unreadSummary', { count: unread }) : '')
    }
  }

  const agentsGroup = document.querySelector<HTMLElement>('.group[data-group="agents"]')
  if (agentsGroup) {
    const toggle = agentsGroup.querySelector<HTMLButtonElement>('[data-group-toggle="agents"]')
    const body = agentsGroup.querySelector<HTMLElement>('.group-body')
    const label = t(language, 'group.agents')
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(agentsExpanded))
      toggle.setAttribute('aria-label', sectionToggleAriaLabel(language, agentsExpanded, label))
    }
    if (body && body.hidden !== !agentsExpanded) body.hidden = !agentsExpanded
    agentsGroup.setAttribute('data-collapsed', String(!agentsExpanded))
  }

  const pathToggle = document.querySelector<HTMLButtonElement>('[data-path-toggle]')
  if (pathToggle) {
    const pathLabel = t(language, 'helper.pathLabel')
    pathToggle.setAttribute('aria-expanded', String(advancedPathExpanded))
    pathToggle.setAttribute(
      'aria-label',
      sectionToggleAriaLabel(language, advancedPathExpanded, pathLabel)
    )
    const body = document.getElementById('helper-path-body')
    if (body && body.hidden !== !advancedPathExpanded) body.hidden = !advancedPathExpanded
  }
}

/** Synchronizes collapse preferences/edges with state pushes and patches only
 *  header attributes/text and body `hidden` in place (never rebuilds DOM). */
export function syncCollapsibleHeaders(state: IslandStateView): void {
  updateCollapsibleMemory(state)
  applyCollapsibleDom(state)
}

export function togglePanelSection(id: PanelMainSectionId): void {
  sectionExpanded[id] = !sectionExpanded[id]
  if (id === 'helper') helperAttention = false
  storeSectionPref(id, sectionExpanded[id])
  const state = current ?? collapsibleDomState
  if (state) applyCollapsibleDom(state)
}

function toggleFinishedGroup(): void {
  finishedExpanded = !finishedExpanded
  storeSectionPref('finished', finishedExpanded)
  const state = current ?? collapsibleDomState
  if (state) applyCollapsibleDom(state)
}

function toggleAgentsGroup(): void {
  agentsExpanded = !agentsExpanded
  storeSectionPref('agents', agentsExpanded)
  const state = current ?? collapsibleDomState
  if (state) applyCollapsibleDom(state)
}

function toggleAdvancedPath(): void {
  advancedPathExpanded = !advancedPathExpanded
  storeSectionPref('advancedPath', advancedPathExpanded)
  const state = current ?? collapsibleDomState
  if (state) applyCollapsibleDom(state)
}

export function handleCollapsibleClick(target: HTMLElement | null): boolean {
  if (!target || typeof target.closest !== 'function') return false
  if (target.closest('[data-action]')) return false
  const sectionBtn = target.closest('[data-section-toggle]') as HTMLElement | null
  if (sectionBtn) {
    const id = sectionBtn.getAttribute('data-section-toggle') as PanelMainSectionId | null
    if (id && (PANEL_MAIN_SECTION_IDS as readonly string[]).includes(id)) {
      togglePanelSection(id)
      return true
    }
  }
  if (target.closest('[data-group-toggle="finished"]')) {
    toggleFinishedGroup()
    return true
  }
  if (target.closest('[data-group-toggle="agents"]')) {
    toggleAgentsGroup()
    return true
  }
  if (target.closest('[data-path-toggle]')) {
    toggleAdvancedPath()
    return true
  }
  return false
}

export function focusHelperSection(): void {
  if (typeof document === 'undefined') return
  const target = document.getElementById('helper-card') ?? document.getElementById('section-helper')
  if (!target) return
  if (!sectionExpanded.helper) {
    sectionExpanded.helper = true
    helperAttention = false
    storeSectionPref('helper', true)
    const state = current ?? collapsibleDomState
    if (state) applyCollapsibleDom(state)
  }
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
}

/** Resets module-level collapse state so tests can re-create the controller. */
export function resetPanelCollapsibleState(): void {
  memorySectionPrefs = {}
  sectionPrefsLoaded = false
  collapsibleReady = false
  sectionExpanded.overview = true
  sectionExpanded.settings = true
  sectionExpanded.helper = false
  finishedExpanded = false
  agentsExpanded = false
  advancedPathExpanded = false
  prevHelperError = false
  prevUnreadFinished = 0
  prevPathAutoOpen = false
  helperAttention = false
  collapsibleDomState = null
}

/** Current UI language, falling back to zh-CN before the first state arrives. */
function uiLanguage(): UiLanguage {
  return normalizeLanguage(current?.settings.language ?? readCachedLanguage())
}

/** Keeps `<html lang>` in sync with the panel UI language. */
function syncDocumentLanguage(language: UiLanguage = uiLanguage()): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = language
    try {
      document.documentElement.setAttribute('lang', language)
    } catch {
      // Attribute syncing is best-effort in minimal DOM hosts.
    }
  }
}
const panelStateCache: PanelStateCache = createPanelStateCache()
const missingAvatarFetchGate: MissingAvatarFetchGate = createMissingAvatarFetchGate()

// ---------------------------------------------------------------------------
// Icons (inline SVG, no external resources)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describeError(error: unknown, language: UiLanguage = uiLanguage()): string {
  if (isRecord(error)) {
    const code = typeof error.code === 'string' ? error.code : ''
    const message = typeof error.message === 'string' ? error.message : ''
    if (message && code) return `${message}${t(language, 'error.codeSuffix', { code })}`
    if (message) return message
    if (code) return code
  }
  if (error instanceof Error && error.message) return error.message
  return String(error ?? t(language, 'panel.unknownError'))
}

/** Single write point for the panel's current state: keeps remote-Bot picker
 *  state (expanded keys / errors / selection) aligned with the live Bot list. */
function setCurrentState(next: IslandStateView): void {
  current = commitPanelState(remoteBotControl, next)
}

/** One background `island.getState` fetch per missing non-mascot avatar-key
 *  signature when the trimmed push omitted `avatars`. The gate blocks
 *  concurrent requests and repeated retries for the same missing signature. */
function requestMissingPanelAvatars(keys: readonly string[]): void {
  if (!frame) return
  if (beginMissingAvatarFetch(missingAvatarFetchGate, keys) === null) return
  void (async () => {
    try {
      const state = await frame.plugin.request('island.getState')
      if (adoptState(state)) render()
    } catch (error) {
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn(`[agent-island] 补拉面板状态失败：${describeError(error)}`)
      }
      render()
    } finally {
      completeMissingAvatarFetch(missingAvatarFetchGate)
    }
  })()
}

function adoptState(value: unknown): value is IslandStateView {
  const adopted = adoptPanelState(
    {
      cache: panelStateCache,
      gate: missingAvatarFetchGate,
      setCurrentState,
      requestMissingAvatars: requestMissingPanelAvatars
    },
    value
  )
  if (!adopted) return false
  if (isUiLanguage(adopted.settings.language)) {
    writeCachedLanguage(adopted.settings.language)
    syncDocumentLanguage(adopted.settings.language)
  }
  loading = false
  connectError = null
  return true
}

function adoptActionResult(value: unknown): boolean | null {
  if (!isRecord(value)) return null
  if ('state' in value) adoptState(value.state)
  if (typeof value.ok === 'boolean') return value.ok
  return null
}

function resultError(value: unknown): string | null {
  if (!isRecord(value)) return null
  if (typeof value.error === 'string' && value.error) return value.error
  if (isRecord(value.error) && typeof value.error.message === 'string' && value.error.message) {
    return value.error.message
  }
  return null
}

function showNotice(tone: 'info' | 'success' | 'warning' | 'danger', text: string): void {
  if (noticeTimer !== null) {
    clearTimeout(noticeTimer)
    noticeTimer = null
  }
  notice = { tone, text, seq: ++noticeSeq }
  const seq = notice.seq
  noticeTimer = setTimeout(() => {
    noticeTimer = null
    if (notice && notice.seq === seq) {
      notice = null
      render()
    }
  }, NOTICE_MS)
  render()
}

function dismissNotice(): void {
  if (noticeTimer !== null) {
    clearTimeout(noticeTimer)
    noticeTimer = null
  }
  notice = null
  render()
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function applyTheme(scheme: 'light' | 'dark'): void {
  const rootEl = document.documentElement
  rootEl.classList.toggle('light', scheme === 'light')
  rootEl.classList.toggle('dark', scheme === 'dark')
}

/** Best-effort sync of the panel's color scheme to the worker (which persists
 *  it and forwards `theme` to the helper). Failures never break the panel. */
function reportTheme(scheme: 'light' | 'dark'): void {
  if (!frame) return
  try {
    void frame.plugin
      .request('island.theme.sync', { mode: scheme })
      .catch(() => {
        // Older workers without the request simply ignore the sync.
      })
  } catch {
    // Theme sync is best-effort.
  }
}

function restoreFocus(
  activeId: string | null,
  selection: readonly [number | null, number | null] | null
): void {
  if (!activeId) return
  const el = document.getElementById(activeId)
  if (!el) return
  try {
    if (document.activeElement !== el) el.focus({ preventScroll: true })
    if (el instanceof HTMLInputElement && el.type === 'text' && selection && selection[0] !== null) {
      el.setSelectionRange(selection[0], selection[1] ?? selection[0])
    }
  } catch {
    // Focus restoration is best effort.
  }
}

/** Resets the keyed items-slot snapshot cache and rendered language marker
 *  (used when the skeleton is rebuilt and by behavioural tests). */
export function resetItemsSlotState(): void {
  keyedItemSnapshots = []
  itemsLanguage = null
}

/** Read-only view of the keyed items-slot cache for behavioural tests. */
export function itemsSlotSnapshotState(): {
  language: UiLanguage | null
  snapshots: KeyedItemRowSnapshot[]
} {
  return {
    language: itemsLanguage,
    snapshots: keyedItemSnapshots.map((snapshot) => ({ ...snapshot }))
  }
}

function resetPanelSkeleton(): void {
  skeletonMounted = false
  resetItemsSlotState()
  for (const slot of PANEL_SLOT_IDS) delete sectionSignatures[slot]
}

function parsePanelElement(html: string): HTMLElement | null {
  const template = document.createElement('template')
  template.innerHTML = html.trim()
  return template.content.firstElementChild as HTMLElement | null
}

function syncItemsHeader(card: HTMLElement, newCard: HTMLElement): void {
  const oldHeader = card.querySelector<HTMLElement>('.card-header')
  const newHeader = newCard.querySelector<HTMLElement>('.card-header')
  if (!oldHeader && !newHeader) return
  if (!oldHeader && newHeader) {
    card.insertBefore(newHeader.cloneNode(true), card.firstChild)
    return
  }
  if (oldHeader && !newHeader) {
    oldHeader.remove()
    return
  }
  if (!oldHeader || !newHeader) return
  const oldSubtitle = oldHeader.querySelector<HTMLElement>('.card-subtitle')
  const newSubtitle = newHeader.querySelector<HTMLElement>('.card-subtitle')
  if (!oldSubtitle && newSubtitle) {
    oldHeader.insertBefore(newSubtitle.cloneNode(true), oldHeader.firstChild)
  } else if (oldSubtitle && !newSubtitle) {
    oldSubtitle.remove()
  } else if (oldSubtitle && newSubtitle && oldSubtitle.textContent !== newSubtitle.textContent) {
    oldSubtitle.textContent = newSubtitle.textContent
  }
  const oldButton = oldHeader.querySelector<HTMLButtonElement>('button[data-action="dismiss-all"]')
  const newButton = newHeader.querySelector<HTMLButtonElement>('button[data-action="dismiss-all"]')
  if (!oldButton && newButton) {
    oldHeader.appendChild(newButton)
  } else if (oldButton && !newButton) {
    oldButton.remove()
  } else if (oldButton && newButton) {
    if (oldButton.textContent !== newButton.textContent) {
      oldButton.textContent = newButton.textContent
    }
    const disabled = newButton.hasAttribute('disabled')
    if (oldButton.disabled !== disabled) oldButton.disabled = disabled
  }
}

/** Reconciles the keyed items card DOM. Exported for behavioural tests; a
 *  language change performs one full card rebuild (including group headings
 *  and empty states) and clears the cached row snapshots. */
export function syncItemsSlot(
  container: HTMLElement,
  state: IslandStateView,
  html: string
): void {
  const language = normalizeLanguage(state.settings.language)
  if (itemsLanguage !== language) {
    // A language switch changes every group heading, badge and empty-state
    // text; rebuild the card once rather than patching each label in place.
    container.innerHTML = html
    keyedItemSnapshots = keyedItemRowSnapshots(state)
    itemsLanguage = language
    return
  }
  const card = container.querySelector<HTMLElement>('#items-card')
  if (!card) {
    container.innerHTML = html
    keyedItemSnapshots = keyedItemRowSnapshots(state)
    return
  }
  const newCard = parsePanelElement(html)
  if (!newCard) {
    container.innerHTML = html
    keyedItemSnapshots = keyedItemRowSnapshots(state)
    return
  }
  syncItemsHeader(card, newCard)

  // Capture existing row nodes before removing/reordering groups so a row that
  // moves out of a now-empty group keeps its DOM identity and avatar <img>.
  const rowById = new Map<string, HTMLElement>()
  for (const row of Array.from(card.querySelectorAll<HTMLElement>('.item[data-item-id]'))) {
    const id = row.dataset.itemId
    if (id) rowById.set(id, row)
  }

  const groups = panelItemGroups(state)
  const nonEmptyGroups = groups.filter((group) => group.items.length > 0)
  const desiredKeys = new Set<PanelItemGroupKey>(nonEmptyGroups.map((group) => group.key))
  for (const existing of Array.from(card.querySelectorAll<HTMLElement>('.group[data-group]'))) {
    const key = existing.dataset.group as PanelItemGroupKey | undefined
    if (!key || !desiredKeys.has(key)) existing.remove()
  }
  const existingEmpty = card.querySelector<HTMLElement>('.empty')
  if (state.items.length === 0) {
    if (!existingEmpty) {
      const newEmpty = newCard.querySelector<HTMLElement>('.empty')
      if (newEmpty) card.appendChild(newEmpty.cloneNode(true))
    }
  } else if (existingEmpty) {
    existingEmpty.remove()
  }

  const groupEls = new Map<PanelItemGroupKey, HTMLElement>()
  for (const group of nonEmptyGroups) {
    let groupEl = card.querySelector<HTMLElement>(`.group[data-group="${group.key}"]`)
    if (!groupEl) {
      const newGroup = newCard.querySelector<HTMLElement>(`.group[data-group="${group.key}"]`)
      if (!newGroup) continue
      groupEl = newGroup.cloneNode(true) as HTMLElement
      // Row nodes are reconciled below from scratch for a newly visible group.
      for (const row of Array.from(groupEl.querySelectorAll<HTMLElement>('.item'))) row.remove()
      const empty = card.querySelector<HTMLElement>('.empty')
      if (empty) card.insertBefore(groupEl, empty)
      else card.appendChild(groupEl)
    }
    const count = groupEl.querySelector<HTMLElement>('.group-count')
    if (count && count.textContent !== String(group.items.length)) {
      count.textContent = String(group.items.length)
    }
    groupEls.set(group.key, groupEl)
  }
  // Keep the fixed group order (attention -> working -> finished).
  const actualGroups = Array.from(card.querySelectorAll<HTMLElement>('.group[data-group]'))
  const desiredGroups = nonEmptyGroups
    .map((group) => groupEls.get(group.key))
    .filter((el): el is HTMLElement => Boolean(el))
  if (
    actualGroups.length !== desiredGroups.length ||
    actualGroups.some((el, index) => el !== desiredGroups[index])
  ) {
    reconcileChildOrder(card, card.querySelector<HTMLElement>('.card-header'), desiredGroups)
  }

  const plan = planKeyedItemRows(keyedItemSnapshots, state)
  const planById = new Map(plan.rows.map((row) => [row.id, row]))
  for (const id of plan.removeIds) {
    const row = rowById.get(id)
    if (row) {
      row.remove()
      rowById.delete(id)
    }
  }

  for (const group of nonEmptyGroups) {
    const groupEl = groupEls.get(group.key)
    if (!groupEl) continue
    const desiredRows: HTMLElement[] = []
    for (const item of group.items) {
      const rowPlan = planById.get(item.id)
      if (!rowPlan) continue
      let rowEl = rowById.get(item.id) ?? null
      if (!rowEl) {
        rowEl = parsePanelElement(renderItem(item, state))
        if (!rowEl) continue
        rowById.set(item.id, rowEl)
      } else if (rowPlan.updateContent) {
        const newRow = parsePanelElement(renderItem(item, state))
        if (newRow) {
          // Preserve the mounted avatar node (notably a decoded <img>) when
          // key/URI unchanged; only the text/state parts of the row update.
          const oldAvatar = rowEl.querySelector<HTMLElement>('.item-avatar')
          const newAvatar = newRow.querySelector<HTMLElement>('.item-avatar')
          if (rowPlan.preserveAvatar && oldAvatar && newAvatar) {
            newAvatar.replaceWith(oldAvatar)
          }
          for (const attr of Array.from(rowEl.attributes)) {
            if (!newRow.hasAttribute(attr.name)) rowEl.removeAttribute(attr.name)
          }
          for (const attr of Array.from(newRow.attributes)) {
            if (rowEl.getAttribute(attr.name) !== attr.value) {
              rowEl.setAttribute(attr.name, attr.value)
            }
          }
          rowEl.replaceChildren(...Array.from(newRow.childNodes))
        }
      }
      desiredRows.push(rowEl)
    }
    const rowContainer = groupEl.querySelector<HTMLElement>('.group-body') ?? groupEl
    const actualRows = Array.from(rowContainer.querySelectorAll<HTMLElement>('.item'))
    if (
      actualRows.length !== desiredRows.length ||
      actualRows.some((el, index) => el !== desiredRows[index])
    ) {
      reconcileChildOrder(
        rowContainer,
        rowContainer === groupEl ? groupEl.querySelector<HTMLElement>('.group-head') : null,
        desiredRows
      )
    }
  }
  keyedItemSnapshots = keyedItemRowSnapshots(state)
}

function render(): void {
  if (!root) return
  syncDocumentLanguage(uiLanguage())
  if (!frame) {
    resetPanelSkeleton()
    root.innerHTML = renderFatalNoOrca(uiLanguage())
    return
  }
  const active = document.activeElement as HTMLElement | null
  const activeId = active && active.id ? active.id : null
  const selection =
    active instanceof HTMLInputElement && active.type === 'text'
      ? ([active.selectionStart, active.selectionEnd] as const)
      : null
  if (!current) {
    resetPanelSkeleton()
    root.innerHTML = renderLoading(loading, connectError, uiLanguage())
    restoreFocus(activeId, selection)
    return
  }
  if (!skeletonMounted || !document.getElementById('slot-topbar')) {
    // First render mounts the fixed skeleton once; later state pushes only
    // replace the individual slot whose real content signature changed.
    root.innerHTML = renderPanelSkeleton(uiLanguage())
    skeletonMounted = true
    for (const slot of PANEL_SLOT_IDS) delete sectionSignatures[slot]
  }
  updateCollapsibleMemory(current)
  const sections = renderPanelSections(current, {
    pending,
    notice,
    pathDraft,
    pathDirty,
    now: Date.now(),
    remoteBotExpanded: remoteBotExpandedSet(remoteBotControl),
    remoteBotErrors: remoteBotErrorsRecord(remoteBotControl),
    remoteBotSelectedMascots: remoteBotSelectedMascotsRecord(remoteBotControl),
    finishedExpanded,
    agentsExpanded,
    advancedPathExpanded
  })
  const plan = planPanelSlotUpdates(sectionSignatures, sections, {
    skipSettings: sliderDragging
  })
  for (const slot of PANEL_SLOT_IDS) {
    if (plan.signatures[slot] !== undefined) sectionSignatures[slot] = plan.signatures[slot]
  }
  for (const update of plan.updates) {
    const container = document.getElementById(update.slot)
    if (!container) continue
    if (update.slot === 'slot-items') {
      syncItemsSlot(container, current, update.html)
    } else {
      container.innerHTML = update.html
    }
  }
  applyCollapsibleDom(current)
  tick()
  restoreFocus(activeId, selection)
}

// ---------------------------------------------------------------------------
// Worker requests
// ---------------------------------------------------------------------------

async function connect(): Promise<void> {
  if (!frame) return
  loading = true
  connectError = null
  render()
  try {
    const state = await frame.plugin.request('island.getState')
    if (!adoptState(state)) connectError = t(uiLanguage(), 'panel.invalidState')
  } catch (error) {
    connectError = describeError(error)
  }
  loading = false
  render()
}

async function runAction(key: string, fn: () => Promise<void>): Promise<void> {
  if (pending.has(key)) return
  pending.add(key)
  render()
  try {
    await fn()
  } catch (error) {
    showNotice('danger', t(uiLanguage(), 'panel.requestFailed', { detail: describeError(error) }))
  } finally {
    pending.delete(key)
    render()
  }
}

function handleActionResult(result: IslandActionResult, okText: string, failText: string): void {
  adoptActionResult(result)
  if (result.ok) showNotice('success', okText)
  else showNotice('danger', result.error || failText)
}

async function setIslandVisible(visible: boolean): Promise<void> {
  await runAction('toggle', async () => {
    const result = await frame!.plugin.request('island.toggle', { visible })
    const language = uiLanguage()
    handleActionResult(
      result,
      t(language, visible ? 'panel.islandOn' : 'panel.islandOff'),
      t(language, 'panel.toggleIslandFailed')
    )
  })
}

type SettingsPatch = {
  visibility?: IslandSettings['visibility']
  dockEdge?: IslandSettings['dockEdge']
  enableBotMonitor?: boolean
  enableRemoteMonitor?: boolean
  enableNotifications?: boolean
  helperBinaryPath?: string
  islandScale?: number
  sortMode?: IslandSettings['sortMode']
  capsuleHistoryWindow?: IslandSettings['capsuleHistoryWindow']
  language?: UiLanguage
}

async function updateSettings(
  key: string,
  patch: SettingsPatch,
  okText: string
): Promise<void> {
  await runAction(key, async () => {
    const result = await frame!.plugin.request('island.settings.update', patch)
    handleActionResult(result, okText, t(uiLanguage(), 'panel.saveSettingsFailed'))
  })
}

function clearScaleLiveTimer(): void {
  if (scaleLiveTimer !== null) {
    clearTimeout(scaleLiveTimer)
    scaleLiveTimer = null
  }
  scaleLiveValue = null
}

function updateScaleReadout(scale: number): void {
  const readout = document.getElementById('setting-islandScale-value')
  if (readout) readout.textContent = `${Math.round(scale * 100)}%`
}

function setScaleOptimistic(scale: number): void {
  if (!current) return
  setCurrentState({ ...current, settings: { ...current.settings, islandScale: scale } })
}

async function changeLanguage(
  setting: string | undefined,
  value: string
): Promise<void> {
  if (!current || !frame) return
  const languageResult = await handlePanelLanguageChange(setting, value, {
    pending,
    getCurrentLanguage: () => current?.settings.language,
    getCachedLanguage: readCachedLanguage,
    setCurrentLanguage: (language) => {
      if (current) setCurrentState({ ...current, settings: { ...current.settings, language } })
    },
    setCachedLanguage: writeCachedLanguage,
    setDocumentLanguage: syncDocumentLanguage,
    render,
    request: (language) => frame!.plugin.request('island.settings.update', { language }),
    adoptState: (state) => {
      if (!adoptState(state)) render()
    },
    describeError: (error, language) => describeError(error, language)
  })
  if (setting === 'language') {
    if (languageResult?.status === 'success') {
      const language = languageResult.language ?? uiLanguage()
      showNotice('success', t(language, 'panel.languageSet', { label: languageLabel(language) }))
    } else if (languageResult?.status === 'failed') {
      showNotice(
        'danger',
        languageResult.error || t(languageResult.previous, 'panel.saveSettingsFailed')
      )
    } else {
      render()
    }
    return
  }
  if (setting === 'visibility') {
    const mode = value as IslandSettings['visibility']
    const language = uiLanguage()
    await updateSettings(
      'visibility',
      { visibility: mode },
      t(language, 'panel.visibilitySet', { label: visibilityLabel(mode, language) })
    )
  } else if (setting === 'dockEdge') {
    const edge = value as IslandSettings['dockEdge']
    const language = uiLanguage()
    await updateSettings(
      'dockEdge',
      { dockEdge: edge },
      t(language, 'panel.dockSet', { label: dockLabel(edge, language) })
    )
  } else if (setting === 'sortMode') {
    const mode = value as IslandSettings['sortMode']
    const language = uiLanguage()
    await updateSettings(
      'sortMode',
      { sortMode: mode },
      t(language, 'panel.sortModeSet', { label: sortModeLabel(mode, language) })
    )
  } else if (setting === 'capsuleHistoryWindow') {
    const range = value as IslandSettings['capsuleHistoryWindow']
    const language = uiLanguage()
    await updateSettings(
      'capsuleHistoryWindow',
      { capsuleHistoryWindow: range },
      t(language, 'panel.capsuleHistorySet', { label: capsuleHistoryWindowLabel(range, language) })
    )
  }
}

function scheduleScaleLiveUpdate(scale: number): void {
  scaleLiveValue = scale
  if (scaleLiveTimer !== null) return
  scaleLiveTimer = setTimeout(() => {
    scaleLiveTimer = null
    const value = scaleLiveValue
    scaleLiveValue = null
    if (value !== null) void sendScaleLive(value)
  }, SCALE_LIVE_SEND_MS)
}

async function sendScaleLive(scale: number): Promise<void> {
  if (!frame) return
  const seq = ++scaleRequestSeq
  try {
    const result = await frame.plugin.request('island.settings.update', { islandScale: scale })
    if (seq !== scaleRequestSeq) return
    adoptActionResult(result)
    if (!result.ok) {
      showNotice('danger', result.error || t(uiLanguage(), 'panel.scaleFailed'))
      return
    }
    if (sliderDragging) {
      if (scaleDraft !== null && current) {
        setCurrentState({
          ...current,
          settings: { ...current.settings, islandScale: scaleDraft }
        })
      }
      return
    }
    render()
  } catch (error) {
    if (seq === scaleRequestSeq) {
      showNotice('danger', t(uiLanguage(), 'panel.requestFailed', { detail: describeError(error) }))
    }
  }
}

function commitScale(scale: number, resetNotice = false): void {
  clearScaleLiveTimer()
  sliderDragging = false
  scaleDraft = null
  setScaleOptimistic(scale)
  updateScaleReadout(scale)
  render()
  if (!frame) return
  const seq = ++scaleRequestSeq
  void (async () => {
    try {
      const result = await frame.plugin.request('island.settings.update', { islandScale: scale })
      if (seq !== scaleRequestSeq) return
      adoptActionResult(result)
      if (result.ok) {
        if (resetNotice) {
          showNotice(
            'success',
            t(uiLanguage(), 'panel.scaleReset', { percent: Math.round(scale * 100) })
          )
        } else {
          render()
        }
      } else {
        showNotice('danger', result.error || t(uiLanguage(), 'panel.scaleSaveFailed'))
      }
    } catch (error) {
      if (seq === scaleRequestSeq) {
        showNotice('danger', t(uiLanguage(), 'panel.requestFailed', { detail: describeError(error) }))
      }
    }
  })()
}

function commitSliderFromDom(): void {
  const input = document.getElementById('setting-islandScale') as HTMLInputElement | null
  if (!input) {
    sliderDragging = false
    scaleDraft = null
    return
  }
  commitScale(parseScaleInputValue(input.value))
}

async function resetScale(): Promise<void> {
  commitScale(DEFAULT_ISLAND_SCALE, true)
}

async function resetPosition(): Promise<void> {
  await runAction('position-reset', async () => {
    const result = await frame!.plugin.request('island.position.reset')
    handleActionResult(
      result,
      t(uiLanguage(), 'panel.positionReset'),
      t(uiLanguage(), 'panel.positionResetFailed')
    )
  })
}

async function savePath(): Promise<void> {
  const value = (pathDraft ?? current?.settings.helperBinaryPath ?? '').trim()
  advancedPathExpanded = true
  await runAction('path', async () => {
    const result = await frame!.plugin.request('island.settings.update', { helperBinaryPath: value })
    adoptActionResult(result)
    if (result.ok) {
      pathDraft = null
      pathDirty = false
      showNotice(
        'success',
        t(uiLanguage(), value ? 'panel.pathSaved' : 'panel.pathCleared')
      )
    } else {
      showNotice('danger', result.error || t(uiLanguage(), 'panel.pathSaveFailed'))
    }
  })
}

async function clearPath(): Promise<void> {
  await runAction('path', async () => {
    const result = await frame!.plugin.request('island.settings.update', { helperBinaryPath: '' })
    adoptActionResult(result)
    if (result.ok) {
      pathDraft = null
      pathDirty = false
      showNotice('success', t(uiLanguage(), 'panel.pathClearedCache'))
    } else {
      showNotice('danger', result.error || t(uiLanguage(), 'panel.pathClearFailed'))
    }
  })
}

async function downloadHelper(): Promise<void> {
  await runAction('helper-download', async () => {
    const result = await frame!.plugin.request('island.helper.download')
    adoptActionResult(result)
    if (result.ok) showNotice('success', t(uiLanguage(), 'panel.helperStarted'))
    else showNotice('danger', result.error || t(uiLanguage(), 'panel.helperStartFailed'))
  })
}

async function restartHelper(): Promise<void> {
  await runAction('helper-restart', async () => {
    const result = await frame!.plugin.request('island.helper.restart')
    adoptActionResult(result)
    if (result.ok) showNotice('success', t(uiLanguage(), 'panel.helperRestarted'))
    else showNotice('danger', result.error || t(uiLanguage(), 'panel.helperRestartFailed'))
  })
}

async function redownloadHelper(): Promise<void> {
  await runAction('helper-redownload', async () => {
    const result = await frame!.plugin.request('island.helper.redownload')
    adoptActionResult(result)
    if (result.ok) showNotice('success', t(uiLanguage(), 'panel.helperRedownloaded'))
    else showNotice('danger', result.error || t(uiLanguage(), 'panel.helperRedownloadFailed'))
  })
}

async function cleanupOldHelpers(): Promise<void> {
  await runAction('helper-cleanup', async () => {
    const result = await frame!.plugin.request('island.helper.cleanup')
    adoptActionResult(result)
    const language = uiLanguage()
    if (!result.ok) {
      showNotice('danger', result.error || t(language, 'panel.helperCleanupFailed'))
      return
    }
    const cleanup = result.cleanup
    const removed = Array.isArray(cleanup?.removedVersions) ? cleanup.removedVersions : []
    const skipped = Array.isArray(cleanup?.skippedVersions) ? cleanup.skippedVersions : []
    const size = formatBytes(cleanup?.freedBytes ?? 0)
    if (removed.length === 0 && skipped.length === 0) {
      showNotice('info', t(language, 'panel.helperCleanupNothing'))
    } else if (skipped.length > 0) {
      showNotice(
        'warning',
        t(language, 'panel.helperCleanupPartial', {
          versions: removed.length > 0 ? removed.join(', ') : '—',
          size,
          skipped: skipped.join(', ')
        })
      )
    } else {
      showNotice(
        'success',
        t(language, 'panel.helperCleanupDone', { versions: removed.join(', '), size })
      )
    }
  })
}

async function refresh(): Promise<void> {
  await runAction('refresh', async () => {
    const state = await frame!.plugin.request('island.refresh')
    adoptState(state)
    showNotice('success', t(uiLanguage(), 'panel.refreshed'))
  })
}

async function dismiss(id?: string, all = false): Promise<void> {
  const key = all ? 'dismiss-all' : `dismiss:${id ?? ''}`
  await runAction(key, async () => {
    const input: IslandDismissInput | undefined = all ? { all: true } : id ? { id } : undefined
    const result = await frame!.plugin.request('island.dismiss', input)
    adoptActionResult(result)
    if (!result.ok) showNotice('danger', result.error || t(uiLanguage(), 'panel.dismissFailed'))
  })
}

async function jumpTo(id: string): Promise<void> {
  if (!id) return
  const key = `jump:${id}`
  if (pending.has(key)) return
  await runAction(key, async () => {
    const result: JumpResponse = await frame!.plugin.request('island.jump', { id })
    adoptActionResult(result)
    if (result.ok) {
      const failedStep = Array.isArray(result.steps)
        ? result.steps.find((step) => step && step.ok === false)
        : undefined
      if (failedStep) {
        showNotice(
          'warning',
          t(uiLanguage(), 'panel.jumpPartial', { detail: failedStep.detail || failedStep.step })
        )
      } else {
        showNotice('success', t(uiLanguage(), 'panel.jumped'))
      }
    } else {
      showNotice('danger', result.error?.message || t(uiLanguage(), 'panel.jumpFailed'))
    }
  })
}

function remoteBotByKey(key: string) {
  return current?.remoteBots?.find((bot) => bot.key === key)
}

async function submitRemoteBotAvatar(
  key: string,
  input: IslandRemoteBotAvatarInput
): Promise<void> {
  if (!frame || !key) return
  const actionKey = `remote-bot-avatar:${key}`
  if (pending.has(actionKey)) return
  pending.add(actionKey)
  render()
  try {
    const result = await frame.plugin.request('island.remoteBotAvatar.set', input)
    if (isRecord(result)) adoptActionResult(result)
    const typed = result as IslandActionResult
    const language = uiLanguage()
    applyRemoteBotAvatarOutcome(
      remoteBotControl,
      key,
      isRecord(result) ? typed : null,
      t(language, 'remoteBots.errorFallback')
    )
    if (typed && typed.ok === true) {
      rememberRemoteBotSelection(remoteBotControl, input)
    } else {
      const message =
        remoteBotControl.errors.get(key) || t(language, 'remoteBots.errorFallback')
      showNotice('danger', message)
    }
  } catch (error) {
    const language = uiLanguage()
    const message = t(language, 'remoteBots.requestFailed', {
      detail: describeError(error, language)
    })
    recordRemoteBotAvatarError(remoteBotControl, key, message, language)
    showNotice('danger', t(language, 'remoteBots.failedWith', { message }))
  } finally {
    pending.delete(actionKey)
    render()
  }
}

function toggleRemoteBotAvatarPicker(key: string): void {
  if (!key) return
  toggleRemoteBotPicker(remoteBotControl, key)
  render()
}

function resetRemoteBotAvatar(key: string): void {
  const input = buildResetInput(key)
  if (!input) return
  void submitRemoteBotAvatar(key, input)
}

function selectRemoteBotMascot(key: string, mascotKey: string): void {
  const bot = remoteBotByKey(key)
  if (!bot) return
  const input = buildMascotSetInput(remoteBotControl, bot, mascotKey)
  if (!input) {
    const language = uiLanguage()
    recordRemoteBotAvatarError(remoteBotControl, key, t(language, 'remoteBots.invalidMascot'), language)
    render()
    return
  }
  void submitRemoteBotAvatar(key, input)
}

function selectRemoteBotColor(key: string, color: string): void {
  const bot = remoteBotByKey(key)
  if (!bot) return
  const input = buildColorSetInput(remoteBotControl, bot, current, color)
  if (!input) {
    const language = uiLanguage()
    recordRemoteBotAvatarError(
      remoteBotControl,
      key,
      t(language, 'remoteBots.noMascotForColor'),
      language
    )
    render()
    return
  }
  void submitRemoteBotAvatar(key, input)
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

function onClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (!target) return
  if (handleCollapsibleClick(target)) return
  const actionEl = target.closest('[data-action]') as HTMLElement | null
  if (actionEl) {
    if (actionEl instanceof HTMLInputElement || actionEl instanceof HTMLSelectElement) return
    event.preventDefault()
    const action = actionEl.dataset.action || ''
    switch (action) {
      case 'refresh':
        void refresh()
        break
      case 'dismiss-notice':
        dismissNotice()
        break
      case 'focus-helper':
        focusHelperSection()
        break
      case 'retry-connect':
        void connect()
        break
      case 'helper-download':
        void downloadHelper()
        break
      case 'helper-restart':
        void restartHelper()
        break
      case 'helper-redownload':
        void redownloadHelper()
        break
      case 'helper-cleanup':
        void cleanupOldHelpers()
        break
      case 'save-path':
        void savePath()
        break
      case 'clear-path':
        void clearPath()
        break
      case 'reset-scale':
        void resetScale()
        break
      case 'reset-position':
        void resetPosition()
        break
      case 'jump':
        void jumpTo(actionEl.dataset.id || '')
        break
      case 'dismiss':
        void dismiss(actionEl.dataset.id || undefined)
        break
      case 'dismiss-all':
        void dismiss(undefined, true)
        break
      case 'remote-bot-avatar-toggle':
        toggleRemoteBotAvatarPicker(actionEl.dataset.remoteBotKey || '')
        break
      case 'remote-bot-avatar-reset':
        resetRemoteBotAvatar(actionEl.dataset.remoteBotKey || '')
        break
      case 'remote-bot-avatar-mascot':
        selectRemoteBotMascot(
          actionEl.dataset.remoteBotKey || '',
          actionEl.dataset.mascotKey || ''
        )
        break
      case 'remote-bot-avatar-color':
        selectRemoteBotColor(
          actionEl.dataset.remoteBotKey || '',
          actionEl.dataset.avatarColor || ''
        )
        break
      default:
        break
    }
    return
  }
  const jumpEl = target.closest('[data-jump-id]') as HTMLElement | null
  if (jumpEl) {
    const id = jumpEl.getAttribute('data-jump-id') || ''
    if (id) void jumpTo(id)
  }
}

function onChange(event: Event): void {
  const target = event.target as HTMLElement | null
  if (!target) return
  if (target instanceof HTMLInputElement) {
    const action = target.dataset.action || ''
    if (action === 'toggle-island') {
      void setIslandVisible(target.checked)
      return
    }
    if (action === 'toggle-bot-monitor') {
      const enabled = target.checked
      const language = uiLanguage()
      void updateSettings(
        'botMonitor',
        { enableBotMonitor: enabled },
        t(language, enabled ? 'panel.botMonitorOn' : 'panel.botMonitorOff')
      )
      return
    }
    if (action === 'toggle-remote-monitor') {
      const enabled = target.checked
      const language = uiLanguage()
      void updateSettings(
        'remoteMonitor',
        { enableRemoteMonitor: enabled },
        t(language, enabled ? 'panel.remoteMonitorOn' : 'panel.remoteMonitorOff')
      )
      return
    }
    if (action === 'toggle-notifications') {
      const enabled = target.checked
      const language = uiLanguage()
      void updateSettings(
        'notifications',
        { enableNotifications: enabled },
        t(language, enabled ? 'panel.notificationsOn' : 'panel.notificationsOff')
      )
      return
    }
    if (target.id === 'setting-islandScale' || target.dataset.setting === 'islandScale') {
      if (sliderDragging || scaleDraft !== null) {
        commitScale(parseScaleInputValue(target.value))
      }
      return
    }
  }
  if (target instanceof HTMLSelectElement) {
    void changeLanguage(target.dataset.setting, target.value)
  }
}

function onPointerDown(event: Event): void {
  const target = event.target as HTMLElement | null
  if (target instanceof HTMLInputElement && target.id === 'setting-islandScale') {
    sliderDragging = true
    scaleDraft = parseScaleInputValue(target.value, current?.settings.islandScale ?? DEFAULT_ISLAND_SCALE)
  }
}

function onPointerUp(): void {
  if (!sliderDragging) return
  commitSliderFromDom()
}

function onInput(event: Event): void {
  const target = event.target as HTMLElement | null
  if (target instanceof HTMLInputElement && target.id === 'setting-islandScale') {
    sliderDragging = true
    const scale = parseScaleInputValue(target.value, current?.settings.islandScale ?? DEFAULT_ISLAND_SCALE)
    scaleDraft = scale
    updateScaleReadout(scale)
    scheduleScaleLiveUpdate(scale)
    return
  }
  if (target instanceof HTMLInputElement && target.id === 'helper-path-input') {
    pathDraft = target.value
    const dirty = target.value !== (current?.settings.helperBinaryPath ?? '')
    if (dirty !== pathDirty) {
      pathDirty = dirty
      // Only the hint text changes; avoid a full render while typing.
      const hint = target.parentElement?.parentElement?.querySelector('.field-hint')
      if (hint) {
        const language = uiLanguage()
        hint.textContent = `${t(language, 'helper.pathHint')}${pathDirty ? t(language, 'helper.pathDirty') : ''}`
      }
    }
  }
}

function tick(): void {
  if (!current) return
  const language = normalizeLanguage(current.settings.language)
  const now = Date.now()
  const byId = new Map(current.items.map((item) => [item.id, item]))
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-elapsed-id]'))) {
    const item = byId.get(el.dataset.elapsedId || '')
    if (item) el.textContent = formatElapsed(currentElapsed(item, current.generatedAt, now), language)
  }
  const latestPolledAt = current.botMonitor.lastPolledAt
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-relative-ts]'))) {
    if (typeof latestPolledAt === 'number' && Number.isFinite(latestPolledAt) && latestPolledAt > 0) {
      const nextTs = String(latestPolledAt)
      if (el.dataset.relativeTs !== nextTs) el.dataset.relativeTs = nextTs
    }
    const ts = Number(el.dataset.relativeTs)
    el.textContent = formatRelativeTime(ts, now, '—', language)
  }
  const latestRemotePolledAt = current.remoteMonitor?.lastPolledAt ?? null
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-remote-relative-ts]'))) {
    if (
      typeof latestRemotePolledAt === 'number' &&
      Number.isFinite(latestRemotePolledAt) &&
      latestRemotePolledAt > 0
    ) {
      const nextTs = String(latestRemotePolledAt)
      if (el.dataset.remoteRelativeTs !== nextTs) el.dataset.remoteRelativeTs = nextTs
    }
    const ts = Number(el.dataset.remoteRelativeTs)
    el.textContent = formatRelativeTime(ts, now, '—', language)
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-remote-retry-ts]'))) {
    const ts = Number(el.dataset.remoteRetryTs)
    el.textContent = formatRelativeTime(ts, now, '—', language)
  }
}

function boot(): void {
  syncDocumentLanguage(uiLanguage())
  if (!root) return
  if (!frame) {
    root.innerHTML = renderFatalNoOrca(uiLanguage())
    return
  }
  try {
    frame.on('theme', (payload) => {
      const scheme: 'light' | 'dark' = payload.colorScheme === 'light' ? 'light' : 'dark'
      applyTheme(scheme)
      reportTheme(scheme)
    })
  } catch {
    // Theme events are optional when the frame has not wired them.
  }
  const rootEl = document.documentElement
  const initial: 'light' | 'dark' = rootEl.classList.contains('light')
    ? 'light'
    : rootEl.classList.contains('dark')
      ? 'dark'
      : typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
  applyTheme(initial)
  reportTheme(initial)
  try {
    frame.plugin.on('island.state', (state) => {
      if (!adoptState(state)) return
      if (sliderDragging) {
        // Keep the locally dragged value; `render()` skips the settings slot
        // while dragging so the range input under the pointer is not rebuilt,
        // while other sections still receive real updates.
        if (scaleDraft !== null && current) {
          setCurrentState({
            ...current,
            settings: { ...current.settings, islandScale: scaleDraft }
          })
        }
      }
      render()
    })
  } catch {
    // The initial request below still loads the state.
  }
  root.addEventListener('click', onClick)
  root.addEventListener('change', onChange)
  root.addEventListener('input', onInput)
  root.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
  render()
  void connect()
  setInterval(tick, 1000)
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true })
  } else {
    boot()
  }
}
