// Orca Bot tracking through the read-only local `orca` CLI.
//
// Polls, for every non-paused bot:
//   * `orca bot chats --bot <name> --json`  -> active Bot conversations;
//   * `orca bot item list --bot <name> --json` -> open items, including
//     `Needs you` (mapped to `blocked`), `In progress` (working) and `Waiting`.
//
// Only read-only subcommands are ever invoked. Errors are surfaced through the
// monitor status (`lastError`) instead of throwing, so a missing or failing CLI
// never breaks the island.
//
// Adaptive polling: when the island is hidden AND Orca is in the foreground,
// the interval slows from `baseIntervalMs` (15 s) to `throttledIntervalMs`
// (60 s). Both are configurable and covered by tests.

import {
  OrcaCliError,
  formatCliError,
  isNeedsYou,
  type BotChat,
  type BotInfo,
  type ListItemsOptions,
  type OrcaCliItem
} from './cli'
import { t } from './i18n'
import { clipText } from './protocol'
import {
  applyBotAvatarFields,
  type BotAvatarRecord,
  type BotAvatarSnapshot
} from './bot-avatar'
import { itemSortRank, countItems } from './agent-tracker'
import {
  type AgentState,
  type BotMonitorView,
  type IslandCounts,
  type IslandItemView,
  type JumpTarget,
  type UiLanguage
} from './types'

export const DEFAULT_BOT_POLL_INTERVAL_MS = 15_000
export const DEFAULT_BOT_THROTTLED_INTERVAL_MS = 60_000
export const DEFAULT_ACTIVE_CHAT_WINDOW_MS = 5 * 60_000
export const DEFAULT_MAX_BOTS = 12
export const DEFAULT_BOT_ITEM_LIMIT = 50

/** The subset of the CLI wrapper the tracker needs; easy to fake in tests. */
export interface BotCli {
  listBots(): Promise<BotInfo[]>
  listItems(bot: string, options?: ListItemsOptions): Promise<OrcaCliItem[]>
  listChats(bot: string, options?: { all?: boolean }): Promise<BotChat[]>
}

export interface AdaptivePollState {
  /** The floating island is actually on screen right now. */
  islandVisible: boolean
  orcaVisible: boolean
  orcaFocused: boolean
}

export interface BotPollDelay {
  delayMs: number
  throttled: boolean
  /** Why the delay was picked (for tests/logs). */
  reason: 'normal' | 'island-hidden-orca-foreground'
}

export function computeBotPollDelay(
  state: AdaptivePollState,
  baseIntervalMs: number = DEFAULT_BOT_POLL_INTERVAL_MS,
  throttledIntervalMs: number = DEFAULT_BOT_THROTTLED_INTERVAL_MS
): BotPollDelay {
  const base = Math.max(1000, Math.trunc(baseIntervalMs))
  const slow = Math.max(base, Math.trunc(throttledIntervalMs))
  const orcaInForeground = state.orcaVisible && state.orcaFocused
  if (!state.islandVisible && orcaInForeground) {
    return { delayMs: slow, throttled: true, reason: 'island-hidden-orca-foreground' }
  }
  return { delayMs: base, throttled: false, reason: 'normal' }
}

const FUTURE_ACTIVITY_SKEW_MS = 60_000

/** A chat is actively working when it is unclosed (Home chats included), has a
 *  pending request (`lastAsked` non-empty), the bot has not replied yet
 *  (`lastSaid` null/empty), and its last activity is recent enough. A chat
 *  whose silent reply (`NO_REPLY`) left no `lastSaid` but whose
 *  `lastActivityAt` is older than `windowMs` must not stay `working` forever.
 *  Closed chats and completed chats are never active. */
export function isActiveBotChat(chat: BotChat, now?: number, windowMs?: number): boolean {
  if (chat.closed) return false
  if (typeof chat.lastAsked !== 'string' || chat.lastAsked.trim() === '') return false
  if (typeof chat.lastSaid === 'string' && chat.lastSaid.trim() !== '') return false
  const lastActivityAt = chat.lastActivityAt
  if (
    typeof lastActivityAt !== 'number' ||
    !Number.isFinite(lastActivityAt) ||
    lastActivityAt <= 0
  ) {
    return false
  }
  const current = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  const window =
    typeof windowMs === 'number' && Number.isFinite(windowMs) && windowMs >= 0
      ? windowMs
      : DEFAULT_ACTIVE_CHAT_WINDOW_MS
  const age = current - lastActivityAt
  return age >= -FUTURE_ACTIVITY_SKEW_MS && age <= window
}

