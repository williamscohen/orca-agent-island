import { describe, expect, it, vi } from 'vitest'
import {
  describeHostFailure,
  executeJump,
  isJumpTarget,
  type JumpDeps,
  type JumpHostMethod
} from '../src/jump'
import type { OrcaWindowInfo } from '../src/cli'
import type { JumpTarget } from '../src/types'

interface Harness {
  deps: JumpDeps
  calls: { name: string; args: unknown[] }[]
  logs: string[]
  setHost(name: 'workspace.open' | 'terminal.focus', available: boolean): void
  failWindow(error: unknown): void
  setHostResult(name: 'workspace.open' | 'terminal.focus', result: unknown): void
  failHost(name: 'workspace.open' | 'terminal.focus', error: unknown): void
  failBot(error: unknown): void
}

function makeHarness(overrides: Partial<{ host: ('workspace.open' | 'terminal.focus')[]; window: 'ok' | 'fail'; bot: 'ok' | 'fail' }> = {}): Harness {
  const available = new Set<'workspace.open' | 'terminal.focus'>(overrides.host ?? ['workspace.open', 'terminal.focus'])
  const calls: { name: string; args: unknown[] }[] = []
  const logs: string[] = []
  const hostResults = new Map<string, unknown>()
  const hostErrors = new Map<string, unknown>()
  let windowError: unknown = null
  let botError: unknown = null
  if (overrides.window === 'fail') windowError = Object.assign(new Error('window not found'), { code: 'window_failed' })
  if (overrides.bot === 'fail') botError = Object.assign(new Error('chat missing'), { code: 'chat_not_found' })

  const callHost = (async (method: 'workspace.open' | 'terminal.focus', params: never) => {
    calls.push({ name: method, args: [params] })
    if (hostErrors.has(method)) throw hostErrors.get(method)
    if (hostResults.has(method)) return hostResults.get(method)
    return { ok: true }
  }) as unknown as JumpHostMethod

  const deps: JumpDeps = {
    async focusWindow() {
      calls.push({ name: 'focusWindow', args: [] })
      if (windowError) throw windowError
    },
    hasHost(method) {
      return available.has(method)
    },
    callHost,
    async openBotChat(chatId, bot) {
      calls.push({ name: 'openBotChat', args: [chatId, bot] })
      if (botError) throw botError
    },
    log(message) {
      logs.push(message)
    }
  }

  return {
    deps,
    calls,
    logs,
    setHost(name, isAvailable) {
      if (isAvailable) available.add(name)
      else available.delete(name)
    },
    failWindow(error) {
      windowError = error
    },
    setHostResult(name, result) {
      hostResults.set(name, result)
    },
    failHost(name, error) {
      hostErrors.set(name, error)
    },
    failBot(error) {
      botError = error
    }
  }
}

