import { describe, expect, it } from 'vitest'
import {
  DEFAULT_REMOTE_MAX_ENTRIES_PER_SERVER,
  DEFAULT_REMOTE_POLL_INTERVAL_MS,
  DEFAULT_REMOTE_THROTTLED_INTERVAL_MS,
  RemoteBackoffTracker,
  RemoteTracker,
  computeElapsedMs,
  computeRemoteBackoffDelay,
  computeRemotePollDelay,
  mapRemoteAgentState,
  positiveTimestamp,
  projectRemoteBotHomeWorkspace,
  projectRemoteWorktree,
  remoteAgentCompletionTimestamp,
  remoteAgentStartedAt,
  remoteAgentTimestamp,
  type RemoteCli
} from '../src/remote-tracker'
import {
  OrcaCliError,
  type BotInfo,
  type OrcaEnvironment,
  type OrcaRemoteAgent,
  type OrcaRemoteWorktree
} from '../src/cli'
import type { IslandItemView } from '../src/types'

const T0 = 1_700_000_000_000

function env(id: string, name: string): OrcaEnvironment {
  return { id, name, hostPlatform: 'linux', runtimeId: `rt-${id}`, endpoints: [] }
}

function agent(partial: Partial<OrcaRemoteAgent> = {}): OrcaRemoteAgent {
  return {
    paneKey: 'pane-1',
    address: 'term_1',
    state: 'working',
    agentType: 'claude',
    displayName: null,
    conversationName: '登录页任务',
    taskTitle: '实现登录页',
    orcaSessionId: 'sess-1',
    ...partial
  }
}

function worktree(partial: Partial<OrcaRemoteWorktree> = {}): OrcaRemoteWorktree {
  return {
    worktreeId: 'wt-1',
    displayName: 'feature/login',
    repo: 'app',
    path: '/srv/app',
    branch: 'feature/login',
    status: 'active',
    workspaceStatus: 'in-progress',
    sidebarStatus: 'active',
    unread: false,
    lastActivityAt: T0,
    liveTerminalCount: 1,
    environment: { id: 'env-a', name: 'remote-a' },
    agents: [],
    ...partial
  }
}

type MaybeAsync<T> = T | (() => T | Promise<T>)

interface FakeRemoteCli extends RemoteCli {
  environments: MaybeAsync<OrcaEnvironment[]>
  worktrees: Record<string, MaybeAsync<OrcaRemoteWorktree[]>>
  bots?: BotInfo[]
  calls: { environments: number; bots: number; worktrees: string[] }
}

function makeCli(): FakeRemoteCli {
  const cli: FakeRemoteCli = {
    environments: [],
    worktrees: {},
    calls: { environments: 0, bots: 0, worktrees: [] },
    async listEnvironments() {
      cli.calls.environments += 1
      return typeof cli.environments === 'function' ? await cli.environments() : cli.environments
    },
    async listWorktreePs(selector) {
      cli.calls.worktrees.push(selector)
      const value = cli.worktrees[selector] ?? []
      return typeof value === 'function' ? await value() : value
    },
    async listBots() {
      cli.calls.bots += 1
      return cli.bots ?? []
    }
  }
  return cli
}

function makeTracker(
  cli: FakeRemoteCli,
  options: Partial<ConstructorParameters<typeof RemoteTracker>[0]> = {}
) {
  const nowRef = { value: T0 }
  const changes: string[] = []
  const notified: IslandItemView[][] = []
  const logs: string[] = []
  const tracker = new RemoteTracker({
    cli,
    now: () => nowRef.value,
    log: (message) => logs.push(message),
    onChange: (reason) => changes.push(reason),
    onUnreadDone: (items) => notified.push(items),
    baseIntervalMs: 15_000,
    throttledIntervalMs: 60_000,
    recentWindowMs: 5 * 60_000,
    ...options
  })
  return { tracker, nowRef, changes, notified, logs }
}

describe('remote poll delay and backoff helpers', () => {
  it('throttles only while the island is hidden and Orca is visible and focused', () => {
    expect(computeRemotePollDelay({ islandVisible: true, orcaVisible: true, orcaFocused: true })).toEqual({
      delayMs: DEFAULT_REMOTE_POLL_INTERVAL_MS,
      throttled: false,
      reason: 'normal'
    })
    expect(computeRemotePollDelay({ islandVisible: false, orcaVisible: true, orcaFocused: true })).toEqual({
      delayMs: DEFAULT_REMOTE_THROTTLED_INTERVAL_MS,
      throttled: true,
      reason: 'island-hidden-orca-foreground'
    })
    expect(
      computeRemotePollDelay({ islandVisible: false, orcaVisible: false, orcaFocused: true }).throttled
    ).toBe(false)
    expect(
      computeRemotePollDelay({ islandVisible: false, orcaVisible: true, orcaFocused: false }).throttled
    ).toBe(false)
    expect(
      computeRemotePollDelay({ islandVisible: true, orcaVisible: true, orcaFocused: true }, 10, 5).delayMs
    ).toBe(1000)
  })

  it('backs off 30s -> 60s -> 120s cap', () => {
    expect(computeRemoteBackoffDelay(1)).toBe(30_000)
    expect(computeRemoteBackoffDelay(2)).toBe(60_000)
    expect(computeRemoteBackoffDelay(3)).toBe(120_000)
    expect(computeRemoteBackoffDelay(4)).toBe(120_000)
    expect(computeRemoteBackoffDelay(99)).toBe(120_000)
    expect(computeRemoteBackoffDelay(0)).toBe(30_000)
    expect(computeRemoteBackoffDelay(1, 5_000, 12_000)).toBe(5_000)
    expect(computeRemoteBackoffDelay(5, 5_000, 12_000)).toBe(12_000)
  })

  it('tracks per-server backoff, logs only escalating failures and resets on success', () => {
    const backoff = new RemoteBackoffTracker(30_000, 120_000)
    expect(backoff.shouldSkip('a', T0)).toBe(false)
    expect(backoff.recordFailure('a', T0, 'down')).toEqual({
      delayMs: 30_000,
      failures: 1,
      shouldLog: true
    })
    expect(backoff.shouldSkip('a', T0 + 29_999)).toBe(true)
    expect(backoff.shouldSkip('a', T0 + 30_000)).toBe(false)
    expect(backoff.shouldSkip('b', T0)).toBe(false)

    expect(backoff.recordFailure('a', T0 + 30_000, 'down').shouldLog).toBe(true)
    expect(backoff.recordFailure('a', T0 + 90_000, 'down')).toEqual({
      delayMs: 120_000,
      failures: 3,
      shouldLog: true
    })
    expect(backoff.recordFailure('a', T0 + 210_000, 'down')).toEqual({
      delayMs: 120_000,
      failures: 4,
      shouldLog: false
    })
    expect(backoff.get('a')).toMatchObject({ consecutiveFailures: 4, lastError: 'down' })

    backoff.recordSuccess('a', T0 + 400_000)
    expect(backoff.get('a')).toMatchObject({
      consecutiveFailures: 0,
      nextRetryAt: null,
      lastOkAt: T0 + 400_000,
      lastError: null
    })
    expect(backoff.shouldSkip('a', T0 + 400_000)).toBe(false)

    backoff.recordFailure('b', T0, 'x')
    backoff.prune(['a'])
    expect(backoff.get('b')).toBeUndefined()
    backoff.reset()
    expect(backoff.get('a')).toBeUndefined()
  })
})

