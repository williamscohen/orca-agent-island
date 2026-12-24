// Agent Island control panel — a sandboxed HTML frame. It only talks to the
// worker through `orca.plugin.request` / `orca.plugin.on('island.state')` and
// never opens links, loads remote assets or makes network requests.

import type { OrcaFrameApi } from 'orca/frame'
import '../panel-contract'
import type { IslandDismissInput } from '../panel-contract'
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
  DOCK_LABELS,
  VISIBILITY_LABELS,
  currentElapsed,
  formatElapsed,
  formatRelativeTime,
  parseScaleInputValue
} from './format'
import {
  PANEL_SLOT_IDS,
  planPanelSlotUpdates,
  renderFatalNoOrca,
  renderLoading,
  renderPanelSections,
  renderPanelSkeleton,
  type PanelSlotId
} from './render'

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

function adoptState(value: unknown): value is IslandStateView {
  if (!isRecord(value)) return false
  if (!Array.isArray(value.items) || !isRecord(value.settings) || !isRecord(value.helper)) {
    return false
  }
  if (!isRecord(value.counts) || !isRecord(value.botMonitor)) return false
  current = value as unknown as IslandStateView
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
    el.focus({ preventScroll: true })
    if (el instanceof HTMLInputElement && el.type === 'text' && selection && selection[0] !== null) {
      el.setSelectionRange(selection[0], selection[1] ?? selection[0])
    }
  } catch {
    // Focus restoration is best effort.
  }
}

function resetPanelSkeleton(): void {
  skeletonMounted = false
  for (const slot of PANEL_SLOT_IDS) delete sectionSignatures[slot]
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
    now: Date.now()
  })
  const plan = planPanelSlotUpdates(sectionSignatures, sections, {
    skipSettings: sliderDragging
  })
  for (const slot of PANEL_SLOT_IDS) {
    if (plan.signatures[slot] !== undefined) sectionSignatures[slot] = plan.signatures[slot]
  }
  for (const update of plan.updates) {
    const container = document.getElementById(update.slot)
    if (container) container.innerHTML = update.html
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
  enableNotifications?: boolean
  helperBinaryPath?: string
  islandScale?: number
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
  current = { ...current, settings: { ...current.settings, islandScale: scale } }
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
        current = { ...current, settings: { ...current.settings, islandScale: scaleDraft } }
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
    if (setting === 'visibility' || setting === 'dockEdge') {
      const value = target.value
      const key = setting === 'visibility' ? 'visibility' : 'dockEdge'
      const okText =
        setting === 'visibility'
          ? `显示时机已设为“${VISIBILITY_LABELS[value as IslandSettings['visibility']] ?? value}”。`
          : `停靠位置已设为“${DOCK_LABELS[value as IslandSettings['dockEdge']] ?? value}”。`
      const patch: SettingsPatch =
        setting === 'visibility'
          ? { visibility: value as IslandSettings['visibility'] }
          : { dockEdge: value as IslandSettings['dockEdge'] }
      void updateSettings(key, patch, okText)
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
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-relative-ts]'))) {
    const ts = Number(el.dataset.relativeTs)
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
          current = { ...current, settings: { ...current.settings, islandScale: scaleDraft } }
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
