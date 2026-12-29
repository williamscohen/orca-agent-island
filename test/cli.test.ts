import { describe, expect, it } from 'vitest'
import {
  MAX_BOT_AVATAR_COLOR_LENGTH,
  MAX_BOT_AVATAR_LENGTH,
  MAX_ENVIRONMENT_SELECTOR_LENGTH,
  OrcaCli,
  OrcaCliError,
  buildCmdCommandLine,
  createOrcaCli,
  formatCliError,
  localizeCliError,
  isNeedsYou,
  isValidEnvironmentSelector,
  normalizeItemStatus,
  quoteCmdArgument,
  resolveOrcaCommand,
  sanitizeCliText,
  toBot,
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
      resolveOrcaCommand({
        platform: 'darwin',
        env: {},
        execPath: '/usr/bin/node',
        resourcesPath: null,
        which: (name) => (name === 'orca' ? '/usr/local/bin/orca' : null),
        exists: () => false
      })
    ).toEqual({ command: '/usr/local/bin/orca', kind: 'exe' })

    try {
      resolveOrcaCommand({ platform: 'linux', env: {}, which: () => null, exists: () => false })
      expect.unreachable('should throw')
    } catch (error) {
      expect(error).toBeInstanceOf(OrcaCliError)
      expect((error as OrcaCliError).code).toBe('cli_not_found')
    }
  })

  it('prefers the macOS bundled CLI from resourcesPath over execPath and which()', () => {
    const bundled = '/Applications/Orca.app/Contents/Resources/bin/orca'
    const resolved = resolveOrcaCommand({
      platform: 'darwin',
      env: {},
      execPath: '/Applications/Orca.app/Contents/MacOS/Orca',
      resourcesPath: '/Applications/Orca.app/Contents/Resources',
      which: () => {
        throw new Error('which should not be called')
      },
      exists: (path) => path === bundled
    })
    expect(resolved).toEqual({ command: bundled, kind: 'exe' })
  })

  it('falls through to the execPath bundle and then which() when resourcesPath misses', () => {
    const bundled = '/Users/tester/Applications/Orca.app/Contents/Resources/bin/orca'
    const probed: string[] = []
    const resolved = resolveOrcaCommand({
      platform: 'darwin',
      env: {},
      execPath: '/Users/tester/Applications/Orca.app/Contents/MacOS/Orca',
      resourcesPath: '/Users/tester/Applications/Orca.app/Contents/Resources-missing',
      which: () => {
        throw new Error('which should not be called')
      },
      exists: (path) => {
        probed.push(path)
        return path === bundled
      }
    })
    expect(resolved).toEqual({ command: bundled, kind: 'exe' })
    expect(probed).toEqual([
      '/Users/tester/Applications/Orca.app/Contents/Resources-missing/bin/orca',
      bundled
    ])

    const fromWhich = resolveOrcaCommand({
      platform: 'darwin',
      env: {},
      execPath: '/Applications/Something.app/Contents/MacOS/Something',
      resourcesPath: null,
      which: (name) => (name === 'orca' ? '/opt/homebrew/bin/orca' : null),
      exists: () => false
    })
    expect(fromWhich).toEqual({ command: '/opt/homebrew/bin/orca', kind: 'exe' })
  })

  it('derives the bundled CLI from macOS main app and Helper (Plugin).app execPath values', () => {
    const bundled = '/Applications/Orca.app/Contents/Resources/bin/orca'
    const execPaths = [
      '/Applications/Orca.app/Contents/MacOS/Orca',
      '/Applications/Orca.app/Contents/Frameworks/Orca Helper (Plugin).app/Contents/MacOS/Orca Helper (Plugin)'
    ]
    for (const execPath of execPaths) {
      expect(
        resolveOrcaCommand({
          platform: 'darwin',
          env: {},
          execPath,
          resourcesPath: null,
          exists: (path) => path === bundled,
          which: () => null
        })
      ).toEqual({ command: bundled, kind: 'exe' })
    }
  })

  it('falls back to the five standard macOS paths in order when GUI PATH lacks orca', () => {
    const home = '/Users/tester'
    const ordered = [
      '/Applications/Orca.app/Contents/Resources/bin/orca',
      `${home}/Applications/Orca.app/Contents/Resources/bin/orca`,
      '/opt/homebrew/bin/orca',
      '/usr/local/bin/orca',
      `${home}/.local/bin/orca`
    ]
    const probed: string[] = []
    expect(() =>
      resolveOrcaCommand({
        platform: 'darwin',
        env: { HOME: home },
        execPath: '/usr/bin/node',
        resourcesPath: null,
        which: () => null,
        exists: (path) => {
          probed.push(path)
          return false
        }
      })
    ).toThrow(OrcaCliError)
    expect(probed).toEqual(ordered)

    for (const candidate of ordered) {
      expect(
        resolveOrcaCommand({
          platform: 'darwin',
          env: { HOME: home },
          execPath: '/usr/bin/node',
          resourcesPath: null,
          which: () => null,
          exists: (path) => path === candidate
        })
      ).toEqual({ command: candidate, kind: 'exe' })
    }
  })

  it('ignores relative, blank or missing HOME for macOS user fallbacks', () => {
    for (const env of [{}, { HOME: '' }, { HOME: '   ' }, { HOME: 'relative/home' }]) {
      const probed: string[] = []
      expect(() =>
        resolveOrcaCommand({
          platform: 'darwin',
          env,
          execPath: '/usr/bin/node',
          resourcesPath: null,
          which: () => null,
          exists: (path) => {
            probed.push(path)
            return false
          }
        })
      ).toThrow(OrcaCliError)
      expect(probed).toEqual([
        '/Applications/Orca.app/Contents/Resources/bin/orca',
        '/opt/homebrew/bin/orca',
        '/usr/local/bin/orca'
      ])
    }
  })

  it('keeps ORCA_CLI_COMMAND above macOS resourcesPath and fallback paths', () => {
    const resolved = resolveOrcaCommand({
      platform: 'darwin',
      env: { ORCA_CLI_COMMAND: ' /opt/orca/bin/orca ' },
      execPath: '/Applications/Orca.app/Contents/MacOS/Orca',
      resourcesPath: '/Applications/Orca.app/Contents/Resources',
      which: () => {
        throw new Error('which should not be called')
      },
      exists: () => true
    })
    expect(resolved).toEqual({ command: '/opt/orca/bin/orca', kind: 'exe' })
  })

  it('prefers resourcesPath over a different execPath-derived bundle when both exist', () => {
    const fromResources = '/opt/My Orca Resources/Orca.app/Contents/Resources/bin/orca'
    const fromExecPath = '/Users/tester/Applications/Orca.app/Contents/Resources/bin/orca'
    const probed: string[] = []
    const resolved = resolveOrcaCommand({
      platform: 'darwin',
      env: {},
      execPath: '/Users/tester/Applications/Orca.app/Contents/MacOS/Orca',
      resourcesPath: ' /opt/My Orca Resources/Orca.app/Contents/Resources ',
      which: () => {
        throw new Error('which should not be called')
      },
      exists: (path) => {
        probed.push(path)
        return path === fromResources || path === fromExecPath
      }
    })
    expect(resolved).toEqual({ command: fromResources, kind: 'exe' })
    expect(probed).toEqual([fromResources])
  })

  it('prefers which() over macOS fallback paths when both exist', () => {
    const probed: string[] = []
    const resolved = resolveOrcaCommand({
      platform: 'darwin',
      env: { HOME: '/Users/tester' },
      execPath: '/usr/bin/node',
      resourcesPath: null,
      which: (name) => (name === 'orca' ? '/custom/bin/orca' : null),
      exists: (path) => {
        probed.push(path)
        return true
      }
    })
    expect(resolved).toEqual({ command: '/custom/bin/orca', kind: 'exe' })
    expect(probed).toEqual([])
  })

  it('forwards resourcesPath through OrcaCli/createOrcaCli and ignores relative or blank values', () => {
    const bundled = '/opt/orca-resources/Orca.app/Contents/Resources/bin/orca'
    const cli = new OrcaCli({
      platform: 'darwin',
      env: {},
      execPath: '/usr/bin/node',
      resourcesPath: ' /opt/orca-resources/Orca.app/Contents/Resources ',
      which: () => null,
      exists: (path) => path === bundled
    })
    expect(cli.command).toEqual({ command: bundled, kind: 'exe' })

    const created = createOrcaCli({
      platform: 'darwin',
      env: {},
      execPath: '/usr/bin/node',
      resourcesPath: '/opt/orca-resources/Orca.app/Contents/Resources',
      which: () => null,
      exists: (path) => path === bundled
    })
    expect(created.command).toEqual({ command: bundled, kind: 'exe' })

    const spacedResources = '/opt/My Orca Resources/Orca.app/Contents/Resources'
    const spaced = createOrcaCli({
      platform: 'darwin',
      env: {},
      execPath: '/usr/bin/node',
      resourcesPath: ` ${spacedResources} `,
      which: () => null,
      exists: (path) => path === `${spacedResources}/bin/orca`
    })
    expect(spaced.command).toEqual({ command: `${spacedResources}/bin/orca`, kind: 'exe' })

    // Relative or blank resourcesPath values are ignored even if a bogus
    // candidate exists; resolution never selects them.
    expect(
      () =>
        new OrcaCli({
          platform: 'darwin',
          env: {},
          execPath: '/usr/bin/node',
          resourcesPath: 'relative/resources',
          which: () => null,
          exists: (path) => path === 'relative/resources/bin/orca'
        })
    ).toThrow(OrcaCliError)
    expect(
      () =>
        createOrcaCli({
          platform: 'darwin',
          env: {},
          execPath: '/usr/bin/node',
          resourcesPath: '   ',
          which: () => null,
          exists: (path) => path === '   /bin/orca'
        })
    ).toThrow(OrcaCliError)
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
    expect(quoteCmdArgument('x,y')).toBe('"x,y"')
    expect(quoteCmdArgument('x;y')).toBe('"x;y"')
    expect(quoteCmdArgument('x=y')).toBe('"x=y"')
    expect(quoteCmdArgument('x!y')).toBe('"x!y"')
    expect(quoteCmdArgument('x(y)')).toBe('"x(y)"')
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
      {
        id: 'b4',
        name: 'remote-bot',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'prod', on: 'https://orca.example.com' }
      },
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


describe('remote server CLI wrappers and --environment validation', () => {
  it('accepts strict selectors and rejects injection-prone values', () => {
    for (const good of ['remote-a', '192.0.2.1', 'server:6768', 'office_workstation-2', 'a'.repeat(MAX_ENVIRONMENT_SELECTOR_LENGTH)]) {
      expect(isValidEnvironmentSelector(good), good).toBe(true)
    }
    const bad: unknown[] = [
      undefined,
      null,
      42,
      '',
      '-' + 'remote',
      'remote-a ',
      ' remote-a',
      'remote a',
      'remote\ta',
      'remote\na',
      'remote\u0000a',
      'remote\u001fa',
      'remote\u007fa',
      'remote\u2028a',
      'remote/path',
      'remote\\path',
      'a/b',
      'a\\b',
      'x,--all',
      'x;y',
      'x=y',
      'x!y',
      'x(y)',
      'x,y',
      'x"y',
      "x'y",
      'x$y',
      'x%y',
      'x#y',
      'x&y',
      'x|y',
      'x<y',
      'x>y',
      'x^y',
      'x*y',
      'a'.repeat(MAX_ENVIRONMENT_SELECTOR_LENGTH + 1)
    ]
    for (const value of bad) {
      expect(isValidEnvironmentSelector(value), JSON.stringify(value)).toBe(false)
    }
  })

  it('passes --environment to bot chats, item list and chats open in safe arg arrays', async () => {
    const chatsEnv = fakeExec({
      ok: true,
      result: {
        bot: { id: 'b1', name: 'RemoteBot' },
        chats: [
          {
            id: 'chat-1',
            title: 'Remote chat',
            lastActivityAt: 1_700_000_000_000,
            lastAsked: 'hi',
            lastSaid: null,
            home: false,
            closed: false
          }
        ]
      }
    })
    await makeCli(chatsEnv.exec).listChats('RemoteBot', { environment: 'remote-a' })
    expect(chatsEnv.calls[0].args).toEqual([
      'bot',
      'chats',
      '--environment',
      'remote-a',
      '--bot',
      'RemoteBot',
      '--json'
    ])
    expect(chatsEnv.calls[0].options.shell).toBe(false)

    const itemsEnv = fakeExec({
      ok: true,
      result: {
        items: [
          {
            uid: 'u1',
            number: 3,
            title: 'Remote item',
            status: 'needs_you',
            chat: { id: 'chat-3' },
            updatedAt: 1_700_000_010_000
          }
        ]
      }
    })
    await makeCli(itemsEnv.exec).listItems('RemoteBot', { environment: 'remote-a', limit: 10 })
    expect(itemsEnv.calls[0].args).toEqual([
      'bot',
      'item',
      'list',
      '--environment',
      'remote-a',
      '--bot',
      'RemoteBot',
      '--limit',
      '10',
      '--json'
    ])
    expect(itemsEnv.calls[0].options.shell).toBe(false)

    const openEnv = fakeExec({ ok: true, result: { opened: true } })
    await makeCli(openEnv.exec).openBotChat('chat-1', 'RemoteBot', 'remote-a')
    expect(openEnv.calls[0].args).toEqual([
      'bot',
      'chats',
      'open',
      'chat-1',
      '--bot',
      'RemoteBot',
      '--environment',
      'remote-a',
      '--focus',
      '--json'
    ])
    expect(openEnv.calls[0].options.shell).toBe(false)
  })

  it('rejects invalid environments before spawning the CLI', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: {} })
    const cli = makeCli(exec)
    for (const environment of ['', '-flag', 'a b', 'a/b', 'a\\b', 'a\n', 'a'.repeat(129)]) {
      await expect(cli.listChats('bot', { environment })).rejects.toMatchObject({
        code: 'invalid_environment'
      })
      await expect(cli.listItems('bot', { environment })).rejects.toMatchObject({
        code: 'invalid_environment'
      })
      await expect(cli.openBotChat('chat-1', 'bot', environment)).rejects.toMatchObject({
        code: 'invalid_environment'
      })
      await expect(cli.listWorktreePs(environment)).rejects.toMatchObject({
        code: 'invalid_environment'
      })
    }
    await expect(cli.listWorktreePs('')).rejects.toMatchObject({ code: 'invalid_environment' })
    expect(calls).toHaveLength(0)
  })

  it('lists paired environments from `orca environment list --json`', async () => {
    const { exec, calls } = fakeExec({
      ok: true,
      result: {
        environments: [
          {
            id: 'env-1',
            name: 'remote-a',
            hostPlatform: 'linux',
            runtimeId: 'rt-1',
            endpoints: [{ id: 'ws-1', kind: 'websocket', label: 'WebSocket', endpoint: 'ws://192.0.2.1:6768' }]
          },
          { id: 'env-2', name: '', hostPlatform: '' },
          { id: '', name: '' },
          'junk'
        ]
      }
    })
    const environments = await makeCli(exec).listEnvironments()
    expect(calls[0].args).toEqual(['environment', 'list', '--json'])
    expect(environments).toEqual([
      {
        id: 'env-1',
        name: 'remote-a',
        hostPlatform: 'linux',
        runtimeId: 'rt-1',
        endpoints: [{ id: 'ws-1', kind: 'websocket', label: 'WebSocket', endpoint: 'ws://192.0.2.1:6768' }]
      },
      { id: 'env-2', name: 'env-2', hostPlatform: '', runtimeId: '', endpoints: [] }
    ])
  })

  it('lists remote worktrees and agents from `orca worktree ps --environment <selector> --json`', async () => {
    const { exec, calls } = fakeExec({
      ok: true,
      result: {
        worktrees: [
          {
            worktreeId: 'wt-1',
            displayName: 'feature/login',
            repo: 'app',
            path: '/srv/app/login',
            branch: 'feature/login',
            status: 'active',
            workspaceStatus: 'in-progress',
            sidebarStatus: 'active',
            unread: true,
            lastActivityAt: 1_700_000_000_000,
            liveTerminalCount: 2,
            environment: { id: 'env-1', name: 'remote-a' },
            agents: [
              {
                paneKey: 'pane-1',
                address: 'term_1',
                state: 'working',
                agentType: 'claude',
                displayName: null,
                conversationName: 'Login task',
                taskTitle: '实现登录页',
                orcaSessionId: 'session-1',
                prompt: 'a very long prompt that should not be kept'
              },
              { paneKey: '', address: '' }
            ]
          },
          { displayName: 'no id' },
          'junk'
        ]
      }
    })
    const worktrees = await makeCli(exec).listWorktreePs('remote-a')
    expect(calls[0].args).toEqual(['worktree', 'ps', '--environment', 'remote-a', '--json'])
    expect(calls[0].options.shell).toBe(false)
    expect(worktrees).toHaveLength(1)
    expect(worktrees[0]).toMatchObject({
      worktreeId: 'wt-1',
      displayName: 'feature/login',
      repo: 'app',
      path: '/srv/app/login',
      branch: 'feature/login',
      status: 'active',
      sidebarStatus: 'active',
      unread: true,
      lastActivityAt: 1_700_000_000_000,
      liveTerminalCount: 2,
      environment: { id: 'env-1', name: 'remote-a' }
    })
    expect(worktrees[0].agents).toEqual([
      {
        paneKey: 'pane-1',
        address: 'term_1',
        state: 'working',
        agentType: 'claude',
        displayName: null,
        conversationName: 'Login task',
        taskTitle: '实现登录页',
        orcaSessionId: 'session-1'
      }
    ])
  })

  it('reports malformed environment/worktree payloads as cli_bad_output', async () => {
    await expect(makeCli(fakeExec({ ok: true, result: {} }).exec).listEnvironments()).rejects.toMatchObject({
      code: 'cli_bad_output'
    })
    await expect(makeCli(fakeExec({ ok: true, result: { environments: 'nope' } }).exec).listEnvironments()).rejects.toMatchObject({
      code: 'cli_bad_output'
    })
    await expect(makeCli(fakeExec({ ok: true, result: {} }).exec).listWorktreePs('remote-a')).rejects.toMatchObject({
      code: 'cli_bad_output'
    })
  })

  it('quotes the environment selector through cmd.exe for a Windows .cmd shim', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { worktrees: [] } })
    const cli = new OrcaCli({
      command: { command: 'C:\\Apps\\orca.cmd', kind: 'cmd' },
      platform: 'win32',
      env: WIN_ENV,
      exec
    })
    await cli.listWorktreePs('remote-a')
    expect(calls[0].file).toBe(WIN_ENV.ComSpec)
    expect(calls[0].options.shell).toBe(false)
    expect(calls[0].options.windowsVerbatimArguments).toBe(true)
    expect(calls[0].args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
    const line = calls[0].args[3]
    expect(line).toContain('worktree ps --environment remote-a --json')
    expect(line.startsWith('"') && line.endsWith('"')).toBe(true)
    // The allowlist rejects characters that need cmd metacharacter quoting
    // before any .cmd shim could see them.
    await expect(cli.listWorktreePs('x,--all')).rejects.toMatchObject({ code: 'invalid_environment' })
    await expect(cli.listWorktreePs('x;y')).rejects.toMatchObject({ code: 'invalid_environment' })
    expect(calls).toHaveLength(1)
  })
})


