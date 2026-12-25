// Click-to-jump: restore Orca's window, then focus the exact target.
//
// Sequence for every target:
//   1. `orca window focus main --json` (brings back a minimized Orca window);
//   2. by target type:
//        terminal  -> host `terminal.focus { terminalId }`, falling back to
//                     `workspace.open { workspaceId }` when the terminal cannot
//                     be focused or the host lacks the method;
//        workspace -> host `workspace.open { workspaceId }`;
//        bot_chat  -> `orca bot chats open <chat-id> --bot <name> --focus --json`.
//
// Errors are classified into stable codes so the panel can show why a jump
// did not land. Pure dependency injection keeps this unit-testable.

import { localizeCliError, OrcaCliError } from './cli'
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
  /** `orca bot chats open <chat-id> --bot <name> --focus --json` */
  openBotChat(chatId: string, bot: string): Promise<void>
  log?: (message: string) => void
}

interface Step {
  step: string
  ok: boolean
  detail?: string
}

export function isJumpTarget(value: unknown): value is JumpTarget {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.type === 'terminal') {
    return typeof record.terminalId === 'string' && record.terminalId.trim() !== ''
  }
  if (record.type === 'workspace') {
    return typeof record.workspaceId === 'string' && record.workspaceId.trim() !== ''
  }
  if (record.type === 'bot_chat') {
    return typeof record.bot === 'string' && record.bot.trim() !== '' &&
      typeof record.chatId === 'string' && record.chatId.trim() !== ''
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

function asErrorCode(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code.trim()) return code.trim()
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

  const fail = (failure: JumpFailure): JumpResponse => ({
    ok: false,
    target,
    steps,
    error: failure
  })

  if (target.type === 'bot_chat') {
    try {
      await deps.openBotChat(target.chatId, target.bot)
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