describe('isJumpTarget', () => {
  it('accepts each valid target shape', () => {
    expect(isJumpTarget({ type: 'terminal', terminalId: 't-1' })).toBe(true)
    expect(isJumpTarget({ type: 'terminal', workspaceId: 'w-1', terminalId: 't-1' })).toBe(true)
    expect(isJumpTarget({ type: 'workspace', workspaceId: 'w-1' })).toBe(true)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'reviewer', chatId: 'c-1' })).toBe(true)
  })

  it('rejects malformed targets', () => {
    expect(isJumpTarget(null)).toBe(false)
    expect(isJumpTarget('terminal')).toBe(false)
    expect(isJumpTarget([])).toBe(false)
    expect(isJumpTarget({ type: 'terminal' })).toBe(false)
    expect(isJumpTarget({ type: 'terminal', terminalId: '   ' })).toBe(false)
    expect(isJumpTarget({ type: 'workspace', workspaceId: '' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'x' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', chatId: 'c' })).toBe(false)
    expect(isJumpTarget({ type: 'unknown', id: 'x' })).toBe(false)
  })

  it('rejects control characters in terminal and workspace ids while keeping valid ids', () => {
    expect(
      isJumpTarget({
        type: 'terminal',
        terminalId: '550e8400-e29b-41d4-a716-446655440000',
        workspaceId: '7c9e6679-7425-40de-944b-e07fc1f90ae7'
      })
    ).toBe(true)
    expect(isJumpTarget({ type: 'terminal', terminalId: 't1' })).toBe(true)
    expect(isJumpTarget({ type: 'workspace', workspaceId: 'ws-1' })).toBe(true)
    for (const control of ['\u0000', '\n', '\r', '\u2028', '\u2029', '\u001b', '\u007f', '\u0085']) {
      expect(
        isJumpTarget({ type: 'terminal', terminalId: `t${control}1` }),
        JSON.stringify(control)
      ).toBe(false)
      expect(
        isJumpTarget({ type: 'terminal', terminalId: 't1', workspaceId: `ws${control}1` }),
        JSON.stringify(control)
      ).toBe(false)
      expect(
        isJumpTarget({ type: 'workspace', workspaceId: `ws${control}1` }),
        JSON.stringify(control)
      ).toBe(false)
    }
  })
})

describe('executeJump — terminal targets', () => {
  it('focuses the window first, then calls terminal.focus', async () => {
    const h = makeHarness()
    const target: JumpTarget = { type: 'terminal', workspaceId: 'w-1', terminalId: 't-1' }
    const result = await executeJump(h.deps, target)
    expect(result).toEqual({
      ok: true,
      target,
      steps: [
        { step: 'window-focus', ok: true },
        { step: 'terminal-focus', ok: true }
      ]
    })
    expect(h.calls).toEqual([
      { name: 'focusWindow', args: [] },
      { name: 'terminal.focus', args: [{ terminalId: 't-1' }] }
    ])
  })

  it('treats { focused: true } and missing fields as success', async () => {
    const h = makeHarness()
    h.setHostResult('terminal.focus', { focused: true })
    const result = await executeJump(h.deps, { type: 'terminal', terminalId: 't-1' })
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'terminal-focus', ok: true }
    ])
  })

  it('records a window focus failure but still focuses the terminal', async () => {
    const h = makeHarness()
    h.failWindow(Object.assign(new Error('Orca 主窗口未找到'), { code: 'window_failed' }))
    const result = await executeJump(h.deps, { type: 'terminal', terminalId: 't-1' })
    expect(result.ok).toBe(true)
    expect(result.steps[0]).toEqual({ step: 'window-focus', ok: false, detail: 'Orca 主窗口未找到' })
    expect(result.steps[1]).toEqual({ step: 'terminal-focus', ok: true })
    expect(h.logs.join('\n')).toContain('window focus 失败：window_failed Orca 主窗口未找到')
  })

  it('falls back to workspace.open when terminal.focus returns { focused: false }', async () => {
    const h = makeHarness()
    h.setHostResult('terminal.focus', { focused: false })
    const target: JumpTarget = { type: 'terminal', workspaceId: 'w-7', terminalId: 't-7' }
    const result = await executeJump(h.deps, target)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'terminal-focus', ok: false, detail: 'terminal.focus 未生效（可能被更新的聚焦请求覆盖）' },
      { step: 'workspace-open', ok: true, detail: '已回退到打开工作区' }
    ])
    expect(h.calls.map((c) => c.name)).toEqual(['focusWindow', 'terminal.focus', 'workspace.open'])
    expect(h.calls[2].args).toEqual([{ workspaceId: 'w-7' }])
  })

  it('reports focus_not_applied when terminal.focus is not applied and there is no workspace fallback', async () => {
    const h = makeHarness()
    h.setHostResult('terminal.focus', { focused: false })
    const result = await executeJump(h.deps, { type: 'terminal', terminalId: 't-1' })
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'focus_not_applied',
      message: 'Orca 没有聚焦目标终端，请重试或直接在 Orca 中打开。'
    })
    expect(result.steps.map((s) => `${s.step}:${s.ok}`)).toEqual(['window-focus:true', 'terminal-focus:false'])
  })

  it('falls back to workspace.open when terminal.focus throws', async () => {
    const h = makeHarness()
    h.failHost('terminal.focus', Object.assign(new Error('terminal closed'), { code: 'not_found' }))
    const target: JumpTarget = { type: 'terminal', workspaceId: 'w-2', terminalId: 't-2' }
    const result = await executeJump(h.deps, target)
    expect(result.ok).toBe(true)
    expect(result.steps[1]).toEqual({ step: 'terminal-focus', ok: false, detail: 'terminal closed' })
    expect(result.steps[2]).toEqual({ step: 'workspace-open', ok: true, detail: '已回退到打开工作区' })
  })

  it('classifies host call errors when fallback is unavailable', async () => {
    const h = makeHarness()
    h.failHost('terminal.focus', Object.assign(new Error('denied by host'), { code: 'not_permitted' }))
    const result = await executeJump(h.deps, { type: 'terminal', terminalId: 't-1' })
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'host_call_failed:not_permitted',
      message: '无法聚焦终端：denied by host'
    })
    expect(h.logs.join('\n')).toContain('terminal.focus 失败：not_permitted')
  })

  it('uses a friendly message when a host failure carries only a code', async () => {
    const h = makeHarness()
    h.failHost('terminal.focus', { code: 'capability_denied' })
    const result = await executeJump(h.deps, { type: 'terminal', terminalId: 't-1' })
    expect(result.error).toEqual({
      code: 'host_call_failed:capability_denied',
      message: '无法聚焦终端：缺少 workspace:write 权限，无法跳转。'
    })
  })

  it('falls back to workspace.open when the host lacks terminal.focus', async () => {
    const h = makeHarness({ host: ['workspace.open'] })
    const target: JumpTarget = { type: 'terminal', workspaceId: 'w-3', terminalId: 't-3' }
    const result = await executeJump(h.deps, target)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'terminal-focus', ok: false, detail: '当前 Orca 不提供 terminal.focus' },
      { step: 'workspace-open', ok: true, detail: '已回退到打开工作区' }
    ])
    expect(h.calls.map((c) => c.name)).toEqual(['focusWindow', 'workspace.open'])
  })

  it('reports host_unavailable when neither terminal.focus nor workspace.open exists', async () => {
    const h = makeHarness({ host: [] })
    const result = await executeJump(h.deps, { type: 'terminal', workspaceId: 'w-3', terminalId: 't-3' })
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('host_unavailable')
    expect(result.error?.message).toContain('terminal.focus')
  })

  it('reports invalid_target for a terminal target missing terminalId', async () => {
    const h = makeHarness()
    const result = await executeJump(h.deps, { type: 'terminal', terminalId: '' } as unknown as JumpTarget)
    expect(result).toEqual({
      ok: false,
      target: { type: 'terminal', terminalId: '' },
      steps: [],
      error: { code: 'invalid_target', message: '跳转目标无效，缺少终端、工作区或 Bot 会话信息。' }
    })
    expect(h.calls).toEqual([])
  })
})

describe('executeJump — workspace targets', () => {
  it('restores the window and calls workspace.open', async () => {
    const h = makeHarness()
    const target: JumpTarget = { type: 'workspace', workspaceId: 'w-9' }
    const result = await executeJump(h.deps, target)
    expect(result).toEqual({
      ok: true,
      target,
      steps: [
        { step: 'window-focus', ok: true },
        { step: 'workspace-open', ok: true }
      ]
    })
    expect(h.calls).toEqual([
      { name: 'focusWindow', args: [] },
      { name: 'workspace.open', args: [{ workspaceId: 'w-9' }] }
    ])
  })

  it('reports host_unavailable when workspace.open is missing', async () => {
    const h = makeHarness({ host: ['terminal.focus'] })
    const result = await executeJump(h.deps, { type: 'workspace', workspaceId: 'w-9' })
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'host_unavailable',
      message: '当前 Orca 版本不提供 workspace.open，无法跳转到工作区。'
    })
    // workspace.open was never attempted, so only the window step is recorded.
    expect(result.steps.map((s) => `${s.step}:${s.ok}`)).toEqual(['window-focus:true'])
  })

  it('classifies workspace.open failures', async () => {
    const h = makeHarness()
    h.failHost('workspace.open', Object.assign(new Error('workspace vanished'), { code: 'not_found' }))
    const result = await executeJump(h.deps, { type: 'workspace', workspaceId: 'w-9' })
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'host_call_failed:not_found',
      message: '无法打开工作区：workspace vanished'
    })
    expect(result.steps[1]).toEqual({ step: 'workspace-open', ok: false, detail: 'workspace vanished' })
  })
})

