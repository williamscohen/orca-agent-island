import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import type { OrcaCli } from '../src/cli'
import type { BotChat, BotInfo, OrcaCliItem, PluginListEntry } from '../src/cli'
import {
  HELPER_ENABLED_STORAGE_KEY,
  MAX_REMOTE_BOT_AVATAR_OVERRIDES,
  PANEL_ID,
  POSITION_STORAGE_KEY,
  REMOTE_BOT_AVATARS_STORAGE_KEY,
  STATUS_BAR_ID,
  THEME_STORAGE_KEY,
  VISIBLE_STORAGE_KEY,
  activateWith,
  botChatIdFromPane,
  deactivate,
  dedupeBotItems,
  describeRemoteBotItem,
  isValidRemoteBotAvatarKey,
  isRemoteBotItem,
  makeRemoteBotKey,
  matchBotRecordForAgentItem,
  nonRepeatingNotifyBody,
  panelStateSignature,
  pruneNotifyCache,
  sanitizeRemoteBotAvatars,
  toSnapshotItem,
  withBrandAvatarFallback,
  NOTIFY_BURST_WINDOW_MS,
  NOTIFY_CACHE_LIMIT,
  NOTIFY_CACHE_TTL_MS,
  type AgentIslandRuntime,
  type RuntimeOverrides
} from '../src/main'
import { t } from '../src/i18n'
import { sha256Hex, type FetchResponseLike } from '../src/helper-manager'
import {
  HELPER_VERSION,
  helperCachePath,
  helperDataRoot,
  type ChecksumManifest
} from '../src/helper-manifest'
import { PANEL_REQUEST_NAMES, PANEL_STATE_EVENT } from '../src/panel-contract'
import {
  DEFAULT_MASCOT_BG,
  resetAvailableMascotsCache,
  type BotAvatarRecord,
  type BotAvatarSnapshot
} from '../src/bot-avatar'
import { AGENT_BRAND_PNG_DATA_URIS } from '../src/agent-brand-icons.generated'
import { MAX_LINE_BYTES, clipText, decodeHelperLine, decodeWorkerLine } from '../src/protocol'
import type {
  HelperPlatform,
  IslandActionResult,
  IslandItemView,
  IslandStateView,
  JumpResponse
} from '../src/types'
import {
  FakeChild,
  createFakeFetch,
  createFakeSpawn,
  createMockOrca,
  makeResponse,
  waitFor,
  type FakeChild as FakeChildType,
  type MockOrca
} from './helpers/fakes'

// Keys built dynamically so nothing can rewrite the session-list field name.
const SESSIONS_KEY = ['sess', 'ions'].join('')

let tempRoot = ''
const clock = { t: 1_700_000_000_000 }
const runtimes: AgentIslandRuntime[] = []

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'agent-island-runtime-'))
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

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

interface FakeCliOptions {
  bots?: BotInfo[]
  items?: (bot: string) => OrcaCliItem[]
  chats?: (bot: string) => BotChat[]
  plugins?: PluginListEntry[]
  focusMainWindowError?: unknown
  openBotChatError?: unknown
  listPluginsError?: unknown
  openPanelError?: unknown
}

interface FakeCliHandle {
  cli: OrcaCli
  calls: {
    listBots: number
    listItems: string[]
    listChats: string[]
    listPlugins: number
    focusMainWindow: number
    openBotChat: { chatId: string; bot: string }[]
    openPanel: { key: string; panelId?: string }[]
  }
  state: {
    bots: BotInfo[]
    items: (bot: string) => OrcaCliItem[]
    chats: (bot: string) => BotChat[]
    plugins: PluginListEntry[]
  }
}

function createFakeCli(options: FakeCliOptions = {}): FakeCliHandle {
  const state: FakeCliHandle['state'] = {
    bots: options.bots ?? [],
    items: options.items ?? (() => []),
    chats: options.chats ?? (() => []),
    plugins: options.plugins ?? []
  }
  const calls: FakeCliHandle['calls'] = {
    listBots: 0,
    listItems: [],
    listChats: [],
    listPlugins: 0,
    focusMainWindow: 0,
    openBotChat: [],
    openPanel: []
  }
  const cli = {
    async listBots() {
      calls.listBots += 1
      return state.bots
    },
    async listItems(bot: string) {
      calls.listItems.push(bot)
      return state.items(bot)
    },
    async listChats(bot: string) {
      calls.listChats.push(bot)
      return state.chats(bot)
    },
    async listPlugins() {
      calls.listPlugins += 1
      if (options.listPluginsError) throw options.listPluginsError
      return state.plugins
    },
    async openPanel(key: string, panelId?: string) {
      calls.openPanel.push({ key, panelId })
      if (options.openPanelError) throw options.openPanelError
    },
    async focusMainWindow() {
      calls.focusMainWindow += 1
      if (options.focusMainWindowError) throw options.focusMainWindowError
    },
    async openBotChat(chatId: string, bot: string) {
      calls.openBotChat.push({ chatId, bot })
      if (options.openBotChatError) throw options.openBotChatError
    }
  } as unknown as OrcaCli
  return { cli, calls, state }
}

interface SnapshotData {
  workspaces: Record<string, unknown>[]
  agents: Record<string, Record<string, unknown>[]>
  sessions: Record<string, unknown>[]
}

const DEFAULT_WORKSPACE = {
  id: 'w1',
  kind: 'worktree',
  name: 'alpha',
  path: 'C:/repo/alpha',
  branch: 'feat/x',
  status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: 1_699_999_900_000 }
}

const DEFAULT_AGENT = {
  terminalId: 't1',
  title: 'Terminal 1',
  agent: 'claude',
  state: 'working',
  stateStartedAt: 1_699_999_940_000,
  sessionId: 's1',
  task: { title: '实现登录页' }
}

const DEFAULT_SESSION = {
  sessionId: 's1',
  agent: 'claude',
  title: 'Session title',
  workspaceId: 'w1',
  updatedAt: 1_699_999_990_000,
  messageCount: 4,
  totalTokens: 12_340,
  running: true
}

function addSnapshotHost(mock: MockOrca, data: Partial<SnapshotData> = {}): void {
  const workspaces: Record<string, unknown>[] = data.workspaces ?? [DEFAULT_WORKSPACE]
  const agents: Record<string, Record<string, unknown>[]> = data.agents ?? { w1: [DEFAULT_AGENT] }
  const sessions: Record<string, unknown>[] = data.sessions ?? [DEFAULT_SESSION]
  mock.host
    .on('workspace.list', () => ({ workspaces }))
    .on('agents.list', (params) => ({
      agents: agents[String((params as { workspaceId?: string } | undefined)?.workspaceId ?? '')] ?? []
    }))
    .on('agent.listSessions', () => ({ [SESSIONS_KEY]: sessions, truncated: false }))
    .on('statusBar.update', () => ({ ok: true }))
    .on('notifications.show', () => ({ delivered: true }))
}

async function boot(
  mock: MockOrca,
  cli: FakeCliHandle,
  overrides: RuntimeOverrides = {}
): Promise<AgentIslandRuntime> {
  const runtime = await activateWith(mock.orca, {
    platform: 'win32-x64',
    nodePlatform: 'win32',
    env: { LOCALAPPDATA: tempRoot, HOME: tempRoot, USERPROFILE: tempRoot },
    homeDir: tempRoot,
    now: () => clock.t,
    botPollIntervalMs: 60_000,
    botThrottledIntervalMs: 120_000,
    helperReadyTimeoutMs: 300,
    helperStopTimeoutMs: 30,
    cli: cli.cli,
    ...overrides
  })
  runtimes.push(runtime)
  return runtime
}

function placeholderManifest(): RuntimeOverrides['manifest'] {
  return { '0.2.4': { 'win32-x64': '', 'darwin-arm64': '', 'darwin-x64': '' } }
}

async function requestState(mock: MockOrca): Promise<IslandStateView> {
  return (await mock.request('island.getState')) as IslandStateView
}

function agentEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    workspaceId: 'w1',
    paneKey: 'pane-1',
    terminalId: 't1',
    title: 'Terminal 1',
    state: 'working',
    receivedAt: clock.t,
    ...overrides
  }
}

function makeItem(number: number, status: OrcaCliItem['status'], overrides: Partial<OrcaCliItem> = {}): OrcaCliItem {
  return {
    uid: `uid-${number}`,
    number,
    owner: { name: 'reviewer' },
    title: `事项 ${number}`,
    description: null,
    status,
    rawStatus: status,
    chat: { id: 'chat-1', title: '对话' },
    question: null,
    createdAt: clock.t - 60_000,
    updatedAt: clock.t,
    ...overrides
  }
}

// ---------------------------------------------------------------------------
// Activation and degraded mode
// ---------------------------------------------------------------------------

describe('activation — snapshot and degraded mode', () => {
  it('activates without a helper, builds the snapshot, updates the status bar and posts state', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const cli = createFakeCli()
    const spawn = createFakeSpawn()
    const fetch = createFakeFetch(() => {
      throw new Error('activation must not touch the network')
    })
    const runtime = await boot(mock, cli, { spawn: spawn.spawn, fetch: fetch.fetch })

    const state = runtime.getState()
    expect(state.degraded).toBe(true)
    expect(state.helper.running).toBe(false)
    expect(state.helper.platform).toBe('win32-x64')
    expect(state.islandVisible).toBe(true)
    expect(state.protocolVersion).toBe(1)
    expect(state.counts).toMatchObject({ working: 1, blocked: 0, total: 1 })
    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toMatchObject({
      id: 'agent:w1:t1',
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: '实现登录页',
      workspaceName: 'alpha',
      terminalId: 't1',
      sessionId: 's1',
      tokens: 12_340,
      messageCount: 4,
      target: { type: 'terminal', workspaceId: 'w1', terminalId: 't1' }
    })
    expect(state.degradedReason).toContain('桌面悬浮岛 Helper 未运行')

    // Host calls used the documented parameters.
    expect(mock.host.callsOf('workspace.list')).toEqual([{ includeStatus: true }])
    expect(mock.host.callsOf('agents.list')).toContainEqual({ workspaceId: 'w1' })
    expect(mock.host.callsOf('agent.listSessions')).toEqual([{ limit: 50 }])

    // Status bar pushed, panel got island.state.
    await waitFor(() =>
      (mock.host.callsOf('statusBar.update') as Record<string, unknown>[]).some(
        (call) => call.text === 'Island · 1 运行中'
      )
    )
    const statusCalls = mock.host.callsOf('statusBar.update') as Record<string, unknown>[]
    const statusBar = statusCalls[statusCalls.length - 1]
    expect(statusBar).toMatchObject({ id: STATUS_BAR_ID, visible: true, icon: 'agent', tone: 'accent' })
    expect(statusBar.text).toBe('Island · 1 运行中')
    expect(mock.posts.some((post) => post.event === PANEL_STATE_EVENT)).toBe(true)

    // Nothing auto-started, nothing was downloaded, no notification on startup.
    expect(spawn.records).toHaveLength(0)
    expect(fetch.urls).toEqual([])
    expect(mock.host.callsOf('notifications.show')).toEqual([])
    expect(mock.storageStore[HELPER_ENABLED_STORAGE_KEY]).toBeUndefined()
    expect(runtime.getState().settings).toEqual({
      visibility: 'when-minimized',
      dockEdge: 'right',
      enableBotMonitor: true,
      enableRemoteMonitor: true,
      enableNotifications: false,
      helperBinaryPath: '',
      islandScale: 0.8,
      sortMode: 'status-recent',
      capsuleHistoryWindow: '24h',
      language: 'zh-CN'
    })
  })

  it('registers all commands and panel request handlers', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const runtime = await boot(mock, createFakeCli())
    expect([...mock.commands.keys()].sort()).toEqual([
      'agent-island.helper.restart',
      'agent-island.open',
      'agent-island.refresh',
      'agent-island.toggle'
    ])
    for (const name of PANEL_REQUEST_NAMES) {
      expect(mock.panelHandlers.has(name), name).toBe(true)
    }
    expect(runtime.getState().items).toEqual([])
  })

  it('survives every host method failing or being missing', async () => {
    const mock = createMockOrca()
    mock.host
      .on('workspace.list', () => {
        throw new Error('boom')
      })
      .on('agents.list', () => {
        throw new Error('boom')
      })
      .on('agent.listSessions', () => {
        throw new Error('boom')
      })
      .on('settings.get', () => {
        throw new Error('settings unavailable')
      })
      .on('statusBar.update', () => {
        throw new Error('status bar unavailable')
      })
    const runtime = await boot(mock, createFakeCli())
    const state = runtime.getState()
    expect(state.items).toEqual([])
    expect(state.degraded).toBe(true)
    expect(state.settings.visibility).toBe('when-minimized')
    expect(mock.logs.some((line) => line.includes('workspace.list 失败'))).toBe(true)
    expect(mock.logs.some((line) => line.includes('agents.list') && line.includes('失败'))).toBe(true)
    expect(mock.logs.some((line) => line.includes('读取设置失败'))).toBe(true)
  })

  it('reports degraded mode instead of starting the helper when only the manifest placeholder exists', async () => {
    const mock = createMockOrca({ settings: { helperBinaryPath: '' } })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn()
    const runtime = await boot(mock, createFakeCli(), {
      spawn: spawn.spawn,
      manifest: placeholderManifest()
    })
    expect(runtime.getState().helper.phase).toBe('idle')
    expect(runtime.getState().helper.manifestReady).toBe(false)
    expect(runtime.getState().degraded).toBe(true)
    expect(spawn.records).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Events, unread state and notifications
// ---------------------------------------------------------------------------

describe('agent events, unread marks and notifications', () => {
  it('tracks working → blocked → done transitions, unread badges and notifications', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock)
    const runtime = await boot(mock, createFakeCli())

    // working -> blocked: enters needs-attention.
    await mock.emit('agent.status.changed', agentEvent({ state: 'blocked', receivedAt: clock.t + 1000 }))
    let state = runtime.getState()
    expect(state.items[0]).toMatchObject({ state: 'blocked', unread: false, title: '实现登录页' })
    expect(state.counts).toMatchObject({ blocked: 1, needsYou: 1 })
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    expect(mock.host.callsOf('notifications.show')[0]).toEqual({
      title: 'Agent 需要你确认：实现登录页',
      body: 'alpha'
    })

    // blocked -> done: unread finished mark + terminal notification.
    clock.t += 10_000
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t }))
    state = runtime.getState()
    expect(state.items[0]).toMatchObject({ state: 'done', unread: true, finishedAt: clock.t })
    expect(state.counts).toMatchObject({ done: 1, unreadDone: 1, needsYou: 0 })
    await waitFor(() => mock.host.callsOf('notifications.show').length === 2)
    expect(mock.host.callsOf('notifications.show')[1]).toEqual({
      title: 'Agent 完工：实现登录页',
      body: 'alpha'
    })
    await waitFor(() =>
      (mock.host.callsOf('statusBar.update') as Record<string, unknown>[]).some(
        (call) => call.text === 'Island · 1 完工' && call.tone === 'success'
      )
    )

    // Same done event again: no new notification, still unread.
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 10 }))
    expect(mock.host.callsOf('notifications.show')).toHaveLength(2)
    expect(runtime.getState().items[0].unread).toBe(true)
  })

  it('treats state=done with outcome=failure as failed and notifies with the failure title', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock)
    const runtime = await boot(mock, createFakeCli())
    await mock.emit(
      'agent.status.changed',
      agentEvent({ state: 'done', outcome: 'failure', receivedAt: clock.t + 500 })
    )
    const state = runtime.getState()
    expect(state.items[0]).toMatchObject({ state: 'failed', unread: true })
    expect(state.counts).toMatchObject({ failed: 1, unreadDone: 1 })
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    expect((mock.host.callsOf('notifications.show')[0] as { title: string }).title).toBe(
      'Agent 失败：实现登录页'
    )
  })

  it('does not notify for waiting; notifies for blocked→done transitions and respects notification cooldown', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const runtime = await boot(mock, createFakeCli())

    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'working', receivedAt: clock.t }))
    expect(mock.host.callsOf('notifications.show')).toHaveLength(0)
    // Issue #48: entering waiting must not notify or count as needs-you.
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'waiting', receivedAt: clock.t + 10 }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mock.host.callsOf('notifications.show')).toHaveLength(0)
    const waitingState = runtime.getState()
    expect(waitingState.items[0]).toMatchObject({ state: 'waiting' })
    expect(waitingState.counts).toMatchObject({ waiting: 1, blocked: 0, needsYou: 0 })

    // blocked (real needs-you) notifies once.
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'blocked', receivedAt: clock.t + 20 }))
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    expect((mock.host.callsOf('notifications.show')[0] as { title: string }).title).toBe('Agent 需要你确认：Terminal 1')

    // blocked -> done (unread), then working, then done again inside the cooldown window.
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'done', receivedAt: clock.t + 30 }))
    await waitFor(() => mock.host.callsOf('notifications.show').length === 2)
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'working', receivedAt: clock.t + 40 }))
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'done', receivedAt: clock.t + 50 }))
    // Cooldown (1200 ms) suppresses the repeated terminal notification.
    expect(mock.host.callsOf('notifications.show')).toHaveLength(2)
    // Advancing the clock past the cooldown lets a new transition notify again.
    clock.t += 2000
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'working', receivedAt: clock.t }))
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'done', receivedAt: clock.t + 10 }))
    await waitFor(() => mock.host.callsOf('notifications.show').length === 3)
    expect(runtime.getState().counts.unreadDone).toBe(1)
  })

  it('briefly collapses a working event that carries mainAgent.state = done', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const runtime = await boot(mock, createFakeCli())
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        paneKey: 'pane-b',
        workspaceId: null,
        terminalId: undefined,
        title: '主 Agent 完成',
        state: 'working',
        mainAgent: { state: 'done', outcome: 'success', stateStartedAt: clock.t }
      })
    )
    expect(runtime.getState().items.find((item) => item.id.includes('pane-b'))?.state).toBe('done')
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    expect((mock.host.callsOf('notifications.show')[0] as { title: string }).title).toBe('Agent 完工：主 Agent 完成')
  })

  it('does not notify when enableNotifications is false', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: false } })
    addSnapshotHost(mock)
    const runtime = await boot(mock, createFakeCli())
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 100 }))
    expect(runtime.getState().items[0].state).toBe('done')
    expect(mock.host.callsOf('notifications.show')).toEqual([])
  })

  it('does not throw when the host lacks notifications.show', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock)
    mock.host.methods.delete('notifications.show')
    const runtime = await boot(mock, createFakeCli())
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 100 }))
    expect(runtime.getState().items[0]).toMatchObject({ state: 'done', unread: true })
  })

  it('applies workspace.changed, workspace.removed and workspace.created events', async () => {
    const mock = createMockOrca()
    let createdAgents: Record<string, unknown>[] = []
    addSnapshotHost(mock)
    mock.host.on('agents.list', (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      if (workspaceId === 'w-new') return { agents: createdAgents }
      return { agents: workspaceId === 'w1' ? [DEFAULT_AGENT] : [] }
    })
    const runtime = await boot(mock, createFakeCli())

    // Finishing an agent marks it unread; focusing its workspace clears that mark.
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 100 }))
    expect(runtime.getState().items[0]).toMatchObject({ state: 'done', unread: true })
    await mock.emit('workspace.changed', {
      context: { workspaceId: 'w1', branch: 'feat/x', displayName: 'alpha', terminals: [{ id: 't1', title: 'Terminal 1' }] }
    })
    expect(runtime.getState().items[0]).toMatchObject({ unread: false, workspaceName: 'alpha' })

    // A brand new workspace arrives through workspace.created.
    createdAgents = [
      { terminalId: 't9', title: '新终端', agent: 'codex', state: 'working', stateStartedAt: clock.t }
    ]
    await mock.emit('workspace.created', {
      workspaceId: 'w-new-raw',
      workspaceListId: 'w-new',
      kind: 'worktree',
      path: 'C:/repo/beta',
      branch: 'feat/beta'
    })
    await waitFor(() => runtime.getState().items.some((item) => item.id === 'agent:w-new:t9'))
    const created = runtime.getState().items.find((item) => item.id === 'agent:w-new:t9')!
    expect(created).toMatchObject({ title: '新终端', workspaceName: 'beta', state: 'working', agent: 'codex' })
    expect(created.target).toEqual({ type: 'terminal', workspaceId: 'w-new', terminalId: 't9' })

    // Removing the first workspace drops its entries.
    await mock.emit('workspace.removed', { workspaceId: 'w1', kind: 'worktree', path: 'C:/repo/alpha' })
    expect(runtime.getState().items.some((item) => item.id === 'agent:w1:t1')).toBe(false)
    expect(runtime.getState().items.some((item) => item.id === 'agent:w-new:t9')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Panel requests
// ---------------------------------------------------------------------------

describe('panel requests', () => {
  it('serves island.getState without side effects', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const runtime = await boot(mock, createFakeCli())
    const before = mock.host.calls.length
    const state = await requestState(mock)
    expect(state.items).toHaveLength(1)
    expect(state).toEqual({ ...runtime.getState(), generatedAt: clock.t })
    expect(mock.host.calls.length).toBe(before)
  })

  it('island.refresh re-reads the snapshot and re-detects the helper', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const runtime = await boot(mock, createFakeCli())
    const listCalls = mock.host.callsOf('workspace.list').length
    const state = (await mock.request('island.refresh')) as IslandStateView
    expect(mock.host.callsOf('workspace.list').length).toBe(listCalls + 1)
    expect(state.items).toHaveLength(1)
    expect(runtime.getState().helper.phase).toBe('idle')
  })

  it('island.toggle hides and shows the island and persists the flag', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const cli = createFakeCli()
    const runtime = await boot(mock, cli)
    const result = (await mock.request('island.toggle', { visible: false })) as IslandActionResult
    expect(result.ok).toBe(true)
    expect(result.state.islandVisible).toBe(false)
    expect(mock.storageStore[VISIBLE_STORAGE_KEY]).toBe(false)
    await waitFor(() =>
      (mock.host.callsOf('statusBar.update') as Record<string, unknown>[]).some((call) =>
        String(call.tooltip).includes('悬浮岛已关闭')
      )
    )
    const invalid = (await mock.request('island.toggle', { visible: 'no' })) as IslandActionResult
    expect(invalid.ok).toBe(false)
    expect(invalid.error).toContain('visible')
    const back = (await mock.request('island.toggle', { visible: true })) as IslandActionResult
    expect(back.state.islandVisible).toBe(true)
    expect(mock.storageStore[VISIBLE_STORAGE_KEY]).toBe(true)
    expect(runtime.getState().helper.running).toBe(false)
  })

  it('island.dismiss clears one unread finished item or all of them', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const runtime = await boot(mock, createFakeCli())
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'working', receivedAt: clock.t }))
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-a', state: 'done', receivedAt: clock.t + 10 }))
    await mock.emit('agent.status.changed', agentEvent({ paneKey: 'pane-b', terminalId: 't2', state: 'working', receivedAt: clock.t }))
    await mock.emit(
      'agent.status.changed',
      agentEvent({ paneKey: 'pane-b', terminalId: 't2', state: 'done', receivedAt: clock.t + 10 })
    )
    expect(runtime.getState().counts.unreadDone).toBe(2)

    const invalid = (await mock.request('island.dismiss', { id: 5 })) as IslandActionResult
    expect(invalid.ok).toBe(false)
    const invalidAll = (await mock.request('island.dismiss', { all: 'yes' })) as IslandActionResult
    expect(invalidAll.ok).toBe(false)

    const doneA = runtime.getState().items.find((item) => item.state === 'done' && item.id === 'agent:w1:t1')!
    const one = (await mock.request('island.dismiss', { id: doneA.id })) as IslandActionResult
    expect(one.ok).toBe(true)
    expect(one.state.counts.unreadDone).toBe(1)
    expect(one.state.items.find((item) => item.id === doneA.id)?.unread).toBe(false)

    const all = (await mock.request('island.dismiss', { all: true })) as IslandActionResult
    expect(all.ok).toBe(true)
    expect(all.state.counts.unreadDone).toBe(0)
    // Dismissing again is a harmless no-op.
    const again = (await mock.request('island.dismiss', {})) as IslandActionResult
    expect(again.ok).toBe(true)
  })

  it('island.jump validates input, reports unknown items and focuses agent targets', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    mock.host
      .on('terminal.focus', () => ({ focused: true }))
      .on('workspace.open', () => ({ ok: true }))
    const cli = createFakeCli()
    const runtime = await boot(mock, cli)

    const missing = (await mock.request('island.jump', {})) as JumpResponse
    expect(missing).toMatchObject({ ok: false, target: null, error: { code: 'invalid_params' } })

    const unknown = (await mock.request('island.jump', { id: 'nope' })) as JumpResponse
    expect(unknown).toMatchObject({ ok: false, target: null, error: { code: 'unknown_item' } })

    const state = runtime.getState()
    const id = state.items[0].id
    const result = (await mock.request('island.jump', { id })) as JumpResponse
    expect(result.ok).toBe(true)
    expect(cli.calls.focusMainWindow).toBe(1)
    expect(mock.host.callsOf('terminal.focus')).toEqual([{ terminalId: 't1' }])
    expect(result.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'terminal-focus', ok: true }
    ])
    expect(result.target).toEqual({ type: 'terminal', workspaceId: 'w1', terminalId: 't1' })
    expect(result.state?.items[0].id).toBe(id)
  })

  it('island.jump clears the unread flag and reports classified failures', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    mock.host.on('terminal.focus', () => {
      const error = new Error('blocked by host') as Error & { code: string }
      error.code = 'not_permitted'
      throw error
    })
    const cli = createFakeCli({ focusMainWindowError: Object.assign(new Error('no window'), { code: 'cli_failed' }) })
    const runtime = await boot(mock, cli)
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 100 }))
    const item = runtime.getState().items[0]
    expect(item.unread).toBe(true)

    const result = (await mock.request('island.jump', { id: item.id })) as JumpResponse
    expect(result.ok).toBe(false)
    expect(result.error).toEqual({
      code: 'host_call_failed:not_permitted',
      message: '无法聚焦终端：blocked by host'
    })
    expect(result.steps.map((step) => `${step.step}:${step.ok}`)).toEqual([
      'window-focus:false',
      'terminal-focus:false'
    ])
    expect(runtime.getState().items[0].unread).toBe(false)
    expect(result.state?.items[0].unread).toBe(false)
  })

  it('island.settings.update persists via settings.set, applies side effects and validates input', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock)
    mock.host.on('settings.set', (params) => {
      const { key, value } = params as { key: string; value: never }
      mock.settingsStore[key] = value
      return { ok: true }
    })
    const runtime = await boot(mock, createFakeCli())

    const invalid = (await mock.request('island.settings.update', { dockEdge: 'diagonal' })) as IslandActionResult
    expect(invalid.ok).toBe(false)
    expect(invalid.error).toContain('停靠边缘')
    const unknownKey = (await mock.request('island.settings.update', { nope: true })) as IslandActionResult
    expect(unknownKey.ok).toBe(false)
    expect(unknownKey.error).toContain('未知的设置项')

    const result = (await mock.request('island.settings.update', {
      visibility: 'always',
      dockEdge: 'left',
      enableBotMonitor: false,
      enableNotifications: false
    })) as IslandActionResult
    expect(result.ok).toBe(true)
    expect(result.state.settings).toEqual({
      visibility: 'always',
      dockEdge: 'left',
      enableBotMonitor: false,
      enableRemoteMonitor: true,
      enableNotifications: false,
      helperBinaryPath: '',
      islandScale: 0.8,
      sortMode: 'status-recent',
      capsuleHistoryWindow: '24h',
      language: 'zh-CN'
    })
    expect(mock.settingsStore).toMatchObject({
      visibility: 'always',
      dockEdge: 'left',
      enableBotMonitor: false,
      enableNotifications: false
    })
    expect(result.state.botMonitor.enabled).toBe(false)
    expect(runtime.getState().botMonitor.enabled).toBe(false)

    // Notifications now disabled.
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 100 }))
    expect(mock.host.callsOf('notifications.show')).toEqual([])
  })

  it('island.helper.download refuses the placeholder manifest without fetching or spawning', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const spawn = createFakeSpawn()
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch')
    })
    const runtime = await boot(mock, createFakeCli(), {
      spawn: spawn.spawn,
      fetch: fetch.fetch,
      manifest: placeholderManifest()
    })
    const result = (await mock.request('island.helper.download')) as IslandActionResult
    expect(result.ok).toBe(false)
    expect(result.error).toContain('校验清单不可用')
    expect(result.state.helper.phase).toBe('error')
    expect(result.state.helper.lastError?.code).toBe('manifest_placeholder')
    expect(result.state.degraded).toBe(true)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toEqual([])
    expect(runtime.getState().helper.running).toBe(false)
  })

  it('island.helper.restart reports a clear error when no helper is available', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const spawn = createFakeSpawn()
    await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    const result = (await mock.request('island.helper.restart')) as IslandActionResult
    expect(result.ok).toBe(false)
    expect(result.error).toBe('Helper 未启动，请查看下方状态与错误指引。')
    expect(spawn.records).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Bot monitor through the injected CLI
// ---------------------------------------------------------------------------

describe('bot monitor integration', () => {
  const bot: BotInfo = { id: 'bot-1', name: 'reviewer', agent: 'claude', paused: false, remote: false }

  it('surfaces Needs you, working and active-chat rows and opens Bot chats on jump', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({
      bots: [bot],
      items: () => [
        makeItem(7, 'needs_you', {
          title: '确认发布计划',
          question: '是否现在发布 v0.1？',
          chat: { id: 'chat-9', title: '发布讨论' },
          rawStatus: 'needs_you'
        }),
        makeItem(8, 'in_progress', { title: '整理变更日志' })
      ],
      chats: () => [
        { id: 'chat-home', title: 'Home', lastActivityAt: clock.t, lastAsked: null, lastSaid: null, home: true, closed: false },
        { id: 'chat-22', title: '活跃会话', lastActivityAt: clock.t - 1000, lastAsked: '请检查', lastSaid: null, home: false, closed: false },
        { id: 'chat-old', title: '旧会话', lastActivityAt: clock.t - 1000, lastAsked: '你好', lastSaid: '已经回复', home: false, closed: false }
      ]
    })
    const runtime = await boot(mock, cli)
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    const state = runtime.getState()
    // The helper is not running, so the island is hidden while Orca is in the
    // foreground: polling is throttled.
    expect(state.botMonitor).toMatchObject({ enabled: true, ok: true, bots: 1, needsYou: 1, throttled: true })
    expect(state.botMonitor.pollIntervalMs).toBe(120_000)
    expect(state.counts).toMatchObject({ blocked: 1, working: 2, needsYou: 1, total: 3 })

    const item = state.items.find((row) => row.id === 'bot:item:reviewer:7')!
    expect(item).toMatchObject({
      kind: 'bot',
      source: 'bot_item',
      state: 'blocked',
      title: '确认发布计划',
      question: '是否现在发布 v0.1？',
      botName: 'reviewer',
      itemNumber: 7,
      target: { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-9' }
    })
    expect(state.items.map((row) => row.id)).toContain('bot:chat:reviewer:chat-22')
    expect(state.items.map((row) => row.id)).not.toContain('bot:chat:reviewer:chat-old')
    expect(state.items.map((row) => row.id)).not.toContain('bot:chat:reviewer:chat-home')
    expect(cli.calls.listItems).toContain('reviewer')
    expect(cli.calls.listChats).toContain('reviewer')
    // The first poll is quiet.
    expect(mock.host.callsOf('notifications.show')).toEqual([])

    const chatRow = state.items.find((row) => row.id === 'bot:chat:reviewer:chat-22')!
    const jumpResult = (await mock.request('island.jump', { id: chatRow.id })) as JumpResponse
    expect(jumpResult.ok).toBe(true)
    expect(cli.calls.openBotChat).toEqual([{ chatId: 'chat-22', bot: 'reviewer' }])
    expect(cli.calls.focusMainWindow).toBe(1)

    const itemJump = (await mock.request('island.jump', { id: item.id })) as JumpResponse
    expect(itemJump.ok).toBe(true)
    expect(cli.calls.openBotChat[1]).toEqual({ chatId: 'chat-9', bot: 'reviewer' })
  })

  it('notifies once for a newly arrived Needs you item after the first poll', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    let items: OrcaCliItem[] = []
    const cli = createFakeCli({
      bots: [bot],
      items: () => items,
      chats: () => []
    })
    const runtime = await boot(mock, cli)
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    expect(runtime.getState().items).toEqual([])

    clock.t += 5000
    items = [
      makeItem(3, 'needs_you', {
        title: '需要确认设计稿',
        question: '采用方案 A 还是 B？',
        chat: { id: 'chat-3', title: '设计' },
        rawStatus: 'needs_you'
      })
    ]
    await mock.request('island.refresh')
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    expect(mock.host.callsOf('notifications.show')[0]).toEqual({
      title: 'Orca Bot「reviewer」需要你确认 #3',
      body: '采用方案 A 还是 B？'
    })
    expect(runtime.getState().items).toHaveLength(1)

    // The returning refresh with the same fingerprint does not notify again.
    await mock.request('island.refresh')
    expect(mock.host.callsOf('notifications.show')).toHaveLength(1)
  })

  it('reports CLI poll failures in botMonitor.lastError without breaking the island', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({
      bots: [bot],
      items: () => [],
      chats: () => []
    })
    const listBots = cli.cli.listBots.bind(cli.cli)
    ;(cli.cli as unknown as { listBots: () => Promise<BotInfo[]> }).listBots = async () => {
      throw Object.assign(new Error('orca CLI not found'), { code: 'cli_not_found' })
    }
    const runtime = await boot(mock, cli)
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt === null && runtime.getState().botMonitor.lastError !== null)
    expect(runtime.getState().botMonitor.ok).toBe(false)
    expect(runtime.getState().botMonitor.lastError).toContain('orca CLI not found')
    expect(runtime.getState().items).toEqual([])
    void listBots
  })
})

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