describe('remote failure outcome, fallback ids and sanitized error codes', () => {
  it('preserves mainAgent.outcome so completed failures can map to failed', async () => {
    const { exec } = fakeExec({
      ok: true,
      result: {
        worktrees: [
          {
            worktreeId: '',
            id: 'fallback-wt-id',
            displayName: 'legacy',
            repo: 'legacy',
            status: 'inactive',
            sidebarStatus: 'inactive',
            unread: false,
            lastActivityAt: 1_700_000_000_000,
            liveTerminalCount: 0,
            environment: { id: 'env-a', name: 'remote-a' },
            agents: [
              {
                paneKey: 'pane-failed',
                address: 'term_failed',
                state: 'done',
                agentType: 'claude',
                mainAgent: { state: 'done', outcome: 'failure' }
              },
              {
                paneKey: 'pane-ok',
                address: 'term_ok',
                state: 'done',
                agentType: 'claude',
                mainAgent: { state: 'done', outcome: 'success' }
              }
            ]
          }
        ]
      }
    })
    const trees = await makeCli(exec).listWorktreePs('remote-a')
    expect(trees).toHaveLength(1)
    expect(trees[0].worktreeId).toBe('fallback-wt-id')
    expect(trees[0].agents[0].outcome).toBe('failure')
    expect(trees[0].agents[1].outcome).toBe('success')
  })

  it('strips ANSI and control characters from CLI envelope error codes', async () => {
    const { exec } = fakeExec({
      ok: false,
      error: { code: 'bad\u001b[31m\u0000code', message: 'boom\u001b[0m' }
    })
    const error = await makeCli(exec).listEnvironments().catch((caught) => caught)
    expect(error).toBeInstanceOf(OrcaCliError)
    expect(error.code).not.toContain('\u001b')
    expect(error.code).not.toContain('\u0000')
    expect(error.code).toContain('bad')
    expect(error.code).toContain('code')
    expect(error.message).not.toContain('\u001b')
  })
})