describe('executeJump — bot_chat targets', () => {
  it('restores the window and opens the Bot chat with --focus semantics', async () => {
    const h = makeHarness()
    const target: JumpTarget = { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-42' }
    const result = await executeJump(h.deps, target)
    expect(result).toEqual({
      ok: true,
      target,
      steps: [
        { step: 'window-focus', ok: true },
        { step: 'open-bot-chat', ok: true }
      ]
    })
    expect(h.calls).toEqual([
      { name: 'focusWindow', args: [] },
      { name: 'openBotChat', args: ['chat-42', 'reviewer'] }
    ])
  })

  it('returns bot_chat_failed:<code> when the CLI fails', async () => {
    const h = makeHarness({ bot: 'fail' })
    const result = await executeJump(h.deps, { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-42' })
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'bot_chat_failed:chat_not_found',
      message: '无法打开 Bot 对话：chat missing'
    })
    expect(result.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'open-bot-chat', ok: false, detail: 'chat missing' }
    ])
  })

  it('falls back to bot_chat_failed for non-object errors', async () => {
    const h = makeHarness()
    h.failBot('boom')
    const result = await executeJump(h.deps, { type: 'bot_chat', bot: 'r', chatId: 'c' })
    expect(result.error).toEqual({
      code: 'bot_chat_failed:bot_chat_failed',
      message: '无法打开 Bot 对话：打开 Bot 对话失败。'
    })
  })
})

describe('executeJump — logging and safety', () => {
  it('never throws even when logging itself would throw', async () => {
    const h = makeHarness({ host: [] })
    const deps: JumpDeps = {
      ...h.deps,
      log: vi.fn(() => {
        throw new Error('logger exploded')
      })
    }
    h.failWindow(new Error('no window'))
    h.setHost('workspace.open', false)
    h.setHost('terminal.focus', false)
    const result = await executeJump(deps, { type: 'terminal', workspaceId: 'w', terminalId: 't' }).catch((error) => error)
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('host_unavailable')
  })
})

describe('executeJump — remote targets', () => {
  it('accepts optional environment on every jump target shape', () => {
    expect(isJumpTarget({ type: 'terminal', terminalId: 't1', environment: 'remote-a' })).toBe(true)
    expect(isJumpTarget({ type: 'workspace', workspaceId: 'w1', environment: 'remote-a' })).toBe(true)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'b', chatId: 'c', environment: 'remote-a' })).toBe(true)
    expect(isJumpTarget({ type: 'terminal', terminalId: 't1', environment: '' })).toBe(false)
    expect(isJumpTarget({ type: 'terminal', terminalId: 't1', environment: '  ' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'b', chatId: 'c', environment: 42 })).toBe(false)
    // Strict selector validation is reused (no whitespace, path separators or leading -).
    expect(isJumpTarget({ type: 'terminal', terminalId: 't1', environment: 'bad/path' })).toBe(false)
    expect(isJumpTarget({ type: 'terminal', terminalId: 't1', environment: 'bad path' })).toBe(false)
    expect(isJumpTarget({ type: 'terminal', terminalId: 't1', environment: '-flag' })).toBe(false)
    expect(isJumpTarget({ type: 'terminal', terminalId: 't1', environment: 'remote-a' })).toBe(true)
  })

  it('passes the environment selector through to openBotChat for remote bot chats', async () => {
    const h = makeHarness()
    const calls: { chatId: string; bot: string; environment?: string }[] = []
    const deps: JumpDeps = {
      ...h.deps,
      async openBotChat(chatId, bot, environment) {
        calls.push({ chatId, bot, ...(environment !== undefined ? { environment } : {}) })
      }
    }
    const target: JumpTarget = {
      type: 'bot_chat',
      bot: 'RemoteBot',
      chatId: 'chat-r',
      environment: 'remote-a'
    }
    const result = await executeJump(deps, target)
    expect(result.ok).toBe(true)
    expect(calls).toEqual([{ chatId: 'chat-r', bot: 'RemoteBot', environment: 'remote-a' }])
    // Remote Bot jumps never focus the local main window first.
    expect(h.calls).toEqual([])
    expect(result.steps).toEqual([{ step: 'open-bot-chat', ok: true }])
  })

  it('reports a readable remote Bot chat failure', async () => {
    const h = makeHarness({ bot: 'fail' })
    const result = await executeJump(h.deps, {
      type: 'bot_chat',
      bot: 'RemoteBot',
      chatId: 'chat-r',
      environment: 'remote-a'
    })
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'bot_chat_failed:chat_not_found',
      message: '无法打开远程 Bot 对话：chat missing'
    })
  })

  it('degrades gracefully with a readable hint for remote terminals instead of calling host focus', async () => {
    const h = makeHarness()
    const target: JumpTarget = {
      type: 'terminal',
      terminalId: 'term_remote',
      workspaceId: 'wt-remote',
      environment: 'remote-a'
    }
    const result = await executeJump(h.deps, target)
    expect(result.ok).toBe(false)
    expect(result.target).toEqual(target)
    expect(result.error?.code).toBe('remote_focus_unavailable')
    expect(result.error?.message).toContain('远程')
    expect(result.error?.message).toContain('remote-a')
    expect(result.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'remote-focus', ok: false, detail: '远程服务器「remote-a」的终端不支持从本机直接聚焦' }
    ])
    // Only the window restore ran; no local terminal.focus / workspace.open.
    expect(h.calls).toEqual([{ name: 'focusWindow', args: [] }])
  })

  it('degrades gracefully for remote workspace targets too', async () => {
    const h = makeHarness()
    const result = await executeJump(h.deps, {
      type: 'workspace',
      workspaceId: 'wt-remote',
      environment: 'remote-b'
    })
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('remote_focus_unavailable')
    expect(result.error?.message).toContain('remote-b')
    expect(result.error?.message).toContain('手动打开')
    expect(h.calls).toEqual([{ name: 'focusWindow', args: [] }])
  })
})

