import { describe, expect, it } from 'vitest'
import {
  OrcaCli,
  OrcaCliError,
  buildCmdCommandLine,
  createOrcaCli,
  formatCliError,
  localizeCliError,
  isNeedsYou,
  normalizeItemStatus,
  quoteCmdArgument,
  resolveOrcaCommand,
  sanitizeCliText,
  type ExecFileOptions,
  type ExecImpl,
  type ExecResult
} from '../src/cli'

function fakeExec(stdout: unknown, options: { code?: number; stderr?: string } = {}): { exec: ExecImpl; calls: { file: string; args: string[]; options: ExecFileOptions }[] } {
  const calls: { file: string; args: string[]; options: ExecFileOptions }[] = []
  const text = typeof stdout === 'string' ? stdout : JSON.stringify(stdout)
  const exec: ExecImpl = async (file, args, opts) => {
    calls.push({ file, args, options: opts })
    return { stdout: text, stderr: options.stderr ?? '', code: options.code ?? 0 }
  }
  return { exec, calls }
}

function rejectingExec(error: unknown): ExecImpl {
  return async () => {
    throw error
  }
}

const WIN_ENV = { ComSpec: 'C:\\Windows\\System32\\cmd.exe', SystemRoot: 'C:\\Windows' }

function makeCli(exec: ExecImpl, extra: Partial<ConstructorParameters<typeof OrcaCli>[0]> = {}): OrcaCli {
  return new OrcaCli({
    command: { command: 'C:\\Apps\\Orca\\resources\\bin\\orca.exe', kind: 'exe' },
    platform: 'win32',
    env: WIN_ENV,
    exec,
    ...extra
  })
}

describe('resolveOrcaCommand', () => {
  it('prefers ORCA_CLI_COMMAND', () => {
    const resolved = resolveOrcaCommand({
      env: { ORCA_CLI_COMMAND: ' /custom/orca ' },
      platform: 'linux',
      which: () => {
        throw new Error('which should not be called')
      }
    })
    expect(resolved).toEqual({ command: '/custom/orca', kind: 'exe' })
  })

  it('maps a Windows Orca.exe app path to resources\\bin\\orca.exe', () => {
    const bundled = 'C:\\Apps\\Orca\\resources\\bin\\orca.exe'
    const resolved = resolveOrcaCommand({
      platform: 'win32',
      env: {},
      execPath: 'C:\\Apps\\Orca\\Orca.exe',
      exists: (path) => path === bundled,
      which: () => null
    })
    expect(resolved).toEqual({ command: bundled, kind: 'exe' })
  })

  it('maps a which() hit on the desktop Orca.exe to the bundled CLI', () => {
    const bundled = 'C:\\Apps\\Orca\\resources\\bin\\orca.exe'
    const resolved = resolveOrcaCommand({
      platform: 'win32',
      env: {},
      execPath: 'C:\\Windows\\explorer.exe',
      exists: (path) => path === bundled,
      which: (name) => (name === 'orca.exe' ? 'C:\\Apps\\Orca\\Orca.exe' : null)
    })
    expect(resolved.command).toBe(bundled)
  })

  it('does not rewrite Orca.exe when no bundled CLI exists', () => {
    const resolved = resolveOrcaCommand({
      platform: 'win32',
      env: {},
      execPath: 'C:\\Windows\\explorer.exe',
      exists: () => false,
      which: (name) => (name === 'orca.exe' ? 'C:\\Apps\\Orca\\Orca.exe' : null)
    })
    expect(resolved.command).toBe('C:\\Apps\\Orca\\Orca.exe')
  })

  it('detects a .cmd shim on Windows', () => {
    const resolved = resolveOrcaCommand({
      platform: 'win32',
      env: {},
      execPath: 'C:\\Windows\\explorer.exe',
      exists: () => false,
      which: (name) => (name === 'orca.cmd' ? 'C:\\npm\\orca.cmd' : null)
    })
    expect(resolved).toEqual({ command: 'C:\\npm\\orca.cmd', kind: 'cmd' })
  })

  it('falls back to LOCALAPPDATA on Windows', () => {
    const fallback = 'D:\\Users\\me\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.exe'
    const resolved = resolveOrcaCommand({
      platform: 'win32',
      env: { LOCALAPPDATA: 'D:\\Users\\me\\AppData\\Local' },
      execPath: 'C:\\Windows\\explorer.exe',
      exists: (path) => path === fallback,
      which: () => null
    })
    expect(resolved.command).toBe(fallback)
  })

  it('uses orca on macOS/Linux and throws cli_not_found when missing', () => {
    expect(
      resolveOrcaCommand({ platform: 'darwin', env: {}, which: (name) => (name === 'orca' ? '/usr/local/bin/orca' : null), exists: () => false })
    ).toEqual({ command: '/usr/local/bin/orca', kind: 'exe' })

    try {
      resolveOrcaCommand({ platform: 'linux', env: {}, which: () => null, exists: () => false })
      expect.unreachable('should throw')
    } catch (error) {
      expect(error).toBeInstanceOf(OrcaCliError)
      expect((error as OrcaCliError).code).toBe('cli_not_found')
    }
  })
})

