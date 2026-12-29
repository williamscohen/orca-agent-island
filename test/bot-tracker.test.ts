import { describe, expect, it } from 'vitest'
import {
  BotTracker,
  DEFAULT_BOT_POLL_INTERVAL_MS,
  DEFAULT_BOT_THROTTLED_INTERVAL_MS,
  computeBotPollDelay,
  isActiveBotChat,
  type AdaptivePollState,
  type BotCli
} from '../src/bot-tracker'
import { OrcaCliError, type BotChat as CliBotChat, type BotInfo as CliBotInfo, type OrcaCliItem as CliItem } from '../src/cli'
import type { IslandItemView } from '../src/types'

const T0 = 1_700_000_000_000

async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timed out')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

function bot(name: string, partial: Partial<CliBotInfo> = {}): CliBotInfo {
  return { id: `id-${name}`, name, agent: 'claude', paused: false, remote: false, ...partial }
}

function item(botName: string, number: number, partial: Partial<CliItem> = {}): CliItem {
  const statusRaw = partial.status ?? 'needs_you'
  return {
    uid: `uid-${botName}-${number}`,
    number,
    owner: { botId: `id-${botName}`, name: botName },
    title: `事项 ${number}`,
    description: null,
    status: statusRaw,
    rawStatus: partial.rawStatus ?? statusRaw,
    chat: { id: `chat-${number}`, title: `会话 ${number}` },
    question: null,
    createdAt: T0 - 60_000,
    updatedAt: T0 - 10_000,
    ...partial
  }
}

function chat(id: string, partial: Partial<CliBotChat> = {}): CliBotChat {
  return {
    id,
    title: `会话 ${id}`,
    lastActivityAt: T0 - 30_000,
    lastAsked: '在吗？',
    lastSaid: '在',
    home: false,
    closed: false,
    ...partial
  }
}

type MaybeAsync<T> = T | (() => T | Promise<T>)

interface FakeCli extends BotCli {
  calls: { listBots: number; listItems: { bot: string; options: unknown }[]; listChats: { bot: string; options: unknown }[] }
  bots: MaybeAsync<CliBotInfo[]>
  items: Record<string, MaybeAsync<CliItem[]>>
  chats: Record<string, MaybeAsync<CliBotChat[]>>
}

function makeCli(): FakeCli {
  const cli: FakeCli = {
    calls: { listBots: 0, listItems: [], listChats: [] },
    bots: [],
    items: {},
    chats: {},
    async listBots() {
      cli.calls.listBots += 1
      const value = cli.bots
      return typeof value === 'function' ? await value() : value
    },
    async listItems(name, options) {
      cli.calls.listItems.push({ bot: name, options })
      const value = cli.items[name] ?? []
      return typeof value === 'function' ? await value() : value
    },
    async listChats(name, options) {
      cli.calls.listChats.push({ bot: name, options })
      const value = cli.chats[name] ?? []
      return typeof value === 'function' ? await value() : value
    }
  }
  return cli
}

interface ManualTimer {
  callback: () => void
  ms: number
  cleared: boolean
}

function makeTimers() {
  const timers: ManualTimer[] = []
  return {
    timers,
    setTimer: (callback: () => void, ms: number) => {
      const entry: ManualTimer = { callback, ms, cleared: false }
      timers.push(entry)
      return entry as unknown as ReturnType<typeof setTimeout>
    },
    clearTimer: (timer: ReturnType<typeof setTimeout>) => {
      ;(timer as unknown as ManualTimer).cleared = true
    }
  }
}

function makeTracker(cli: FakeCli, options: Partial<ConstructorParameters<typeof BotTracker>[0]> = {}) {
  const nowRef = { value: T0 }
  const changes: string[] = []
  const notified: IslandItemView[][] = []
  const timers = makeTimers()
  const tracker = new BotTracker({
    cli,
    now: () => nowRef.value,
    log: () => {},
    onChange: (reason) => changes.push(reason),
    onNeedsYou: (items) => notified.push(items),
    baseIntervalMs: 15_000,
    throttledIntervalMs: 60_000,
    activeChatWindowMs: 5 * 60_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    ...options
  })
  return { tracker, nowRef, changes, notified, timers }
}

describe('computeBotPollDelay', () => {
  it('throttles only while the island is hidden and Orca is visible and focused', () => {
    const base = 15_000
    const slow = 60_000
    expect(computeBotPollDelay({ islandVisible: true, orcaVisible: true, orcaFocused: true }, base, slow)).toEqual({
      delayMs: base,
      throttled: false,
      reason: 'normal'
    })
    expect(computeBotPollDelay({ islandVisible: false, orcaVisible: true, orcaFocused: true }, base, slow)).toEqual({
      delayMs: slow,
      throttled: true,
      reason: 'island-hidden-orca-foreground'
    })
    // Orca minimized/hidden → island may show or at least the user is away.
    expect(computeBotPollDelay({ islandVisible: false, orcaVisible: false, orcaFocused: true }, base, slow).throttled).toBe(false)
    expect(computeBotPollDelay({ islandVisible: false, orcaVisible: true, orcaFocused: false }, base, slow).throttled).toBe(false)
    expect(computeBotPollDelay({ islandVisible: true, orcaVisible: false, orcaFocused: false }, base, slow).throttled).toBe(false)
  })

  it('uses defaults and clamps tiny intervals', () => {
    const normal = computeBotPollDelay({ islandVisible: true, orcaVisible: true, orcaFocused: true })
    expect(normal.delayMs).toBe(DEFAULT_BOT_POLL_INTERVAL_MS)
    const throttled = computeBotPollDelay({ islandVisible: false, orcaVisible: true, orcaFocused: true })
    expect(throttled.delayMs).toBe(DEFAULT_BOT_THROTTLED_INTERVAL_MS)
    expect(computeBotPollDelay({ islandVisible: true, orcaVisible: true, orcaFocused: true }, 10, 5).delayMs).toBe(1000)
    expect(computeBotPollDelay({ islandVisible: false, orcaVisible: true, orcaFocused: true }, 20_000, 5_000).delayMs).toBe(20_000)
  })
})