describe('remote state mapping and projection', () => {
  it('maps remote agent/workspace state names', () => {
    expect(mapRemoteAgentState('working')).toBe('working')
    expect(mapRemoteAgentState('in_progress')).toBe('working')
    expect(mapRemoteAgentState('permission')).toBe('blocked')
    expect(mapRemoteAgentState('blocked')).toBe('blocked')
    expect(mapRemoteAgentState('waiting')).toBe('waiting')
    expect(mapRemoteAgentState('done')).toBe('done')
    expect(mapRemoteAgentState('done', 'failure')).toBe('failed')
    expect(mapRemoteAgentState('done', 'failed')).toBe('failed')
    expect(mapRemoteAgentState('done', 'success')).toBe('done')
    expect(mapRemoteAgentState('completed', 'failure')).toBe('failed')
    expect(mapRemoteAgentState('failed')).toBe('failed')
    expect(mapRemoteAgentState('idle')).toBeNull()
    expect(mapRemoteAgentState(undefined)).toBeNull()
  })

  it('projects an active working agent with server labels and an environment target', () => {
    const items = projectRemoteWorktree(
      worktree({ agents: [agent({ paneKey: 'pane-1', address: 'term_1' })] }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: 'remote:agent:remote-a:pane-1',
      state: 'working',
      title: '实现登录页',
      hostLabel: 'remote-a',
      agent: 'claude',
      workspaceId: 'wt-1',
      workspaceName: 'feature/login',
      terminalId: 'term_1',
      sessionId: 'sess-1',
      target: {
        type: 'terminal',
        terminalId: 'term_1',
        workspaceId: 'wt-1',
        environment: 'remote-a'
      }
    })
    expect(items[0].subtitle).toContain('远程 remote-a')
    expect(items[0].subtitle).toContain('feature/login')
  })

  it('maps workspace permission/waiting alerts and agent states to blocked/waiting', () => {
    const blocked = projectRemoteWorktree(
      worktree({ status: 'permission', agents: [agent({ state: 'working' })] }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(blocked[0].state).toBe('blocked')

    const waiting = projectRemoteWorktree(
      worktree({ status: 'waiting', agents: [agent({ state: 'working' })] }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(waiting[0].state).toBe('waiting')

    const agentWaiting = projectRemoteWorktree(
      worktree({ agents: [agent({ state: 'waiting' })] }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(agentWaiting[0].state).toBe('waiting')

    const agentBlocked = projectRemoteWorktree(
      worktree({ agents: [agent({ state: 'blocked' })] }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(agentBlocked[0].state).toBe('blocked')
  })

  it('filters inactive no-agent zombie worktrees and old inactive history', () => {
    expect(
      projectRemoteWorktree(
        worktree({ status: 'inactive', sidebarStatus: 'inactive', agents: [], lastActivityAt: T0 }),
        'remote-a',
        'remote-a',
        T0
      )
    ).toEqual([])
    expect(
      projectRemoteWorktree(
        worktree({
          status: 'inactive',
          sidebarStatus: 'inactive',
          agents: [agent({ state: 'done' })],
          lastActivityAt: T0 - 3_600_000
        }),
        'remote-a',
        'remote-a',
        T0
      )
    ).toEqual([])
  })

  it('keeps recently active inactive done agents and unread completions', () => {
    const recent = projectRemoteWorktree(
      worktree({
        status: 'inactive',
        sidebarStatus: 'inactive',
        agents: [agent({ state: 'done' })],
        lastActivityAt: T0 - 60_000
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(recent).toHaveLength(1)
    expect(recent[0]).toMatchObject({ state: 'done', recent: true, unreadFromSource: false })

    const unreadWorktree = projectRemoteWorktree(
      worktree({
        status: 'inactive',
        sidebarStatus: 'inactive',
        agents: [],
        unread: true,
        lastActivityAt: T0 - 86_400_000
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(unreadWorktree).toHaveLength(1)
    expect(unreadWorktree[0]).toMatchObject({
      id: 'remote:workspace:remote-a:wt-1',
      state: 'done',
      unreadFromSource: true,
      hostLabel: 'remote-a',
      target: { type: 'workspace', workspaceId: 'wt-1', environment: 'remote-a' }
    })
    expect(unreadWorktree[0].subtitle).toContain('远程 remote-a')
  })

  it('does not project status active with no agents as a working row; only status working does', () => {
    expect(
      projectRemoteWorktree(
        worktree({ status: 'active', sidebarStatus: 'active', agents: [], liveTerminalCount: 1 }),
        'remote-a',
        'remote-a',
        T0
      )
    ).toEqual([])

    const working = projectRemoteWorktree(
      worktree({ status: 'working', sidebarStatus: 'active', agents: [], liveTerminalCount: 1 }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(working).toHaveLength(1)
    expect(working[0]).toMatchObject({
      id: 'remote:workspace:remote-a:wt-1',
      state: 'working',
      target: { type: 'workspace', workspaceId: 'wt-1', environment: 'remote-a' }
    })
  })

  it('drops stale read done history on active worktrees and maps done+failure to failed', () => {
    const stale = projectRemoteWorktree(
      worktree({
        status: 'active',
        sidebarStatus: 'active',
        lastActivityAt: T0 - 3_600_000,
        agents: [agent({ state: 'done' })]
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(stale).toEqual([])

    const failed = projectRemoteWorktree(
      worktree({
        status: 'active',
        sidebarStatus: 'active',
        lastActivityAt: T0,
        agents: [agent({ state: 'done', outcome: 'failure' })]
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatchObject({ state: 'failed', recent: true })
  })

  it('keeps ids within 512 characters, preserves targets, and keeps null timestamps stable', () => {
    const longKey = `pane-${'x'.repeat(700)}`
    const items = projectRemoteWorktree(
      worktree({
        status: 'working',
        lastActivityAt: null,
        agents: [agent({ paneKey: longKey, address: longKey, state: 'working' })]
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(items[0].id.length).toBeLessThanOrEqual(512)
    expect(items[0].startedAt).toBe(0)
    expect(items[0].updatedAt).toBe(0)
    expect(items[0].target).toMatchObject({ environment: 'remote-a' })

    const later = projectRemoteWorktree(
      worktree({
        status: 'working',
        lastActivityAt: null,
        agents: [agent({ paneKey: longKey, address: longKey, state: 'working' })]
      }),
      'remote-a',
      'remote-a',
      T0 + 900_000
    )
    expect(later[0].updatedAt).toBe(items[0].updatedAt)
    expect(later[0].id).toBe(items[0].id)
  })
})

describe('RemoteTracker discovery and polling', () => {
  it('discovers paired servers and merges bot server entries without duplicates', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a'), env('env-b', 'remote-b'), env('bad/id', 'bad/name')]
    cli.worktrees = {
      'remote-a': [worktree({ worktreeId: 'wt-a', agents: [agent({ paneKey: 'pane-a', state: 'working' })] })],
      'remote-b': [worktree({ worktreeId: 'wt-b', environment: { id: 'env-b', name: 'remote-b' }, agents: [agent({ paneKey: 'pane-b', state: 'blocked' })] })],
      'remote-c': [worktree({ worktreeId: 'wt-c', environment: { id: '', name: 'remote-c' }, agents: [agent({ paneKey: 'pane-c', state: 'waiting' })] })]
    }
    const { tracker } = makeTracker(cli, {
      discoverBotServers: async () => [
        { name: 'remote-b', on: 'remote-b' },
        { name: 'remote-c', on: 'remote-c' },
        { name: 'bad/selector', on: 'bad/selector' }
      ],
      getRemoteBotCount: () => 4
    })
    await tracker.pollNow()
    expect(cli.calls.worktrees).toEqual(['remote-a', 'remote-b', 'remote-c'])
    expect(tracker.getServers().map((server) => server.selector)).toEqual(['remote-a', 'remote-b', 'remote-c'])
    const status = tracker.getStatus()
    expect(status).toMatchObject({
      enabled: true,
      ok: true,
      servers: 3,
      online: 3,
      backoff: 0,
      agents: 3,
      bots: 4,
      items: 3,
      lastPolledAt: T0
    })
    expect(status.serverList.map((server) => server.name)).toEqual(['remote-a', 'remote-b', 'remote-c'])
    expect(tracker.getEntries().map((item) => `${item.hostLabel}:${item.state}`).sort()).toEqual([
      'remote-a:working',
      'remote-b:blocked',
      'remote-c:waiting'
    ])
  })

  it('falls back to `bot list` server entries for discovery and caps servers', async () => {
    const cli = makeCli()
    cli.environments = []
    cli.bots = [
      { id: 'b1', name: 'RemoteBot', agent: 'claude', paused: false, remote: true, server: { name: 'remote-a', on: 'remote-a' } },
      { id: 'b2', name: 'LocalBot', agent: 'claude', paused: false, remote: false }
    ]
    cli.worktrees = { 'remote-a': [worktree({ agents: [agent()] })] }
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(cli.calls.bots).toBe(1)
    expect(cli.calls.worktrees).toEqual(['remote-a'])
    expect(tracker.getStatus().servers).toBe(1)

    const cappedCli = makeCli()
    cappedCli.environments = [env('e1', 's1'), env('e2', 's2'), env('e3', 's3')]
    const { tracker: capped } = makeTracker(cappedCli, { maxServers: 2 })
    await capped.pollNow()
    expect(capped.getStatus().servers).toBe(2)
    expect(cappedCli.calls.worktrees).toEqual(['s1', 's2'])
  })

  it('applies adaptive intervals and exposes throttled status', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    cli.worktrees = { 'remote-a': [worktree({ agents: [agent()] })] }
    const { tracker, changes } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getStatus()).toMatchObject({ pollIntervalMs: 15_000, throttled: false })
    tracker.setAdaptiveState({ islandVisible: false, orcaVisible: true, orcaFocused: true })
    expect(tracker.getStatus()).toMatchObject({ pollIntervalMs: 60_000, throttled: true })
    expect(changes).toContain('adaptive')
  })

  it('backs off an offline server independently without disturbing healthy servers', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a'), env('env-b', 'remote-b')]
    let remoteAOk = false
    cli.worktrees = {
      'remote-a': async () => {
        if (!remoteAOk) throw new Error('remote-a unreachable')
        return [worktree({ worktreeId: 'wt-a', agents: [agent({ paneKey: 'pane-a', state: 'working' })] })]
      },
      'remote-b': [worktree({ worktreeId: 'wt-b', agents: [agent({ paneKey: 'pane-b', state: 'working' })] })]
    }
    const { tracker, nowRef, logs } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries().map((item) => item.id)).toEqual(['remote:agent:remote-b:pane-b'])
    let status = tracker.getStatus()
    expect(status).toMatchObject({ ok: false, online: 1, backoff: 1, servers: 2 })
    expect(status.lastError).toContain('remote-a')
    expect(status.serverList.find((server) => server.name === 'remote-a')).toMatchObject({
      state: 'backoff',
      consecutiveFailures: 1,
      nextRetryAt: T0 + 30_000,
      lastError: 'remote-a unreachable'
    })
    expect(status.serverList.find((server) => server.name === 'remote-b')).toMatchObject({
      state: 'online',
      consecutiveFailures: 0
    })
    expect(logs).toHaveLength(1)

    // Inside the backoff window remote-a is skipped, remote-b still polls.
    nowRef.value = T0 + 15_000
    await tracker.pollNow()
    expect(cli.calls.worktrees.filter((sel) => sel === 'remote-a')).toHaveLength(1)
    expect(cli.calls.worktrees.filter((sel) => sel === 'remote-b')).toHaveLength(2)
    expect(tracker.getEntries().map((item) => item.id)).toEqual(['remote:agent:remote-b:pane-b'])
    expect(logs).toHaveLength(1)

    // 30s -> 60s -> 120s cap escalation, logging stops at three failures.
    nowRef.value = T0 + 30_000
    await tracker.pollNow()
    expect(tracker.getStatus().serverList.find((server) => server.name === 'remote-a')).toMatchObject({
      state: 'backoff',
      consecutiveFailures: 2,
      nextRetryAt: T0 + 90_000
    })
    expect(logs).toHaveLength(2)
    nowRef.value = T0 + 90_000
    await tracker.pollNow()
    expect(tracker.getStatus().serverList.find((server) => server.name === 'remote-a')).toMatchObject({
      state: 'backoff',
      consecutiveFailures: 3,
      nextRetryAt: T0 + 210_000
    })
    expect(logs).toHaveLength(3)
    nowRef.value = T0 + 210_000
    await tracker.pollNow()
    expect(tracker.getStatus().serverList.find((server) => server.name === 'remote-a')).toMatchObject({
      state: 'backoff',
      consecutiveFailures: 4,
      nextRetryAt: T0 + 330_000
    })
    expect(logs).toHaveLength(3)

    // Recovery resets the server to online and restores its rows.
    remoteAOk = true
    nowRef.value = T0 + 330_000
    await tracker.pollNow()
    status = tracker.getStatus()
    expect(status).toMatchObject({ ok: true, online: 2, backoff: 0 })
    expect(status.serverList.find((server) => server.name === 'remote-a')).toMatchObject({
      state: 'online',
      consecutiveFailures: 0,
      nextRetryAt: null,
      lastError: null
    })
    expect(tracker.getEntries().map((item) => item.id).sort()).toEqual([
      'remote:agent:remote-a:pane-a',
      'remote:agent:remote-b:pane-b'
    ])
    expect(logs).toHaveLength(3)
  })

  it('bounds remote poll concurrency across servers', async () => {
    const cli = makeCli()
    cli.environments = Array.from({ length: 6 }, (_, index) => env(`e${index}`, `remote-${index}`))
    const active = { current: 0, max: 0 }
    for (let index = 0; index < 6; index += 1) {
      cli.worktrees[`remote-${index}`] = async () => {
        active.current += 1
        active.max = Math.max(active.max, active.current)
        await new Promise((resolve) => setTimeout(resolve, 4))
        active.current -= 1
        return [worktree({ worktreeId: `wt-${index}`, agents: [agent({ paneKey: `pane-${index}` })] })]
      }
    }
    const { tracker } = makeTracker(cli, { maxConcurrency: 3 })
    await tracker.pollNow()
    expect(active.max).toBeLessThanOrEqual(3)
    expect(active.max).toBeGreaterThanOrEqual(1)
    expect(cli.calls.worktrees).toHaveLength(6)
    expect(tracker.getStatus().agents).toBe(6)
  })

  it('sanitizes discovery errors and reports them in status', async () => {
    const cli = makeCli()
    cli.environments = async () => {
      throw new Error('boom\u001b[31m\u0000\nsecond line')
    }
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    const status = tracker.getStatus()
    expect(status.ok).toBe(false)
    expect(status.servers).toBe(0)
    expect(status.lastError).not.toContain('\u001b')
    expect(status.lastError).not.toContain('\u0000')
    expect(status.lastError).toContain('second line')
  })
})

describe('RemoteTracker unread completion and lifecycle', () => {
  it('marks completion unread once, notifies after the first poll and clears on markRead/markAllRead', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let agentState = 'working'
    let agentUpdatedAt = T0
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          lastActivityAt: T0,
          agents: [agent({ paneKey: 'pane-1', state: agentState, updatedAt: agentUpdatedAt })]
        })
      ]
    }
    const { tracker, notified, nowRef, changes } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'working', unread: false })
    expect(notified).toEqual([])

    // working -> done: unread + one notification.
    agentState = 'done'
    agentUpdatedAt = T0 + 15_000
    nowRef.value = T0 + 15_000
    await tracker.pollNow()
    let row = tracker.getEntries()[0]
    expect(row).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(1)
    expect(notified[0][0]).toMatchObject({ id: 'remote:agent:remote-a:pane-1', hostLabel: 'remote-a' })
    expect(changes).toContain('poll')

    // Repeating the same done state keeps unread but does not re-notify.
    nowRef.value = T0 + 30_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(1)

    // markRead clears it and it stays cleared across polls.
    expect(tracker.markRead('remote:agent:remote-a:pane-1')).toBe(true)
    expect(tracker.markRead('remote:agent:remote-a:pane-1')).toBe(false)
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: false })
    nowRef.value = T0 + 45_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: false })
    expect(notified).toHaveLength(1)

    // done -> failed with a newer Agent-level timestamp: new completion + notify.
    agentState = 'failed'
    agentUpdatedAt = T0 + 60_000
    nowRef.value = T0 + 60_000
    await tracker.pollNow()
    row = tracker.getEntries()[0]
    expect(row).toMatchObject({ state: 'failed', unread: true })
    expect(notified).toHaveLength(2)

    // markAllRead clears every unread row.
    expect(tracker.markAllRead()).toBe(true)
    expect(tracker.markAllRead()).toBe(false)
    expect(tracker.getEntries()[0].unread).toBe(false)
  })

  it('keeps the first poll quiet and marks source-unread completions unread without notifying', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    cli.worktrees = {
      'remote-a': [
        worktree({
          worktreeId: 'wt-u',
          unread: true,
          agents: [agent({ paneKey: 'pane-u', state: 'done' })]
        })
      ]
    }
    const { tracker, notified } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: true })
    expect(notified).toEqual([])
  })

  it('does not mark historical read done rows unread merely because the worktree became active', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let trees: OrcaRemoteWorktree[] = []
    cli.worktrees = { 'remote-a': () => trees }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()).toEqual([])

    trees = [
      worktree({
        worktreeId: 'wt-new',
        status: 'active',
        lastActivityAt: T0 + 15_000,
        agents: [agent({ paneKey: 'pane-new', state: 'done' })]
      })
    ]
    nowRef.value = T0 + 15_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: false })
    expect(notified).toEqual([])

    // Even with a newer updatedAt, a row that was filtered out in the previous
    // successful poll must not resurrect as unread/notified.
    trees = [
      worktree({
        worktreeId: 'wt-new',
        status: 'inactive',
        sidebarStatus: 'inactive',
        lastActivityAt: T0 - 3_600_000,
        agents: [agent({ paneKey: 'pane-new', state: 'done' })]
      })
    ]
    nowRef.value = T0 + 30_000
    await tracker.pollNow()
    expect(tracker.getEntries()).toEqual([])
    trees = [
      worktree({
        worktreeId: 'wt-new',
        status: 'active',
        lastActivityAt: T0 + 45_000,
        agents: [agent({ paneKey: 'pane-new', state: 'done' })]
      })
    ]
    nowRef.value = T0 + 45_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: false })
    expect(notified).toEqual([])
  })

  it('disables cleanly and resumes polling when re-enabled', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    cli.worktrees = { 'remote-a': [worktree({ agents: [agent({ state: 'working' })] })] }
    const { tracker, changes } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getStatus()).toMatchObject({ enabled: true, servers: 1, items: 1 })

    tracker.setEnabled(false)
    expect(tracker.getStatus()).toMatchObject({
      enabled: false,
      servers: 0,
      agents: 0,
      items: 0,
      lastPolledAt: null
    })
    expect(tracker.getEntries()).toEqual([])
    const callsBefore = cli.calls.worktrees.length
    await tracker.pollNow()
    expect(cli.calls.worktrees).toHaveLength(callsBefore)

    tracker.setEnabled(true)
    await tracker.pollNow()
    expect(tracker.getStatus()).toMatchObject({ enabled: true, servers: 1, items: 1 })
    expect(changes).toContain('disabled')
    expect(changes).toContain('enabled')
  })

  it('starts and stops its timer loop with the adaptive interval', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    cli.worktrees = { 'remote-a': [] }
    const timers: { callback: () => void; ms: number; cleared: boolean }[] = []
    const { tracker } = makeTracker(cli, {
      setTimer: (callback, ms) => {
        const entry = { callback, ms, cleared: false }
        timers.push(entry)
        return entry as unknown as ReturnType<typeof setTimeout>
      },
      clearTimer: (timer) => {
        ;(timer as unknown as { cleared: boolean }).cleared = true
      }
    })
    tracker.start()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(timers).toHaveLength(1)
    expect(timers[0].ms).toBe(15_000)
    tracker.setAdaptiveState({ islandVisible: false, orcaVisible: true, orcaFocused: true })
    expect(timers[0].cleared).toBe(true)
    expect(timers[1].ms).toBe(60_000)
    tracker.stop()
    expect(timers[1].cleared).toBe(true)
  })
})


