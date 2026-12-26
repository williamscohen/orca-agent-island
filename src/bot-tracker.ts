// Orca Bot tracking through the read-only local `orca` CLI.
//
// Polls, for every non-paused bot:
//   * `orca bot chats --bot <name> --json`  -> active Bot conversations;
//   * `orca bot item list --bot <name> --json` -> open items, including
//     `Needs you` (mapped to `blocked`), `In progress` (working) and `Waiting`.
// Paired remote bots use the same read-only subcommands with
// `--environment <selector>`.
//
// Only read-only subcommands are ever invoked. Errors are surfaced through the
// monitor status (`lastError`) instead of throwing, so a missing or failing CLI
// never breaks the island.
//
// Adaptive polling: when the island is hidden AND Orca is in the foreground,
// the interval slows from `baseIntervalMs` (15 s) to `throttledIntervalMs`
// (60 s). Both are configurable and covered by tests.
//
// Local and remote polling are decoupled: the local pool (4 concurrent) commits
// entries/notifications as soon as it finishes, while the remote pool (3
// concurrent, independent gate) runs detached with per-server backoff measured
// from the failure completion time. A hanging remote server therefore never
// delays local commits, notifications or the next local poll.

import {
  OrcaCliError,
  formatCliError,
  isNeedsYou,
  isValidEnvironmentSelector,
  type BotChat,
  type BotInfo,
  type BotServerInfo,
  type ListItemsOptions,
  type OrcaCliItem
} from './cli'
import { t } from './i18n'
import { RemoteBackoffTracker } from './remote-tracker'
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
export const DEFAULT_MAX_BOTS = 16
export const DEFAULT_MAX_REMOTE_BOTS = 16
export const DEFAULT_BOT_CONCURRENCY = 4
export const DEFAULT_REMOTE_BOT_CONCURRENCY = 3
export const DEFAULT_BOT_ITEM_LIMIT = 50

/** The subset of the CLI wrapper the tracker needs; easy to fake in tests. */
export interface BotCli {
  listBots(): Promise<BotInfo[]>
  listItems(bot: string, options?: ListItemsOptions): Promise<OrcaCliItem[]>
  listChats(bot: string, options?: { all?: boolean; environment?: string }): Promise<BotChat[]>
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

function itemTarget(
  bot: BotInfo,
  item: OrcaCliItem,
  homeChatId: string | null,
  environment?: string,
  environmentId?: string
): JumpTarget | undefined {
  const chatId = item.chat?.id || homeChatId
  if (!chatId) return undefined
  return {
    type: 'bot_chat',
    bot: bot.name,
    chatId,
    ...(environment ? { environment } : {}),
    ...(bot.id ? { botId: bot.id } : {}),
    ...(environmentId ? { environmentId } : {})
  }
}

/** Mirrors RemoteTracker discovery: prefer a valid `server.on`, then a valid
 *  `server.name`; returns '' when neither is a safe `--environment` selector. */
function remoteSelectorFor(server: BotServerInfo | undefined): string {
  if (!server) return ''
  const on = (server.on || '').trim()
  if (isValidEnvironmentSelector(on)) return on
  const name = (server.name || '').trim()
  if (isValidEnvironmentSelector(name)) return name
  return ''
}

/** One paired remote Bot discovered by `orca bot list --json`. */
export interface DiscoveredRemoteBot {
  id: string
  name: string
  server: BotServerInfo
  /** Validated `--environment` selector used for remote polling. */
  selector: string
  avatar?: string | null
  avatarColor?: string | null
}

interface BotEntryInternal {
  item: IslandItemView
  /** Fingerprint used to detect a changed question on an existing Needs you item. */
  fingerprint: string
  /** True for a paired Remote Orca Server bot row. */
  remote: boolean
  /** Notification scope: `local:<bot>` or `remote:<server selector>`. */
  scope: string
  titleFallback?: 'botItem' | 'botChat'
  fallbackBotName?: string
  fallbackItemNumber?: number
  chatSubtitleBotName?: string
  itemSubtitleBotName?: string
  itemSubtitleNumber?: number
  remoteServerName?: string
}

interface BotPollResult {
  entries: BotEntryInternal[]
  errors: BotPollError[]
  chatsOk: boolean
  itemsOk: boolean
  scope: string
  remote: boolean
  botName: string
}

interface RemoteBotTask {
  bot: BotInfo
  selector: string
  serverName: string
}

interface RemoteBotPlan {
  eligible: RemoteBotTask[]
  tasks: RemoteBotTask[]
  errors: BotPollError[]
  eligibleCount: number
}

interface RemoteOutcome {
  ok: number
  failed: number
  lastError: string | null
  name: string
  lastFailureAt: number | null
  lastSuccessAt: number | null
}

interface PreviousNeedsYou {
  fingerprint: string
  scope: string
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
  /** Separate quota for paired remote bots so they never crowd out local bots. */
  maxRemoteBots?: number
  /** Bounded concurrency for local bots (default 4). */
  concurrency?: number
  /** Bounded concurrency for remote bots (default 3). */
  remoteConcurrency?: number
  /** Enable polling paired remote bots (default true; `enableRemoteMonitor`). */
  enableRemoteMonitor?: boolean
  remoteBackoffBaseMs?: number
  remoteBackoffMaxMs?: number
  itemLimit?: number
  /** Initial adaptive state; defaults to island visible, Orca focused. */
  adaptive?: AdaptivePollState
  /** Test seam for timers; defaults to global setTimeout/clearTimeout. */
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
  /** Resolves a remote server selector to its environment id, when known. */
  resolveEnvironmentId?: (selector: string) => string | undefined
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
  private readonly maxRemoteBots: number
  private readonly localConcurrency: number
  private readonly remoteConcurrency: number
  private readonly remoteBackoff: RemoteBackoffTracker
  private readonly itemLimit: number
  private readonly setTimerFn: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimerFn: (timer: ReturnType<typeof setTimeout>) => void
  private readonly resolveEnvironmentId:
    | ((selector: string) => string | undefined)
    | undefined
  private readonly getLanguage: () => UiLanguage