describe('isActiveBotChat', () => {
  const windowMs = 5 * 60_000
  it('accepts fresh unclosed chats with pending lastAsked and no reply yet', () => {
    expect(isActiveBotChat(chat('c1', { lastSaid: null }), T0, windowMs)).toBe(true)
    expect(isActiveBotChat(chat('c1', { lastSaid: '' }), T0, windowMs)).toBe(true)
    expect(isActiveBotChat(chat('c1', { lastSaid: '   ' }), T0, windowMs)).toBe(true)
    // Fresh activity inside the window, including the exact boundary.
    expect(isActiveBotChat(chat('c1', { lastSaid: null, lastActivityAt: T0 - windowMs }), T0, windowMs)).toBe(true)
    expect(isActiveBotChat(chat('c1', { lastSaid: null, lastActivityAt: T0 + 5_000 }), T0, windowMs)).toBe(true)
  })

  it('rejects silent NO_REPLY chats whose lastActivityAt is stale or missing', () => {
    // A silent NO_REPLY turn is a completed turn; once outside the freshness
    // window it must no longer spin green just because lastSaid is null.
    expect(isActiveBotChat(chat('c1', { lastSaid: null, lastActivityAt: T0 - windowMs - 1 }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { lastSaid: null, lastActivityAt: T0 - 3_600_000 }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { lastSaid: null, lastActivityAt: null }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { lastSaid: null, lastActivityAt: 0 }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { lastSaid: null, lastActivityAt: Number.NaN }), T0, windowMs)).toBe(false)
    // Far-future timestamps are not treated as fresh activity either.
    expect(isActiveBotChat(chat('c1', { lastSaid: null, lastActivityAt: T0 + 10 * 60_000 }), T0, windowMs)).toBe(false)
  })

  it('includes fresh Home chats when they are genuinely running', () => {
    expect(isActiveBotChat(chat('home', { home: true, lastAsked: '继续处理', lastSaid: null }), T0, windowMs)).toBe(true)
    expect(
      isActiveBotChat(chat('home', { home: true, lastAsked: '继续处理', lastSaid: null, lastActivityAt: T0 - 30_000 }), T0, windowMs)
    ).toBe(true)
    expect(
      isActiveBotChat(chat('home', { home: true, lastAsked: '继续处理', lastSaid: null, lastActivityAt: T0 - 600_000 }), T0, windowMs)
    ).toBe(false)
  })

  it('rejects completed, closed or unasked chats', () => {
    // A completed chat (string lastSaid) must not keep spinning green.
    expect(isActiveBotChat(chat('c1', { lastSaid: '已完成' }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { home: true, lastSaid: '完成了' }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { closed: true, lastSaid: null }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { lastAsked: null, lastSaid: null }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { lastAsked: '', lastSaid: null }), T0, windowMs)).toBe(false)
    expect(isActiveBotChat(chat('c1', { lastAsked: '   ', lastSaid: null }), T0, windowMs)).toBe(false)
  })
})