describe('CLI argument escaping', () => {
  it('escapes % for unquoted cmd tokens', () => {
    expect(quoteCmdArgument('100%')).toBe('100^%')
    expect(quoteCmdArgument('plain-name_1.2')).toBe('plain-name_1.2')
  })

  it('quotes tokens with shell metacharacters and strips % inside quotes', () => {
    expect(quoteCmdArgument('a b')).toBe('"a b"')
    expect(quoteCmdArgument('bot & calc')).toBe('"bot & calc"')
    expect(quoteCmdArgument('x|y')).toBe('"x|y"')
    expect(quoteCmdArgument('50% done')).toBe('"50 done"')
    expect(quoteCmdArgument('say "hi"')).toBe('"say ""hi"""')
    expect(quoteCmdArgument('pipe^caret')).toBe('"pipe^caret"')
    expect(quoteCmdArgument('C:\\dir\\')).toBe('C:\\dir\\')
    expect(quoteCmdArgument('C:\\dir with space\\')).toBe('"C:\\dir with space\\\\"')
    expect(quoteCmdArgument('line1\r\nline2\u0000')).toBe('line1line2')
  })

  it('builds a fully quoted cmd line wrapped for /s', () => {
    expect(buildCmdCommandLine('C:\\npm\\orca.cmd', ['bot', 'item', 'list', '--bot', 'my bot & calc', '--json'])).toBe(
      '"C:\\npm\\orca.cmd bot item list --bot "my bot & calc" --json"'
    )
  })

  it('sanitizes ANSI escapes and control characters in CLI text', () => {
    const cleaned = sanitizeCliText('\u001b[31mError:\u001b[0m bad\nline\tvalue\u0007')
    expect(cleaned).toBe('Error: bad line value')
    const long = sanitizeCliText('a'.repeat(400), 20)
    expect(long.endsWith('…')).toBe(true)
    expect(long.length).toBe(21)
  })
})