describe('commands', () => {
  it('toggles, refreshes, restarts and opens the console with clear messages', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const cli = createFakeCli({
      plugins: [
        { pluginKey: 'agent-island--abc', name: 'Agent Island', isDev: true, repository: 'https://github.com/williamscohen/orca-agent-island', sourceReference: 'feat' }
      ]
    })
    const runtime = await boot(mock, cli)

    const toggledOff = await mock.runCommand('agent-island.toggle')
    expect(toggledOff).toBe('Agent Island 悬浮岛已关闭（状态栏与控制台仍可用）。')
    expect(runtime.getState().islandVisible).toBe(false)
    const toggledOn = await mock.runCommand('agent-island.toggle')
    expect(toggledOn).toContain('Agent Island 已开启，但桌面悬浮岛未运行')

    const refreshed = await mock.runCommand('agent-island.refresh')
    expect(refreshed).toContain('Agent Island 已刷新：0 待确认，1 运行中，0 完工未读，1 条目。')

    const restarted = await mock.runCommand('agent-island.helper.restart')
    expect(restarted).toContain('Helper 未启动：Helper 未启动，请查看下方状态与错误指引。')

    const opened = await mock.runCommand('agent-island.open')
    expect(opened).toBe('已在右侧边栏打开 Agent Island 控制台。')
    expect(cli.calls.openPanel).toEqual([{ key: 'agent-island--abc', panelId: PANEL_ID }])
  })

  it('open command degrades gracefully when no plugin key is found or the CLI fails', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({ plugins: [] })
    await boot(mock, cli)
    expect(await mock.runCommand('agent-island.open')).toContain('未找到已加载的 Agent Island 插件 key')

    cli.calls.listPlugins = 0
    ;(cli.state as { plugins: PluginListEntry[] }).plugins = [
      { pluginKey: 'k1', name: 'Other', isDev: false, repository: 'https://github.com/williamscohen/orca-agent-island', sourceReference: 'main' }
    ]
    expect(await mock.runCommand('agent-island.open')).toBe('已在右侧边栏打开 Agent Island 控制台。')
    expect(cli.calls.openPanel[0]).toEqual({ key: 'k1', panelId: PANEL_ID })
  })

  it('open command reports CLI lookup failures without throwing', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({ listPluginsError: new Error('cli not found') })
    await boot(mock, cli)
    const message = await mock.runCommand('agent-island.open')
    expect(message).toContain('未找到已加载的 Agent Island 插件 key')
  })
})

// ---------------------------------------------------------------------------
// Helper integration through a custom path (no placeholder manifest needed)
// ---------------------------------------------------------------------------

describe('helper integration (custom binary path)', () => {
  async function createCustomHelper(): Promise<string> {
    const file = path.join(tempRoot, 'custom-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    // Simulated macOS/Linux launches require an executable file on POSIX hosts.
    if (process.platform !== 'win32') await chmod(file, 0o755)
    return file
  }

  function readySpawn() {
    return createFakeSpawn((child) => {
      child.sendReady('win32-x64', '0.2.4')
    })
  }

  it('detects a custom helper path from settings, stays idle until enabled, then starts on download request', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    mock.host
      .on('terminal.focus', () => ({ focused: true }))
      .on('settings.set', (params) => {
        const { key, value } = params as { key: string; value: never }
        mock.settingsStore[key] = value
        return { ok: true }
      })
    const spawn = readySpawn()
    const fetch = createFakeFetch(() => {
      throw new Error('custom path must not fetch')
    })
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn, fetch: fetch.fetch })

    expect(runtime.getState().helper).toMatchObject({
      phase: 'ready',
      source: 'custom',
      binaryPath: custom,
      running: false
    })
    expect(runtime.getState().degraded).toBe(true)
    expect(spawn.records).toHaveLength(0)

    const started = (await mock.request('island.helper.download')) as IslandActionResult
    expect(started.ok).toBe(true)
    expect(started.state.helper).toMatchObject({ phase: 'running', running: true, pid: 4242, source: 'custom' })
    expect(started.state.degraded).toBe(false)
    expect(spawn.records).toHaveLength(1)
    expect(fetch.urls).toEqual([])
    expect(mock.storageStore[HELPER_ENABLED_STORAGE_KEY]).toBe(true)
    expect(mock.storageStore[VISIBLE_STORAGE_KEY]).toBe(true)
    await waitFor(() =>
      (mock.host.callsOf('statusBar.update') as Record<string, unknown>[]).some((call) =>
        String(call.tooltip).includes('悬浮岛运行中')
      )
    )
  })

  it('auto-starts a previously enabled custom helper on activation', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    expect(runtime.getState().helper.running).toBe(true)
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].command).toBe(custom)
  })

  it('fits a 200-item long snapshot through the runtime and writes one complete line', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const bot: BotInfo = { id: 'bot-long', name: 'reviewer', agent: 'claude', paused: false, remote: false }
    const longText = (i: number): string =>
      `批次 ${i} 「发布计划」${'中文🙂🚀"\\\n'.repeat(260)}`
    const cli = createFakeCli({
      bots: [bot],
      items: () =>
        Array.from({ length: 200 }, (_, i) =>
          makeItem(i + 1, 'needs_you', {
            title: longText(i),
            question: longText(i + 500),
            chat: { id: `chat-${i + 1}`, title: `会话 ${i + 1}` },
            rawStatus: 'needs_you'
          })
        ),
      chats: () => []
    })
    const spawn = readySpawn()
    const runtime = await boot(mock, cli, { spawn: spawn.spawn })
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    expect(runtime.getState().items).toHaveLength(200)
    const started = (await mock.request('island.helper.download')) as IslandActionResult
    expect(started.ok).toBe(true)
    runtime.pushState('snapshot-budget-test')

    const child: FakeChildType = spawn.records[0].child
    const lines = child.stdinChunks.join('').split('\n').filter(Boolean)
    const snapshots = lines
      .map((line) => ({ line, decoded: decodeWorkerLine(line) }))
      .filter((entry) => entry.decoded.ok && entry.decoded.message.type === 'snapshot')
    expect(snapshots.length).toBeGreaterThan(0)
    for (const entry of snapshots) {
      expect(Buffer.byteLength(`${entry.line}\n`, 'utf8')).toBeLessThanOrEqual(MAX_LINE_BYTES)
      expect(entry.decoded.ok).toBe(true)
    }
    const last = snapshots[snapshots.length - 1]
    if (!last.decoded.ok || last.decoded.message.type !== 'snapshot') throw new Error('expected snapshot')
    expect(last.decoded.message.seq).toBeGreaterThan(0)
    expect(last.decoded.message.items.length).toBeGreaterThan(0)
    expect(last.decoded.message.items.length).toBeLessThanOrEqual(200)
    expect(last.decoded.message.counts.total).toBe(200)
    expect(mock.logs.some((line) => /无法|丢弃|too_long|line_too_long/.test(line))).toBe(false)
  })

  it('syncs panel theme through island.theme.sync, persists it, and rejects invalid input', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await mock.request('island.helper.download')
    const child: FakeChildType = spawn.records[0].child
    const themeModes = (): (string | undefined)[] =>
      child.stdinChunks
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { type?: string; mode?: string })
        .filter((message) => message.type === 'theme')
        .map((message) => message.mode)

    expect(themeModes().at(-1)).toBe('dark')
    const synced = (await mock.request('island.theme.sync', { mode: 'light' })) as IslandActionResult
    expect(synced.ok).toBe(true)
    expect(mock.storageStore[THEME_STORAGE_KEY]).toBe('light')
    expect(themeModes().at(-1)).toBe('light')

    // Repeating the same mode is idempotent.
    const again = (await mock.request('island.theme.sync', { mode: 'light' })) as IslandActionResult
    expect(again.ok).toBe(true)
    expect(themeModes().at(-1)).toBe('light')

    const invalidMode = (await mock.request('island.theme.sync', { mode: 'solarized' })) as IslandActionResult
    expect(invalidMode.ok).toBe(false)
    expect(invalidMode.error).toContain('invalid_input')
    const invalidShape = (await mock.request('island.theme.sync', 'light')) as IslandActionResult
    expect(invalidShape.ok).toBe(false)
    expect(invalidShape.error).toContain('invalid_input')
    expect(mock.storageStore[THEME_STORAGE_KEY]).toBe('light')
    expect(themeModes().at(-1)).toBe('light')
    expect(runtime.getState().helper.running).toBe(true)
  })

  it('routes helper messages to jump, dismiss, dock and visibility handlers', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    mock.host
      .on('terminal.focus', () => ({ focused: true }))
      .on('workspace.open', () => ({ ok: true }))
      .on('settings.set', (params) => {
        const { key, value } = params as { key: string; value: never }
        mock.settingsStore[key] = value
        return { ok: true }
      })
    const cli = createFakeCli({ openBotChatError: Object.assign(new Error('chat gone'), { code: 'cli_failed' }) })
    const spawn = readySpawn()
    const runtime = await boot(mock, cli, { spawn: spawn.spawn })
    await mock.request('island.helper.download')
    const child: FakeChildType = spawn.records[0].child

    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 100 }))
    expect(runtime.getState().items[0].unread).toBe(true)
    const itemId = runtime.getState().items[0].id

    // focus_terminal from the helper marks the item read and jumps.
    child.emitStdout(`${JSON.stringify({ type: 'focus_terminal', itemId, workspaceId: 'w1', terminalId: 't1' })}\n`)
    await waitFor(() => mock.host.callsOf('terminal.focus').length === 1)
    expect(mock.host.callsOf('terminal.focus')).toEqual([{ terminalId: 't1' }])
    expect(cli.calls.focusMainWindow).toBe(1)
    await waitFor(() => runtime.getState().items[0].unread === false)

    // focus_workspace.
    child.emitStdout(`${JSON.stringify({ type: 'focus_workspace', workspaceId: 'w1' })}\n`)
    await waitFor(() => mock.host.callsOf('workspace.open').length === 1)
    expect(mock.host.callsOf('workspace.open')).toEqual([{ workspaceId: 'w1' }])

    // open_bot_chat (fails cleanly here).
    child.emitStdout(`${JSON.stringify({ type: 'open_bot_chat', bot: 'reviewer', chatId: 'chat-1' })}\n`)
    await waitFor(() => cli.calls.openBotChat.length === 1)
    expect(cli.calls.openBotChat[0]).toEqual({ chatId: 'chat-1', bot: 'reviewer' })

    // dismiss_done with an id marks an unread item read.
    await mock.emit('agent.status.changed', agentEvent({ state: 'working', receivedAt: clock.t + 200 }))
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 300 }))
    expect(runtime.getState().items[0].unread).toBe(true)
    child.emitStdout(`${JSON.stringify({ type: 'dismiss_done', itemId })}\n`)
    await waitFor(() => runtime.getState().items[0].unread === false)

    // dock_moved updates the setting both locally and via settings.set.
    child.emitStdout(`${JSON.stringify({ type: 'dock_moved', edge: 'left' })}\n`)
    await waitFor(() => runtime.getState().settings.dockEdge === 'left')
    expect(mock.host.callsOf('settings.set')).toContainEqual({ key: 'dockEdge', value: 'left' })

    // orca_visibility_changed back to foreground must NOT clear unread marks.
    await mock.emit('agent.status.changed', agentEvent({ state: 'working', receivedAt: clock.t + 400 }))
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 500 }))
    await waitFor(() => runtime.getState().items[0].unread === true)
    child.emitStdout(`${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: false, orcaFocused: false })}\n`)
    await waitFor(() => runtime.getState().botMonitor.throttled === false)
    child.emitStdout(`${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: true, orcaFocused: true })}\n`)
    await waitFor(() => runtime.getState().botMonitor.throttled === true)
    expect(runtime.getState().items[0].unread).toBe(true)
    // Explicit dismiss-all still clears the unread marks.
    child.emitStdout(`${JSON.stringify({ type: 'dismiss_done', all: true })}\n`)
    await waitFor(() => runtime.getState().items[0].unread === false)

    // ready / error messages are logged and forwarded without breaking anything.
    child.emitStdout(`${JSON.stringify({ type: 'ready', protocol: 1, helperVersion: '0.2.4', platform: 'win32-x64' })}\n`)
    child.emitStdout(`${JSON.stringify({ type: 'error', code: 'draw_failed', message: '窗口创建失败', fatal: false })}\n`)
    await waitFor(() => mock.logs.some((line) => line.includes('Helper 报告错误：draw_failed')))
    expect(runtime.getState().helper.running).toBe(true)

    // A fatal error from the helper flips the runtime into degraded mode.
    child.emitStdout(`${JSON.stringify({ type: 'error', code: 'fatal_x', message: '不可恢复', fatal: true })}\n`)
    child.exit(1, null)
    await waitFor(() => runtime.getState().helper.running === false)
    await waitFor(() => runtime.getState().degraded === true)
    expect(runtime.getState().helper.lastError?.code).toBe('helper_fatal_x')
  })

  it('keeps unread entries when the helper reports Orca came back to the foreground while island was hidden', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await mock.request('island.helper.download')
    const child = spawn.records[0].child

    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t + 100 }))
    expect(runtime.getState().items[0].unread).toBe(true)
    // Going to the background and returning neither clears unread; only an
    // explicit dismiss does.
    child.emitStdout(`${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: false, orcaFocused: false })}\n`)
    await waitFor(() => runtime.getState().botMonitor.throttled === false)
    child.emitStdout(`${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: true, orcaFocused: true })}\n`)
    await waitFor(() => runtime.getState().botMonitor.throttled === true)
    expect(runtime.getState().items[0].unread).toBe(true)
    child.emitStdout(`${JSON.stringify({ type: 'dismiss_done', all: true })}\n`)
    await waitFor(() => runtime.getState().items[0].unread === false)
  })

  it('restarts a running helper through the panel request and via the command', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await mock.request('island.helper.download')
    expect(spawn.records).toHaveLength(1)
    const restarted = (await mock.request('island.helper.restart')) as IslandActionResult
    expect(restarted.ok).toBe(true)
    expect(restarted.state.helper.running).toBe(true)
    expect(spawn.records).toHaveLength(2)
    expect(spawn.records[0].child.stdinEnded).toBe(true)

    const commandMessage = await mock.runCommand('agent-island.helper.restart')
    expect(commandMessage).toBe('桌面悬浮岛 Helper 已重启。')
    expect(spawn.records).toHaveLength(3)
    expect(runtime.getState().helper.running).toBe(true)
  })

  it('stops the helper and timers on deactivate()', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await mock.request('island.helper.download')
    expect(runtime.getState().helper.running).toBe(true)
    await deactivate()
    expect(spawn.records[0].child.stdinEnded).toBe(true)
    expect(runtime.getState().helper.running).toBe(false)
    // Calls after disposal are ignored safely.
    runtime.pushState('after-dispose')
    expect(runtime.getState().helper.running).toBe(false)
  })

  it('handles a helper launch failure (unsigned macOS helper) without crashing', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn((child) => {
      queueMicrotask(() => {
        child.emitStderr('zsh: killed     /tmp/custom-helper\n')
        child.exit(null, 'SIGKILL')
      })
    })
    const runtime = await boot(mock, createFakeCli(), {
      platform: 'darwin-arm64',
      nodePlatform: 'darwin',
      spawn: spawn.spawn
    })
    const result = (await mock.request('island.helper.download')) as IslandActionResult
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Gatekeeper')
    expect(result.state.helper.lastError?.unsignedGuidance).toBe(true)
    expect(result.state.helper.lastError?.steps).toHaveLength(3)
    expect(result.state.degraded).toBe(true)
    expect(runtime.getState().helper.running).toBe(false)
    // No storage flag was persisted for a failed start.
    expect(mock.storageStore[HELPER_ENABLED_STORAGE_KEY]).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// Helper redownload and old-version cleanup (Issue #56)
// ---------------------------------------------------------------------------

describe('helper redownload and old-version cleanup (Issue #56)', () => {
  const GOOD_BYTES = Buffer.from('runtime-helper-binary-v0.2.4')
  const GOOD_DIGEST = sha256Hex(GOOD_BYTES)

  function manifest(): ChecksumManifest {
    return {
      [HELPER_VERSION]: {
        'win32-x64': GOOD_DIGEST,
        'darwin-arm64': GOOD_DIGEST,
        'darwin-x64': GOOD_DIGEST
      }
    }
  }

  function cacheFile(): string {
    const result = helperCachePath('win32-x64', HELPER_VERSION, {
      env: { LOCALAPPDATA: tempRoot, HOME: tempRoot },
      homeDir: tempRoot
    })
    if (!result) throw new Error('cache path unavailable')
    return result
  }

  function cacheRoot(): string {
    const result = helperDataRoot({
      platform: 'win32',
      env: { LOCALAPPDATA: tempRoot, HOME: tempRoot },
      homeDir: tempRoot
    })
    if (!result) throw new Error('cache root unavailable')
    return result
  }

  async function seedCache(bytes: Buffer = GOOD_BYTES): Promise<string> {
    const dest = cacheFile()
    await mkdir(path.dirname(dest), { recursive: true })
    await writeFile(dest, bytes)
    return dest
  }

  it('island.helper.redownload stops the running helper, replaces the cache and restarts', async () => {
    const dest = await seedCache()
    const oldFile = path.join(cacheRoot(), '0.1.0', 'old-helper.exe')
    await mkdir(path.dirname(oldFile), { recursive: true })
    await writeFile(oldFile, 'old')
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), {
      manifest: manifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    expect(runtime.getState().helper).toMatchObject({
      phase: 'ready',
      source: 'cache',
      version: HELPER_VERSION
    })
    expect(runtime.getState().helper.oldCacheVersions).toEqual([
      { version: '0.1.0', bytes: 3, status: 'removable' }
    ])

    const first = (await mock.request('island.helper.download')) as IslandActionResult
    expect(first.ok).toBe(true)
    expect(spawn.records).toHaveLength(1)
    await writeFile(dest, Buffer.from('corrupted'))

    const result = (await mock.request('island.helper.redownload')) as IslandActionResult
    expect(result.ok).toBe(true)
    expect(result.error).toBeUndefined()
    expect(result.state.helper).toMatchObject({
      phase: 'running',
      running: true,
      version: HELPER_VERSION,
      manifestDigest: GOOD_DIGEST,
      helperVersion: '0.2.4'
    })
    expect(spawn.records).toHaveLength(2)
    expect(spawn.records[0].child.stdinEnded).toBe(true)
    expect(spawn.records[1].child.stdinEnded).toBe(false)
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    await expect(readFile(oldFile, 'utf8')).resolves.toBe('old')
    expect(fetch.urls).toHaveLength(2)
    expect(mock.storageStore[HELPER_ENABLED_STORAGE_KEY]).toBe(true)
    expect(mock.storageStore[VISIBLE_STORAGE_KEY]).toBe(true)
    await runtime.dispose()
  })

  it('island.helper.redownload failure leaves the helper not installed with a readable error', async () => {
    await seedCache()
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const fetch = createFakeFetch(() =>
      makeResponse(Buffer.from('not found'), { ok: false, status: 404, contentLength: '9' })
    )
    const spawn = createFakeSpawn()
    const runtime = await boot(mock, createFakeCli(), {
      manifest: manifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const result = (await mock.request('island.helper.redownload')) as IslandActionResult
    expect(result.ok).toBe(false)
    expect(result.error).toContain('下载 Helper 失败')
    expect(result.state.helper).toMatchObject({
      phase: 'error',
      running: false,
      binaryPath: null,
      source: 'none',
      cached: false
    })
    expect(result.state.helper.lastError?.code).toBe('download_failed')
    await expect(stat(cacheFile())).rejects.toThrow()
    expect(spawn.records).toEqual([])
    expect(runtime.getState().helper.running).toBe(false)
  })

  it('island.helper.cleanup removes old versions, reports freed bytes and keeps the helper running', async () => {
    const dest = await seedCache()
    const oldDir = path.join(cacheRoot(), '0.1.0')
    await mkdir(oldDir, { recursive: true })
    await writeFile(path.join(oldDir, 'old-helper.exe'), Buffer.alloc(128, 1))
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), {
      manifest: manifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const started = (await mock.request('island.helper.download')) as IslandActionResult
    expect(started.ok).toBe(true)
    expect(started.state.helper.oldCacheVersions).toEqual([
      { version: '0.1.0', bytes: 128, status: 'removable' }
    ])

    const result = (await mock.request('island.helper.cleanup')) as IslandActionResult
    expect(result.ok).toBe(true)
    expect(result.cleanup).toEqual({
      removedVersions: ['0.1.0'],
      skippedVersions: [],
      freedBytes: 128,
      skippedFiles: [],
      skippedReasons: []
    })
    expect(result.state.helper.running).toBe(true)
    expect(result.state.helper.oldCacheVersions).toEqual([])
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].child.stdinEnded).toBe(false)
    await expect(stat(oldDir)).rejects.toThrow()
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    await runtime.dispose()
  })

  it('waits for an in-flight maintenance operation before applying a custom path change', async () => {
    const custom = path.join(tempRoot, 'switched-helper.exe')
    await writeFile(custom, Buffer.from('switched custom helper'))
    const mock = createMockOrca({ storage: { [HELPER_ENABLED_STORAGE_KEY]: true } })
    addSnapshotHost(mock)
    let releaseFetch: (() => void) | null = null
    const fetch = createFakeFetch(
      () =>
        new Promise<FetchResponseLike>((resolve) => {
          releaseFetch = () => resolve(makeResponse(GOOD_BYTES))
        })
    )
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), {
      manifest: manifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const downloadPromise = mock.request('island.helper.download') as Promise<IslandActionResult>
    // A second maintenance operation is started concurrently and rejected.
    const redownloadPromise = mock.request('island.helper.redownload') as Promise<IslandActionResult>
    await waitFor(() => releaseFetch !== null)
    const rejected = await redownloadPromise
    expect(rejected.ok).toBe(false)

    mock.settingsStore.helperBinaryPath = custom
    await mock.triggerSettingsChange('helperBinaryPath')
    await waitFor(() => runtime.getState().settings.helperBinaryPath === custom)
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(spawn.records).toHaveLength(0)

    releaseFetch!()
    const downloaded = await downloadPromise
    // The download aborts on the new custom path and hands off to the path flow.
    expect(downloaded.ok).toBe(false)
    expect(downloaded.error).toContain('自定义 Helper 路径')
    await waitFor(
      () => spawn.records.length === 1 && runtime.getState().helper.running
    )
    expect(spawn.records[0].command).toBe(custom)
    expect(runtime.getState().helper).toMatchObject({ source: 'custom', running: true })
    await runtime.dispose()
  })

  it('island.helper.cleanup reports a failure when the cache root cannot be read', async () => {
    const root = cacheRoot()
    await mkdir(path.dirname(root), { recursive: true })
    await writeFile(root, 'not a directory')
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const runtime = await boot(mock, createFakeCli(), {
      manifest: manifest(),
      spawn: createFakeSpawn().spawn
    })
    const result = (await mock.request('island.helper.cleanup')) as IslandActionResult
    expect(result.ok).toBe(false)
    expect(result.error).toContain('缓存根目录')
    expect(result.state.helper.oldCacheError).toBe('cache_root_not_directory')
    await runtime.dispose()
  })
})

// ---------------------------------------------------------------------------
// Settings change listener
// ---------------------------------------------------------------------------

describe('settings change listener', () => {
  it('reloads host settings when the Settings page changes them', async () => {
    const custom = path.join(tempRoot, 'settings-helper.exe')
    await writeFile(custom, Buffer.from('helper bytes'))
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const cli = createFakeCli()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, cli, { spawn: spawn.spawn })

    mock.settingsStore.visibility = 'always'
    mock.settingsStore.dockEdge = 'top'
    mock.settingsStore.enableBotMonitor = false
    await mock.triggerSettingsChange('visibility')
    await waitFor(() => runtime.getState().settings.visibility === 'always')
    expect(runtime.getState().settings).toMatchObject({ visibility: 'always', dockEdge: 'top' })
    expect(runtime.getState().botMonitor.enabled).toBe(false)

    // Changing helperBinaryPath triggers a re-detect (and start only when enabled).
    mock.settingsStore.helperBinaryPath = custom
    await mock.triggerSettingsChange('helperBinaryPath')
    await waitFor(() => runtime.getState().helper.phase === 'ready')
    expect(runtime.getState().helper.source).toBe('custom')
    expect(spawn.records).toHaveLength(0)

    mock.settingsStore.helperBinaryPath = ''
    await mock.triggerSettingsChange('helperBinaryPath')
    await waitFor(() => runtime.getState().helper.phase === 'idle')
    expect(runtime.getState().helper.binaryPath).toBeNull()
  })

  it('starts the helper when helperBinaryPath changes while the helper is enabled', async () => {
    const custom = path.join(tempRoot, 'enabled-helper.exe')
    await writeFile(custom, Buffer.from('helper bytes'))
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await mock.request('island.helper.download')
    expect(runtime.getState().helper.running).toBe(true)
    const other = path.join(tempRoot, 'helper-two.exe')
    await writeFile(other, Buffer.from('other helper'))
    mock.settingsStore.helperBinaryPath = other
    await mock.triggerSettingsChange('helperBinaryPath')
    await waitFor(() => spawn.records.length === 2 && runtime.getState().helper.running)
    expect(spawn.records[1].command).toBe(other)
  })

  it('waits for a non-exiting fatal helper to exit before auto-starting a switched custom path', async () => {
    const custom = path.join(tempRoot, 'fatal-helper.exe')
    await writeFile(custom, Buffer.from('helper bytes'))
    const other = path.join(tempRoot, 'fatal-helper-two.exe')
    await writeFile(other, Buffer.from('other helper'))
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn((child, index) => {
      if (index === 0) {
        child.autoExitOnStdinEnd = false
        child.autoExitOnKill = false
      }
      child.sendReady('win32-x64', '0.2.4')
    })
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await mock.request('island.helper.download')
    expect(runtime.getState().helper.running).toBe(true)
    const first: FakeChildType = spawn.records[0].child
    first.emitStdout(
      `${JSON.stringify({ type: 'error', code: 'draw_failed', message: '窗口创建失败', fatal: true })}\n`
    )
    await waitFor(() => runtime.getState().helper.phase === 'error')
    expect(runtime.getState().helper).toMatchObject({
      running: false,
      lastError: { code: 'helper_draw_failed', message: '窗口创建失败' }
    })
    expect(first.kills).toContain('SIGTERM')
    expect(first.stdinEnded).toBe(true)

    mock.settingsStore.helperBinaryPath = other
    await mock.triggerSettingsChange('helperBinaryPath')
    // Path switch waits for the non-exiting old child; no new process starts yet.
    await waitFor(() => first.kills.includes('SIGKILL'))
    await waitFor(() => runtime.getState().helper.lastError?.code === 'stop_failed')
    expect(spawn.records).toHaveLength(1)
    expect(runtime.getState().helper.running).toBe(false)
    expect(runtime.getState().helper.lastError?.message).toContain('自定义 Helper 路径')

    first.exit(null, 'SIGTERM')
    // Once the old child really exits, the path flow retries once and auto-starts.
    await waitFor(() => spawn.records.length === 2 && runtime.getState().helper.running)
    expect(spawn.records[1].command).toBe(other)
    expect(runtime.getState().helper).toMatchObject({ source: 'custom', running: true })
    await runtime.dispose()
  })

  it('retries auto-start once after a tracked fatal child really exits', async () => {
    const custom = path.join(tempRoot, 'auto-helper.exe')
    await writeFile(custom, Buffer.from('helper bytes'))
    const mock = createMockOrca({ settings: { helperBinaryPath: custom } })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn((child, index) => {
      if (index === 0) {
        child.autoExitOnStdinEnd = false
        child.autoExitOnKill = false
      }
      child.sendReady('win32-x64', '0.2.4')
    })
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    const started = (await mock.request('island.helper.download')) as IslandActionResult
    expect(started.ok).toBe(true)
    const first: FakeChildType = spawn.records[0].child
    first.emitStdout(
      `${JSON.stringify({ type: 'error', code: 'draw_failed', message: '窗口创建失败', fatal: true })}\n`
    )
    await waitFor(() => runtime.getState().helper.phase === 'error')
    await mock.request('island.toggle', { visible: false })
    const togglePromise = mock.request('island.toggle', { visible: true }) as Promise<IslandActionResult>
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(spawn.records).toHaveLength(1)
    first.exit(null, 'SIGTERM')
    const toggled = await togglePromise
    expect(toggled.ok).toBe(true)
    await waitFor(() => spawn.records.length === 2 && runtime.getState().helper.running)
    expect(spawn.records[1].command).toBe(custom)
    expect(runtime.getState().helper.source).toBe('custom')
    await runtime.dispose()
  })

  it('starts only the new custom path after switching from a running A and toggling the island', async () => {
    const pathA = path.join(tempRoot, 'switch-a.exe')
    const pathB = path.join(tempRoot, 'switch-b.exe')
    await writeFile(pathA, Buffer.from('custom A'))
    await writeFile(pathB, Buffer.from('custom B'))
    const mock = createMockOrca({ settings: { helperBinaryPath: pathA } })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    const first = (await mock.request('island.helper.download')) as IslandActionResult
    expect(first.ok).toBe(true)
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].command).toBe(pathA)

    mock.settingsStore.helperBinaryPath = pathB
    const changePromise = mock.triggerSettingsChange('helperBinaryPath')
    const off = (await mock.request('island.toggle', { visible: false })) as IslandActionResult
    expect(off.ok).toBe(true)
    const onPromise = mock.request('island.toggle', { visible: true }) as Promise<IslandActionResult>
    await changePromise
    const on = await onPromise
    expect(on.ok).toBe(true)
    await waitFor(() => spawn.records.length === 2 && runtime.getState().helper.running)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(spawn.records).toHaveLength(2)
    expect(spawn.records[1].command).toBe(pathB)
    expect(runtime.getState().helper).toMatchObject({
      source: 'custom',
      binaryPath: pathB,
      running: true
    })
    await runtime.dispose()
  })

  it('launches only one process when path change and enabling the island interleave', async () => {
    const custom = path.join(tempRoot, 'interleaved-helper.exe')
    await writeFile(custom, Buffer.from('interleaved helper'))
    const mock = createMockOrca({
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true, [VISIBLE_STORAGE_KEY]: false }
    })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    mock.settingsStore.helperBinaryPath = custom
    const togglePromise = mock.request('island.toggle', { visible: true }) as Promise<IslandActionResult>
    await mock.triggerSettingsChange('helperBinaryPath')
    const toggled = await togglePromise
    expect(toggled.ok).toBe(true)
    await waitFor(() => runtime.getState().helper.running)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(spawn.records).toHaveLength(1)
    expect(runtime.getState().helper).toMatchObject({ source: 'custom', running: true })
    await runtime.dispose()
  })
})