async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timed out')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

describe('P1 regressions — failure outcomes, recovery, generation and backoff timing', () => {
  it('P1-1 maps real worktree ps done + mainAgent.outcome failure to failed and notifies as failure', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let state = 'working'
    let outcome: string | undefined
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'active',
          lastActivityAt: T0,
          agents: [agent({ paneKey: 'pane-1', state, ...(outcome ? { outcome } : {}) })]
        })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0].state).toBe('working')

    state = 'done'
    outcome = 'failure'
    nowRef.value = T0 + 15_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'failed', unread: true })
    expect(tracker.getCounts()).toMatchObject({ failed: 1, done: 0 })
    expect(notified).toHaveLength(1)
    expect(notified[0][0]).toMatchObject({ state: 'failed' })
  })

  it('P1-2 preserves previous states across failures/backoff so recovery never re-notifies or flips read rows', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let mode: 'working' | 'done' | 'offline' = 'working'
    let lastActivity = T0
    cli.worktrees = {
      'remote-a': async () => {
        if (mode === 'offline') throw new Error('remote-a unreachable')
        return [
          worktree({
            worktreeId: 'wt-1',
            status: 'active',
            lastActivityAt: lastActivity,
            agents: [agent({ paneKey: 'pane-1', state: mode })]
          })
        ]
      }
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'working' })

    mode = 'done'
    nowRef.value = T0 + 1_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(1)

    // Server fails, then is skipped in backoff, then recovers with the same done row.
    mode = 'offline'
    nowRef.value = T0 + 2_000
    await tracker.pollNow()
    expect(tracker.getEntries()).toEqual([])
    expect(notified).toHaveLength(1)
    expect(tracker.getStatus().lastError).toContain('remote-a unreachable')

    const callsBeforeSkip = cli.calls.worktrees.length
    nowRef.value = T0 + 10_000
    await tracker.pollNow()
    expect(cli.calls.worktrees).toHaveLength(callsBeforeSkip)
    expect(tracker.getEntries()).toEqual([])

    mode = 'done'
    nowRef.value = T0 + 32_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(1)

    // Now chase the read state through another failure/backoff/recovery cycle.
    expect(tracker.markRead('remote:agent:remote-a:pane-1')).toBe(true)
    mode = 'offline'
    nowRef.value = T0 + 33_000
    await tracker.pollNow()
    expect(tracker.getEntries()).toEqual([])
    expect(notified).toHaveLength(1)

    // Even if lastActivityAt advanced while the server was offline, recovery
    // must not flip the read row back to unread or re-notify.
    lastActivity = T0 + 40_000
    mode = 'done'
    nowRef.value = T0 + 63_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: false })
    expect(notified).toHaveLength(1)
  })

  it('P1-2 initializes each server independently: an offline-then-online server baselines quietly', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a'), env('env-b', 'remote-b')]
    let remoteAOnline = false
    let remoteBState = 'working'
    cli.worktrees = {
      'remote-a': async () => {
        if (!remoteAOnline) throw new Error('remote-a offline')
        return [
          worktree({
            worktreeId: 'wt-a',
            environment: { id: 'env-a', name: 'remote-a' },
            unread: true,
            lastActivityAt: T0,
            agents: [agent({ paneKey: 'pane-a', state: 'done' })]
          })
        ]
      },
      'remote-b': () => [
        worktree({
          worktreeId: 'wt-b',
          environment: { id: 'env-b', name: 'remote-b' },
          lastActivityAt: T0,
          agents: [agent({ paneKey: 'pane-b', state: remoteBState })]
        })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries().map((item) => item.id)).toEqual(['remote:agent:remote-b:pane-b'])
    expect(notified).toEqual([])

    // remote-a succeeds for the first time (quiet baseline despite source unread);
    // remote-b performs a real working -> done transition and notifies.
    remoteAOnline = true
    remoteBState = 'done'
    // remote-a is still in its 30 s backoff from the failed first poll.
    nowRef.value = T0 + 30_000
    await tracker.pollNow()
    const rows = tracker.getEntries()
    expect(rows.find((row) => row.id === 'remote:agent:remote-a:pane-a')).toMatchObject({
      state: 'done',
      unread: true
    })
    expect(rows.find((row) => row.id === 'remote:agent:remote-b:pane-b')).toMatchObject({
      state: 'done',
      unread: true
    })
    expect(notified).toHaveLength(1)
    expect(notified[0].map((item) => item.id)).toEqual(['remote:agent:remote-b:pane-b'])

    // A repeat poll keeps the baseline quiet too.
    nowRef.value = T0 + 45_000
    await tracker.pollNow()
    expect(notified).toHaveLength(1)
  })

  it('P1-1 multi-agent active worktree: worktree lastActivityAt advances never flip read done Agent A or re-notify', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let lastActivity = T0
    let agentAState = 'working'
    let agentAUpdatedAt = T0
    let agentBUpdatedAt = T0
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          sidebarStatus: 'active',
          lastActivityAt: lastActivity,
          agents: [
            agent({
              paneKey: 'pane-a',
              address: 'term_a',
              state: agentAState,
              updatedAt: agentAUpdatedAt
            }),
            agent({
              paneKey: 'pane-b',
              address: 'term_b',
              state: 'working',
              updatedAt: agentBUpdatedAt
            })
          ]
        })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(notified).toEqual([])

    // Agent A working -> done (real transition): one completion notification.
    agentAState = 'done'
    agentAUpdatedAt = T0 + 1_000
    lastActivity = T0 + 1_000
    agentBUpdatedAt = T0 + 1_000
    nowRef.value = T0 + 1_000
    await tracker.pollNow()
    const agentARow = () => tracker.getEntries().find((row) => row.id === 'remote:agent:remote-a:pane-a')!
    expect(agentARow()).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(1)
    expect(tracker.markRead(agentARow().id)).toBe(true)

    // Agent B keeps working and advances the worktree lastActivityAt twice
    // while Agent A's own timestamp stays unchanged: Agent A stays read.
    agentBUpdatedAt = T0 + 2_000
    lastActivity = T0 + 2_000
    nowRef.value = T0 +2_000
    await tracker.pollNow()
    expect(agentARow()).toMatchObject({ state: 'done', unread: false })
    expect(notified).toHaveLength(1)

    agentBUpdatedAt = T0 + 3_000
    lastActivity = T0 + 3_000
    nowRef.value = T0 + 3_000
    await tracker.pollNow()
    expect(agentARow()).toMatchObject({ state: 'done', unread: false })
    expect(notified).toHaveLength(1)

    // Agent A's own updatedAt genuinely advances while read -> one new notify.
    agentAUpdatedAt = T0 + 5_000
    lastActivity = T0 + 4_000
    agentBUpdatedAt = T0 + 4_000
    nowRef.value = T0 + 4_000
    await tracker.pollNow()
    expect(agentARow()).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(2)

    // Already unread: another Agent-level advance keeps unread without re-notifying.
    agentAUpdatedAt = T0 + 6_000
    lastActivity = T0 + 5_000
    agentBUpdatedAt = T0 + 5_000
    nowRef.value = T0 + 5_000
    await tracker.pollNow()
    expect(agentARow()).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(2)
  })

  it('P1-1 treats mainAgent.stateStartedAt advancement as a real completion, notifying only when read', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let mainStartedAt = T0
    let lastActivity = T0
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: lastActivity,
          agents: [
            agent({
              paneKey: 'pane-1',
              state: 'done',
              mainAgentState: 'done',
              mainAgentStateStartedAt: mainStartedAt
            })
          ]
        })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: false })
    expect(notified).toEqual([])

    // Worktree lastActivityAt alone does not count as an Agent completion.
    lastActivity = T0 + 500
    nowRef.value = T0 + 500
    await tracker.pollNow()
    expect(tracker.getEntries()[0].unread).toBe(false)
    expect(notified).toEqual([])

    // mainAgent.stateStartedAt really advances -> one notification.
    mainStartedAt = T0 + 1_000
    lastActivity = T0 + 1_000
    nowRef.value = T0 + 1_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(1)

    // Another advance while still unread keeps unread but does not re-notify.
    mainStartedAt = T0 + 2_000
    lastActivity = T0 + 2_000
    nowRef.value = T0 + 2_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(1)

    expect(tracker.markRead('remote:agent:remote-a:pane-1')).toBe(true)
    mainStartedAt = T0 + 3_000
    lastActivity = T0 + 3_000
    nowRef.value = T0 + 3_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: true })
    expect(notified).toHaveLength(2)
  })

  it('P1-1 worktree lastActivityAt advancing alone never notifies a terminal Agent', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let lastActivity = T0
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: lastActivity,
          agents: [agent({ paneKey: 'pane-1', state: 'done', updatedAt: T0 })]
        })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: false })
    lastActivity = T0 + 1_000
    nowRef.value = T0 + 15_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'done', unread: false })
    expect(notified).toEqual([])
  })

  it('P1-3 discards an in-flight poll when disabled or stopped mid-flight', async () => {
    const makeDeferredCli = () => {
      const cli = makeCli()
      cli.environments = [env('env-a', 'remote-a')]
      let resolveTrees: (value: OrcaRemoteWorktree[]) => void = () => {}
      cli.worktrees = {
        'remote-a': () =>
          new Promise<OrcaRemoteWorktree[]>((resolve) => {
            resolveTrees = resolve
          })
      }
      return { cli, resolve: (value: OrcaRemoteWorktree[]) => resolveTrees(value) }
    }

    // setEnabled(false) mid-flight must not resurrect rows.
    const disabled = makeDeferredCli()
    const { tracker: t1 } = makeTracker(disabled.cli)
    const pending1 = t1.pollNow()
    await waitUntil(() => disabled.cli.calls.worktrees.length === 1)
    t1.setEnabled(false)
    disabled.resolve([worktree({ agents: [agent({ state: 'working' })] })])
    await pending1
    expect(t1.getEntries()).toEqual([])
    expect(t1.getStatus()).toMatchObject({ enabled: false, items: 0, servers: 0 })

    // stop() mid-flight must also discard the late result.
    const stopped = makeDeferredCli()
    const { tracker: t2 } = makeTracker(stopped.cli)
    t2.start()
    const pending2 = t2.pollNow()
    await waitUntil(() => stopped.cli.calls.worktrees.length === 1)
    t2.stop()
    stopped.resolve([worktree({ agents: [agent({ state: 'working' })] })])
    await pending2
    expect(t2.getEntries()).toEqual([])
  })

  it('P1-4 commits and notifies a healthy server while another server hangs', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a'), env('env-b', 'remote-b')]
    let stateA = 'working'
    let stateB = 'working'
    let resolveA: ((value: OrcaRemoteWorktree[]) => void) | null = null
    cli.worktrees = {
      'remote-a': () => {
        if (resolveA === null) {
          return [worktree({ worktreeId: 'wt-a', environment: { id: 'env-a', name: 'remote-a' }, agents: [agent({ paneKey: 'pane-a', state: stateA })] })]
        }
        return new Promise<OrcaRemoteWorktree[]>((resolve) => {
          resolveA = (value) => {
            resolveA = null
            resolve(value)
          }
        })
      },
      'remote-b': () => [
        worktree({ worktreeId: 'wt-b', environment: { id: 'env-b', name: 'remote-b' }, agents: [agent({ paneKey: 'pane-b', state: stateB })] })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()).toHaveLength(2)

    // Make remote-a hang; remote-b finishes working -> done.
    let releaseA: (value: OrcaRemoteWorktree[]) => void = () => {}
    cli.worktrees['remote-a'] = () =>
      new Promise<OrcaRemoteWorktree[]>((resolve) => {
        releaseA = resolve
      })
    stateB = 'done'
    nowRef.value = T0 + 15_000
    let settled = false
    const pending = tracker.pollNow().then(() => {
      settled = true
    })
    await waitUntil(() => notified.length === 1)
    // remote-b's done row + notification landed while remote-a is still pending.
    expect(tracker.getEntries().find((row) => row.id === 'remote:agent:remote-b:pane-b')).toMatchObject({
      state: 'done',
      unread: true
    })
    expect(notified[0][0].id).toBe('remote:agent:remote-b:pane-b')
    expect(settled).toBe(false)

    stateA = 'working'
    releaseA([worktree({ worktreeId: 'wt-a', environment: { id: 'env-a', name: 'remote-a' }, agents: [agent({ paneKey: 'pane-a', state: stateA })] })])
    await pending
    expect(tracker.getEntries().some((row) => row.id === 'remote:agent:remote-a:pane-a')).toBe(true)
  })

  it('P1-4 measures backoff from failure completion time, not poll start', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let rejectCall: (error: unknown) => void = () => {}
    cli.worktrees = {
      'remote-a': () =>
        new Promise<OrcaRemoteWorktree[]>((_resolve, reject) => {
          rejectCall = reject
        })
    }
    const { tracker, nowRef } = makeTracker(cli)
    const pending = tracker.pollNow()
    await waitUntil(() => cli.calls.worktrees.length === 1)
    // The call hangs for 15 s before failing.
    nowRef.value = T0 + 15_000
    rejectCall(new Error('timeout after 15s'))
    await pending
    const server = tracker.getStatus().serverList[0]
    expect(server).toMatchObject({
      state: 'backoff',
      consecutiveFailures: 1,
      nextRetryAt: T0 + 15_000 + 30_000
    })

    // Inside the window (T0 + 40_000) the retry is skipped; at +30 s it runs.
    nowRef.value = T0 + 44_999
    await tracker.pollNow()
    expect(cli.calls.worktrees).toHaveLength(1)
    nowRef.value = T0 + 45_000
    rejectCall = () => {}
    cli.worktrees['remote-a'] = () => [worktree({ worktreeId: 'wt-1', agents: [agent({ state: 'working' })] })]
    await tracker.pollNow()
    expect(cli.calls.worktrees).toHaveLength(2)
  })

  it('P2 freezes terminal elapsedMs, keeps null-timestamp rows stable and sanitizes error codes', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let state = 'working'
    let lastActivity: number | null = T0
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          lastActivityAt: lastActivity,
          agents: [agent({ paneKey: 'pane-1', state })]
        })
      ]
    }
    const { tracker, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ updatedAt: T0 })
    const workingElapsed = tracker.getEntries()[0].elapsedMs
    nowRef.value = T0 + 10_000
    expect(tracker.getEntries()[0].elapsedMs).toBeGreaterThan(workingElapsed)

    state = 'done'
    nowRef.value = T0 + 15_000
    await tracker.pollNow()
    const terminal = tracker.getEntries()[0]
    expect(terminal.state).toBe('done')
    const frozen = terminal.elapsedMs
    nowRef.value = T0 + 3600_000
    expect(tracker.getEntries()[0].elapsedMs).toBe(frozen)

    // lastActivityAt null must not rewrite updatedAt to now on every poll.
    lastActivity = null
    state = 'working'
    nowRef.value = T0 + 3600_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ updatedAt: 0, startedAt: 0 })
    nowRef.value = T0 + 3600_000 + 60_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ updatedAt: 0, startedAt: 0 })

    // OrcaCliError codes are sanitized like messages.
    cli.worktrees = {
      'remote-a': async () => {
        throw new OrcaCliError('bad\u001b[31m\u0000code', 'fail\u001b[0m')
      }
    }
    nowRef.value += 60_000
    await tracker.pollNow()
    const status = tracker.getStatus()
    expect(status.lastError).not.toContain('\u001b')
    expect(status.lastError).not.toContain('\u0000')
    expect(status.lastError).toContain('bad')
    expect(status.lastError).toContain('code')
  })
})


