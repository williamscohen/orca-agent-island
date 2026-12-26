// Agent Island control panel — a sandboxed HTML frame. It only talks to the
// worker through `orca.plugin.request` / `orca.plugin.on('island.state')` and
// never opens links, loads remote assets or makes network requests.

import type { OrcaFrameApi } from 'orca/frame'
import '../panel-contract'
import type { IslandDismissInput, IslandRemoteBotAvatarInput } from '../panel-contract'
import {
  DEFAULT_ISLAND_SCALE,
  type HelperStatusView,
  type IslandActionResult,
  type IslandItemView,
  type IslandSettings,
  type IslandStateView,
  type JumpResponse
} from '../types'
import {
  CAPSULE_HISTORY_WINDOW_LABELS,
  DOCK_LABELS,
  SORT_MODE_LABELS,
  VISIBILITY_LABELS,
  currentElapsed,
  formatElapsed,
  formatRelativeTime,
  parseScaleInputValue
} from './format'
import {
  PANEL_SLOT_IDS,
  keyedItemRowSnapshots,
  panelItemGroups,
  planKeyedItemRows,
  planPanelSlotUpdates,
  renderFatalNoOrca,
  renderItem,
  renderLoading,
  renderPanelSections,
  renderPanelSkeleton,
  type KeyedItemRowSnapshot,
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
  pruneRemoteBotControlState,
  recordRemoteBotAvatarError,
  rememberRemoteBotSelection,
  remoteBotErrorsRecord,
  remoteBotExpandedSet,
  remoteBotSelectedMascotsRecord,
  toggleRemoteBotPicker,
  type RemoteBotControlState
} from './remote-bot-control'
import {
  beginMissingAvatarFetch,
  clearMissingAvatarFetchAttempts,
  completeMissingAvatarFetch,
  createMissingAvatarFetchGate,
  createPanelStateCache,
  mergePanelState,
  type MissingAvatarFetchGate,
  type PanelStateCache
} from './state-cache'

// `window.orca` is injected by Orca's frame shell; when the file is opened
// outside Orca we show a friendly message instead of throwing.
const frame: OrcaFrameApi | undefined = (globalThis as { orca?: OrcaFrameApi }).orca
const root: HTMLElement | null = document.getElementById('app')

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

function describeError(error: unknown): string {
  if (isRecord(error)) {
    const code = typeof error.code === 'string' ? error.code : ''
    const message = typeof error.message === 'string' ? error.message : ''
    if (message && code) return `${message}（${code}）`
    if (message) return message
    if (code) return code
  }
  if (error instanceof Error && error.message) return error.message
  return String(error ?? '未知错误')
}

/** Single write point for the panel's current state: keeps remote-Bot picker
 *  state (expanded keys / errors / selection) aligned with the live Bot list. */
