// Click-to-jump: restore Orca's window, then focus the exact target.
//
// Sequence for every target:
//   1. `orca window focus main --json` (brings back a minimized Orca window);
//   2. by target type:
//        terminal  -> host `terminal.focus { terminalId }`, falling back to
//                     `workspace.open { workspaceId }` when the terminal cannot
//                     be focused or the host lacks the method;
//        workspace -> host `workspace.open { workspaceId }`;
//        bot_chat  -> local Bot side windows are focused directly when one
//                     claims the Bot; otherwise `window focus main` plus
//                     `orca bot chats open <chat-id> --bot <name>
//                     [--environment <selector>] --focus --json`.
//
// Remote Bot chats (`target.environment` set) best-effort open the remote chat,
// then look for a live local desktop window claiming that remote Bot (or
// already showing its exact workspace). When none matches and the target
// carries the Bot's folder workspace, they focus the local main window and try
// the host's `workspace.open { workspaceId }` so the paired remote workspace
// (Bot home) opens in the existing main window. If that is unsupported or
// fails, they finally open a new local window for the Bot via
// `orca open --new-window --bot <bot> [--host runtime:<environmentId>] --json`.
//
// Remote terminal/workspace targets (`target.environment` set) cannot be
// focused through the local host APIs (`terminal.focus` / `workspace.open`),
// so they degrade to a clear, readable hint telling the person to switch to
// the remote server in Orca instead of failing silently.
//
// Errors are classified into stable codes so the panel can show why a jump
// did not land. Pure dependency injection keeps this unit-testable.

import {
  isValidEnvironmentSelector,
  localizeCliError,
  OrcaCliError,
  type OrcaWindowClaim,
  type OrcaWindowInfo
} from './cli'
import { t } from './i18n'
import { DEFAULT_UI_LANGUAGE, type JumpFailure, type JumpResponse, type JumpTarget, type UiLanguage } from './types'

export interface JumpHostMethod {
  (method: 'workspace.open', params: { workspaceId: string }): Promise<unknown>
  (method: 'terminal.focus', params: { terminalId: string }): Promise<unknown>
}

export interface JumpDeps {
  /** `orca window focus main --json` */
  focusWindow(): Promise<void>
  hasHost(method: 'workspace.open' | 'terminal.focus'): boolean
  callHost: JumpHostMethod
  /** `orca bot chats open <chat-id> --bot <name> [--environment <selector>] --focus --json` */
  openBotChat(chatId: string, bot: string, environment?: string): Promise<void>
  /** `orca window list --json` (optional for backward compatibility). */
  listWindows?(): Promise<OrcaWindowInfo[]>
  /** `orca window focus <windowKey> --json` */
  focusWindowByKey?(windowKey: string): Promise<void>
  /** `orca open --new-window --bot <bot> [--host <host>] --json` */
  openBotWindow?(bot: string, host?: string): Promise<void>
  log?: (message: string) => void
}

interface Step {
  step: string
  ok: boolean
  detail?: string
}

type BotChatTarget = Extract<JumpTarget, { type: 'bot_chat' }>

const CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

function isBoundedTargetText(value: unknown, max: number): value is string {
  if (typeof value !== 'string') return false
  if (!value.trim() || value.length > max) return false
  return !CONTROL_CHARS_PATTERN.test(value)
}

function isOptionalBoundedTargetText(value: unknown, max: number): boolean {
  return value === undefined || isBoundedTargetText(value, max)
}

/** Chat ids are positional CLI arguments; reject values that could be parsed
 *  as a flag once passed to `orca bot chats open`. */
function isBoundedChatId(value: unknown, max = 512): value is string {
  return isBoundedTargetText(value, max) && !value.trim().startsWith('-')
}

function hasValidEnvironment(value: unknown): boolean {
  return value === undefined || isValidEnvironmentSelector(value)
}