describe('P2-a, P2-b and Low-2 regressions', () => {
  it('P2-a prefers mainAgentState over child state and maps folded done+failure to failed', async () => {
    const failed = projectRemoteWorktree(
      worktree({
        status: 'active',
        lastActivityAt: T0,
        agents: [agent({ state: 'working', mainAgentState: 'done', outcome: 'failure', updatedAt: T0 })]
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(failed[0].state).toBe('failed')

    const stillWorking = projectRemoteWorktree(
      worktree({
        status: 'active',
        lastActivityAt: T0,
        agents: [agent({ state: 'done', mainAgentState: 'working', updatedAt: T0 })]
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(stillWorking[0].state).toBe('working')

    // End-to-end: child state stays 'working' while folded mainAgent finishes with failure.
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let mainAgentState = 'working'
    let outcome: string | undefined
    let updatedAt = T0
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: updatedAt,
          agents: [
            agent({
              paneKey: 'pane-1',
              state: 'working',
              mainAgentState,
              ...(outcome ? { outcome } : {}),
              updatedAt
            })
          ]
        })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0].state).toBe('working')

    mainAgentState = 'done'
    outcome = 'failure'
    updatedAt = T0 + 1_000
    nowRef.value = T0 + 1_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'failed', unread: true })
    expect(notified).toHaveLength(1)
    expect(notified[0][0].state).toBe('failed')
  })

  it('P2-b freezes real elapsedMs from active previous.startedAt / stateStartedAt and persists', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let state = 'working'
    let stateStartedAt: number | null = T0
    let updatedAt = T0
    let lastActivity = T0
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: lastActivity,
          agents: [
            agent({
              paneKey: 'pane-1',
              state,
              ...(stateStartedAt !== null ? { stateStartedAt } : {}),
              updatedAt
            })
          ]
        })
      ]
    }
    const { tracker, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'working', startedAt: T0 })

    state = 'done'
    stateStartedAt = T0 + 4_000
    updatedAt = T0 + 5_000
    lastActivity = T0 + 5_000
    nowRef.value = T0 + 5_000
    await tracker.pollNow()
    let row = tracker.getEntries()[0]
    // Completion clock uses stateStartedAt (the terminal transition time), not updatedAt.
    expect(row).toMatchObject({ state: 'done', elapsedMs: 4_000, finishedAt: T0 + 4_000 })

    // Later polls (even with worktree lastActivityAt moving) keep the frozen duration.
    lastActivity = T0 + 60_000
    nowRef.value = T0 + 60_000
    await tracker.pollNow()
    row = tracker.getEntries()[0]
    expect(row).toMatchObject({ state: 'done', elapsedMs: 4_000, finishedAt: T0 + 4_000 })

    // A terminal row first seen with Agent stateStartedAt/updatedAt computes elapsed directly.
    const baselineCli = makeCli()
    baselineCli.environments = [env('env-a', 'remote-a')]
    baselineCli.worktrees = {
      'remote-a': [
        worktree({
          worktreeId: 'wt-b',
          status: 'working',
          lastActivityAt: T0 + 3_000,
          agents: [
            agent({
              paneKey: 'pane-base',
              state: 'done',
              stateStartedAt: T0,
              updatedAt: T0 + 3_000
            })
          ]
        })
      ]
    }
    const { tracker: baseline } = makeTracker(baselineCli)
    await baseline.pollNow()
    expect(baseline.getEntries()[0]).toMatchObject({
      state: 'done',
      elapsedMs: 0,
      startedAt: T0,
      finishedAt: T0
    })

    // When stateStartedAt is missing, an ordinary terminal row falls back to updatedAt.
    const fallbackCli = makeCli()
    fallbackCli.environments = [env('env-a', 'remote-a')]
    fallbackCli.worktrees = {
      'remote-a': [
        worktree({
          worktreeId: 'wt-fb',
          status: 'working',
          lastActivityAt: T0 + 3_000,
          agents: [agent({ paneKey: 'pane-fb', state: 'done', updatedAt: T0 + 3_000 })]
        })
      ]
    }
    const { tracker: fallback } = makeTracker(fallbackCli)
    await fallback.pollNow()
    expect(fallback.getEntries()[0]).toMatchObject({ state: 'done', finishedAt: T0 + 3_000 })

    // finishedAt earlier than startedAt clamps elapsedMs to 0.
    const clampCli = makeCli()
    clampCli.environments = [env('env-a', 'remote-a')]
    let clampState = 'working'
    let clampStartedAt: number | null = T0 + 10_000
    let clampUpdatedAt = T0 + 10_000
    clampCli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-c',
          status: 'working',
          lastActivityAt: clampUpdatedAt,
          agents: [
            agent({
              paneKey: 'pane-clamp',
              state: clampState,
              ...(clampStartedAt !== null ? { stateStartedAt: clampStartedAt } : {}),
              updatedAt: clampUpdatedAt
            })
          ]
        })
      ]
    }
    const { tracker: clampTracker, nowRef: clampNow } = makeTracker(clampCli)
    await clampTracker.pollNow()
    clampState = 'done'
    clampStartedAt = null
    clampUpdatedAt = T0 + 5_000
    clampNow.value = T0 + 12_000
    await clampTracker.pollNow()
    expect(clampTracker.getEntries()[0]).toMatchObject({ state: 'done', elapsedMs: 0 })
  })

  it('Low-2 caps per-server rows by priority (blocked/waiting > working > unread > newest updatedAt)', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let phase = 1
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: phase === 1 ? T0 : T0 + 1_000,
          agents:
            phase === 1
              ? [
                  agent({ paneKey: 'pane-a', state: 'working', updatedAt: T0 }),
                  agent({ paneKey: 'pane-b', state: 'working', updatedAt: T0 }),
                  agent({ paneKey: 'pane-c', state: 'working', updatedAt: T0 }),
                  agent({ paneKey: 'pane-d', state: 'done', updatedAt: T0 }),
                  agent({ paneKey: 'pane-e', state: 'done', updatedAt: T0 })
                ]
              : [
                  agent({ paneKey: 'pane-a', state: 'blocked', updatedAt: T0 + 1_000 }),
                  agent({ paneKey: 'pane-b', state: 'working', updatedAt: T0 + 1_000 }),
                  agent({ paneKey: 'pane-c', state: 'done', updatedAt: T0 + 1_000 }),
                  agent({ paneKey: 'pane-d', state: 'done', updatedAt: T0 }),
                  agent({ paneKey: 'pane-e', state: 'done', updatedAt: T0 })
                ]
        })
      ]
    }
    const { tracker, nowRef } = makeTracker(cli, { maxEntriesPerServer: 3 })
    await tracker.pollNow()
    phase = 2
    nowRef.value = T0 + 1_000
    await tracker.pollNow()
    const rows = tracker.getEntries()
    expect(rows.map((row) => row.terminalId)).toEqual(['term_1', 'term_1', 'term_1'])
    const byId = new Map(rows.map((row) => [row.id, row]))
    expect([...byId.keys()].sort()).toEqual([
      'remote:agent:remote-a:pane-a',
      'remote:agent:remote-a:pane-b',
      'remote:agent:remote-a:pane-c'
    ])
    expect(byId.get('remote:agent:remote-a:pane-a')).toMatchObject({ state: 'blocked' })
    expect(byId.get('remote:agent:remote-a:pane-b')).toMatchObject({ state: 'working' })
    expect(byId.get('remote:agent:remote-a:pane-c')).toMatchObject({ state: 'done', unread: true })
  })

  it('Low-2 defaults to 64 rows per server and keeps the newest updatedAt under equal priority', async () => {
    expect(DEFAULT_REMOTE_MAX_ENTRIES_PER_SERVER).toBe(64)

    const many = makeCli()
    many.environments = [env('env-a', 'remote-a')]
    many.worktrees = {
      'remote-a': [
        worktree({
          worktreeId: 'wt-many',
          status: 'working',
          lastActivityAt: T0 + 100,
          agents: Array.from({ length: 70 }, (_, index) =>
            agent({ paneKey: `pane-${index}`, state: 'working', updatedAt: T0 + index })
          )
        })
      ]
    }
    const { tracker } = makeTracker(many)
    await tracker.pollNow()
    expect(tracker.getEntries()).toHaveLength(64)
    const ids = new Set(tracker.getEntries().map((row) => row.id))
    expect(ids.has('remote:agent:remote-a:pane-69')).toBe(true)
    expect(ids.has('remote:agent:remote-a:pane-0')).toBe(false)
    expect(tracker.getStatus().agents).toBe(64)

    const tie = makeCli()
    tie.environments = [env('env-a', 'remote-a')]
    tie.worktrees = {
      'remote-a': [
        worktree({
          worktreeId: 'wt-tie',
          status: 'working',
          lastActivityAt: T0,
          agents: [
            agent({ paneKey: 'pane-old', state: 'working', updatedAt: T0 + 10 }),
            agent({ paneKey: 'pane-newest', state: 'working', updatedAt: T0 + 30 }),
            agent({ paneKey: 'pane-mid', state: 'working', updatedAt: T0 + 20 })
          ]
        })
      ]
    }
    const { tracker: tieTracker } = makeTracker(tie, { maxEntriesPerServer: 2 })
    await tieTracker.pollNow()
    expect(tieTracker.getEntries().map((row) => row.id).sort()).toEqual([
      'remote:agent:remote-a:pane-mid',
      'remote:agent:remote-a:pane-newest'
    ])
  })
})


