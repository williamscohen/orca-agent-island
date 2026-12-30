import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { OrcaCli } from '../src/cli'
import type {
  BotChat,
  BotInfo,
  OrcaCliItem,
  OrcaEnvironment,
  OrcaRemoteWorktree
} from '../src/cli'
import {
  activateWith,
  deactivate,
  remoteBotWorkspaceIdForTarget,
  withRemoteBotWorkspace,
  type AgentIslandRuntime,
  type RuntimeOverrides
} from '../src/main'
import type { IslandActionResult, IslandItemView, IslandStateView, JumpResponse, JumpTarget } from '../src/types'
import { createFakeSpawn, createMockOrca, waitFor, type MockOrca } from './helpers/fakes'

let tempRoot = ''
const clock = { t: 1_700_000_000_000 }
const runtimes: AgentIslandRuntime[] = []

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'agent-island-remote-'))
  clock.t = 1_700_000_000_000
})

afterEach(async () => {
  for (const runtime of runtimes.splice(0)) {
    try {
      await runtime.dispose()
    } catch {
      // Best effort cleanup.
    }
  }
  await deactivate()
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true })
  tempRoot = ''
})

interface FakeRemoteBackend {
  cli: OrcaCli
  calls: {
    listBots: number
    listItems: { bot: string; options: unknown }[]
    listChats: { bot: string; options: unknown }[]
    listEnvironments: number
    listWorktreePs: string[]
    openBotChat: { chatId: string; bot: string; environment?: string }[]
    focusMainWindow: number
  }
  state: {
    bots: BotInfo[]
    items: Record<string, OrcaCliItem[]>
    chats: Record<string, BotChat[]>
    environments: OrcaEnvironment[]
    worktrees: Record<string, OrcaRemoteWorktree[]>
  }
}

function createFakeBackend(): FakeRemoteBackend {
  const state: FakeRemoteBackend['state'] = {
    bots: [],
    items: {},
    chats: {},
    environments: [],
    worktrees: {}
  }
  const calls: FakeRemoteBackend['calls'] = {
    listBots: 0,
    listItems: [],
    listChats: [],
    listEnvironments: 0,
    listWorktreePs: [],
    openBotChat: [],
    focusMainWindow: 0
  }
  const cli = {
    async listBots() {
      calls.listBots += 1
      return state.bots
    },
    async listItems(bot: string, options?: unknown) {
      calls.listItems.push({ bot, options })
      return state.items[bot] ?? []
    },
    async listChats(bot: string, options?: unknown) {
      calls.listChats.push({ bot, options })
      return state.chats[bot] ?? []
    },
    async listEnvironments() {
      calls.listEnvironments += 1
      return state.environments
    },
    async listWorktreePs(environment: string) {
      calls.listWorktreePs.push(environment)
      return state.worktrees[environment] ?? []
    },
    async listPlugins() {
      return []
    },
    async openPanel() {},
    async focusMainWindow() {
      calls.focusMainWindow += 1
    },
    async openBotChat(chatId: string, bot: string, environment?: string) {
      calls.openBotChat.push({ chatId, bot, ...(environment !== undefined ? { environment } : {}) })
    }
  } as unknown as OrcaCli
  return { cli, calls, state }
}

function remoteWorktree(partial: Partial<OrcaRemoteWorktree> = {}): OrcaRemoteWorktree {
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
    lastActivityAt: clock.t,
    liveTerminalCount: 1,
    environment: { id: 'env-a', name: 'remote-a' },
    agents: [
      {
        paneKey: 'pane-1',
        address: 'term_1',
        state: 'working',
        agentType: 'antigravity',
        displayName: null,
        conversationName: '登录页任务',
        taskTitle: '实现登录页',
        orcaSessionId: 'sess-1'
      }
    ],
    ...partial
  }
}

function addBaseHost(mock: MockOrca): void {
  mock.host
    .on('workspace.list', () => ({ workspaces: [] }))
    .on('agents.list', () => ({ agents: [] }))
    .on('agent.listSessions', () => ({ sessions: [], truncated: false }))
    .on('statusBar.update', () => ({ ok: true }))
    .on('notifications.show', () => ({ delivered: true }))
}

async function boot(mock: MockOrca, backend: FakeRemoteBackend, overrides: RuntimeOverrides = {}) {
  const runtime = await activateWith(mock.orca, {
    platform: 'win32-x64',
    nodePlatform: 'win32',
    env: { LOCALAPPDATA: tempRoot, HOME: tempRoot, USERPROFILE: tempRoot },
    homeDir: tempRoot,
    now: () => clock.t,
    skipSnapshot: true,
    botPollIntervalMs: 600_000,
    botThrottledIntervalMs: 600_000,
    remotePollIntervalMs: 600_000,
    remoteThrottledIntervalMs: 600_000,
    helperReadyTimeoutMs: 100,
    helperStopTimeoutMs: 20,
    cli: backend.cli,
    ...overrides
  })
  runtimes.push(runtime)
  return runtime
}

function item(number: number, overrides: Record<string, unknown> = {}): OrcaCliItem {
  return {
    uid: `uid-${number}`,
    number,
    owner: { name: 'RemoteBot' },
    title: `远程事项 ${number}`,
    description: null,
    status: 'needs_you',
    rawStatus: 'needs_you',
    chat: { id: `chat-${number}`, title: `会话 ${number}` },
    question: '是否继续？',
    createdAt: clock.t - 60_000,
    updatedAt: clock.t - 10_000,
    ...overrides
  } as OrcaCliItem
}