describe('agent-level remote timestamps and mainAgent fields', () => {
  it('parses updatedAt, stateStartedAt, mainAgent.state and mainAgent.stateStartedAt', async () => {
    const { exec } = fakeExec({
      ok: true,
      result: {
        worktrees: [
          {
            worktreeId: 'wt-1',
            displayName: 'app',
            repo: 'app',
            status: 'working',
            sidebarStatus: 'active',
            unread: false,
            lastActivityAt: 1_700_000_010_000,
            liveTerminalCount: 1,
            environment: { id: 'env-a', name: 'remote-a' },
            agents: [
              {
                paneKey: 'pane-1',
                address: 'term_1',
                state: 'working',
                agentType: 'claude',
                updatedAt: 1_700_000_020_000,
                stateStartedAt: 1_700_000_000_000,
                mainAgent: {
                  state: 'done',
                  outcome: 'failure',
                  stateStartedAt: 1_700_000_015_000
                }
              },
              {
                paneKey: 'pane-2',
                address: 'term_2',
                state: 'working',
                agentType: 'claude',
                updatedAt: 'not-a-number',
                mainAgent: { state: '' }
              }
            ]
          }
        ]
      }
    })
    const trees = await makeCli(exec).listWorktreePs('remote-a')
    expect(trees[0].agents[0]).toMatchObject({
      paneKey: 'pane-1',
      updatedAt: 1_700_000_020_000,
      stateStartedAt: 1_700_000_000_000,
      mainAgentState: 'done',
      mainAgentStateStartedAt: 1_700_000_015_000,
      outcome: 'failure'
    })
    // Missing/invalid fields are safely omitted for older hosts.
    expect(trees[0].agents[1].updatedAt).toBeUndefined()
    expect(trees[0].agents[1].stateStartedAt).toBeUndefined()
    expect(trees[0].agents[1].mainAgentState).toBeUndefined()
    expect(trees[0].agents[1].mainAgentStateStartedAt).toBeUndefined()
    expect(trees[0].agents[1].outcome).toBeUndefined()
  })
})