describe('Round 4 P1-A, P2-1/2/3 and R3 regressions', () => {
  it('P1-A folded terminal mainAgent with child updatedAt heartbeats stays read and freezes finishedAt/elapsedMs', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    const stateStartedAt = T0 - 10_000
    let mainAgentState = 'working'
    let mainAgentStateStartedAt = T0 - 10_000
    let updatedAt = T0 - 10_000
    let outcome: string | undefined
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: updatedAt,
          agents: [
            agent({
              paneKey: 'pane-1',
              state: 'working',
              mainAgentState,
              mainAgentStateStartedAt,
              stateStartedAt,
              updatedAt,
              ...(outcome ? { outcome } : {})
            })
          ]
        })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'working', unread: false })
    expect(notified).toEqual([])

    // Active -> folded terminal (mainAgent done + failure) at mainAgentDoneAt = T0.
    mainAgentState = 'done'
    outcome = 'failure'
    mainAgentStateStartedAt = T0
    updatedAt = T0
    nowRef.value = T0
    await tracker.pollNow()
    let row = tracker.getEntries()[0]
    expect(row).toMatchObject({
      state: 'failed',
      unread: true,
      finishedAt: T0,
      elapsedMs: 10_000
    })
    expect(notified).toHaveLength(1)
    expect(tracker.markRead(row.id)).toBe(true)

    // Child Agent heartbeat advances row updatedAt 3 times; completion stays T0.
    for (const delta of [1_000, 2_000, 3_000]) {
      updatedAt = T0 + delta
      nowRef.value = T0 + delta
      await tracker.pollNow()
      row = tracker.getEntries()[0]
      expect(row).toMatchObject({
        state: 'failed',
        unread: false,
        finishedAt: T0,
        elapsedMs: 10_000
      })
      expect(notified).toHaveLength(1)
    }

    // Only a real mainAgent.stateStartedAt advance (new main completion) notifies once.
    const T1 = T0 + 5_000
    mainAgentStateStartedAt = T1
    updatedAt = T1
    nowRef.value = T1
    await tracker.pollNow()
    row = tracker.getEntries()[0]
    expect(row).toMatchObject({ state: 'failed', unread: true, finishedAt: T1 })
    const elapsedAtT1 = row.elapsedMs
    expect(notified).toHaveLength(2)
    expect(tracker.markRead(row.id)).toBe(true)
    updatedAt = T1 + 1_000
    nowRef.value = T1 + 1_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({
      state: 'failed',
      unread: false,
      finishedAt: T1,
      elapsedMs: elapsedAtT1
    })
    expect(notified).toHaveLength(2)
  })

  it('P1-A folded terminal mainAgent with outcome success is quiet at baseline and freezes through heartbeats', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let mainAgentStateStartedAt = T0
    let updatedAt = T0
    const stateStartedAt = T0 - 10_000
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: updatedAt,
          agents: [
            agent({
              paneKey: 'pane-1',
              state: 'working',
              mainAgentState: 'done',
              outcome: 'success',
              mainAgentStateStartedAt,
              stateStartedAt,
              updatedAt
            })
          ]
        })
      ]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    let row = tracker.getEntries()[0]
    expect(row).toMatchObject({ state: 'done', unread: false, finishedAt: T0 })
    const baselineElapsed = row.elapsedMs
    expect(notified).toEqual([])

    for (const delta of [1_000, 2_000]) {
      updatedAt = T0 + delta
      nowRef.value = T0 + delta
      await tracker.pollNow()
      expect(tracker.getEntries()[0]).toMatchObject({
        state: 'done',
        unread: false,
        finishedAt: T0,
        elapsedMs: baselineElapsed
      })
      expect(notified).toEqual([])
    }

    const T1 = T0 + 5_000
    mainAgentStateStartedAt = T1
    updatedAt = T1
    nowRef.value = T1
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({
      state: 'done',
      unread: true,
      finishedAt: T1
    })
    expect(notified).toHaveLength(1)
    tracker.markRead(tracker.getEntries()[0].id)
    updatedAt = T1 + 1_000
    nowRef.value = T1 + 1_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({ unread: false, finishedAt: T1 })
    expect(notified).toHaveLength(1)
  })

  it('P2-1 ignores zero/non-finite timestamps and clamps non-finite elapsed diffs', async () => {
    expect(positiveTimestamp(0)).toBeNull()
    expect(positiveTimestamp(-5)).toBeNull()
    expect(positiveTimestamp(Number.NaN)).toBeNull()
    expect(positiveTimestamp(Number.POSITIVE_INFINITY)).toBeNull()
    expect(positiveTimestamp(T0)).toBe(T0)
    const zeroAgent = agent({ paneKey: 'pane-z', state: 'done', stateStartedAt: 0, updatedAt: 0 })
    expect(remoteAgentTimestamp(zeroAgent)).toBeNull()
    expect(remoteAgentStartedAt(zeroAgent)).toBeNull()
    expect(remoteAgentCompletionTimestamp(zeroAgent)).toBeNull()
    expect(computeElapsedMs(-Number.MAX_VALUE, Number.MAX_VALUE)).toBeNull()

    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let state = 'working'
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: T0,
          agents: [
            agent({ paneKey: 'pane-1', state, stateStartedAt: 0, updatedAt: 0 })
          ]
        })
      ]
    }
    const { tracker, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    state = 'done'
    nowRef.value = T0 + 5_000
    await tracker.pollNow()
    const row = tracker.getEntries()[0]
    expect(row.state).toBe('done')
    expect(row.elapsedMs).toBe(0)
    expect(row.elapsedMs).toBeLessThan(100_000)
  })

  it('P2-2 never subtracts a newly arrived Agent startedAt from a synthetic finishedAt', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let state = 'working'
    let stateStartedAt: number | undefined
    let updatedAt: number | undefined
    cli.worktrees = {
      'remote-a': () => [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: T0,
          agents: [
            agent({
              paneKey: 'pane-1',
              state,
              ...(stateStartedAt !== undefined ? { stateStartedAt } : {}),
              ...(updatedAt !== undefined ? { updatedAt } : {})
            })
          ]
        })
      ]
    }
    const { tracker, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    state = 'done'
    nowRef.value = T0 + 15_000
    await tracker.pollNow()
    expect(tracker.getEntries()[0]).toMatchObject({
      state: 'done',
      elapsedMs: 0,
      finishedAt: T0 + 15_000
    })

    // A later host response supplies real Agent timestamps; the old synthetic
    // finishedAt (T0 + 15_000) must not be paired with the new startedAt.
    stateStartedAt = T0 + 10_000
    updatedAt = T0 + 12_000
    nowRef.value = T0 + 20_000
    await tracker.pollNow()
    const row = tracker.getEntries()[0]
    expect(row).toMatchObject({ state: 'done', finishedAt: T0 + 10_000 })
    expect(row.elapsedMs).toBe(0)
  })

  it('P2-3 falls back to child state when mainAgentState is an unknown string', async () => {
    expect(mapRemoteAgentState({ state: 'working', mainAgentState: 'idle' })).toBe('working')
    expect(
      mapRemoteAgentState({ state: 'done', mainAgentState: 'idle', outcome: 'failure' })
    ).toBe('failed')
    const items = projectRemoteWorktree(
      worktree({
        status: 'working',
        lastActivityAt: T0,
        agents: [
          agent({ paneKey: 'pane-1', state: 'working', mainAgentState: 'idle', updatedAt: T0 })
        ]
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(items).toHaveLength(1)
    expect(items[0].state).toBe('working')

    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    cli.worktrees = {
      'remote-a': [
        worktree({
          worktreeId: 'wt-1',
          status: 'working',
          lastActivityAt: T0,
          agents: [
            agent({ paneKey: 'pane-1', state: 'working', mainAgentState: 'idle', updatedAt: T0 })
          ]
        })
      ]
    }
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()).toHaveLength(1)
    expect(tracker.getEntries()[0].state).toBe('working')
  })

  it('R3 ignores non-finite maxEntriesPerServer overrides', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    cli.worktrees = {
      'remote-a': [
        worktree({
          worktreeId: 'wt-many',
          status: 'working',
          lastActivityAt: T0,
          agents: Array.from({ length: 5 }, (_, index) =>
            agent({ paneKey: `pane-${index}`, state: 'working', updatedAt: T0 + index })
          )
        })
      ]
    }
    const { tracker } = makeTracker(cli, { maxEntriesPerServer: Number.NaN })
    await tracker.pollNow()
    expect(tracker.getEntries()).toHaveLength(5)
  })
})