describe('remote Bot workspace matching identity rules (Issue #51)', () => {
  function itemView(
    id: string,
    target: JumpTarget,
    extra: Partial<IslandItemView> = {}
  ): IslandItemView {
    return {
      id,
      kind: 'bot',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: id,
      startedAt: 0,
      updatedAt: 100,
      elapsedMs: 0,
      target,
      ...extra
    }
  }

  it('never attaches another Bot home workspace when chat ids collide across Bots', () => {
    const homeAlpha = itemView(
      'home-alpha',
      {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-shared',
        environment: 'remote-a',
        environmentId: 'env-a',
        botId: 'bot-alpha',
        workspaceId: 'wt-alpha'
      },
      { botName: 'RemoteAlpha' }
    )
    const homeBeta = itemView(
      'home-beta',
      {
        type: 'bot_chat',
        bot: 'RemoteBeta',
        chatId: 'chat-other',
        environment: 'remote-a',
        environmentId: 'env-a',
        botId: 'bot-beta',
        workspaceId: 'wt-beta'
      },
      { botName: 'RemoteBeta' }
    )
    const betaTarget: JumpTarget = {
      type: 'bot_chat',
      bot: 'RemoteBeta',
      chatId: 'chat-shared',
      environment: 'remote-a',
      environmentId: 'env-a',
      botId: 'bot-beta'
    }
    const betaItem = itemView('beta-item', betaTarget, { botName: 'RemoteBeta' })
    expect(remoteBotWorkspaceIdForTarget(betaItem, betaTarget, [homeAlpha, homeBeta])).toBe(
      'wt-beta'
    )
    expect(remoteBotWorkspaceIdForTarget(betaItem, betaTarget, [homeAlpha])).toBeUndefined()

    const nameOnlyAlpha = itemView('home-alpha-name', {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-shared',
      environment: 'remote-a',
      workspaceId: 'wt-alpha'
    })
    const nameOnlyTarget: JumpTarget = {
      type: 'bot_chat',
      bot: 'RemoteBeta',
      chatId: 'chat-shared',
      environment: 'remote-a'
    }
    const nameOnlyItem = itemView('beta-name-item', nameOnlyTarget, { botName: 'RemoteBeta' })
    expect(
      remoteBotWorkspaceIdForTarget(nameOnlyItem, nameOnlyTarget, [nameOnlyAlpha])
    ).toBeUndefined()
  })

  it('matches by botId alone when chat id and Bot name are absent', () => {
    const home = itemView('home-gamma', {
      type: 'bot_chat',
      bot: '',
      environment: 'remote-a',
      environmentId: 'env-a',
      botId: 'bot-gamma',
      workspaceId: 'wt-gamma'
    })
    const target: JumpTarget = {
      type: 'bot_chat',
      bot: '',
      environment: 'remote-a',
      environmentId: 'env-a',
      botId: 'bot-gamma'
    }
    const item = itemView('gamma-item', target)
    expect(remoteBotWorkspaceIdForTarget(item, target, [home])).toBe('wt-gamma')
    expect(withRemoteBotWorkspace(item, [home]).target).toMatchObject({
      type: 'bot_chat',
      workspaceId: 'wt-gamma'
    })
  })

  it('matches by Bot name alone when chat id and botId are absent', () => {
    const home = itemView(
      'home-delta',
      {
        type: 'bot_chat',
        bot: 'RemoteDelta',
        environment: 'remote-a',
        environmentId: 'env-a',
        workspaceId: 'wt-delta'
      },
      { botName: 'RemoteDelta' }
    )
    const target: JumpTarget = {
      type: 'bot_chat',
      bot: 'RemoteDelta',
      environment: 'remote-a',
      environmentId: 'env-a'
    }
    const item = itemView('delta-item', target, { botName: 'RemoteDelta' })
    expect(remoteBotWorkspaceIdForTarget(item, target, [home])).toBe('wt-delta')
  })

  it('matches when botId is equal even if Bot display names differ', () => {
    const home = itemView(
      'home-uniform',
      {
        type: 'bot_chat',
        bot: ' Remote Uniform ',
        environment: 'remote-a',
        environmentId: 'env-a',
        botId: 'bot-uniform',
        chatId: 'chat-other',
        workspaceId: 'wt-uniform'
      },
      { botName: 'Remote  Uniform' }
    )
    const target: JumpTarget = {
      type: 'bot_chat',
      bot: 'Remote Uniform',
      chatId: 'chat-shared',
      environment: 'remote-a',
      environmentId: 'env-a',
      botId: 'bot-uniform'
    }
    const item = itemView('uniform-item', target, { botName: 'Remote Uniform' })
    expect(remoteBotWorkspaceIdForTarget(item, target, [home])).toBe('wt-uniform')
  })

  it('rejects a candidate with the same Bot name but a different botId', () => {
    const home = itemView(
      'home-same-name',
      {
        type: 'bot_chat',
        bot: 'RemoteHotel',
        environment: 'remote-a',
        environmentId: 'env-a',
        botId: 'bot-other',
        workspaceId: 'wt-other'
      },
      { botName: 'RemoteHotel' }
    )
    const target: JumpTarget = {
      type: 'bot_chat',
      bot: 'RemoteHotel',
      environment: 'remote-a',
      environmentId: 'env-a',
      botId: 'bot-hotel'
    }
    const item = itemView('hotel-item', target, { botName: 'RemoteHotel' })
    expect(remoteBotWorkspaceIdForTarget(item, target, [home])).toBeUndefined()
  })

  it('prefers environmentId when both rows have one and compares environment names case-sensitively otherwise', () => {
    const homeDifferentId = itemView(
      'home-id',
      {
        type: 'bot_chat',
        bot: 'RemoteEcho',
        environment: 'remote-a',
        environmentId: 'env-other',
        botId: 'bot-echo',
        workspaceId: 'wt-wrong'
      },
      { botName: 'RemoteEcho' }
    )
    const target: JumpTarget = {
      type: 'bot_chat',
      bot: 'RemoteEcho',
      environment: 'remote-a',
      environmentId: 'env-a',
      botId: 'bot-echo'
    }
    const item = itemView('echo-item', target, { botName: 'RemoteEcho' })
    expect(remoteBotWorkspaceIdForTarget(item, target, [homeDifferentId])).toBeUndefined()

    const homeCase = itemView(
      'home-case',
      {
        type: 'bot_chat',
        bot: 'RemoteFoxtrot',
        environment: 'Remote-A',
        botId: 'bot-foxtrot',
        workspaceId: 'wt-case'
      },
      { botName: 'RemoteFoxtrot' }
    )
    const lowerTarget: JumpTarget = {
      type: 'bot_chat',
      bot: 'RemoteFoxtrot',
      environment: 'remote-a',
      botId: 'bot-foxtrot'
    }
    const foxtrot = itemView('foxtrot-item', lowerTarget, { botName: 'RemoteFoxtrot' })
    expect(remoteBotWorkspaceIdForTarget(foxtrot, lowerTarget, [homeCase])).toBeUndefined()
  })
})