describe('BotTracker polling', () => {
  it('maps Needs you / in-progress / waiting items and active chats', async () => {
    const cli = makeCli()
    cli.bots = [bot('reviewer'), bot('paused-bot', { paused: true })]
    cli.chats = {
      reviewer: [
        chat('home', { home: true }),
        chat('chat-1', { lastActivityAt: T0 - 600_000 }), // referenced by item 1 → not duplicated
        chat('chat-active', { title: '活跃会话', lastAsked: '帮我看看', lastSaid: null, lastActivityAt: T0 - 20_000 }),
        chat('chat-old', { lastActivityAt: T0 - 3_600_000 }),
        chat('chat-closed', { closed: true })
      ]
    }
    cli.items = {
      reviewer: [
        item('reviewer', 1, { status: 'needs_you', title: '确认发布计划', question: '现在发布吗？', chat: { id: 'chat-1', title: '会话 1' } }),
        item('reviewer', 2, { status: 'in_progress', title: '跑测试', chat: null }),
        item('reviewer', 3, { status: 'waiting', title: '等待依赖', chat: { id: 'chat-3', title: '会话 3' } }),
        item('reviewer', 4, { status: 'planned', title: '计划中' }),
        item('reviewer', 5, { status: 'done', title: '已完成' }),
        item('reviewer', 6, { status: 'canceled', title: '已取消' })
      ]
    }
    const { tracker, changes, notified } = makeTracker(cli)
    await tracker.pollNow()

    expect(cli.calls.listBots).toBe(1)
    expect(cli.calls.listItems).toEqual([{ bot: 'reviewer', options: { limit: 50 } }])
    expect(cli.calls.listChats).toEqual([{ bot: 'reviewer', options: undefined }])

    const items = tracker.getEntries()
    // Rank (status-recent): needs-you (blocked + waiting, id tie-break), then working (id tie-break).
    expect(items.map((i) => i.id)).toEqual([
      'bot:item:reviewer:1',
      'bot:item:reviewer:3',
      'bot:chat:reviewer:chat-active',
      'bot:item:reviewer:2'
    ])

    expect(items[0]).toMatchObject({
      kind: 'bot',
      source: 'bot_item',
      state: 'blocked',
      unread: false,
      title: '确认发布计划',
      question: '现在发布吗？',
      botName: 'reviewer',
      itemNumber: 1,
      target: { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-1' }
    })
    expect(items[1]).toMatchObject({
      state: 'waiting',
      target: { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-3' }
    })
    expect(items[2]).toMatchObject({
      source: 'bot_chat',
      state: 'working',
      title: '活跃会话',
      target: { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-active' }
    })
    // Missing item chat → falls back to the bot's home chat.
    expect(items[3]).toMatchObject({ state: 'working', target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home' } })

    expect(tracker.getCounts()).toMatchObject({ blocked: 1, waiting: 1, working: 2, total: 4 })
    expect(tracker.getStatus()).toMatchObject({
      enabled: true,
      ok: true,
      bots: 1,
      needsYou: 1,
      items: 4,
      lastError: null,
      lastPolledAt: T0,
      throttled: false,
      pollIntervalMs: 15_000
    })
    expect(changes).toContain('initial-poll')
    // The first poll never notifies.
    expect(notified).toHaveLength(0)
  })

  it('treats a transition into waiting as a wait-only change without Needs you notifications', async () => {
    const cli = makeCli()
    cli.bots = [bot('reviewer')]
    cli.chats = { reviewer: [] }
    cli.items = {
      reviewer: [item('reviewer', 1, { status: 'in_progress', title: '进行中任务', chat: null })]
    }
    const { tracker, changes, notified } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getCounts()).toMatchObject({ working: 1, waiting: 0, blocked: 0, needsYou: 0 })
    expect(notified).toHaveLength(0)
    changes.length = 0

    cli.items = {
      reviewer: [item('reviewer', 1, { status: 'waiting', title: '等待依赖', chat: null })]
    }
    await tracker.pollNow()
    expect(changes).toContain('poll')
    expect(tracker.getCounts()).toMatchObject({ working: 0, waiting: 1, blocked: 0, needsYou: 0 })
    expect(tracker.getStatus().needsYou).toBe(0)
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'waiting', title: '等待依赖' })
    // Entering waiting never fires the Needs you notification hook.
    expect(notified).toHaveLength(0)

    // waiting -> blocked is a real Needs you transition and notifies once.
    cli.items = {
      reviewer: [item('reviewer', 1, { status: 'needs_you', title: '确认发布', chat: null })]
    }
    await tracker.pollNow()
    expect(tracker.getCounts()).toMatchObject({ waiting: 0, blocked: 1, needsYou: 1 })
    expect(notified).toHaveLength(1)
    expect(notified[0][0]).toMatchObject({ state: 'blocked', title: '确认发布' })
  })

  it('passes the injected clock and window through polling for silent NO_REPLY chats', async () => {
    const cli = makeCli()
    cli.bots = [bot('reviewer')]
    cli.chats = {
      reviewer: [
        chat('fresh', { title: '窗口内', lastAsked: '在吗', lastSaid: null, lastActivityAt: T0 - 60_000 }),
        chat('expired', { title: '窗口外', lastAsked: '在吗', lastSaid: null, lastActivityAt: T0 - 360_000 }),
        chat('fresh-home', { home: true, title: 'Home', lastAsked: '继续', lastSaid: null, lastActivityAt: T0 - 1_000 }),
        chat('expired-home', { home: true, title: 'Home 旧', lastAsked: '继续', lastSaid: null, lastActivityAt: T0 - 360_000 })
      ]
    }
    const { tracker, nowRef } = makeTracker(cli, { activeChatWindowMs: 5 * 60_000 })
    await tracker.pollNow()
    expect(tracker.getEntries().map((i) => i.id)).toEqual([
      'bot:chat:reviewer:fresh',
      'bot:chat:reviewer:fresh-home'
    ])

    // Moving the injected clock forward expires even previously fresh chats.
    nowRef.value = T0 + 5 * 60_000 + 1_000
    await tracker.pollNow()
    expect(tracker.getEntries()).toEqual([])
  })

  it('notifies once for newly seen or changed Needs you items only after the first poll', async () => {
    const cli = makeCli()
    cli.bots = [bot('reviewer')]
    cli.items = { reviewer: [item('reviewer', 1, { status: 'needs_you', question: '第一版问题' })] }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(notified).toHaveLength(0)

    nowRef.value = T0 + 1000
    await tracker.pollNow()
    expect(notified).toHaveLength(0)

    // New Needs you item.
    cli.items = {
      reviewer: [
        item('reviewer', 1, { status: 'needs_you', question: '第一版问题' }),
        item('reviewer', 2, { status: 'needs_you', title: '新确认项' })
      ]
    }
    await tracker.pollNow()
    expect(notified).toHaveLength(1)
    expect(notified[0].map((i) => i.itemNumber)).toEqual([2])

    // Same items again → no notification.
    await tracker.pollNow()
    expect(notified).toHaveLength(1)

    // Question changed on item 1 → notified again.
    cli.items = {
      reviewer: [
        item('reviewer', 1, { status: 'needs_you', question: '第二版问题', updatedAt: T0 + 5000 }),
        item('reviewer', 2, { status: 'needs_you', title: '新确认项' })
      ]
    }
    await tracker.pollNow()
    expect(notified).toHaveLength(2)
    expect(notified[1].map((i) => i.itemNumber)).toEqual([1])
  })

  it('keeps the previous entries and reports an error when listBots fails', async () => {
    const cli = makeCli()
    cli.bots = [bot('reviewer')]
    cli.items = { reviewer: [item('reviewer', 1, { status: 'needs_you' })] }
    const { tracker, changes } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries()).toHaveLength(1)

    cli.bots = async () => {
      throw new Error('orca cli not found: orca_not_found')
    }
    await tracker.pollNow()
    expect(tracker.getEntries()).toHaveLength(1)
    expect(tracker.getStatus()).toMatchObject({ ok: false, lastError: 'orca cli not found: orca_not_found' })
    expect(changes).toContain('poll-error')
  })

  it('records per-bot errors without discarding other bots or clearing silently', async () => {
    const cli = makeCli()
    cli.bots = [bot('a'), bot('b')]
    cli.items = {
      a: [item('a', 1, { status: 'in_progress' })],
      b: async () => {
        throw new Error('b list failed')
      }
    }
    cli.chats = { a: [], b: [] }
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries().map((i) => i.id)).toEqual(['bot:item:a:1'])
    expect(tracker.getStatus().ok).toBe(false)
    expect(tracker.getStatus().lastError).toContain('b: b list failed')
  })

  it('clears entries, timers and state when disabled, and resumes when re-enabled', async () => {
    const cli = makeCli()
    cli.bots = [bot('reviewer')]
    cli.items = { reviewer: [item('reviewer', 1)] }
    const { tracker, changes, timers } = makeTracker(cli)
    tracker.start()
    await tick()
    expect(tracker.getEntries()).toHaveLength(1)
    expect(timers.timers.length).toBeGreaterThan(0)

    tracker.setEnabled(false)
    expect(tracker.getEntries()).toEqual([])
    expect(tracker.getStatus()).toMatchObject({ enabled: false, items: 0, ok: true, lastError: null })
    expect(timers.timers.every((t) => t.cleared)).toBe(true)
    expect(changes).toContain('disabled')

    const before = cli.calls.listBots
    tracker.setEnabled(true)
    expect(changes).toContain('enabled')
    await tick()
    expect(cli.calls.listBots).toBeGreaterThan(before)
    tracker.stop()
    expect(timers.timers.every((t) => t.cleared)).toBe(true)
  })

  it('does not poll at all while disabled', async () => {
    const cli = makeCli()
    cli.bots = [bot('reviewer')]
    const { tracker, timers } = makeTracker(cli, { enabled: false })
    tracker.start()
    await tracker.pollNow()
    expect(cli.calls.listBots).toBe(0)
    expect(tracker.getEntries()).toEqual([])
    expect(timers.timers).toHaveLength(0)
    tracker.stop()
  })

  it('reschedules with the throttled interval when the island hides and Orca is in front', async () => {
    const cli = makeCli()
    cli.bots = []
    const { tracker, timers, changes } = makeTracker(cli)
    tracker.start()
    await tick()
    expect(timers.timers.map((t) => t.ms)).toEqual([15_000])
    expect(timers.timers[0].cleared).toBe(false)

    const hidden: AdaptivePollState = { islandVisible: false, orcaVisible: true, orcaFocused: true }
    tracker.setAdaptiveState(hidden)
    expect(timers.timers[0].cleared).toBe(true)
    expect(timers.timers[1].ms).toBe(60_000)
    expect(tracker.getStatus()).toMatchObject({ throttled: true, pollIntervalMs: 60_000 })
    expect(changes).toContain('adaptive')

    // Same state again is a no-op (no new timer).
    const count = timers.timers.length
    tracker.setAdaptiveState(hidden)
    expect(timers.timers.length).toBe(count)

    tracker.setAdaptiveState({ islandVisible: true, orcaVisible: true, orcaFocused: true })
    expect(timers.timers[1].cleared).toBe(true)
    expect(timers.timers[2].ms).toBe(15_000)
    expect(tracker.getStatus()).toMatchObject({ throttled: false, pollIntervalMs: 15_000 })
    tracker.stop()
  })

  it('coalesces concurrent pollNow calls and runs one follow-up poll', async () => {
    const cli = makeCli()
    let resolveBots: (value: CliBotInfo[]) => void = () => {}
    cli.bots = () =>
      new Promise<CliBotInfo[]>((resolve) => {
        resolveBots = resolve
      })
    const { tracker } = makeTracker(cli)
    tracker.start()
    const first = tracker.pollNow()
    const second = tracker.pollNow()
    expect(second).toBe(first)
    resolveBots([])
    await first
    // The pending flag schedules exactly one follow-up run, not one per caller.
    await waitUntil(() => cli.calls.listBots === 2)
    expect(cli.calls.listBots).toBe(2)
    tracker.stop()
  })

  it('respects the maxBots cap and skips paused bots', async () => {
    const cli = makeCli()
    cli.bots = [bot('p'), bot('a', { paused: true }), bot('b'), bot('c')]
    const { tracker } = makeTracker(cli, { maxBots: 2 })
    await tracker.pollNow()
    expect(cli.calls.listItems.map((c) => c.bot)).toEqual(['p', 'b'])
  })

  it('filters remote paired bots when enableRemoteMonitor is false and never polls them', async () => {
    const cli = makeCli()
    cli.bots = [
      bot('remote-1', { remote: true, server: { name: 'remote-a', on: 'remote-a' } }),
      bot('remote-2', { remote: true, server: { name: 'remote-a', on: 'remote-a' } }),
      bot('local-a'),
      bot('local-b')
    ]
    cli.chats = { 'local-a': [], 'local-b': [] }
    const { tracker } = makeTracker(cli, { maxBots: 2, enableRemoteMonitor: false })
    await tracker.pollNow()
    expect(cli.calls.listItems.map((c) => c.bot)).toEqual(['local-a', 'local-b'])
    expect(cli.calls.listChats.map((c) => c.bot)).toEqual(['local-a', 'local-b'])
    expect(tracker.getStatus()).toMatchObject({ ok: true, bots: 2, lastError: null })
  })

  it('shows a running Home chat as working but not completed chats', async () => {
    const cli = makeCli()
    cli.bots = [bot('reviewer')]
    cli.chats = {
      reviewer: [
        chat('home', { home: true, lastAsked: '执行发布', lastSaid: null }),
        chat('done-chat', { lastAsked: '帮我看看', lastSaid: '已完成' })
      ]
    }
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries().map((i) => i.id)).toEqual(['bot:chat:reviewer:home'])
    expect(tracker.getEntries()[0]).toMatchObject({ state: 'working', target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home' } })
  })
})

function remoteBot(name: string, server = { name: 'remote-a', on: 'remote-a' }, partial: Partial<CliBotInfo> = {}): CliBotInfo {
  return bot(name, { remote: true, server, ...partial })
}

describe('BotTracker remote bots', () => {
  it('polls paired remote bots with --environment and labels their rows', async () => {
    const cli = makeCli()
    cli.bots = [bot('local-bot'), remoteBot('RemoteBot')]
    cli.chats = {
      'local-bot': [],
      RemoteBot: [
        chat('chat-r', { title: '远程会话', lastAsked: '整理发布说明', lastSaid: null, lastActivityAt: T0 - 1000 })
      ]
    }
    cli.items = {
      'local-bot': [],
      RemoteBot: [
        item('RemoteBot', 4, {
          status: 'needs_you',
          title: '远程确认',
          question: '现在执行吗？',
          chat: { id: 'chat-4', title: '远程任务' }
        })
      ]
    }
    const { tracker, notified } = makeTracker(cli)
    await tracker.pollNow()

    const entries = tracker.getEntries()
    const itemRow = entries.find((row) => row.id === 'bot:item:remote-a:RemoteBot:4')!
    expect(itemRow).toMatchObject({
      kind: 'bot',
      source: 'bot_item',
      state: 'blocked',
      title: '远程确认',
      question: '现在执行吗？',
      hostLabel: 'remote-a',
      botName: 'RemoteBot',
      itemNumber: 4,
      agent: 'claude',
      target: { type: 'bot_chat', bot: 'RemoteBot', chatId: 'chat-4', environment: 'remote-a' }
    })
    expect(itemRow.subtitle).toContain('远程 remote-a')
    expect(itemRow.subtitle).toContain('RemoteBot')

    const chatRow = entries.find((row) => row.id === 'bot:chat:remote-a:RemoteBot:chat-r')!
    expect(chatRow).toMatchObject({
      state: 'working',
      hostLabel: 'remote-a',
      target: { type: 'bot_chat', bot: 'RemoteBot', chatId: 'chat-r', environment: 'remote-a' }
    })
    expect(chatRow.subtitle).toContain('远程 remote-a')

    expect(cli.calls.listChats).toContainEqual({ bot: 'RemoteBot', options: { environment: 'remote-a' } })
    expect(cli.calls.listItems).toContainEqual({
      bot: 'RemoteBot',
      options: { limit: 50, environment: 'remote-a' }
    })
    // Local bot calls keep the original options shape.
    expect(cli.calls.listChats).toContainEqual({ bot: 'local-bot', options: undefined })
    expect(cli.calls.listItems).toContainEqual({ bot: 'local-bot', options: { limit: 50 } })
    expect(tracker.getStatus()).toMatchObject({ ok: true, bots: 2, remoteBots: 1 })
    // First poll stays quiet.
    expect(notified).toEqual([])
  })

  it('keeps local and remote quotas isolated and bounded by concurrency', async () => {
    const cli = makeCli()
    cli.bots = [
      bot('local-a'),
      bot('local-b'),
      remoteBot('remote-1'),
      remoteBot('remote-2')
    ]
    const active = { current: 0, max: 0, order: [] as string[] }
    const originalChats = cli.listChats.bind(cli)
    const originalItems = cli.listItems.bind(cli)
    cli.listChats = async (name, options) => {
      active.order.push(name)
      active.current += 1
      active.max = Math.max(active.max, active.current)
      await new Promise((resolve) => setTimeout(resolve, 4))
      active.current -= 1
      return originalChats(name, options)
    }
    cli.listItems = async (name, options) => {
      active.current += 1
      active.max = Math.max(active.max, active.current)
      await new Promise((resolve) => setTimeout(resolve, 4))
      active.current -= 1
      return originalItems(name, options)
    }
    const { tracker } = makeTracker(cli, { maxBots: 1, maxRemoteBots: 1, concurrency: 4, remoteConcurrency: 3 })
    await tracker.pollNow()
    expect(cli.calls.listItems.map((c) => c.bot).sort()).toEqual(['local-a', 'remote-1'])
    expect(active.max).toBeLessThanOrEqual(4)
    expect(tracker.getStatus()).toMatchObject({ bots: 2, remoteBots: 1 })
  })

  it('P1-4 commits local bots/notifications immediately and keeps local polling while a remote bot hangs', async () => {
    const cli = makeCli()
    cli.bots = [bot('local-a'), remoteBot('remote-1')]
    cli.chats = { 'local-a': [] }
    cli.items = { 'local-a': [] }
    let firstRemote = true
    let releaseRemote: () => void = () => {}
    cli.chats['remote-1'] = () => {
      if (!firstRemote) return []
      firstRemote = false
      return new Promise<CliBotChat[]>((resolve) => {
        releaseRemote = () => resolve([])
      })
    }
    const { tracker, timers, notified } = makeTracker(cli)
    tracker.start()
    await waitUntil(() => timers.timers.length > 0 && cli.calls.listItems.some((c) => c.bot === 'local-a'))
    expect(cli.calls.listChats.filter((c) => c.bot === 'remote-1')).toHaveLength(1)

    // New local Needs you item while the first remote poll is still hanging.
    cli.items['local-a'] = [item('local-a', 1, { status: 'needs_you', title: '本地待确认' })]
    timers.timers[0].cleared = true
    timers.timers[0].callback()
    await waitUntil(() => notified.length === 1)
    expect(notified[0][0]).toMatchObject({ id: 'bot:item:local-a:1', state: 'blocked' })
    expect(tracker.getEntries().some((entry) => entry.id === 'bot:item:local-a:1')).toBe(true)
    // The next local poll ran despite the hanging remote server.
    expect(cli.calls.listItems.filter((c) => c.bot === 'local-a').length).toBeGreaterThanOrEqual(2)

    releaseRemote()
    await tick()
    tracker.stop()
    expect(timers.timers[1].cleared).toBe(true)
  })

  it('backs off per remote server (30s -> 60s -> 120s cap) without blocking local bots or flooding logs', async () => {
    const cli = makeCli()
    cli.bots = [bot('local-bot'), remoteBot('RemoteBot', { name: 'remote-a', on: 'remote-a' })]
    cli.chats = { 'local-bot': [] }
    cli.items = { 'local-bot': [] }
    const offline = async (): Promise<CliBotChat[]> => {
      throw new Error('remote-a unreachable')
    }
    cli.chats['RemoteBot'] = offline
    cli.items['RemoteBot'] = async () => {
      throw new Error('remote-a unreachable')
    }
    const logs: string[] = []
    const { tracker, nowRef } = makeTracker(cli, { log: (message) => logs.push(message) })

    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'local-bot')).toHaveLength(1)
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(1)
    expect(tracker.getStatus().lastError).toContain('remote-a unreachable')
    expect(tracker.getStatus()).toMatchObject({ bots: 2, remoteBots: 1 })
    expect(logs).toHaveLength(1)

    // Within the 30s backoff window the offline server is skipped entirely,
    // while the local bot keeps polling.
    nowRef.value = T0 + 29_999
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(1)
    expect(cli.calls.listChats.filter((c) => c.bot === 'local-bot')).toHaveLength(2)
    expect(logs).toHaveLength(1)
    expect(tracker.getStatus().lastError).toContain('remote-a unreachable')
    expect(tracker.getStatus().ok).toBe(false)

    // Failure 2 -> 60s backoff.
    nowRef.value = T0 + 30_000
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(2)
    expect(logs).toHaveLength(2)
    nowRef.value = T0 + 30_000 + 59_999
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(2)

    // Failure 3 -> 120s cap.
    nowRef.value = T0 + 30_000 + 60_000
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(3)
    expect(logs).toHaveLength(3)
    nowRef.value = T0 + 30_000 + 60_000 + 119_999
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(3)

    // Further failures at the 120s cap stay silent.
    nowRef.value = T0 + 30_000 + 60_000 + 120_000
    await tracker.pollNow()
    nowRef.value = T0 + 30_000 + 60_000 + 240_000
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(5)
    expect(logs).toHaveLength(3)

    // Recovery resets the server and clears the backoff.
    cli.chats['RemoteBot'] = [chat('chat-r', { title: '恢复', lastAsked: '回来了', lastSaid: null, lastActivityAt: nowRef.value - 1000 })]
    cli.items['RemoteBot'] = []
    nowRef.value += 120_000
    await tracker.pollNow()
    expect(tracker.getStatus().lastError).toBeNull()
    expect(tracker.getEntries().some((row) => row.id === 'bot:chat:remote-a:RemoteBot:chat-r')).toBe(true)
  })

  it('does not read local ~/.orca/bots avatars for remote bots', async () => {
    const cli = makeCli()
    cli.bots = [bot('local-bot'), remoteBot('RemoteBot')]
    cli.items = {
      'local-bot': [item('local-bot', 1, { status: 'in_progress', chat: null })],
      RemoteBot: [item('RemoteBot', 2, { status: 'in_progress', chat: null })]
    }
    const record = {
      id: 'id-local-bot',
      name: 'local-bot',
      folder: 'local-bot',
      avatarKey: 'mascot:A1',
      avatarEmoji: '🤖'
    }
    const remoteRecord = {
      id: 'id-RemoteBot',
      name: 'RemoteBot',
      folder: 'RemoteBot',
      avatarKey: 'mascot:A2',
      avatarEmoji: '🛰️'
    }
    const avatars = {
      async refresh() {
        return {
          byId: new Map([
            [record.id, record],
            [remoteRecord.id, remoteRecord]
          ]),
          byName: new Map([
            [record.name, record],
            [remoteRecord.name, remoteRecord]
          ]),
          dataUris: {}
        }
      }
    }
    const { tracker } = makeTracker(cli, { avatars })
    await tracker.pollNow()
    const rows = tracker.getEntries()
    const localRow = rows.find((row) => row.id === 'bot:item:local-bot:1')!
    const remoteRow = rows.find((row) => row.id === 'bot:item:remote-a:RemoteBot:2')!
    expect(localRow.avatarKey).toBe('mascot:A1')
    expect(localRow.avatarEmoji).toBe('🤖')
    expect(remoteRow.avatarKey).toBeUndefined()
    expect(remoteRow.avatarEmoji).toBeUndefined()
    expect(remoteRow.agent).toBe('claude')
  })

  it('respects the enableRemoteMonitor toggle at runtime', async () => {
    const cli = makeCli()
    cli.bots = [bot('local-bot'), remoteBot('RemoteBot')]
    cli.items = {
      'local-bot': [],
      RemoteBot: [item('RemoteBot', 3, { status: 'in_progress', chat: null })]
    }
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries().some((row) => row.hostLabel === 'remote-a')).toBe(true)

    tracker.setRemoteMonitorEnabled(false)
    expect(tracker.getEntries().some((row) => row.hostLabel === 'remote-a')).toBe(false)
    expect(tracker.getStatus().remoteBots).toBe(0)
    const beforeRemoteCalls = cli.calls.listChats.filter((c) => c.bot === 'RemoteBot').length
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(beforeRemoteCalls)

    tracker.setRemoteMonitorEnabled(true)
    await tracker.pollNow()
    expect(tracker.getEntries().some((row) => row.id === 'bot:item:remote-a:RemoteBot:3')).toBe(true)
  })

  it('rejects invalid remote server selectors without spawning remote calls', async () => {
    const cli = makeCli()
    cli.bots = [bot('local-bot'), remoteBot('RemoteBot', { name: 'bad name', on: 'bad name' })]
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(cli.calls.listChats.some((c) => c.bot === 'RemoteBot')).toBe(false)
    expect(tracker.getStatus().lastError).toContain('无效的远程服务器选择器')
    expect(tracker.getEntries()).toEqual([])
  })
})