describe('remote Bot home projection (Issue #21)', () => {
  function botWorktree(partial: Partial<OrcaRemoteWorktree> = {}): OrcaRemoteWorktree {
    return worktree({
      worktreeId: 'wt-bot',
      displayName: 'RemoteAlpha',
      repo: 'bot-home',
      workspaceKind: 'bot-home',
      bot: 'RemoteAlpha',
      botHome: true,
      botOwner: { botId: 'bot-owner' },
      status: 'working',
      environment: { id: 'env-a', name: 'remote-a' },
      agents: [
        agent({
          paneKey: 'pane-bot',
          address: 'term_bot',
          agentType: 'claude',
          taskTitle: '实现远程 Bot 功能',
          conversationName: '会话',
          activityTitle: '整理发布说明',
          orcaSessionId: 'sess-bot'
        })
      ],
      ...partial
    })
  }

  it('projects botHome agents as Bot rows with a remote bot_chat target', () => {
    const items = projectRemoteWorktree(botWorktree(), 'remote-a', 'remote-a', T0)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: 'remote:agent:remote-a:pane-bot',
      kind: 'bot',
      botName: 'RemoteAlpha',
      state: 'working',
      title: '实现远程 Bot 功能',
      agent: 'claude',
      workspaceId: 'wt-bot',
      terminalId: 'term_bot',
      sessionId: 'sess-bot',
      hostLabel: 'remote-a',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'sess-bot',
        environment: 'remote-a',
        environmentId: 'env-a',
        workspaceId: 'wt-bot',
        botId: 'bot-owner'
      }
    })
  })

  it('picks the Bot task title with the required priority and never uses agentType', () => {
    const titleFor = (agentOverrides: Partial<OrcaRemoteAgent>, botName = 'RemoteAlpha'): string => {
      const items = projectRemoteWorktree(
        worktree({
          worktreeId: 'wt-bot',
          displayName: botName,
          bot: botName,
          botHome: true,
          status: 'working',
          agents: [
            agent({
              paneKey: 'pane-bot',
              agentType: 'claude',
              taskTitle: null,
              conversationName: null,
              activityTitle: null,
              orcaSessionId: 'sess-bot',
              ...agentOverrides
            })
          ]
        }),
        'remote-a',
        'remote-a',
        T0
      )
      return items[0].title
    }

    expect(
      titleFor({ taskTitle: 'Task title', activityTitle: 'Activity title', conversationName: 'Conv title' })
    ).toBe('Task title')
    expect(
      titleFor({ taskTitle: null, activityTitle: 'Activity title', conversationName: 'Conv title' })
    ).toBe('Activity title')
    expect(
      titleFor({ taskTitle: '   ', activityTitle: 'Activity title', conversationName: 'Conv title' })
    ).toBe('Activity title')
    expect(
      titleFor({ taskTitle: null, activityTitle: 'Home', conversationName: 'Conv title' })
    ).toBe('Conv title')
    expect(
      titleFor({ taskTitle: null, activityTitle: '  hOmE ', conversationName: 'Conv title' })
    ).toBe('Conv title')
    expect(
      titleFor({ taskTitle: null, activityTitle: 'RemoteAlpha', conversationName: 'Conv title' })
    ).toBe('Conv title')
    expect(
      titleFor({ taskTitle: null, activityTitle: 'remotealpha', conversationName: 'Conv title' })
    ).toBe('Conv title')
    expect(
      titleFor({ taskTitle: null, activityTitle: 'Home', conversationName: 'RemoteAlpha' })
    ).toBe('Home')
    expect(
      titleFor({ taskTitle: null, activityTitle: null, conversationName: 'RemoteAlpha' })
    ).toBe('RemoteAlpha')
    expect(titleFor({ taskTitle: null, activityTitle: null, conversationName: null })).toBe(
      'RemoteAlpha'
    )
    expect(titleFor({ taskTitle: null, activityTitle: '  ', conversationName: 'Conv title' })).toBe(
      'Conv title'
    )
    expect(titleFor({ taskTitle: null, activityTitle: null, conversationName: null }, 'OtherBot')).toBe(
      'OtherBot'
    )
  })

  it('omits chatId/environmentId when unavailable and resolves botId via callback', () => {
    const seen: [string, string][] = []
    const items = projectRemoteWorktree(
      worktree({
        worktreeId: 'wt-bot',
        displayName: 'RemoteAlpha',
        bot: 'RemoteAlpha',
        botHome: true,
        botOwner: null,
        status: 'working',
        environment: { id: '', name: 'remote-a' },
        agents: [
          agent({ paneKey: 'pane-bot', orcaSessionId: null, taskTitle: 'Task', state: 'working' })
        ]
      }),
      'remote-a',
      'remote-a',
      T0,
      300_000,
      (selector, botName) => {
        seen.push([selector, botName])
        return 'bot-from-callback'
      }
    )
    expect(seen).toEqual([['remote-a', 'RemoteAlpha']])
    const target = items[0].target
    expect(target).toMatchObject({
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      environment: 'remote-a',
      workspaceId: 'wt-bot',
      botId: 'bot-from-callback'
    })
    expect(target && 'chatId' in target).toBe(false)
    expect(target && 'environmentId' in target).toBe(false)
  })

  it('prefers botOwner.botId over the resolveBotId callback', () => {
    let called = false
    const items = projectRemoteWorktree(botWorktree({ botOwner: { botId: 'owner-bot' } }), 'remote-a', 'remote-a', T0, 300_000, () => {
      called = true
      return 'callback-bot'
    })
    expect(items[0].target).toMatchObject({ botId: 'owner-bot' })
    expect(called).toBe(false)
  })

  it('projects an agentless botHome fallback row as a Bot row without chatId', () => {
    const unread = projectRemoteWorktree(
      worktree({
        worktreeId: 'wt-home',
        displayName: 'RemoteAlpha',
        bot: 'RemoteAlpha',
        botHome: true,
        botOwner: { botId: 'bot-owner' },
        status: 'inactive',
        sidebarStatus: 'inactive',
        unread: true,
        environment: { id: 'env-a', name: 'remote-a' },
        agents: []
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(unread).toHaveLength(1)
    expect(unread[0]).toMatchObject({
      id: 'remote:workspace:remote-a:wt-home',
      kind: 'bot',
      botName: 'RemoteAlpha',
      state: 'done',
      title: 'RemoteAlpha',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        environment: 'remote-a',
        environmentId: 'env-a',
        workspaceId: 'wt-home',
        botId: 'bot-owner'
      }
    })
    expect(unread[0].target && 'chatId' in unread[0].target).toBe(false)

    const working = projectRemoteWorktree(
      worktree({
        worktreeId: 'wt-home-2',
        displayName: 'FallbackName',
        bot: '   ',
        botHome: true,
        status: 'working',
        sidebarStatus: 'active',
        agents: []
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(working).toHaveLength(1)
    expect(working[0]).toMatchObject({
      kind: 'bot',
      botName: 'FallbackName',
      state: 'working',
      title: 'FallbackName',
      target: { type: 'bot_chat', bot: 'FallbackName', environment: 'remote-a' }
    })
  })

  it('keeps non-botHome worktrees as ordinary remote agent rows', () => {
    const items = projectRemoteWorktree(
      worktree({ agents: [agent({ paneKey: 'pane-plain', state: 'working' })] }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(items[0]).toMatchObject({ kind: 'agent', state: 'working' })
    expect(items[0].botName).toBeUndefined()
    expect(items[0].target).toMatchObject({
      type: 'terminal',
      workspaceId: 'wt-1',
      environment: 'remote-a'
    })
  })

  it('RemoteTracker resolves botId through resolveBotId and emits Bot rows', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    cli.worktrees = {
      'remote-a': [
        botWorktree({
          worktreeId: 'wt-cb',
          botOwner: null,
          agents: [agent({ paneKey: 'pane-cb', address: 'term_cb', state: 'working', taskTitle: '实现远程 Bot 功能' })]
        })
      ]
    }
    const seen: [string, string][] = []
    const { tracker } = makeTracker(cli, {
      resolveBotId: (selector, botName) => {
        seen.push([selector, botName])
        return 'bot-from-callback'
      }
    })
    await tracker.pollNow()
    expect(seen).toContainEqual(['remote-a', 'RemoteAlpha'])
    const row = tracker.getEntries()[0]
    expect(row).toMatchObject({
      id: 'remote:agent:remote-a:pane-cb',
      kind: 'bot',
      botName: 'RemoteAlpha',
      title: '实现远程 Bot 功能',
      agent: 'claude',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'sess-1',
        environment: 'remote-a',
        environmentId: 'env-a',
        workspaceId: 'wt-cb',
        botId: 'bot-from-callback'
      }
    })
  })

  it('detects remote Bot title changes through the state signature', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    let taskTitle = 'First remote bot task'
    cli.worktrees = {
      'remote-a': () => [
        botWorktree({
          agents: [
            agent({
              paneKey: 'pane-sig',
              address: 'term_sig',
              state: 'working',
              taskTitle,
              updatedAt: T0
            })
          ]
        })
      ]
    }
    const { tracker, changes, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    const initialChanges = changes.length
    taskTitle = 'Second remote bot task'
    nowRef.value = T0 + 1_000
    await tracker.pollNow()
    expect(changes.length).toBeGreaterThan(initialChanges)
    expect(tracker.getEntries()[0].title).toBe('Second remote bot task')
  })
})

describe('remote Bot home jump index (Issue #60)', () => {
  function inactiveHome(overrides: Partial<OrcaRemoteWorktree> = {}): OrcaRemoteWorktree {
    return worktree({
      worktreeId: 'folder:wt-hidden',
      displayName: 'RemoteAlpha',
      repo: 'bots',
      workspaceKind: 'bot-home',
      bot: 'RemoteAlpha',
      botHome: true,
      botOwner: { botId: 'bot-hidden' },
      status: 'inactive',
      workspaceStatus: 'inactive',
      sidebarStatus: 'inactive',
      unread: false,
      lastActivityAt: T0 - 86_400_000,
      agents: [],
      ...overrides
    })
  }

  it('projects a filtered inactive Bot home into a jump-only workspace row', () => {
    const home = inactiveHome()
    expect(projectRemoteWorktree(home, 'remote-a', 'remote-a', T0)).toEqual([])
    expect(projectRemoteBotHomeWorkspace(home, 'remote-a', 'remote-a')).toMatchObject({
      kind: 'bot',
      botName: 'RemoteAlpha',
      workspaceId: 'folder:wt-hidden',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        environment: 'remote-a',
        environmentId: 'env-a',
        botId: 'bot-hidden',
        workspaceId: 'folder:wt-hidden'
      }
    })
    expect(projectRemoteBotHomeWorkspace(worktree({ botHome: false }), 'remote-a', 'remote-a')).toBeNull()
  })

  it('retains hidden homes across polls and drops them while the server is offline', async () => {
    const cli = makeCli()
    cli.environments = [env('env-a', 'remote-a')]
    cli.worktrees = { 'remote-a': [inactiveHome()] }
    const { tracker, nowRef } = makeTracker(cli)

    await tracker.pollNow()
    expect(tracker.getEntries()).toEqual([])
    expect(tracker.getBotHomeEntries()).toMatchObject([
      {
        workspaceId: 'folder:wt-hidden',
        target: { workspaceId: 'folder:wt-hidden', botId: 'bot-hidden' }
      }
    ])

    nowRef.value = T0 + 20_000
    cli.worktrees['remote-a'] = () => {
      throw new Error('remote host offline')
    }
    await tracker.pollNow()
    expect(tracker.getBotHomeEntries()).toEqual([])

    nowRef.value = T0 + 60_000
    cli.worktrees['remote-a'] = [
      inactiveHome({ worktreeId: 'folder:wt-restored', botOwner: { botId: 'bot-restored' } })
    ]
    await tracker.pollNow()
    expect(tracker.getBotHomeEntries()).toMatchObject([
      {
        workspaceId: 'folder:wt-restored',
        target: { workspaceId: 'folder:wt-restored', botId: 'bot-restored' }
      }
    ])
  })
})

describe('remote Bot chatId flag hardening (Issue #21 round 2)', () => {
  it('omits flag-like orcaSessionId chat ids from remote bot_chat targets', () => {
    for (const orcaSessionId of ['-flag', ' -flag', '  --all']) {
      const items = projectRemoteWorktree(
        worktree({
          worktreeId: 'wt-bot',
          displayName: 'RemoteAlpha',
          bot: 'RemoteAlpha',
          botHome: true,
          status: 'working',
          agents: [
            agent({
              paneKey: 'pane-bot',
              state: 'working',
              taskTitle: 'Task',
              orcaSessionId
            })
          ]
        }),
        'remote-a',
        'remote-a',
        T0
      )
      expect(items).toHaveLength(1)
      expect(items[0].target).toMatchObject({
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        environment: 'remote-a',
        workspaceId: 'wt-bot'
      })
      expect(items[0].target && 'chatId' in items[0].target).toBe(false)
    }
  })

  it('keeps a normal orcaSessionId as chatId', () => {
    const items = projectRemoteWorktree(
      worktree({
        worktreeId: 'wt-bot',
        displayName: 'RemoteAlpha',
        bot: 'RemoteAlpha',
        botHome: true,
        status: 'working',
        agents: [
          agent({ paneKey: 'pane-bot', state: 'working', taskTitle: 'Task', orcaSessionId: 'chat-1' })
        ]
      }),
      'remote-a',
      'remote-a',
      T0
    )
    expect(items[0].target).toMatchObject({ type: 'bot_chat', bot: 'RemoteAlpha', chatId: 'chat-1' })
  })
})
