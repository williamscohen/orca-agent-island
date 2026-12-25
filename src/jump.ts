// Click-to-jump: restore Orca's window, then focus the exact target.
//
// Sequence for every target:
//   1. `orca window focus main --json` (brings back a minimized Orca window);
//   2. by target type:
//        terminal  -> host `terminal.focus { terminalId }`, falling back to
//                     `workspace.open { workspaceId }` when the terminal cannot
//                     be focused or the host lacks the method;
//        workspace -> host `workspace.open { workspaceId }`;
//        bot_chat  -> `orca bot chats open <chat-id> --bot <name>
//                     [--environment <selector>] --focus --json`.
//
// Remote targets (`target.environment` set) cannot be focused through the
// local host APIs (`terminal.focus` / `workspace.open`), so they degrade to a
// clear, readable hint telling the person to switch to the remote server in
// Orca instead of failing silently.
//
// Errors are classified into stable codes so the panel can show why a jump
// did not land. Pure dependency injection keeps this unit-testable.

import { isValidEnvironmentSelector } from './cli'
import type { JumpFailure, JumpResponse, JumpTarget } from './types'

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
  log?: (message: string) => void
}

interface Step {
  step: string
  ok: boolean
  detail?: string
}

function hasValidEnvironment(value: unknown): boolean {
  return value === undefined || isValidEnvironmentSelector(value)
}

export function isJumpTarget(value: unknown): value is JumpTarget {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (!hasValidEnvironment(record.environment)) return false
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

function asErrorMessage(error: unknown, fallback: string): string {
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

function describeHostFailure(code: string): string {
  switch (code) {
    case 'not_permitted':
      return 'Orca 不允许当前插件执行该跳转。'
    case 'unknown_method':
      return '当前 Orca 版本不支持该跳转方法。'
    case 'capability_denied':
      return '缺少 workspace:write 权限，无法跳转。'
    case 'unavailable':
      return 'Orca 暂时不可用，请稍后重试。'
    case 'timeout':
      return 'Orca 响应超时，请重试。'
    default:
      return 'Orca 跳转调用失败。'
  }
}

/**
 * Executes a jump for a target. Never throws: every failure is returned in
 * `error` with the steps that were attempted.
 */
export async function executeJump(deps: JumpDeps, target: JumpTarget): Promise<JumpResponse> {
  if (!isJumpTarget(target)) {
    return {
      ok: false,
      target,
      steps: [],
      error: { code: 'invalid_target', message: '跳转目标无效，缺少终端、工作区或 Bot 会话信息。' }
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
    const message = asErrorMessage(error, '无法还原 Orca 窗口。')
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
      if (target.environment) {
        await deps.openBotChat(target.chatId, target.bot, target.environment)
      } else {
        await deps.openBotChat(target.chatId, target.bot)
      }
      steps.push({ step: 'open-bot-chat', ok: true })
      return { ok: true, target, steps }
    } catch (error) {
      const code = asErrorCode(error, 'bot_chat_failed')
      const message = asErrorMessage(error, '打开 Bot 对话失败。')
      steps.push({ step: 'open-bot-chat', ok: false, detail: message })
      return fail({
        code: `bot_chat_failed:${code}`,
        message: target.environment
          ? `无法打开远程 Bot 对话：${message}`
          : `无法打开 Bot 对话：${message}`
      })
    }
  }

  // Remote terminal/workspace targets: the local host APIs cannot address a
  // paired server, so give a readable, actionable hint instead of failing
  // silently or focusing the wrong local workspace.
  if (target.environment) {
    const server = target.environment
    steps.push({
      step: 'remote-focus',
      ok: false,
      detail: `远程服务器「${server}」的终端不支持从本机直接聚焦`
    })
    safeLog(deps, `远程目标无法直接聚焦：server=${server} type=${target.type}`)
    return fail({
      code: 'remote_focus_unavailable',
      message: `无法直接聚焦远程终端：请在 Orca 中切换到远程服务器「${server}」，再手动打开对应工作区或会话。`
    })
  }

  if (target.type === 'workspace') {
    return jumpWorkspace(deps, target, target.workspaceId, steps, fail)
  }

  // Terminal target.
  if (!target.terminalId) {
    if (target.workspaceId) {
      return jumpWorkspace(deps, target, target.workspaceId, steps, fail)
    }
    return fail({ code: 'invalid_target', message: '终端目标缺少 terminalId。' })
  }

  if (!deps.hasHost('terminal.focus')) {
    steps.push({ step: 'terminal-focus', ok: false, detail: '当前 Orca 不提供 terminal.focus' })
    if (target.workspaceId && deps.hasHost('workspace.open')) {
      return jumpWorkspace(deps, target, target.workspaceId, steps, fail, true)
    }
    return fail({
      code: 'host_unavailable',
      message: '当前 Orca 版本不支持 terminal.focus，且目标没有可打开的工作区。'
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
      detail: 'terminal.focus 未生效（可能被更新的聚焦请求覆盖）'
    })
    if (target.workspaceId && deps.hasHost('workspace.open')) {
      return jumpWorkspace(deps, target, target.workspaceId, steps, fail, true)
    }
    return fail({
      code: 'focus_not_applied',
      message: 'Orca 没有聚焦目标终端，请重试或直接在 Orca 中打开。'
    })
  } catch (error) {
    const code = asErrorCode(error, 'action_failed')
    const message = asErrorMessage(error, describeHostFailure(code))
    steps.push({ step: 'terminal-focus', ok: false, detail: message })
    safeLog(deps, `terminal.focus 失败：${code} ${message}`)
    if (target.workspaceId && deps.hasHost('workspace.open')) {
      return jumpWorkspace(deps, target, target.workspaceId, steps, fail, true)
    }
    return fail({
      code: `host_call_failed:${code}`,
      message: `无法聚焦终端：${message}`
    })
  }
}

async function jumpWorkspace(
  deps: JumpDeps,
  target: JumpTarget,
  workspaceId: string,
  steps: Step[],
  fail: (failure: JumpFailure) => JumpResponse,
  fallback = false
): Promise<JumpResponse> {
  if (!deps.hasHost('workspace.open')) {
    return fail({
      code: 'host_unavailable',
      message: '当前 Orca 版本不提供 workspace.open，无法跳转到工作区。'
    })
  }
  try {
    await deps.callHost('workspace.open', { workspaceId })
    steps.push({ step: 'workspace-open', ok: true, ...(fallback ? { detail: '已回退到打开工作区' } : {}) })
    return { ok: true, target, steps }
  } catch (error) {
    const code = asErrorCode(error, 'action_failed')
    const message = asErrorMessage(error, describeHostFailure(code))
    steps.push({ step: 'workspace-open', ok: false, detail: message })
    safeLog(deps, `workspace.open 失败：${code} ${message}`)
    return fail({
      code: `host_call_failed:${code}`,
      message: `无法打开工作区：${message}`
    })
  }
}