describe('executeJump — sanitized error codes', () => {
  it('strips ANSI/control characters and bounds error codes in bot_chat_failed', async () => {
    const h = makeHarness()
    h.failBot(Object.assign(new Error('chat failed'), { code: 'bad\u001b[31m\u0000\ncode: ' + 'x'.repeat(120) }))
    const result = await executeJump(h.deps, { type: 'bot_chat', bot: 'b', chatId: 'c' })
    expect(result.ok).toBe(false)
    expect(result.error?.code.startsWith('bot_chat_failed:')).toBe(true)
    expect(result.error?.code).not.toContain('\u001b')
    expect(result.error?.code).not.toContain('\u0000')
    expect(result.error?.code).not.toContain('\n')
    expect(result.error?.code.length).toBeLessThanOrEqual('bot_chat_failed:'.length + 80)
    expect(result.error?.code).toContain('bad')
  })

  it('strips ANSI/control characters in host_call_failed codes', async () => {
    const h = makeHarness()
    h.failHost(
      'terminal.focus',
      Object.assign(new Error('focus failed'), { code: 'host\u001b[1m\u0007error' })
    )
    const result = await executeJump(h.deps, { type: 'terminal', terminalId: 't1' })
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('host_call_failed:host error')
  })
})

function win(overrides: Partial<OrcaWindowInfo> = {}): OrcaWindowInfo {
  return {
    windowKey: 'win-1',
    kind: 'agent',
    title: 'Orca',
    focused: false,
    live: true,
    claims: [],
    view: { activeWorkspace: null },
    ...overrides
  }
}

interface WindowHarnessOptions {
  windows?: OrcaWindowInfo[]
  listWindowsError?: unknown
  focusWindowError?: unknown
  focusWindowByKeyError?: unknown
  openBotChatError?: unknown
  openBotWindowError?: unknown
  hasWorkspaceOpen?: boolean
  workspaceOpenError?: unknown
  includeListWindows?: boolean
  includeFocusWindowByKey?: boolean
  includeOpenBotWindow?: boolean
}

interface WindowHarness {
  deps: JumpDeps
  calls: { name: string; args: unknown[] }[]
  logs: string[]
}

function makeWindowHarness(options: WindowHarnessOptions = {}): WindowHarness {
  const calls: { name: string; args: unknown[] }[] = []
  const logs: string[] = []
  const deps: JumpDeps = {
    async focusWindow() {
      calls.push({ name: 'focusWindow', args: [] })
      if (options.focusWindowError) throw options.focusWindowError
    },
    hasHost(method) {
      return (options.hasWorkspaceOpen ?? false) && method === 'workspace.open'
    },
    callHost: (async (method: 'workspace.open' | 'terminal.focus', params: Record<string, unknown>) => {
      calls.push({ name: method, args: [params] })
      if (method === 'workspace.open' && options.workspaceOpenError) {
        throw options.workspaceOpenError
      }
      return { opened: true }
    }) as unknown as JumpHostMethod,
    async openBotChat(chatId, bot, environment) {
      calls.push({
        name: 'openBotChat',
        args: environment === undefined ? [chatId, bot] : [chatId, bot, environment]
      })
      if (options.openBotChatError) throw options.openBotChatError
    },
    log(message) {
      logs.push(message)
    }
  }
  if (options.includeListWindows ?? true) {
    deps.listWindows = async () => {
      calls.push({ name: 'listWindows', args: [] })
      if (options.listWindowsError) throw options.listWindowsError
      return options.windows ?? []
    }
  }
  if (options.includeFocusWindowByKey ?? true) {
    deps.focusWindowByKey = async (windowKey: string) => {
      calls.push({ name: 'focusWindowByKey', args: [windowKey] })
      if (options.focusWindowByKeyError) throw options.focusWindowByKeyError
    }
  }
  if (options.includeOpenBotWindow ?? true) {
    deps.openBotWindow = async (bot: string, host?: string) => {
      calls.push({ name: 'openBotWindow', args: host === undefined ? [bot] : [bot, host] })
      if (options.openBotWindowError) throw options.openBotWindowError
    }
  }
  return { deps, calls, logs }
}

function callNames(h: WindowHarness): string[] {
  return h.calls.map((call) => call.name)
}

describe('isJumpTarget — bot_chat optional ids and remote shapes (Issue #21)', () => {
  it('allows omitted chatId only for remote bot chats', () => {
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a' })).toBe(true)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'LocalBot' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'LocalBot', chatId: '   ' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', chatId: '' })).toBe(false)
  })

  it('accepts valid optional ids and rejects malformed ones', () => {
    expect(
      isJumpTarget({
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-1',
        environment: 'remote-a',
        botId: 'bot-1',
        environmentId: 'env-1',
        workspaceId: 'wt-1'
      })
    ).toBe(true)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', botId: '' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', botId: 'bad\nid' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', botId: 'x'.repeat(257) })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', botId: 42 })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', environmentId: '  ' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', environmentId: 'bad\u0000id' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', workspaceId: 'x'.repeat(513) })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a', workspaceId: null })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'bad\nbot', chatId: 'chat-1' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'LocalBot', chatId: 'chat-1', botId: '' })).toBe(false)
  })
})