describe('remote bot home and activity parsing (Issue #21)', () => {
  it('parses workspaceKind, bot, botHome, botOwner and activity.title', async () => {
    const { exec, calls } = fakeExec({
      ok: true,
      result: {
        worktrees: [
          {
            worktreeId: 'wt-bot',
            displayName: 'RemoteAlpha',
            repo: 'bot-home',
            status: 'working',
            workspaceKind: 'bot-home',
            bot: '  RemoteAlpha  ',
            botHome: true,
            botOwner: { botId: '  bot-1  ' },
            environment: { id: 'env-a', name: 'remote-a' },
            agents: [
              {
                paneKey: 'pane-1',
                address: 'term_1',
                state: 'working',
                agentType: 'claude',
                activity: { title: '  整理发布说明  ', kind: 'ignored' }
              },
              {
                paneKey: 'pane-2',
                address: 'term_2',
                state: 'working',
                agentType: 'claude',
                activity: { title: '   ' }
              }
            ]
          }
        ]
      }
    })
    const trees = await makeCli(exec).listWorktreePs('remote-a')
    expect(calls[0].args).toEqual(['worktree', 'ps', '--environment', 'remote-a', '--json'])
    expect(trees).toHaveLength(1)
    expect(trees[0]).toMatchObject({
      worktreeId: 'wt-bot',
      workspaceKind: 'bot-home',
      bot: 'RemoteAlpha',
      botHome: true,
      botOwner: { botId: 'bot-1' }
    })
    expect(trees[0].agents[0]).toMatchObject({ activityTitle: '整理发布说明' })
    expect(trees[0].agents[0].activityTitle).toBe('整理发布说明')
    expect(trees[0].agents[1].activityTitle).toBeUndefined()
  })

  it('degrades malformed bot home and activity payloads safely', async () => {
    const { exec } = fakeExec({
      ok: true,
      result: {
        worktrees: [
          {
            worktreeId: 'wt-plain',
            displayName: 'feature/login',
            environment: { id: 'env-a', name: 'remote-a' },
            botHome: 'yes',
            bot: 42,
            botOwner: 'not-a-record',
            workspaceKind: 99,
            agents: [
              { paneKey: 'pane-1', address: 'term_1', state: 'working', activity: 'nope' },
              { paneKey: 'pane-2', address: 'term_2', state: 'working', activity: { title: 42 } }
            ]
          },
          {
            worktreeId: 'wt-owner-bad',
            displayName: 'Other',
            environment: { id: 'env-a', name: 'remote-a' },
            botOwner: { botId: 123 },
            agents: []
          }
        ]
      }
    })
    const trees = await makeCli(exec).listWorktreePs('remote-a')
    expect(trees[0]).toMatchObject({
      worktreeId: 'wt-plain',
      workspaceKind: '',
      bot: null,
      botHome: false,
      botOwner: null
    })
    expect(trees[0].agents[0].activityTitle).toBeUndefined()
    expect(trees[0].agents[1].activityTitle).toBeUndefined()
    expect(trees[1]).toMatchObject({ worktreeId: 'wt-owner-bad', botHome: false, botOwner: null })
  })

  it('clips over-long bot and activity text within bounds', async () => {
    const longBot = 'Remote' + 'x'.repeat(400)
    const longActivity = 'Task ' + 'y'.repeat(400)
    const { exec } = fakeExec({
      ok: true,
      result: {
        worktrees: [
          {
            worktreeId: 'wt-long',
            displayName: 'Long',
            botHome: true,
            bot: longBot,
            environment: { id: 'env-a', name: 'remote-a' },
            agents: [
              { paneKey: 'p', address: 't', state: 'working', activity: { title: longActivity } }
            ]
          }
        ]
      }
    })
    const trees = await makeCli(exec).listWorktreePs('remote-a')
    expect(trees[0].bot?.length).toBeLessThanOrEqual(301)
    expect(trees[0].bot?.endsWith('…')).toBe(true)
    expect(trees[0].agents[0].activityTitle?.length).toBeLessThanOrEqual(301)
    expect(trees[0].agents[0].activityTitle?.endsWith('…')).toBe(true)
  })
})