// ---------------------------------------------------------------------------
// Unified sorting modes and capsule history window
// ---------------------------------------------------------------------------

describe('unified sorting modes and capsule history window', () => {
  const HOUR = 3_600_000
  const DAY = 86_400_000

  async function createCustomHelper(): Promise<string> {
    const file = path.join(tempRoot, 'sorting-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    return file
  }

  function readySpawn() {
    return createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
  }

  function snapshotsFrom(
    child: FakeChildType
  ): Array<{ counts: Record<string, number>; items: IslandItemView[] }> {
    return child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map(
        (line) =>
          JSON.parse(line) as {
            type?: string
            counts?: Record<string, number>
            items?: IslandItemView[]
          }
      )
      .filter((message) => message.type === 'snapshot')
      .map((message) => ({ counts: message.counts ?? {}, items: message.items ?? [] }))
  }

  function workspace(id: string, lastActivityAt: number, unread = false): Record<string, unknown> {
    return {
      id,
      kind: 'worktree',
      name: id,
      path: `/work/${id}`,
      branch: 'main',
      hostId: 'local',
      status: {
        state: unread ? 'active' : 'done',
        unread,
        terminalCount: 1,
        lastActivityAt
      }
    }
  }

  function agent(
    terminalId: string,
    state: 'working' | 'blocked' | 'waiting' | 'done',
    stateStartedAt: number
  ): Record<string, unknown> {
    return {
      terminalId,
      title: terminalId,
      agent: 'claude',
      state,
      stateStartedAt,
      sessionId: null,
      task: null
    }
  }

  function capsuleFixture(): SnapshotData {
    return {
      workspaces: [
        workspace('w-active', clock.t - 10 * DAY),
        workspace('w-unread', clock.t - 10 * DAY, true),
        workspace('w-2h', clock.t - 2 * HOUR),
        workspace('w-2d', clock.t - 2 * DAY),
        workspace('w-10d', clock.t - 10 * DAY),
        workspace('w-failed', clock.t - 2 * DAY)
      ],
      agents: {
        'w-active': [agent('t-active', 'working', clock.t - 10 * DAY)],
        'w-unread': [agent('t-unread', 'done', clock.t - 10 * DAY)],
        'w-2h': [agent('t-2h', 'done', clock.t - 2 * HOUR)],
        'w-2d': [agent('t-2d', 'done', clock.t - 2 * DAY)],
        'w-10d': [agent('t-10d', 'done', clock.t - 10 * DAY)],
        'w-failed': []
      },
      sessions: []
    }
  }

  it('sends only Bot rows to the helper (history window applies to Bots) while keeping terminal Agents in console state', async () => {
    const expected: Record<
      '24h' | '7d' | 'all',
      { ids: string[]; counts: Record<string, number> }
    > = {
      '24h': {
        ids: ['bot:item:reviewer:1', 'bot:item:reviewer:2'],
        counts: {
          working: 1,
          blocked: 0,
          waiting: 0,
          done: 1,
          failed: 0,
          unreadDone: 0,
          needsYou: 0,
          total: 2
        }
      },
      '7d': {
        ids: ['bot:item:reviewer:1', 'bot:item:reviewer:2', 'bot:item:reviewer:3'],
        counts: {
          working: 1,
          blocked: 0,
          waiting: 0,
          done: 2,
          failed: 0,
          unreadDone: 0,
          needsYou: 0,
          total: 3
        }
      },
      all: {
        ids: [
          'bot:item:reviewer:1',
          'bot:item:reviewer:2',
          'bot:item:reviewer:3',
          'bot:item:reviewer:4'
        ],
        counts: {
          working: 1,
          blocked: 0,
          waiting: 0,
          done: 3,
          failed: 0,
          unreadDone: 0,
          needsYou: 0,
          total: 4
        }
      }
    }
    const botRow = (
      id: string,
      state: 'working' | 'done',
      updatedAt: number,
      unread = false
    ): IslandItemView => ({
      id,
      kind: 'bot',
      source: 'bot_item',
      state,
      unread,
      title: `Bot 任务 ${id}`,
      botName: 'reviewer',
      hostLabel: 'remote-a',
      startedAt: updatedAt - 1000,
      updatedAt,
      elapsedMs: 1000,
      target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home', environment: 'remote-a' }
    })
    const botRows = (): IslandItemView[] => [
      botRow('bot:item:reviewer:1', 'working', clock.t),
      botRow('bot:item:reviewer:2', 'done', clock.t - 2 * HOUR),
      botRow('bot:item:reviewer:3', 'done', clock.t - 2 * DAY),
      botRow('bot:item:reviewer:4', 'done', clock.t - 10 * DAY)
    ]

    for (const window of ['24h', '7d', 'all'] as const) {
      const custom = await createCustomHelper()
      const mock = createMockOrca({
        settings: { helperBinaryPath: custom, capsuleHistoryWindow: window },
        storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
      })
      addSnapshotHost(mock, capsuleFixture())
      const spawn = readySpawn()
      const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
      expect(runtime.getState().helper.running).toBe(true)
      const tracker = (runtime as unknown as {
        remoteTracker: { getEntries: () => IslandItemView[] }
      }).remoteTracker
      tracker.getEntries = () => botRows()
      runtime.pushState('capsule-window-test')

      const child: FakeChildType = spawn.records[0].child
      const snapshots = snapshotsFrom(child)
      expect(snapshots.length).toBeGreaterThan(0)
      const last = snapshots[snapshots.length - 1]
      expect(last.items.map((item) => item.id), window).toEqual(expected[window].ids)
      expect(last.items.every((item) => item.kind === 'bot'), window).toBe(true)
      expect(last.counts, window).toEqual(expected[window].counts)

      // The console/state view keeps every terminal Agent row as well as Bots.
      const state = runtime.getState()
      expect(state.items.filter((item) => item.kind === 'agent'), window).toHaveLength(5)
      expect(state.items.filter((item) => item.kind === 'bot'), window).toHaveLength(4)
    }
  })

  it('orders merged items by sortMode in getState and forwards the same Bot order to the helper', async () => {
    const expected: Record<'status-recent' | 'unread-first' | 'recent', string[]> = {
      'status-recent': [
        'bot:w-block',
        'bot:w-wait',
        'bot:w-work',
        'bot:w-unread',
        'bot:w-read'
      ],
      'unread-first': [
        'bot:w-block',
        'bot:w-wait',
        'bot:w-unread',
        'bot:w-work',
        'bot:w-read'
      ],
      recent: [
        'bot:w-block',
        'bot:w-wait',
        'bot:w-unread',
        'bot:w-read',
        'bot:w-work'
      ]
    }
    const botRows = (): IslandItemView[] => [
      {
        id: 'bot:w-work',
        kind: 'bot',
        source: 'bot_item',
        state: 'working',
        unread: false,
        title: 'working',
        botName: 'reviewer',
        hostLabel: 'remote-a',
        startedAt: clock.t - 4000,
        updatedAt: clock.t - 4000,
        elapsedMs: 0,
        target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home', environment: 'remote-a' }
      },
      {
        id: 'bot:w-unread',
        kind: 'bot',
        source: 'bot_item',
        state: 'done',
        unread: true,
        title: 'unread done',
        botName: 'reviewer',
        hostLabel: 'remote-a',
        startedAt: clock.t - 1000,
        updatedAt: clock.t - 1000,
        elapsedMs: 1000,
        target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home', environment: 'remote-a' }
      },
      {
        id: 'bot:w-read',
        kind: 'bot',
        source: 'bot_item',
        state: 'done',
        unread: false,
        title: 'read done',
        botName: 'reviewer',
        hostLabel: 'remote-a',
        startedAt: clock.t - 2000,
        updatedAt: clock.t - 2000,
        elapsedMs: 1000,
        target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home', environment: 'remote-a' }
      },
      {
        id: 'bot:w-block',
        kind: 'bot',
        source: 'bot_item',
        state: 'blocked',
        unread: false,
        title: 'blocked',
        botName: 'reviewer',
        hostLabel: 'remote-a',
        startedAt: clock.t - 3000,
        updatedAt: clock.t - 3000,
        elapsedMs: 0,
        target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home', environment: 'remote-a' }
      },
      {
        id: 'bot:w-wait',
        kind: 'bot',
        source: 'bot_item',
        state: 'waiting',
        unread: false,
        title: 'waiting',
        botName: 'reviewer',
        hostLabel: 'remote-a',
        startedAt: clock.t - 500,
        updatedAt: clock.t - 500,
        elapsedMs: 0,
        target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home', environment: 'remote-a' }
      }
    ]
    for (const mode of ['status-recent', 'unread-first', 'recent'] as const) {
      const custom = await createCustomHelper()
      const mock = createMockOrca({
        settings: { helperBinaryPath: custom, sortMode: mode },
        storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
      })
      addSnapshotHost(mock, {
        workspaces: [
          workspace('w-work', clock.t),
          workspace('w-unread', clock.t - 1000, true),
          workspace('w-read', clock.t - 2000),
          workspace('w-block', clock.t - 3000),
          workspace('w-wait', clock.t - 500)
        ],
        agents: {
          'w-work': [agent('t-work', 'working', clock.t)],
          'w-unread': [agent('t-unread', 'done', clock.t - 1000)],
          'w-read': [agent('t-read', 'done', clock.t - 2000)],
          'w-block': [],
          'w-wait': []
        },
        sessions: []
      })
      const spawn = readySpawn()
      const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
      expect(runtime.getState().helper.running).toBe(true)
      const tracker = (runtime as unknown as {
        remoteTracker: { getEntries: () => IslandItemView[] }
      }).remoteTracker
      tracker.getEntries = () => botRows()

      const state = runtime.getState()
      expect(
        state.items.filter((item) => item.kind === 'bot').map((item) => item.id),
        mode
      ).toEqual(expected[mode])
      // Terminal Agents remain in the console state alongside the Bot rows.
      expect(state.items.filter((item) => item.kind === 'agent').length).toBeGreaterThan(0)

      runtime.pushState('sort-mode-test')
      const last = snapshotsFrom(spawn.records[0].child).at(-1)!
      expect(last.items.map((item) => item.id), mode).toEqual(expected[mode])
      expect(last.items.every((item) => item.kind === 'bot'), mode).toBe(true)
    }
  })

  it('persists sortMode and capsuleHistoryWindow through settings.update and rejects invalid values', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    mock.host.on('settings.set', (params) => {
      const { key, value } = params as { key: string; value: never }
      mock.settingsStore[key] = value
      return { ok: true }
    })
    const runtime = await boot(mock, createFakeCli())

    for (const bad of ['oldest-first', '', 1, null]) {
      const result = (await mock.request('island.settings.update', {
        sortMode: bad
      })) as IslandActionResult
      expect(result.ok, String(bad)).toBe(false)
      expect(result.error).toContain('status-recent')
    }
    for (const bad of ['30d', '1h', '', 24, null]) {
      const result = (await mock.request('island.settings.update', {
        capsuleHistoryWindow: bad
      })) as IslandActionResult
      expect(result.ok, String(bad)).toBe(false)
      expect(result.error).toContain('24h')
    }
    expect(runtime.getState().settings).toMatchObject({
      sortMode: 'status-recent',
      capsuleHistoryWindow: '24h'
    })

    const updated = (await mock.request('island.settings.update', {
      sortMode: 'unread-first',
      capsuleHistoryWindow: '7d'
    })) as IslandActionResult
    expect(updated.ok).toBe(true)
    expect(updated.state.settings).toMatchObject({
      sortMode: 'unread-first',
      capsuleHistoryWindow: '7d'
    })
    expect(mock.settingsStore).toMatchObject({
      sortMode: 'unread-first',
      capsuleHistoryWindow: '7d'
    })
    expect(runtime.getState().settings).toMatchObject({
      sortMode: 'unread-first',
      capsuleHistoryWindow: '7d'
    })
    expect(mock.host.callsOf('settings.set')).toContainEqual({
      key: 'sortMode',
      value: 'unread-first'
    })
    expect(mock.host.callsOf('settings.set')).toContainEqual({
      key: 'capsuleHistoryWindow',
      value: '7d'
    })
  })
})

// ---------------------------------------------------------------------------
// Storage persistence across activation
// ---------------------------------------------------------------------------

describe('storage persistence', () => {
  it('restores the hidden island flag and the enabled helper flag from storage', async () => {
    const custom = path.join(tempRoot, 'persisted-helper.exe')
    await writeFile(custom, Buffer.from('helper bytes'))
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: { [VISIBLE_STORAGE_KEY]: false, [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    const state = runtime.getState()
    expect(state.islandVisible).toBe(false)
    // The island is hidden, so the helper is not auto-started.
    expect(state.helper.running).toBe(false)
    expect(spawn.records).toHaveLength(0)

    // Turning the island back on starts the previously enabled helper.
    const shown = (await mock.request('island.toggle', { visible: true })) as IslandActionResult
    expect(shown.ok).toBe(true)
    expect(shown.state.helper.running).toBe(true)
    expect(spawn.records).toHaveLength(1)
  })

  it('restores the persisted theme from storage and sends it to the helper on start', async () => {
    const custom = path.join(tempRoot, 'persisted-theme-helper.exe')
    await writeFile(custom, Buffer.from('helper bytes'))
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: {
        [VISIBLE_STORAGE_KEY]: true,
        [HELPER_ENABLED_STORAGE_KEY]: true,
        [THEME_STORAGE_KEY]: 'light'
      }
    })
    addSnapshotHost(mock)
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    expect(runtime.getState().helper.running).toBe(true)
    expect(spawn.records).toHaveLength(1)
    const themes = spawn.records[0].child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type?: string; mode?: string })
      .filter((message) => message.type === 'theme')
      .map((message) => message.mode)
    expect(themes.at(-1)).toBe('light')
  })
})


// ---------------------------------------------------------------------------
// Free position, island scale and Bot avatar runtime integration
// ---------------------------------------------------------------------------

describe('free drag position, island scale and Bot avatars', () => {
  const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x61, 0x62])
  const PNG_URI = `data:image/png;base64,${PNG_BYTES.toString('base64')}`
  const WEBP_URI = `data:image/webp;base64,${Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ').toString('base64')}`

  async function createCustomHelper(): Promise<string> {
    const file = path.join(tempRoot, 'position-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    return file
  }

  function readySpawn() {
    return createFakeSpawn((child) => {
      child.sendReady('win32-x64', '0.2.4')
    })
  }

  function allLines(child: FakeChildType): Array<Record<string, unknown>> {
    return child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
  }

  function configState(child: FakeChildType): Array<Record<string, unknown>> {
    return allLines(child).filter((msg) => msg.type === 'config')
  }

  function installSettingsHost(mock: MockOrca): void {
    mock.host.on('settings.set', (params) => {
      const { key, value } = params as { key: string; value: never }
      mock.settingsStore[key] = value
      return { ok: true }
    })
  }

  it('restores islandPosition from storage, clamps out-of-range coordinates and rejects junk', async () => {
    const custom = await createCustomHelper()
    const baseMock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: {
        [HELPER_ENABLED_STORAGE_KEY]: true,
        [POSITION_STORAGE_KEY]: { x: 150, y: -240 }
      }
    })
    addSnapshotHost(baseMock)
    const spawn = readySpawn()
    const runtime = await boot(baseMock, createFakeCli(), { spawn: spawn.spawn })
    expect(runtime.getState().customPosition).toEqual({ x: 150, y: -240 })
    const configs = configState(spawn.records[0].child)
    expect(configs.length).toBeGreaterThan(0)
    expect(configs[configs.length - 1]).toMatchObject({ position: { x: 150, y: -240 }, scale: 0.8 })

    const clampMock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: {
        [VISIBLE_STORAGE_KEY]: false,
        [POSITION_STORAGE_KEY]: { x: 9_999_999, y: -9_999_999 }
      }
    })
    addSnapshotHost(clampMock)
    const clampRuntime = await boot(clampMock, createFakeCli(), { spawn: readySpawn().spawn })
    expect(clampRuntime.getState().customPosition).toEqual({ x: 100000, y: -100000 })

    const junkMock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: {
        [VISIBLE_STORAGE_KEY]: false,
        [POSITION_STORAGE_KEY]: { x: 'left', y: 20 }
      }
    })
    addSnapshotHost(junkMock)
    const junkRuntime = await boot(junkMock, createFakeCli(), { spawn: readySpawn().spawn })
    expect(junkRuntime.getState().customPosition).toBeNull()
  })

  it('persists free coordinates from dock_moved, keeps edge on same-edge drags and resets via island.position.reset', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: {
        [HELPER_ENABLED_STORAGE_KEY]: true,
        [POSITION_STORAGE_KEY]: { x: 100, y: 200 }
      }
    })
    addSnapshotHost(mock)
    installSettingsHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    const child = spawn.records[0].child

    // Free drag staying on the same edge updates only coordinates and config.
    child.emitStdout(`${JSON.stringify({ type: 'dock_moved', edge: 'right', x: 320, y: 410 })}\n`)
    await waitFor(() => runtime.getState().customPosition?.x === 320)
    expect(runtime.getState().customPosition).toEqual({ x: 320, y: 410 })
    expect(runtime.getState().settings.dockEdge).toBe('right')
    expect(mock.storageStore[POSITION_STORAGE_KEY]).toEqual({ x: 320, y: 410 })
    await waitFor(() =>
      configState(child).some((cfg) => {
        const p = cfg.position as { x?: number; y?: number } | null | undefined
        return p?.x === 320 && p?.y === 410
      })
    )

    // Dragging to another edge updates both the setting and the position.
    child.emitStdout(`${JSON.stringify({ type: 'dock_moved', edge: 'left', x: -300, y: 50 })}\n`)
    await waitFor(() => runtime.getState().settings.dockEdge === 'left')
    expect(runtime.getState().customPosition).toEqual({ x: -300, y: 50 })
    expect(mock.settingsStore.dockEdge).toBe('left')
    expect(mock.storageStore[POSITION_STORAGE_KEY]).toEqual({ x: -300, y: 50 })

    // Reset clears the persisted position and sends position: null to the helper.
    const reset = (await mock.request('island.position.reset')) as IslandActionResult
    expect(reset.ok).toBe(true)
    expect(reset.state?.customPosition).toBeNull()
    expect(runtime.getState().customPosition).toBeNull()
    expect(mock.storageStore[POSITION_STORAGE_KEY]).toBeNull()
    await waitFor(() => {
      const last = configState(child).at(-1) as { position?: unknown } | undefined
      return last?.position === null
    })
  })

  it('clears a custom position when the dockEdge setting changes', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: {
        [HELPER_ENABLED_STORAGE_KEY]: true,
        [POSITION_STORAGE_KEY]: { x: 77, y: 88 }
      }
    })
    addSnapshotHost(mock)
    installSettingsHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    const child = spawn.records[0].child
    expect(runtime.getState().customPosition).toEqual({ x: 77, y: 88 })

    const result = (await mock.request('island.settings.update', { dockEdge: 'top' })) as IslandActionResult
    expect(result.ok).toBe(true)
    expect(result.state?.customPosition).toBeNull()
    expect(mock.settingsStore.dockEdge).toBe('top')
    await waitFor(() => mock.storageStore[POSITION_STORAGE_KEY] === null)
    expect(runtime.getState().customPosition).toBeNull()
    await waitFor(() => {
      const last = configState(child).at(-1) as { dockEdge?: string; position?: unknown } | undefined
      return last?.dockEdge === 'top' && last?.position === null
    })
  })

  it('persists islandScale through settings.update, rounds it and validates the range', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock)
    installSettingsHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    const child = spawn.records[0].child

    for (const invalid of [1.5, 0.5, '1.0', null, -0.2]) {
      const bad = (await mock.request('island.settings.update', { islandScale: invalid })) as IslandActionResult
      expect(bad.ok, String(invalid)).toBe(false)
      expect(runtime.getState().settings.islandScale).toBe(0.8)
    }

    const updated = (await mock.request('island.settings.update', { islandScale: 1.137 })) as IslandActionResult
    expect(updated.ok).toBe(true)
    expect(updated.state?.settings.islandScale).toBe(1.14)
    expect(mock.settingsStore.islandScale).toBe(1.14)
    expect(runtime.getState().settings.islandScale).toBe(1.14)
    await waitFor(() => {
      const last = configState(child).at(-1) as { scale?: number } | undefined
      return last?.scale === 1.14
    })

    const lower = (await mock.request('island.settings.update', { islandScale: 0.6 })) as IslandActionResult
    expect(lower.ok).toBe(true)
    expect(lower.state?.settings.islandScale).toBe(0.6)
    await waitFor(() => {
      const last = configState(child).at(-1) as { scale?: number } | undefined
      return last?.scale === 0.6
    })

    // Exact 114% slider value persists unchanged through settings and helper config.
    const exact = (await mock.request('island.settings.update', { islandScale: 1.14 })) as IslandActionResult
    expect(exact.ok).toBe(true)
    expect(exact.state?.settings.islandScale).toBe(1.14)
    expect(mock.settingsStore.islandScale).toBe(1.14)
    expect(runtime.getState().settings.islandScale).toBe(1.14)
    expect(mock.host.callsOf('settings.set')).toContainEqual({ key: 'islandScale', value: 1.14 })
    await waitFor(() => {
      const last = configState(child).at(-1) as { scale?: number } | undefined
      return last?.scale === 1.14
    })
  })

  it('attaches resolved Bot avatars by id then name, includes data URIs and sends avatar messages to the helper', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    installSettingsHost(mock)
    const botA: BotInfo = { id: 'bot-alias', name: 'Writer', agent: 'claude', paused: false, remote: false }
    const botB: BotInfo = { id: 'bot-name-only', name: 'Fallback Friendly', agent: 'codex', paused: false, remote: false }
    const cli = createFakeCli({
      bots: [botA, botB],
      items: (botName) => [
        makeItem(3, 'in_progress', { owner: { name: botName }, chat: { id: `chat-${botName}`, title: '会话' } })
      ],
      chats: () => []
    })
    const recordA: BotAvatarRecord = {
      id: 'bot-alias',
      name: 'Writer',
      folder: 'folder-a',
      avatarKey: 'mascot:A1',
      avatarBg: '#AABBCC',
      dataUri: PNG_URI
    }
    const recordB: BotAvatarRecord = {
      id: 'bot-name-only',
      name: 'Fallback Friendly',
      folder: 'folder-b',
      avatarEmoji: '🦄'
    }
    const snapshot: BotAvatarSnapshot = {
      byId: new Map([[recordA.id, recordA]]),
      byName: new Map([
        [recordA.name, recordA],
        [recordB.name, recordB]
      ]),
      dataUris: { 'mascot:A1': PNG_URI }
    }
    let refreshes = 0
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        refreshes += 1
        return snapshot
      }
    }
    const spawn = readySpawn()
    const runtime = await boot(mock, cli, { spawn: spawn.spawn, avatarResolver })
    await waitFor(() => runtime.getState().items.length === 2)
    const state = runtime.getState()
    expect(refreshes).toBeGreaterThanOrEqual(1)

    const itemA = state.items.find((item) => item.botName === 'Writer')!
    expect(itemA).toMatchObject({ avatarKey: 'mascot:A1', avatarBg: '#AABBCC' })
    const itemB = state.items.find((item) => item.botName === 'Fallback Friendly')!
    expect(itemB).toMatchObject({ avatarEmoji: '🦄' })
    expect(itemB.avatarKey).toBeUndefined()
    expect(state.avatars).toEqual({ 'mascot:A1': PNG_URI })

    const child = spawn.records[0].child
    await waitFor(() => allLines(child).some((msg) => msg.type === 'avatar'))
    const avatarLines = allLines(child).filter((msg) => msg.type === 'avatar')
    expect(avatarLines).toEqual([{ type: 'avatar', key: 'mascot:A1', dataUri: PNG_URI }])
    await waitFor(() =>
      allLines(child)
        .filter((msg) => msg.type === 'snapshot')
        .some((msg) => {
          const items = msg.items as IslandItemView[] | undefined
          return Array.isArray(items) && items.some((item) => item.avatarKey === 'mascot:A1')
        })
    )
    expect(decodeWorkerLine(JSON.stringify(avatarLines[0])).ok).toBe(true)
    expect(decodeWorkerLine(JSON.stringify({
      type: 'avatar',
      key: 'bad key',
      dataUri: WEBP_URI
    })).ok).toBe(false)
    for (const msg of allLines(child).filter((m) => m.type === 'snapshot')) {
      expect(decodeWorkerLine(JSON.stringify(msg)).ok).toBe(true)
    }
  })

  it('never falls back BotTracker rows without avatars to Coding Agent brand marks', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const bots: BotInfo[] = [
      { id: 'bot-antigravity', name: 'Antigravity Bot', agent: 'antigravity', paused: false, remote: false },
      { id: 'bot-dsh', name: 'DeepSeek Bot', agent: 'dsh', paused: false, remote: false },
      { id: 'bot-hermes', name: 'Hermes Bot', agent: 'hermes', paused: false, remote: false },
      { id: 'bot-mascot', name: 'Mascot Bot', agent: 'hermes', paused: false, remote: false },
      { id: 'bot-emoji', name: 'Emoji Bot', agent: 'antigravity', paused: false, remote: false },
      { id: 'bot-svg', name: 'Claude Bot', agent: 'claude', paused: false, remote: false }
    ]
    const cli = createFakeCli({
      bots,
      items: (botName) => [
        makeItem(1, 'in_progress', {
          owner: { name: botName },
          chat: { id: `chat-${botName}`, title: '会话' }
        })
      ],
      chats: (botName) =>
        botName === 'Antigravity Bot'
          ? [
              {
                id: 'chat-active',
                title: '活跃会话',
                lastActivityAt: clock.t - 1000,
                lastAsked: '请回复',
                lastSaid: null,
                home: false,
                closed: false
              }
            ]
          : []
    })
    const mascot: BotAvatarRecord = {
      id: 'bot-mascot',
      name: 'Mascot Bot',
      folder: 'mascot',
      avatarKey: 'mascot:M1',
      avatarBg: '#112233',
      dataUri: PNG_URI
    }
    const emoji: BotAvatarRecord = {
      id: 'bot-emoji',
      name: 'Emoji Bot',
      folder: 'emoji',
      avatarEmoji: '🦄'
    }
    const snapshot: BotAvatarSnapshot = {
      byId: new Map([
        [mascot.id, mascot],
        [emoji.id, emoji]
      ]),
      byName: new Map([
        [mascot.name, mascot],
        [emoji.name, emoji]
      ]),
      dataUris: { 'mascot:M1': PNG_URI }
    }
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        return snapshot
      }
    }
    const runtime = await boot(mock, cli, { avatarResolver })
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    const state = runtime.getState()
    const byId = new Map(state.items.map((item) => [item.id, item]))

    for (const id of [
      'bot:item:Antigravity Bot:1',
      'bot:item:DeepSeek Bot:1',
      'bot:item:Hermes Bot:1',
      'bot:item:Claude Bot:1'
    ]) {
      const item = byId.get(id)!
      expect(item.kind).toBe('bot')
      expect(item.avatarKey, id).toBeUndefined()
      expect(item.avatarEmoji, id).toBeUndefined()
      expect(item.avatarBg, id).toBeUndefined()
    }
    expect(byId.get('bot:chat:Antigravity Bot:chat-active')).toMatchObject({
      kind: 'bot',
      source: 'bot_chat'
    })
    expect(byId.get('bot:chat:Antigravity Bot:chat-active')?.avatarKey).toBeUndefined()
    // Local raster avatars and emoji are still preserved.
    expect(byId.get('bot:item:Mascot Bot:1')).toMatchObject({
      avatarKey: 'mascot:M1',
      avatarBg: '#112233'
    })
    const emojiItem = byId.get('bot:item:Emoji Bot:1')!
    expect(emojiItem).toMatchObject({ avatarEmoji: '🦄' })
    expect(emojiItem.avatarKey).toBeUndefined()

    expect(state.avatars).toEqual({ 'mascot:M1': PNG_URI })
    expect(state.avatars).not.toHaveProperty('brand:antigravity')
    expect(state.avatars).not.toHaveProperty('brand:dsh')
    expect(state.avatars).not.toHaveProperty('brand:hermes')
    expect(state.avatars).not.toHaveProperty('brand:claude')
  })
})

