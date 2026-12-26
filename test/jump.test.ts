import { describe, expect, it, vi } from 'vitest'
import { executeJump, isJumpTarget, type JumpDeps, type JumpHostMethod } from '../src/jump'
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
    expect(h.calls).toEqual([{ name: 'focusWindow', args: [] }])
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