function setCurrentState(next: IslandStateView): void {
  current = next
  pruneRemoteBotControlState(remoteBotControl, next.remoteBots ?? [])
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
  if (!isRecord(value)) return false
  if (!Array.isArray(value.items) || !isRecord(value.settings) || !isRecord(value.helper)) {
    return false
  }
  if (!isRecord(value.counts) || !isRecord(value.botMonitor)) return false
  const merged = mergePanelState(panelStateCache, value as unknown as IslandStateView)
  setCurrentState(merged.state)
  loading = false
  connectError = null
  if (merged.missingAvatarKeys.length === 0) {
    clearMissingAvatarFetchAttempts(missingAvatarFetchGate)
  }
  requestMissingPanelAvatars(merged.missingAvatarKeys)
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

function resetPanelSkeleton(): void {
  skeletonMounted = false
  keyedItemSnapshots = []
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
  if (!oldHeader || !newHeader) return
  const oldSubtitle = oldHeader.querySelector<HTMLElement>('.card-subtitle')
  const newSubtitle = newHeader.querySelector<HTMLElement>('.card-subtitle')
  if (oldSubtitle && newSubtitle && oldSubtitle.textContent !== newSubtitle.textContent) {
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

function syncItemsSlot(
  container: HTMLElement,
  state: IslandStateView,
  html: string
): void {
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
    const actualRows = Array.from(groupEl.querySelectorAll<HTMLElement>('.item'))
    if (
      actualRows.length !== desiredRows.length ||
      actualRows.some((el, index) => el !== desiredRows[index])
    ) {
      reconcileChildOrder(groupEl, groupEl.querySelector<HTMLElement>('.group-head'), desiredRows)
    }
  }
  keyedItemSnapshots = keyedItemRowSnapshots(state)
}

function render(): void {
  if (!root) return
  if (!frame) {
    resetPanelSkeleton()
    root.innerHTML = renderFatalNoOrca()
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
    root.innerHTML = renderLoading(loading, connectError)
    restoreFocus(activeId, selection)
    return
  }
  if (!skeletonMounted || !document.getElementById('slot-topbar')) {
    // First render mounts the fixed skeleton once; later state pushes only
    // replace the individual slot whose real content signature changed.
    root.innerHTML = renderPanelSkeleton()
    skeletonMounted = true
    for (const slot of PANEL_SLOT_IDS) delete sectionSignatures[slot]
  }
  const sections = renderPanelSections(current, {
    pending,
    notice,
    pathDraft,
    pathDirty,
    now: Date.now(),
    remoteBotExpanded: remoteBotExpandedSet(remoteBotControl),
    remoteBotErrors: remoteBotErrorsRecord(remoteBotControl),
    remoteBotSelectedMascots: remoteBotSelectedMascotsRecord(remoteBotControl)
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
    if (!adoptState(state)) connectError = 'worker 返回的状态格式无效。'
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
    showNotice('danger', `请求失败：${describeError(error)}`)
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
    handleActionResult(
      result,
      visible ? '悬浮岛已开启。' : '悬浮岛已关闭（状态栏与控制台仍可用）。',
      '切换悬浮岛失败。'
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
}

async function updateSettings(
  key: string,
  patch: SettingsPatch,
  okText: string
): Promise<void> {
  await runAction(key, async () => {
    const result = await frame!.plugin.request('island.settings.update', patch)
    handleActionResult(result, okText, '保存设置失败。')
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
      showNotice('danger', result.error || '调整悬浮岛大小失败。')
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
    if (seq === scaleRequestSeq) showNotice('danger', `请求失败：${describeError(error)}`)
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
          showNotice('success', `悬浮岛大小已重置为 ${Math.round(scale * 100)}%。`)
        } else {
          render()
        }
      } else {
        showNotice('danger', result.error || '保存悬浮岛大小失败。')
      }
    } catch (error) {
      if (seq === scaleRequestSeq) showNotice('danger', `请求失败：${describeError(error)}`)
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
    handleActionResult(result, '已重置为停靠边缘居中。', '重置悬浮岛位置失败。')
  })
}

async function savePath(): Promise<void> {
  const value = (pathDraft ?? current?.settings.helperBinaryPath ?? '').trim()
  await runAction('path', async () => {
    const result = await frame!.plugin.request('island.settings.update', { helperBinaryPath: value })
    adoptActionResult(result)
    if (result.ok) {
      pathDraft = null
      pathDirty = false
      showNotice('success', value ? '已保存自定义 Helper 路径。' : '已清除自定义 Helper 路径。')
    } else {
      showNotice('danger', result.error || '保存 Helper 路径失败。')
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
      showNotice('success', '已清除自定义 Helper 路径，恢复使用缓存版本。')
    } else {
      showNotice('danger', result.error || '清除 Helper 路径失败。')
    }
  })
}

async function downloadHelper(): Promise<void> {
  await runAction('helper-download', async () => {
    const result = await frame!.plugin.request('island.helper.download')
    adoptActionResult(result)
    if (result.ok) showNotice('success', '桌面悬浮岛已启动。')
    else showNotice('danger', result.error || 'Helper 未能启动，请查看 Helper 状态与错误指引。')
  })
}

async function restartHelper(): Promise<void> {
  await runAction('helper-restart', async () => {
    const result = await frame!.plugin.request('island.helper.restart')
    adoptActionResult(result)
    if (result.ok) showNotice('success', 'Helper 已启动。')
    else showNotice('danger', result.error || 'Helper 未启动，请查看 Helper 状态与错误指引。')
  })
}

async function refresh(): Promise<void> {
  await runAction('refresh', async () => {
    const state = await frame!.plugin.request('island.refresh')
    adoptState(state)
    showNotice('success', '已刷新 Agent 与 Bot 状态。')
  })
}

async function dismiss(id?: string, all = false): Promise<void> {
  const key = all ? 'dismiss-all' : `dismiss:${id ?? ''}`
  await runAction(key, async () => {
    const input: IslandDismissInput | undefined = all ? { all: true } : id ? { id } : undefined
    const result = await frame!.plugin.request('island.dismiss', input)
    adoptActionResult(result)
    if (!result.ok) showNotice('danger', result.error || '清除未读失败。')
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
        showNotice('warning', `已跳转，但有步骤未完成：${failedStep.detail || failedStep.step}`)
      } else {
        showNotice('success', '已跳转到目标位置。')
      }
    } else {
      showNotice('danger', result.error?.message || '跳转失败。')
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
    applyRemoteBotAvatarOutcome(
      remoteBotControl,
      key,
      isRecord(result) ? typed : null,
      '更换远程 Bot 头像失败。'
    )
    if (typed && typed.ok === true) {
      rememberRemoteBotSelection(remoteBotControl, input)
    } else {
      const message = remoteBotControl.errors.get(key) || '更换远程 Bot 头像失败。'
      showNotice('danger', message)
    }
  } catch (error) {
    const message = `请求失败：${describeError(error)}`
    recordRemoteBotAvatarError(remoteBotControl, key, message)
    showNotice('danger', `更换远程 Bot 头像失败：${message}`)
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
    recordRemoteBotAvatarError(remoteBotControl, key, '无效的本地吉祥物。')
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
    recordRemoteBotAvatarError(
      remoteBotControl,
      key,
      '未发现可用的本地 Orca 吉祥物；无法设置背景色。'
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
        document.getElementById('helper-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
      void updateSettings(
        'botMonitor',
        { enableBotMonitor: enabled },
        enabled ? '已开启 Orca Bot 监控。' : '已关闭 Orca Bot 监控。'
      )
      return
    }
    if (action === 'toggle-remote-monitor') {
      const enabled = target.checked
      void updateSettings(
        'remoteMonitor',
        { enableRemoteMonitor: enabled },
        enabled ? '已开启远程服务器监控。' : '已关闭远程服务器监控。'
      )
      return
    }
    if (action === 'toggle-notifications') {
      const enabled = target.checked
      void updateSettings(
        'notifications',
        { enableNotifications: enabled },
        enabled ? '已开启系统通知。' : '已关闭系统通知。'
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
    const setting = target.dataset.setting
    if (setting === 'visibility') {
      const value = target.value
      void updateSettings(
        'visibility',
        { visibility: value as IslandSettings['visibility'] },
        `显示时机已设为“${VISIBILITY_LABELS[value as IslandSettings['visibility']] ?? value}”。`
      )
    } else if (setting === 'dockEdge') {
      const value = target.value
      void updateSettings(
        'dockEdge',
        { dockEdge: value as IslandSettings['dockEdge'] },
        `停靠位置已设为“${DOCK_LABELS[value as IslandSettings['dockEdge']] ?? value}”。`
      )
    } else if (setting === 'sortMode') {
      const value = target.value
      void updateSettings(
        'sortMode',
        { sortMode: value as IslandSettings['sortMode'] },
        `排序规则已设为“${SORT_MODE_LABELS[value as IslandSettings['sortMode']] ?? value}”。`
      )
    } else if (setting === 'capsuleHistoryWindow') {
      const value = target.value
      void updateSettings(
        'capsuleHistoryWindow',
        { capsuleHistoryWindow: value as IslandSettings['capsuleHistoryWindow'] },
        `悬浮岛胶囊历史范围已设为“${CAPSULE_HISTORY_WINDOW_LABELS[value as IslandSettings['capsuleHistoryWindow']] ?? value}”。`
      )
    }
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
        hint.textContent = `非空时直接使用该可执行文件，跳过下载与 SHA-256 校验（仅用于本地自编译调试）；留空则恢复使用已校验的缓存版本。${pathDirty ? ' 有未保存的修改。' : ''}`
      }
    }
  }
}

function tick(): void {
  if (!current) return
  const now = Date.now()
  const byId = new Map(current.items.map((item) => [item.id, item]))
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-elapsed-id]'))) {
    const item = byId.get(el.dataset.elapsedId || '')
    if (item) el.textContent = formatElapsed(currentElapsed(item, current.generatedAt, now))
  }
  const latestPolledAt = current.botMonitor.lastPolledAt
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-relative-ts]'))) {
    if (typeof latestPolledAt === 'number' && Number.isFinite(latestPolledAt) && latestPolledAt > 0) {
      const nextTs = String(latestPolledAt)
      if (el.dataset.relativeTs !== nextTs) el.dataset.relativeTs = nextTs
    }
    const ts = Number(el.dataset.relativeTs)
    el.textContent = formatRelativeTime(ts, now)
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
    el.textContent = formatRelativeTime(ts, now)
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-remote-retry-ts]'))) {
    const ts = Number(el.dataset.remoteRetryTs)
    el.textContent = formatRelativeTime(ts, now)
  }
}

function boot(): void {
  if (!root) return
  if (!frame) {
    root.innerHTML = renderFatalNoOrca()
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