describe('OrcaCli desktop windows and Bot window opener (Issue #21)', () => {
  it('lists windows with claims, active workspace, focused and live flags', async () => {
    const { exec, calls } = fakeExec({
      ok: true,
      result: {
        windows: [
          {
            windowKey: 'main',
            kind: 'main',
            title: '  Orca  ',
            focused: true,
            live: true,
            claims: [{ kind: 'workspace', hostId: 'local', workspaceKey: 'wt-1' }, 'junk'],
            view: {
              activeWorkspace: { hostId: 'local', workspaceKey: 'wt-1' },
              activeRepoId: null
            }
          },
          {
            windowKey: 'bot-win',
            kind: 'bot',
            title: 'RemoteAlpha (remote-a)',
            focused: false,
            live: false,
            claims: [
              { kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1', homeWorkspaceKey: 'wt-bot' }
            ],
            view: { activeWorkspace: { hostId: 'runtime:env-a', workspaceKey: '' } }
          },
          { windowKey: '', kind: 'bot', title: 'no key' },
          { windowKey: 'bad key', kind: 'bot', title: 'invalid key' },
          { windowKey: 'a/b', kind: 'bot', title: 'path-ish key' },
          { kind: 'agent', title: 'missing key' },
          'junk',
          { windowKey: 'no-view', kind: 'agent', title: 'Agent' },
          {
            windowKey: 'mixed-claims',
            kind: 'agent',
            title: 'Mixed',
            claims: [{ kind: 'bot', hostId: 'local', botId: 42, homeWorkspaceKey: '  ' }],
            view: { activeWorkspace: { hostId: 'local' } }
          }
        ]
      }
    })
    const windows = await makeCli(exec).listWindows()
    expect(calls[0].args).toEqual(['window', 'list', '--json'])
    expect(calls[0].options.shell).toBe(false)
    expect(windows).toEqual([
      {
        windowKey: 'main',
        kind: 'main',
        title: 'Orca',
        focused: true,
        live: true,
        claims: [{ kind: 'workspace', hostId: 'local' }],
        view: { activeWorkspace: { hostId: 'local', workspaceKey: 'wt-1' } }
      },
      {
        windowKey: 'bot-win',
        kind: 'bot',
        title: 'RemoteAlpha (remote-a)',
        focused: false,
        live: false,
        claims: [
          { kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1', homeWorkspaceKey: 'wt-bot' }
        ],
        view: { activeWorkspace: null }
      },
      {
        windowKey: 'no-view',
        kind: 'agent',
        title: 'Agent',
        focused: false,
        live: true,
        claims: [],
        view: { activeWorkspace: null }
      },
      {
        windowKey: 'mixed-claims',
        kind: 'agent',
        title: 'Mixed',
        focused: false,
        live: true,
        claims: [{ kind: 'bot', hostId: 'local' }],
        view: { activeWorkspace: null }
      }
    ])
  })

  it('reports malformed window payloads as cli_bad_output', async () => {
    await expect(makeCli(fakeExec({ ok: true, result: {} }).exec).listWindows()).rejects.toMatchObject({
      code: 'cli_bad_output'
    })
    await expect(
      makeCli(fakeExec({ ok: true, result: { windows: 'nope' } }).exec).listWindows()
    ).rejects.toMatchObject({ code: 'cli_bad_output' })
    expect(await makeCli(fakeExec({ ok: true, result: { windows: [] } }).exec).listWindows()).toEqual([])
  })

  it('focuses windows by allowlisted key and rejects invalid keys without spawning', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { focused: true } })
    const cli = makeCli(exec)
    await cli.focusWindow('main')
    await cli.focusWindow('window-1')
    await cli.focusWindow('a.b_c:d-e')
    await cli.focusMainWindow()
    expect(calls.map((call) => call.args)).toEqual([
      ['window', 'focus', 'main', '--json'],
      ['window', 'focus', 'window-1', '--json'],
      ['window', 'focus', 'a.b_c:d-e', '--json'],
      ['window', 'focus', 'main', '--json']
    ])
    expect(calls.every((call) => call.options.shell === false)).toBe(true)

    const invalidCalls = calls.length
    const invalidKeys: unknown[] = [
      '',
      '   ',
      'main window',
      'a/b',
      'a\\b',
      'a;b',
      '-main',
      'win\u0000x',
      'win\nx',
      'x'.repeat(129),
      42
    ]
    for (const key of invalidKeys) {
      await expect(cli.focusWindow(key as string)).rejects.toMatchObject({ code: 'invalid_window' })
    }
    expect(calls).toHaveLength(invalidCalls)
  })

  it('opens a new Bot window without --environment and forwards an optional host', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { opened: true } })
    const cli = makeCli(exec)
    await cli.openBotWindow('RemoteAlpha')
    await cli.openBotWindow('  RemoteAlpha  ', 'remote-a')
    await cli.openBotWindow('RemoteAlpha', 'runtime:env-1')
    await cli.openBotWindow('RemoteAlpha', '')
    await cli.openBotWindow('RemoteAlpha', undefined)
    expect(calls.map((call) => call.args)).toEqual([
      ['open', '--new-window', '--bot', 'RemoteAlpha', '--json'],
      ['open', '--new-window', '--bot', 'RemoteAlpha', '--host', 'remote-a', '--json'],
      ['open', '--new-window', '--bot', 'RemoteAlpha', '--host', 'runtime:env-1', '--json'],
      ['open', '--new-window', '--bot', 'RemoteAlpha', '--json'],
      ['open', '--new-window', '--bot', 'RemoteAlpha', '--json']
    ])
    for (const call of calls) {
      expect(call.args).not.toContain('--environment')
      expect(call.options.shell).toBe(false)
    }
  })

  it('rejects invalid Bot names and hosts before spawning', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { opened: true } })
    const cli = makeCli(exec)
    const invalidBots = ['', '   ', '-flag', 'bot\nname', 'bot\u0000name', 'b'.repeat(257)]
    for (const bot of invalidBots) {
      await expect(cli.openBotWindow(bot)).rejects.toMatchObject({ code: 'invalid_bot' })
    }
    const invalidHosts = ['-flag', 'bad host', 'bad/path', 'a\\b', 'a;b', 'a\u0000b', 'h'.repeat(129)]
    for (const host of invalidHosts) {
      await expect(cli.openBotWindow('RemoteAlpha', host)).rejects.toMatchObject({
        code: 'invalid_environment'
      })
    }
    expect(calls).toHaveLength(0)
  })

  it('quotes Bot window open arguments safely for a Windows .cmd shim', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { opened: true } })
    const cli = new OrcaCli({
      command: { command: 'C:\\npm\\orca.cmd', kind: 'cmd' },
      platform: 'win32',
      env: WIN_ENV,
      exec
    })
    await cli.openBotWindow('my bot & calc', 'runtime:env-1')
    const call = calls[0]
    expect(call.file).toBe(WIN_ENV.ComSpec)
    expect(call.args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
    expect(call.options.shell).toBe(false)
    expect(call.options.windowsVerbatimArguments).toBe(true)
    const line = call.args[3]
    expect(line.startsWith('"') && line.endsWith('"')).toBe(true)
    expect(line).toContain('open --new-window --bot "my bot & calc" --host runtime:env-1 --json')
    expect(line).not.toContain('--environment')

    await cli.openBotWindow('bot;calc')
    expect(calls[1].args[3]).toContain('--bot "bot;calc"')

    const percentCalls = fakeExec({ ok: true, result: { opened: true } })
    const percentCli = new OrcaCli({
      command: { command: 'C:\\npm\\orca.cmd', kind: 'cmd' },
      platform: 'win32',
      env: WIN_ENV,
      exec: percentCalls.exec
    })
    await percentCli.openBotWindow('50% done bot', 'remote-a')
    expect(percentCalls.calls[0].args[3]).toContain('--bot "50 done bot"')
  })
})