export function isJumpTarget(value: unknown): value is JumpTarget {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (!hasValidEnvironment(record.environment)) return false
  if (record.type === 'terminal') {
    return (
      isBoundedTargetText(record.terminalId, 512) &&
      (record.workspaceId === undefined || isBoundedTargetText(record.workspaceId, 512))
    )
  }
  if (record.type === 'workspace') {
    return isBoundedTargetText(record.workspaceId, 512)
  }
  if (record.type === 'bot_chat') {
    if (!isBoundedTargetText(record.bot, 256)) return false
    const remote = record.environment !== undefined
    if (!remote && !isBoundedChatId(record.chatId)) return false
    if (record.chatId !== undefined && !isBoundedChatId(record.chatId)) return false
    if (!isOptionalBoundedTargetText(record.botId, 256)) return false
    if (!isOptionalBoundedTargetText(record.environmentId, 256)) return false
    if (!isOptionalBoundedTargetText(record.workspaceId, 512)) return false
    return true
  }
  return false
}

function safeLog(deps: JumpDeps, message: string): void {
  try {
    deps.log?.(message)
  } catch {
    // Logging must never break a jump.
  }
}

const MAX_ERROR_CODE_CHARS = 80

function sanitizeErrorCode(value: unknown): string {
  if (typeof value !== 'string') return ''
  const cleaned = value
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''
  return cleaned.length > MAX_ERROR_CODE_CHARS
    ? `${cleaned.slice(0, MAX_ERROR_CODE_CHARS - 1)}…`
    : cleaned
}

function asErrorCode(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const code = sanitizeErrorCode((error as { code?: unknown }).code)
    if (code) return code
  }
  return fallback
}

function asErrorMessage(
  error: unknown,
  fallback: string,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  if (error instanceof OrcaCliError) {
    const clean = localizeCliError(error, language).message.replace(/\s+/g, ' ').trim()
    if (clean) return clean.length > 240 ? `${clean.slice(0, 240)}…` : clean
  }
  if (error instanceof Error && error.message.trim()) {
    const clean = error.message.replace(/\s+/g, ' ').trim()
    return clean.length > 240 ? `${clean.slice(0, 240)}…` : clean
  }
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) {
      const clean = message.replace(/\s+/g, ' ').trim()
      return clean.length > 240 ? `${clean.slice(0, 240)}…` : clean
    }
  }
  return fallback
}

export function describeHostFailure(
  code: string,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  switch (code) {
    case 'not_permitted':
      return t(language, 'jump.host.not_permitted')
    case 'unknown_method':
      return t(language, 'jump.host.unknown_method')
    case 'capability_denied':
      return t(language, 'jump.host.capability_denied')
    case 'unavailable':
      return t(language, 'jump.host.unavailable')
    case 'timeout':
      return t(language, 'jump.host.timeout')
    default:
      return t(language, 'jump.host.default')
  }
}