describe('executeJump — remote Bot desktop window resolution (Issue #21)', () => {
  const baseTarget = {
    type: 'bot_chat' as const,
    bot: 'RemoteAlpha',
    chatId: 'chat-1',
    environment: 'remote-a',
    environmentId: 'env-a',
    botId: 'bot-1',
    workspaceId: 'wt-1'
  }

  it('never focuses the main window and focuses the matching live bot claim window', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'dead-win',
          kind: 'bot',
          focused: true,
          live: false,
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }]
        }),
        win({
          windowKey: 'other-host',
          kind: 'bot',
          focused: true,
          claims: [{ kind: 'bot', hostId: 'runtime:env-b', botId: 'bot-1' }]
        }),
        win({
          windowKey: 'win-b',
          kind: 'bot',
          focused: false,
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }]
        }),
        win({
          windowKey: 'win-a',
          kind: 'bot',
          focused: true,
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }]
        })
      ]
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'focusWindowByKey'])
    expect(h.calls[0].args).toEqual(['chat-1', 'RemoteAlpha', 'remote-a'])
    expect(h.calls[2].args).toEqual(['win-a'])
  })

  it('matches a remote bot claim by homeWorkspaceKey when botId is absent', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'bot-win',
          kind: 'bot',
          title: 'Other title',
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', homeWorkspaceKey: 'wt-1' }]
        })
      ]
    })
    const { botId: _botId, ...target } = baseTarget
    const result = await executeJump(h.deps, target)
    expect(result.ok).toBe(true)
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'focusWindowByKey'])
    expect(h.calls[2].args).toEqual(['bot-win'])
  })

  it('falls back to a bot-kind window title match including host-label suffix', async () => {
    const h = makeWindowHarness({
      windows: [
        win({ windowKey: 'wrong-kind', kind: 'agent', title: 'RemoteAlpha', claims: [{ kind: 'bot', hostId: 'runtime:env-a' }] }),
        win({
          windowKey: 'title-win',
          kind: 'bot',
          title: '  remotealpha   (server-a) ',
          claims: [{ kind: 'bot', hostId: 'runtime:env-a' }]
        })
      ]
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(h.calls[2].args).toEqual(['title-win'])
  })

  it('accepts any runtime:* bot claim for the title fallback when environmentId is missing', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'title-win',
          kind: 'bot',
          title: 'RemoteAlpha',
          claims: [{ kind: 'bot', hostId: 'runtime:env-9' }]
        })
      ]
    })
    const result = await executeJump(h.deps, {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      environment: 'remote-a'
    })
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([{ step: 'focus-bot-window', ok: true }])
    expect(callNames(h)).toEqual(['listWindows', 'focusWindowByKey'])
    expect(h.calls[1].args).toEqual(['title-win'])
  })

  it('focuses main when its activeWorkspace exactly matches the remote workspace', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'main',
          kind: 'main',
          claims: [],
          view: {
            activeWorkspace: { hostId: 'runtime:env-a', workspaceKey: 'wt-1' }
          }
        })
      ]
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toMatchObject([
      { step: 'open-bot-chat', ok: true },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(h.calls.filter((call) => call.name === 'focusWindowByKey')[0].args).toEqual(['main'])
    expect(callNames(h)).not.toContain('openBotWindow')
  })

  it('opens a new window when main shows a different workspace or host', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'main',
          kind: 'main',
          view: {
            activeWorkspace: { hostId: 'runtime:env-a', workspaceKey: 'wt-other' }
          }
        })
      ]
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps[result.steps.length - 1]).toEqual({ step: 'open-bot-window', ok: true })
    expect(callNames(h)).toContain('openBotWindow')
    expect(h.calls.find((call) => call.name === 'openBotWindow')?.args).toEqual([
      'bot-1',
      'runtime:env-a'
    ])
  })

  it('opens a new Bot window when no desktop window matches', async () => {
    const h = makeWindowHarness({ windows: [] })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'open-bot-window', ok: true }
    ])
    expect(h.calls.find((call) => call.name === 'openBotWindow')?.args).toEqual([
      'bot-1',
      'runtime:env-a'
    ])

    const noIds = makeWindowHarness({ windows: [] })
    const fallbackResult = await executeJump(noIds.deps, {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      environment: 'remote-a'
    })
    expect(fallbackResult.ok).toBe(true)
    expect(fallbackResult.steps).toEqual([{ step: 'open-bot-window', ok: true }])
    expect(noIds.calls.find((call) => call.name === 'openBotWindow')?.args).toEqual([
      'RemoteAlpha',
      'remote-a'
    ])
    expect(noIds.calls.some((call) => call.name === 'openBotChat')).toBe(false)
  })

  it('ignores live:false claim windows and falls back to opening a window', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'dead-win',
          kind: 'bot',
          live: false,
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }]
        })
      ]
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => `${step.step}:${step.ok}`)).toEqual([
      'open-bot-chat:true',
      'open-bot-window:true'
    ])
    expect(callNames(h)).not.toContain('focusWindowByKey')
  })

  it('continues to window resolution when openBotChat fails', async () => {
    const h = makeWindowHarness({
      openBotChatError: Object.assign(new Error('chat offline'), { code: 'chat_not_found' }),
      windows: [
        win({
          windowKey: 'bot-win',
          kind: 'bot',
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }]
        })
      ]
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: false, detail: 'chat offline' },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(h.logs.join('\n')).toContain('openBotChat 失败：chat_not_found')
  })

  it('classifies openBotWindow failures with sanitized error codes', async () => {
    const h = makeWindowHarness({
      windows: [],
      openBotWindowError: Object.assign(new Error('window open denied'), {
        code: 'bad\u001b[31m\u0000code: ' + 'x'.repeat(120)
      })
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(false)
    expect(result.error?.code.startsWith('remote_bot_window_failed:')).toBe(true)
    expect(result.error?.code).not.toContain('\u001b')
    expect(result.error?.code).not.toContain('\u0000')
    expect(result.error?.code.length).toBeLessThanOrEqual(
      'remote_bot_window_failed:'.length + 80
    )
    expect(result.error?.message).toBe('无法打开远程 Bot 窗口：window open denied')
    expect(result.steps[result.steps.length - 1]).toEqual({
      step: 'open-bot-window',
      ok: false,
      detail: 'window open denied'
    })

    const nonObject = makeWindowHarness({ windows: [], openBotWindowError: 'boom' })
    const failed = await executeJump(nonObject.deps, baseTarget)
    expect(failed.error?.code).toBe('remote_bot_window_failed:window_open_failed')
    expect(failed.error?.message).toBe('无法打开远程 Bot 窗口：打开 Bot 窗口失败。')
  })

  it('logs listWindows failures and continues to openBotWindow', async () => {
    const h = makeWindowHarness({
      windows: [],
      listWindowsError: Object.assign(new Error('list failed'), { code: 'cli_failed' })
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'openBotWindow'])
    expect(h.logs.join('\n')).toContain('列出 Orca 窗口失败：cli_failed')
  })

  it('continues to openBotWindow when focusing a matched window throws', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'bot-win',
          kind: 'bot',
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }]
        })
      ],
      focusWindowByKeyError: Object.assign(new Error('focus denied'), { code: 'window_focus_failed' })
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => `${step.step}:${step.ok}`)).toEqual([
      'open-bot-chat:true',
      'focus-bot-window:false',
      'open-bot-window:true'
    ])
    expect(h.logs.join('\n')).toContain('聚焦 Bot 窗口失败：window_focus_failed')
  })

  it('keeps legacy error semantics when only focusWindow/openBotChat are supplied', async () => {
    const h = makeWindowHarness({
      includeListWindows: false,
      includeFocusWindowByKey: false,
      includeOpenBotWindow: false,
      openBotChatError: Object.assign(new Error('chat missing'), { code: 'chat_not_found' })
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'bot_chat_failed:chat_not_found',
      message: '无法打开远程 Bot 对话：chat missing'
    })
    expect(callNames(h)).toEqual(['openBotChat'])
  })
})