function botItemState(item: OrcaCliItem): AgentState | null {
  if (isNeedsYou(item)) return 'blocked'
  switch (item.status) {
    case 'in_progress':
      return 'working'
    case 'waiting':
      return 'waiting'
    default:
      return null
  }
}

function itemTarget(botName: string, item: OrcaCliItem, homeChatId: string | null): JumpTarget | undefined {
  const chatId = item.chat?.id || homeChatId
  return chatId ? { type: 'bot_chat', bot: botName, chatId } : undefined
}

interface BotEntryInternal {
  item: IslandItemView
  /** Fingerprint used to detect a changed question on an existing Needs you item. */
  fingerprint: string
  titleFallback?: 'botItem' | 'botChat'
  fallbackBotName?: string
  fallbackItemNumber?: number
  chatSubtitleBotName?: string
}

interface BotPollError {
  botName?: string
  error: unknown
}

export interface BotAvatarResolver {
  refresh(): Promise<BotAvatarSnapshot>
  /** Optional synchronous view of the latest session refresh (BotAvatarStore). */
  getSnapshot?(): BotAvatarSnapshot
}

export interface BotTrackerOptions {
  cli: BotCli
  /** Optional local avatar resolver; refreshed once per Bot poll. */
  avatars?: BotAvatarResolver
  now?: () => number
  log?: (message: string) => void
  /** Fires after entries or monitor status changed. */
  onChange?: (reason: string) => void
  /** Fires for each newly observed Needs you item after the first poll. */
  onNeedsYou?: (items: IslandItemView[]) => void
  /** Initial enabled state (default true). */
  enabled?: boolean
  baseIntervalMs?: number
  throttledIntervalMs?: number
  activeChatWindowMs?: number
  maxBots?: number
  itemLimit?: number
  /** Initial adaptive state; defaults to island visible, Orca focused. */
  adaptive?: AdaptivePollState
  /** Test seam for timers; defaults to global setTimeout/clearTimeout. */
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
  /** Current UI language getter; defaults to zh-CN (tests/back-compat). */
  getLanguage?: () => UiLanguage
}

export class BotTracker {
  private readonly cli: BotCli
  private readonly avatars: BotAvatarResolver | undefined
  private avatarSnapshot: BotAvatarSnapshot | null = null
  private readonly now: () => number
  private readonly log: (message: string) => void
  private readonly onChange: ((reason: string) => void) | undefined
  private readonly onNeedsYou: ((items: IslandItemView[]) => void) | undefined
  private readonly baseIntervalMs: number
  private readonly throttledIntervalMs: number
  private readonly activeChatWindowMs: number
  private readonly maxBots: number
  private readonly itemLimit: number
  private readonly setTimerFn: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimerFn: (timer: ReturnType<typeof setTimeout>) => void
  private readonly getLanguage: () => UiLanguage

  private enabled: boolean
  private started = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private adaptive: AdaptivePollState
  private polling = false
  private pendingPoll = false
  private inflight: Promise<void> | null = null

  private entries: BotEntryInternal[] = []
  private previousNeedsYou = new Map<string, string>()
  private hasPolled = false
  private lastPolledAt: number | null = null
  private lastErrors: BotPollError[] = []
  private lastBotCount = 0
  private currentDelay: BotPollDelay
  private pollErrorCount = 0