// ---------------------------------------------------------------------------
// Round 6: Agent/Bot avatar enrichment, bottom edge, dock race, push dedupe
// ---------------------------------------------------------------------------

describe('AgentTracker Bot enrichment and first-frame avatar index', () => {
  const PNG_A = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x41])
  const PNG_B = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42])
  const PNG_URI_A = `data:image/png;base64,${PNG_A.toString('base64')}`
  const PNG_URI_B = `data:image/png;base64,${PNG_B.toString('base64')}`
  const PNG_URI_UNUSED = `data:image/png;base64,${PNG_A.toString('base64')}`
  const STRUCTURED_UUID = '12345678-1234-1234-1234-123456789abc'
  const STRUCTURED_UUID_2 = 'abcdef01-2345-6789-abcd-ef0123456789'

  function workspaceRow(id: string, name: string, workspacePath: string): Record<string, unknown> {
    return {
      id,
      kind: 'worktree',
      name,
      path: workspacePath,
      branch: 'feat/x',
      status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: clock.t - 1000 }
    }
  }

  function agentRow(terminalId: string, title = `Terminal ${terminalId}`): Record<string, unknown> {
    return {
      terminalId,
      title,
      agent: 'claude',
      state: 'working',
      stateStartedAt: clock.t - 1000,
      sessionId: null,
      task: null
    }
  }

  function baseSnapshot(botsRoot: string): {
    snapshot: BotAvatarSnapshot
    records: Record<string, BotAvatarRecord>
  } {
    const alpha: BotAvatarRecord = {
      id: 'bot-alpha',
      name: '高级开发',
      folder: 'alpha',
      avatarKey: 'mascot:A1',
      avatarBg: '#112233',
      dataUri: PNG_URI_A
    }
    const cicd: BotAvatarRecord = {
      id: 'bot-cicd',
      name: 'CICD',
      folder: 'cicd',
      avatarEmoji: '🤖'
    }
    const tao: BotAvatarRecord = {
      id: 'bot-tao',
      name: 'Tao',
      folder: 'tao',
      avatarKey: 'mascot:A2',
      dataUri: PNG_URI_B
    }
    const unused: BotAvatarRecord = {
      id: 'bot-unused',
      name: 'Unused Bot',
      folder: 'unused',
      avatarKey: 'mascot:UNUSED',
      dataUri: PNG_URI_UNUSED
    }
    const byId = new Map<string, BotAvatarRecord>([
      [alpha.id, alpha],
      [cicd.id, cicd],
      [tao.id, tao],
      [unused.id, unused]
    ])
    const byName = new Map<string, BotAvatarRecord>([
      [alpha.name, alpha],
      ['CICD', cicd],
      [tao.name, tao],
      [unused.name, unused]
    ])
    const snapshot: BotAvatarSnapshot = {
      byId,
      byName,
      dataUris: {
        'mascot:A1': PNG_URI_A,
        'mascot:A2': PNG_URI_B,
        'mascot:UNUSED': PNG_URI_UNUSED
      },
      botsRoot
    }
    return { snapshot, records: { alpha, cicd, tao, unused } }
  }

  it('extracts structured Bot chat ids from pane keys, terminal ids and ids only', () => {
    const uuid = STRUCTURED_UUID
    expect(botChatIdFromPane({ id: 'agent:pane:x' }, `structured-agent-session-${uuid}:pane-1`)).toBe(uuid)
    expect(botChatIdFromPane({ id: 'agent:pane:x' }, 'unrelated')).toBeNull()
    expect(botChatIdFromPane({ id: 'agent:pane:structured-agent-session-ABCdef01-2345-6789-abcd-ef0123456789:p' })).toBe(
      'ABCdef01-2345-6789-abcd-ef0123456789'
    )
    expect(
      botChatIdFromPane({
        id: 'agent:w1:t1',
        terminalId: `structured-agent-session-${STRUCTURED_UUID_2}:t`
      })
    ).toBe(STRUCTURED_UUID_2)
    expect(botChatIdFromPane({ id: `structured-agent-session-${uuid}:raw` })).toBe(uuid)
    expect(botChatIdFromPane({ id: 'agent:pane:structured-agent-session-not-a-uuid:p' })).toBeNull()
    expect(botChatIdFromPane({ id: 'agent:pane:structured-agent-session-:p' })).toBeNull()
  })

  it('matches Bot records by workspace path boundary, exact name and pane title', () => {
    const botsRoot = path.join(tempRoot, 'bots')
    const { snapshot, records } = baseSnapshot(botsRoot)
    const folder = path.join(botsRoot, 'alpha')
    expect(
      matchBotRecordForAgentItem({ id: 'agent:w1:t1', title: 'T', workspaceName: 'whatever' }, folder, snapshot)
    ).toBe(records.alpha)
    expect(
      matchBotRecordForAgentItem({ id: 'agent:w1:t1', title: 'T', workspaceName: 'whatever' }, path.join(folder, 'sub'), snapshot)
    ).toBe(records.alpha)
    // Sibling folder prefix must not match alpha.
    expect(
      matchBotRecordForAgentItem({ id: 'agent:w2:t2', title: 'T', workspaceName: 'alpha-extra' }, path.join(botsRoot, 'alpha-extra'), snapshot)
    ).toBeUndefined()
    // Exact workspaceName fallback when the path is outside every Bot folder.
    expect(
      matchBotRecordForAgentItem({ id: 'agent:w3:t3', title: 'T', workspaceName: 'CICD' }, path.join(tempRoot, 'work', 'w3'), snapshot)
    ).toBe(records.cicd)
    // Pane-only items without a workspaceName fall back to exact title.
    expect(matchBotRecordForAgentItem({ id: 'agent:pane:p', title: 'Tao' }, undefined, snapshot)).toBe(records.tao)
    expect(matchBotRecordForAgentItem({ id: 'agent:w1:t1', title: 'Tao' }, undefined, snapshot)).toBeUndefined()
    expect(matchBotRecordForAgentItem({ id: 'agent:pane:p', title: 'tao' }, undefined, snapshot)).toBeUndefined()
    // Snapshot without botsRoot skips path matching but still matches by name.
    const noRoot: BotAvatarSnapshot = { byId: snapshot.byId, byName: snapshot.byName, dataUris: snapshot.dataUris }
    expect(
      matchBotRecordForAgentItem({ id: 'agent:w1:t1', title: 'T', workspaceName: '高级开发' }, folder, noRoot)
    ).toBe(records.alpha)
    expect(matchBotRecordForAgentItem({ id: 'agent:w1:t1', title: 'T', workspaceName: 'nope' }, folder, noRoot)).toBeUndefined()
    expect(matchBotRecordForAgentItem({ id: 'agent:w1:t1', title: 'T' }, folder, null)).toBeUndefined()
  })

  it('enriches AgentTracker rows with matching Bot avatars, names and bot_chat targets without exposing paths', async () => {
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    const { snapshot } = baseSnapshot(botsRoot)
    const workspaces = [
      workspaceRow('w1', 'alpha', path.join(botsRoot, 'alpha')),
      workspaceRow('w2', 'alpha-extra', path.join(botsRoot, 'alpha-extra')),
      workspaceRow('w3', 'CICD', path.join(tempRoot, 'elsewhere', 'w3'))
    ]
    const agents = {
      w1: [agentRow('t1')],
      w2: [agentRow('t2')],
      w3: [agentRow('t3')]
    }
    const mock = createMockOrca({ settings: { enableBotMonitor: false } })
    addSnapshotHost(mock, { workspaces, agents, sessions: [] })
    let refreshes = 0
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        refreshes += 1
        return snapshot
      }
    }
    const runtime = await boot(mock, createFakeCli(), { avatarResolver })
    expect(refreshes).toBeGreaterThanOrEqual(1)

    // Structured pane event without a terminalId under the alpha Bot folder.
    const structuredPane = `structured-agent-session-${STRUCTURED_UUID}:pane-1`
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey: structuredPane,
      title: 'Orca 高级开发',
      state: 'working',
      receivedAt: clock.t + 10
    })
    // Plain pane-only event outside any workspace, matched by exact title.
    await mock.emit('agent.status.changed', {
      workspaceId: null,
      paneKey: 'plain-pane',
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 20
    })
    // Pane-only event with a workspace fallback target but no structured chat id.
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey: 'plain-pane-ws',
      title: 'Orca 继续开发',
      state: 'working',
      receivedAt: clock.t + 30
    })

    const state = (await requestState(mock)) as IslandStateView
    const byId = new Map(state.items.map((item) => [item.id, item]))
    const row1 = byId.get('agent:w1:t1')!
    expect(row1).toMatchObject({
      botName: '高级开发',
      avatarKey: 'mascot:A1',
      avatarBg: '#112233',
      target: { type: 'terminal', workspaceId: 'w1', terminalId: 't1' }
    })
    const row2 = byId.get('agent:w2:t2')!
    expect(row2.botName).toBeUndefined()
    expect(row2.avatarKey).toBeUndefined()
    expect(row2.avatarEmoji).toBeUndefined()
    const row3 = byId.get('agent:w3:t3')!
    expect(row3).toMatchObject({ botName: 'CICD', avatarEmoji: '🤖' })
    expect(row3.target).toEqual({ type: 'terminal', workspaceId: 'w3', terminalId: 't3' })

    const structured = byId.get(`agent:pane:${structuredPane}`)!
    expect(structured).toMatchObject({
      botName: '高级开发',
      avatarKey: 'mascot:A1',
      avatarBg: '#112233',
      target: { type: 'bot_chat', bot: '高级开发', chatId: STRUCTURED_UUID }
    })
    expect(structured.terminalId).toBeUndefined()
    expect(structured.workspaceName).toBe('alpha')

    const tao = byId.get('agent:pane:plain-pane')!
    expect(tao).toMatchObject({
      botName: 'Tao',
      avatarKey: 'mascot:A2'
    })
    expect(tao.target).toBeUndefined()

    const plainWs = byId.get('agent:pane:plain-pane-ws')!
    expect(plainWs.botName).toBe('高级开发')
    expect(plainWs.target).toEqual({ type: 'workspace', workspaceId: 'w1' })

    // Only referenced avatar keys are shipped; unreferenced historical keys are omitted.
    expect(state.avatars).toEqual({
      'mascot:A1': PNG_URI_A,
      'mascot:A2': PNG_URI_B
    })
    expect(state.avatars).not.toHaveProperty('mascot:UNUSED')

    // No full workspace/Bot path leaks into panel state or logs.
    const serialized = JSON.stringify(state)
    expect(serialized).not.toContain(botsRoot)
    expect(serialized).not.toContain(path.join(tempRoot, 'elsewhere'))
    expect(serialized).not.toContain('workspacePath')
    expect(serialized).not.toContain('paneKey')
    for (const line of mock.logs) {
      expect(line).not.toContain(botsRoot)
      expect(line).not.toContain(path.join(tempRoot, 'elsewhere'))
    }
  })

  it('jumps enriched structured pane Bot sessions through openBotChat for missing and workspace targets', async () => {
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    const { snapshot } = baseSnapshot(botsRoot)
    const workspaces = [workspaceRow('w1', 'alpha', path.join(botsRoot, 'alpha'))]
    const mock = createMockOrca({ settings: { enableBotMonitor: false } })
    addSnapshotHost(mock, { workspaces, agents: { w1: [] }, sessions: [] })
    mock.host.on('workspace.open', () => ({ ok: true }))
    let refreshes = 0
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        refreshes += 1
        return snapshot
      }
    }
    const cli = createFakeCli()
    const runtime = await boot(mock, cli, { avatarResolver })
    expect(refreshes).toBe(1)

    // Raw pane-only entry has no workspaceId and therefore no jump target.
    const noWorkspacePane = `structured-agent-session-${STRUCTURED_UUID_2}:pane-null`
    await mock.emit('agent.status.changed', {
      workspaceId: null,
      paneKey: noWorkspacePane,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 10
    })
    // Raw pane-only entry has a workspace fallback target from its workspaceId.
    const workspacePane = `structured-agent-session-${STRUCTURED_UUID}:pane-ws`
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey: workspacePane,
      title: 'Orca 高级开发',
      state: 'working',
      receivedAt: clock.t + 20
    })

    const state = runtime.getState()
    const noWorkspaceItem = state.items.find((item) => item.id === `agent:pane:${noWorkspacePane}`)!
    expect(noWorkspaceItem).toMatchObject({
      botName: 'Tao',
      avatarKey: 'mascot:A2',
      target: { type: 'bot_chat', bot: 'Tao', chatId: STRUCTURED_UUID_2 }
    })
    const workspaceItem = state.items.find((item) => item.id === `agent:pane:${workspacePane}`)!
    expect(workspaceItem).toMatchObject({
      botName: '高级开发',
      avatarKey: 'mascot:A1',
      target: { type: 'bot_chat', bot: '高级开发', chatId: STRUCTURED_UUID }
    })

    const missingTarget = (await mock.request('island.jump', { id: noWorkspaceItem.id })) as JumpResponse
    expect(missingTarget).toMatchObject({
      ok: true,
      target: { type: 'bot_chat', bot: 'Tao', chatId: STRUCTURED_UUID_2 }
    })
    expect(missingTarget.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'open-bot-chat', ok: true }
    ])
    expect(cli.calls.openBotChat).toEqual([{ chatId: STRUCTURED_UUID_2, bot: 'Tao' }])

    const workspaceTarget = (await mock.request('island.jump', { id: workspaceItem.id })) as JumpResponse
    expect(workspaceTarget).toMatchObject({
      ok: true,
      target: { type: 'bot_chat', bot: '高级开发', chatId: STRUCTURED_UUID }
    })
    expect(workspaceTarget.steps).toEqual([
      { step: 'window-focus', ok: true },
      { step: 'open-bot-chat', ok: true }
    ])
    expect(cli.calls.openBotChat).toEqual([
      { chatId: STRUCTURED_UUID_2, bot: 'Tao' },
      { chatId: STRUCTURED_UUID, bot: '高级开发' }
    ])
    expect(cli.calls.focusMainWindow).toBe(2)
    expect(mock.host.callsOf('workspace.open')).toEqual([])
    expect(mock.host.callsOf('terminal.focus')).toEqual([])
  })

  it('enriches agent rows without Bot avatars with embedded PNG brand icons and sends only referenced brand data URIs', async () => {
    const helperFile = path.join(tempRoot, 'brand-helper.exe')
    await writeFile(helperFile, Buffer.from('brand helper'))
    if (process.platform !== 'win32') await chmod(helperFile, 0o755)
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    const { snapshot } = baseSnapshot(botsRoot)
    const workspaces = [
      workspaceRow('w-brand', 'brand-ws', path.join(tempRoot, 'brand-work')),
      workspaceRow('w-bot', 'alpha', path.join(botsRoot, 'alpha')),
      workspaceRow('w-emoji', 'CICD', path.join(botsRoot, 'cicd'))
    ]
    const row = (terminalId: string, agent: string): Record<string, unknown> => ({
      terminalId,
      title: `Terminal ${terminalId}`,
      agent,
      state: 'working',
      stateStartedAt: clock.t - 1000,
      sessionId: null,
      task: null
    })
    const agents = {
      'w-brand': [
        row('t-antigravity', 'Antigravity'),
        row('t-hermes', 'hermes'),
        row('t-deepseek', 'DeepSeek'),
        row('t-codex', 'codex'),
        row('t-claude', 'Claude Code')
      ],
      'w-bot': [row('t-bot', 'antigravity')],
      'w-emoji': [row('t-emoji', 'hermes')]
    }
    const mock = createMockOrca({
      settings: { helperBinaryPath: helperFile },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock, { workspaces, agents, sessions: [] })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        return snapshot
      }
    }
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn, avatarResolver })
    await waitFor(() => runtime.getState().items.length === 7)
    const state = runtime.getState()
    const byId = new Map(state.items.map((item) => [item.id, item]))
    expect(byId.get('agent:w-brand:t-antigravity')).toMatchObject({ avatarKey: 'brand:antigravity' })
    expect(byId.get('agent:w-brand:t-antigravity')?.avatarBg).toBeUndefined()
    expect(byId.get('agent:w-brand:t-hermes')).toMatchObject({
      avatarKey: 'brand:hermes',
      avatarBg: '#f8fafc'
    })
    expect(byId.get('agent:w-brand:t-deepseek')).toMatchObject({ avatarKey: 'brand:dsh' })
    expect(byId.get('agent:w-brand:t-deepseek')?.avatarBg).toBeUndefined()
    expect(byId.get('agent:w-brand:t-codex')?.avatarKey).toBeUndefined()
    expect(byId.get('agent:w-brand:t-claude')?.avatarKey).toBeUndefined()
    // An existing Bot avatar/emoji always wins over the agent brand fallback.
    expect(byId.get('agent:w-bot:t-bot')).toMatchObject({
      avatarKey: 'mascot:A1',
      avatarBg: '#112233'
    })
    expect(byId.get('agent:w-emoji:t-emoji')).toMatchObject({ avatarEmoji: '🤖' })
    expect(byId.get('agent:w-emoji:t-emoji')?.avatarKey).toBeUndefined()

    expect(state.avatars).toEqual({
      'brand:antigravity': AGENT_BRAND_PNG_DATA_URIS.antigravity,
      'brand:dsh': AGENT_BRAND_PNG_DATA_URIS.dsh,
      'brand:hermes': AGENT_BRAND_PNG_DATA_URIS.hermes,
      'mascot:A1': PNG_URI_A
    })
    expect(state.avatars).not.toHaveProperty('brand:claude')
    expect(state.avatars).not.toHaveProperty('brand:codex')

    const child = spawn.records[0].child
    await waitFor(() => {
      const lines = child.stdinChunks
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
      const avatarKeys = lines.filter((msg) => msg.type === 'avatar').map((msg) => msg.key)
      return ['brand:antigravity', 'brand:dsh', 'brand:hermes', 'mascot:A1'].every((key) =>
        avatarKeys.includes(key)
      )
    })
    const lines = child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    const avatarLines = lines.filter((msg) => msg.type === 'avatar')
    expect(avatarLines).toEqual(
      expect.arrayContaining([
        { type: 'avatar', key: 'brand:antigravity', dataUri: AGENT_BRAND_PNG_DATA_URIS.antigravity },
        { type: 'avatar', key: 'brand:dsh', dataUri: AGENT_BRAND_PNG_DATA_URIS.dsh },
        { type: 'avatar', key: 'brand:hermes', dataUri: AGENT_BRAND_PNG_DATA_URIS.hermes },
        { type: 'avatar', key: 'mascot:A1', dataUri: PNG_URI_A }
      ])
    )
    expect(avatarLines).toHaveLength(4)
    for (const msg of avatarLines) {
      expect(decodeWorkerLine(JSON.stringify(msg)).ok).toBe(true)
    }
    for (const msg of lines.filter((m) => m.type === 'snapshot')) {
      expect(decodeWorkerLine(JSON.stringify(msg)).ok).toBe(true)
    }
  })

  it('refreshes the local avatar index before the first frame even with Bot monitor disabled', async () => {
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    const { snapshot } = baseSnapshot(botsRoot)
    const workspaces = [workspaceRow('w1', 'alpha', path.join(botsRoot, 'alpha'))]
    const mock = createMockOrca({
      settings: { enableBotMonitor: false },
      storage: { [VISIBLE_STORAGE_KEY]: false }
    })
    addSnapshotHost(mock, { workspaces, agents: { w1: [DEFAULT_AGENT] }, sessions: [DEFAULT_SESSION] })
    const cli = createFakeCli({ bots: [], items: () => [], chats: () => [] })
    let refreshes = 0
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        refreshes += 1
        return snapshot
      }
    }
    const runtime = await boot(mock, cli, { avatarResolver })
    expect(refreshes).toBe(1)
    expect(cli.calls.listItems).toEqual([])
    expect(runtime.getState().botMonitor.lastPolledAt).toBeNull()
    const item = runtime.getState().items.find((row) => row.id === 'agent:w1:t1')!
    expect(item).toMatchObject({
      botName: '高级开发',
      avatarKey: 'mascot:A1',
      avatarBg: '#112233'
    })
    expect(runtime.getState().avatars).toEqual({ 'mascot:A1': PNG_URI_A })
  })

  it('ignores a failing initial avatar refresh with a generic log and no sensitive details', async () => {
    const mock = createMockOrca({ settings: { enableBotMonitor: false } })
    addSnapshotHost(mock)
    const cli = createFakeCli({ bots: [], items: () => [], chats: () => [] })
    const secret = path.join(tempRoot, 'secret-bot-root')
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        throw new Error(`unreadable ${secret}`)
      }
    }
    const runtime = await boot(mock, cli, { avatarResolver })
    expect(runtime.getState().items).toHaveLength(1)
    expect(mock.logs).toContain('[agent-island] 本地 Bot 头像索引初始化失败，已忽略')
    for (const line of mock.logs) {
      expect(line).not.toContain(secret)
      expect(line).not.toContain('unreadable')
    }
  })

  it('merges structured pane and Bot chat rows for one chat and keeps jump/dismiss working', async () => {
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    const { snapshot } = baseSnapshot(botsRoot)
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const taobot: BotInfo = { id: 'bot-tao', name: 'Tao', agent: 'claude', paused: false, remote: false }
    const cli = createFakeCli({
      bots: [taobot],
      items: () => [],
      chats: () => [
        {
          id: STRUCTURED_UUID,
          title: '真实会话标题',
          lastActivityAt: clock.t - 1000,
          lastAsked: '请检查',
          lastSaid: null,
          home: false,
          closed: false
        }
      ]
    })
    let refreshes = 0
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        refreshes += 1
        return snapshot
      }
    }
    const runtime = await boot(mock, cli, { avatarResolver })
    expect(refreshes).toBeGreaterThanOrEqual(1)
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    const paneKey = `structured-agent-session-${STRUCTURED_UUID}:pane-1`
    await mock.emit('agent.status.changed', {
      workspaceId: null,
      paneKey,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 10
    })
    const state = runtime.getState()
    expect(state.items).toHaveLength(1)
    const merged = state.items[0]
    expect(merged).toMatchObject({
      id: `agent:pane:${paneKey}`,
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      title: '真实会话标题',
      subtitle: 'Bot 会话 · Tao',
      botName: 'Tao',
      avatarKey: 'mascot:A2',
      target: { type: 'bot_chat', bot: 'Tao', chatId: STRUCTURED_UUID }
    })
    expect(state.items.map((row) => row.id)).not.toContain(`bot:chat:Tao:${STRUCTURED_UUID}`)
    // Only the surviving row's avatar key is shipped after dedupe.
    expect(state.avatars).toEqual({ 'mascot:A2': PNG_URI_B })

    const jump = (await mock.request('island.jump', { id: merged.id })) as JumpResponse
    expect(jump.ok).toBe(true)
    expect(cli.calls.openBotChat.at(-1)).toEqual({ chatId: STRUCTURED_UUID, bot: 'Tao' })

    // Live working -> done unread flow and island.dismiss stay on the merged id.
    await mock.emit('agent.status.changed', {
      workspaceId: null,
      paneKey,
      title: 'Tao',
      state: 'done',
      receivedAt: clock.t + 20
    })
    const doneItem = runtime.getState().items.find((row) => row.id === merged.id)!
    expect(doneItem).toMatchObject({ state: 'done', unread: true })
    const dismissed = (await mock.request('island.dismiss', { id: merged.id })) as IslandActionResult
    expect(dismissed.ok).toBe(true)
    expect(dismissed.state.items.find((row) => row.id === merged.id)?.unread).toBe(false)
    expect(dismissed.state.items.filter((row) => row.id === merged.id)).toHaveLength(1)
  })
})