describe('OrcaCli execution safety', () => {
  it('spawns directly without a shell for .exe commands', async () => {
    const { exec, calls } = fakeExec({ id: '1', ok: true, result: { bots: [] } })
    const cli = makeCli(exec)
    await cli.listBots()
    expect(calls).toHaveLength(1)
    expect(calls[0].file).toBe('C:\\Apps\\Orca\\resources\\bin\\orca.exe')
    expect(calls[0].args).toEqual(['bot', 'list', '--json'])
    expect(calls[0].options).toMatchObject({ shell: false, windowsHide: true, windowsVerbatimArguments: false })
    expect(calls[0].options.timeout).toBeGreaterThan(0)
    expect(calls[0].options.maxBuffer).toBeGreaterThan(0)
  })

  it('runs .cmd shims through cmd.exe /d /s /c with every argument quoted', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { items: [], botId: 'b', botName: 'b', counts: {} } })
    const cli = makeCli(exec, { command: { command: 'C:\\npm\\orca.cmd', kind: 'cmd' }, env: WIN_ENV })
    await cli.listItems('my bot & calc')
    const call = calls[0]
    expect(call.file).toBe('C:\\Windows\\System32\\cmd.exe')
    expect(call.args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
    expect(call.args).toHaveLength(4)
    expect(call.options.windowsVerbatimArguments).toBe(true)
    expect(call.options.shell).toBe(false)
    const line = call.args[3]
    expect(line.startsWith('"')).toBe(true)
    expect(line.endsWith('"')).toBe(true)
    expect(line).toContain('"my bot & calc"')
    expect(line).toContain('--bot')
    expect(line).toContain('--limit 50 --json')
  })

  it('runs .js commands with the current Node executable', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { bots: [] } })
    const cli = makeCli(exec, { command: { command: 'C:\\dev\\orca-cli.js', kind: 'js' } })
    await cli.listBots()
    expect(calls[0].file).toBe(process.execPath)
    expect(calls[0].args).toEqual(['C:\\dev\\orca-cli.js', 'bot', 'list', '--json'])
  })

  it('classifies CLI failures: timeout, output cap, ENOENT, non-zero exit, bad output, envelope error', async () => {
    await expect(makeCli(rejectingExec(Object.assign(new Error('killed'), { killed: true, signal: 'SIGTERM' }))).listBots()).rejects.toMatchObject({ code: 'cli_timeout' })
    await expect(makeCli(rejectingExec(Object.assign(new Error('big'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }))).listBots()).rejects.toMatchObject({ code: 'cli_output_too_large' })
    await expect(makeCli(rejectingExec(Object.assign(new Error('missing'), { code: 'ENOENT' }))).listBots()).rejects.toMatchObject({ code: 'cli_not_found' })
    await expect(makeCli(fakeExec('', { code: 2, stderr: 'boom' }).exec).listBots()).rejects.toMatchObject({ code: 'cli_failed' })
    await expect(makeCli(fakeExec('not json').exec).listBots()).rejects.toMatchObject({ code: 'cli_bad_output' })
    await expect(
      makeCli(fakeExec({ id: '1', ok: false, error: { code: 'not_authenticated', message: '需要登录' } }).exec).listBots()
    ).rejects.toMatchObject({ code: 'not_authenticated', message: '需要登录' })
    await expect(makeCli(fakeExec({ ok: true, result: { bots: 'nope' } }).exec).listBots()).rejects.toMatchObject({ code: 'cli_bad_output' })
  })

  it('accounts for injected kill flags on the rejection object', async () => {
    // A killed child may surface only `code: null` and a signal string.
    await expect(
      makeCli(rejectingExec(Object.assign(new Error('killed'), { signal: 'SIGTERM' }))).listBots()
    ).rejects.toMatchObject({ code: 'cli_timeout' })
  })

  it('rejects empty bot names before spawning anything', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: {} })
    const cli = makeCli(exec)
    await expect(cli.listItems('   ')).rejects.toMatchObject({ code: 'invalid_bot' })
    await expect(cli.listChats('')).rejects.toMatchObject({ code: 'invalid_bot' })
    await expect(cli.openBotChat('  ', 'bot')).rejects.toMatchObject({ code: 'invalid_chat' })
    await expect(cli.openBotChat('chat-1', '')).rejects.toMatchObject({ code: 'invalid_bot' })
    expect(calls).toHaveLength(0)
  })
})