describe('openBotChat flag-like chat id rejection (Issue #21 round 2)', () => {
  it('rejects chat ids starting with - before spawning', async () => {
    const { exec, calls } = fakeExec({ ok: true, result: { opened: true } })
    const cli = makeCli(exec)
    for (const chatId of ['-flag', ' -flag', '  --all']) {
      await expect(cli.openBotChat(chatId, 'RemoteAlpha')).rejects.toMatchObject({
        code: 'invalid_chat'
      })
    }
    await expect(cli.openBotChat('-flag', 'RemoteAlpha', 'remote-a')).rejects.toMatchObject({
      code: 'invalid_chat'
    })
    expect(calls).toHaveLength(0)
    // Non-flag chat ids keep their normal command shape.
    await cli.openBotChat('chat-1', 'RemoteAlpha', 'remote-a')
    expect(calls[0].args).toEqual([
      'bot',
      'chats',
      'open',
      'chat-1',
      '--bot',
      'RemoteAlpha',
      '--environment',
      'remote-a',
      '--focus',
      '--json'
    ])
  })
})
describe('Bot avatar fields in `bot list` parsing', () => {
  it('parses valid avatar and avatarColor and trims outer whitespace', () => {
    expect(
      toBot({ id: 'b1', name: 'RemoteAlpha', avatar: '  mascot:A1  ', avatarColor: ' #AbCd12 ' })
    ).toMatchObject({
      id: 'b1',
      name: 'RemoteAlpha',
      avatar: 'mascot:A1',
      avatarColor: '#AbCd12'
    })
    expect(toBot({ name: 'EmojiBot', avatar: '🦄' })).toMatchObject({ avatar: '🦄' })
  })

  it('parses forward-compatible mascot:T1 + #b3dbf4 from bot list entries (upstream avatar fields)', () => {
    expect(
      toBot({
        id: 'b-t1',
        name: 'RemoteT1',
        avatar: 'mascot:T1',
        avatarColor: '#b3dbf4',
        server: { name: 'server-a', on: 'server-a' }
      })
    ).toMatchObject({
      id: 'b-t1',
      name: 'RemoteT1',
      remote: true,
      avatar: 'mascot:T1',
      avatarColor: '#b3dbf4'
    })
  })

  it('treats missing, null and malformed optional fields as unset without dropping the Bot', () => {
    const bots = [
      { id: 'b1', name: 'MissingFields' },
      { id: 'b2', name: 'NullFields', avatar: null, avatarColor: null },
      { id: 'b3', name: 'ControlChars', avatar: 'mascot:A1\u0000', avatarColor: '#112233\n' },
      { id: 'b4', name: 'TooLong', avatar: `mascot:${'A'.repeat(MAX_BOT_AVATAR_LENGTH + 1)}`, avatarColor: `#${'a'.repeat(MAX_BOT_AVATAR_COLOR_LENGTH + 1)}` },
      { id: 'b5', name: 'WrongTypes', avatar: 42, avatarColor: { hex: '#112233' } },
      { id: 'b6', name: 'Empty', avatar: '   ', avatarColor: '' }
    ]
    const parsed = bots.map((raw) => toBot(raw))
    expect(parsed.map((bot) => bot?.name)).toEqual(bots.map((bot) => bot.name))
    for (const bot of parsed) {
      expect(bot).toBeDefined()
      expect(bot?.avatar).toBeUndefined()
      expect(bot?.avatarColor).toBeUndefined()
    }
    expect(toBot(null)).toBeNull()
    expect(toBot({ id: 'x', name: '   ' })).toBeNull()
  })

  it('keeps malformed optional fields isolated from valid siblings through listBots', async () => {
    const { exec } = fakeExec({
      id: 'x',
      ok: true,
      result: {
        bots: [
          { id: 'b1', name: 'Good', avatar: 'mascot:B2', avatarColor: '#112233' },
          { id: 'b2', name: 'BadAvatar', avatar: 'https://example.invalid/a.png', avatarColor: '#445566' },
          { id: 'b3', name: 'BadColor', avatar: 'mascot:B2', avatarColor: 'red' },
          {
            id: 'b4',
            name: 'RemoteGood',
            avatar: '🦄',
            server: { name: 'server-a', on: 'server-a' }
          }
        ]
      }
    })
    const bots = await makeCli(exec).listBots()
    expect(bots).toHaveLength(4)
    expect(bots[0]).toMatchObject({ avatar: 'mascot:B2', avatarColor: '#112233' })
    expect(bots[1]).toMatchObject({ avatar: 'https://example.invalid/a.png', avatarColor: '#445566' })
    expect(bots[2]).toMatchObject({ avatar: 'mascot:B2', avatarColor: 'red' })
    expect(bots[3]).toMatchObject({
      name: 'RemoteGood',
      remote: true,
      avatar: '🦄'
    })
    expect(bots[3].avatarColor).toBeUndefined()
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