describe('remote server runtime integration', () => {
  it('monitors remote worktrees and remote bots, labels rows and falls back on remote jump', async () => {
    const mock = createMockOrca()
    addBaseHost(mock)
    const backend = createFakeBackend()
    backend.state.environments = [{ id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }]
    backend.state.worktrees = { 'remote-a': [remoteWorktree()] }
    backend.state.bots = [
      {
        id: 'bot-remote',
        name: 'RemoteBot',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'remote-a', on: 'remote-a' }
      },
      { id: 'bot-local', name: 'LocalBot', agent: 'claude', paused: false, remote: false }
    ]
    backend.state.items = { RemoteBot: [item(3)], LocalBot: [] }
    backend.state.chats = { RemoteBot: [], LocalBot: [] }

    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() => runtime.getState().remoteMonitor?.servers === 1)

    const state = runtime.getState()
    expect(state.remoteMonitor).toMatchObject({
      enabled: true,
      ok: true,
      servers: 1,
      online: 1,
      backoff: 0,
      agents: 1,
      bots: 1,
      lastPolledAt: clock.t
    })
    const remoteAgent = state.items.find((row) => row.id === 'remote:agent:remote-a:pane-1')!
    expect(remoteAgent).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      title: '实现登录页',
      hostLabel: 'remote-a',
      agent: 'antigravity',
      workspaceId: 'wt-1',
      workspaceName: 'feature/login',
      terminalId: 'term_1',
      target: {
        type: 'terminal',
        terminalId: 'term_1',
        workspaceId: 'wt-1',
        environment: 'remote-a'
      }
    })
    expect(remoteAgent.subtitle).toContain('远程 remote-a')
    // Remote agents fall back to the original Coding Agent brand mark.
    expect(remoteAgent.avatarKey).toBe('brand:antigravity')
    expect(state.avatars?.['brand:antigravity']).toMatch(/^data:image\/png;base64,/)

    const remoteBot = state.items.find((row) => row.id === 'bot:item:remote-a:RemoteBot:3')!
    expect(remoteBot).toMatchObject({
      kind: 'bot',
      source: 'bot_item',
      state: 'blocked',
      hostLabel: 'remote-a',
      botName: 'RemoteBot',
      target: { type: 'bot_chat', bot: 'RemoteBot', chatId: 'chat-3', environment: 'remote-a' }
    })
    expect(remoteBot.subtitle).toContain('远程 remote-a')

    // Jumping the remote bot chat passes --environment.
    const botJump = (await mock.request('island.jump', { id: remoteBot.id })) as JumpResponse
    expect(botJump.ok).toBe(true)
    expect(backend.calls.openBotChat).toEqual([
      { chatId: 'chat-3', bot: 'RemoteBot', environment: 'remote-a' }
    ])

    // Remote terminal jump degrades gracefully with a readable hint and makes
    // no local host focus call.
    const hostCallsBefore = mock.host.calls.length
    const terminalJump = (await mock.request('island.jump', { id: remoteAgent.id })) as JumpResponse
    expect(terminalJump.ok).toBe(false)
    expect(terminalJump.error?.code).toBe('remote_focus_unavailable')
    expect(terminalJump.error?.message).toContain('远程')
    expect(terminalJump.error?.message).toContain('remote-a')
    expect(mock.host.callsOf('terminal.focus')).toEqual([])
    expect(mock.host.callsOf('workspace.open')).toEqual([])
    const addedCalls = mock.host.calls.slice(hostCallsBefore).map((call) => call.method)
    expect(addedCalls.every((method) => method === 'statusBar.update')).toBe(true)
  })

  it('tracks remote completion unread state, notifies once and clears on dismiss', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addBaseHost(mock)
    const backend = createFakeBackend()
    backend.state.environments = [{ id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }]
    backend.state.worktrees = { 'remote-a': [remoteWorktree()] }

    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() => runtime.getState().items.some((row) => row.id === 'remote:agent:remote-a:pane-1'))
    expect(mock.host.callsOf('notifications.show')).toEqual([])
    expect(runtime.getState().items.find((row) => row.id === 'remote:agent:remote-a:pane-1')?.unread).toBe(false)

    // Agent finishes in a later poll -> unread + one completion notification.
    clock.t += 15_000
    backend.state.worktrees = {
      'remote-a': [
        remoteWorktree({
          lastActivityAt: clock.t,
          agents: [
            {
              paneKey: 'pane-1',
              address: 'term_1',
              state: 'done',
              agentType: 'antigravity',
              displayName: null,
              conversationName: '登录页任务',
              taskTitle: '实现登录页',
              orcaSessionId: 'sess-1'
            }
          ]
        })
      ]
    }
    await mock.request('island.refresh')
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    const row = runtime.getState().items.find((item) => item.id === 'remote:agent:remote-a:pane-1')!
    expect(row).toMatchObject({ state: 'done', unread: true })
    expect(mock.host.callsOf('notifications.show')[0]).toMatchObject({
      title: expect.stringContaining('远程 Agent 完工（remote-a）'),
      body: expect.stringContaining('远程 remote-a')
    })

    // Dismissing clears the unread flag and a repeated poll does not re-notify.
    const dismissed = (await mock.request('island.dismiss', {
      id: 'remote:agent:remote-a:pane-1'
    })) as IslandActionResult
    expect(dismissed.ok).toBe(true)
    expect(runtime.getState().items.find((item) => item.id === 'remote:agent:remote-a:pane-1')?.unread).toBe(false)
    clock.t += 15_000
    await mock.request('island.refresh')
    expect(mock.host.callsOf('notifications.show')).toHaveLength(1)
    expect(runtime.getState().items.find((item) => item.id === 'remote:agent:remote-a:pane-1')?.unread).toBe(false)
  })

  it('surfaces a remote done+failure outcome as failed and notifies as a failure', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addBaseHost(mock)
    const backend = createFakeBackend()
    backend.state.environments = [{ id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }]
    backend.state.worktrees = { 'remote-a': [remoteWorktree()] }

    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() => runtime.getState().items.some((row) => row.id === 'remote:agent:remote-a:pane-1'))

    clock.t += 15_000
    backend.state.worktrees = {
      'remote-a': [
        remoteWorktree({
          lastActivityAt: clock.t,
          agents: [
            {
              paneKey: 'pane-1',
              address: 'term_1',
              state: 'done',
              outcome: 'failure',
              agentType: 'antigravity',
              displayName: null,
              conversationName: '登录页任务',
              taskTitle: '实现登录页',
              orcaSessionId: 'sess-1'
            }
          ]
        })
      ]
    }
    await mock.request('island.refresh')
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    const row = runtime.getState().items.find((item) => item.id === 'remote:agent:remote-a:pane-1')!
    expect(row).toMatchObject({ state: 'failed', unread: true })
    expect(runtime.getState().counts).toMatchObject({ failed: 1, done: 0 })
    expect(mock.host.callsOf('notifications.show')[0]).toMatchObject({
      title: expect.stringContaining('远程 Agent 失败（remote-a）'),
      body: expect.stringContaining('远程 remote-a')
    })
  })

  it('toggles enableRemoteMonitor from the panel, keeping local bots monitored and restoring remote rows', async () => {
    const mock = createMockOrca()
    addBaseHost(mock)
    const backend = createFakeBackend()
    backend.state.environments = [{ id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }]
    backend.state.worktrees = { 'remote-a': [remoteWorktree()] }
    backend.state.bots = [
      {
        id: 'bot-remote',
        name: 'RemoteBot',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'remote-a', on: 'remote-a' }
      },
      { id: 'bot-local', name: 'LocalBot', agent: 'claude', paused: false, remote: false }
    ]
    backend.state.items = {
      RemoteBot: [item(3)],
      LocalBot: [item(1, { owner: { name: 'LocalBot' }, title: '本地事项', chat: { id: 'chat-1' } })]
    }
    backend.state.chats = { RemoteBot: [], LocalBot: [] }

    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() => runtime.getState().remoteMonitor?.servers === 1)
    expect(runtime.getState().items.some((row) => row.hostLabel === 'remote-a')).toBe(true)
    expect(runtime.getState().items.some((row) => row.id === 'bot:item:LocalBot:1')).toBe(true)

    mock.host.on('settings.set', (params) => {
      const { key, value } = params as { key: string; value: never }
      mock.settingsStore[key] = value
      return { ok: true }
    })
    const off = (await mock.request('island.settings.update', {
      enableRemoteMonitor: false
    })) as IslandActionResult
    expect(off.ok).toBe(true)
    expect(off.state.settings.enableRemoteMonitor).toBe(false)
    expect(runtime.getState().items.some((row) => row.hostLabel === 'remote-a')).toBe(false)
    expect(runtime.getState().items.some((row) => row.id === 'bot:item:LocalBot:1')).toBe(true)
    expect(runtime.getState().remoteMonitor).toMatchObject({ enabled: false, servers: 0 })

    const worktreeCallsWhileOff = backend.calls.listWorktreePs.length
    await mock.request('island.refresh')
    expect(backend.calls.listWorktreePs).toHaveLength(worktreeCallsWhileOff)
    expect(runtime.getState().items.some((row) => row.id === 'bot:item:LocalBot:1')).toBe(true)

    const on = (await mock.request('island.settings.update', {
      enableRemoteMonitor: true
    })) as IslandActionResult
    expect(on.ok).toBe(true)
    await waitFor(() => runtime.getState().items.some((row) => row.id === 'remote:agent:remote-a:pane-1'))
    await waitFor(() => runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteBot:3'))
    expect(runtime.getState().remoteMonitor).toMatchObject({ enabled: true, servers: 1 })
  })
})