describe('bot item dedupe rules', () => {
  const chatId = '11111111-2222-3333-4444-555555555555'
  const agentPane = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: 'agent:pane:structured-agent-session-old:p1',
    kind: 'agent',
    source: 'terminal',
    state: 'working',
    unread: false,
    title: 'Tao',
    botName: 'Tao',
    workspaceName: 'alpha',
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 1000,
    target: { type: 'bot_chat', bot: 'Tao', chatId },
    ...overrides
  })
  const botChat = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: `bot:chat:Tao:${chatId}`,
    kind: 'bot',
    source: 'bot_chat',
    state: 'working',
    unread: false,
    title: '真实会话标题',
    subtitle: 'Bot 会话 · Tao',
    agent: 'claude',
    botName: 'Tao',
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 0,
    target: { type: 'bot_chat', bot: 'Tao', chatId },
    ...overrides
  })
  const botItem = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: 'bot:item:Tao:7',
    kind: 'bot',
    source: 'bot_item',
    state: 'blocked',
    unread: false,
    title: '真实 Bot 任务',
    subtitle: 'Bot · Tao · #7',
    agent: 'claude',
    botName: 'Tao',
    itemNumber: 7,
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 0,
    target: { type: 'bot_chat', bot: 'Tao', chatId },
    ...overrides
  })

  it('merges same-chat agent pane and bot chat into the live agent id with real title/subtitle/agent', () => {
    const agent = agentPane({ id: 'agent:pane:live', title: 'Tao', agent: undefined })
    const merged = dedupeBotItems([agent], [botChat()])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({
      id: 'agent:pane:live',
      title: '真实会话标题',
      subtitle: 'Bot 会话 · Tao',
      agent: 'claude',
      state: 'working',
      target: { type: 'bot_chat', bot: 'Tao', chatId }
    })
    expect(merged.map((row) => row.id)).not.toContain(botChat().id)

    // A placeholder bot-chat title never overwrites the agent's real title.
    const keptTitle = dedupeBotItems(
      [agentPane({ id: 'agent:pane:real-title', title: '真实任务' })],
      [botChat({ title: '未命名 Bot 会话' })]
    )
    expect(keptTitle).toHaveLength(1)
    expect(keptTitle[0].title).toBe('真实任务')
    expect(keptTitle[0].subtitle).toBe('Bot 会话 · Tao')
  })

  it('keeps only the richer bot item for same-chat rows, except a failed agent is never hidden', () => {
    const rich = botItem()
    const regular = dedupeBotItems([agentPane()], [rich])
    expect(regular).toHaveLength(1)
    expect(regular[0]).toMatchObject({
      id: rich.id,
      source: 'bot_item',
      title: '真实 Bot 任务',
      itemNumber: 7,
      state: 'blocked'
    })
    const failed = agentPane({ id: 'agent:pane:failed', state: 'failed', unread: true })
    const withFailed = dedupeBotItems([failed], [rich])
    expect(withFailed).toHaveLength(2)
    expect(withFailed.map((row) => row.id).sort()).toEqual([failed.id, rich.id].sort())
  })

  it('folds multiple read-done historical panes per bot name to the latest deterministic row', () => {
    const older = agentPane({ id: 'agent:pane:old-a', state: 'done', unread: false, updatedAt: clock.t - 3000 })
    const latest = agentPane({ id: 'agent:pane:old-b', state: 'done', unread: false, updatedAt: clock.t - 1000 })
    const tied = agentPane({ id: 'agent:pane:old-c', state: 'done', unread: false, updatedAt: clock.t - 1000 })
    const folded = dedupeBotItems([older, tied, latest], [])
    expect(folded).toHaveLength(1)
    expect(folded[0].id).toBe('agent:pane:old-b')
  })

  it('hides stale read-done gray history while the bot has active, unread or failed rows', () => {
    const older = agentPane({ id: 'agent:pane:old-a', state: 'done', unread: false, updatedAt: clock.t - 3000 })
    const newer = agentPane({ id: 'agent:pane:old-b', state: 'done', unread: false, updatedAt: clock.t - 1000 })
    const withBotItem = dedupeBotItems([older, newer], [botItem()])
    expect(withBotItem.map((row) => row.id)).toEqual([botItem().id])
    const unread = agentPane({ id: 'agent:pane:unread', state: 'done', unread: true, updatedAt: clock.t })
    const withUnread = dedupeBotItems([older, newer, unread], [])
    expect(withUnread.map((row) => row.id)).toEqual([unread.id])
    const failed = agentPane({ id: 'agent:pane:failed', state: 'failed', unread: false, updatedAt: clock.t })
    const withFailed = dedupeBotItems([older, newer, failed], [])
    expect(withFailed.map((row) => row.id)).toEqual([failed.id])
  })

  it('inherits the Bot chat avatar only when the live Agent row has none', () => {
    const plain = agentPane({ id: 'agent:pane:plain', agent: undefined })
    const inherited = dedupeBotItems([plain], [botChat({ avatarKey: 'brand:antigravity' })])
    expect(inherited).toHaveLength(1)
    expect(inherited[0]).toMatchObject({
      id: 'agent:pane:plain',
      avatarKey: 'brand:antigravity'
    })
    const own = agentPane({
      id: 'agent:pane:own',
      avatarKey: 'mascot:A1',
      avatarBg: '#112233'
    })
    const kept = dedupeBotItems([own], [botChat({ avatarKey: 'brand:antigravity', avatarBg: '#f8fafc' })])
    expect(kept[0]).toMatchObject({ avatarKey: 'mascot:A1', avatarBg: '#112233' })
    expect(kept[0].avatarEmoji).toBeUndefined()
  })

  it('keeps a live Agent SVG brand ahead of an inherited Bot chat avatar', () => {
    // Claude/Codex-style SVG brands render inline from the live Agent kind,
    // so an inherited PNG/mascot/emoji avatar must never hide them.
    const claudeAgent = agentPane({ id: 'agent:pane:claude-svg', agent: 'claude' })
    const inherited = dedupeBotItems(
      [claudeAgent],
      [botChat({ avatarKey: 'brand:antigravity', avatarBg: '#f8fafc', avatarEmoji: '🦄' })]
    )
    expect(inherited).toHaveLength(1)
    expect(inherited[0]).toMatchObject({ id: 'agent:pane:claude-svg', agent: 'claude' })
    expect(inherited[0].avatarKey).toBeUndefined()
    expect(inherited[0].avatarBg).toBeUndefined()
    expect(inherited[0].avatarEmoji).toBeUndefined()

    const codexAgent = agentPane({ id: 'agent:pane:codex-svg', agent: 'codex' })
    const withPngBot = dedupeBotItems(
      [codexAgent],
      [botChat({ avatarKey: 'brand:hermes', avatarBg: '#f8fafc' })]
    )
    expect(withPngBot[0]).toMatchObject({ id: 'agent:pane:codex-svg', agent: 'codex' })
    expect(withPngBot[0].avatarKey).toBeUndefined()

    // PNG brand marks arrive as avatarKey on the live row and still win too.
    const pngAgent = agentPane({
      id: 'agent:pane:hermes-png',
      agent: 'hermes',
      avatarKey: 'brand:hermes',
      avatarBg: '#f8fafc'
    })
    const keptPng = dedupeBotItems([pngAgent], [botChat({ avatarKey: 'brand:antigravity' })])
    expect(keptPng[0]).toMatchObject({ avatarKey: 'brand:hermes', avatarBg: '#f8fafc' })
  })

  it('never folds ordinary Coding Agent multi-workspace rows without a bot_chat target', () => {
    const ordinary = [
      {
        ...agentPane({ id: 'agent:ws-1:t1', source: 'terminal', botName: undefined, target: { type: 'terminal' as const, workspaceId: 'ws-1', terminalId: 't1' } }),
        state: 'done' as const,
        unread: false,
        updatedAt: clock.t - 2000
      },
      {
        ...agentPane({ id: 'agent:ws-2:t2', source: 'terminal', botName: undefined, target: { type: 'terminal' as const, workspaceId: 'ws-2', terminalId: 't2' } }),
        state: 'done' as const,
        unread: false,
        updatedAt: clock.t - 1000
      }
    ]
    expect(dedupeBotItems(ordinary, []).map((row) => row.id)).toEqual(['agent:ws-1:t1', 'agent:ws-2:t2'])
  })
})

describe('bottom dock edge and dock_moved settings echo', () => {
  async function createCustomHelper(): Promise<string> {
    const file = path.join(tempRoot, 'round6-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    return file
  }

  function readySpawn() {
    return createFakeSpawn((child) => {
      child.sendReady('win32-x64', '0.2.4')
    })
  }

  function allLines(child: FakeChildType): Array<Record<string, unknown>> {
    return child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
  }

  function configState(child: FakeChildType): Array<Record<string, unknown>> {
    return allLines(child).filter((msg) => msg.type === 'config')
  }

  function installSettingsHost(mock: MockOrca): void {
    mock.host.on('settings.get', () => ({ settings: { ...mock.settingsStore } }))
    mock.host.on('settings.set', (params) => {
      const { key, value } = params as { key: string; value: never }
      mock.settingsStore[key] = value
      return { ok: true }
    })
  }

  it('accepts bottom in settings update, forwards it to the helper and reports it in state', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true, [POSITION_STORAGE_KEY]: { x: 12, y: 34 } }
    })
    addSnapshotHost(mock)
    installSettingsHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await waitFor(() => runtime.getState().helper.running === true)
    const child = spawn.records[0].child

    const updated = (await mock.request('island.settings.update', { dockEdge: 'bottom' })) as IslandActionResult
    expect(updated.ok).toBe(true)
    expect(updated.state?.settings.dockEdge).toBe('bottom')
    expect(updated.state?.customPosition).toBeNull()
    expect(runtime.getState().settings.dockEdge).toBe('bottom')
    expect(mock.settingsStore.dockEdge).toBe('bottom')
    expect(mock.storageStore[POSITION_STORAGE_KEY]).toBeNull()
    await waitFor(() => {
      const last = configState(child).at(-1) as { dockEdge?: string } | undefined
      return last?.dockEdge === 'bottom'
    })
    expect(decodeWorkerLine(JSON.stringify({
      type: 'dock_moved',
      edge: 'bottom',
      x: 10,
      y: 900
    })).ok).toBe(false)
    expect(decodeHelperLine(JSON.stringify({
      type: 'dock_moved',
      edge: 'bottom',
      x: 10,
      y: 900
    })).ok).toBe(true)
  })

  it('keeps customPosition after the asynchronous dockEdge write echo, but clears it on a user settings change', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: {
        [HELPER_ENABLED_STORAGE_KEY]: true,
        [POSITION_STORAGE_KEY]: { x: 55, y: 66 }
      }
    })
    addSnapshotHost(mock)
    installSettingsHost(mock)
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await waitFor(() => runtime.getState().helper.running === true)
    const child = spawn.records[0].child
    expect(runtime.getState().customPosition).toEqual({ x: 55, y: 66 })

    // Release near the top edge: helper reports top plus physical coordinates.
    child.emitStdout(`${JSON.stringify({ type: 'dock_moved', edge: 'top', x: 120, y: 130 })}\n`)
    await waitFor(() => runtime.getState().settings.dockEdge === 'top' && runtime.getState().customPosition?.x === 120)
    expect(runtime.getState().customPosition).toEqual({ x: 120, y: 130 })
    expect(mock.host.callsOf('settings.set')).toContainEqual({ key: 'dockEdge', value: 'top' })

    // Let all microtasks and a manual settings-change echo settle; the async
    // onDidChange must not clear the position that dock_moved just persisted.
    await runtime.flushState()
    await mock.triggerSettingsChange('dockEdge')
    await new Promise((resolve) => setTimeout(resolve, 20))
    await runtime.flushState()
    expect(runtime.getState().settings.dockEdge).toBe('top')
    expect(runtime.getState().customPosition).toEqual({ x: 120, y: 130 })
    expect(mock.storageStore[POSITION_STORAGE_KEY]).toEqual({ x: 120, y: 130 })

    // User actively changing the edge from the panel still clears it.
    const userChange = (await mock.request('island.settings.update', { dockEdge: 'bottom' })) as IslandActionResult
    expect(userChange.ok).toBe(true)
    expect(userChange.state?.customPosition).toBeNull()
    expect(runtime.getState().customPosition).toBeNull()
    await waitFor(() => mock.storageStore[POSITION_STORAGE_KEY] === null)
  })
})

describe('panel push dedupe and stable state signature', () => {
  const PNG_A = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x41])
  const PNG_B = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42])
  const PNG_URI_A = `data:image/png;base64,${PNG_A.toString('base64')}`
  const PNG_URI_B = `data:image/png;base64,${PNG_B.toString('base64')}`

  function readySpawn() {
    return createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
  }

  async function createCustomHelper(): Promise<string> {
    const file = path.join(tempRoot, 'dedupe-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    return file
  }

  function panelPosts(mock: MockOrca): IslandStateView[] {
    return mock.posts
      .filter((post) => post.event === PANEL_STATE_EVENT)
      .map((post) => post.payload as IslandStateView)
  }

  it('changes the signature only for real state differences, not generatedAt or live elapsed clocks', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock)
    const runtime = await boot(mock, createFakeCli(), { skipSnapshot: false })
    const state = runtime.getState()
    const base = panelStateSignature(state)
    expect(panelStateSignature({ ...state, generatedAt: state.generatedAt + 5000 })).toBe(base)
    // Nonterminal elapsed time is clock-derived and must not change the signature.
    const working = state.items.find((item) => item.state === 'working')!
    const elapsedItems = state.items.map((item) =>
      item.id === working.id ? { ...item, elapsedMs: item.elapsedMs + 9999 } : item
    )
    expect(panelStateSignature({ ...state, items: elapsedItems })).toBe(base)
    // Rebuilt objects with identical content keep the same signature.
    expect(panelStateSignature({
      ...state,
      settings: { ...state.settings },
      counts: { ...state.counts },
      helper: { ...state.helper },
      botMonitor: { ...state.botMonitor },
      items: state.items.map((item) => ({ ...item })),
      avatars: Object.fromEntries(Object.entries(state.avatars ?? {}).reverse())
    })).toBe(base)

    // Every real field change produces a different signature.
    expect(panelStateSignature({ ...state, islandVisible: !state.islandVisible })).not.toBe(base)
    expect(panelStateSignature({ ...state, counts: { ...state.counts, total: state.counts.total + 1 } })).not.toBe(base)
    expect(panelStateSignature({ ...state, settings: { ...state.settings, dockEdge: 'bottom' } })).not.toBe(base)
    expect(panelStateSignature({ ...state, customPosition: { x: 1, y: 2 } })).not.toBe(base)
    expect(panelStateSignature({ ...state, helper: { ...state.helper, running: !state.helper.running } })).not.toBe(base)
    expect(panelStateSignature({ ...state, botMonitor: { ...state.botMonitor, throttled: !state.botMonitor.throttled } })).not.toBe(base)
    // lastPolledAt advances on every quiet Bot poll and must not invalidate the panel signature.
    expect(panelStateSignature({
      ...state,
      botMonitor: { ...state.botMonitor, lastPolledAt: (state.botMonitor.lastPolledAt ?? 0) + 60_000 }
    })).toBe(base)
    expect(panelStateSignature({
      ...state,
      botMonitor: { ...state.botMonitor, pollIntervalMs: state.botMonitor.pollIntervalMs + 1000 }
    })).not.toBe(base)
    expect(panelStateSignature({ ...state, avatars: { ...(state.avatars ?? {}), 'mascot:NEW': PNG_URI_A } })).not.toBe(base)
    const retitled = state.items.map((item) =>
      item.id === working.id ? { ...item, title: `${item.title}!` } : item
    )
    expect(panelStateSignature({ ...state, items: retitled })).not.toBe(base)
  })

  it('deduplicates no-op panel posts and pushes immediately for real changes', async () => {
    const custom = await createCustomHelper()
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom },
      storage: {
        [HELPER_ENABLED_STORAGE_KEY]: true,
        [POSITION_STORAGE_KEY]: { x: 10, y: 20 }
      }
    })
    addSnapshotHost(mock)
    mock.host.on('settings.get', () => ({ settings: { ...mock.settingsStore } }))
    mock.host.on('settings.set', (params) => {
      const { key, value } = params as { key: string; value: never }
      mock.settingsStore[key] = value
      return { ok: true }
    })
    const spawn = readySpawn()
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })
    await waitFor(() => runtime.getState().helper.running === true)
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const child = spawn.records[0].child

    // Clock-only progress: generatedAt and working elapsedMs change, no panel push.
    mock.posts.length = 0
    clock.t += 2500
    await runtime.flushState()
    expect(panelPosts(mock)).toHaveLength(0)

    // Repeating the same Orca visibility push is deduplicated.
    child.emitStdout(`${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: true, orcaFocused: true })}\n`)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(panelPosts(mock)).toHaveLength(0)

    // botMonitor.throttled change (foreground -> background) pushes immediately.
    child.emitStdout(`${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: false, orcaFocused: false })}\n`)
    await waitFor(() => runtime.getState().botMonitor.throttled === false)
    expect(panelPosts(mock)).toHaveLength(1)
    mock.posts.length = 0

    // No-change background visibility still does not post.
    child.emitStdout(`${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: false, orcaFocused: false })}\n`)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(panelPosts(mock)).toHaveLength(0)
    // Returning to foreground changes throttled again -> immediate push.
    child.emitStdout(`${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: true, orcaFocused: true })}\n`)
    await waitFor(() => runtime.getState().botMonitor.throttled === true)
    expect(panelPosts(mock)).toHaveLength(1)
    mock.posts.length = 0

    // items + counts change -> immediate push.
    await mock.emit('agent.status.changed', agentEvent({ state: 'blocked', receivedAt: clock.t + 100 }))
    expect(panelPosts(mock).length).toBeGreaterThanOrEqual(1)
    expect(runtime.getState().counts.blocked).toBe(1)
    mock.posts.length = 0

    // settings change -> immediate push.
    const settingsResult = (await mock.request('island.settings.update', { islandScale: 1.1 })) as IslandActionResult
    expect(settingsResult.ok).toBe(true)
    expect(panelPosts(mock).length).toBeGreaterThanOrEqual(1)
    mock.posts.length = 0

    // customPosition change -> immediate push.
    child.emitStdout(`${JSON.stringify({ type: 'dock_moved', edge: 'right', x: 320, y: 410 })}\n`)
    await waitFor(() => runtime.getState().customPosition?.x === 320)
    expect(panelPosts(mock).length).toBeGreaterThanOrEqual(1)
    mock.posts.length = 0

    // islandVisible change -> immediate push.
    const toggle = (await mock.request('island.toggle', { visible: false })) as IslandActionResult
    expect(toggle.ok).toBe(true)
    expect(toggle.state?.islandVisible).toBe(false)
    expect(panelPosts(mock).length).toBeGreaterThanOrEqual(1)
    mock.posts.length = 0

    // helper status change (fatal error + exit) -> immediate push.
    child.emitStdout(`${JSON.stringify({ type: 'error', code: 'fatal_x', message: '不可恢复', fatal: true })}\n`)
    child.exit(1, null)
    await waitFor(() => runtime.getState().degraded === true)
    expect(panelPosts(mock).length).toBeGreaterThanOrEqual(1)
  })

  it('pushes immediately when only the referenced avatar data changes', async () => {
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    const record: BotAvatarRecord = {
      id: 'bot-alpha',
      name: '高级开发',
      folder: 'alpha',
      avatarKey: 'mascot:A1',
      avatarBg: '#112233',
      dataUri: PNG_URI_A
    }
    let current: BotAvatarSnapshot = {
      byId: new Map([[record.id, record]]),
      byName: new Map([[record.name, record]]),
      dataUris: { 'mascot:A1': PNG_URI_A },
      botsRoot
    }
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        return current
      },
      getSnapshot(): BotAvatarSnapshot {
        return current
      }
    }
    const mock = createMockOrca({ settings: { enableBotMonitor: false } })
    addSnapshotHost(mock, {
      workspaces: [
        {
          id: 'w1',
          kind: 'worktree',
          name: 'alpha',
          path: path.join(botsRoot, 'alpha'),
          branch: 'feat/x',
          status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: clock.t - 1000 }
        }
      ],
      agents: { w1: [DEFAULT_AGENT] },
      sessions: [DEFAULT_SESSION]
    })
    const runtime = await boot(mock, createFakeCli({ bots: [], items: () => [], chats: () => [] }), {
      avatarResolver
    })
    expect(runtime.getState().avatars).toEqual({ 'mascot:A1': PNG_URI_A })
    mock.posts.length = 0

    // Change only the avatar data URI while items/settings stay identical.
    current = { ...current, dataUris: { 'mascot:A1': PNG_URI_B } }
    await runtime.flushState()
    expect(panelPosts(mock)).toHaveLength(1)
    const last = panelPosts(mock).at(-1) as IslandStateView
    expect(last.avatars).toEqual({ 'mascot:A1': PNG_URI_B })
    mock.posts.length = 0

    // A repeat push with no further change stays deduplicated.
    await runtime.flushState()
    expect(panelPosts(mock)).toHaveLength(0)
  })
})

describe('remote Bot kind, snapshot target and dedupe rules (Issue #21)', () => {
  const remoteHomeRow = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: 'remote:agent:remote-a:pane-bot',
    kind: 'bot',
    source: 'terminal',
    state: 'working',
    unread: false,
    title: '远程 Bot 任务',
    subtitle: '远程 remote-a · RemoteAlpha',
    agent: 'claude',
    botName: 'RemoteAlpha',
    workspaceId: 'wt-bot',
    hostLabel: 'remote-a',
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 0,
    target: {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-1',
      environment: 'remote-a',
      environmentId: 'env-a',
      workspaceId: 'wt-bot',
      botId: 'bot-1'
    },
    ...overrides
  })
  const remoteBotItemRow = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: 'bot:item:remote-a:RemoteAlpha:7',
    kind: 'bot',
    source: 'bot_item',
    state: 'blocked',
    unread: false,
    title: '远程 Bot 事项',
    subtitle: '远程 remote-a · Bot · RemoteAlpha · #7',
    agent: 'claude',
    botName: 'RemoteAlpha',
    itemNumber: 7,
    hostLabel: 'remote-a',
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 0,
    target: {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-1',
      environment: 'remote-a',
      environmentId: 'env-a',
      botId: 'bot-1'
    },
    ...overrides
  })
  const remoteBotChatRow = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: 'bot:chat:remote-a:RemoteAlpha:chat-1',
    kind: 'bot',
    source: 'bot_chat',
    state: 'working',
    unread: false,
    title: '远程会话标题',
    subtitle: '远程 remote-a · Bot 会话 · RemoteAlpha',
    agent: 'claude',
    botName: 'RemoteAlpha',
    hostLabel: 'remote-a',
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 0,
    target: {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-1',
      environment: 'remote-a',
      environmentId: 'env-a',
      botId: 'bot-1'
    },
    ...overrides
  })

  it('forces kind bot in snapshots for Bot rows while keeping ordinary agents', () => {
    const home = remoteHomeRow({
      kind: 'agent',
      id: 'remote:agent:remote-a:pane-raw',
      title: '远程 Bot 任务'
    })
    const snapshot = toSnapshotItem(home)
    expect(snapshot.kind).toBe('bot')
    expect(snapshot.botName).toBe('RemoteAlpha')
    expect(snapshot.target).toEqual(home.target)

    expect(toSnapshotItem(remoteBotItemRow({ kind: 'agent' })).kind).toBe('bot')
    expect(toSnapshotItem(remoteBotChatRow({ kind: 'agent' })).kind).toBe('bot')

    const plainAgent: IslandItemView = {
      id: 'agent:ws-1:t1',
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: '普通 Agent',
      agent: 'claude',
      startedAt: clock.t,
      updatedAt: clock.t,
      elapsedMs: 0,
      target: { type: 'terminal', workspaceId: 'ws-1', terminalId: 't1' }
    }
    expect(toSnapshotItem(plainAgent).kind).toBe('agent')
    const botChatWithoutName: IslandItemView = {
      ...plainAgent,
      id: 'agent:ws-1:t2',
      target: { type: 'bot_chat', bot: 'x', chatId: 'c1' }
    }
    expect(toSnapshotItem(botChatWithoutName).kind).toBe('agent')
  })

  it('sanitizes remote bot_chat targets with optional chatId and bounded ids', () => {
    const { chatId: _chatId, ...noChatTarget } = remoteHomeRow().target as Extract<
      IslandItemView['target'],
      { type: 'bot_chat' }
    >
    const noChat = toSnapshotItem(remoteHomeRow({ target: { ...noChatTarget } }))
    expect(noChat.target).toEqual(noChatTarget)

    const longIds = toSnapshotItem(
      remoteHomeRow({
        target: {
          type: 'bot_chat',
          bot: 'RemoteAlpha',
          environment: 'remote-a',
          botId: 'b'.repeat(400),
          environmentId: 'e'.repeat(400),
          workspaceId: 'w'.repeat(700)
        }
      })
    )
    expect(longIds.target).toMatchObject({ type: 'bot_chat', environment: 'remote-a' })
    const target = longIds.target as Extract<IslandItemView['target'], { type: 'bot_chat' }>
    expect(target.chatId).toBeUndefined()
    expect(target.botId?.length).toBeLessThanOrEqual(256)
    expect(target.environmentId?.length).toBeLessThanOrEqual(256)
    expect(target.workspaceId?.length).toBeLessThanOrEqual(512)

    const withControls = toSnapshotItem(
      remoteHomeRow({
        target: {
          type: 'bot_chat',
          bot: 'RemoteAlpha',
          environment: 'remote-a',
          botId: 'bad\u0000id',
          environmentId: 'bad\u0001id',
          workspaceId: 'bad\u0002id'
        }
      })
    )
    expect(withControls.target).toEqual({
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      environment: 'remote-a'
    })

    // Local bot_chat targets still require a chat id.
    const localNoChat: IslandItemView = {
      ...remoteHomeRow(),
      target: { type: 'bot_chat', bot: 'LocalBot', botId: 'bot-l' }
    }
    expect(toSnapshotItem(localNoChat).target).toBeUndefined()
    const localChat: IslandItemView = {
      ...localNoChat,
      target: { type: 'bot_chat', bot: 'LocalBot', chatId: 'chat-l', botId: 'bot-l' }
    }
    expect(toSnapshotItem(localChat).target).toEqual({
      type: 'bot_chat',
      bot: 'LocalBot',
      chatId: 'chat-l',
      botId: 'bot-l'
    })
  })

  it('drops control characters from terminal and workspace snapshot targets while keeping valid ids', () => {
    const base: IslandItemView = {
      id: 'agent:ws-1:t1',
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: '普通 Agent',
      startedAt: clock.t,
      updatedAt: clock.t,
      elapsedMs: 0,
      target: { type: 'terminal', terminalId: 't1' }
    }
    const validTargets: IslandItemView['target'][] = [
      {
        type: 'terminal',
        terminalId: '550e8400-e29b-41d4-a716-446655440000',
        workspaceId: '7c9e6679-7425-40de-944b-e07fc1f90ae7'
      },
      { type: 'terminal', terminalId: 't1' },
      { type: 'workspace', workspaceId: 'ws-1' }
    ]
    for (const target of validTargets) {
      expect(toSnapshotItem({ ...base, target }).target, JSON.stringify(target)).toEqual(target)
    }
    for (const control of ['\u0000', '\n', '\r', '\u2028', '\u2029', '\u001b', '\u007f', '\u0085']) {
      expect(
        toSnapshotItem({ ...base, target: { type: 'terminal', terminalId: `t${control}1` } }).target,
        JSON.stringify(control)
      ).toBeUndefined()
      expect(
        toSnapshotItem({
          ...base,
          target: { type: 'terminal', terminalId: 't1', workspaceId: `ws${control}1` }
        }).target,
        JSON.stringify(control)
      ).toEqual({ type: 'terminal', terminalId: 't1' })
      expect(
        toSnapshotItem({ ...base, target: { type: 'workspace', workspaceId: `ws${control}1` } })
          .target,
        JSON.stringify(control)
      ).toBeUndefined()
    }
  })

  it('keeps the richer remote bot item and hides duplicate home rows except failed ones', () => {
    const rich = remoteBotItemRow()
    const hidden = remoteHomeRow()
    const onlyRich = dedupeBotItems([], [rich], [hidden])
    expect(onlyRich.map((row) => row.id)).toEqual([rich.id])
    expect(onlyRich[0]).toMatchObject({
      source: 'bot_item',
      title: '远程 Bot 事项',
      itemNumber: 7,
      state: 'blocked'
    })

    const failedHome = remoteHomeRow({
      id: 'remote:agent:remote-a:pane-failed',
      state: 'failed',
      unread: true
    })
    const withFailed = dedupeBotItems([], [rich], [failedHome, hidden])
    expect(withFailed.map((row) => row.id).sort()).toEqual([rich.id, failedHome.id].sort())
  })

  it('merges a live remote bot chat into its remote home row and suppresses the bot chat row', () => {
    const home = remoteHomeRow({ agent: undefined, title: '远程 Bot 任务' })
    const merged = dedupeBotItems([], [remoteBotChatRow()], [home])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({
      id: home.id,
      kind: 'bot',
      source: 'terminal',
      botName: 'RemoteAlpha',
      title: '远程会话标题',
      subtitle: '远程 remote-a · Bot 会话 · RemoteAlpha',
      agent: 'claude',
      state: 'working',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-1',
        environment: 'remote-a',
        environmentId: 'env-a',
        workspaceId: 'wt-bot',
        botId: 'bot-1'
      }
    })
    expect(merged.map((row) => row.id)).not.toContain(remoteBotChatRow().id)

    // Placeholder session titles never overwrite the remote task title.
    const placeholder = dedupeBotItems(
      [],
      [remoteBotChatRow({ title: '未命名 Bot 会话' })],
      [remoteHomeRow({ title: '真实远程任务' })]
    )
    expect(placeholder).toHaveLength(1)
    expect(placeholder[0].title).toBe('真实远程任务')
  })

  it('does not cross-dedupe Bots on different remote environments', () => {
    const otherEnvItem = remoteBotItemRow({
      id: 'bot:item:remote-b:RemoteAlpha:7',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-1',
        environment: 'remote-b',
        environmentId: 'env-b',
        botId: 'bot-2'
      }
    })
    const deduped = dedupeBotItems([], [otherEnvItem], [remoteHomeRow()])
    expect(deduped.map((row) => row.id).sort()).toEqual(
      [otherEnvItem.id, remoteHomeRow().id].sort()
    )

    const otherEnvChat = remoteBotChatRow({
      id: 'bot:chat:remote-b:RemoteAlpha:chat-1',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-1',
        environment: 'remote-b',
        environmentId: 'env-b',
        botId: 'bot-2'
      }
    })
    const kept = dedupeBotItems([], [otherEnvChat], [remoteHomeRow()])
    expect(kept.map((row) => row.id).sort()).toEqual([otherEnvChat.id, remoteHomeRow().id].sort())
  })

  it('folds stale read-done remote Bot home history per environment and Bot name', () => {
    const older = remoteHomeRow({
      id: 'remote:agent:remote-a:old',
      state: 'done',
      unread: false,
      updatedAt: clock.t - 3000
    })
    const newer = remoteHomeRow({
      id: 'remote:agent:remote-a:new',
      state: 'done',
      unread: false,
      updatedAt: clock.t - 1000
    })
    const folded = dedupeBotItems([], [], [older, newer])
    expect(folded.map((row) => row.id)).toEqual([newer.id])

    // An active/unread BotTracker row for the same (environment, botName) hides
    // the read history, while failed rows are never hidden.
    const active = remoteBotItemRow({
      state: 'blocked',
      unread: false,
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-9',
        environment: 'remote-a',
        environmentId: 'env-a',
        botId: 'bot-1'
      }
    })
    const failed = remoteHomeRow({
      id: 'remote:agent:remote-a:failed',
      state: 'failed',
      unread: false,
      updatedAt: clock.t - 5000
    })
    const withActive = dedupeBotItems([], [active], [older, newer, failed])
    expect(withActive.map((row) => row.id).sort()).toEqual([active.id, failed.id].sort())

    const unreadHome = remoteHomeRow({
      id: 'remote:agent:remote-a:unread',
      state: 'done',
      unread: true,
      updatedAt: clock.t
    })
    const withUnread = dedupeBotItems([], [], [older, newer, unreadHome])
    expect(withUnread.map((row) => row.id)).toEqual([unreadHome.id])
  })

  it('keeps local history folding keyed by Bot name and does not cross-fold remote history', () => {
    const remoteOlder = remoteHomeRow({
      id: 'remote:agent:remote-a:old',
      state: 'done',
      unread: false,
      updatedAt: clock.t - 3000
    })
    const remoteNewer = remoteHomeRow({
      id: 'remote:agent:remote-a:new',
      state: 'done',
      unread: false,
      updatedAt: clock.t - 1000
    })
    // An active local Bot row with the same Bot name must not hide remote history.
    const localActive = remoteBotItemRow({
      id: 'bot:item:RemoteAlpha:3',
      botName: 'RemoteAlpha',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-local',
        botId: 'bot-local'
      }
    })
    const mixed = dedupeBotItems([], [localActive], [remoteOlder, remoteNewer])
    expect(mixed.map((row) => row.id).sort()).toEqual(
      [localActive.id, remoteNewer.id].sort()
    )

    // An active row on a different remote environment does not hide remote-a history.
    const otherEnvActive = remoteBotItemRow({
      id: 'bot:item:remote-b:RemoteAlpha:9',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-b',
        environment: 'remote-b',
        environmentId: 'env-b',
        botId: 'bot-2'
      }
    })
    const separate = dedupeBotItems([], [otherEnvActive], [remoteOlder, remoteNewer])
    expect(separate.map((row) => row.id).sort()).toEqual(
      [otherEnvActive.id, remoteNewer.id].sort()
    )
  })
})