describe('OrcaCli parsing', () => {
  it('parses `orca bot list --json`', async () => {
    const { exec } = fakeExec({
      id: 'x',
      ok: true,
      result: {
        bots: [
          { id: 'b1', name: 'reviewer', agent: 'claude', paused: false, linked: true, specialty: 'review', chats: { count: 2, home: 'h1' } },
          { id: 'b4', name: 'remote-bot', agent: 'claude', paused: false, server: { name: 'prod', on: 'https://orca.example.com' } },
          { id: 'b5', name: 'null-server', agent: 'codex', paused: false, server: null },
          { id: 'b2', name: 'paused-bot', agent: 'codex', paused: true },
          { id: 'b3', name: '  spaced  ', agent: 42 },
          { id: 'bad' }
        ]
      }
    })
    const bots = await makeCli(exec).listBots()
    expect(bots).toEqual([
      { id: 'b1', name: 'reviewer', agent: 'claude', paused: false, remote: false },
      { id: 'b4', name: 'remote-bot', agent: 'claude', paused: false, remote: true },
      { id: 'b5', name: 'null-server', agent: 'codex', paused: false, remote: false },
      { id: 'b2', name: 'paused-bot', agent: 'codex', paused: true, remote: false },
      { id: 'b3', name: 'spaced', agent: '', paused: false, remote: false }
    ])
  })

  it('parses items and normalizes Needs you status', async () => {
    const { exec, calls } = fakeExec({
      id: 'x',
      ok: true,
      result: {
        botId: 'b1',
        botName: 'reviewer',
        counts: { needsYou: 1, inProgress: 1 },
        items: [
          {
            uid: 'u1',
            number: 12,
            owner: { botId: 'b1', name: 'reviewer' },
            assignee: { botId: 'b2', name: 'coder' },
            title: '确认发布计划',
            description: '请确认是否发布 v0.1',
            doneMeans: '已确认',
            status: 'needs_you',
            chat: { id: 'chat-1', kind: 'direct', title: '发布' },
            question: '是否现在发布？',
            version: 3,
            lastEventId: 'e9',
            lastActivityAt: 1_700_000_050_000,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_050_000
          },
          { uid: 'u2', number: 13, title: '跑测试', status: 'in_progress', updatedAt: 1_700_000_060_000 },
          { uid: 'u3', number: 14, title: '奇怪状态', status: 'mystery' }
        ]
      }
    })
    const cli = makeCli(exec)
    const items = await cli.listItems('reviewer', { limit: 25, status: 'needs-you' })
    expect(calls[0].args).toEqual(['bot', 'item', 'list', '--bot', 'reviewer', '--status', 'needs-you', '--limit', '25', '--json'])
    expect(items).toHaveLength(3)
    expect(items[0]).toMatchObject({
      uid: 'u1',
      number: 12,
      title: '确认发布计划',
      description: '请确认是否发布 v0.1',
      status: 'needs_you',
      rawStatus: 'needs_you',
      question: '是否现在发布？',
      chat: { id: 'chat-1', title: '发布' },
      owner: { botId: 'b1', name: 'reviewer' },
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_050_000
    })
    expect(isNeedsYou(items[0])).toBe(true)
    expect(items[1]).toMatchObject({ status: 'in_progress', rawStatus: 'in_progress' })
    expect(isNeedsYou(items[1])).toBe(false)
    expect(items[2].status).toBe('unknown')
    expect(items[2].rawStatus).toBe('mystery')
  })

  it('maps hyphenated and underscored aliases', () => {
    expect(normalizeItemStatus('needs-you')).toBe('needs_you')
    expect(normalizeItemStatus('NEEDS_YOU')).toBe('needs_you')
    expect(normalizeItemStatus('in-progress')).toBe('in_progress')
    expect(normalizeItemStatus('working')).toBe('in_progress')
    expect(normalizeItemStatus('waiting')).toBe('waiting')
    expect(normalizeItemStatus('planned')).toBe('planned')
    expect(normalizeItemStatus('done')).toBe('done')
    expect(normalizeItemStatus('canceled')).toBe('canceled')
    expect(normalizeItemStatus(undefined)).toBe('unknown')
  })

  it('parses chats and flags home/closed entries', async () => {
    const { exec, calls } = fakeExec({
      ok: true,
      result: {
        bot: { id: 'b1', name: 'reviewer' },
        chats: [
          { id: 'h1', title: 'Home', lastActivityAt: 100, lastAsked: null, lastSaid: null, home: true, closed: false },
          { id: 'c1', title: '发布讨论', lastActivityAt: 200, lastAsked: '发布了吗？', lastSaid: '还没', home: false, closed: false },
          { id: 'c2', title: '已关闭', closed: true },
          { title: '没有 id 的会话' }
        ]
      }
    })
    const chats = await makeCli(exec).listChats('reviewer', { all: true })
    expect(calls[0].args).toEqual(['bot', 'chats', '--bot', 'reviewer', '--all', '--json'])
    expect(chats).toEqual([
      { id: 'h1', title: 'Home', lastActivityAt: 100, lastAsked: null, lastSaid: null, home: true, closed: false },
      { id: 'c1', title: '发布讨论', lastActivityAt: 200, lastAsked: '发布了吗？', lastSaid: '还没', home: false, closed: false },
      { id: 'c2', title: '已关闭', lastActivityAt: null, lastAsked: null, lastSaid: null, home: false, closed: true }
    ])
  })

  it('parses the real `orca bot chats --json` shape with and without --all', async () => {
    // Sanitized fixture modeled on real CLI output: extra fields (self,
    // homeOf, reason, ...) are ignored; nullable timestamps stay null.
    const activeChats = [
      {
        id: 'chat-active',
        title: '修复登录页',
        lastActivityAt: 1_798_095_946_541,
        lastAsked: '请继续',
        lastSaid: null,
        home: false,
        self: false,
        closed: false,
        createdAt: 1_798_095_900_000,
        messageCount: 12
      },
      {
        id: 'chat-home',
        title: 'Home',
        lastActivityAt: 1_798_095_900_000,
        lastAsked: '状态？',
        lastSaid: '正常',
        home: true,
        self: true,
        closed: false
      }
    ]
    const closedChats = [
      {
        id: 'chat-closed',
        title: '旧会话',
        lastActivityAt: 1_798_000_000_000,
        lastAsked: '以前的问题',
        lastSaid: null,
        home: false,
        self: false,
        closed: true,
        reason: 'idle_timeout',
        homeOf: 'bot-home'
      },
      { id: 'chat-no-activity', title: '无活动', lastActivityAt: null, lastAsked: null, lastSaid: null, home: false, closed: true }
    ]
    const { exec: execActive, calls: activeCalls } = fakeExec({
      ok: true,
      result: { bot: { id: 'b1', name: 'reviewer' }, chats: activeChats }
    })
    const active = await makeCli(execActive).listChats('reviewer')
    expect(activeCalls[0].args).toEqual(['bot', 'chats', '--bot', 'reviewer', '--json'])
    expect(active).toEqual([
      {
        id: 'chat-active',
        title: '修复登录页',
        lastActivityAt: 1_798_095_946_541,
        lastAsked: '请继续',
        lastSaid: null,
        home: false,
        closed: false
      },
      {
        id: 'chat-home',
        title: 'Home',
        lastActivityAt: 1_798_095_900_000,
        lastAsked: '状态？',
        lastSaid: '正常',
        home: true,
        closed: false
      }
    ])
    const { exec: execAll, calls: allCalls } = fakeExec({
      ok: true,
      result: { bot: { id: 'b1', name: 'reviewer' }, chats: [...activeChats, ...closedChats] }
    })
    const all = await makeCli(execAll).listChats('reviewer', { all: true })
    expect(allCalls[0].args).toEqual(['bot', 'chats', '--bot', 'reviewer', '--all', '--json'])
    expect(all.map((c) => [c.id, c.closed, c.lastActivityAt])).toEqual([
      ['chat-active', false, 1_798_095_946_541],
      ['chat-home', false, 1_798_095_900_000],
      ['chat-closed', true, 1_798_000_000_000],
      ['chat-no-activity', true, null]
    ])
  })

  it('builds window focus and bot chat open commands', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { focused: true } })
    const cli = makeCli(exec)
    await cli.focusMainWindow()
    await cli.openBotChat('chat 1', 'reviewer')
    expect(calls[0].args).toEqual(['window', 'focus', 'main', '--json'])
    expect(calls[1].args).toEqual(['bot', 'chats', 'open', 'chat 1', '--bot', 'reviewer', '--focus', '--json'])
  })

  it('finds its plugin key and opens the console panel', async () => {
    const exec: ExecImpl = async (_file, args) => {
      if (args[0] === 'plugin' && args[1] === 'list') {
        return {
          stdout: JSON.stringify({
            ok: true,
            result: {
              plugins: [
                { pluginKey: 'other.plugin', name: 'Other', isDev: false, repository: 'https://example.invalid/x' },
                {
                  pluginKey: 'local.agent-island',
                  name: 'Agent Island',
                  isDev: true,
                  repository: 'https://github.com/williamscohen/orca-agent-island',
                  source: { reference: 'C:\\work\\agent-island' }
                }
              ]
            }
          }),
          stderr: '',
          code: 0
        }
      }
      return { stdout: JSON.stringify({ ok: true, result: { opened: true } }), stderr: '', code: 0 }
    }
    const cli = makeCli(exec)
    const plugins = await cli.listPlugins()
    expect(plugins).toEqual([
      { pluginKey: 'other.plugin', name: 'Other', isDev: false, repository: 'https://example.invalid/x', sourceReference: '' },
      {
        pluginKey: 'local.agent-island',
        name: 'Agent Island',
        isDev: true,
        repository: 'https://github.com/williamscohen/orca-agent-island',
        sourceReference: 'C:\\work\\agent-island'
      }
    ])
    const match = plugins.find((p) => p.name === 'Agent Island')
    expect(match?.pluginKey).toBe('local.agent-island')
  })

  it('openPanel rejects an empty key without spawning', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: {} })
    await expect(makeCli(exec).openPanel('  ')).rejects.toBeInstanceOf(OrcaCliError)
    expect(calls).toHaveLength(0)
  })

  it('createOrcaCli resolves lazily from the provided environment', () => {
    const cli = createOrcaCli({
      platform: 'linux',
      env: { ORCA_CLI_COMMAND: '/opt/orca/bin/orca' },
      exec: async () => ({ stdout: '{"ok":true,"result":{"bots":[]}}', stderr: '', code: 0 })
    })
    expect(cli.command).toEqual({ command: '/opt/orca/bin/orca', kind: 'exe' })
  })
})