describe('BotTracker P1/P2 regressions', () => {
  it('P1-2 preserves previousNeedsYou across failures/backoff and never re-notifies on recovery', async () => {
    const cli = makeCli()
    cli.bots = [bot('local'), remoteBot('RemoteBot', { name: 'remote-a', on: 'remote-a' })]
    cli.chats = { local: [] }
    cli.items = { local: [] }
    let online = true
    cli.chats['RemoteBot'] = async () => {
      if (!online) throw new Error('remote-a down')
      return []
    }
    cli.items['RemoteBot'] = async () => {
      if (!online) throw new Error('remote-a down')
      return [item('RemoteBot', 1, { status: 'needs_you', title: '远程确认' })]
    }
    const { tracker, notified, nowRef } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getEntries().some((row) => row.id === 'bot:item:remote-a:RemoteBot:1')).toBe(true)
    expect(notified).toEqual([])

    online = false
    nowRef.value = T0 + 1_000
    await tracker.pollNow()
    expect(tracker.getEntries()).toEqual([])
    expect(notified).toEqual([])

    // Skipped inside the 30 s backoff window.
    const callsBeforeSkip = cli.calls.listChats.filter((c) => c.bot === 'RemoteBot').length
    nowRef.value = T0 + 10_000
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(callsBeforeSkip)

    // Recovery at failure-completion + 30 s returns the same Needs you item silently.
    online = true
    nowRef.value = T0 + 31_000
    await tracker.pollNow()
    expect(tracker.getEntries().some((row) => row.id === 'bot:item:remote-a:RemoteBot:1')).toBe(true)
    expect(notified).toEqual([])
  })

  it('P1-2/P2 does not re-notify existing Needs you items when remote monitoring is toggled back on', async () => {
    const cli = makeCli()
    cli.bots = [remoteBot('RemoteBot', { name: 'remote-a', on: 'remote-a' })]
    cli.chats = { RemoteBot: [] }
    cli.items = { RemoteBot: [item('RemoteBot', 1, { status: 'needs_you' })] }
    const { tracker, notified } = makeTracker(cli)
    await tracker.pollNow()
    expect(notified).toEqual([])

    tracker.setRemoteMonitorEnabled(false)
    expect(tracker.getEntries()).toEqual([])
    tracker.setRemoteMonitorEnabled(true)
    await tracker.pollNow()
    expect(tracker.getEntries().some((row) => row.id === 'bot:item:remote-a:RemoteBot:1')).toBe(true)
    expect(notified).toEqual([])
  })

  it('P1-3 discards in-flight polls after setEnabled(false), stop() and setRemoteMonitorEnabled(false)', async () => {
    // setEnabled(false) while listBots is pending.
    const cli = makeCli()
    let resolveBots: (value: CliBotInfo[]) => void = () => {}
    cli.bots = () =>
      new Promise<CliBotInfo[]>((resolve) => {
        resolveBots = resolve
      })
    const { tracker } = makeTracker(cli)
    const pending = tracker.pollNow()
    await waitUntil(() => cli.calls.listBots === 1)
    tracker.setEnabled(false)
    resolveBots([bot('local-a')])
    await pending
    expect(tracker.getEntries()).toEqual([])
    expect(tracker.getStatus()).toMatchObject({ enabled: false, items: 0 })

    // stop() while started poll is pending.
    const cli2 = makeCli()
    let resolveBots2: (value: CliBotInfo[]) => void = () => {}
    cli2.bots = () =>
      new Promise<CliBotInfo[]>((resolve) => {
        resolveBots2 = resolve
      })
    const { tracker: t2 } = makeTracker(cli2)
    t2.start()
    const pending2 = t2.pollNow()
    await waitUntil(() => cli2.calls.listBots === 1)
    t2.stop()
    resolveBots2([bot('local-a')])
    await pending2
    expect(t2.getEntries()).toEqual([])
    expect(t2.isStarted).toBe(false)

    // Disabling remote monitoring while a remote bot call is pending must not
    // let the late remote row commit; the local row already committed stays.
    const cli3 = makeCli()
    cli3.bots = [bot('local-a'), remoteBot('RemoteBot', { name: 'remote-a', on: 'remote-a' })]
    cli3.chats = { 'local-a': [], RemoteBot: [] }
    cli3.items = {
      'local-a': [item('local-a', 1, { status: 'in_progress', chat: null })],
      RemoteBot: [item('RemoteBot', 2, { status: 'needs_you' })]
    }
    let remoteChatCalls = 0
    let resolveRemoteChats: () => void = () => {}
    cli3.chats['RemoteBot'] = () => {
      remoteChatCalls += 1
      if (remoteChatCalls > 1) return []
      return new Promise<CliBotChat[]>((resolve) => {
        resolveRemoteChats = () => resolve([])
      })
    }
    const { tracker: t3 } = makeTracker(cli3)
    const pending3 = t3.pollNow()
    await waitUntil(() => t3.getEntries().some((row) => row.id === 'bot:item:local-a:1'))
    await waitUntil(() => remoteChatCalls === 1)
    t3.setRemoteMonitorEnabled(false)
    resolveRemoteChats()
    await pending3
    expect(t3.getEntries().some((row) => row.hostLabel)).toBe(false)
    expect(t3.getEntries().some((row) => row.id === 'bot:item:local-a:1')).toBe(true)
    expect(remoteChatCalls).toBe(1)
  })

  it('P1-4 measures remote bot backoff from failure completion time', async () => {
    const cli = makeCli()
    cli.bots = [bot('local'), remoteBot('RemoteBot', { name: 'remote-a', on: 'remote-a' })]
    cli.chats = { local: [] }
    cli.items = { local: [] }
    let rejectChats: (error: unknown) => void = () => {}
    let rejectItems: (error: unknown) => void = () => {}
    cli.chats['RemoteBot'] = () =>
      new Promise<CliBotChat[]>((_resolve, reject) => {
        rejectChats = reject
      })
    cli.items['RemoteBot'] = () =>
      new Promise<CliItem[]>((_resolve, reject) => {
        rejectItems = reject
      })
    const { tracker, nowRef } = makeTracker(cli)
    const pending = tracker.pollNow()
    await waitUntil(() => cli.calls.listChats.filter((c) => c.bot === 'RemoteBot').length === 1)
    // The remote call hangs for 20 s before failing.
    nowRef.value = T0 + 20_000
    rejectChats(new Error('timeout'))
    await waitUntil(() => cli.calls.listItems.filter((c) => c.bot === 'RemoteBot').length === 1)
    rejectItems(new Error('timeout'))
    await pending
    expect(tracker.getStatus().lastError).toContain('timeout')

    // If backoff used pollStart (T0), a retry would be allowed at T0 + 30 s.
    // Using failure completion (T0 + 20 s), it must still be skipped at +49.999 s.
    nowRef.value = T0 + 49_999
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(1)

    cli.chats['RemoteBot'] = () => []
    cli.items['RemoteBot'] = () => []
    nowRef.value = T0 + 50_000
    await tracker.pollNow()
    expect(cli.calls.listChats.filter((c) => c.bot === 'RemoteBot')).toHaveLength(2)
  })

  it('P1-4 uses independent local (4)/remote (3) concurrency gates', async () => {
    const cli = makeCli()
    cli.bots = [
      bot('local-1'),
      remoteBot('remote-1'),
      remoteBot('remote-2'),
      remoteBot('remote-3')
    ]
    const localActive = { current: 0, max: 0 }
    const remoteActive = { current: 0, max: 0 }
    cli.listChats = async (name) => {
      const counter = name.startsWith('remote') ? remoteActive : localActive
      counter.current += 1
      counter.max = Math.max(counter.max, counter.current)
      await new Promise((resolve) => setTimeout(resolve, 10))
      counter.current -= 1
      return []
    }
    cli.listItems = async () => []
    const { tracker } = makeTracker(cli, { concurrency: 1, remoteConcurrency: 3 })
    await tracker.pollNow()
    expect(localActive.max).toBe(1)
    expect(remoteActive.max).toBeLessThanOrEqual(3)
    expect(remoteActive.max).toBeGreaterThanOrEqual(2)
  })

  it('P1-4/P2 keeps 16 local + 16 remote quotas and validates selectors before slicing', async () => {
    const cli = makeCli()
    const localBots = Array.from({ length: 18 }, (_, index) => bot(`local-${index}`))
    const remoteBots = Array.from({ length: 18 }, (_, index) =>
      remoteBot(`remote-${index}`, { name: `remote-${index}`, on: `remote-${index}` })
    )
    cli.bots = [remoteBot('bad', { name: 'bad name', on: 'bad name' }), ...remoteBots, ...localBots]
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    const polledLocal = cli.calls.listItems.filter((c) => c.bot.startsWith('local-'))
    const polledRemote = cli.calls.listItems.filter((c) => c.bot.startsWith('remote-'))
    expect(polledLocal).toHaveLength(16)
    expect(polledRemote).toHaveLength(16)
    expect(cli.calls.listItems.some((c) => c.bot === 'bad')).toBe(false)
    expect(tracker.getStatus()).toMatchObject({ bots: 32, remoteBots: 16 })
    expect(tracker.getStatus().lastError).toContain('无效的远程服务器选择器')
  })

  it('P2 falls back from empty/invalid server.on to server.name consistently with RemoteTracker', async () => {
    const cli = makeCli()
    cli.bots = [
      remoteBot('RB1', { name: 'remote-a', on: '' }),
      remoteBot('RB2', { name: 'remote-b', on: 'bad/selector' })
    ]
    cli.items = {
      RB1: [item('RB1', 1, { status: 'in_progress', chat: { id: 'chat-r1', title: 'r1' } })],
      RB2: [item('RB2', 2, { status: 'in_progress', chat: { id: 'chat-r2', title: 'r2' } })]
    }
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(cli.calls.listChats).toContainEqual({ bot: 'RB1', options: { environment: 'remote-a' } })
    expect(cli.calls.listChats).toContainEqual({ bot: 'RB2', options: { environment: 'remote-b' } })
    const row1 = tracker.getEntries().find((row) => row.botName === 'RB1')!
    const row2 = tracker.getEntries().find((row) => row.botName === 'RB2')!
    expect(row1).toMatchObject({
      hostLabel: 'remote-a',
      target: { type: 'bot_chat', environment: 'remote-a' }
    })
    expect(row2).toMatchObject({
      hostLabel: 'remote-b',
      target: { type: 'bot_chat', environment: 'remote-b' }
    })
  })

  it('P2 prunes stale remote backoff records when a server disappears and clears status errors', async () => {
    const cli = makeCli()
    cli.bots = [remoteBot('RemoteBot', { name: 'remote-a', on: 'remote-a' })]
    cli.chats['RemoteBot'] = async () => {
      throw new Error('remote-a down')
    }
    cli.items['RemoteBot'] = async () => {
      throw new Error('remote-a down')
    }
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getStatus().lastError).toContain('remote-a down')

    cli.bots = [bot('local')]
    cli.chats['local'] = []
    cli.items['local'] = []
    await tracker.pollNow()
    expect(tracker.getStatus()).toMatchObject({ ok: true, lastError: null, remoteBots: 0 })
  })
})