describe('round 2 remote Bot dedupe across environment spellings (Issue #21)', () => {
  const homeRow = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: 'remote:agent:remote-a:pane-bot',
    kind: 'bot',
    source: 'terminal',
    state: 'working',
    unread: false,
    title: '远程 Bot 任务',
    subtitle: '远程 remote-a · RemoteAlpha',
    agent: 'claude',
    botName: 'RemoteAlpha',
    workspaceId: 'wt-bot',
    hostLabel: 'remote-a',
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 0,
    target: {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-1',
      environment: 'remote-a',
      environmentId: 'env-a',
      workspaceId: 'wt-bot',
      botId: 'bot-1'
    },
    ...overrides
  })

  const botItemRow = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: 'bot:item:runtime:env-a:RemoteAlpha:7',
    kind: 'bot',
    source: 'bot_item',
    state: 'blocked',
    unread: false,
    title: '远程 Bot 事项',
    subtitle: '远程 remote-a · Bot · RemoteAlpha · #7',
    agent: 'claude',
    botName: 'RemoteAlpha',
    itemNumber: 7,
    hostLabel: 'remote-a',
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 0,
    target: {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-1',
      environment: 'runtime:env-a',
      environmentId: 'env-a',
      botId: 'bot-1'
    },
    ...overrides
  })

  const botChatRow = (overrides: Partial<IslandItemView> = {}): IslandItemView => ({
    id: 'bot:chat:runtime:env-a:RemoteAlpha:chat-1',
    kind: 'bot',
    source: 'bot_chat',
    state: 'working',
    unread: false,
    title: '远程会话标题',
    subtitle: '远程 remote-a · Bot 会话 · RemoteAlpha',
    agent: 'claude',
    botName: 'RemoteAlpha',
    hostLabel: 'remote-a',
    startedAt: clock.t - 1000,
    updatedAt: clock.t,
    elapsedMs: 0,
    target: {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-1',
      environment: 'runtime:env-a',
      environmentId: 'env-a',
      botId: 'bot-1'
    },
    ...overrides
  })

  it('dedupes BotTracker runtime:env-a rows with RemoteTracker remote-a rows by environmentId', () => {
    const rich = botItemRow()
    const deduped = dedupeBotItems([], [rich], [homeRow()])
    expect(deduped.map((row) => row.id)).toEqual([rich.id])

    const merged = dedupeBotItems([], [botChatRow()], [homeRow({ agent: undefined })])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({
      id: homeRow().id,
      kind: 'bot',
      botName: 'RemoteAlpha',
      title: '远程会话标题',
      agent: 'claude',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-1',
        environment: 'remote-a',
        environmentId: 'env-a'
      }
    })
    expect(merged.map((row) => row.id)).not.toContain(botChatRow().id)
  })

  it('folds remote history across environment spellings and isolates other environment ids', () => {
    const older = homeRow({
      id: 'remote:agent:remote-a:old',
      state: 'done',
      unread: false,
      updatedAt: clock.t - 3000
    })
    const newer = homeRow({
      id: 'remote:agent:remote-a:new',
      state: 'done',
      unread: false,
      updatedAt: clock.t - 1000
    })
    const active = botItemRow({
      id: 'bot:item:runtime:env-a:RemoteAlpha:9',
      state: 'blocked',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-9',
        environment: 'runtime:env-a',
        environmentId: 'env-a',
        botId: 'bot-1'
      }
    })
    const withActive = dedupeBotItems([], [active], [older, newer])
    expect(withActive.map((row) => row.id)).toEqual([active.id])

    const otherEnvActive = botItemRow({
      id: 'bot:item:runtime:env-b:RemoteAlpha:9',
      state: 'blocked',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-9',
        environment: 'runtime:env-b',
        environmentId: 'env-b',
        botId: 'bot-2'
      }
    })
    const isolated = dedupeBotItems([], [otherEnvActive], [older, newer])
    expect(isolated.map((row) => row.id).sort()).toEqual([otherEnvActive.id, newer.id].sort())
  })

  it('falls back to the raw selector when environmentId is missing', () => {
    const older = homeRow({
      id: 'remote:agent:remote-a:old',
      state: 'done',
      unread: false,
      updatedAt: clock.t - 3000,
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-1',
        environment: 'remote-a',
        botId: 'bot-1'
      }
    })
    const newer = homeRow({
      id: 'remote:agent:remote-a:new',
      state: 'done',
      unread: false,
      updatedAt: clock.t - 1000,
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-1',
        environment: 'remote-a',
        botId: 'bot-1'
      }
    })
    // Different spellings without an environmentId stay separate, so the
    // runtime:env-a active row does not hide remote-a history.
    const otherSpelling = botItemRow({
      id: 'bot:item:runtime:env-a:RemoteAlpha:9',
      state: 'blocked',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-9',
        environment: 'runtime:env-a',
        botId: 'bot-1'
      }
    })
    const folded = dedupeBotItems([], [otherSpelling], [older, newer])
    expect(folded.map((row) => row.id).sort()).toEqual([otherSpelling.id, newer.id].sort())
  })

  it('drops flag-like chat ids in snapshot targets', () => {
    const remote = toSnapshotItem(
      homeRow({
        target: {
          type: 'bot_chat',
          bot: 'RemoteAlpha',
          chatId: '-flag',
          environment: 'remote-a',
          botId: 'bot-1'
        }
      })
    )
    expect(remote.target).toEqual({
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      environment: 'remote-a',
      botId: 'bot-1'
    })
    const local = toSnapshotItem(
      homeRow({
        target: { type: 'bot_chat', bot: 'LocalBot', chatId: '-flag', botId: 'bot-local' }
      })
    )
    expect(local.target).toBeUndefined()
  })
})
// ---------------------------------------------------------------------------
// Remote Bot avatars: auto resolution, console overrides and Bot fallback
// ---------------------------------------------------------------------------