describe('executeJump — remote Bot main-window workspace.open (Issue #51)', () => {
  const baseTarget = {
    type: 'bot_chat' as const,
    bot: 'RemoteAlpha',
    chatId: 'chat-1',
    environment: 'remote-a',
    environmentId: 'env-a',
    botId: 'bot-1',
    workspaceId: 'folder:wt-1'
  }

  it('focuses the main window and opens the remote Bot workspace there without a new window', async () => {
    const h = makeWindowHarness({ windows: [], hasWorkspaceOpen: true })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'window-focus', ok: true },
      { step: 'workspace-open', ok: true }
    ])
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'focusWindow', 'workspace.open'])
    expect(h.calls.find((call) => call.name === 'workspace.open')?.args).toEqual([
      { workspaceId: 'folder:wt-1' }
    ])
    expect(callNames(h)).not.toContain('openBotWindow')
  })

  it('skips workspace.open and falls back to a new window when the host lacks the method', async () => {
    const h = makeWindowHarness({ windows: [], hasWorkspaceOpen: false })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => `${step.step}:${step.ok}`)).toEqual([
      'open-bot-chat:true',
      'open-bot-window:true'
    ])
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'openBotWindow'])
    expect(callNames(h)).not.toContain('focusWindow')
    expect(callNames(h)).not.toContain('workspace.open')
  })

  it('falls back to a new window when workspace.open fails', async () => {
    const h = makeWindowHarness({
      windows: [],
      hasWorkspaceOpen: true,
      workspaceOpenError: Object.assign(new Error('remote server offline'), {
        code: 'workspace_not_found'
      })
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'window-focus', ok: true },
      { step: 'workspace-open', ok: false, detail: 'remote server offline' },
      { step: 'open-bot-window', ok: true }
    ])
    expect(callNames(h)).toContain('openBotWindow')
    expect(h.calls.find((call) => call.name === 'openBotWindow')?.args).toEqual([
      'bot-1',
      'runtime:env-a'
    ])
    expect(h.logs.join('\n')).toContain('workspace.open 失败：workspace_not_found')
  })

  it('still calls workspace.open when focusing the main window fails', async () => {
    const h = makeWindowHarness({
      windows: [],
      hasWorkspaceOpen: true,
      focusWindowError: Object.assign(new Error('focus denied'), { code: 'window_focus_failed' })
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'window-focus', ok: false, detail: 'focus denied' },
      { step: 'workspace-open', ok: true }
    ])
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'focusWindow', 'workspace.open'])
    expect(callNames(h)).not.toContain('openBotWindow')
    expect(h.logs.join('\n')).toContain('window focus 失败：window_focus_failed')
  })

  it('skips workspace.open and falls back to a new window when the target has no workspaceId', async () => {
    const h = makeWindowHarness({ windows: [], hasWorkspaceOpen: true })
    const { workspaceId: _workspaceId, ...target } = baseTarget
    const result = await executeJump(h.deps, target)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => `${step.step}:${step.ok}`)).toEqual([
      'open-bot-chat:true',
      'open-bot-window:true'
    ])
    expect(callNames(h)).not.toContain('focusWindow')
    expect(callNames(h)).not.toContain('workspace.open')
  })

  it('does not focus main or call workspace.open when a live Bot window already matches', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'bot-win',
          kind: 'bot',
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }]
        })
      ],
      hasWorkspaceOpen: true
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'focusWindowByKey'])
    expect(callNames(h)).not.toContain('focusWindow')
    expect(callNames(h)).not.toContain('workspace.open')
  })

  it('focuses main by window key without calling workspace.open when main already shows the remote workspace', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'main',
          kind: 'main',
          view: {
            activeWorkspace: { hostId: 'runtime:env-a', workspaceKey: 'folder:wt-1' }
          }
        })
      ],
      hasWorkspaceOpen: true
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toMatchObject([
      { step: 'open-bot-chat', ok: true },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'focusWindowByKey'])
    expect(callNames(h)).not.toContain('focusWindow')
    expect(callNames(h)).not.toContain('workspace.open')
    expect(callNames(h)).not.toContain('openBotWindow')
  })

  it('falls back to a new window when both focusWindow and workspace.open fail', async () => {
    const h = makeWindowHarness({
      windows: [],
      hasWorkspaceOpen: true,
      focusWindowError: Object.assign(new Error('focus denied'), { code: 'window_focus_failed' }),
      workspaceOpenError: Object.assign(new Error('remote server offline'), {
        code: 'workspace_not_found'
      })
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'window-focus', ok: false, detail: 'focus denied' },
      { step: 'workspace-open', ok: false, detail: 'remote server offline' },
      { step: 'open-bot-window', ok: true }
    ])
    expect(callNames(h)).toEqual([
      'openBotChat',
      'listWindows',
      'focusWindow',
      'workspace.open',
      'openBotWindow'
    ])
    expect(h.calls.find((call) => call.name === 'openBotWindow')?.args).toEqual([
      'bot-1',
      'runtime:env-a'
    ])
  })

  it('opens the remote Bot workspace in the main window when openBotChat fails', async () => {
    const h = makeWindowHarness({
      windows: [],
      hasWorkspaceOpen: true,
      openBotChatError: Object.assign(new Error('chat offline'), { code: 'chat_not_found' })
    })
    const result = await executeJump(h.deps, baseTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: false, detail: 'chat offline' },
      { step: 'window-focus', ok: true },
      { step: 'workspace-open', ok: true }
    ])
    expect(callNames(h)).toEqual(['openBotChat', 'listWindows', 'focusWindow', 'workspace.open'])
    expect(callNames(h)).not.toContain('openBotWindow')
  })

  it('localizes workspace.open fallback failure detail in en / ko / ja', async () => {
    for (const [language, expected] of [
      ['en', 'Orca timed out responding; please retry.'],
      ['ko', 'Orca 응답 시간이 초과되었습니다. 다시 시도하세요.'],
      ['ja', 'Orca の応答がタイムアウトしました。再試行してください。']
    ] as const) {
      const h = makeWindowHarness({
        windows: [],
        hasWorkspaceOpen: true,
        workspaceOpenError: Object.assign(new Error(''), { code: 'timeout' })
      })
      const result = await executeJump(h.deps, baseTarget, language)
      expect(result.ok, language).toBe(true)
      expect(result.steps[2], language).toEqual({
        step: 'workspace-open',
        ok: false,
        detail: expected
      })
      expect(result.steps[3], language).toEqual({ step: 'open-bot-window', ok: true })
    }
  })
})