describe('CLI error localization', () => {
  it('keeps zh-CN defaults and localizes fixed CLI errors through stored templates', async () => {
    const missing = makeCli(rejectingExec(Object.assign(new Error('spawn orca ENOENT'), { code: 'ENOENT' })))
    const err = await missing.listBots().catch((error) => error)
    expect(err).toBeInstanceOf(OrcaCliError)
    expect((err as OrcaCliError).message).toBe('无法启动 orca 命令行。')
    expect(localizeCliError(err, 'en')).toEqual({
      code: 'cli_not_found',
      message: 'Could not start the orca CLI.'
    })
    expect(localizeCliError(err, 'ja').message).toBe('orca コマンドラインを起動できません。')

    const bad = makeCli(fakeExec({ ok: true, result: { bots: 'nope' } }).exec)
    const badErr = await bad.listBots().catch((error) => error)
    expect((badErr as OrcaCliError).message).toContain('机器人列表格式异常')
    expect(formatCliError(badErr, 'en')).toBe(
      'cli_bad_output: orca bot list returned a malformed bot list.'
    )
    expect(localizeCliError(badErr, 'ko').message).toContain('잘못된 Bot 목록')

    const exit = makeCli(fakeExec('', { code: 7 }).exec)
    const exitErr = await exit.listBots().catch((error) => error)
    expect(localizeCliError(exitErr, 'en').message).toBe('orca exited with code 7')
    expect((exitErr as OrcaCliError).message).toBe('orca 退出码 7')
  })

  it('preserves raw external error messages and localizes only the unknown fallback', () => {
    const raw = new Error('需要登录')
    expect(localizeCliError(raw, 'en')).toEqual({ code: '', message: '需要登录' })
    expect(formatCliError(raw, 'ja')).toBe('需要登录')
    expect(localizeCliError(undefined, 'en').message).toBe('Unknown error')
    expect(localizeCliError(new OrcaCliError('custom', 'raw detail'), 'ko').message).toBe('raw detail')
  })
})