describe('remote Bot avatars, overrides and dedicated fallback', () => {
  const WEBP_A = Buffer.from('RIFF\x10\x00\x00\x00WEBPremote-a', 'latin1')
  const WEBP_B = Buffer.from('RIFF\x10\x00\x00\x00WEBPremote-b', 'latin1')
  const WEBP_URI_A = `data:image/webp;base64,${WEBP_A.toString('base64')}`
  const WEBP_URI_B = `data:image/webp;base64,${WEBP_B.toString('base64')}`
  const REMOTE_KEY = 'bot:bot-remote-alpha'
  const REMOTE_BETA_KEY = 'bot:bot-remote-beta'

  function remoteBot(partial: Partial<BotInfo> = {}): BotInfo {
    return {
      id: 'bot-remote-alpha',
      name: 'RemoteAlpha',
      agent: 'claude',
      paused: false,
      remote: true,
      server: { name: 'server-a', on: 'server-a' },
      ...partial
    }
  }

  function remoteItem(botName: string, number: number, partial: Partial<OrcaCliItem> = {}): OrcaCliItem {
    return {
      uid: `uid-${botName}-${number}`,
      number,
      owner: { name: botName },
      title: `远程任务 ${number}`,
      description: null,
      status: 'in_progress',
      rawStatus: 'in_progress',
      chat: { id: `chat-${number}`, title: `会话 ${number}` },
      question: null,
      createdAt: clock.t - 60_000,
      updatedAt: clock.t - 10_000,
      ...partial
    }
  }

  async function writeMascotAssets(): Promise<string> {
    const dir = path.join(tempRoot, 'remote-assets')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'A1-alpha.webp'), WEBP_A)
    await writeFile(path.join(dir, 'B2-beta.webp'), WEBP_B)
    return dir
  }

  function installSettingsHost(mock: MockOrca): void {
    mock.host.on('settings.set', (params) => {
      const record = params as { key?: string; value?: unknown }
      if (record.key) mock.settingsStore[record.key] = record.value as JsonValue
      return { ok: true }
    })
  }

  function readySpawn() {
    return createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
  }

  function allLines(child: FakeChildType): Array<Record<string, unknown>> {
    return child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
  }

  function panelPosts(mock: MockOrca): IslandStateView[] {
    return mock.posts
      .filter((post) => post.event === PANEL_STATE_EVENT)
      .map((post) => post.payload as IslandStateView)
  }

  afterEach(() => {
    resetAvailableMascotsCache()
  })

  it('sanitizes persisted overrides: caps at 64, drops invalid keys/avatars/colors and corrupt JSON', () => {
    const raw = {
      [REMOTE_KEY]: { avatar: 'mascot:A1', avatarColor: '#AaBbCc' },
      'remote:server-a:RemoteBeta': { avatar: 'mascot:B2', avatarColor: null },
      'bad key': { avatar: 'mascot:A1' },
      'bad\nkey': { avatar: 'mascot:A1' },
      '../escape': { avatar: 'mascot:A1' },
      '<script>': { avatar: 'mascot:A1' },
      ['x'.repeat(257)]: { avatar: 'mascot:A1' },
      'bad-avatar-url': { avatar: 'https://example.invalid/a.webp' },
      'bad-avatar-emoji': { avatar: '🦄' },
      'bad-mascot': { avatar: 'mascot:bad id' },
      'bad-color': { avatar: 'mascot:A1', avatarColor: 'red' },
      'short-color': { avatar: 'mascot:A1', avatarColor: '#123' },
      'not-object': 'mascot:A1',
      arrayEntry: []
    }
    expect(sanitizeRemoteBotAvatars(raw)).toEqual({
      [REMOTE_KEY]: { avatar: 'mascot:A1', avatarColor: '#AaBbCc' },
      'remote:server-a:RemoteBeta': { avatar: 'mascot:B2' }
    })
    expect(sanitizeRemoteBotAvatars(JSON.stringify({ [REMOTE_KEY]: { avatar: 'mascot:A1' } }))).toEqual({
      [REMOTE_KEY]: { avatar: 'mascot:A1' }
    })
    for (const bad of ['{not json', 'null', '[]', '42', null, undefined, [], 42]) {
      expect(sanitizeRemoteBotAvatars(bad)).toEqual({})
    }
    expect(sanitizeRemoteBotAvatars('x'.repeat(200_000))).toEqual({})

    const many: Record<string, { avatar: string }> = {}
    for (let i = 0; i < MAX_REMOTE_BOT_AVATAR_OVERRIDES + 6; i += 1) {
      many[`bot:bot-${String(i).padStart(3, '0')}`] = { avatar: 'mascot:A1' }
    }
    const capped = sanitizeRemoteBotAvatars(many)
    expect(Object.keys(capped)).toHaveLength(MAX_REMOTE_BOT_AVATAR_OVERRIDES)
    expect(Object.keys(capped).every((key) => isValidRemoteBotAvatarKey(key))).toBe(true)
  })

  it('builds stable remote keys and classifies remote Bot rows', () => {
    expect(
      makeRemoteBotKey({ botId: 'bot-1', selector: 'server-a', name: 'RemoteAlpha' })
    ).toBe('bot:bot-1')
    expect(makeRemoteBotKey({ selector: 'server-a', name: 'RemoteAlpha' })).toBe(
      'remote:server-a:RemoteAlpha'
    )
    expect(makeRemoteBotKey({ hostLabel: 'server-a', name: 'RemoteAlpha' })).toBe(
      'remote:server-a:RemoteAlpha'
    )
    expect(makeRemoteBotKey({ name: 'Remote Alpha!' })).toBe('remote:Remote_Alpha')
    expect(makeRemoteBotKey({ itemId: 'remote:bot:x' })).toBe('remote:remote:bot:x')
    const long = makeRemoteBotKey({ name: 'A'.repeat(400) })
    expect(long.length).toBeLessThanOrEqual(256)
    expect(isValidRemoteBotAvatarKey(long)).toBe(true)
    expect(isValidRemoteBotAvatarKey('bad key')).toBe(false)
    expect(isValidRemoteBotAvatarKey('../x')).toBe(false)
    expect(isValidRemoteBotAvatarKey('x'.repeat(257))).toBe(false)
    expect(isValidRemoteBotAvatarKey('__proto__')).toBe(false)

    const base: IslandItemView = {
      id: 'bot:item:server-a:RemoteAlpha:1',
      kind: 'bot',
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: 'Task',
      botName: 'RemoteAlpha',
      botId: 'bot-remote-alpha',
      hostLabel: 'server-a',
      startedAt: 1,
      updatedAt: 2,
      elapsedMs: 0,
      target: { type: 'bot_chat', bot: 'RemoteAlpha', chatId: 'chat-1', environment: 'server-a' }
    }
    expect(isRemoteBotItem(base)).toBe(true)
    expect(
      isRemoteBotItem({ ...base, id: 'bot:item:LocalBot:1', botId: undefined, hostLabel: undefined, target: undefined })
    ).toBe(false)
    // A local Bot name containing ':' is not treated as remote without
    // explicit remote evidence (hostLabel, target.environment or remote: id).
    expect(
      isRemoteBotItem({
        ...base,
        id: 'bot:item:Ops:Prod:12',
        botId: undefined,
        hostLabel: undefined,
        target: undefined
      })
    ).toBe(false)
    expect(isRemoteBotItem({ ...base, hostLabel: undefined, target: undefined })).toBe(false)
    expect(
      isRemoteBotItem({ ...base, id: 'remote:bot:server-a:RemoteAlpha', hostLabel: undefined, target: undefined })
    ).toBe(true)
    expect(
      isRemoteBotItem({
        ...base,
        id: 'bot:home:server-a:RemoteAlpha',
        hostLabel: undefined,
        target: undefined
      })
    ).toBe(false)
    expect(
      isRemoteBotItem({
        ...base,
        id: 'remote:bot:server-a:RemoteAlpha',
        hostLabel: 'server-a',
        target: undefined
      })
    ).toBe(true)
    expect(
      isRemoteBotItem({
        ...base,
        id: 'local-style-id',
        hostLabel: undefined,
        target: { type: 'bot_chat', bot: 'RemoteAlpha', chatId: 'chat-1', environment: 'server-a' }
      })
    ).toBe(true)
    const described = describeRemoteBotItem(base)
    expect(described).toMatchObject({
      key: REMOTE_KEY,
      botId: 'bot-remote-alpha',
      name: 'RemoteAlpha',
      serverName: 'server-a',
      selector: 'server-a'
    })
    expect(describeRemoteBotItem({ ...base, botId: undefined }).key).toBe(
      'remote:server-a:RemoteAlpha'
    )
    expect(
      describeRemoteBotItem({
        ...base,
        botId: undefined,
        target: undefined
      }).key
    ).toBe('remote:server-a:RemoteAlpha')
    expect(
      describeRemoteBotItem({
        ...base,
        id: 'remote:bot:server-a:RemoteHome',
        botId: undefined,
        hostLabel: undefined,
        target: undefined,
        botName: 'RemoteHome'
      }).key
    ).toBe('remote:server-a:RemoteHome')
    expect(
      describeRemoteBotItem({
        ...base,
        id: 'bot:home:server-a:RemoteHome',
        botId: undefined,
        hostLabel: undefined,
        target: undefined,
        botName: 'RemoteHome'
      }).key
    ).toBe('remote:server-a:RemoteHome')
    expect(
      describeRemoteBotItem({
        ...base,
        id: 'remote:home-x',
        botId: undefined,
        hostLabel: '远程 server-a',
        target: undefined,
        botName: 'RemoteHome'
      }).key
    ).toBe('remote:server-a:RemoteHome')
    // PR #23 botHome rows may carry botId on the bot_chat target instead of
    // on the item itself.
    const targetBotRow = (botId: unknown) =>
      ({
        ...base,
        botId: undefined,
        target: {
          type: 'bot_chat',
          bot: 'RemoteAlpha',
          chatId: 'chat-1',
          environment: 'server-a',
          botId
        } as unknown as IslandItemView['target']
      })
    expect(describeRemoteBotItem(targetBotRow('  bot-remote-alpha  '))).toMatchObject({
      key: REMOTE_KEY,
      botId: 'bot-remote-alpha'
    })
    for (const bad of ['', '   ', 'bot-remote-alpha\u0000', 'bot\nid', 42, null, {}]) {
      const describedBad = describeRemoteBotItem(targetBotRow(bad))
      expect(describedBad.key, JSON.stringify(bad)).toBe('remote:server-a:RemoteAlpha')
      expect(describedBad.botId, JSON.stringify(bad)).toBeUndefined()
    }
    // An explicit item.botId still takes precedence over target.botId.
    expect(
      describeRemoteBotItem({
        ...targetBotRow('bot-from-target'),
        botId: 'bot-from-item'
      })
    ).toMatchObject({ key: 'bot:bot-from-item', botId: 'bot-from-item' })
    const longTarget = describeRemoteBotItem(targetBotRow('b'.repeat(300)))
    expect(longTarget.botId?.length).toBe(256)
    expect(longTarget.key.length).toBeLessThanOrEqual(256)
    expect(longTarget.key.startsWith('bot:')).toBe(true)
  })

  it('never assigns Coding Agent brand marks to Bot rows through withBrandAvatarFallback', () => {
    const bot = {
      id: 'bot:item:server-a:RemoteAlpha:1',
      kind: 'bot' as const,
      source: 'bot_item' as const,
      state: 'working' as const,
      unread: false,
      title: 'Task',
      agent: 'antigravity',
      botName: 'RemoteAlpha',
      startedAt: 1,
      updatedAt: 2,
      elapsedMs: 0
    }
    expect(withBrandAvatarFallback(bot)).toBe(bot)
    expect(withBrandAvatarFallback(bot).avatarKey).toBeUndefined()
    const localBot = { ...bot, id: 'bot:item:LocalBot:1', hostLabel: undefined }
    expect(withBrandAvatarFallback(localBot).avatarKey).toBeUndefined()
    const agent = { ...bot, id: 'agent:w:t', kind: 'agent' as const, source: 'terminal' as const }
    expect(withBrandAvatarFallback(agent)).toMatchObject({ avatarKey: 'brand:antigravity' })
  })

  it('resolves auto avatars, manual overrides and fallback for botItems and remoteItems', async () => {
    const assetsDir = await writeMascotAssets()
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({
      bots: [
        remoteBot(),
        remoteBot({
          id: 'bot-remote-beta',
          name: 'RemoteBeta',
          server: { name: 'server-a', on: 'server-a' },
          avatar: '🦄'
        }),
        remoteBot({
          id: 'bot-remote-gamma',
          name: 'RemoteGamma',
          server: { name: 'server-a', on: 'server-a' },
          agent: 'antigravity'
        }),
        remoteBot({
          id: 'bot-remote-delta',
          name: 'RemoteDelta',
          server: { name: 'server-a', on: 'server-a' },
          avatar: 'https://example.invalid/a.webp'
        })
      ],
      items: (botName) => [remoteItem(botName, 1)],
      chats: () => []
    })
    cli.state.bots[0] = { ...cli.state.bots[0], avatar: 'mascot:A1', avatarColor: '#aabbcc' }
    const runtime = await boot(mock, cli, {
      skipSnapshot: true,
      avatarAssetsDir: assetsDir
    })
    await waitFor(() => runtime.getState().items.filter((item) => item.kind === 'bot').length === 4)
    const state = runtime.getState()
    const byId = new Map(state.items.map((item) => [item.id, item]))

    // Auto mascot spec resolves to a local WebP + background.
    const alpha = byId.get('bot:item:server-a:RemoteAlpha:1')!
    expect(alpha).toMatchObject({
      kind: 'bot',
      botId: 'bot-remote-alpha',
      avatarKey: 'mascot:A1',
      avatarBg: '#aabbcc'
    })
    // Auto emoji spec becomes avatarEmoji with no raster key.
    const beta = byId.get('bot:item:server-a:RemoteBeta:1')!
    expect(beta).toMatchObject({ kind: 'bot', avatarEmoji: '🦄' })
    expect(beta.avatarKey).toBeUndefined()
    // Missing/invalid auto specs and known agents never receive brand marks.
    for (const name of ['RemoteGamma', 'RemoteDelta']) {
      const row = byId.get(`bot:item:server-a:${name}:1`)!
      expect(row.kind).toBe('bot')
      expect(row.avatarKey, name).toBeUndefined()
      expect(row.avatarEmoji, name).toBeUndefined()
    }
    expect(state.avatars).toEqual({ 'mascot:A1': WEBP_URI_A })
    expect(state.availableMascots?.map((mascot) => mascot.key)).toEqual(['mascot:A1', 'mascot:B2'])
    const summaries = new Map((state.remoteBots ?? []).map((bot) => [bot.key, bot]))
    expect(summaries.get(REMOTE_KEY)).toMatchObject({
      key: REMOTE_KEY,
      botId: 'bot-remote-alpha',
      name: 'RemoteAlpha',
      serverName: 'server-a',
      selector: 'server-a',
      autoAvatar: 'mascot:A1',
      autoAvatarColor: '#aabbcc',
      effectiveAvatarKey: 'mascot:A1',
      effectiveAvatarBg: '#aabbcc',
      hasOverride: false
    })
    expect(summaries.get(REMOTE_BETA_KEY)).toMatchObject({
      autoAvatar: '🦄',
      effectiveAvatarEmoji: '🦄',
      hasOverride: false
    })
    expect(summaries.get(REMOTE_BETA_KEY)?.effectiveAvatarKey).toBeUndefined()
    expect(summaries.get('bot:bot-remote-gamma')).toMatchObject({ hasOverride: false })
    expect(summaries.get('bot:bot-remote-gamma')?.effectiveAvatarKey).toBeUndefined()

    // Manual override beats auto resolution and only referenced mascots are sent.
    const overridden = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: 'mascot:B2',
      avatarColor: '#112233'
    })) as IslandActionResult
    expect(overridden.ok).toBe(true)
    expect(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY]).toEqual({
      [REMOTE_KEY]: { avatar: 'mascot:B2', avatarColor: '#112233' }
    })
    const afterOverride = runtime.getState()
    expect(afterOverride.items.find((item) => item.id === 'bot:item:server-a:RemoteAlpha:1')).toMatchObject({
      avatarKey: 'mascot:B2',
      avatarBg: '#112233'
    })
    expect(afterOverride.avatars).toEqual({ 'mascot:B2': WEBP_URI_B })
    expect(afterOverride.remoteBots?.find((bot) => bot.key === REMOTE_KEY)).toMatchObject({
      autoAvatar: 'mascot:A1',
      autoAvatarColor: '#aabbcc',
      effectiveAvatarKey: 'mascot:B2',
      effectiveAvatarBg: '#112233',
      hasOverride: true
    })
    expect(overridden.state.remoteBots?.find((bot) => bot.key === REMOTE_KEY)?.hasOverride).toBe(true)
    expect(panelPosts(mock).at(-1)?.remoteBots?.find((bot) => bot.key === REMOTE_KEY)?.hasOverride).toBe(true)
    // Helper-facing avatars only ever include referenced keys.
    expect(Object.keys(overridden.state.avatars ?? {})).toEqual(['mascot:B2'])

    // An override whose local mascot is missing still wins over auto and falls
    // back cleanly to the dedicated Bot glyph.
    const missing = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: 'mascot:Z9'
    })) as IslandActionResult
    expect(missing.ok).toBe(true)
    const afterMissing = missing.state
    expect(afterMissing.items.find((item) => item.id === 'bot:item:server-a:RemoteAlpha:1')?.avatarKey).toBeUndefined()
    expect(afterMissing.items.find((item) => item.id === 'bot:item:server-a:RemoteAlpha:1')?.avatarEmoji).toBeUndefined()
    expect(afterMissing.avatars).toEqual({})
    expect(afterMissing.remoteBots?.find((bot) => bot.key === REMOTE_KEY)).toMatchObject({
      hasOverride: true,
      autoAvatar: 'mascot:A1'
    })
    expect(afterMissing.remoteBots?.find((bot) => bot.key === REMOTE_KEY)?.effectiveAvatarKey).toBeUndefined()

    // reset removes the override and restores the auto avatar.
    const reset = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: null
    })) as IslandActionResult
    expect(reset.ok).toBe(true)
    expect(reset.state.items.find((item) => item.id === 'bot:item:server-a:RemoteAlpha:1')).toMatchObject({
      avatarKey: 'mascot:A1',
      avatarBg: '#aabbcc'
    })
    expect(reset.state.remoteBots?.find((bot) => bot.key === REMOTE_KEY)).toMatchObject({
      hasOverride: false,
      effectiveAvatarKey: 'mascot:A1'
    })
    expect(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY]).toEqual({})
    expect(reset.state.avatars).toEqual({ 'mascot:A1': WEBP_URI_A })
  })

  it('applies the same priority to remoteTracker bot rows (botHome) including meta matching', async () => {
    const assetsDir = await writeMascotAssets()
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({
      bots: [
        remoteBot({
          id: 'bot-remote-home',
          name: 'RemoteHome',
          avatar: 'mascot:A1',
          avatarColor: '#112233'
        }),
        remoteBot({
          id: 'bot-remote-noid',
          name: 'RemoteNoId',
          avatar: 'mascot:B2'
        })
      ],
      items: () => [],
      chats: () => []
    })
    const runtime = await boot(mock, cli, {
      skipSnapshot: true,
      avatarAssetsDir: assetsDir
    })
    await waitFor(() => runtime.getState().remoteBots?.length === 2)
    const homeRow: IslandItemView = {
      id: 'remote:bot:server-a:RemoteHome',
      kind: 'bot',
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: 'Home 任务',
      subtitle: '远程 server-a · Bot',
      hostLabel: 'server-a',
      botName: 'RemoteHome',
      botId: 'bot-remote-home',
      startedAt: clock.t,
      updatedAt: clock.t,
      elapsedMs: 0,
      target: { type: 'bot_chat', bot: 'RemoteHome', chatId: 'home', environment: 'server-a' }
    }
    const noIdRow: IslandItemView = {
      ...homeRow,
      id: 'remote:bot:server-a:RemoteNoId',
      botName: 'RemoteNoId',
      botId: undefined,
      title: 'NoId 任务'
    }
    const unknownRow: IslandItemView = {
      ...homeRow,
      id: 'remote:bot:server-a:RemoteUnknown',
      botName: 'RemoteUnknown',
      botId: undefined,
      title: 'Unknown 任务'
    }
    const tracker = (runtime as unknown as {
      remoteTracker: { getEntries: () => IslandItemView[] }
    }).remoteTracker
    tracker.getEntries = () => [homeRow, noIdRow, unknownRow]
    const state = runtime.getState()
    const byId = new Map(state.items.map((item) => [item.id, item]))
    expect(byId.get(homeRow.id)).toMatchObject({
      avatarKey: 'mascot:A1',
      avatarBg: '#112233'
    })
    expect(byId.get(noIdRow.id)).toMatchObject({ avatarKey: 'mascot:B2' })
    expect(byId.get(unknownRow.id)?.avatarKey).toBeUndefined()
    expect(byId.get(unknownRow.id)?.avatarEmoji).toBeUndefined()
    const summaries = new Map((state.remoteBots ?? []).map((bot) => [bot.key, bot]))
    expect(summaries.get('bot:bot-remote-home')).toMatchObject({
      effectiveAvatarKey: 'mascot:A1',
      hasOverride: false
    })
    // A botHome row without botId matches its discovered meta by server/name.
    expect(summaries.get('bot:bot-remote-noid')).toMatchObject({
      name: 'RemoteNoId',
      effectiveAvatarKey: 'mascot:B2',
      hasOverride: false
    })
    // Unknown remote rows still get a deterministic selector/name key.
    expect(summaries.get('remote:server-a:RemoteUnknown')).toMatchObject({
      name: 'RemoteUnknown',
      serverName: 'server-a',
      selector: 'server-a',
      hasOverride: false
    })

    const overrideKey = 'remote:server-a:RemoteUnknown'
    const result = (await mock.request('island.remoteBotAvatar.set', {
      key: overrideKey,
      avatar: 'mascot:B2',
      avatarColor: '#f4c4cf'
    })) as IslandActionResult
    expect(result.ok).toBe(true)
    const updated = runtime.getState()
    expect(updated.items.find((item) => item.id === unknownRow.id)).toMatchObject({
      avatarKey: 'mascot:B2',
      avatarBg: '#f4c4cf'
    })
    expect(updated.avatars).toEqual({
      'mascot:A1': WEBP_URI_A,
      'mascot:B2': WEBP_URI_B
    })
    expect(updated.remoteBots?.find((bot) => bot.key === overrideKey)).toMatchObject({
      hasOverride: true,
      effectiveAvatarBg: '#f4c4cf'
    })
  })

  it('reads optional target.botId for override lookup and meta matching before discovery', async () => {
    const assetsDir = await writeMascotAssets()
    const mock = createMockOrca({
      storage: {
        [REMOTE_BOT_AVATARS_STORAGE_KEY]: {
          'bot:bot-remote-alpha': { avatar: 'mascot:B2', avatarColor: '#112233' }
        }
      }
    })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({ bots: [], items: () => [], chats: () => [] })
    const runtime = await boot(mock, cli, {
      skipSnapshot: true,
      avatarAssetsDir: assetsDir
    })
    const botTracker = (runtime as unknown as {
      botTracker: { pollNow: () => Promise<void>; getRemoteBots: () => unknown[] }
    }).botTracker
    await botTracker.pollNow()
    expect(botTracker.getRemoteBots()).toEqual([])
    expect(runtime.getState().remoteBots).toEqual([])

    const remoteTracker = (runtime as unknown as {
      remoteTracker: { getEntries: () => IslandItemView[] }
    }).remoteTracker
    const baseRow: IslandItemView = {
      id: 'remote:bot:server-a:RemoteAlpha',
      kind: 'bot',
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: 'Home 任务',
      subtitle: '远程 server-a · Bot',
      hostLabel: 'server-a',
      botName: 'RemoteAlpha',
      startedAt: clock.t,
      updatedAt: clock.t,
      elapsedMs: 0
    }
    const targetRow: IslandItemView = {
      ...baseRow,
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        chatId: 'chat-home-1',
        environment: 'server-a',
        botId: 'bot-remote-alpha'
      } as unknown as IslandItemView['target']
    }
    remoteTracker.getEntries = () => [targetRow]
    const beforeDiscovery = runtime.getState()
    expect(botTracker.getRemoteBots()).toEqual([])
    expect(beforeDiscovery.items.find((item) => item.id === targetRow.id)).toMatchObject({
      kind: 'bot',
      avatarKey: 'mascot:B2',
      avatarBg: '#112233'
    })
    expect(beforeDiscovery.remoteBots).toEqual([
      expect.objectContaining({
        key: 'bot:bot-remote-alpha',
        botId: 'bot-remote-alpha',
        name: 'RemoteAlpha',
        serverName: 'server-a',
        selector: 'server-a',
        effectiveAvatarKey: 'mascot:B2',
        effectiveAvatarBg: '#112233',
        hasOverride: true
      })
    ])
    expect(beforeDiscovery.avatars).toEqual({ 'mascot:B2': WEBP_URI_B })

    // Once BotTracker discovers matching metadata, target.botId (with no
    // item.botId) selects the meta's auto avatar fields by id.
    cli.state.bots = [
      remoteBot({
        id: 'bot-remote-meta',
        name: 'RemoteMeta',
        avatar: 'mascot:A1',
        avatarColor: '#aabbcc'
      })
    ]
    await botTracker.pollNow()
    expect(botTracker.getRemoteBots()).toHaveLength(1)
    const metaRow: IslandItemView = {
      ...baseRow,
      id: 'remote:bot:server-a:RemoteMeta',
      title: 'Meta Home',
      botName: 'RemoteMeta',
      target: {
        type: 'bot_chat',
        bot: 'RemoteMeta',
        chatId: 'chat-home-2',
        environment: 'server-a',
        botId: 'bot-remote-meta'
      } as unknown as IslandItemView['target']
    }
    remoteTracker.getEntries = () => [metaRow]
    const withMeta = runtime.getState()
    expect(withMeta.items.find((item) => item.id === metaRow.id)).toMatchObject({
      kind: 'bot',
      avatarKey: 'mascot:A1',
      avatarBg: '#aabbcc'
    })
    expect(withMeta.remoteBots?.find((bot) => bot.key === 'bot:bot-remote-meta')).toMatchObject({
      key: 'bot:bot-remote-meta',
      botId: 'bot-remote-meta',
      name: 'RemoteMeta',
      autoAvatar: 'mascot:A1',
      autoAvatarColor: '#aabbcc',
      effectiveAvatarKey: 'mascot:A1',
      effectiveAvatarBg: '#aabbcc',
      hasOverride: false
    })
    expect(withMeta.avatars).toEqual({ 'mascot:A1': WEBP_URI_A })
  })

  it('validates island.remoteBotAvatar.set strictly without writing storage on error', async () => {
    const assetsDir = await writeMascotAssets()
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({
      bots: [remoteBot({ avatar: 'mascot:A1' })],
      items: (botName) => [remoteItem(botName, 1)],
      chats: () => []
    })
    const runtime = await boot(mock, cli, { skipSnapshot: true, avatarAssetsDir: assetsDir })
    await waitFor(() => runtime.getState().items.some((item) => item.kind === 'bot'))
    const postsBefore = panelPosts(mock).length

    const invalidInputs: unknown[] = [
      null,
      'text',
      [],
      {},
      { key: 'bad key', avatar: 'mascot:A1' },
      { key: '../escape', avatar: 'mascot:A1' },
      { key: 'x'.repeat(257), avatar: 'mascot:A1' },
      { key: '__proto__', avatar: 'mascot:A1' },
      { key: REMOTE_KEY },
      { key: REMOTE_KEY, avatar: undefined },
      { key: REMOTE_KEY, avatar: '🦄' },
      { key: REMOTE_KEY, avatar: 'https://example.invalid/a.webp' },
      { key: REMOTE_KEY, avatar: 'mascot:bad id' },
      { key: REMOTE_KEY, avatar: 'mascot:A1', avatarColor: 'red' },
      { key: REMOTE_KEY, avatar: 'mascot:A1', avatarColor: '#12345' },
      { key: REMOTE_KEY, avatar: 'mascot:A1', avatarColor: 42 },
      { key: REMOTE_KEY, avatar: null, avatarColor: 'red' }
    ]
    for (const input of invalidInputs) {
      const result = (await mock.request('island.remoteBotAvatar.set', input)) as IslandActionResult
      expect(result.ok, JSON.stringify(input)).toBe(false)
      expect(typeof result.error, JSON.stringify(input)).toBe('string')
      expect((result.error ?? '').length).toBeGreaterThan(0)
      expect(result.state).toBeDefined()
    }
    expect(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY]).toBeUndefined()
    expect(panelPosts(mock).length).toBe(postsBefore)

    // Valid override without a colour stores only the avatar (default bg applies).
    const stored = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: 'mascot:B2'
    })) as IslandActionResult
    expect(stored.ok).toBe(true)
    expect(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY]).toEqual({
      [REMOTE_KEY]: { avatar: 'mascot:B2' }
    })
    expect(stored.state.items.find((item) => item.id === 'bot:item:server-a:RemoteAlpha:1')).toMatchObject({
      avatarKey: 'mascot:B2',
      avatarBg: DEFAULT_MASCOT_BG
    })
    expect(panelPosts(mock).length).toBeGreaterThan(postsBefore)

    // Updating the existing key and removing it are both allowed.
    const updated = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: 'mascot:A1',
      avatarColor: '#aabbcc'
    })) as IslandActionResult
    expect(updated.ok).toBe(true)
    expect(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY]).toEqual({
      [REMOTE_KEY]: { avatar: 'mascot:A1', avatarColor: '#aabbcc' }
    })
    const reset = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: null
    })) as IslandActionResult
    expect(reset.ok).toBe(true)
    expect(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY]).toEqual({})
    const resetAgain = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: null
    })) as IslandActionResult
    expect(resetAgain.ok).toBe(true)
  })

  it('loads sanitized overrides from storage, enforces the 64 cap on new keys, and keeps the panel signature stable', async () => {
    const assetsDir = await writeMascotAssets()
    const seeded: Record<string, { avatar: string; avatarColor?: string }> = {}
    for (let i = 0; i < MAX_REMOTE_BOT_AVATAR_OVERRIDES; i += 1) {
      seeded[`bot:seed-${String(i).padStart(2, '0')}`] = { avatar: 'mascot:A1' }
    }
    seeded['bad key'] = { avatar: 'mascot:A1' }
    seeded[REMOTE_KEY] = { avatar: 'mascot:B2', avatarColor: '#112233' }
    const mock = createMockOrca({ storage: { [REMOTE_BOT_AVATARS_STORAGE_KEY]: seeded } })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({
      bots: [remoteBot({ avatar: 'mascot:A1' })],
      items: (botName) => [remoteItem(botName, 1)],
      chats: () => []
    })
    const runtime = await boot(mock, cli, { skipSnapshot: true, avatarAssetsDir: assetsDir })
    await waitFor(() => runtime.getState().items.some((item) => item.kind === 'bot'))
    const state = runtime.getState()
    expect(state.items.find((item) => item.id === 'bot:item:server-a:RemoteAlpha:1')).toMatchObject({
      avatarKey: 'mascot:B2',
      avatarBg: '#112233'
    })

    // Cap applies to new keys; updating an existing override still succeeds.
    const seededSnapshot = JSON.stringify(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY])
    const rejected = (await mock.request('island.remoteBotAvatar.set', {
      key: 'bot:new-overflow',
      avatar: 'mascot:A1'
    })) as IslandActionResult
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toContain('64')
    expect(JSON.stringify(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY])).toBe(seededSnapshot)
    const updated = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: 'mascot:A1'
    })) as IslandActionResult
    expect(updated.ok).toBe(true)
    expect(Object.keys(mock.storageStore[REMOTE_BOT_AVATARS_STORAGE_KEY] as object)).toHaveLength(64)

    // panelStateSignature is sensitive to remote bot avatar changes but not clocks.
    const base = panelStateSignature(state)
    expect(panelStateSignature({ ...state, generatedAt: state.generatedAt + 5000 })).toBe(base)
    expect(
      panelStateSignature({
        ...state,
        remoteBots: (state.remoteBots ?? []).map((bot) =>
          bot.key === REMOTE_KEY ? { ...bot, effectiveAvatarKey: 'mascot:A1' } : bot
        )
      })
    ).not.toBe(base)
    expect(
      panelStateSignature({
        ...state,
        remoteBots: (state.remoteBots ?? []).map((bot) =>
          bot.key === REMOTE_KEY ? { ...bot, hasOverride: !bot.hasOverride } : bot
        )
      })
    ).not.toBe(base)
    expect(
      panelStateSignature({
        ...state,
        availableMascots: [
          ...(state.availableMascots ?? []),
          { id: 'C3', key: 'mascot:C3', dataUri: WEBP_URI_A }
        ]
      })
    ).not.toBe(base)
  })

  it('pushes updated avatars to the helper and keeps panel-only metadata out of helper snapshots', async () => {
    const assetsDir = await writeMascotAssets()
    const helperFile = path.join(tempRoot, 'remote-helper.exe')
    await writeFile(helperFile, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(helperFile, 0o755)
    const mock = createMockOrca({
      settings: { helperBinaryPath: helperFile },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    installSettingsHost(mock)
    const cli = createFakeCli({
      bots: [remoteBot({ avatar: 'mascot:A1', avatarColor: '#aabbcc' })],
      items: (botName) => [remoteItem(botName, 1)],
      chats: () => []
    })
    const spawn = readySpawn()
    const runtime = await boot(mock, cli, {
      skipSnapshot: true,
      avatarAssetsDir: assetsDir,
      spawn: spawn.spawn
    })
    await waitFor(() => runtime.getState().items.some((item) => item.kind === 'bot'))
    await waitFor(() => runtime.getState().helper.running)
    const child = spawn.records[0].child
    await waitFor(() =>
      allLines(child)
        .filter((msg) => msg.type === 'snapshot')
        .some((msg) => {
          const items = msg.items as IslandItemView[] | undefined
          return Array.isArray(items) && items.some((item) => item.avatarKey === 'mascot:A1')
        })
    )
    const initialLines = allLines(child)
    for (const line of initialLines) {
      const text = JSON.stringify(line)
      expect(text).not.toContain('remoteBots')
      expect(text).not.toContain('availableMascots')
      expect(text).not.toContain('autoAvatar')
    }
    const initialSnapshot = initialLines
      .filter((msg) => msg.type === 'snapshot')
      .at(-1) as { items?: IslandItemView[] }
    expect(initialSnapshot.items?.find((item) => item.kind === 'bot')).toMatchObject({
      avatarKey: 'mascot:A1',
      avatarBg: '#aabbcc'
    })
    expect(initialSnapshot.items?.find((item) => item.kind === 'bot')?.botId).toBeUndefined()
    const initialAvatars = initialLines.filter((msg) => msg.type === 'avatar')
    expect(initialAvatars).toContainEqual({ type: 'avatar', key: 'mascot:A1', dataUri: WEBP_URI_A })

    const result = (await mock.request('island.remoteBotAvatar.set', {
      key: REMOTE_KEY,
      avatar: 'mascot:B2',
      avatarColor: '#112233'
    })) as IslandActionResult
    expect(result.ok).toBe(true)
    await waitFor(() =>
      allLines(child).some(
        (msg) => msg.type === 'avatar' && msg.key === 'mascot:B2' && msg.dataUri === WEBP_URI_B
      )
    )
    await waitFor(() =>
      allLines(child)
        .filter((msg) => msg.type === 'snapshot')
        .some((msg) => {
          const items = msg.items as IslandItemView[] | undefined
          return Array.isArray(items) && items.some((item) => item.avatarKey === 'mascot:B2')
        })
    )
    for (const line of allLines(child)) {
      const text = JSON.stringify(line)
      expect(text).not.toContain('remoteBots')
      expect(text).not.toContain('availableMascots')
    }
    const latestAvatarKeys = allLines(child)
      .filter((msg) => msg.type === 'avatar')
      .map((msg) => msg.key)
    expect(latestAvatarKeys).toEqual(['mascot:A1', 'mascot:B2'])
  })

  it('posts a budget-trimmed panel payload while helper and getState keep full avatars', async () => {
    const assetsDir = await writeMascotAssets()
    const helperFile = path.join(tempRoot, 'trim-helper.exe')
    await writeFile(helperFile, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(helperFile, 0o755)
    const mock = createMockOrca({
      settings: { helperBinaryPath: helperFile },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    installSettingsHost(mock)
    const cli = createFakeCli({
      bots: [remoteBot({ avatar: 'mascot:A1', avatarColor: '#aabbcc' })],
      items: (botName) => [remoteItem(botName, 1)],
      chats: () => []
    })
    const spawn = readySpawn()
    const runtime = await boot(mock, cli, {
      skipSnapshot: true,
      avatarAssetsDir: assetsDir,
      spawn: spawn.spawn
    })
    await waitFor(() => runtime.getState().items.some((item) => item.kind === 'bot'))
    await waitFor(() => runtime.getState().helper.running)
    await waitFor(() => mock.posts.some((post) => post.event === PANEL_STATE_EVENT))

    const full = runtime.getState()
    expect(full.availableMascots?.map((mascot) => mascot.key)).toEqual(['mascot:A1', 'mascot:B2'])
    expect(full.avatars).toEqual({ 'mascot:A1': WEBP_URI_A })

    const posts = panelPosts(mock)
    expect(posts.length).toBeGreaterThan(0)
    expect(posts.every((post) => post.availableMascots === undefined)).toBe(true)
    const lastPost = posts.at(-1)!
    expect(lastPost.availableMascots).toBeUndefined()
    // Mascot avatar was omitted from the push because the panel resolves it
    // from the cached mascot catalog.
    expect(lastPost.avatars).toEqual({})
    expect(lastPost.items.some((item) => item.avatarKey === 'mascot:A1')).toBe(true)

    // Helper stdio still receives the full avatar map and item avatar key.
    const child = spawn.records[0].child
    await waitFor(() =>
      allLines(child).some(
        (msg) => msg.type === 'avatar' && msg.key === 'mascot:A1' && msg.dataUri === WEBP_URI_A
      )
    )
    await waitFor(() =>
      allLines(child)
        .filter((msg) => msg.type === 'snapshot')
        .some((msg) => {
          const items = msg.items as IslandItemView[] | undefined
          return (
            Array.isArray(items) &&
            items.some((item) => item.kind === 'bot' && item.avatarKey === 'mascot:A1')
          )
        })
    )

    // The 1 MiB request channel keeps returning the full state.
    const requested = (await mock.request('island.getState')) as IslandStateView
    expect(requested.availableMascots?.map((mascot) => mascot.key)).toEqual([
      'mascot:A1',
      'mascot:B2'
    ])
    expect(requested.avatars).toEqual({ 'mascot:A1': WEBP_URI_A })
  })
})

// ---------------------------------------------------------------------------
// UI language (Issue #14)
// ---------------------------------------------------------------------------

describe('UI language setting and end-to-end localization', () => {
  it('persists language updates, localizes status bar text and desktop notifications', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock)
    mock.host.on('settings.set', (params) => {
      const { key, value } = params as { key: string; value: never }
      mock.settingsStore[key] = value
      return { ok: true }
    })
    const runtime = await boot(mock, createFakeCli())

    // Invalid values are refused in the current language and never persisted.
    const bad = (await mock.request('island.settings.update', { language: 'fr' })) as IslandActionResult
    expect(bad.ok).toBe(false)
    expect(bad.error).toContain('界面语言')
    expect(runtime.getState().settings.language).toBe('zh-CN')

    const toEn = (await mock.request('island.settings.update', { language: 'en' })) as IslandActionResult
    expect(toEn.ok).toBe(true)
    expect(toEn.state.settings.language).toBe('en')
    expect(mock.settingsStore.language).toBe('en')
    expect(runtime.getState().settings.language).toBe('en')
    await waitFor(() =>
      (mock.host.callsOf('statusBar.update') as Record<string, unknown>[]).some(
        (call) => call.text === 'Island · 1 working'
      )
    )

    // Validation errors now use English too.
    const badEn = (await mock.request('island.settings.update', { language: 'fr' })) as IslandActionResult
    expect(badEn.ok).toBe(false)
    expect(badEn.error).toBe('Language must be en, zh-CN, ko or ja.')

    await mock.emit('agent.status.changed', agentEvent({ state: 'blocked', receivedAt: clock.t + 1000 }))
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    expect(mock.host.callsOf('notifications.show')[0]).toEqual({
      title: 'Agent needs confirmation: 实现登录页',
      body: 'alpha'
    })
    await waitFor(() =>
      (mock.host.callsOf('statusBar.update') as Record<string, unknown>[]).some(
        (call) => call.text === 'Island · 1 needs you' && call.tone === 'warning'
      )
    )

    clock.t += 10_000
    await mock.emit('agent.status.changed', agentEvent({ state: 'done', receivedAt: clock.t }))
    await waitFor(() => mock.host.callsOf('notifications.show').length === 2)
    expect(mock.host.callsOf('notifications.show')[1]).toEqual({
      title: 'Agent finished: 实现登录页',
      body: 'alpha'
    })

    for (const language of ['ko', 'ja'] as const) {
      const result = (await mock.request('island.settings.update', { language })) as IslandActionResult
      expect(result.ok, language).toBe(true)
      expect(result.state.settings.language).toBe(language)
    }
    const toZh = (await mock.request('island.settings.update', { language: 'zh-CN' })) as IslandActionResult
    expect(toZh.ok).toBe(true)
    await waitFor(() =>
      (mock.host.callsOf('statusBar.update') as Record<string, unknown>[]).some(
        (call) => call.text === 'Island · 1 完工'
      )
    )
  })

  it('forwards language changes to the helper config with monotonic revisions', async () => {
    const file = path.join(tempRoot, 'i18n-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    const mock = createMockOrca({ settings: { helperBinaryPath: file } })
    addSnapshotHost(mock)
    mock.host.on('settings.set', (params) => {
      const { key, value } = params as { key: string; value: never }
      mock.settingsStore[key] = value
      return { ok: true }
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, createFakeCli(), { spawn: spawn.spawn })

    await mock.request('island.settings.update', { language: 'en' })
    const started = (await mock.request('island.helper.download')) as IslandActionResult
    expect(started.ok).toBe(true)
    const child = spawn.records[0].child
    const configs = (): Array<Record<string, unknown>> =>
      child.stdinChunks
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((msg) => msg.type === 'config')
    await waitFor(() => configs().length >= 1)
    expect(configs()[0]).toMatchObject({ language: 'en', locale: 'zh-CN' })
    expect(decodeWorkerLine(JSON.stringify(configs()[0])).ok).toBe(true)

    await mock.request('island.settings.update', { language: 'ja' })
    await waitFor(() => configs().some((msg) => msg.language === 'ja'))
    const ja = configs().find((msg) => msg.language === 'ja')!
    const en = configs().find((msg) => msg.language === 'en')!
    expect(Number(ja.revision)).toBeGreaterThan(Number(en.revision))
    expect(decodeWorkerLine(JSON.stringify(ja)).ok).toBe(true)

    // A settings change coming from the host settings page also reaches the helper.
    mock.settingsStore.language = 'ko'
    await mock.triggerSettingsChange('language')
    await waitFor(() => configs().some((msg) => msg.language === 'ko'))
    expect(runtime.getState().settings.language).toBe('ko')
  })
})

// ---------------------------------------------------------------------------
// Round-3 localization residuals
// ---------------------------------------------------------------------------

describe('Needs-you notification body localization and runJump language', () => {
  const localBot: BotInfo = { id: 'bot-local', name: 'reviewer', agent: 'claude', paused: false, remote: false }

  for (const [language, expectedTitle, expectedBody] of [
    ['en', 'Orca Bot "reviewer" needs your confirmation #4', 'reviewer item #4'],
    ['ko', 'Orca Bot "reviewer" 확인 필요 #4', 'reviewer 항목 #4'],
    ['ja', 'Orca Bot「reviewer」の確認が必要 #4', 'reviewer の項目 #4']
  ] as const) {
    it(`sends a localized fallback title as the notification body in ${language}`, async () => {
      const mock = createMockOrca({ settings: { language, enableNotifications: true } })
      addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
      let items: OrcaCliItem[] = []
      const cli = createFakeCli({
        bots: [localBot],
        items: () => items,
        chats: () => []
      })
      const runtime = await boot(mock, cli)
      await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
      expect(mock.host.callsOf('notifications.show')).toEqual([])

      clock.t += 5000
      items = [
        makeItem(4, 'needs_you', {
          title: '',
          question: null,
          description: null,
          updatedAt: clock.t,
          rawStatus: 'needs_you',
          chat: { id: 'chat-4', title: '对话' }
        })
      ]
      await mock.request('island.refresh')
      await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
      const shown = mock.host.callsOf('notifications.show')[0] as { title: string; body: string }
      expect(shown.title).toBe(expectedTitle)
      expect(shown.body).toBe(expectedBody)
      expect(shown.body).not.toContain('事项')
      if (language === 'en') expect(shown.body).not.toMatch(/[\u4e00-\u9fff]/)
    })
  }

  it('passes the current UI language into executeJump for jump failure messages', async () => {
    const mock = createMockOrca({ settings: { language: 'en' } })
    addSnapshotHost(mock)
    const runtime = await boot(mock, createFakeCli())
    const item = runtime.getState().items.find((entry) => entry.id === 'agent:w1:t1')
    expect(item).toBeDefined()
    const result = (await mock.request('island.jump', { id: item!.id })) as JumpResponse
    expect(result.ok).toBe(false)
    expect(result.error?.code.startsWith('host_unavailable')).toBe(true)
    expect(result.error?.message).toBe(
      'This version of Orca does not support terminal.focus, and the target has no workspace to open.'
    )
    expect(result.steps[1]?.detail).toBe('This version of Orca does not provide terminal.focus')
  })
})

// ---------------------------------------------------------------------------
// Issue #33: notification defaults, title backfill and dedupe
// ---------------------------------------------------------------------------

describe('Issue #33 notification defaults, title backfill and dedupe', () => {
  function fallbackWorkspace(): Record<string, unknown> {
    return {
      id: 'w1',
      kind: 'worktree',
      name: 'my-workspace',
      path: '/work/my-workspace',
      branch: 'main',
      status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: clock.t }
    }
  }

  it('defaults notifications off and keeps an explicitly saved true value', async () => {
    const offMock = createMockOrca()
    addSnapshotHost(offMock)
    const offRuntime = await boot(offMock, createFakeCli())
    expect(offRuntime.getState().settings.enableNotifications).toBe(false)
    await offMock.emit(
      'agent.status.changed',
      agentEvent({ state: 'done', receivedAt: clock.t + 100 })
    )
    expect(offMock.host.callsOf('notifications.show')).toEqual([])

    const onMock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(onMock)
    const onRuntime = await boot(onMock, createFakeCli())
    expect(onRuntime.getState().settings.enableNotifications).toBe(true)
    await onMock.emit(
      'agent.status.changed',
      agentEvent({ state: 'done', receivedAt: clock.t + 100 })
    )
    await waitFor(() => onMock.host.callsOf('notifications.show').length === 1)
  })

  it('never repeats the workspace fallback title in the notification body across four languages', async () => {
    for (const language of ['zh-CN', 'en', 'ko', 'ja'] as const) {
      const mock = createMockOrca({ settings: { enableNotifications: true, language } })
      addSnapshotHost(mock, {
        workspaces: [fallbackWorkspace()],
        agents: { w1: [] },
        sessions: []
      })
      await boot(mock, createFakeCli())
      await mock.emit(
        'agent.status.changed',
        agentEvent({
          workspaceId: 'w1',
          paneKey: `pane-${language}`,
          terminalId: `t-${language}`,
          title: undefined,
          state: 'done',
          receivedAt: clock.t + 100
        })
      )
      await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
      const shown = mock.host.callsOf('notifications.show')[0] as { title: string; body: string }
      expect(shown.title, language).toBe(
        t(language, 'notify.agentDoneTitle', { title: 'my-workspace' })
      )
      expect(shown.body, language).toBe(t(language, 'notify.agentDoneBody'))
      expect(shown.body, language).not.toContain('my-workspace')
    }
  })

  it('localizes the generic terminal-agent fallback title in notifications across four languages', async () => {
    for (const language of ['zh-CN', 'en', 'ko', 'ja'] as const) {
      const mock = createMockOrca({ settings: { enableNotifications: true, language } })
      addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
      await boot(mock, createFakeCli())
      await mock.emit(
        'agent.status.changed',
        agentEvent({
          workspaceId: null,
          paneKey: `pane-fallback-${language}`,
          terminalId: undefined,
          title: undefined,
          state: 'done',
          receivedAt: clock.t + 100
        })
      )
      await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
      const shown = mock.host.callsOf('notifications.show')[0] as { title: string; body: string }
      const fallback = t(language, 'tracker.terminalAgent')
      expect(shown.title, language).toBe(t(language, 'notify.agentDoneTitle', { title: fallback }))
      expect(shown.body, language).toBe(t(language, 'notify.agentDoneBody'))
    }
  })

  it('backfills a real task title before sending a terminal notification', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, {
      workspaces: [fallbackWorkspace()],
      agents: { w1: [] },
      sessions: []
    })
    let rows: Record<string, unknown>[] = []
    mock.host.on('agents.list', (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      if (workspaceId !== 'w1') return { agents: [] }
      return { agents: rows }
    })
    await boot(mock, createFakeCli())
    rows = [
      {
        terminalId: 't-real',
        title: 'Terminal 1',
        agent: 'claude',
        state: 'done',
        stateStartedAt: clock.t,
        sessionId: null,
        task: { title: 'Ship notification fix' }
      }
    ]
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: 'w1',
        paneKey: 'pane-real',
        terminalId: 't-real',
        title: undefined,
        state: 'done',
        receivedAt: clock.t + 100
      })
    )
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    const shown = mock.host.callsOf('notifications.show')[0] as { title: string; body: string }
    expect(shown.title).toBe('Agent 完工：Ship notification fix')
    expect(shown.body).toBe('my-workspace')
    expect(shown.body).not.toBe('Ship notification fix')
  })

  it('still sends the terminal notification when title backfill fails', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, {
      workspaces: [fallbackWorkspace()],
      agents: { w1: [] },
      sessions: []
    })
    mock.host.on('agents.list', () => {
      throw new Error('agents.list unavailable')
    })
    await boot(mock, createFakeCli())
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: 'w1',
        paneKey: 'pane-fail',
        terminalId: 't-fail',
        title: undefined,
        state: 'done',
        receivedAt: clock.t + 100
      })
    )
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    const shown = mock.host.callsOf('notifications.show')[0] as { title: string; body: string }
    expect(shown.title).toBe('Agent 完工：my-workspace')
    expect(shown.body).toBe(t('zh-CN', 'notify.agentDoneBody'))
    expect(shown.body).not.toContain('my-workspace')
  })

  it('suppresses duplicate burst notifications for the same workspace, state and title across panes', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, {
      workspaces: [fallbackWorkspace()],
      agents: { w1: [] },
      sessions: []
    })
    await boot(mock, createFakeCli())
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: 'w1',
        paneKey: 'pane-burst-a',
        terminalId: 't-burst-a',
        title: undefined,
        state: 'done',
        receivedAt: clock.t + 10
      })
    )
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: 'w1',
        paneKey: 'pane-burst-b',
        terminalId: 't-burst-b',
        title: undefined,
        state: 'done',
        receivedAt: clock.t + 20
      })
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mock.host.callsOf('notifications.show')).toHaveLength(1)

    clock.t += NOTIFY_BURST_WINDOW_MS + 1000
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: 'w1',
        paneKey: 'pane-burst-c',
        terminalId: 't-burst-c',
        title: undefined,
        state: 'done',
        receivedAt: clock.t + 30
      })
    )
    await waitFor(() => mock.host.callsOf('notifications.show').length === 2)
  })

  it('deduplicates terminal notifications by finishedAt/state signature', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    await boot(mock, createFakeCli())
    await mock.emit(
      'agent.status.changed',
      agentEvent({ paneKey: 'pane-sig', state: 'working', receivedAt: clock.t + 10 })
    )
    await mock.emit(
      'agent.status.changed',
      agentEvent({ paneKey: 'pane-sig', state: 'done', receivedAt: clock.t + 100 })
    )
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)

    // Long after the cooldown, a replay with the same finishedAt signature stays deduped.
    clock.t += 10_000
    await mock.emit(
      'agent.status.changed',
      agentEvent({ paneKey: 'pane-sig', state: 'working', receivedAt: clock.t })
    )
    await mock.emit(
      'agent.status.changed',
      agentEvent({ paneKey: 'pane-sig', state: 'done', receivedAt: clock.t - 9_900 })
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mock.host.callsOf('notifications.show')).toHaveLength(1)
  })

  it('prunes expired and oldest cooldown entries instead of clearing the whole cache', () => {
    const map = new Map<string, number>()
    const now = 1_700_000_000_000
    map.set('expired', now - NOTIFY_CACHE_TTL_MS - 1)
    for (let index = 0; index < NOTIFY_CACHE_LIMIT; index += 1) {
      map.set(`key-${index}`, now - index)
    }
    map.set('newest', now)
    pruneNotifyCache(map, now)
    expect(map.size).toBeLessThan(NOTIFY_CACHE_LIMIT)
    expect(map.has('expired')).toBe(false)
    expect(map.has('newest')).toBe(true)
    expect(map.has('key-0')).toBe(true)
    expect(map.has(`key-${NOTIFY_CACHE_LIMIT - 1}`)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// PR #34 Round 2: async races, lifecycle guards and edge-case dedupe
// ---------------------------------------------------------------------------

describe('PR #34 Round 2 notification races and edge cases', () => {
  function fallbackWorkspace(): Record<string, unknown> {
    return {
      id: 'w1',
      kind: 'worktree',
      name: 'my-workspace',
      path: '/work/my-workspace',
      branch: 'main',
      status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: clock.t }
    }
  }

  async function flushMicrotasks(): Promise<void> {
    for (let index = 0; index < 4; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  function setupDeferredTitleLookup() {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, {
      workspaces: [fallbackWorkspace()],
      agents: { w1: [] },
      sessions: []
    })
    let deferredResolve: ((value: { agents: unknown[] }) => void) | null = null
    let deferNext = false
    mock.host.on('agents.list', (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      if (deferNext && workspaceId === 'w1') {
        deferNext = false
        return new Promise<{ agents: unknown[] }>((resolve) => {
          deferredResolve = resolve as (value: { agents: unknown[] }) => void
        })
      }
      return { agents: [] }
    })
    return {
      mock,
      defer: () => {
        deferNext = true
      },
      get resolve() {
        return deferredResolve
      }
    }
  }

  const fallbackDoneEvent = (overrides: Record<string, unknown> = {}) =>
    agentEvent({
      workspaceId: 'w1',
      paneKey: 'pane-race',
      terminalId: 't-race',
      title: undefined,
      state: 'done',
      receivedAt: clock.t + 100,
      ...overrides
    })

  it('does not notify a stale completion after the agent returns to working during title backfill', async () => {
    const setup = setupDeferredTitleLookup()
    const runtime = await boot(setup.mock, createFakeCli())
    setup.defer()
    await setup.mock.emit('agent.status.changed', fallbackDoneEvent())
    await waitFor(() => setup.resolve !== null)

    await setup.mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: 'w1',
        paneKey: 'pane-race',
        terminalId: 't-race',
        title: undefined,
        state: 'working',
        receivedAt: clock.t + 200
      })
    )
    setup.resolve!({ agents: [] })
    await flushMicrotasks()
    expect(setup.mock.host.callsOf('notifications.show')).toEqual([])
    expect(
      runtime.getState().items.find((item) => item.terminalId === 't-race')?.state
    ).toBe('working')
  })

  it('does not notify when disposed while title backfill is pending', async () => {
    const setup = setupDeferredTitleLookup()
    const runtime = await boot(setup.mock, createFakeCli())
    setup.defer()
    await setup.mock.emit('agent.status.changed', fallbackDoneEvent())
    await waitFor(() => setup.resolve !== null)

    await runtime.dispose()
    setup.resolve!({ agents: [] })
    await flushMicrotasks()
    expect(setup.mock.host.callsOf('notifications.show')).toEqual([])
  })

  it('does not notify when the workspace is removed while title backfill is pending', async () => {
    const setup = setupDeferredTitleLookup()
    const runtime = await boot(setup.mock, createFakeCli())
    setup.defer()
    await setup.mock.emit('agent.status.changed', fallbackDoneEvent())
    await waitFor(() => setup.resolve !== null)

    await setup.mock.emit('workspace.removed', {
      workspaceId: 'w1',
      kind: 'worktree',
      path: '/work/my-workspace'
    })
    setup.resolve!({ agents: [] })
    await flushMicrotasks()
    expect(setup.mock.host.callsOf('notifications.show')).toEqual([])
    expect(runtime.getState().items).toEqual([])
  })

  it('skips redundant agents.list lookups for an already-notified terminal signature', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, {
      workspaces: [fallbackWorkspace()],
      agents: { w1: [] },
      sessions: []
    })
    mock.host.on('agents.list', (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      return { agents: workspaceId === 'w1' ? [] : [] }
    })
    await boot(mock, createFakeCli())
    await mock.emit('agent.status.changed', fallbackDoneEvent())
    await waitFor(() => mock.host.callsOf('notifications.show').length === 1)
    await flushMicrotasks()

    clock.t += 10_000
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: 'w1',
        paneKey: 'pane-race',
        terminalId: 't-race',
        title: undefined,
        state: 'working',
        receivedAt: clock.t
      })
    )
    await flushMicrotasks()
    const callsBeforeDuplicate = mock.host.callsOf('agents.list').length
    await mock.emit(
      'agent.status.changed',
      fallbackDoneEvent({ receivedAt: clock.t - 9_900 })
    )
    await flushMicrotasks()
    const addedCalls = mock.host.callsOf('agents.list').length - callsBeforeDuplicate
    // Only the bounded event backfill may run; the pre-await signature guard
    // avoids a second resolveTitleForNotification RPC.
    expect(addedCalls).toBeLessThanOrEqual(1)
    expect(mock.host.callsOf('notifications.show')).toHaveLength(1)
  })

  it('does not suppress bursts across entries without a workspaceId', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    await boot(mock, createFakeCli())
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: null,
        paneKey: 'pane-no-ws-1',
        terminalId: 't-no-ws-1',
        title: 'Shared fallback title',
        state: 'done',
        receivedAt: clock.t + 10
      })
    )
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: null,
        paneKey: 'pane-no-ws-2',
        terminalId: 't-no-ws-2',
        title: 'Shared fallback title',
        state: 'done',
        receivedAt: clock.t + 20
      })
    )
    await waitFor(() => mock.host.callsOf('notifications.show').length === 2)
  })

  it('never repeats the effective displayed or clipped title in a notification body', () => {
    const enDone = t('en', 'notify.agentDoneBody')
    const enRemote = t('en', 'notify.remoteDoneBody')
    expect(
      nonRepeatingNotifyBody(
        { title: '', workspaceName: 'my-workspace' },
        'my-workspace',
        'en',
        'notify.agentDoneBody'
      )
    ).toBe(enDone)
    expect(
      nonRepeatingNotifyBody(
        { title: '', workspaceName: 'my-workspace', subtitle: 'my-workspace' },
        'my-workspace',
        'en',
        'notify.agentDoneBody'
      )
    ).toBe(enDone)
    const longTitle = 'Ship notification dedupe across panes and workspaces safely'
    const clipped70 = clipText(longTitle, 70)
    const clipped60 = clipText(longTitle, 60)
    expect(
      nonRepeatingNotifyBody(
        { title: longTitle, subtitle: longTitle },
        clipped70,
        'en',
        'notify.agentDoneBody'
      )
    ).toBe(enDone)
    expect(
      nonRepeatingNotifyBody(
        { title: longTitle, subtitle: clipped70 },
        clipped70,
        'en',
        'notify.agentDoneBody'
      )
    ).toBe(enDone)
    expect(
      nonRepeatingNotifyBody(
        { title: 'Task', subtitle: 'my-workspace', agent: 'claude' },
        'Task',
        'en',
        'notify.agentDoneBody'
      )
    ).toBe('my-workspace')
    expect(
      nonRepeatingNotifyBody(
        { title: 'Task', agent: 'claude', workspaceName: 'my-workspace' },
        'Task',
        'en',
        'notify.agentDoneBody'
      )
    ).toBe('claude')
    expect(
      nonRepeatingNotifyBody(
        { title: '', workspaceName: 'my-workspace', subtitle: 'my-workspace' },
        'my-workspace',
        'en',
        'notify.remoteDoneBody'
      )
    ).toBe(enRemote)
    expect(
      nonRepeatingNotifyBody(
        { title: longTitle, subtitle: longTitle },
        clipped60,
        'en',
        'notify.remoteDoneBody'
      )
    ).toBe(enRemote)
  })

  it('evicts the oldest burst entry when the burst cache is full', async () => {
    const mock = createMockOrca({ settings: { enableNotifications: true } })
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    await boot(mock, createFakeCli())
    for (let index = 0; index <= NOTIFY_CACHE_LIMIT; index += 1) {
      await mock.emit(
        'agent.status.changed',
        agentEvent({
          workspaceId: `w-burst-${index}`,
          paneKey: `pane-burst-${index}`,
          terminalId: `t-burst-${index}`,
          title: `Task ${index}`,
          state: 'done',
          receivedAt: clock.t + index
        })
      )
    }
    await waitFor(() => mock.host.callsOf('notifications.show').length === NOTIFY_CACHE_LIMIT + 1)

    // The oldest burst key was evicted, so another entry with the same key notifies.
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: 'w-burst-0',
        paneKey: 'pane-burst-dup-0',
        terminalId: 't-burst-dup-0',
        title: 'Task 0',
        state: 'done',
        receivedAt: clock.t + 200
      })
    )
    await waitFor(() => mock.host.callsOf('notifications.show').length === NOTIFY_CACHE_LIMIT + 2)

    // The newest key is still cached and suppresses the duplicate burst.
    await mock.emit(
      'agent.status.changed',
      agentEvent({
        workspaceId: `w-burst-${NOTIFY_CACHE_LIMIT}`,
        paneKey: 'pane-burst-dup-last',
        terminalId: 't-burst-dup-last',
        title: `Task ${NOTIFY_CACHE_LIMIT}`,
        state: 'done',
        receivedAt: clock.t + 210
      })
    )
    await flushMicrotasks()
    expect(mock.host.callsOf('notifications.show')).toHaveLength(NOTIFY_CACHE_LIMIT + 2)
  })
})