describe('remote Bot home rows in runtime state and jumps (Issue #21)', () => {
  function botHomeWorktree(
    worktreeId: string,
    botName: string,
    agents: OrcaRemoteWorktree['agents'],
    partial: Partial<OrcaRemoteWorktree> = {}
  ): OrcaRemoteWorktree {
    return remoteWorktree({
      worktreeId,
      displayName: botName,
      repo: `${botName.toLowerCase()}-home`,
      workspaceKind: 'bot-home',
      bot: botName,
      botHome: true,
      botOwner: { botId: `bot-${worktreeId}` },
      status: 'working',
      agents,
      ...partial
    })
  }

  it('shows remote Bot home rows as kind bot with clear titles and dedupes per conversation', async () => {
    const mock = createMockOrca()
    addBaseHost(mock)
    const backend = createFakeBackend()
    backend.state.environments = [
      { id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }
    ]
    backend.state.bots = [
      {
        id: 'bot-shared',
        name: 'RemoteAlpha',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'remote-a', on: 'remote-a' }
      }
    ]
    backend.state.items = {
      RemoteAlpha: [
        item(5, {
          owner: { botId: 'bot-shared', name: 'RemoteAlpha' },
          title: '远程 Bot 任务',
          question: '继续吗？',
          chat: { id: 'chat-shared', title: '共享会话' }
        })
      ]
    }
    backend.state.chats = { RemoteAlpha: [] }
    backend.state.worktrees = {
      'remote-a': [
        botHomeWorktree(
          'wt-shared',
          'RemoteAlpha',
          [
            {
              paneKey: 'pane-shared',
              address: 'term_shared',
              state: 'working',
              agentType: 'claude',
              displayName: null,
              conversationName: '会话标题',
              taskTitle: null,
              activityTitle: 'Home',
              orcaSessionId: 'chat-shared'
            }
          ],
          { botOwner: { botId: 'bot-shared' } }
        ),
        botHomeWorktree('wt-solo', 'RemoteBeta', [
          {
            paneKey: 'pane-solo',
            address: 'term_solo',
            state: 'working',
            agentType: 'claude',
            displayName: null,
            conversationName: null,
            taskTitle: null,
            activityTitle: null,
            orcaSessionId: 'chat-solo'
          }
        ]),
        botHomeWorktree('wt-bare', 'RemoteGamma', [], {
          status: 'inactive',
          sidebarStatus: 'inactive',
          unread: true
        })
      ]
    }

    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() => runtime.getState().remoteMonitor?.servers === 1)
    await waitFor(() =>
      runtime
        .getState()
        .items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')
    )
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'remote:agent:remote-a:pane-solo')
    )

    const state = runtime.getState()
    // The richer remote Bot item wins over the RemoteTracker home row for the
    // same (environment, botName, chatId).
    const sharedItem = state.items.find((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')!
    expect(sharedItem).toMatchObject({
      kind: 'bot',
      source: 'bot_item',
      botName: 'RemoteAlpha',
      title: '远程 Bot 任务',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-shared',
        environment: 'remote-a',
        environmentId: 'env-a',
        botId: 'bot-shared',
        workspaceId: 'wt-shared'
      }
    })
    expect(state.items.some((row) => row.id === 'remote:agent:remote-a:pane-shared')).toBe(false)

    // A standalone remote Bot home row is kind bot and uses its Bot name as the
    // title when no clearer task title exists — never `claude`.
    const solo = state.items.find((row) => row.id === 'remote:agent:remote-a:pane-solo')!
    expect(solo).toMatchObject({
      kind: 'bot',
      source: 'terminal',
      botName: 'RemoteBeta',
      title: 'RemoteBeta',
      agent: 'claude',
      target: {
        type: 'bot_chat',
        bot: 'RemoteBeta',
        chatId: 'chat-solo',
        environment: 'remote-a',
        environmentId: 'env-a',
        workspaceId: 'wt-solo',
        botId: 'bot-wt-solo'
      }
    })

    // Agentless botHome fallback row is also a Bot row without chatId.
    const bare = state.items.find((row) => row.id === 'remote:workspace:remote-a:wt-bare')!
    expect(bare).toMatchObject({
      kind: 'bot',
      botName: 'RemoteGamma',
      title: 'RemoteGamma',
      state: 'done',
      target: {
        type: 'bot_chat',
        bot: 'RemoteGamma',
        environment: 'remote-a',
        environmentId: 'env-a',
        workspaceId: 'wt-bare',
        botId: 'bot-wt-bare'
      }
    })
    expect(bare.target && 'chatId' in bare.target).toBe(false)
  })

  it('jumps a remote Bot home row through local window claims and falls back to openBotWindow', async () => {
    const mock = createMockOrca()
    addBaseHost(mock)
    const backend = createFakeBackend()
    const extraCalls = {
      listWindows: 0,
      focusWindow: [] as string[],
      openBotWindow: [] as (string | undefined)[][]
    }
    let windows: Record<string, unknown>[] = [
      {
        windowKey: 'bot-win',
        kind: 'bot',
        title: 'RemoteAlpha (remote-a)',
        focused: true,
        live: true,
        claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }],
        view: { activeWorkspace: null }
      }
    ]
    Object.assign(backend.cli as object, {
      async listWindows() {
        extraCalls.listWindows += 1
        return windows
      },
      async focusWindow(windowKey: string) {
        extraCalls.focusWindow.push(windowKey)
      },
      async openBotWindow(bot: string, host?: string) {
        extraCalls.openBotWindow.push([bot, host])
      }
    })
    backend.state.environments = [
      { id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }
    ]
    backend.state.worktrees = {
      'remote-a': [
        botHomeWorktree(
          'wt-jump',
          'RemoteAlpha',
          [
            {
              paneKey: 'pane-jump',
              address: 'term_jump',
              state: 'working',
              agentType: 'claude',
              displayName: null,
              conversationName: null,
              taskTitle: '跳转任务',
              orcaSessionId: 'chat-jump'
            }
          ],
          { botOwner: { botId: 'bot-1' } }
        )
      ]
    }

    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'remote:agent:remote-a:pane-jump')
    )
    const row = runtime.getState().items.find(
      (item) => item.id === 'remote:agent:remote-a:pane-jump'
    )!
    expect(row.kind).toBe('bot')

    const firstJump = (await mock.request('island.jump', { id: row.id })) as JumpResponse
    expect(firstJump.ok).toBe(true)
    expect(firstJump.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(backend.calls.openBotChat).toEqual([
      { chatId: 'chat-jump', bot: 'RemoteAlpha', environment: 'remote-a' }
    ])
    expect(extraCalls.focusWindow).toEqual(['bot-win'])
    expect(extraCalls.openBotWindow).toEqual([])
    // Remote Bot jumps never raise/focus the local main window first.
    expect(backend.calls.focusMainWindow).toBe(0)

    windows = []
    const secondJump = (await mock.request('island.jump', { id: row.id })) as JumpResponse
    expect(secondJump.ok).toBe(true)
    expect(secondJump.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'open-bot-window', ok: true }
    ])
    expect(extraCalls.openBotWindow).toEqual([['bot-1', 'runtime:env-a']])
    expect(backend.calls.focusMainWindow).toBe(0)
  })
})