  constructor(options: BotTrackerOptions) {
    this.cli = options.cli
    this.avatars = options.avatars
    this.now = options.now ?? (() => Date.now())
    this.log = options.log ?? (() => {})
    this.onChange = options.onChange
    this.onNeedsYou = options.onNeedsYou
    this.enabled = options.enabled ?? true
    this.baseIntervalMs = options.baseIntervalMs ?? DEFAULT_BOT_POLL_INTERVAL_MS
    this.throttledIntervalMs = options.throttledIntervalMs ?? DEFAULT_BOT_THROTTLED_INTERVAL_MS
    this.activeChatWindowMs = options.activeChatWindowMs ?? DEFAULT_ACTIVE_CHAT_WINDOW_MS
    this.maxBots = options.maxBots ?? DEFAULT_MAX_BOTS
    this.itemLimit = options.itemLimit ?? DEFAULT_BOT_ITEM_LIMIT
    this.setTimerFn = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms))
    this.clearTimerFn = options.clearTimer ?? ((timer) => clearTimeout(timer))
    this.getLanguage = options.getLanguage ?? (() => 'zh-CN')
    this.adaptive = options.adaptive ?? {
      islandVisible: true,
      orcaVisible: true,
      orcaFocused: true
    }
    this.currentDelay = this.computeDelay()
  }

  get isEnabled(): boolean {
    return this.enabled
  }

  get isStarted(): boolean {
    return this.started
  }

  get isThrottled(): boolean {
    return this.currentDelay.throttled
  }

  get pollIntervalMs(): number {
    return this.currentDelay.delayMs
  }

  /** Starts the polling loop (does nothing while disabled). */
  start(): void {
    if (this.started) return
    this.started = true
    if (!this.enabled) return
    this.pollAndReschedule()
  }

  /** Stops the loop and clears any pending timer. */
  stop(): void {
    this.started = false
    if (this.timer !== null) {
      this.clearTimerFn(this.timer)
      this.timer = null
    }
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (!enabled) {
      if (this.timer !== null) {
        this.clearTimerFn(this.timer)
        this.timer = null
      }
      this.entries = []
      this.avatarSnapshot = null
      this.previousNeedsYou.clear()
      this.hasPolled = false
      this.lastErrors = []
      this.lastPolledAt = null
      this.lastBotCount = 0
      this.emitChange('disabled')
      return
    }
    this.emitChange('enabled')
    if (this.started && this.timer === null) this.pollAndReschedule()
  }

  /** Updates adaptive inputs and reschedules the timer when necessary. */
  setAdaptiveState(state: AdaptivePollState): void {
    const next: AdaptivePollState = {
      islandVisible: state.islandVisible,
      orcaVisible: state.orcaVisible,
      orcaFocused: state.orcaFocused
    }
    if (
      next.islandVisible === this.adaptive.islandVisible &&
      next.orcaVisible === this.adaptive.orcaVisible &&
      next.orcaFocused === this.adaptive.orcaFocused
    ) {
      return
    }
    this.adaptive = next
    const delay = this.computeDelay()
    const changed = delay.delayMs !== this.currentDelay.delayMs || delay.throttled !== this.currentDelay.throttled
    this.currentDelay = delay
    if (changed) {
      if (this.started && this.enabled && this.timer !== null) {
        this.clearTimerFn(this.timer)
        this.timer = null
        this.scheduleNext(delay.delayMs)
      }
      this.emitChange('adaptive')
    }
  }

  private computeDelay(): BotPollDelay {
    return computeBotPollDelay(this.adaptive, this.baseIntervalMs, this.throttledIntervalMs)
  }

  private scheduleNext(delayMs?: number): void {
    if (!this.started || !this.enabled || this.timer !== null) return
    const delay = delayMs ?? this.currentDelay.delayMs
    this.timer = this.setTimerFn(() => {
      this.timer = null
      this.pollAndReschedule()
    }, delay)
  }

  private pollAndReschedule(): void {
    void this.pollNow()
      .catch((error) => {
        this.log(`Bot 轮询失败：${describeError(error, this.getLanguage())}`)
      })
      .finally(() => {
        this.scheduleNext()
      })
  }

  /** Runs one poll now. Concurrent calls coalesce into one follow-up poll. */
  pollNow(): Promise<void> {
    if (this.polling) {
      this.pendingPoll = true
      return this.inflight ?? Promise.resolve()
    }
    this.polling = true
    const run = this.doPoll().finally(() => {
      this.polling = false
      this.inflight = null
      if (this.pendingPoll) {
        this.pendingPoll = false
        if (this.enabled) {
          void this.pollNow().catch(() => {})
        }
      }
    })
    this.inflight = run
    return run
  }

  private async doPoll(): Promise<void> {
    const now = this.now()
    this.currentDelay = this.computeDelay()
    if (!this.enabled) return

    let bots: BotInfo[]
    try {
      bots = await this.cli.listBots()
    } catch (error) {
      this.pollErrorCount += 1
      this.lastErrors = [{ error }]
      this.log(`orca bot list 失败：${describeError(error, this.getLanguage())}`)
      this.emitChange('poll-error')
      return
    }

    if (this.avatars) {
      try {
        this.avatarSnapshot = await this.avatars.refresh()
      } catch {
        this.log('Bot 头像刷新失败，已忽略')
      }
    } else {
      this.avatarSnapshot = null
    }

    // Remote paired bots cannot be polled by this local CLI; filter them out
    // before slicing so they never consume a `maxBots` slot.
    const activeBots = bots.filter((bot) => !bot.remote && !bot.paused).slice(0, this.maxBots)
    const next: BotEntryInternal[] = []
    const errors: BotPollError[] = []
    const itemChatIds = new Set<string>()

    for (const bot of activeBots) {
      let chats: BotChat[] = []
      let chatsOk = true
      try {
        chats = await this.cli.listChats(bot.name)
      } catch (error) {
        chatsOk = false
        errors.push({ botName: bot.name, error })
      }
      const homeChat = chats.find((chat) => chat.home) ?? null

      let items: OrcaCliItem[] = []
      try {
        items = await this.cli.listItems(bot.name, { limit: this.itemLimit })
      } catch (error) {
        errors.push({ botName: bot.name, error })
      }

      for (const item of items) {
        const state = botItemState(item)
        if (!state) continue
        if (item.chat?.id) itemChatIds.add(item.chat.id)
        const entry = this.buildItemEntry(bot, item, state, homeChat, now)
        if (entry) next.push(entry)
      }

      if (chatsOk) {
        for (const chat of chats) {
          if (itemChatIds.has(chat.id)) continue
          if (!isActiveBotChat(chat, now, this.activeChatWindowMs)) continue
          next.push(this.buildChatEntry(bot, chat, now))
        }
      }
    }

    // Sort by the shared item priority, then id for stable output.
    next.sort((a, b) => {
      const rank = itemSortRank(a.item) - itemSortRank(b.item)
      if (rank !== 0) return rank
      return a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0
    })

    const signature = entriesSignature(next)
    const previousSignature = entriesSignature(this.entries)
    const changed = !this.hasPolled || signature !== previousSignature
    this.entries = next
    this.lastBotCount = activeBots.length
    this.lastPolledAt = now
    this.lastErrors = errors
    this.pollErrorCount = errors.length > 0 ? this.pollErrorCount + 1 : 0

    // Notify only for Needs you items that were not present (or changed) before.
    const currentNeedsYou = new Map<string, string>()
    const fresh: IslandItemView[] = []
    const language = this.getLanguage()
    for (const entry of next) {
      if (entry.item.state !== 'blocked') continue
      currentNeedsYou.set(entry.item.id, entry.fingerprint)
      if (this.hasPolled && this.previousNeedsYou.get(entry.item.id) !== entry.fingerprint) {
        fresh.push(this.localizeEntry(entry, language, now))
      }
    }
    this.previousNeedsYou = currentNeedsYou
    const firstPoll = !this.hasPolled
    this.hasPolled = true

    if (changed) this.emitChange(firstPoll ? 'initial-poll' : 'poll')
    else if (this.lastErrors.length > 0) this.emitChange('poll-error')

    if (!firstPoll && fresh.length > 0) {
      try {
        this.onNeedsYou?.(fresh)
      } catch {
        // Notification hooks must never break polling.
      }
    }
  }

  private buildItemEntry(
    bot: BotInfo,
    item: OrcaCliItem,
    state: AgentState,
    homeChat: BotChat | null,
    now: number
  ): BotEntryInternal | null {
    const explicitTitle = item.title || item.question
    const title = clipText(
      explicitTitle ||
        t('zh-CN', 'tracker.botItemFallbackTitle', { name: bot.name, number: item.number }),
      200
    )
    const target = itemTarget(bot.name, item, homeChat?.id ?? null)
    const question = clipText(item.question ?? item.description ?? '', 400)
    const baseView: IslandItemView = {
      id: `bot:item:${bot.name}:${item.number}`,
      kind: 'bot',
      source: 'bot_item',
      state,
      unread: false,
      title,
      subtitle: `Bot · ${bot.name} · #${item.number}`,
      agent: bot.agent || undefined,
      startedAt: item.createdAt ?? item.updatedAt ?? now,
      updatedAt: item.updatedAt || now,
      elapsedMs: 0,
      ...(target ? { target } : {}),
      ...(question ? { question } : {}),
      botName: bot.name,
      itemNumber: item.number
    }
    const view = applyBotAvatarFields(baseView, this.avatarFor(bot))
    const fingerprint = `${state}|${item.updatedAt}|${question}|${item.rawStatus}`
    return {
      item: view,
      fingerprint,
      ...(explicitTitle
        ? {}
        : {
            titleFallback: 'botItem' as const,
            fallbackBotName: bot.name,
            fallbackItemNumber: item.number
          })
    }
  }

  private buildChatEntry(bot: BotInfo, chat: BotChat, now: number): BotEntryInternal {
    const explicitTitle = chat.title || ''
    const title = clipText(explicitTitle || t('zh-CN', 'tracker.unnamedBotChat'), 200)
    const baseView: IslandItemView = {
      id: `bot:chat:${bot.name}:${chat.id}`,
      kind: 'bot',
      source: 'bot_chat',
      state: 'working',
      unread: false,
      title,
      subtitle: t('zh-CN', 'tracker.botChatSubtitle', { name: bot.name }),
      agent: bot.agent || undefined,
      startedAt: chat.lastActivityAt ?? now,
      updatedAt: chat.lastActivityAt ?? now,
      elapsedMs: 0,
      target: { type: 'bot_chat', bot: bot.name, chatId: chat.id },
      botName: bot.name
    }
    const view = applyBotAvatarFields(baseView, this.avatarFor(bot))
    return {
      item: view,
      fingerprint: `working|${chat.lastActivityAt ?? 0}`,
      ...(explicitTitle ? {} : { titleFallback: 'botChat' as const }),
      chatSubtitleBotName: bot.name
    }
  }

  private avatarFor(bot: BotInfo): BotAvatarRecord | undefined {
    if (!this.avatarSnapshot) return undefined
    return this.avatarSnapshot.byId.get(bot.id) ?? this.avatarSnapshot.byName.get(bot.name)
  }

  /** Latest avatar lookup snapshot from the last successful Bot poll, if any. */
  getAvatarSnapshot(): BotAvatarSnapshot | null {
    return this.avatarSnapshot
  }

  /** Validated raster avatar data URIs from the latest Bot poll (key -> URI). */
  getAvatarDataUris(): Record<string, string> {
    const source = this.avatarSnapshot?.dataUris ?? {}
    const out: Record<string, string> = {}
    for (const [key, uri] of Object.entries(source)) out[key] = uri
    return out
  }

  /** Renders an internal entry in the requested language (shared by
   *  `getEntries()` and `onNeedsYou` notifications so fallback titles match). */
  private localizeEntry(entry: BotEntryInternal, language: UiLanguage, now: number): IslandItemView {
    const item = entry.item
    let title = item.title
    if (entry.titleFallback === 'botChat') {
      title = t(language, 'tracker.unnamedBotChat')
    } else if (entry.titleFallback === 'botItem') {
      title = clipText(
        t(language, 'tracker.botItemFallbackTitle', {
          name: entry.fallbackBotName ?? '',
          number: entry.fallbackItemNumber ?? ''
        }),
        200
      )
    }
    const subtitle =
      entry.chatSubtitleBotName !== undefined
        ? t(language, 'tracker.botChatSubtitle', { name: entry.chatSubtitleBotName })
        : item.subtitle
    return {
      ...item,
      title,
      ...(subtitle !== undefined ? { subtitle } : {}),
      elapsedMs: Math.max(0, now - item.startedAt)
    }
  }

  getEntries(): IslandItemView[] {
    const now = this.now()
    const language = this.getLanguage()
    return this.entries.map((entry) => this.localizeEntry(entry, language, now))
  }

  getCounts(): IslandCounts {
    return countItems(this.entries.map(({ item }) => item))
  }

  getStatus(): BotMonitorView {
    const language = this.getLanguage()
    const lastError = this.formatLastErrors(language)
    return {
      enabled: this.enabled,
      ok: lastError === null,
      bots: this.lastBotCount,
      needsYou: this.entries.filter(({ item }) => item.state === 'blocked' || item.state === 'waiting').length,
      items: this.entries.length,
      lastPolledAt: this.lastPolledAt,
      lastError,
      pollIntervalMs: this.currentDelay.delayMs,
      throttled: this.currentDelay.throttled
    }
  }

  private formatLastErrors(language: UiLanguage): string | null {
    if (this.lastErrors.length === 0) return null
    const separator = t(language, 'bot.errorSeparator')
    return this.lastErrors
      .map(({ botName, error }) => {
        const detail = describeError(error, language)
        return botName ? `${botName}: ${detail}` : detail
      })
      .join(separator)
  }

  private emitChange(reason: string): void {
    try {
      this.onChange?.(reason)
    } catch {
      // Listener errors must never break polling.
    }
  }
}

function entriesSignature(entries: readonly BotEntryInternal[]): string {
  return entries
    .map(
      ({ item }) =>
        `${item.id}|${item.state}|${item.title}|${item.question ?? ''}|${item.updatedAt}|${item.target?.type ?? ''}|${item.target && 'chatId' in item.target ? item.target.chatId : ''}|${item.avatarKey ?? ''}|${item.avatarBg ?? ''}|${item.avatarEmoji ?? ''}`
    )
    .join('\n')
}

function describeError(error: unknown, language: UiLanguage = 'zh-CN'): string {
  if (error instanceof OrcaCliError) return clipText(formatCliError(error, language), 300)
  if (error && typeof error === 'object') {
    const value = error as { message?: unknown }
    if (typeof value.message === 'string' && value.message) return clipText(value.message, 300)
  }
  return clipText(String(error ?? t(language, 'panel.unknownError')), 300)
}
