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

interface FakeCli extends BotCli {
  calls: { listBots: number; listItems: { bot: string; options: unknown }[]; listChats: { bot: string; options: unknown }[] }
  bots: CliBotInfo[] | (() => Promise<CliBotInfo[]>)
  items: Record<string, CliItem[] | (() => Promise<CliItem[]>)>
  chats: Record<string, CliBotChat[] | (() => Promise<CliBotChat[]>)>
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
    // Rank: blocked, then working (ties broken by id: bot:chat < bot:item), then waiting.
    expect(items.map((i) => i.id)).toEqual([
      'bot:item:reviewer:1',
      'bot:chat:reviewer:chat-active',
      'bot:item:reviewer:2',
      'bot:item:reviewer:3'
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
    // Missing item chat → falls back to the bot's home chat.
    expect(items[1]).toMatchObject({
      source: 'bot_chat',
      state: 'working',
      title: '活跃会话',
      target: { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-active' }
    })
    expect(items[2]).toMatchObject({ state: 'working', target: { type: 'bot_chat', bot: 'reviewer', chatId: 'home' } })
    expect(items[3]).toMatchObject({ state: 'waiting', target: { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-3' } })

    expect(tracker.getCounts()).toMatchObject({ blocked: 1, waiting: 1, working: 2, total: 4 })
    expect(tracker.getStatus()).toMatchObject({
      enabled: true,
      ok: true,
      bots: 1,
      needsYou: 2,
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
    const first = tracker.pollNow()
    const second = tracker.pollNow()
    expect(second).toBe(first)
    resolveBots([])
    await first
    // The pending flag schedules exactly one follow-up run, not one per caller.
    await tick()
    expect(cli.calls.listBots).toBe(2)
  })

  it('respects the maxBots cap and skips paused bots', async () => {
    const cli = makeCli()
    cli.bots = [bot('p'), bot('a', { paused: true }), bot('b'), bot('c')]
    const { tracker } = makeTracker(cli, { maxBots: 2 })
    await tracker.pollNow()
    expect(cli.calls.listItems.map((c) => c.bot)).toEqual(['p', 'b'])
  })

  it('filters remote paired bots before slicing maxBots and never polls them', async () => {
    const cli = makeCli()
    cli.bots = [
      bot('remote-1', { remote: true }),
      bot('remote-2', { remote: true }),
      bot('local-a'),
      bot('local-b')
    ]
    cli.chats = { 'local-a': [], 'local-b': [] }
    const { tracker } = makeTracker(cli, { maxBots: 2 })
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