describe('BotTracker remote target ids and environment resolution (Issue #21)', () => {
  it('adds botId and resolved environmentId to remote bot_chat and bot_item targets', async () => {
    const cli = makeCli()
    cli.bots = [remoteBot('RemoteAlpha', { name: 'remote-a', on: 'runtime:env-a' })]
    cli.chats = {
      RemoteAlpha: [
        chat('chat-r', { title: '远程会话', lastAsked: '整理发布', lastSaid: null, lastActivityAt: T0 - 1000 })
      ]
    }
    cli.items = {
      RemoteAlpha: [
        item('RemoteAlpha', 4, {
          status: 'needs_you',
          title: '远程确认',
          chat: { id: 'chat-4', title: '远程任务' }
        })
      ]
    }
    const resolved: string[] = []
    const { tracker } = makeTracker(cli, {
      resolveEnvironmentId: (selector) => {
        resolved.push(selector)
        return selector === 'runtime:env-a' ? 'env-a' : undefined
      }
    })
    await tracker.pollNow()

    expect(resolved).toContain('runtime:env-a')
    const itemRow = tracker.getEntries().find((row) => row.id === 'bot:item:runtime:env-a:RemoteAlpha:4')!
    expect(itemRow.target).toEqual({
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-4',
      environment: 'runtime:env-a',
      botId: 'id-RemoteAlpha',
      environmentId: 'env-a'
    })
    const chatRow = tracker.getEntries().find((row) => row.id === 'bot:chat:runtime:env-a:RemoteAlpha:chat-r')!
    expect(chatRow.target).toEqual({
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-r',
      environment: 'runtime:env-a',
      botId: 'id-RemoteAlpha',
      environmentId: 'env-a'
    })
  })

  it('omits environmentId when the resolver is missing or returns undefined', async () => {
    const cli = makeCli()
    cli.bots = [remoteBot('RemoteAlpha', { name: 'remote-a', on: 'remote-a' })]
    cli.chats = {
      RemoteAlpha: [
        chat('chat-r', { lastAsked: '整理发布', lastSaid: null, lastActivityAt: T0 - 1000 })
      ]
    }
    const { tracker } = makeTracker(cli, { resolveEnvironmentId: () => undefined })
    await tracker.pollNow()
    const chatRow = tracker.getEntries().find((row) => row.id === 'bot:chat:remote-a:RemoteAlpha:chat-r')!
    expect(chatRow.target).toMatchObject({
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      chatId: 'chat-r',
      environment: 'remote-a',
      botId: 'id-RemoteAlpha'
    })
    expect(chatRow.target && 'environmentId' in chatRow.target).toBe(false)
  })

  it('keeps local Bot targets intact with botId and no environment fields', async () => {
    const cli = makeCli()
    cli.bots = [bot('local-bot')]
    cli.items = {
      'local-bot': [
        item('local-bot', 1, { status: 'needs_you', chat: { id: 'chat-1', title: '本地任务' } })
      ]
    }
    const { tracker } = makeTracker(cli, { resolveEnvironmentId: () => 'should-not-apply' })
    await tracker.pollNow()
    const row = tracker.getEntries().find((entry) => entry.id === 'bot:item:local-bot:1')!
    expect(row.target).toEqual({
      type: 'bot_chat',
      bot: 'local-bot',
      chatId: 'chat-1',
      botId: 'id-local-bot'
    })
  })

  it('resolves remote Bot ids by selector for RemoteTracker callbacks', async () => {
    const cli = makeCli()
    cli.bots = [
      bot('local-bot'),
      remoteBot('RemoteAlpha', { name: 'server-a', on: 'runtime:env-a' }),
      remoteBot('RemoteBeta', { name: 'server-b', on: '' })
    ]
    const { tracker } = makeTracker(cli)
    await tracker.pollNow()
    expect(tracker.getRemoteBotId('runtime:env-a', 'RemoteAlpha')).toBe('id-RemoteAlpha')
    // Resolution is consistent whether the selector came from RemoteTracker's
    // environment name or the bot's server.on form.
    expect(tracker.getRemoteBotId('server-a', 'RemoteAlpha')).toBe('id-RemoteAlpha')
    expect(tracker.getRemoteBotId('server-b', 'RemoteBeta')).toBe('id-RemoteBeta')
    expect(tracker.getRemoteBotId('runtime:env-a', 'RemoteBeta')).toBeUndefined()
    expect(tracker.getRemoteBotId('unknown-server', 'RemoteAlpha')).toBeUndefined()
    expect(tracker.getRemoteBotId('local', 'local-bot')).toBeUndefined()
    expect(tracker.getRemoteBotId('', 'RemoteAlpha')).toBeUndefined()
    expect(tracker.getRemoteBotId('runtime:env-a', '')).toBeUndefined()
  })
})
describe('BotTracker remote Bot discovery and avatar fields', () => {
  it('retains avatar/avatarColor in latestBots and exposes only discovered remote Bots', async () => {
    const cli = makeCli()
    cli.bots = [
      bot('local-bot', { avatar: 'mascot:A1', avatarColor: '#112233' }),
      remoteBot('RemoteAlpha', { name: 'server-a', on: 'server-a' }, {
        avatar: 'mascot:B2',
        avatarColor: '#aabbcc'
      }),
      remoteBot('RemoteEmoji', { name: 'server-b', on: 'server-b' }, { avatar: '🦄' }),
      remoteBot('PausedRemote', { name: 'server-a', on: 'server-a' }, {
        avatar: 'mascot:A1',
        paused: true
      }),
      bot('BadSelector', {
        remote: true,
        server: { name: 'bad server!', on: 'bad server!' },
        avatar: 'mascot:A1'
      })
    ]
    cli.items = { 'local-bot': [], RemoteAlpha: [], RemoteEmoji: [], PausedRemote: [] }
    cli.chats = { 'local-bot': [], RemoteAlpha: [], RemoteEmoji: [], PausedRemote: [] }
    const { tracker } = makeTracker(cli)
    expect(tracker.getRemoteBots()).toEqual([])

    await tracker.pollNow()
    expect(tracker.getRemoteBots()).toEqual([
      {
        id: 'id-RemoteAlpha',
        name: 'RemoteAlpha',
        server: { name: 'server-a', on: 'server-a' },
        selector: 'server-a',
        avatar: 'mascot:B2',
        avatarColor: '#aabbcc'
      },
      {
        id: 'id-RemoteEmoji',
        name: 'RemoteEmoji',
        server: { name: 'server-b', on: 'server-b' },
        selector: 'server-b',
        avatar: '🦄'
      },
      {
        id: 'id-PausedRemote',
        name: 'PausedRemote',
        server: { name: 'server-a', on: 'server-a' },
        selector: 'server-a',
        avatar: 'mascot:A1'
      }
    ])
    expect(tracker.getRemoteBots().some((entry) => entry.name === 'local-bot')).toBe(false)
    expect(tracker.getRemoteBots().some((entry) => entry.name === 'BadSelector')).toBe(false)

    // A failed poll keeps the previously discovered remote bots and their avatar fields.
    cli.bots = async () => {
      throw new Error('cli failed')
    }
    await tracker.pollNow()
    expect(tracker.getRemoteBots().map((entry) => [entry.name, entry.avatar])).toEqual([
      ['RemoteAlpha', 'mascot:B2'],
      ['RemoteEmoji', '🦄'],
      ['PausedRemote', 'mascot:A1']
    ])
  })
})