  private enabled: boolean
  private remoteEnabled: boolean
  private started = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private adaptive: AdaptivePollState
  /** Monotonically increasing; bumped by stop()/setEnabled(false)/remote toggle. */
  private pollGeneration = 0
  private manualPollGeneration: number | null = null

  private localPolling = false
  private localInflight: Promise<void> | null = null
  private activeLocalRemotePromise: Promise<void> | null = null
  private explicitInflight: Promise<void> | null = null
  private pendingPoll = false

  private remotePolling = false
  private remoteInflight: Promise<void> | null = null
  private remotePending = false
  private pendingRemotePlan: RemoteBotPlan | undefined

  private entries: BotEntryInternal[] = []
  private previousNeedsYou = new Map<string, PreviousNeedsYou>()
  private hasPolledLocal = false
  private remoteHasPolled = false
  private initializedRemoteServers = new Set<string>()
  private lastPolledAt: number | null = null
  private localErrors: BotPollError[] = []
  private remoteErrors: BotPollError[] = []
  private lastBotCount = 0
  private lastRemoteBotCount = 0
  private knownRemoteServers: BotServerInfo[] = []
  private remoteServerNames = new Map<string, string>()
  private latestBots: BotInfo[] = []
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
    this.maxRemoteBots = options.maxRemoteBots ?? DEFAULT_MAX_REMOTE_BOTS
    this.localConcurrency = options.concurrency ?? DEFAULT_BOT_CONCURRENCY
    this.remoteConcurrency = options.remoteConcurrency ?? DEFAULT_REMOTE_BOT_CONCURRENCY
    this.remoteBackoff = new RemoteBackoffTracker(
      options.remoteBackoffBaseMs,
      options.remoteBackoffMaxMs
    )
    this.remoteEnabled = options.enableRemoteMonitor ?? true
    this.itemLimit = options.itemLimit ?? DEFAULT_BOT_ITEM_LIMIT
    this.setTimerFn = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms))
    this.clearTimerFn = options.clearTimer ?? ((timer) => clearTimeout(timer))
    this.resolveEnvironmentId = options.resolveEnvironmentId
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

  /** Stops the loop and invalidates any in-flight poll. */
  stop(): void {
    this.pollGeneration += 1
    this.manualPollGeneration = null
    this.started = false
    this.pendingPoll = false
    this.remotePending = false
    this.pendingRemotePlan = undefined
    if (this.timer !== null) {
      this.clearTimerFn(this.timer)
      this.timer = null
    }
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (!enabled) {
      this.pollGeneration += 1
      this.manualPollGeneration = null
      this.pendingPoll = false
      this.remotePending = false
      this.pendingRemotePlan = undefined
      if (this.timer !== null) {
        this.clearTimerFn(this.timer)
        this.timer = null
      }
      this.entries = []
      this.avatarSnapshot = null
      this.previousNeedsYou.clear()
      this.hasPolledLocal = false
      this.remoteHasPolled = false
      this.initializedRemoteServers.clear()
      this.localErrors = []
      this.remoteErrors = []
      this.lastPolledAt = null
      this.lastBotCount = 0
      this.lastRemoteBotCount = 0
      this.remoteBackoff.reset()
      this.remoteServerNames.clear()
      this.emitChange('disabled')
      return
    }
    this.emitChange('enabled')
    if (this.started && this.timer === null) this.pollAndReschedule()
  }

  /** Enables/disables paired remote bot polling (`enableRemoteMonitor`). */
  setRemoteMonitorEnabled(enabled: boolean): void {
    if (this.remoteEnabled === enabled) return
    this.remoteEnabled = enabled
    this.pollGeneration += 1
    this.manualPollGeneration = null
    this.pendingPoll = false
    this.remotePending = false
    this.pendingRemotePlan = undefined
    if (!enabled) {
      this.entries = this.entries.filter((entry) => !entry.remote)
      // Keep previousNeedsYou and initializedRemoteServers for remote scopes so
      // re-enabling remote monitoring does not re-notify existing Needs you
      // items; a successful remote poll refreshes them.
      this.remoteBackoff.reset()
      this.lastRemoteBotCount = 0
      this.remoteErrors = []
      this.emitChange('remote-disabled')
      return
    }
    this.emitChange('remote-enabled')
    if (this.started && this.enabled) {
      void this.pollNow().catch((error) => {
        this.log(`Bot 轮询失败：${describeError(error)}`)
      })
    }
  }

  /** Alias kept for callers that refer to the remote-monitor toggle. */
  setRemoteEnabled(enabled: boolean): void {
    this.setRemoteMonitorEnabled(enabled)
  }

  /** Remote server descriptors discovered from the latest `bot list` poll. */
  getRemoteServers(): BotServerInfo[] {
    return this.knownRemoteServers.map((server) => ({ ...server }))
  }

  /** Resolves the Bot id for a paired remote Bot from its selector and name. */
  getRemoteBotId(selector: string, botName: string): string | undefined {
    const wantedSelector = (selector || '').trim()
    const wantedName = (botName || '').trim()
    if (!wantedSelector || !wantedName) return undefined
    for (const bot of this.latestBots) {
      if (!bot.remote || !bot.server) continue
      if (bot.name.trim() !== wantedName) continue
      const on = (bot.server.on || '').trim()
      const selectors = new Set(
        [remoteSelectorFor(bot.server), (bot.server.name || '').trim(), on].filter(Boolean)
      )
      if (
        selectors.has(wantedSelector) ||
        (on.startsWith('runtime:') && on.slice('runtime:'.length) === wantedSelector)
      ) {
        return bot.id || undefined
      }
    }
    return undefined
  }

  private environmentIdFor(environment: string | undefined): string | undefined {
    if (!environment || !this.resolveEnvironmentId) return undefined
    try {
      const value = this.resolveEnvironmentId(environment)
      const trimmed = typeof value === 'string' ? value.trim() : ''
      return trimmed ? clipText(trimmed, 200) : undefined
    } catch {
      return undefined
    }
  }

  /** Paired remote Bots from the latest `bot list` poll (including avatar
   *  fields), in discovery order. */
  getRemoteBots(): DiscoveredRemoteBot[] {
    const bots: DiscoveredRemoteBot[] = []
    for (const bot of this.latestBots) {
      if (!bot.remote || !bot.server) continue
      const selector = remoteSelectorFor(bot.server)
      if (!selector) continue
      bots.push({
        id: bot.id,
        name: bot.name,
        server: { name: bot.server.name || selector, on: selector },
        selector,
        ...(bot.avatar !== undefined ? { avatar: bot.avatar } : {}),
        ...(bot.avatarColor !== undefined ? { avatarColor: bot.avatarColor } : {})
      })
    }
    return bots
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
    const generation = this.pollGeneration
    const local = this.startLocalPoll(generation)
    void local.finally(() => {
      this.scheduleNext()
    })
  }

  /** Runs one poll now (local + remote). Concurrent calls coalesce into one
   *  follow-up poll when started. */
  pollNow(): Promise<void> {
    if (this.explicitInflight) {
      this.pendingPoll = true
      return this.explicitInflight
    }
    const generation = this.pollGeneration
    if (!this.started) this.manualPollGeneration = generation
    const run = this.runExplicitPoll(generation).finally(() => {
      this.explicitInflight = null
      if (!this.started && this.manualPollGeneration === generation) {
        this.manualPollGeneration = null
      }
      if (this.pendingPoll) {
        this.pendingPoll = false
        if (this.enabled && this.started) {
          void this.pollNow().catch((error) => {
            this.log(`Bot 轮询失败：${describeError(error)}`)
          })
        }
      }
    })
    this.explicitInflight = run
    return run
  }

  private async runExplicitPoll(generation: number): Promise<void> {
    let remotePromise: Promise<void> = Promise.resolve()
    const local = this.startLocalPoll(generation, (promise) => {
      remotePromise = promise
    })
    await local
    await remotePromise
  }

  private startLocalPoll(
    generation: number,
    onRemote?: (promise: Promise<void>) => void
  ): Promise<void> {
    if (this.localPolling) {
      if (onRemote && this.activeLocalRemotePromise) onRemote(this.activeLocalRemotePromise)
      return this.localInflight ?? Promise.resolve()
    }
    this.localPolling = true
    this.activeLocalRemotePromise = null
    const run = this.runLocalPoll(generation, onRemote)
      .catch((error) => {
        this.log(`Bot 轮询失败：${describeError(error, this.getLanguage())}`)
      })
      .finally(() => {
        this.localPolling = false
        this.localInflight = null
        this.activeLocalRemotePromise = null
      })
    this.localInflight = run
    return run
  }

  private isPollValid(generation: number): boolean {
    return (
      generation === this.pollGeneration &&
      this.enabled &&
      (this.started || this.manualPollGeneration === generation)
    )
  }

  private async runLocalPoll(
    generation: number,
    onRemote?: (promise: Promise<void>) => void
  ): Promise<void> {
    if (!this.isPollValid(generation)) return

    let bots: BotInfo[]
    try {
      bots = await this.cli.listBots()
    } catch (error) {
      if (!this.isPollValid(generation)) return
      this.pollErrorCount += 1
      this.localErrors = [{ error }]
      this.log(`orca bot list 失败：${describeError(error, this.getLanguage())}`)
      this.emitChange('poll-error')
      return
    }
    if (!this.isPollValid(generation)) return

    if (this.avatars) {
      try {
        const snapshot = await this.avatars.refresh()
        if (!this.isPollValid(generation)) return
        this.avatarSnapshot = snapshot
      } catch {
        this.log('Bot 头像刷新失败，已忽略')
      }
    } else {
      this.avatarSnapshot = null
    }
    if (!this.isPollValid(generation)) return

    this.latestBots = bots
    const knownServers: BotServerInfo[] = []
    const seenServers = new Set<string>()
    const serverNames = new Map<string, string>()
    for (const bot of bots) {
      if (!bot.remote || !bot.server) continue
      const selector = remoteSelectorFor(bot.server)
      if (!selector) continue
      if (seenServers.has(selector)) continue
      seenServers.add(selector)
      knownServers.push({ name: bot.server.name || selector, on: selector })
      serverNames.set(selector, bot.server.name || selector)
    }
    this.knownRemoteServers = knownServers
    this.remoteServerNames = serverNames
    this.remoteBackoff.prune(seenServers)
    for (const [id, value] of [...this.previousNeedsYou]) {
      if (!value.scope.startsWith('remote:')) continue
      const selector = value.scope.slice('remote:'.length)
      if (!seenServers.has(selector)) this.previousNeedsYou.delete(id)
    }
    for (const selector of [...this.initializedRemoteServers]) {
      if (!seenServers.has(selector)) this.initializedRemoteServers.delete(selector)
    }

    // Local and remote bots keep independent quotas so neither crowds out the
    // other. Remote bots are skipped entirely while `enableRemoteMonitor` is off.
    const now = this.now()
    const localBots = bots.filter((bot) => !bot.remote && !bot.paused).slice(0, this.maxBots)
    const remotePlan = this.buildRemotePlan(bots, now)
    this.lastRemoteBotCount = remotePlan.eligibleCount

    let remotePromise: Promise<void> = Promise.resolve()
    if (this.remoteEnabled) {
      remotePromise = this.startRemotePhase(generation, remotePlan)
    }
    this.activeLocalRemotePromise = remotePromise
    onRemote?.(remotePromise)

    const localGate = createConcurrencyGate(this.localConcurrency)
    const localTaskFns = localBots.map((bot) => () => this.pollBot(bot, undefined, this.now()))
    const localResults = await runTaskPool(localTaskFns, this.localConcurrency, localGate)
    if (!this.isPollValid(generation)) return
    this.commitLocal(generation, localBots, localResults)
  }

  private buildRemotePlan(bots: BotInfo[], now: number): RemoteBotPlan {
    const errors: BotPollError[] = []
    if (!this.remoteEnabled) {
      return { eligible: [], tasks: [], errors, eligibleCount: 0 }
    }
    const candidates = bots.filter((bot) => bot.remote && !bot.paused && bot.server)
    const valid: RemoteBotTask[] = []
    for (const bot of candidates) {
      const selector = remoteSelectorFor(bot.server)
      if (!selector) {
        errors.push({
          botName: bot.name,
          error: new OrcaCliError(
            'invalid_environment',
            t('zh-CN', 'bot.error.invalidRemoteSelector'),
            'bot.error.invalidRemoteSelector'
          )
        })
        continue
      }
      valid.push({
        bot,
        selector,
        serverName: bot.server?.name || selector
      })
    }
    // Validate every selector before applying the remote quota.
    const eligible = valid.slice(0, this.maxRemoteBots)
    const tasks = eligible.filter((task) => !this.remoteBackoff.shouldSkip(task.selector, now))
    return { eligible, tasks, errors, eligibleCount: eligible.length }
  }

  private startRemotePhase(generation: number, plan: RemoteBotPlan): Promise<void> {
    if (!this.remoteEnabled || !this.isPollValid(generation)) return Promise.resolve()
    if (this.remotePolling) {
      this.remotePending = true
      this.pendingRemotePlan = plan
      return this.remoteInflight ?? Promise.resolve()
    }
    this.remotePolling = true
    const run = this.runRemotePhase(generation, plan)
      .catch((error) => {
        this.log(`远程 Bot 轮询失败：${describeError(error)}`)
      })
      .finally(() => {
        this.remotePolling = false
        this.remoteInflight = null
        const pending = this.remotePending
        const pendingPlan = this.pendingRemotePlan
        this.remotePending = false
        this.pendingRemotePlan = undefined
        if (
          pending &&
          pendingPlan &&
          this.enabled &&
          this.started &&
          this.remoteEnabled
        ) {
          void this.startRemotePhase(this.pollGeneration, pendingPlan).catch((error) => {
            this.log(`远程 Bot 轮询失败：${describeError(error)}`)
          })
        }
      })
    this.remoteInflight = run
    return run
  }

  private async runRemotePhase(generation: number, plan: RemoteBotPlan): Promise<void> {
    if (!this.remoteEnabled || !this.isPollValid(generation)) return
    const dueTasks = plan.tasks.filter(
      (task) => !this.remoteBackoff.shouldSkip(task.selector, this.now())
    )
    const outcomes = new Map<string, RemoteOutcome>()
    const taskFns = dueTasks.map((task) => async () => {
      const result = await this.pollBot(task.bot, task.selector, this.now())
      const completedAt = this.now()
      const outcome = outcomes.get(task.selector) ?? {
        ok: 0,
        failed: 0,
        lastError: null,
        name: task.serverName,
        lastFailureAt: null,
        lastSuccessAt: null
      }
      const firstError = result.errors[0]
        ? describeError(result.errors[0].error, this.getLanguage())
        : null
      if (result.chatsOk) {
        outcome.ok += 1
        outcome.lastSuccessAt = completedAt
      } else {
        outcome.failed += 1
        outcome.lastError = outcome.lastError ?? firstError
        outcome.lastFailureAt = completedAt
      }
      if (result.itemsOk) {
        outcome.ok += 1
        outcome.lastSuccessAt = completedAt
      } else {
        outcome.failed += 1
        outcome.lastError = outcome.lastError ?? firstError
        outcome.lastFailureAt = completedAt
      }
      outcomes.set(task.selector, outcome)
      return result
    })
    // Independent remote gate: local concurrency never silently lowers it.
    const remoteGate = createConcurrencyGate(this.remoteConcurrency)
    const results = await runTaskPool(taskFns, this.remoteConcurrency, remoteGate)
    if (!this.isPollValid(generation) || !this.remoteEnabled) return

    for (const [selector, outcome] of outcomes) {
      if (outcome.failed > 0) {
        // Backoff starts at the failure completion time, not the poll start.
        const failure = this.remoteBackoff.recordFailure(
          selector,
          outcome.lastFailureAt ?? this.now(),
          outcome.lastError ?? '远程 Bot 轮询失败'
        )
        if (failure.shouldLog) {
          this.log(
            `远程 Bot 服务器 ${outcome.name} 轮询失败（连续 ${failure.failures} 次，${Math.round(failure.delayMs / 1000)} 秒后重试）：${outcome.lastError ?? ''}`
          )
        }
      } else if (outcome.ok > 0) {
        this.remoteBackoff.recordSuccess(selector, outcome.lastSuccessAt ?? this.now())
      }
    }
    this.commitRemote(generation, plan, results, outcomes)
  }

  private commitLocal(generation: number, localBots: BotInfo[], results: BotPollResult[]): void {
    if (!this.isPollValid(generation)) return
    const errors = results.flatMap((result) => result.errors)
    const localEntries = results.flatMap((result) => result.entries)
    const previousSignature = entriesSignature(this.entries)
    const remoteEntries = this.entries.filter((entry) => entry.remote)
    const next = this.sortEntries([...localEntries, ...remoteEntries])

    const previous = this.previousNeedsYou
    const nextPrevious = new Map(previous)
    const successfulScopes = new Set(
      results.filter((result) => result.chatsOk && result.itemsOk).map((result) => result.scope)
    )
    for (const [id, value] of previous) {
      if (successfulScopes.has(value.scope)) nextPrevious.delete(id)
    }
    const fresh: IslandItemView[] = []
    const language = this.getLanguage()
    for (const entry of localEntries) {
      if (entry.item.state !== 'blocked') continue
      const prior = previous.get(entry.item.id)
      nextPrevious.set(entry.item.id, { fingerprint: entry.fingerprint, scope: entry.scope })
      if (
        this.hasPolledLocal &&
        successfulScopes.has(entry.scope) &&
        (!prior || prior.fingerprint !== entry.fingerprint)
      ) {
        fresh.push(this.localizeEntry(entry, language, this.now()))
      }
    }
    this.previousNeedsYou = nextPrevious

    const firstPoll = !this.hasPolledLocal
    this.entries = next
    this.localErrors = errors
    this.lastBotCount = localBots.length + this.lastRemoteBotCount
    this.lastPolledAt = this.now()
    this.pollErrorCount = errors.length > 0 ? this.pollErrorCount + 1 : 0
    this.hasPolledLocal = true

    const changed = firstPoll || entriesSignature(next) !== previousSignature
    if (changed) this.emitChange(firstPoll ? 'initial-poll' : 'poll')
    else if (this.localErrors.length > 0) this.emitChange('poll-error')

    if (!firstPoll && fresh.length > 0) {
      try {
        this.onNeedsYou?.(fresh)
      } catch {
        // Notification hooks must never break polling.
      }
    }
  }

  private commitRemote(
    generation: number,
    plan: RemoteBotPlan,
    results: BotPollResult[],
    outcomes: Map<string, RemoteOutcome>
  ): void {
    if (!this.isPollValid(generation) || !this.remoteEnabled) return
    const errors = [...plan.errors, ...results.flatMap((result) => result.errors)]
    const remoteEntries = results.flatMap((result) => result.entries)
    const localEntries = this.entries.filter((entry) => !entry.remote)
    const previousSignature = entriesSignature(this.entries)
    const next = this.sortEntries([...localEntries, ...remoteEntries])

    const successScopes = new Set<string>()
    for (const [selector, outcome] of outcomes) {
      if (outcome.failed === 0 && outcome.ok > 0) successScopes.add(`remote:${selector}`)
    }
    const oldPrevious = this.previousNeedsYou
    const nextPrevious = new Map(oldPrevious)
    for (const [id, value] of oldPrevious) {
      if (successScopes.has(value.scope)) nextPrevious.delete(id)
    }
    const fresh: IslandItemView[] = []
    for (const entry of remoteEntries) {
      if (entry.item.state !== 'blocked') continue
      const scope = entry.scope
      const selector = scope.startsWith('remote:') ? scope.slice('remote:'.length) : ''
      const prior = oldPrevious.get(entry.item.id)
      nextPrevious.set(entry.item.id, { fingerprint: entry.fingerprint, scope })
      const wasInitialized = selector !== '' && this.initializedRemoteServers.has(selector)
      if (
        wasInitialized &&
        successScopes.has(scope) &&
        (!prior || prior.fingerprint !== entry.fingerprint)
      ) {
        fresh.push(this.localizeEntry(entry, this.getLanguage(), this.now()))
      }
    }
    for (const scope of successScopes) {
      if (scope.startsWith('remote:')) {
        this.initializedRemoteServers.add(scope.slice('remote:'.length))
      }
    }
    this.previousNeedsYou = nextPrevious

    const firstPoll = !this.remoteHasPolled
    this.entries = next
    this.remoteErrors = errors
    this.remoteHasPolled = true

    const changed = firstPoll || entriesSignature(next) !== previousSignature
    const error = this.combinedError(this.getLanguage())
    if (changed) this.emitChange(firstPoll ? 'initial-poll' : 'poll')
    else if (error !== null) this.emitChange('poll-error')

    if (fresh.length > 0) {
      try {
        this.onNeedsYou?.(fresh)
      } catch {
        // Notification hooks must never break polling.
      }
    }
  }

  private async pollBot(
    bot: BotInfo,
    environment: string | undefined,
    now: number
  ): Promise<BotPollResult> {
    const entries: BotEntryInternal[] = []
    const errors: BotPollError[] = []
    let chatsOk = true
    let itemsOk = true
    const scope = environment ? `remote:${environment}` : `local:${bot.name}`

    let chats: BotChat[] = []
    try {
      chats = environment
        ? await this.cli.listChats(bot.name, { environment })
        : await this.cli.listChats(bot.name)
    } catch (error) {
      chatsOk = false
      errors.push({ botName: bot.name, error })
    }
    const homeChat = chats.find((chat) => chat.home) ?? null

    let items: OrcaCliItem[] = []
    try {
      items = await this.cli.listItems(
        bot.name,
        environment ? { limit: this.itemLimit, environment } : { limit: this.itemLimit }
      )
    } catch (error) {
      itemsOk = false
      errors.push({ botName: bot.name, error })
    }

    const itemChatIds = new Set<string>()
    for (const item of items) {
      const state = botItemState(item)
      if (!state) continue
      if (item.chat?.id) itemChatIds.add(item.chat.id)
      const entry = this.buildItemEntry(bot, item, state, homeChat, now, environment)
      if (entry) entries.push(entry)
    }

    if (chatsOk) {
      for (const chat of chats) {
        if (itemChatIds.has(chat.id)) continue
        if (!isActiveBotChat(chat, now, this.activeChatWindowMs)) continue
        entries.push(this.buildChatEntry(bot, chat, now, environment))
      }
    }

    return {
      entries,
      errors,
      chatsOk,
      itemsOk,
      scope,
      remote: Boolean(environment),
      botName: bot.name
    }
  }

  private buildItemEntry(
    bot: BotInfo,
    item: OrcaCliItem,
    state: AgentState,
    homeChat: BotChat | null,
    now: number,
    environment?: string
  ): BotEntryInternal | null {
    const explicitTitle = item.title || item.question
    const title = clipText(
      explicitTitle ||
        t('zh-CN', 'tracker.botItemFallbackTitle', { name: bot.name, number: item.number }),
      200
    )
    const target = itemTarget(
      bot,
      item,
      homeChat?.id ?? null,
      environment,
      this.environmentIdFor(environment)
    )
    const question = clipText(item.question ?? item.description ?? '', 400)
    const serverName = bot.server?.name || bot.server?.on || environment || ''
    const remotePrefix = environment ? `远程 ${clipText(serverName, 120)} · ` : ''
    const rawId = environment
      ? `bot:item:${environment}:${bot.name}:${item.number}`
      : `bot:item:${bot.name}:${item.number}`
    const id = clipText(rawId, 512)
    const baseView: IslandItemView = {
      id,
      kind: 'bot',
      source: 'bot_item',
      state,
      unread: false,
      title,
      subtitle: `${remotePrefix}Bot · ${bot.name} · #${item.number}`,
      agent: bot.agent || undefined,
      startedAt: item.createdAt ?? item.updatedAt ?? now,
      updatedAt: item.updatedAt || now,
      elapsedMs: 0,
      ...(target ? { target } : {}),
      ...(question ? { question } : {}),
      botName: bot.name,
      ...(bot.id ? { botId: bot.id } : {}),
      itemNumber: item.number,
      ...(environment ? { hostLabel: clipText(serverName, 120) } : {})
    }
    const view = applyBotAvatarFields(baseView, this.avatarFor(bot))
    const fingerprint = `${state}|${item.updatedAt}|${question}|${item.rawStatus}`
    return {
      item: view,
      fingerprint,
      remote: Boolean(environment),
      scope: environment ? `remote:${environment}` : `local:${bot.name}`,
      ...(explicitTitle
        ? {}
        : {
            titleFallback: 'botItem' as const,
            fallbackBotName: bot.name,
            fallbackItemNumber: item.number
          }),
      itemSubtitleBotName: bot.name,
      itemSubtitleNumber: item.number,
      ...(environment ? { remoteServerName: clipText(serverName, 120) } : {})
    }
  }

  private buildChatEntry(
    bot: BotInfo,
    chat: BotChat,
    now: number,
    environment?: string
  ): BotEntryInternal {
    const explicitTitle = chat.title || ''
    const title = clipText(explicitTitle || t('zh-CN', 'tracker.unnamedBotChat'), 200)
    const serverName = bot.server?.name || bot.server?.on || environment || ''
    const remotePrefix = environment
      ? t('zh-CN', 'tracker.remotePrefix', { server: clipText(serverName, 120) })
      : ''
    const rawId = environment
      ? `bot:chat:${environment}:${bot.name}:${chat.id}`
      : `bot:chat:${bot.name}:${chat.id}`
    const id = clipText(rawId, 512)
    const environmentId = this.environmentIdFor(environment)
    const baseView: IslandItemView = {
      id,
      kind: 'bot',
      source: 'bot_chat',
      state: 'working',
      unread: false,
      title,
      subtitle: `${remotePrefix}${t('zh-CN', 'tracker.botChatSubtitle', { name: bot.name })}`,
      agent: bot.agent || undefined,
      startedAt: chat.lastActivityAt ?? now,
      updatedAt: chat.lastActivityAt ?? now,
      elapsedMs: 0,
      target: {
        type: 'bot_chat',
        bot: bot.name,
        chatId: chat.id,
        ...(environment ? { environment } : {}),
        ...(bot.id ? { botId: bot.id } : {}),
        ...(environmentId ? { environmentId } : {})
      },
      botName: bot.name,
      ...(bot.id ? { botId: bot.id } : {}),
      ...(environment ? { hostLabel: clipText(serverName, 120) } : {})
    }
    const view = applyBotAvatarFields(baseView, this.avatarFor(bot))
    return {
      item: view,
      fingerprint: `working|${chat.lastActivityAt ?? 0}`,
      remote: Boolean(environment),
      scope: environment ? `remote:${environment}` : `local:${bot.name}`,
      ...(explicitTitle ? {} : { titleFallback: 'botChat' as const }),
      chatSubtitleBotName: bot.name,
      ...(environment ? { remoteServerName: clipText(serverName, 120) } : {})
    }
  }

  private avatarFor(bot: BotInfo): BotAvatarRecord | undefined {
    // Remote bots never read the local `~/.orca/bots` folder; they fall back
    // directly to their original Coding Agent brand icon in the worker.
    if (bot.remote) return undefined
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
    const subtitle = this.subtitleFor(entry, language) ?? item.subtitle
    return {
      ...item,
      title,
      ...(subtitle !== undefined ? { subtitle } : {}),
      elapsedMs: Math.max(0, now - item.startedAt)
    }
  }

  private subtitleFor(entry: BotEntryInternal, language: UiLanguage): string | undefined {
    const remotePrefix =
      entry.remoteServerName !== undefined
        ? t(language, 'tracker.remotePrefix', { server: entry.remoteServerName })
        : ''
    if (entry.chatSubtitleBotName !== undefined) {
      return `${remotePrefix}${t(language, 'tracker.botChatSubtitle', { name: entry.chatSubtitleBotName })}`
    }
    if (entry.itemSubtitleBotName !== undefined) {
      return `${remotePrefix}Bot · ${entry.itemSubtitleBotName} · #${entry.itemSubtitleNumber ?? ''}`
    }
    return undefined
  }

  getEntries(): IslandItemView[] {
    const now = this.now()
    const language = this.getLanguage()
    return this.entries.map((entry) => this.localizeEntry(entry, language, now))
  }

  getCounts(): IslandCounts {
    return countItems(this.entries.map(({ item }) => item))
  }

  private sortEntries(entries: BotEntryInternal[]): BotEntryInternal[] {
    return entries.sort((a, b) => {
      const rank = itemSortRank(a.item) - itemSortRank(b.item)
      if (rank !== 0) return rank
      return a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0
    })
  }

  private formatErrors(errors: readonly BotPollError[], language: UiLanguage): string {
    const separator = t(language, 'bot.errorSeparator')
    return errors
      .map(({ botName, error }) => {
        const detail = describeError(error, language)
        return botName ? `${botName}: ${detail}` : detail
      })
      .join(separator)
  }

  private combinedError(language: UiLanguage): string | null {
    const parts: string[] = []
    const local = this.formatErrors(this.localErrors, language)
    if (local) parts.push(local)
    const remote = this.formatErrors(this.remoteErrors, language)
    if (remote) parts.push(remote)
    for (const [selector, name] of this.remoteServerNames) {
      const record = this.remoteBackoff.get(selector)
      if (record && record.consecutiveFailures > 0 && record.lastError) {
        parts.push(`${name}: ${record.lastError}`)
      }
    }
    const unique = [...new Set(parts)]
    return unique.length > 0 ? clipText(unique.join(t(language, 'bot.errorSeparator')), 300) : null
  }

  getStatus(): BotMonitorView {
    const language = this.getLanguage()
    const error = this.combinedError(language)
    return {
      enabled: this.enabled,
      ok: error === null,
      bots: this.lastBotCount,
      remoteBots: this.lastRemoteBotCount,
      needsYou: this.entries.filter(({ item }) => item.state === 'blocked' || item.state === 'waiting').length,
      items: this.entries.length,
      lastPolledAt: this.lastPolledAt,
      lastError: error,
      pollIntervalMs: this.currentDelay.delayMs,
      throttled: this.currentDelay.throttled
    }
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
    .map(({ item }) => {
      const target = item.target
      const targetDetail =
        target?.type === 'bot_chat'
          ? [target.chatId ?? '', target.environment ?? '', target.botId ?? '', target.environmentId ?? '', target.workspaceId ?? ''].join('|')
          : ''
      return `${item.id}|${item.state}|${item.title}|${item.question ?? ''}|${item.updatedAt}|${target?.type ?? ''}|${targetDetail}|${item.hostLabel ?? ''}|${item.avatarKey ?? ''}|${item.avatarBg ?? ''}|${item.avatarEmoji ?? ''}`
    })
    .join('\n')
}