describe('round 2 chatless remote open_bot_chat helper messages (Issue #21)', () => {
  async function createCustomHelper(): Promise<string> {
    const file = path.join(tempRoot, 'issue21-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    return file
  }

  it('focuses a remote Bot window from a chat-less open_bot_chat and rejects local chat-less targets', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addBaseHost(mock)
    const backend = createFakeBackend()
    const extraCalls = {
      listWindows: 0,
      focusWindow: [] as string[],
      openBotWindow: [] as (string | undefined)[][]
    }
    Object.assign(backend.cli as object, {
      async listWindows() {
        extraCalls.listWindows += 1
        return [
          {
            windowKey: 'bot-win',
            kind: 'bot',
            title: 'RemoteAlpha (remote-a)',
            focused: true,
            live: true,
            claims: [{ kind: 'bot', hostId: 'runtime:env-a', botId: 'bot-1' }],
            view: { activeWorkspace: null }
          }
        ]
      },
      async focusWindow(windowKey: string) {
        extraCalls.focusWindow.push(windowKey)
      },
      async openBotWindow(bot: string, host?: string) {
        extraCalls.openBotWindow.push([bot, host])
      }
    })
    backend.state.environments = [
      { id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }
    ]
    backend.state.bots = [
      {
        id: 'bot-1',
        name: 'RemoteAlpha',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'remote-a', on: 'remote-a' }
      }
    ]
    backend.state.items = { RemoteAlpha: [] }
    backend.state.chats = { RemoteAlpha: [] }
    backend.state.worktrees = {
      'remote-a': [
        remoteWorktree({
          worktreeId: 'wt-helper',
          displayName: 'RemoteAlpha',
          repo: 'remotealpha-home',
          workspaceKind: 'bot-home',
          bot: 'RemoteAlpha',
          botHome: true,
          botOwner: { botId: 'bot-1' },
          status: 'working',
          agents: [
            {
              paneKey: 'pane-helper',
              address: 'term_helper',
              state: 'working',
              agentType: 'claude',
              displayName: null,
              conversationName: null,
              taskTitle: 'Helper 跳转任务',
              orcaSessionId: null
            }
          ]
        })
      ]
    }

    const spawn = createFakeSpawn((child) => {
      child.sendReady('win32-x64', '0.2.4')
    })
    const runtime = await boot(mock, backend, { spawn: spawn.spawn })
    const started = (await mock.request('island.helper.download')) as IslandActionResult
    expect(started.ok).toBe(true)
    const child = spawn.records[0].child

    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'remote:agent:remote-a:pane-helper')
    )
    const row = runtime.getState().items.find(
      (item) => item.id === 'remote:agent:remote-a:pane-helper'
    )!
    expect(row.target).toMatchObject({ type: 'bot_chat', bot: 'RemoteAlpha', environment: 'remote-a' })
    expect(row.target && 'chatId' in row.target).toBe(false)

    child.emitStdout(
      `${JSON.stringify({ type: 'open_bot_chat', itemId: row.id, bot: 'RemoteAlpha' })}\n`
    )
    await waitFor(() => extraCalls.focusWindow.length === 1)
    expect(extraCalls.focusWindow).toEqual(['bot-win'])
    expect(backend.calls.openBotChat).toEqual([])
    expect(extraCalls.openBotWindow).toEqual([])
    expect(backend.calls.focusMainWindow).toBe(0)

    // A local target without a chatId is rejected cleanly (no throw, no calls).
    const callsBefore = {
      focusMain: backend.calls.focusMainWindow,
      openChat: backend.calls.openBotChat.length,
      focusWindow: extraCalls.focusWindow.length,
      openWindow: extraCalls.openBotWindow.length
    }
    const localRejected = await runtime.runJump({ type: 'bot_chat', bot: 'LocalBot' })
    expect(localRejected.ok).toBe(false)
    expect(localRejected.error?.code).toBe('invalid_target')
    child.emitStdout(
      `${JSON.stringify({ type: 'open_bot_chat', itemId: 'missing-local-item', bot: 'LocalBot' })}\n`
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(backend.calls.focusMainWindow).toBe(callsBefore.focusMain)
    expect(backend.calls.openBotChat.length).toBe(callsBefore.openChat)
    expect(extraCalls.focusWindow.length).toBe(callsBefore.focusWindow)
    expect(extraCalls.openBotWindow.length).toBe(callsBefore.openWindow)
    expect(runtime.getState().helper.running).toBe(true)
  })
})

