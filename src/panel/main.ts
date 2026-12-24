// Agent Island control panel — a sandboxed HTML frame. It only talks to the
// worker through `orca.plugin.request` / `orca.plugin.on('island.state')` and
// never opens links, loads remote assets or makes network requests.

import type { OrcaFrameApi } from 'orca/frame'
import '../panel-contract'
import type { IslandDismissInput } from '../panel-contract'
import type {
  BotMonitorView,
  HelperStatusView,
  IslandActionResult,
  IslandItemView,
  IslandSettings,
  IslandStateView,
  JumpResponse
} from '../types'
import {
  DOCK_LABELS,
  VISIBILITY_LABELS,
  currentElapsed,
  escapeHtml,
  formatElapsed,
  formatRelativeTime,
  formatTokens,
  isUnreadFinished,
  phaseLabel,
  phaseTone,
  platformLabel,
  sourceLabel,
  stateLabel,
  stateTone,
  targetLabel
} from './format'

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

// ---------------------------------------------------------------------------
// Icons (inline SVG, no external resources)
// ---------------------------------------------------------------------------

const ICON_PATHS: Record<string, string> = {
  island:
    '<path d="M12 3l8 4.5-8 4.5-8-4.5L12 3z"/><path d="M4 12l8 4.5 8-4.5"/><path d="M4 16.5L12 21l8-4.5"/>',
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

function dockHint(edge: IslandSettings['dockEdge']): string {
  switch (edge) {
    case 'left':
      return '悬浮岛吸附在屏幕左边缘。'
    case 'right':
      return '悬浮岛吸附在屏幕右边缘。'
    case 'top':
      return '悬浮岛吸附在屏幕顶部居中位置。'
  }
}

function botHint(bot: BotMonitorView, now: number): string {
  if (!bot.enabled) return '已关闭：不会轮询 orca bot 列表。'
  if (bot.lastError) {
    return `轮询异常：${bot.lastError}${bot.lastPolledAt ? `（上次成功 ${formatRelativeTime(bot.lastPolledAt, now)}）` : ''}`
  }
  const parts: string[] = []
  parts.push(`已监控 ${bot.bots} 个 Bot · ${bot.items} 条可见事项`)
  if (bot.throttled) {
    const seconds = Math.max(1, Math.round(bot.pollIntervalMs / 1000))
    parts.push(`悬浮岛隐藏且 Orca 在前台：已自适应降频至 ${seconds} 秒`)
  }
  if (bot.lastPolledAt !== null) {
    parts.push(`上次轮询 <span data-relative-ts="${bot.lastPolledAt}">${escapeHtml(formatRelativeTime(bot.lastPolledAt, now))}</span>`)
  } else {
    parts.push('尚未轮询')
  }
  return parts.join(' · ')
}

function renderTopbar(state: IslandStateView): string {
  const h = state.helper
  const busy = h.phase === 'downloading' || h.phase === 'verifying' || h.phase === 'starting'
  const pillTone = h.running ? 'success' : busy ? 'accent' : 'warning'
  const pillText = h.running ? '悬浮岛运行中' : busy ? phaseLabel(h.phase) : '降级模式'
  return `<header class="topbar">
    <div class="brand">
      <div class="brand-mark">${icon('island', 17)}</div>
      <div class="brand-text">
        <span class="brand-title">Agent Island</span>
        <span class="brand-sub">v0.1.0 · 协议 v${escapeHtml(state.protocolVersion)} · ${escapeHtml(platformLabel(state.platform))}</span>
      </div>
    </div>
    <div class="topbar-spacer"></div>
    <div class="topbar-actions">
      <span class="pill" data-tone="${pillTone}"><span class="pill-dot"></span>${escapeHtml(pillText)}</span>
      <button class="btn btn-sm" data-action="refresh" ${pending.has('refresh') ? 'disabled' : ''}>${icon('refresh', 13)}${pending.has('refresh') ? '刷新中…' : '刷新状态'}</button>
    </div>
  </header>`
}

function renderNotice(): string {
  if (!notice) return ''
  const tone = notice.tone
  const iconName = tone === 'danger' || tone === 'warning' ? 'alert' : tone === 'success' ? 'check' : 'info'
  return `<div class="notice" data-tone="${tone}" role="status">
    <span class="notice-icon">${icon(iconName, 14)}</span>
    <div class="notice-body">${escapeHtml(notice.text)}</div>
    <button class="notice-close" type="button" data-action="dismiss-notice" aria-label="关闭提示">${icon('close', 13)}</button>
  </div>`
}

function renderBanner(): string {
  return `<div class="banner" data-tone="warning" role="status">
    <span class="banner-icon">${icon('alert', 15)}</span>
    <div class="banner-body"><span class="banner-title">降级模式</span> <span class="banner-text">桌面悬浮岛 Helper 未运行；状态栏计数、本控制台与系统通知仍然可用。</span></div>
    <button class="btn btn-sm btn-ghost" type="button" data-action="focus-helper">查看 Helper</button>
  </div>`
}

function renderKpis(state: IslandStateView): string {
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
        <div class="kpi-value">${kpi.value}</div>
        <div class="kpi-sub">${escapeHtml(kpi.sub)}</div>
      </div>`
    )
    .join('')}</div>`
}

function renderItem(item: IslandItemView, state: IslandStateView): string {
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
  return `<div class="item" data-clickable="${clickable}" data-unread="${unread}"${clickable ? ` data-jump-id="${escapeHtml(item.id)}"` : ''}>
    <span class="item-dot" data-tone="${tone}" aria-hidden="true"></span>
    <div class="item-main">
      <div class="item-title-row">
        <span class="item-title">${escapeHtml(item.title || '未命名任务')}</span>
        <span class="badge" data-tone="${tone}">${escapeHtml(stateLabel(item.state))}</span>
        ${item.kind === 'bot' ? `<span class="badge" data-tone="neutral">Bot${item.botName ? ` · ${escapeHtml(item.botName)}` : ''}</span>` : ''}
        ${unread ? '<span class="badge" data-tone="success">未读</span>' : ''}
      </div>
      ${sub ? `<div class="item-sub">${escapeHtml(sub)}</div>` : ''}
      ${showQuestion ? `<div class="item-question">${escapeHtml(item.question ?? '')}</div>` : ''}
      <div class="item-meta">
        <span>${icon('clock', 12)} <span data-elapsed-id="${escapeHtml(item.id)}">${escapeHtml(formatElapsed(item.elapsedMs))}</span></span>
        ${item.tokens !== undefined ? `<span>${escapeHtml(formatTokens(item.tokens))} tokens</span>` : ''}
        ${item.messageCount !== undefined ? `<span>${item.messageCount} 条消息</span>` : ''}
        ${item.itemNumber !== undefined ? `<span>#${item.itemNumber}</span>` : ''}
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

function renderGroup(
  title: string,
  tone: string,
  items: IslandItemView[],
  state: IslandStateView
): string {
  if (items.length === 0) return ''
  return `<div class="group">
    <div class="group-head"><span class="item-dot" data-tone="${tone}"></span>${escapeHtml(title)}<span class="group-count">${items.length}</span></div>
    ${items.map((item) => renderItem(item, state)).join('')}
  </div>`
}

function renderItems(state: IslandStateView): string {
  const needs = state.items.filter((item) => item.state === 'blocked' || item.state === 'waiting')
  const working = state.items.filter((item) => item.state === 'working')
  const finished = state.items.filter((item) => item.state === 'done' || item.state === 'failed')
  const unreadTotal = state.items.filter(isUnreadFinished).length
  const body =
    state.items.length === 0
      ? '<div class="empty">岛上很安静：暂无正在运行、待确认或已完工的 Agent / Bot 条目。</div>'
      : [
          renderGroup('需要你处理', 'warning', needs, state),
          renderGroup('运行中', 'accent', working, state),
          renderGroup('完工与失败', 'success', finished, state)
        ].join('')
  return `<section class="card" id="items-card">
    <div class="card-header">
      <div class="card-title">${icon('list', 14)}实时概览 <span class="card-subtitle">${state.counts.total} 个条目${state.botMonitor.enabled ? ' · 含 Orca Bot' : ''}</span></div>
      ${unreadTotal > 0 ? `<button class="btn btn-sm btn-ghost" type="button" data-action="dismiss-all" ${pending.has('dismiss-all') ? 'disabled' : ''}>全部标为已读（${unreadTotal}）</button>` : ''}
    </div>
    ${body}
  </section>`
}

function renderSettings(state: IslandStateView): string {
  const s = state.settings
  const now = Date.now()
  const toggleDisabled = pending.has('toggle')
  const visibilityDisabled = pending.has('visibility')
  const dockDisabled = pending.has('dockEdge')
  const botDisabled = pending.has('botMonitor')
  const notifyDisabled = pending.has('notifications')
  const visibilityOptions = (Object.keys(VISIBILITY_LABELS) as IslandSettings['visibility'][])
    .map(
      (mode) =>
        `<option value="${mode}"${s.visibility === mode ? ' selected' : ''}>${escapeHtml(VISIBILITY_LABELS[mode])}</option>`
    )
    .join('')
  const dockOptions = (Object.keys(DOCK_LABELS) as IslandSettings['dockEdge'][])
    .map(
      (edge) =>
        `<option value="${edge}"${s.dockEdge === edge ? ' selected' : ''}>${escapeHtml(DOCK_LABELS[edge])}</option>`
    )
    .join('')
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
        <div class="setting-hint">${escapeHtml(dockHint(s.dockEdge))}</div>
      </div>
      <div class="setting-control">
        <select class="select" id="setting-dockEdge" data-setting="dockEdge" aria-label="停靠位置" ${dockDisabled ? 'disabled' : ''}>${dockOptions}</select>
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
        <div class="setting-label">系统通知</div>
        <div class="setting-hint">${s.enableNotifications ? 'Agent 完工、失败、需要确认以及 Bot 需要你确认时发送系统通知。' : '已关闭：不会发送任何系统通知。'}</div>
      </div>
      <div class="setting-control">
        <input class="switch" id="toggle-notifications" type="checkbox" data-action="toggle-notifications" aria-label="系统通知" ${s.enableNotifications ? 'checked' : ''} ${notifyDisabled ? 'disabled' : ''}>
      </div>
    </div>
  </section>`
}

function renderHelperError(h: HelperStatusView): string {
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

function renderHelper(state: IslandStateView): string {
  const h = state.helper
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
    : '占位 — 待 Release 回填（TODO(release)）'
  const placeholderHint =
    !h.manifestReady && !hasCustomPath
      ? `<div class="hint-box"><strong>尚无 Release 校验清单：</strong>当前版本内置的 SHA-256 清单为占位。点击“下载并启用桌面悬浮岛”会明确提示并拒绝下载，绝不会下载或执行未经校验的文件。等待首个 Release 回填校验值，或在下方填写本地自编译的 Helper 路径进行调试。</div>`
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
      ${h.running && h.pid !== null ? `<span class="pill" data-tone="success"><span class="pill-dot"></span>PID ${h.pid}</span>` : ''}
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

function view(state: IslandStateView): string {
  return `${renderTopbar(state)}
  ${renderNotice()}
  ${state.degraded ? renderBanner() : ''}
  <div class="layout">
    <div class="col">
      ${renderKpis(state)}
      ${renderItems(state)}
    </div>
    <div class="col">
      ${renderSettings(state)}
      ${renderHelper(state)}
    </div>
  </div>
  <div class="footer-note">Agent Island 不收集任何数据：零遥测、面板零外链、无网络监听端口；Worker 仅在本机通过 stdin/stdout NDJSON 与 Helper 通信。</div>`
}

function renderLoading(): string {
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

function renderFatalNoOrca(): string {
  return `<div class="loading"><div class="fatal-card">
    <div class="fatal-title">请在 Orca 中打开此控制台</div>
    <div class="fatal-text">Agent Island 控制台是一个受沙箱保护的 Orca 面板，需要通过 Orca 的插件系统加载后才能读取状态。</div>
  </div></div>`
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

function render(): void {
  if (!root) return
  if (!frame) {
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
    root.innerHTML = renderLoading()
    restoreFocus(activeId, selection)
    return
  }
  root.innerHTML = view(current)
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

function onInput(event: Event): void {
  const target = event.target as HTMLElement | null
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
    frame.on('theme', (payload) => applyTheme(payload.colorScheme))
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
  try {
    frame.plugin.on('island.state', (state) => {
      if (adoptState(state)) render()
    })
  } catch {
    // The initial request below still loads the state.
  }
  root.addEventListener('click', onClick)
  root.addEventListener('change', onChange)
  root.addEventListener('input', onInput)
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