function createConcurrencyGate(limit: number): () => Promise<() => void> {
  const max = Math.max(1, Math.trunc(limit))
  let active = 0
  const queue: Array<() => void> = []
  return () =>
    new Promise<() => void>((resolve) => {
      const start = (): void => {
        active += 1
        let released = false
        resolve(() => {
          if (released) return
          released = true
          active -= 1
          const next = queue.shift()
          if (next) next()
        })
      }
      if (active < max) start()
      else queue.push(start)
    })
}

async function runTaskPool<T>(
  tasks: ReadonlyArray<() => Promise<T>>,
  concurrency: number,
  gate: () => Promise<() => void>
): Promise<T[]> {
  const results: T[] = new Array(tasks.length)
  const limit = Math.max(1, Math.min(Math.trunc(concurrency), tasks.length || 1))
  let next = 0
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    for (;;) {
      const index = next++
      if (index >= tasks.length) return
      const release = await gate()
      try {
        results[index] = await tasks[index]()
      } finally {
        release()
      }
    }
  })
  await Promise.all(workers)
  return results
}

function describeError(error: unknown, language: UiLanguage = 'zh-CN'): string {
  if (error instanceof OrcaCliError) return clipText(formatCliError(error, language), 300)
  if (error && typeof error === 'object') {
    const value = error as { message?: unknown }
    if (typeof value.message === 'string' && value.message) return clipText(value.message, 300)
  }
  return clipText(String(error ?? t(language, 'panel.unknownError')), 300)
}