function normalizeTitle(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Matches a Bot window title against the Bot name, allowing Orca's
 *  `"<botName> (<hostLabel>)"` form (see `withHostLabel` in Orca). */
function titleMatchesBot(title: string, bot: string): boolean {
  const normalizedTitle = normalizeTitle(title)
  const normalizedBot = normalizeTitle(bot)
  if (!normalizedTitle || !normalizedBot) return false
  if (normalizedTitle === normalizedBot) return true
  return (
    normalizedTitle.startsWith(`${normalizedBot} (`) &&
    normalizedTitle.endsWith(')') &&
    normalizedTitle.length > normalizedBot.length + 3
  )
}

function pickDeterministicWindow(windows: readonly OrcaWindowInfo[]): OrcaWindowInfo | undefined {
  return [...windows].sort((a, b) => {
    if (a.focused !== b.focused) return a.focused ? -1 : 1
    return a.windowKey < b.windowKey ? -1 : a.windowKey > b.windowKey ? 1 : 0
  })[0]
}

function claimMatchesRemoteBot(claim: OrcaWindowClaim, target: BotChatTarget): boolean {
  if (claim.kind !== 'bot') return false
  if (target.environmentId) {
    if (claim.hostId !== `runtime:${target.environmentId}`) return false
  } else if (!claim.hostId.startsWith('runtime:')) {
    // Without an environment id only remote runtime claims are eligible; a
    // local claim must never satisfy a remote Bot target.
    return false
  }
  if (target.botId && claim.botId === target.botId) return true
  if (target.workspaceId && claim.homeWorkspaceKey === target.workspaceId) return true
  return false
}

function windowMatchesRemoteBotTitle(win: OrcaWindowInfo, target: BotChatTarget): boolean {
  if (win.kind !== 'bot') return false
  if (!titleMatchesBot(win.title, target.bot)) return false
  return win.claims.some((claim) => {
    if (target.environmentId) return claim.hostId === `runtime:${target.environmentId}`
    return claim.kind === 'bot' && claim.hostId.startsWith('runtime:')
  })
}

function windowMatchesLocalBot(win: OrcaWindowInfo, target: BotChatTarget): boolean {
  if (win.windowKey === 'main' || win.kind === 'main') return false
  const localBotClaims = win.claims.filter(
    (claim) => claim.kind === 'bot' && claim.hostId === 'local'
  )
  if (localBotClaims.length === 0) return false
  if (target.botId && localBotClaims.some((claim) => claim.botId === target.botId)) return true
  if (
    target.workspaceId &&
    localBotClaims.some((claim) => claim.homeWorkspaceKey === target.workspaceId)
  ) {
    return true
  }
  return titleMatchesBot(win.title, target.bot)
}

async function openLocalBotChat(
  deps: JumpDeps,
  target: BotChatTarget,
  steps: Step[],
  fail: (failure: JumpFailure) => JumpResponse,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): Promise<JumpResponse> {
  try {
    await deps.openBotChat(target.chatId!, target.bot)
    steps.push({ step: 'open-bot-chat', ok: true })
    return { ok: true, target, steps }
  } catch (error) {
    const code = asErrorCode(error, 'bot_chat_failed')
    const message = asErrorMessage(error, t(language, 'jump.openBotChatFailed'), language)
    steps.push({ step: 'open-bot-chat', ok: false, detail: message })
    return fail({
      code: `bot_chat_failed:${code}`,
      message: t(language, 'jump.openBotChatError', { message })
    })
  }
}

async function jumpLocalBotChat(
  deps: JumpDeps,
  target: BotChatTarget,
  steps: Step[],
  fail: (failure: JumpFailure) => JumpResponse,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): Promise<JumpResponse> {
  const canList =
    typeof deps.listWindows === 'function' && typeof deps.focusWindowByKey === 'function'
  if (canList) {
    let windows: OrcaWindowInfo[] = []
    try {
      windows = await deps.listWindows!()
    } catch (error) {
      const code = asErrorCode(error, 'window_list_failed')
      const message = asErrorMessage(error, t(language, 'jump.windowListFailed'), language)
      safeLog(deps, `列出 Orca 窗口失败：${code} ${message}`)
    }
    const matched = pickDeterministicWindow(
      windows.filter(
        (win) => win.live !== false && windowMatchesLocalBot(win, target)
      )
    )
    if (matched) {
      let focused = false
      try {
        await deps.focusWindowByKey!(matched.windowKey)
        steps.push({ step: 'focus-bot-window', ok: true })
        focused = true
      } catch (error) {
        const code = asErrorCode(error, 'window_focus_failed')
        const message = asErrorMessage(error, t(language, 'jump.botWindowFocusFailed'), language)
        steps.push({ step: 'focus-bot-window', ok: false, detail: message })
        safeLog(deps, `聚焦 Bot 窗口失败：${code} ${message}`)
      }
      if (focused) {
        return openLocalBotChat(deps, target, steps, fail, language)
      }
    }
  }

  // Legacy path: restore the main window first, then open the chat.
  try {
    await deps.focusWindow()
    steps.push({ step: 'window-focus', ok: true })
  } catch (error) {
    const code = asErrorCode(error, 'window_focus_failed')
    const message = asErrorMessage(error, t(language, 'jump.windowFocusFailed'), language)
    steps.push({ step: 'window-focus', ok: false, detail: message })
    safeLog(deps, `window focus 失败：${code} ${message}`)
  }
  return openLocalBotChat(deps, target, steps, fail, language)
}

async function jumpRemoteBotChat(
  deps: JumpDeps,
  target: BotChatTarget,
  steps: Step[],
  fail: (failure: JumpFailure) => JumpResponse,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): Promise<JumpResponse> {
  const hasNewDeps =
    typeof deps.listWindows === 'function' ||
    typeof deps.focusWindowByKey === 'function' ||
    typeof deps.openBotWindow === 'function'

  let chatFailure: { code: string; message: string } | null = null
  if (target.chatId) {
    try {
      await deps.openBotChat(target.chatId, target.bot, target.environment)
      steps.push({ step: 'open-bot-chat', ok: true })
    } catch (error) {
      const code = asErrorCode(error, 'bot_chat_failed')
      const message = asErrorMessage(error, t(language, 'jump.openBotChatFailed'), language)
      steps.push({ step: 'open-bot-chat', ok: false, detail: message })
      safeLog(deps, `openBotChat 失败：${code} ${message}`)
      chatFailure = { code, message }
    }
  }

  // Backward compatibility: only the legacy dependencies were supplied.
  if (!hasNewDeps) {
    if (chatFailure) {
      return fail({
        code: `bot_chat_failed:${chatFailure.code}`,
        message: t(language, 'jump.remoteBotChatError', { message: chatFailure.message })
      })
    }
    return { ok: true, target, steps }
  }

  const canList =
    typeof deps.listWindows === 'function' && typeof deps.focusWindowByKey === 'function'
  let windows: OrcaWindowInfo[] = []
  if (canList) {
    try {
      windows = await deps.listWindows!()
    } catch (error) {
      const code = asErrorCode(error, 'window_list_failed')
      const message = asErrorMessage(error, t(language, 'jump.windowListFailed'), language)
      safeLog(deps, `列出 Orca 窗口失败：${code} ${message}`)
    }
    const liveWindows = windows.filter((win) => win.live !== false)
    let matched = pickDeterministicWindow(
      liveWindows.filter((win) =>
        win.claims.some((claim) => claimMatchesRemoteBot(claim, target))
      )
    )
    if (!matched) {
      matched = pickDeterministicWindow(
        liveWindows.filter((win) => windowMatchesRemoteBotTitle(win, target))
      )
    }
    if (matched) {
      try {
        await deps.focusWindowByKey!(matched.windowKey)
        steps.push({ step: 'focus-bot-window', ok: true })
        return { ok: true, target, steps }
      } catch (error) {
        const code = asErrorCode(error, 'window_focus_failed')
        const message = asErrorMessage(error, t(language, 'jump.botWindowFocusFailed'), language)
        steps.push({ step: 'focus-bot-window', ok: false, detail: message })
        safeLog(deps, `聚焦 Bot 窗口失败：${code} ${message}`)
      }
    }

    // No separate Bot window: when a live main window already shows the exact
    // remote workspace for this Bot, focus it instead of opening a duplicate.
    const mainWindow = liveWindows.find(
      (win) => win.windowKey === 'main' || win.kind === 'main'
    )
    const activeWorkspace = mainWindow?.view.activeWorkspace ?? null
    if (
      mainWindow &&
      target.environmentId &&
      target.workspaceId &&
      activeWorkspace &&
      activeWorkspace.hostId === `runtime:${target.environmentId}` &&
      activeWorkspace.workspaceKey === target.workspaceId
    ) {
      try {
        await deps.focusWindowByKey!('main')
        steps.push({
          step: 'focus-bot-window',
          ok: true,
          detail: t(language, 'jump.remoteMainWorkspaceDetail')
        })
        return { ok: true, target, steps }
      } catch (error) {
        const code = asErrorCode(error, 'window_focus_failed')
        const message = asErrorMessage(error, t(language, 'jump.mainWindowFocusFailed'), language)
        steps.push({ step: 'focus-bot-window', ok: false, detail: message })
        safeLog(deps, `聚焦主窗口失败：${code} ${message}`)
      }
    }
  }

  // Prefer opening the remote Bot's folder workspace (Bot home) in the existing
  // main window instead of spawning a new window. The host routes folder
  // workspaces of paired servers to the main window; focusing the window first
  // is best-effort and a failure here never blocks `workspace.open`.
  if (target.workspaceId && deps.hasHost('workspace.open')) {
    try {
      await deps.focusWindow()
      steps.push({ step: 'window-focus', ok: true })
    } catch (error) {
      const code = asErrorCode(error, 'window_focus_failed')
      const message = asErrorMessage(error, t(language, 'jump.windowFocusFailed'), language)
      steps.push({ step: 'window-focus', ok: false, detail: message })
      safeLog(deps, `window focus 失败：${code} ${message}`)
    }
    try {
      await deps.callHost('workspace.open', { workspaceId: target.workspaceId })
      steps.push({ step: 'workspace-open', ok: true })
      return { ok: true, target, steps }
    } catch (error) {
      const code = asErrorCode(error, 'action_failed')
      const message = asErrorMessage(error, describeHostFailure(code, language), language)
      steps.push({ step: 'workspace-open', ok: false, detail: message })
      safeLog(deps, `workspace.open 失败：${code} ${message}`)
    }
  }

  if (typeof deps.openBotWindow === 'function') {
    const botArg = target.botId || target.bot
    const hostArg = target.environmentId ? `runtime:${target.environmentId}` : target.environment
    try {
      await deps.openBotWindow(botArg, hostArg)
      steps.push({ step: 'open-bot-window', ok: true })
      return { ok: true, target, steps }
    } catch (error) {
      const code = asErrorCode(error, 'window_open_failed')
      const message = asErrorMessage(error, t(language, 'jump.openBotWindowFailed'), language)
      steps.push({ step: 'open-bot-window', ok: false, detail: message })
      safeLog(deps, `打开远程 Bot 窗口失败：${code} ${message}`)
      return fail({
        code: `remote_bot_window_failed:${code}`,
        message: t(language, 'jump.remoteBotWindowError', { message })
      })
    }
  }

  if (chatFailure) {
    return fail({
      code: `bot_chat_failed:${chatFailure.code}`,
      message: t(language, 'jump.remoteBotChatError', { message: chatFailure.message })
    })
  }
  if (canList) {
    steps.push({
      step: 'open-bot-window',
      ok: false,
      detail: t(language, 'jump.remoteBotWindowNotFoundDetail')
    })
    return fail({
      code: 'remote_bot_window_failed:window_not_found',
      message: t(language, 'jump.remoteBotWindowNotFound')
    })
  }
  return { ok: true, target, steps }
}

/**
 * Executes a jump for a target. Never throws: every failure is returned in
 * `error` with the steps that were attempted.
 */
export async function executeJump(
  deps: JumpDeps,
  target: JumpTarget,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): Promise<JumpResponse> {
  if (!isJumpTarget(target)) {
    return {
      ok: false,
      target,
      steps: [],
      error: { code: 'invalid_target', message: t(language, 'jump.invalidTarget') }
    }
  }

  const steps: Step[] = []
  const fail = (failure: JumpFailure): JumpResponse => ({
    ok: false,
    target,
    steps,
    error: failure
  })

  if (target.type === 'bot_chat') {
    return target.environment
      ? jumpRemoteBotChat(deps, target, steps, fail, language)
      : jumpLocalBotChat(deps, target, steps, fail, language)
  }

  // 1. Restore / raise Orca's main window first. A failure here is recorded but
  //    does not stop host API calls, which may still bring the workspace up.
  try {
    await deps.focusWindow()
    steps.push({ step: 'window-focus', ok: true })
  } catch (error) {
    const code = asErrorCode(error, 'window_focus_failed')
    const message = asErrorMessage(error, t(language, 'jump.windowFocusFailed'), language)
    steps.push({ step: 'window-focus', ok: false, detail: message })
    safeLog(deps, `window focus 失败：${code} ${message}`)
  }

  // Remote terminal/workspace targets: the local host APIs cannot address a
  // paired server, so give a readable, actionable hint instead of failing
  // silently or focusing the wrong local workspace.
  if (target.environment) {
    const server = target.environment
    steps.push({
      step: 'remote-focus',
      ok: false,
      detail: t(language, 'jump.remoteFocusDetail', { server })
    })
    safeLog(deps, `远程目标无法直接聚焦：server=${server} type=${target.type}`)
    return fail({
      code: 'remote_focus_unavailable',
      message: t(language, 'jump.remoteFocusUnavailable', { server })
    })
  }

  if (target.type === 'workspace') {
    return jumpWorkspace(deps, target, target.workspaceId, steps, fail, false, language)
  }

  // Terminal target.
  if (!target.terminalId) {
    if (target.workspaceId) {
      return jumpWorkspace(deps, target, target.workspaceId, steps, fail, false, language)
    }
    return fail({ code: 'invalid_target', message: t(language, 'jump.missingTerminalId') })
  }

  if (!deps.hasHost('terminal.focus')) {
    steps.push({
      step: 'terminal-focus',
      ok: false,
      detail: t(language, 'jump.noTerminalFocus')
    })
    if (target.workspaceId && deps.hasHost('workspace.open')) {
      return jumpWorkspace(deps, target, target.workspaceId, steps, fail, true, language)
    }
    return fail({
      code: 'host_unavailable',
      message: t(language, 'jump.terminalFocusUnsupported')
    })
  }

  try {
    const result = await deps.callHost('terminal.focus', { terminalId: target.terminalId })
    const focused = !(result && typeof result === 'object' && (result as { focused?: unknown }).focused === false)
    if (focused) {
      steps.push({ step: 'terminal-focus', ok: true })
      return { ok: true, target, steps }
    }
    // `focused: false`: a newer focus request won or the window did not move.
    steps.push({
      step: 'terminal-focus',
      ok: false,
      detail: t(language, 'jump.terminalFocusNotAppliedDetail')
    })
    if (target.workspaceId && deps.hasHost('workspace.open')) {
      return jumpWorkspace(deps, target, target.workspaceId, steps, fail, true, language)
    }
    return fail({
      code: 'focus_not_applied',
      message: t(language, 'jump.focusNotApplied')
    })
  } catch (error) {
    const code = asErrorCode(error, 'action_failed')
    const message = asErrorMessage(error, describeHostFailure(code, language), language)
    steps.push({ step: 'terminal-focus', ok: false, detail: message })
    safeLog(deps, `terminal.focus 失败：${code} ${message}`)
    if (target.workspaceId && deps.hasHost('workspace.open')) {
      return jumpWorkspace(deps, target, target.workspaceId, steps, fail, true, language)
    }
    return fail({
      code: `host_call_failed:${code}`,
      message: t(language, 'jump.focusTerminalError', { message })
    })
  }
}

async function jumpWorkspace(
  deps: JumpDeps,
  target: JumpTarget,
  workspaceId: string,
  steps: Step[],
  fail: (failure: JumpFailure) => JumpResponse,
  fallback = false,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): Promise<JumpResponse> {
  if (!deps.hasHost('workspace.open')) {
    return fail({
      code: 'host_unavailable',
      message: t(language, 'jump.noWorkspaceOpen')
    })
  }
  try {
    await deps.callHost('workspace.open', { workspaceId })
    steps.push({
      step: 'workspace-open',
      ok: true,
      ...(fallback ? { detail: t(language, 'jump.fallbackWorkspaceDetail') } : {})
    })
    return { ok: true, target, steps }
  } catch (error) {
    const code = asErrorCode(error, 'action_failed')
    const message = asErrorMessage(error, describeHostFailure(code, language), language)
    steps.push({ step: 'workspace-open', ok: false, detail: message })
    safeLog(deps, `workspace.open 失败：${code} ${message}`)
    return fail({
      code: `host_call_failed:${code}`,
      message: t(language, 'jump.openWorkspaceError', { message })
    })
  }
}