describe('bot tracker localization (en / zh-CN / ko / ja)', () => {
  it('re-localizes existing poll errors and uses the localized list separator live', async () => {
    const cli = makeCli()
    cli.bots = [bot('a'), bot('b')]
    cli.chats = { a: [], b: [] }
    cli.items = {
      a: async () => {
        throw new OrcaCliError('cli_timeout', 'orca 命令行执行超时。', 'cli.error.timeout')
      },
      b: async () => {
        throw new OrcaCliError('cli_timeout', 'orca 命令行执行超时。', 'cli.error.timeout')
      }
    }
    const lang = { value: 'zh-CN' as 'zh-CN' | 'en' | 'ko' | 'ja' }
    const { tracker } = makeTracker(cli, { getLanguage: () => lang.value })
    await tracker.pollNow()
    const zhError = tracker.getStatus().lastError ?? ''
    expect(zhError).toBe('a: cli_timeout: orca 命令行执行超时。；b: cli_timeout: orca 命令行执行超时。')
    expect(zhError).toContain('；')
    // Switching language re-localizes the stored structured errors immediately
    // without waiting for another poll.
    lang.value = 'en'
    const enError = tracker.getStatus().lastError ?? ''
    expect(enError).toBe('a: cli_timeout: The orca CLI timed out.; b: cli_timeout: The orca CLI timed out.')
    expect(enError).not.toContain('；')
    lang.value = 'ja'
    expect(tracker.getStatus().lastError).toContain('orca コマンドラインがタイムアウトしました。')
    lang.value = 'ko'
    expect(tracker.getStatus().lastError).toContain('orca 명령줄 실행 시간이 초과되었습니다.')
  })

  it('re-localizes existing fallback titles and subtitles immediately when the language changes', async () => {
    const cli = makeCli()
    cli.bots = [bot('Tao')]
    cli.chats = {
      Tao: [chat('c1', { title: null, lastAsked: '在吗？', lastSaid: null, lastActivityAt: T0 - 1000 })]
    }
    cli.items = {
      Tao: [item('Tao', 3, { title: '', question: null, status: 'in_progress', chat: null })]
    }
    const lang = { value: 'zh-CN' as 'zh-CN' | 'en' | 'ko' | 'ja' }
    const { tracker } = makeTracker(cli, { getLanguage: () => lang.value })
    await tracker.pollNow()
    const bySource = (source: string): IslandItemView =>
      tracker.getEntries().find((entry) => entry.source === source)!
    expect(bySource('bot_chat')).toMatchObject({
      title: '未命名 Bot 会话',
      subtitle: 'Bot 会话 · Tao'
    })
    expect(bySource('bot_item')).toMatchObject({ title: 'Tao 事项 #3' })

    lang.value = 'en'
    expect(bySource('bot_chat')).toMatchObject({
      title: 'Untitled Bot chat',
      subtitle: 'Bot chat · Tao'
    })
    expect(bySource('bot_item')).toMatchObject({ title: 'Tao item #3' })
    lang.value = 'ko'
    expect(bySource('bot_chat')).toMatchObject({ title: '이름 없는 Bot 대화' })
    expect(bySource('bot_item')).toMatchObject({ title: 'Tao 항목 #3' })
    lang.value = 'ja'
    expect(bySource('bot_chat')).toMatchObject({
      title: '無題の Bot チャット',
      subtitle: 'Bot チャット · Tao'
    })
    expect(bySource('bot_item')).toMatchObject({ title: 'Tao の項目 #3' })
  })
})