describe('executeJump — local Bot side windows (Issue #21)', () => {
  const localTarget = {
    type: 'bot_chat' as const,
    bot: 'LocalBot',
    chatId: 'chat-local',
    botId: 'bot-local',
    workspaceId: 'wt-local'
  }

  it('focuses a matching local side window instead of focusing main', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'local-bot-win',
          kind: 'bot',
          title: 'LocalBot',
          claims: [{ kind: 'bot', hostId: 'local', botId: 'bot-local' }]
        })
      ]
    })
    const result = await executeJump(h.deps, localTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'focus-bot-window', ok: true },
      { step: 'open-bot-chat', ok: true }
    ])
    expect(callNames(h)).toEqual(['listWindows', 'focusWindowByKey', 'openBotChat'])
    expect(h.calls[1].args).toEqual(['local-bot-win'])
    expect(h.calls[2].args).toEqual(['chat-local', 'LocalBot'])
  })

  it('matches local side windows by workspaceId or host-suffixed title', async () => {
    const byWorkspace = makeWindowHarness({
      windows: [
        win({
          windowKey: 'ws-win',
          kind: 'bot',
          title: 'Unrelated',
          claims: [{ kind: 'bot', hostId: 'local', homeWorkspaceKey: 'wt-local' }]
        })
      ]
    })
    const workspaceResult = await executeJump(byWorkspace.deps, { ...localTarget, botId: undefined })
    expect(workspaceResult.ok).toBe(true)
    expect(callNames(byWorkspace)).toEqual(['listWindows', 'focusWindowByKey', 'openBotChat'])
    expect(byWorkspace.calls[1].args).toEqual(['ws-win'])

    const byTitle = makeWindowHarness({
      windows: [
        win({
          windowKey: 'title-win',
          kind: 'bot',
          title: 'LocalBot (server-a)',
          claims: [{ kind: 'bot', hostId: 'local' }]
        })
      ]
    })
    const titleResult = await executeJump(byTitle.deps, {
      type: 'bot_chat',
      bot: 'LocalBot',
      chatId: 'chat-local'
    })
    expect(titleResult.ok).toBe(true)
    expect(byTitle.calls[1].args).toEqual(['title-win'])
  })

  it('ignores the main window, dead windows and remote-host claims', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'main',
          kind: 'main',
          claims: [{ kind: 'bot', hostId: 'local', botId: 'bot-local' }]
        }),
        win({
          windowKey: 'dead-win',
          kind: 'bot',
          live: false,
          claims: [{ kind: 'bot', hostId: 'local', botId: 'bot-local' }]
        }),
        win({
          windowKey: 'remote-win',
          kind: 'bot',
          claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-local' }]
        })
      ]
    })
    const result = await executeJump(h.deps, localTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'open-bot-chat', ok: true }
    ])
    expect(callNames(h)).toEqual(['listWindows', 'focusWindow', 'openBotChat'])
  })

  it('falls back to the main-window flow when focusing the side window fails', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'local-bot-win',
          kind: 'bot',
          claims: [{ kind: 'bot', hostId: 'local', botId: 'bot-local' }]
        })
      ],
      focusWindowByKeyError: Object.assign(new Error('denied'), { code: 'window_focus_failed' })
    })
    const result = await executeJump(h.deps, localTarget)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => `${step.step}:${step.ok}`)).toEqual([
      'focus-bot-window:false',
      'window-focus:true',
      'open-bot-chat:true'
    ])
    expect(callNames(h)).toEqual(['listWindows', 'focusWindowByKey', 'focusWindow', 'openBotChat'])
  })

  it('returns bot_chat_failed when openBotChat fails after focusing the side window', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'local-bot-win',
          kind: 'bot',
          claims: [{ kind: 'bot', hostId: 'local', botId: 'bot-local' }]
        })
      ],
      openBotChatError: Object.assign(new Error('chat missing'), { code: 'chat_not_found' })
    })
    const result = await executeJump(h.deps, localTarget)
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'bot_chat_failed:chat_not_found',
      message: '无法打开 Bot 对话：chat missing'
    })
    expect(result.steps).toEqual([
      { step: 'focus-bot-window', ok: true },
      { step: 'open-bot-chat', ok: false, detail: 'chat missing' }
    ])
    expect(callNames(h)).not.toContain('focusWindow')
  })

  it('falls back to the legacy main-window flow when listWindows fails', async () => {
    const h = makeWindowHarness({
      listWindowsError: Object.assign(new Error('list failed'), { code: 'cli_failed' })
    })
    const result = await executeJump(h.deps, localTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'open-bot-chat', ok: true }
    ])
    expect(callNames(h)).toEqual(['listWindows', 'focusWindow', 'openBotChat'])
  })
})