describe('v0.2.5 remote Bot task rows open in the main window (Issue #51)', () => {
  function setupScenario(mock: MockOrca) {
    addBaseHost(mock)
    mock.host.on('workspace.open', () => ({ opened: true }))
    const backend = createFakeBackend()
    const extraCalls = {
      listWindows: 0,
      focusWindow: [] as string[],
      openBotWindow: [] as (string | undefined)[][]
    }
    Object.assign(backend.cli as object, {
      async listWindows() {
        extraCalls.listWindows += 1
        return []
      },
      async focusWindow(windowKey: string) {
        extraCalls.focusWindow.push(windowKey)
      },
      async openBotWindow(bot: string, host?: string) {
        extraCalls.openBotWindow.push([bot, host])
      }
    })
    backend.state.environments = [
      { id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }
    ]
    backend.state.bots = [
      {
        id: 'bot-shared',
        name: 'RemoteAlpha',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'remote-a', on: 'remote-a' }
      },
      {
        id: 'bot-solo',
        name: 'RemoteBeta',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'remote-a', on: 'remote-a' }
      },
      {
        id: 'bot-decoy',
        name: 'RemoteDecoy',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'remote-a', on: 'remote-a' }
      }
    ]
    backend.state.items = {
      RemoteAlpha: [
        item(5, {
          owner: { botId: 'bot-shared', name: 'RemoteAlpha' },
          title: '远程 Bot 任务',
          question: '继续吗？',
          chat: { id: 'chat-shared', title: '共享会话' }
        })
      ],
      RemoteBeta: [],
      RemoteDecoy: []
    }
    backend.state.chats = { RemoteAlpha: [], RemoteBeta: [], RemoteDecoy: [] }
    const home = (
      worktreeId: string,
      botName: string,
      botId: string,
      worktreeAgents: OrcaRemoteWorktree['agents']
    ): OrcaRemoteWorktree =>
      remoteWorktree({
        worktreeId,
        displayName: botName,
        repo: `${botName.toLowerCase()}-home`,
        workspaceKind: 'bot-home',
        bot: botName,
        botHome: true,
        botOwner: { botId },
        status: 'working',
        agents: worktreeAgents
      })
    backend.state.worktrees = {
      'remote-a': [
        home('wt-shared', 'RemoteAlpha', 'bot-shared', [
          {
            paneKey: 'pane-shared',
            address: 'term_shared',
            state: 'working',
            agentType: 'claude',
            displayName: null,
            conversationName: '会话标题',
            taskTitle: null,
            activityTitle: 'Home',
            orcaSessionId: 'chat-shared'
          }
        ]),
        home('wt-solo', 'RemoteBeta', 'bot-solo', [
          {
            paneKey: 'pane-solo',
            address: 'term_solo',
            state: 'working',
            agentType: 'claude',
            displayName: null,
            conversationName: null,
            taskTitle: null,
            activityTitle: null,
            orcaSessionId: 'chat-solo'
          }
        ]),
        // Decoy home row: same environment and chat id, but a different Bot.
        home('wt-decoy', 'RemoteDecoy', 'bot-decoy', [
          {
            paneKey: 'pane-decoy',
            address: 'term_decoy',
            state: 'working',
            agentType: 'claude',
            displayName: null,
            conversationName: null,
            taskTitle: null,
            activityTitle: null,
            orcaSessionId: 'chat-shared'
          }
        ])
      ]
    }
    return { backend, extraCalls }
  }

  it('opens a bot_item row in the main window via workspace.open from the panel (no new window)', async () => {
    const mock = createMockOrca()
    const { backend, extraCalls } = setupScenario(mock)
    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')
    )
    const row = runtime.getState().items.find(
      (item) => item.id === 'bot:item:remote-a:RemoteAlpha:5'
    )!
    // A decoy home row in the same environment shares `chat-shared` but
    // belongs to a different Bot and must not be selected.
    expect(row.target).toMatchObject({ type: 'bot_chat', workspaceId: 'wt-shared' })
    expect(
      runtime
        .getState()
        .items.find((item) => item.id === 'remote:agent:remote-a:pane-decoy')?.target
    ).toMatchObject({ type: 'bot_chat', workspaceId: 'wt-decoy' })

    const jump = (await mock.request('island.jump', { id: row.id })) as JumpResponse
    expect(jump.ok).toBe(true)
    expect(jump.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'window-focus', ok: true },
      { step: 'workspace-open', ok: true }
    ])
    expect(mock.host.callsOf('workspace.open')).toEqual([{ workspaceId: 'wt-shared' }])
    expect(backend.calls.focusMainWindow).toBe(1)
    expect(backend.calls.openBotChat).toEqual([
      { chatId: 'chat-shared', bot: 'RemoteAlpha', environment: 'remote-a' }
    ])
    expect(extraCalls.focusWindow).toEqual([])
    expect(extraCalls.openBotWindow).toEqual([])
  })

  it('opens a RemoteTracker home row in the main window via workspace.open from the panel (no new window)', async () => {
    const mock = createMockOrca()
    const { backend, extraCalls } = setupScenario(mock)
    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'remote:agent:remote-a:pane-solo')
    )
    const row = runtime.getState().items.find(
      (item) => item.id === 'remote:agent:remote-a:pane-solo'
    )!
    expect(row.kind).toBe('bot')
    expect(row.target).toMatchObject({ type: 'bot_chat', workspaceId: 'wt-solo' })

    const jump = (await mock.request('island.jump', { id: row.id })) as JumpResponse
    expect(jump.ok).toBe(true)
    expect(jump.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'window-focus', ok: true },
      { step: 'workspace-open', ok: true }
    ])
    expect(mock.host.callsOf('workspace.open')).toEqual([{ workspaceId: 'wt-solo' }])
    expect(backend.calls.focusMainWindow).toBe(1)
    expect(backend.calls.openBotChat).toEqual([
      { chatId: 'chat-solo', bot: 'RemoteBeta', environment: 'remote-a' }
    ])
    expect(extraCalls.focusWindow).toEqual([])
    expect(extraCalls.openBotWindow).toEqual([])
  })

  it('opens bot_item and RemoteTracker home rows in the main window via workspace.open from Helper open_bot_chat', async () => {
    const file = path.join(tempRoot, 'issue51-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    const mock = createMockOrca({ settings: { helperBinaryPath: file } })
    const { backend, extraCalls } = setupScenario(mock)
    const spawn = createFakeSpawn((child) => {
      child.sendReady('win32-x64', '0.2.4')
    })
    const runtime = await boot(mock, backend, { spawn: spawn.spawn })
    const started = (await mock.request('island.helper.download')) as IslandActionResult
    expect(started.ok).toBe(true)
    const child = spawn.records[0].child

    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')
    )
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'remote:agent:remote-a:pane-solo')
    )

    child.emitStdout(
      `${JSON.stringify({ type: 'open_bot_chat', itemId: 'bot:item:remote-a:RemoteAlpha:5', bot: 'RemoteAlpha' })}\n`
    )
    await waitFor(() => mock.host.callsOf('workspace.open').length === 1)
    expect(mock.host.callsOf('workspace.open')).toEqual([{ workspaceId: 'wt-shared' }])
    expect(backend.calls.focusMainWindow).toBe(1)
    expect(extraCalls.focusWindow).toEqual([])
    expect(extraCalls.openBotWindow).toEqual([])

    child.emitStdout(
      `${JSON.stringify({ type: 'open_bot_chat', itemId: 'remote:agent:remote-a:pane-solo', bot: 'RemoteBeta' })}\n`
    )
    await waitFor(() => mock.host.callsOf('workspace.open').length === 2)
    expect(mock.host.callsOf('workspace.open')).toEqual([
      { workspaceId: 'wt-shared' },
      { workspaceId: 'wt-solo' }
    ])
    expect(backend.calls.focusMainWindow).toBe(2)
    expect(extraCalls.focusWindow).toEqual([])
    expect(extraCalls.openBotWindow).toEqual([])
    expect(runtime.getState().helper.running).toBe(true)
  })
})