// ---------------------------------------------------------------------------
// Issue #45 Bot-only helper snapshots and Issue #46 forward-compatible avatar
// ---------------------------------------------------------------------------

describe('Issue #45/#46 helper Bot-only snapshots and forward-compatible auto avatars', () => {
  const WEBP_T1 = Buffer.from('RIFF\x10\x00\x00\x00WEBPT1-asset', 'latin1')
  const WEBP_T1_URI = `data:image/webp;base64,${WEBP_T1.toString('base64')}`

  it('filters terminal Agent rows from the helper snapshot while keeping them in console state', async () => {
    const file = path.join(tempRoot, 'issue45-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    const mock = createMockOrca({
      settings: { helperBinaryPath: file },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock)
    const localBot: BotInfo = {
      id: 'bot-local-writer',
      name: 'reviewer',
      agent: 'claude',
      paused: false,
      remote: false
    }
    const cli = createFakeCli({
      bots: [localBot],
      items: () => [makeItem(1, 'in_progress', { updatedAt: clock.t })],
      chats: () => []
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const runtime = await boot(mock, cli, { spawn: spawn.spawn })
    await waitFor(() => runtime.getState().helper.running)
    await waitFor(() =>
      runtime.getState().items.some((item) => item.id === 'bot:item:reviewer:1') &&
      runtime.getState().items.some((item) => item.id === 'agent:w1:t1')
    )
    runtime.pushState('issue45-agent-filter')
    const child: FakeChildType = spawn.records[0].child
    const lines = child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => decodeWorkerLine(line))
    const snapshots = lines
      .filter((entry) => entry.ok && entry.message.type === 'snapshot')
      .map((entry) => ((entry as unknown as { ok: true; message: { items: IslandItemView[]; counts: Record<string, number> } }).message))
    const last = snapshots.at(-1)!
    expect(last.items.map((item) => item.id)).toEqual(['bot:item:reviewer:1'])
    expect(last.items.every((item) => item.kind === 'bot')).toBe(true)
    expect(last.counts.total).toBe(1)

    // The console panel state still contains the terminal Agent row.
    const state = runtime.getState()
    expect(state.items.map((item) => item.id)).toEqual(
      expect.arrayContaining(['agent:w1:t1', 'bot:item:reviewer:1'])
    )
    expect(state.items.find((item) => item.id === 'agent:w1:t1')?.kind).toBe('agent')
    expect(state.counts.total).toBe(2)
  })

  it('parses { avatar: "mascot:T1", avatarColor: "#b3dbf4" } from bot list and prefers it over the placeholder', async () => {
    const assetsDir = path.join(tempRoot, 'issue46-assets')
    await mkdir(assetsDir, { recursive: true })
    await writeFile(path.join(assetsDir, 'T1-forward.webp'), WEBP_T1)
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const rawBotListEntry = {
      id: 'bot-remote-forward-t1',
      name: 'RemoteT1',
      agent: 'claude',
      paused: false,
      remote: true,
      server: { name: 'server-a', on: 'server-a' },
      avatar: 'mascot:T1',
      avatarColor: '#b3dbf4'
    }
    const cli = createFakeCli({
      bots: [rawBotListEntry],
      items: (botName) => [
        {
          uid: `uid-${botName}-1`,
          number: 1,
          owner: { name: botName },
          title: '远程任务 1',
          description: null,
          status: 'in_progress',
          rawStatus: 'in_progress',
          chat: { id: 'chat-1', title: '会话 1' },
          question: null,
          createdAt: clock.t - 60_000,
          updatedAt: clock.t - 10_000
        }
      ],
      chats: () => []
    })
    const runtime = await boot(mock, cli, {
      skipSnapshot: true,
      avatarAssetsDir: assetsDir
    })
    await waitFor(() => runtime.getState().items.some((item) => item.kind === 'bot'))
    const state = runtime.getState()
    const row = state.items.find((item) => item.id === 'bot:item:server-a:RemoteT1:1')!
    expect(row).toMatchObject({
      kind: 'bot',
      avatarKey: 'mascot:T1',
      avatarBg: '#b3dbf4'
    })
    expect(state.avatars).toEqual({ 'mascot:T1': WEBP_T1_URI })
    expect(state.remoteBots?.find((bot) => bot.key === 'bot:bot-remote-forward-t1')).toMatchObject({
      autoAvatar: 'mascot:T1',
      autoAvatarColor: '#b3dbf4',
      effectiveAvatarKey: 'mascot:T1',
      effectiveAvatarBg: '#b3dbf4',
      hasOverride: false
    })
  })
  it('R3-M1: a real row placeholder identity overrides the meta-prefilled summary and normalizes server whitespace', async () => {
    const mock = createMockOrca()
    addSnapshotHost(mock, { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({
      bots: [
        {
          id: 'bot-meta-diff',
          name: 'RemoteMeta',
          agent: 'claude',
          paused: false,
          remote: true,
          server: { name: 'server   spaced', on: 'server-a' }
        },
        {
          id: 'bot-meta-space',
          name: 'RemoteMeta2',
          agent: 'claude',
          paused: false,
          remote: true,
          server: { name: 'server\t\tspaced', on: 'server-b' }
        }
      ],
      items: () => [],
      chats: () => []
    })
    const runtime = await boot(mock, cli, { skipSnapshot: true })
    await waitFor(() => (runtime.getState().remoteBots?.length ?? 0) === 2)
    const rowBase: IslandItemView = {
      id: 'remote:bot:server-a:AlphaRow',
      kind: 'bot',
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: 'Home 任务',
      hostLabel: 'server spaced',
      botName: 'AlphaRow',
      botId: 'bot-meta-diff',
      startedAt: clock.t,
      updatedAt: clock.t,
      elapsedMs: 0,
      target: { type: 'bot_chat', bot: 'AlphaRow', chatId: 'home', environment: 'server-a' }
    }
    const row2: IslandItemView = {
      ...rowBase,
      id: 'remote:bot:server-b:AlphaRow',
      botId: 'bot-meta-space',
      target: { type: 'bot_chat', bot: 'AlphaRow', chatId: 'home', environment: 'server-b' }
    }
    const tracker = (runtime as unknown as {
      remoteTracker: { getEntries: () => IslandItemView[] }
    }).remoteTracker
    tracker.getEntries = () => [rowBase, row2]
    const descriptor = describeRemoteBotItem(rowBase)
    expect(descriptor.placeholderText).toBe('A')
    expect(descriptor.placeholderServerKey).toBe('server spaced')
    const state = runtime.getState()
    const summary = state.remoteBots?.find((bot) => bot.key === 'bot:bot-meta-diff')!
    expect(summary.placeholderText).toBe(descriptor.placeholderText)
    expect(summary.placeholderColor).toBe(descriptor.placeholderColor)
    expect(summary.placeholderServerKey).toBe(descriptor.placeholderServerKey)
    // Meta prefill would have used the meta name initial "R"; row wins with "A".
    expect(summary.placeholderText).not.toBe('R')
    const summary2 = state.remoteBots?.find((bot) => bot.key === 'bot:bot-meta-space')!
    expect(summary2.placeholderText).toBe('A')
    expect(summary2.placeholderServerKey).toBe('server spaced')
    expect(summary2.placeholderColor).toBe(summary.placeholderColor)
  })

})

// ---------------------------------------------------------------------------
// PR #50 review fix H1: Bot-only Helper snapshot semantic filter
// ---------------------------------------------------------------------------

describe('Helper snapshot semantic Bot filter (H1)', () => {
  const UUID = '12345678-1234-1234-1234-123456789abc'
  const PNG_B = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42])
  const PNG_URI_B = `data:image/png;base64,${PNG_B.toString('base64')}`

  async function createCustomHelper(): Promise<string> {
    const file = path.join(tempRoot, 'h1-helper.exe')
    await writeFile(file, Buffer.from('custom helper bytes'))
    if (process.platform !== 'win32') await chmod(file, 0o755)
    return file
  }

  function baseSnapshot(botsRoot: string): BotAvatarSnapshot {
    const tao: BotAvatarRecord = {
      id: 'bot-tao',
      name: 'Tao',
      folder: 'tao',
      avatarKey: 'mascot:A2',
      dataUri: PNG_URI_B
    }
    return {
      byId: new Map([[tao.id, tao]]),
      byName: new Map([[tao.name, tao]]),
      dataUris: { 'mascot:A2': PNG_URI_B },
      botsRoot
    }
  }

  function snapshotsFrom(child: FakeChildType): Array<{
    counts: Record<string, number>
    items: IslandItemView[]
  }> {
    return child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map(
        (line) =>
          JSON.parse(line) as {
            type?: string
            counts?: Record<string, number>
            items?: IslandItemView[]
          }
      )
      .filter((message) => message.type === 'snapshot')
      .map((message) => ({ counts: message.counts ?? {}, items: message.items ?? [] }))
  }

  async function readyRuntime(options: {
    enableBotMonitor: boolean
    withCliChats?: boolean
    snapshotData?: Partial<SnapshotData>
  }): Promise<{
    mock: MockOrca
    runtime: AgentIslandRuntime
    child: FakeChildType
    cli: ReturnType<typeof createFakeCli>
  }> {
    const custom = await createCustomHelper()
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    const mock = createMockOrca({
      settings: { helperBinaryPath: custom, enableBotMonitor: options.enableBotMonitor },
      storage: { [HELPER_ENABLED_STORAGE_KEY]: true }
    })
    addSnapshotHost(mock, options.snapshotData ?? { workspaces: [], agents: {}, sessions: [] })
    const cli = createFakeCli({
      bots: [{ id: 'bot-tao', name: 'Tao', agent: 'claude', paused: false, remote: false }],
      items: () => [],
      chats: () =>
        options.withCliChats
          ? [
              {
                id: UUID,
                title: '真实会话标题',
                lastActivityAt: clock.t - 1000,
                lastAsked: '请检查',
                lastSaid: null,
                home: false,
                closed: false
              }
            ]
          : []
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const snapshot = baseSnapshot(botsRoot)
    const avatarResolver = {
      async refresh(): Promise<BotAvatarSnapshot> {
        return snapshot
      }
    }
    const runtime = await boot(mock, cli, { spawn: spawn.spawn, avatarResolver })
    expect(runtime.getState().helper.running).toBe(true)
    return { mock, runtime, child: spawn.records[0].child, cli }
  }

  it('ships a structured pane merged with a Bot chat as normalized kind bot', async () => {
    const { runtime, mock, child } = await readyRuntime({ enableBotMonitor: true, withCliChats: true })
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    const paneKey = `structured-agent-session-${UUID}:pane-1`
    await mock.emit('agent.status.changed', {
      workspaceId: null,
      paneKey,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 10
    })
    runtime.pushState('h1-structured')
    const state = runtime.getState()
    const merged = state.items.find((row) => row.id === `agent:pane:${paneKey}`)
    expect(merged).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      botName: 'Tao',
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
    const last = snapshotsFrom(child).at(-1)!
    expect(last.items).toHaveLength(1)
    expect(last.items[0]).toMatchObject({
      id: `agent:pane:${paneKey}`,
      kind: 'bot',
      source: 'terminal',
      state: 'working',
      botName: 'Tao',
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
    expect(last.counts).toMatchObject({ total: 1, working: 1 })
  })

  it('keeps the merged structured-pane Bot row when Bot monitoring is disabled', async () => {
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    const second = await readyRuntime({
      enableBotMonitor: false,
      snapshotData: {
        workspaces: [
          {
            id: 'w1',
            kind: 'worktree',
            name: 'tao',
            path: path.join(botsRoot, 'tao'),
            branch: 'feat/x',
            status: {
              state: 'working',
              unread: false,
              terminalCount: 1,
              lastActivityAt: clock.t - 1000
            }
          }
        ],
        agents: {},
        sessions: []
      }
    })
    const paneKey = `structured-agent-session-${UUID}:pane-1`
    await second.mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 10
    })
    second.runtime.pushState('h1-monitor-off')
    const state = second.runtime.getState()
    const merged = state.items.find((row) => row.id === `agent:pane:${paneKey}`)
    expect(merged).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      botName: 'Tao',
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
    expect(state.botMonitor.enabled).toBe(false)
    const last = snapshotsFrom(second.child).at(-1)!
    expect(last.items).toHaveLength(1)
    expect(last.items[0]).toMatchObject({
      id: `agent:pane:${paneKey}`,
      kind: 'bot',
      source: 'terminal',
      botName: 'Tao',
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
  })

  it('normalizes semantic rows with missing kind and drops invalid non-Bot kinds', async () => {
    const { runtime, child } = await readyRuntime({ enableBotMonitor: false })
    const base = runtime.getState()
    const now = base.generatedAt
    const semanticMissingKind = {
      id: 'bot-missing-kind',
      kind: undefined,
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: 'Missing kind Bot',
      botName: 'Tao',
      startedAt: now - 1000,
      updatedAt: now,
      elapsedMs: 0,
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID, environment: 'remote-a' }
    } as unknown as IslandItemView
    const semanticInvalidKind = {
      id: 'bot-invalid-kind',
      kind: 'robot',
      source: 'bot_chat',
      state: 'done',
      unread: true,
      title: 'Invalid kind Bot',
      botName: 'Tao',
      startedAt: now - 1000,
      updatedAt: now,
      elapsedMs: 0
    } as unknown as IslandItemView
    const nonBotInvalidKind = {
      id: 'agent-invalid-kind',
      kind: 'gremlin',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: 'Ordinary invalid Agent',
      startedAt: now - 1000,
      updatedAt: now,
      elapsedMs: 0,
      target: { type: 'terminal', terminalId: 't1' }
    } as unknown as IslandItemView
    const originalGetState = runtime.getState.bind(runtime)
    runtime.getState = () =>
      ({
        ...originalGetState(),
        items: [semanticMissingKind, semanticInvalidKind, nonBotInvalidKind]
      }) as IslandStateView
    runtime.pushState('h1-kind')
    const last = snapshotsFrom(child).at(-1)!
    expect(last.items.map((item) => item.id)).toEqual(['bot-missing-kind', 'bot-invalid-kind'])
    expect(last.items.every((item) => item.kind === 'bot')).toBe(true)
    expect(last.items.find((item) => item.id === 'bot-missing-kind')?.target).toEqual({
      type: 'bot_chat',
      bot: 'Tao',
      chatId: UUID,
      environment: 'remote-a'
    })
    expect(last.counts).toMatchObject({ total: 2, working: 1, done: 1, failed: 0, unreadDone: 1 })
  })
  function taoWorkspaceData() {
    const botsRoot = path.join(tempRoot, '.orca', 'bots')
    return {
      workspaces: [
        {
          id: 'w1',
          kind: 'worktree',
          name: 'tao',
          path: path.join(botsRoot, 'tao'),
          branch: 'feat/x',
          status: {
            state: 'working',
            unread: false,
            terminalCount: 1,
            lastActivityAt: clock.t - 1000
          }
        }
      ],
      agents: {},
      sessions: []
    }
  }

  const structuredPaneKey = (suffix: string) => `structured-agent-session-${UUID}:${suffix}`
  const structuredTerminalId = `structured-agent-session-${UUID}:term-1`

  it('R2-H2: structured Bot pane with terminalId from the initial event stays on the island (monitor on)', async () => {
    const { runtime, mock, child } = await readyRuntime({
      enableBotMonitor: true,
      withCliChats: true,
      snapshotData: taoWorkspaceData()
    })
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    const paneKey = structuredPaneKey('pane-term-on')
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey,
      terminalId: structuredTerminalId,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 10
    })
    runtime.pushState('r2-h2-initial-term-on')
    const state = runtime.getState()
    const merged = state.items.find((row) => row.terminalId === structuredTerminalId)
    expect(merged).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      botName: 'Tao',
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
    expect(state.items.filter((row) => row.target?.type === 'bot_chat')).toHaveLength(1)
    const last = snapshotsFrom(child).at(-1)!
    expect(last.items).toHaveLength(1)
    expect(last.items[0]).toMatchObject({
      id: merged!.id,
      kind: 'bot',
      source: 'terminal',
      botName: 'Tao',
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
  })

  it('R2-H2: structured Bot pane with terminalId stays on the island (monitor off) and plain terminal Agents with botName are excluded', async () => {
    const { runtime, mock, child } = await readyRuntime({
      enableBotMonitor: false,
      snapshotData: taoWorkspaceData()
    })
    const paneKey = structuredPaneKey('pane-term-off')
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey,
      terminalId: structuredTerminalId,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 10
    })
    // Counterexample: a plain terminal Agent in the Bot workspace gets a
    // botName from the Bot record but keeps a terminal target and MUST stay off
    // the floating island.
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey: 'plain-terminal-pane',
      terminalId: 'term-plain',
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 20
    })
    runtime.pushState('r2-h2-initial-term-off')
    const state = runtime.getState()
    expect(state.botMonitor.enabled).toBe(false)
    const structured = state.items.find((row) => row.terminalId === structuredTerminalId)
    expect(structured).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      botName: 'Tao',
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
    const plain = state.items.find((row) => row.terminalId === 'term-plain')
    expect(plain).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      botName: 'Tao',
      target: { type: 'terminal', workspaceId: 'w1', terminalId: 'term-plain' }
    })
    const last = snapshotsFrom(child).at(-1)!
    expect(last.items.map((item) => item.id)).toEqual([structured!.id])
    expect(last.items[0]).toMatchObject({ kind: 'bot', target: { type: 'bot_chat', bot: 'Tao', chatId: UUID } })
  })

  it('R2-H2: a later event that adds terminalId still keeps the structured Bot pane on the island (monitor on)', async () => {
    const { runtime, mock, child } = await readyRuntime({
      enableBotMonitor: true,
      withCliChats: true,
      snapshotData: taoWorkspaceData()
    })
    await waitFor(() => runtime.getState().botMonitor.lastPolledAt !== null)
    const paneKey = structuredPaneKey('pane-late-term-on')
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 10
    })
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey,
      terminalId: structuredTerminalId,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 20
    })
    runtime.pushState('r2-h2-late-term-on')
    const state = runtime.getState()
    const merged = state.items.find((row) => row.id === `agent:pane:${paneKey}`)
    expect(merged).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      botName: 'Tao',
      terminalId: structuredTerminalId,
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
    const last = snapshotsFrom(child).at(-1)!
    expect(last.items).toHaveLength(1)
    expect(last.items[0]).toMatchObject({
      id: `agent:pane:${paneKey}`,
      kind: 'bot',
      source: 'terminal',
      terminalId: structuredTerminalId,
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
  })

  it('R2-H2: a later event that adds terminalId keeps the structured Bot pane (monitor off)', async () => {
    const { runtime, mock, child } = await readyRuntime({
      enableBotMonitor: false,
      snapshotData: taoWorkspaceData()
    })
    const paneKey = structuredPaneKey('pane-late-term-off')
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 10
    })
    await mock.emit('agent.status.changed', {
      workspaceId: 'w1',
      paneKey,
      terminalId: structuredTerminalId,
      title: 'Tao',
      state: 'working',
      receivedAt: clock.t + 20
    })
    runtime.pushState('r2-h2-late-term-off')
    const state = runtime.getState()
    const merged = state.items.find((row) => row.id === `agent:pane:${paneKey}`)
    expect(merged).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      botName: 'Tao',
      terminalId: structuredTerminalId,
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
    const last = snapshotsFrom(child).at(-1)!
    expect(last.items).toHaveLength(1)
    expect(last.items[0]).toMatchObject({
      id: `agent:pane:${paneKey}`,
      kind: 'bot',
      source: 'terminal',
      terminalId: structuredTerminalId,
      target: { type: 'bot_chat', bot: 'Tao', chatId: UUID }
    })
  })

})