describe('round 2 remote Bot jump hardening (Issue #21)', () => {
  const remoteTarget = {
    type: 'bot_chat' as const,
    bot: 'RemoteAlpha',
    chatId: 'chat-1',
    environment: 'remote-a',
    environmentId: 'env-a',
    botId: 'bot-1',
    workspaceId: 'wt-1'
  }

  it('rejects flag-like chat ids for local and remote targets', () => {
    expect(isJumpTarget({ type: 'bot_chat', bot: 'LocalBot', chatId: '-flag' })).toBe(false)
    expect(isJumpTarget({ type: 'bot_chat', bot: 'LocalBot', chatId: '  -flag' })).toBe(false)
    expect(
      isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', chatId: '-flag', environment: 'remote-a' })
    ).toBe(false)
    expect(
      isJumpTarget({ type: 'bot_chat', bot: 'RemoteAlpha', chatId: 'chat-1', environment: 'remote-a' })
    ).toBe(true)
  })

  it('ignores local claims when a remote target has no environmentId', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'local-claim-win',
          kind: 'bot',
          focused: true,
          claims: [
            { kind: 'bot', hostId: 'local', botId: 'bot-1', homeWorkspaceKey: 'wt-1' }
          ]
        })
      ]
    })
    const { environmentId: _environmentId, ...target } = remoteTarget
    const result = await executeJump(h.deps, target)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => `${step.step}:${step.ok}`)).toEqual([
      'open-bot-chat:true',
      'open-bot-window:true'
    ])
    expect(h.calls.some((call) => call.name === 'focusWindowByKey')).toBe(false)
    expect(h.calls.find((call) => call.name === 'openBotWindow')?.args).toEqual([
      'bot-1',
      'remote-a'
    ])
  })

  it('still accepts a runtime claim without environmentId when botId/workspaceId matches', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'runtime-win',
          kind: 'bot',
          claims: [{ kind: 'bot', hostId: 'runtime:env-other', botId: 'bot-1' }]
        })
      ]
    })
    const { environmentId: _environmentId, ...target } = remoteTarget
    const result = await executeJump(h.deps, target)
    expect(result.ok).toBe(true)
    expect(result.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(h.calls.find((call) => call.name === 'focusWindowByKey')?.args).toEqual(['runtime-win'])
  })

  it('ignores a live:false main window when matching activeWorkspace', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'main',
          kind: 'main',
          live: false,
          focused: true,
          view: {
            activeWorkspace: { hostId: 'runtime:env-a', workspaceKey: 'wt-1' }
          }
        })
      ]
    })
    const result = await executeJump(h.deps, remoteTarget)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => `${step.step}:${step.ok}`)).toEqual([
      'open-bot-chat:true',
      'open-bot-window:true'
    ])
    expect(h.calls.some((call) => call.name === 'focusWindowByKey')).toBe(false)
    expect(h.calls.find((call) => call.name === 'openBotWindow')?.args).toEqual([
      'bot-1',
      'runtime:env-a'
    ])
  })

  it('still matches a live main window when another dead main entry exists', async () => {
    const h = makeWindowHarness({
      windows: [
        win({
          windowKey: 'main',
          kind: 'main',
          live: false,
          view: { activeWorkspace: null }
        }),
        win({
          windowKey: 'main',
          kind: 'main',
          live: true,
          view: {
            activeWorkspace: { hostId: 'runtime:env-a', workspaceKey: 'wt-1' }
          }
        })
      ]
    })
    const result = await executeJump(h.deps, remoteTarget)
    expect(result.ok).toBe(true)
    expect(result.steps).toMatchObject([
      { step: 'open-bot-chat', ok: true },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(h.calls.find((call) => call.name === 'focusWindowByKey')?.args).toEqual(['main'])
    expect(h.calls.some((call) => call.name === 'openBotWindow')).toBe(false)
  })
})

describe('executeJump localization (en / zh-CN / ko / ja)', () => {
  it('localizes invalid targets and host failure descriptions in all four languages', async () => {
    const h = makeHarness()
    for (const [language, expected] of [
      ['en', 'Jump target is invalid: missing terminal, workspace or Bot chat information.'],
      ['zh-CN', '跳转目标无效，缺少终端、工作区或 Bot 会话信息。'],
      ['ko', '점프 대상이 유효하지 않습니다. 터미널, 작업 공간 또는 Bot 대화 정보가 없습니다.'],
      ['ja', 'ジャンプ先が無効です：ターミナル、ワークスペース、Bot チャットの情報がありません。']
    ] as const) {
      const result = await executeJump(h.deps, { type: 'nope' } as unknown as JumpTarget, language)
      expect(result.error?.message, language).toBe(expected)
    }
    expect(describeHostFailure('not_permitted', 'en')).toBe(
      'Orca does not allow this plugin to perform this jump.'
    )
    expect(describeHostFailure('capability_denied', 'ko')).toContain('workspace:write')
    expect(describeHostFailure('timeout', 'ja')).toContain('タイムアウト')
    expect(describeHostFailure('unknown_method', 'en')).toContain('does not support')
  })

  it('localizes terminal/workspace step details and messages without losing raw host diagnostics', async () => {
    const h = makeHarness()
    h.failHost('terminal.focus', Object.assign(new Error(''), { code: 'timeout' }))
    const result = await executeJump(h.deps, { type: 'terminal', terminalId: 't' }, 'en')
    expect(result.ok).toBe(false)
    expect(result.steps[1]).toEqual({
      step: 'terminal-focus',
      ok: false,
      detail: 'Orca timed out responding; please retry.'
    })
    expect(result.error).toEqual({
      code: 'host_call_failed:timeout',
      message: 'Could not focus the terminal: Orca timed out responding; please retry.'
    })

    // Terminal failures with a workspace fall back with a localized step detail.
    const fallback = makeHarness()
    fallback.failHost('terminal.focus', Object.assign(new Error(''), { code: 'timeout' }))
    const fallbackResult = await executeJump(
      fallback.deps,
      { type: 'terminal', workspaceId: 'w', terminalId: 't' },
      'en'
    )
    expect(fallbackResult.ok).toBe(true)
    expect(fallbackResult.steps[2]).toEqual({
      step: 'workspace-open',
      ok: true,
      detail: 'Fell back to opening the workspace'
    })

    const raw = makeHarness()
    raw.failHost('workspace.open', Object.assign(new Error('raw host detail'), { code: 'action_failed' }))
    const rawResult = await executeJump(raw.deps, { type: 'workspace', workspaceId: 'w' }, 'en')
    expect(rawResult.steps[1].detail).toBe('raw host detail')
    expect(rawResult.error?.message).toBe('Could not open the workspace: raw host detail')
  })

  it('uses the localized CLI error template for bot chat failures', async () => {
    const { OrcaCliError } = await import('../src/cli')
    const h = makeHarness({ bot: 'fail' })
    h.failBot(new OrcaCliError('invalid_chat', '会话 id 为空。', 'cli.error.invalidChat'))
    const result = await executeJump(h.deps, { type: 'bot_chat', bot: 'reviewer', chatId: 'c' }, 'en')
    expect(result.error).toEqual({
      code: 'bot_chat_failed:invalid_chat',
      message: 'Could not open the Bot chat: The chat id is empty.'
    })
    expect(result.steps[1].detail).toBe('The chat id is empty.')
  })
})