describe('filtered remote Bot homes still jump to the existing window (Issue #60)', () => {
  const hiddenWorkspaceId = 'folder:wt-hidden'

  function setupScenario(
    mock: MockOrca,
    options: { homePresent?: boolean; workspaceOpenError?: Error } = {}
  ) {
    addBaseHost(mock)
    mock.host.on('workspace.open', () => {
      if (options.workspaceOpenError) throw options.workspaceOpenError
      return { opened: true }
    })
    const backend = createFakeBackend()
    const extraCalls = {
      listWindows: 0,
      focusWindow: [] as string[],
      openBotWindow: [] as (string | undefined)[][]
    }
    let windows: unknown[] = []
    Object.assign(backend.cli as object, {
      async listWindows() {
        extraCalls.listWindows += 1
        return windows
      },
      async focusWindow(windowKey: string) {
        extraCalls.focusWindow.push(windowKey)
      },
      async openBotWindow(bot: string, host?: string) {
        extraCalls.openBotWindow.push([bot, host])
      }
    })
    backend.state.environments = [
      { id: 'env-a', name: 'remote-a', hostPlatform: 'linux', runtimeId: 'rt-a', endpoints: [] }
    ]
    backend.state.bots = [
      {
        id: 'bot-hidden',
        name: 'RemoteAlpha',
        agent: 'claude',
        paused: false,
        remote: true,
        server: { name: 'remote-a', on: 'remote-a' }
      }
    ]
    backend.state.items = {
      RemoteAlpha: [
        item(5, {
          owner: { botId: 'bot-hidden', name: 'RemoteAlpha' },
          title: '折叠头像任务',
          chat: { id: 'chat-5', title: '折叠会话' }
        }),
        item(6, {
          owner: { botId: 'bot-hidden', name: 'RemoteAlpha' },
          title: '展开行任务',
          chat: { id: 'chat-6', title: '展开会话' }
        })
      ]
    }
    backend.state.chats = { RemoteAlpha: [] }
    const inactiveHome = remoteWorktree({
      worktreeId: hiddenWorkspaceId,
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
      lastActivityAt: clock.t - 86_400_000,
      agents: []
    })
    backend.state.worktrees = {
      'remote-a': options.homePresent === false ? [] : [inactiveHome]
    }
    return {
      backend,
      extraCalls,
      setWindows(next: unknown[]) {
        windows = next
      }
    }
  }

  it.each([
    { label: 'Windows', platform: 'win32-x64' as const, nodePlatform: 'win32' as const },
    { label: 'macOS', platform: 'darwin-x64' as const, nodePlatform: 'darwin' as const }
  ])(
    'uses workspace.open for collapsed-slot and expanded-row helper events on $label',
    async ({ platform, nodePlatform }) => {
      const file = path.join(tempRoot, `issue60-${nodePlatform}-helper`)
      await writeFile(file, Buffer.from('custom helper bytes'))
      if (process.platform !== 'win32') await chmod(file, 0o755)
      const mock = createMockOrca({ settings: { helperBinaryPath: file } })
      const { backend, extraCalls } = setupScenario(mock)
      const spawn = createFakeSpawn((child) => {
        child.sendReady(platform, '0.2.4')
      })
      const runtime = await boot(mock, backend, {
        platform,
        nodePlatform,
        spawn: spawn.spawn
      })
      const started = (await mock.request('island.helper.download')) as IslandActionResult
      expect(started.ok).toBe(true)
      const child = spawn.records[0].child

      await mock.request('island.refresh')
      await waitFor(() =>
        runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')
      )
      await waitFor(() =>
        runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:6')
      )
      const state = runtime.getState()
      expect(state.items.some((row) => row.id.startsWith('remote:'))).toBe(false)
      expect(
        state.items
          .filter((row) => row.id.startsWith('bot:item:remote-a:RemoteAlpha:'))
          .map((row) => row.target)
      ).toEqual([
        expect.objectContaining({ type: 'bot_chat', workspaceId: hiddenWorkspaceId }),
        expect.objectContaining({ type: 'bot_chat', workspaceId: hiddenWorkspaceId })
      ])

      child.emitStdout(
        `${JSON.stringify({
          type: 'open_bot_chat',
          itemId: 'bot:item:remote-a:RemoteAlpha:5',
          bot: 'RemoteAlpha',
          chatId: 'chat-5'
        })}\n`
      )
      await waitFor(() => mock.host.callsOf('workspace.open').length === 1)
      child.emitStdout(
        `${JSON.stringify({
          type: 'open_bot_chat',
          itemId: 'bot:item:remote-a:RemoteAlpha:6',
          bot: 'RemoteAlpha',
          chatId: 'chat-6'
        })}\n`
      )
      await waitFor(() => mock.host.callsOf('workspace.open').length === 2)

      expect(mock.host.callsOf('workspace.open')).toEqual([
        { workspaceId: hiddenWorkspaceId },
        { workspaceId: hiddenWorkspaceId }
      ])
      expect(backend.calls.focusMainWindow).toBe(2)
      expect(extraCalls.focusWindow).toEqual([])
      expect(extraCalls.openBotWindow).toEqual([])
      expect(runtime.getState().helper.running).toBe(true)
    }
  )

  it('falls back to a new Bot window when no filtered home id is available', async () => {
    const mock = createMockOrca()
    const { backend, extraCalls } = setupScenario(mock, { homePresent: false })
    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')
    )
    const row = runtime
      .getState()
      .items.find((item) => item.id === 'bot:item:remote-a:RemoteAlpha:5')!
    expect(row.target).toMatchObject({ type: 'bot_chat', environment: 'remote-a' })
    expect(row.target && 'workspaceId' in row.target).toBe(false)

    const jump = (await mock.request('island.jump', { id: row.id })) as JumpResponse
    expect(jump.ok).toBe(true)
    expect(jump.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'open-bot-window', ok: true }
    ])
    expect(mock.host.callsOf('workspace.open')).toEqual([])
    expect(extraCalls.openBotWindow).toEqual([['bot-hidden', 'runtime:env-a']])
  })

  it('clears the home id and falls back after the paired server goes offline', async () => {
    const mock = createMockOrca()
    const { backend, extraCalls } = setupScenario(mock)
    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')
    )
    expect(
      runtime
        .getState()
        .items.find((item) => item.id === 'bot:item:remote-a:RemoteAlpha:5')?.target
    ).toMatchObject({ workspaceId: hiddenWorkspaceId })

    backend.cli.listWorktreePs = async () => {
      throw new Error('remote host offline')
    }
    await mock.request('island.refresh')
    const offlineRow = runtime
      .getState()
      .items.find((item) => item.id === 'bot:item:remote-a:RemoteAlpha:5')!
    expect(offlineRow.target).toMatchObject({ type: 'bot_chat', environment: 'remote-a' })
    expect(offlineRow.target && 'workspaceId' in offlineRow.target).toBe(false)

    const jump = (await mock.request('island.jump', { id: offlineRow.id })) as JumpResponse
    expect(jump.ok).toBe(true)
    expect(jump.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'open-bot-window', ok: true }
    ])
    expect(mock.host.callsOf('workspace.open')).toEqual([])
    expect(extraCalls.openBotWindow).toEqual([['bot-hidden', 'runtime:env-a']])
  })

  it('keeps the existing Bot-window focus path ahead of workspace.open', async () => {
    const mock = createMockOrca()
    const { backend, extraCalls, setWindows } = setupScenario(mock)
    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')
    )
    setWindows([
      {
        windowKey: 'bot-win',
        kind: 'bot',
        title: 'RemoteAlpha (remote-a)',
        focused: true,
        live: true,
        claims: [
          {
            kind: 'bot',
            hostId: 'runtime:env-a',
            botId: 'bot-hidden',
            homeWorkspaceKey: hiddenWorkspaceId
          }
        ],
        view: { activeWorkspace: null }
      }
    ])

    const jump = (await mock.request('island.jump', {
      id: 'bot:item:remote-a:RemoteAlpha:5'
    })) as JumpResponse
    expect(jump.ok).toBe(true)
    expect(jump.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'focus-bot-window', ok: true }
    ])
    expect(extraCalls.focusWindow).toEqual(['bot-win'])
    expect(mock.host.callsOf('workspace.open')).toEqual([])
    expect(extraCalls.openBotWindow).toEqual([])
  })

  it('retains the new-window fallback when workspace.open rejects the folder', async () => {
    const error = Object.assign(new Error('remote workspace unavailable'), {
      code: 'workspace_not_found'
    })
    const mock = createMockOrca()
    const { backend, extraCalls } = setupScenario(mock, { workspaceOpenError: error })
    const runtime = await boot(mock, backend)
    await mock.request('island.refresh')
    await waitFor(() =>
      runtime.getState().items.some((row) => row.id === 'bot:item:remote-a:RemoteAlpha:5')
    )

    const jump = (await mock.request('island.jump', {
      id: 'bot:item:remote-a:RemoteAlpha:5'
    })) as JumpResponse
    expect(jump.ok).toBe(true)
    expect(jump.steps).toEqual([
      { step: 'open-bot-chat', ok: true },
      { step: 'window-focus', ok: true },
      { step: 'workspace-open', ok: false, detail: 'remote workspace unavailable' },
      { step: 'open-bot-window', ok: true }
    ])
    expect(mock.host.callsOf('workspace.open')).toEqual([{ workspaceId: hiddenWorkspaceId }])
    expect(extraCalls.openBotWindow).toEqual([['bot-hidden', 'runtime:env-a']])
  })
})