describe('bot tracker Needs-you notification localization', () => {
  it('passes localized fallback titles to onNeedsYou in en / ko / ja (zero Chinese)', async () => {
    for (const [language, expectedTitle] of [
      ['en', 'Tao item #4'],
      ['ko', 'Tao 항목 #4'],
      ['ja', 'Tao の項目 #4']
    ] as const) {
      const cli = makeCli()
      cli.bots = [bot('Tao')]
      cli.chats = { Tao: [] }
      cli.items = { Tao: [] }
      const { tracker, notified } = makeTracker(cli, { getLanguage: () => language })
      await tracker.pollNow()
      expect(notified).toHaveLength(0)
      {
        cli.items = {
          Tao: [
            item('Tao', 4, {
              title: '',
              question: null,
              description: null,
              status: 'needs_you',
              rawStatus: 'needs_you',
              updatedAt: T0 + 1000
            })
          ]
        }
      }
      await tracker.pollNow()
      expect(notified, language).toHaveLength(1)
      const fresh = notified[0][0]
      expect(fresh.title, language).toBe(expectedTitle)
      if (language === 'en') expect(fresh.title, language).not.toMatch(/[\u4e00-\u9fff]/)
      expect(fresh.subtitle, language).toBe('Bot · Tao · #4')
      expect(fresh.question, language).toBeUndefined()
      // The notification body fallback in main.ts uses item.title, so this is
      // exactly what would be sent when question is empty.
      expect(fresh.title, language).not.toContain('事项')
    }
  })
})
