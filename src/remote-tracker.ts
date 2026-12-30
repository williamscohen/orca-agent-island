// Tracks paired Remote Orca Servers through the read-only local `orca` CLI.
//
// Discovery:
//   * `orca environment list --json` -> paired servers (`{ environments: [...] }`);
//   * merged (deduplicated by selector) with `server: { name, on }` entries from
//     `orca bot list --json` (shared from BotTracker when available).
//
// Polling:
//   * `orca worktree ps --environment <selector> --json` -> remote worktrees and
//     their agents. Runs on an adaptive interval (15 s normal, 60 s while the
//     island is hidden and Orca is in the foreground) with bounded concurrency.
//   * Each server has independent offline/timeout backoff (30 s -> 60 s ->
//     120 s cap) measured from the failure completion time, so an unreachable
//     server never stalls healthy servers or local monitoring and never floods
//     the log.
//   * Every server result is projected and committed independently as soon as
//     that server finishes, so one hanging server cannot delay other servers'
//     rows or notifications.
//
// Projection:
//   * Active / permission (`blocked`) / waiting / unread-done / recently active
//     remote workspaces and agents become `IslandItemView` rows labelled with
//     their server name. Inactive worktrees with no agents (historical zombies)
//     are filtered out; `status: 'active'` with no agents is not treated as
//     working.
//   * Completion transitions on an initialized server set an unread flag;
//     `onUnreadDone` fires once for newly completed/failed unread rows. Failed
//     servers keep their previous-state map so recovery never re-notifies or
//     resurrects read rows.

import {
  OrcaCliError,
  isValidEnvironmentSelector,
  type BotInfo,
  type OrcaEnvironment,
  type OrcaRemoteAgent,
  type OrcaRemoteWorktree
} from './cli'
import { clipText } from './protocol'
import { countItems, isTerminalState, itemSortRank } from './agent-tracker'
import type {
  AgentState,
  IslandCounts,
  IslandItemView,
  JumpTarget,
  RemoteMonitorView,
  RemoteServerState,
  RemoteServerStatusView
} from './types'

export const DEFAULT_REMOTE_POLL_INTERVAL_MS = 15_000
export const DEFAULT_REMOTE_THROTTLED_INTERVAL_MS = 60_000
export const DEFAULT_REMOTE_RECENT_WINDOW_MS = 5 * 60_000
export const DEFAULT_REMOTE_BACKOFF_BASE_MS = 30_000
export const DEFAULT_REMOTE_BACKOFF_MAX_MS = 120_000
export const DEFAULT_REMOTE_MAX_SERVERS = 8
export const DEFAULT_REMOTE_CONCURRENCY = 3
export const DEFAULT_REMOTE_MAX_ENTRIES_PER_SERVER = 64

const FUTURE_ACTIVITY_SKEW_MS = 60_000
const MAX_PREVIOUS_STATES = 1000

/** The subset of the CLI wrapper the remote tracker needs. */
export interface RemoteCli {
  listEnvironments(): Promise<OrcaEnvironment[]>
  listWorktreePs(environment: string): Promise<OrcaRemoteWorktree[]>
  /** Optional fallback discovery from `bot list` server entries. */
  listBots?(): Promise<BotInfo[]>
}

export interface RemoteAdaptivePollState {
  islandVisible: boolean
  orcaVisible: boolean
  orcaFocused: boolean
}

export interface RemotePollDelay {
  delayMs: number
  throttled: boolean
  reason: 'normal' | 'island-hidden-orca-foreground'
}

export function computeRemotePollDelay(
  state: RemoteAdaptivePollState,
  baseIntervalMs: number = DEFAULT_REMOTE_POLL_INTERVAL_MS,
  throttledIntervalMs: number = DEFAULT_REMOTE_THROTTLED_INTERVAL_MS
): RemotePollDelay {
  const base = Math.max(1000, Math.trunc(baseIntervalMs))
  const slow = Math.max(base, Math.trunc(throttledIntervalMs))
  if (!state.islandVisible && state.orcaVisible && state.orcaFocused) {
    return { delayMs: slow, throttled: true, reason: 'island-hidden-orca-foreground' }
  }
  return { delayMs: base, throttled: false, reason: 'normal' }
}

/** 30 s -> 60 s -> 120 s cap (exponential, clamped). */
export function computeRemoteBackoffDelay(
  consecutiveFailures: number,
  baseMs: number = DEFAULT_REMOTE_BACKOFF_BASE_MS,
  maxMs: number = DEFAULT_REMOTE_BACKOFF_MAX_MS
): number {
  const failures = Math.max(1, Math.trunc(consecutiveFailures))
  const base = Math.max(1000, Math.trunc(baseMs))
  const cap = Math.max(base, Math.trunc(maxMs))
  return Math.min(cap, base * 2 ** Math.min(failures - 1, 8))
}

export interface RemoteBackoffRecord {
  consecutiveFailures: number
  nextRetryAt: number | null
  lastOkAt: number | null
  lastError: string | null
  lastLoggedFailures: number
}

/** Per-server offline backoff shared by RemoteTracker and BotTracker. */
export class RemoteBackoffTracker {
  private readonly records = new Map<string, RemoteBackoffRecord>()

  constructor(
    private readonly baseMs: number = DEFAULT_REMOTE_BACKOFF_BASE_MS,
    private readonly maxMs: number = DEFAULT_REMOTE_BACKOFF_MAX_MS
  ) {}

  get(selector: string): RemoteBackoffRecord | undefined {
    return this.records.get(selector)
  }

  /** True while the server is in backoff and its next retry is in the future. */
  shouldSkip(selector: string, now: number): boolean {
    const record = this.records.get(selector)
    if (!record || record.nextRetryAt === null || record.consecutiveFailures === 0) return false
    return now < record.nextRetryAt
  }

  recordSuccess(selector: string, now: number): void {
    this.records.set(selector, {
      consecutiveFailures: 0,
      nextRetryAt: null,
      lastOkAt: now,
      lastError: null,
      lastLoggedFailures: 0
    })
  }

  recordFailure(
    selector: string,
    now: number,
    error: string
  ): { delayMs: number; failures: number; shouldLog: boolean } {
    const previous = this.records.get(selector)
    const failures = (previous?.consecutiveFailures ?? 0) + 1
    const delayMs = computeRemoteBackoffDelay(failures, this.baseMs, this.maxMs)
    // Log only the first three escalating failures (30 s, 60 s, 120 s); the
    // 120 s cap repeats silently so an offline server never floods the log.
    const shouldLog = failures <= 3 && failures !== (previous?.lastLoggedFailures ?? 0)
    this.records.set(selector, {
      consecutiveFailures: failures,
      nextRetryAt: now + delayMs,
      lastOkAt: previous?.lastOkAt ?? null,
      lastError: clipText(sanitizeErrorText(error), 300),
      lastLoggedFailures: shouldLog ? failures : (previous?.lastLoggedFailures ?? 0)
    })
    return { delayMs, failures, shouldLog }
  }

  /** Removes records for servers that are no longer paired/discovered. */
  prune(activeSelectors: Iterable<string>): void {
    const keep = new Set(activeSelectors)
    for (const selector of [...this.records.keys()]) {
      if (!keep.has(selector)) this.records.delete(selector)
    }
  }

  reset(): void {
    this.records.clear()
  }
}

export interface RemoteServerDescriptor {
  /** Stable selector passed to `--environment`. */
  selector: string
  /** Display name shown in the panel and row labels. */
  name: string
  id: string
}

export interface RemoteProjectedItem {
  id: string
  state: AgentState
  /** `'bot'` for remote Bot home workspaces, otherwise `'agent'`. */
  kind: 'agent' | 'bot'
  /** Island item source; always the valid `'terminal'` enum value. */
  source: 'terminal'
  /** Bot name for remote Bot home rows. */
  botName?: string
  /** Worktree-level unread flag supplied by `worktree ps`. */
  unreadFromSource: boolean
  /** Worktree activity fell inside the recent window. */
  recent: boolean
  title: string
  subtitle: string
  agent?: string
  workspaceId?: string
  workspaceName?: string
  terminalId?: string
  sessionId?: string
  hostLabel: string
  startedAt: number
  updatedAt: number
  /** Agent-level timestamp (never mixed with worktree lastActivityAt). */
  agentTimestamp: number | null
  /** Completion judgment clock: terminal transition time, aligned with mainAgentDoneAt. */
  completionTimestamp: number | null
  /** Agent-level state start timestamp, when the host provides it. */
  agentStartedAt: number | null
  target: JumpTarget
}

/** Accepts only positive finite timestamps (0/NaN/Infinity count as missing). */
export function positiveTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/** Max of the Agent's own timestamps only; never includes worktree lastActivityAt. */
export function remoteAgentTimestamp(agent: OrcaRemoteAgent): number | null {
  const values = [
    positiveTimestamp(agent.updatedAt),
    positiveTimestamp(agent.mainAgentStateStartedAt),
    positiveTimestamp(agent.stateStartedAt)
  ].filter((value): value is number => value !== null)
  return values.length > 0 ? Math.max(...values) : null
}

/** Agent-level start timestamp from stateStartedAt / mainAgentStateStartedAt. */
export function remoteAgentStartedAt(agent: OrcaRemoteAgent): number | null {
  const values = [
    positiveTimestamp(agent.mainAgentStateStartedAt),
    positiveTimestamp(agent.stateStartedAt)
  ].filter((value): value is number => value !== null)
  return values.length > 0 ? Math.max(...values) : null
}

/**
 * Completion clock for terminal rows, aligned with Orca's mainAgentDoneAt:
 *   * folded terminal mainAgent -> mainAgentStateStartedAt (fallback stateStartedAt);
 *     row-level updatedAt heartbeats from a still-running child are never used.
 *   * ordinary terminal row -> stateStartedAt, falling back to updatedAt only
 *     when the row's own state is terminal and stateStartedAt is missing.
 */
export function remoteAgentCompletionTimestamp(agent: OrcaRemoteAgent): number | null {
  const mainState = mapRemoteAgentState(agent.mainAgentState, agent.outcome)
  if (mainState !== null && isTerminalState(mainState)) {
    return (
      positiveTimestamp(agent.mainAgentStateStartedAt) ??
      positiveTimestamp(agent.stateStartedAt)
    )
  }
  const rowState = mapRemoteAgentState(agent.state, agent.outcome)
  if (rowState !== null && isTerminalState(rowState)) {
    return positiveTimestamp(agent.stateStartedAt) ?? positiveTimestamp(agent.updatedAt)
  }
  return null
}

function normalized(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

/**
 * Maps a remote agent/workspace state to the shared five-state machine.
 * Aligns with the local AgentTracker: a `done` state whose `mainAgent.outcome`
 * is `failure` becomes `failed`.
 */
export function mapRemoteAgentState(state: unknown, outcome?: unknown): AgentState | null {
  if (state !== null && typeof state === 'object' && !Array.isArray(state)) {
    const agent = state as { state?: unknown; mainAgentState?: unknown; outcome?: unknown }
    return (
      mapRemoteAgentState(agent.mainAgentState, agent.outcome) ??
      mapRemoteAgentState(agent.state, agent.outcome)
    )
  }
  const value = normalized(state).replace(/-/g, '_')
  const outcomeValue = normalized(outcome).replace(/-/g, '_')
  switch (value) {
    case 'working':
    case 'active':
    case 'running':
    case 'in_progress':
      return 'working'
    case 'blocked':
    case 'permission':
    case 'needs_you':
    case 'needsyou':
      return 'blocked'
    case 'waiting':
    case 'pending':
      return 'waiting'
    case 'done':
    case 'completed':
      return outcomeValue === 'failure' || outcomeValue === 'failed' ? 'failed' : 'done'
    case 'failed':
    case 'error':
      return 'failed'
    default:
      return null
  }
}

function workspaceAlertState(worktree: OrcaRemoteWorktree): AgentState | null {
  const values = [worktree.status, worktree.sidebarStatus, worktree.workspaceStatus].map(normalized)
  if (values.some((value) => value === 'permission' || value === 'blocked')) return 'blocked'
  if (values.some((value) => value === 'waiting')) return 'waiting'
  return null
}

/** `status: 'active'` only means a terminal process is alive; it is NOT a
 *  working Agent signal. Only an explicit `working` status counts. */
function isWorkspaceWorking(worktree: OrcaRemoteWorktree): boolean {
  // Only an explicit `status: 'working'` counts; `active` merely means a
  // terminal process is alive and is never treated as a running Agent.
  return normalized(worktree.status) === 'working'
}

function isWorkspaceActive(worktree: OrcaRemoteWorktree): boolean {
  const values = [worktree.status, worktree.sidebarStatus].map(normalized)
  return values.some((value) => value === 'active' || value === 'working')
}

function worktreeLabel(worktree: OrcaRemoteWorktree): string {
  return worktree.displayName || worktree.repo || '工作区'
}

function agentTitle(agent: OrcaRemoteAgent, worktree: OrcaRemoteWorktree): string {
  const title =
    agent.taskTitle || agent.conversationName || agent.displayName || worktreeLabel(worktree)
  return clipText(title || '远程 Agent', 200)
}

function remoteBotName(worktree: OrcaRemoteWorktree): string {
  const name =
    (worktree.bot ?? '').trim() ||
    (worktree.displayName ?? '').trim() ||
    worktreeLabel(worktree).trim()
  return clipText(name || 'Bot', 250)
}

/**
 * Picks a clear task title for a remote Bot home row. The raw `agentType`
 * (e.g. `claude`) is never allowed to become the title.
 */
function remoteBotTitle(agent: OrcaRemoteAgent | null, botName: string): string {
  const sameAsBot = (value: string): boolean =>
    value.trim().toLowerCase() === botName.trim().toLowerCase()
  const activity = (agent?.activityTitle ?? '').trim()
  const genericActivity = activity.toLowerCase() === 'home'
  if (agent) {
    const taskTitle = (agent.taskTitle ?? '').trim()
    if (taskTitle) return clipText(taskTitle, 200)
    if (activity && !genericActivity && !sameAsBot(activity)) return clipText(activity, 200)
    const conversation = (agent.conversationName ?? '').trim()
    if (conversation && !sameAsBot(conversation)) return clipText(conversation, 200)
    if (activity) return clipText(activity, 200)
  }
  return clipText(botName, 200)
}

function resolveRemoteBotId(
  worktree: OrcaRemoteWorktree,
  selector: string,
  botName: string,
  resolveBotId?: (selector: string, botName: string) => string | undefined
): string | undefined {
  const fromOwner = (worktree.botOwner?.botId ?? '').trim()
  if (fromOwner) return clipText(fromOwner, 200)
  if (!resolveBotId) return undefined
  try {
    const value = resolveBotId(selector, botName)
    const trimmed = typeof value === 'string' ? value.trim() : ''
    return trimmed ? clipText(trimmed, 200) : undefined
  } catch {
    return undefined
  }
}

function remoteBotChatId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.startsWith('-')) return undefined
  return clipText(trimmed, 500)
}

function remoteBotTarget(
  worktree: OrcaRemoteWorktree,
  botName: string,
  agent: OrcaRemoteAgent | null,
  selector: string,
  botId?: string
): JumpTarget {
  const environmentId = (worktree.environment?.id ?? '').trim()
  const workspaceId = clipText(worktree.worktreeId, 500)
  const chatId = remoteBotChatId(agent?.orcaSessionId)
  return {
    type: 'bot_chat',
    bot: botName,
    ...(chatId ? { chatId } : {}),
    environment: selector,
    ...(environmentId ? { environmentId: clipText(environmentId, 200) } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(botId ? { botId } : {})
  }
}

/**
 * Projects one remote worktree and its agents into island rows.
 *
 * Rules:
 *   * Inactive worktrees with no agents (and no workspace alert/unread) are
 *     historical zombies and are skipped.
 *   * Working / blocked / waiting agents are always included.
 *   * Done / failed agents are included only when the worktree is unread,
 *     recently active or explicitly `status: 'working'` (never merely because
 *     `status: 'active'` with stale read history).
 *   * Workspace-level permission/waiting overrides an active agent's state.
 *   * A worktree with no projected agent rows still produces a workspace row
 *     only when it is blocked, waiting, unread or explicitly `working` with no
 *     agents. `status: 'active'` + `agents: []` yields no row.
 */
export function projectRemoteWorktree(
  worktree: OrcaRemoteWorktree,
  serverName: string,
  selector: string,
  now: number,
  recentWindowMs: number = DEFAULT_REMOTE_RECENT_WINDOW_MS,
  resolveBotId?: (selector: string, botName: string) => string | undefined
): RemoteProjectedItem[] {
  const label = serverName || selector
  const worktreeName = worktreeLabel(worktree)
  const botHome = worktree.botHome === true
  const botName = botHome ? remoteBotName(worktree) : ''
  const botId = botHome ? resolveRemoteBotId(worktree, selector, botName, resolveBotId) : undefined
  const alert = workspaceAlertState(worktree)
  const active = isWorkspaceActive(worktree)
  const working = isWorkspaceWorking(worktree)
  const unread = worktree.unread === true
  const agents = Array.isArray(worktree.agents) ? worktree.agents : []
  const lastActivityAt =
    typeof worktree.lastActivityAt === 'number' && Number.isFinite(worktree.lastActivityAt)
      ? worktree.lastActivityAt
      : null
  const recent =
    lastActivityAt !== null &&
    now - lastActivityAt >= -FUTURE_ACTIVITY_SKEW_MS &&
    now - lastActivityAt <= Math.max(0, recentWindowMs)
  // Keep timestamps stable when worktree.ps omits lastActivityAt; a null
  // timestamp must not rewrite updatedAt to `now` on every poll.
  const startedAt = lastActivityAt ?? 0
  const updatedAt = lastActivityAt ?? 0

  if (agents.length === 0 && !active && alert === null && !unread) {
    // Inactive, no agents, no alert/unread: zombie history.
    return []
  }

  const items: RemoteProjectedItem[] = []
  agents.forEach((agent, index) => {
    const agentTimestamp = remoteAgentTimestamp(agent)
    const completionTimestamp = remoteAgentCompletionTimestamp(agent)
    const agentStartedAt = remoteAgentStartedAt(agent)
    const agentRecent =
      agentTimestamp !== null &&
      now - agentTimestamp >= -FUTURE_ACTIVITY_SKEW_MS &&
      now - agentTimestamp <= Math.max(0, recentWindowMs)
    let state =
      mapRemoteAgentState(agent.mainAgentState, agent.outcome) ??
      mapRemoteAgentState(agent.state, agent.outcome)
    if (
      alert !== null &&
      state !== 'blocked' &&
      state !== 'waiting' &&
      state !== 'failed' &&
      (state === 'working' || state === 'done' || state === null)
    ) {
      state = alert
    }
    if (!state) return
    const terminal = state === 'done' || state === 'failed'
    if (terminal && !unread && !recent && !working && !agentRecent) return
    const terminalId = clipText(agent.address || agent.paneKey, 500)
    const workspaceId = clipText(worktree.worktreeId, 500)
    if (!terminalId || !workspaceId) return
    const key = agent.paneKey || agent.address || `${worktree.worktreeId}:${index}`
    items.push({
      id: clipText(`remote:agent:${selector}:${key}`, 512),
      state,
      ...(botHome ? { kind: 'bot' as const, botName } : { kind: 'agent' as const }),
      source: 'terminal',
      unreadFromSource: unread,
      recent,
      title: botHome ? remoteBotTitle(agent, botName) : agentTitle(agent, worktree),
      subtitle: `远程 ${clipText(label, 120)} · ${clipText(worktreeName, 160)}`,
      ...(agent.agentType ? { agent: clipText(agent.agentType, 128) } : {}),
      workspaceId,
      workspaceName: clipText(worktreeName, 500),
      terminalId,
      ...(agent.orcaSessionId ? { sessionId: clipText(agent.orcaSessionId, 500) } : {}),
      hostLabel: clipText(label, 120),
      startedAt,
      // Display may fall back to worktree lastActivityAt, but completion
      // detection only ever compares agentTimestamp.
      updatedAt: agentTimestamp ?? updatedAt,
      agentTimestamp,
      completionTimestamp,
      agentStartedAt,
      target: botHome
        ? remoteBotTarget(worktree, botName, agent, selector, botId)
        : {
            type: 'terminal',
            terminalId,
            workspaceId,
            environment: selector
          }
    })
  })

  if (items.length === 0) {
    let state: AgentState | null = alert
    if (state === null && unread) state = 'done'
    if (state === null && working && agents.length === 0) state = 'working'
    if (state === null) return []
    const workspaceId = clipText(worktree.worktreeId, 500)
    if (!workspaceId) return []
    items.push({
      id: clipText(`remote:workspace:${selector}:${workspaceId}`, 512),
      state,
      ...(botHome ? { kind: 'bot' as const, botName } : { kind: 'agent' as const }),
      source: 'terminal',
      unreadFromSource: unread,
      recent,
      title: botHome ? clipText(botName, 200) : clipText(worktreeName, 200),
      subtitle: `远程 ${clipText(label, 120)} · 工作区`,
      workspaceId,
      workspaceName: clipText(worktreeName, 500),
      hostLabel: clipText(label, 120),
      startedAt,
      updatedAt,
      agentTimestamp: null,
      completionTimestamp: null,
      agentStartedAt: null,
      target: botHome
        ? remoteBotTarget(worktree, botName, null, selector, botId)
        : {
            type: 'workspace',
            workspaceId,
            environment: selector
          }
    })
  }

  return items
}

/**
 * Projects a remote Bot home into the lightweight row used only by the jump
 * lookup. Visible entries are intentionally filtered for activity, but a Bot's
 * folder id is still required to open that Bot in the existing main window
 * after its home becomes inactive.
 */
export function projectRemoteBotHomeWorkspace(
  worktree: OrcaRemoteWorktree,
  serverName: string,
  selector: string,
  resolveBotId?: (selector: string, botName: string) => string | undefined
): IslandItemView | null {
  if (worktree.botHome !== true) return null
  const workspaceId = clipText(worktree.worktreeId, 500)
  if (!workspaceId) return null
  const botName = remoteBotName(worktree)
  const botId = resolveRemoteBotId(worktree, selector, botName, resolveBotId)
  const label = serverName || selector
  const updatedAt =
    typeof worktree.lastActivityAt === 'number' && Number.isFinite(worktree.lastActivityAt)
      ? worktree.lastActivityAt
      : 0
  return {
    id: clipText(`remote:bot-home:${selector}:${workspaceId}`, 512),
    kind: 'bot',
    source: 'terminal',
    state: 'done',
    unread: false,
    title: clipText(botName, 200),
    workspaceId,
    workspaceName: clipText(worktreeLabel(worktree), 500),
    botName,
    hostLabel: clipText(label, 120),
    startedAt: 0,
    updatedAt,
    elapsedMs: 0,
    target: remoteBotTarget(worktree, botName, null, selector, botId)
  }
}

async function runWithConcurrency<T>(
  tasks: ReadonlyArray<() => Promise<T>>,
  concurrency: number
): Promise<T[]> {
  const results: T[] = new Array(tasks.length)
  const limit = Math.max(1, Math.min(Math.trunc(concurrency), tasks.length || 1))
  let next = 0
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    for (;;) {
      const index = next++
      if (index >= tasks.length) return
      results[index] = await tasks[index]()
    }
  })
  await Promise.all(workers)
  return results
}

interface ServerMeta extends RemoteServerDescriptor {
  order: number
}

interface PreviousState {
  state: AgentState
  unread: boolean
  /** Agent-level timestamp used for terminal-to-terminal completion checks. */
  agentTimestamp: number | null
  /** Completion judgment clock for terminal rows. */
  completionTimestamp: number | null
  /** Real start time recorded during the active phase (or Agent state start). */
  startedAt: number | null
  /** Frozen completion time for terminal rows. */
  finishedAt: number | null
  /** True when finishedAt was synthesized from poll completion time. */
  finishedAtSynthetic: boolean
  /** Frozen elapsed duration for terminal rows. */
  elapsedMs: number | null
  serverKey: string
}

interface ServerCandidate {
  row: RemoteProjectedItem
  terminal: boolean
  unread: boolean
  freshUnread: boolean
  startedAt: number | null
  finishedAt: number | null
  finishedAtSynthetic: boolean
  elapsedMs: number | null
}

interface RemoteEntryInternal {
  item: IslandItemView
  serverKey: string
  fingerprint: string
}

export interface RemoteTrackerOptions {
  cli: RemoteCli
  now?: () => number
  log?: (message: string) => void
  onChange?: (reason: string) => void
  /** Fires for each newly observed unread terminal item on initialized servers. */
  onUnreadDone?: (items: IslandItemView[]) => void
  enabled?: boolean
  baseIntervalMs?: number
  throttledIntervalMs?: number
  recentWindowMs?: number
  maxServers?: number
  /** Per-server projected row cap (priority: blocked/waiting > working > unread > newest). */
  maxEntriesPerServer?: number
  backoffBaseMs?: number
  backoffMaxMs?: number
  maxConcurrency?: number
  adaptive?: RemoteAdaptivePollState
  /** Extra server discovery (`bot list` server entries), merged and deduped. */
  discoverBotServers?: () => Promise<Array<{ name: string; on: string }>>
  /** Remote bot count shown in the panel status block. */
  getRemoteBotCount?: () => number
  /** Resolves a remote Bot's id from `(server selector, bot name)` when the
   *  worktree payload has no `botOwner.botId`. */
  resolveBotId?: (selector: string, botName: string) => string | undefined
  /** Test seam for timers; defaults to global setTimeout/clearTimeout. */
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
}

export class RemoteTracker {
  private readonly cli: RemoteCli
  private readonly now: () => number
  private readonly log: (message: string) => void
  private readonly onChange: ((reason: string) => void) | undefined
  private readonly onUnreadDone: ((items: IslandItemView[]) => void) | undefined
  private readonly baseIntervalMs: number
  private readonly throttledIntervalMs: number
  private readonly recentWindowMs: number
  private readonly maxServers: number
  private readonly maxEntriesPerServer: number
  private readonly maxConcurrency: number
  private readonly discoverBotServers: (() => Promise<Array<{ name: string; on: string }>>) | undefined
  private readonly getRemoteBotCount: (() => number) | undefined
  private readonly resolveBotId:
    | ((selector: string, botName: string) => string | undefined)
    | undefined
  private readonly setTimerFn: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimerFn: (timer: ReturnType<typeof setTimeout>) => void
  private readonly backoff: RemoteBackoffTracker

  private enabled: boolean
  private started = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private adaptive: RemoteAdaptivePollState
  private polling = false
  private pendingPoll = false
  private inflight: Promise<void> | null = null
  /** Monotonically increasing; bumped by stop()/setEnabled(false). */
  private pollGeneration = 0
  private manualPollGeneration: number | null = null

  private serverMeta = new Map<string, ServerMeta>()
  private entries: RemoteEntryInternal[] = []
  /** All Bot-home folder ids from each server's latest successful poll. */
  private botHomesByServer = new Map<string, IslandItemView[]>()
  private previousStates = new Map<string, PreviousState>()
  private initializedServers = new Set<string>()
  private discoveryError: string | null = null
  private hasEmittedInitial = false
  private lastSignature = ''
  private lastPolledAt: number | null = null
  private lastError: string | null = null
  private currentDelay: RemotePollDelay

  constructor(options: RemoteTrackerOptions) {
    this.cli = options.cli
    this.now = options.now ?? (() => Date.now())
    this.log = options.log ?? (() => {})
    this.onChange = options.onChange
    this.onUnreadDone = options.onUnreadDone
    this.enabled = options.enabled ?? true
    this.baseIntervalMs = options.baseIntervalMs ?? DEFAULT_REMOTE_POLL_INTERVAL_MS
    this.throttledIntervalMs = options.throttledIntervalMs ?? DEFAULT_REMOTE_THROTTLED_INTERVAL_MS
    this.recentWindowMs = options.recentWindowMs ?? DEFAULT_REMOTE_RECENT_WINDOW_MS
    this.maxServers = Math.max(1, Math.trunc(options.maxServers ?? DEFAULT_REMOTE_MAX_SERVERS))
    const rawMaxEntries = options.maxEntriesPerServer
    this.maxEntriesPerServer =
      typeof rawMaxEntries === 'number' && Number.isFinite(rawMaxEntries)
        ? Math.max(1, Math.trunc(rawMaxEntries))
        : DEFAULT_REMOTE_MAX_ENTRIES_PER_SERVER
    this.maxConcurrency = Math.max(1, Math.trunc(options.maxConcurrency ?? DEFAULT_REMOTE_CONCURRENCY))
    this.discoverBotServers = options.discoverBotServers
    this.getRemoteBotCount = options.getRemoteBotCount
    this.resolveBotId = options.resolveBotId
    this.setTimerFn = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms))
    this.clearTimerFn = options.clearTimer ?? ((timer) => clearTimeout(timer))
    this.backoff = new RemoteBackoffTracker(
      options.backoffBaseMs ?? DEFAULT_REMOTE_BACKOFF_BASE_MS,
      options.backoffMaxMs ?? DEFAULT_REMOTE_BACKOFF_MAX_MS
    )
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

  start(): void {
    if (this.started) return
    this.started = true
    if (!this.enabled) return
    this.pollAndReschedule()
  }

  stop(): void {
    // Invalidate any in-flight poll so its late result cannot resurrect rows.
    this.pollGeneration += 1
    this.manualPollGeneration = null
    this.started = false
    this.pendingPoll = false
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
      if (this.timer !== null) {
        this.clearTimerFn(this.timer)
        this.timer = null
      }
      this.entries = []
      this.botHomesByServer.clear()
      this.previousStates.clear()
      this.initializedServers.clear()
      this.serverMeta.clear()
      this.backoff.reset()
      this.discoveryError = null
      this.hasEmittedInitial = false
      this.lastSignature = ''
      this.lastError = null
      this.lastPolledAt = null
      this.emitChange('disabled')
      return
    }
    this.emitChange('enabled')
    if (this.started && this.timer === null) this.pollAndReschedule()
  }

  setAdaptiveState(state: RemoteAdaptivePollState): void {
    const next: RemoteAdaptivePollState = {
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
    const changed =
      delay.delayMs !== this.currentDelay.delayMs || delay.throttled !== this.currentDelay.throttled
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

  private computeDelay(): RemotePollDelay {
    return computeRemotePollDelay(this.adaptive, this.baseIntervalMs, this.throttledIntervalMs)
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
        this.log(`远程服务器轮询失败：${describeError(error)}`)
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
    const generation = this.pollGeneration
    if (!this.started) this.manualPollGeneration = generation
    this.polling = true
    const run = this.doPoll(generation)
      .catch((error) => {
        this.log(`远程服务器轮询失败：${describeError(error)}`)
      })
      .finally(() => {
        this.polling = false
        this.inflight = null
        if (!this.started && this.manualPollGeneration === generation) {
          this.manualPollGeneration = null
        }
        if (this.pendingPoll) {
          this.pendingPoll = false
          if (this.enabled && this.started) {
            void this.pollNow().catch((error) => {
              this.log(`远程服务器轮询失败：${describeError(error)}`)
            })
          }
        }
      })
    this.inflight = run
    return run
  }

  private isPollValid(generation: number): boolean {
    return (
      generation === this.pollGeneration &&
      this.enabled &&
      (this.started || this.manualPollGeneration === generation)
    )
  }

  private async discoverServers(): Promise<{
    servers: RemoteServerDescriptor[]
    error: string | null
    complete: boolean
  }> {
    const found = new Map<string, RemoteServerDescriptor>()
    let error: string | null = null
    let complete = true
    const add = (descriptor: RemoteServerDescriptor): void => {
      const existing = found.get(descriptor.selector)
      if (!existing) {
        found.set(descriptor.selector, descriptor)
        return
      }
      if (!existing.name && descriptor.name) existing.name = descriptor.name
      if (!existing.id && descriptor.id) existing.id = descriptor.id
    }

    try {
      const environments = await this.cli.listEnvironments()
      for (const environment of environments) {
        const name = (environment.name || '').trim()
        const id = (environment.id || '').trim()
        const selector = isValidEnvironmentSelector(name)
          ? name
          : isValidEnvironmentSelector(id)
            ? id
            : ''
        if (!selector) continue
        add({ selector, id, name: name || id || selector })
      }
    } catch (caught) {
      error = describeError(caught)
      complete = false
    }

    try {
      const botServers = this.discoverBotServers
        ? await this.discoverBotServers()
        : this.cli.listBots
          ? (await this.cli.listBots()).flatMap((bot) =>
              bot.remote && bot.server ? [bot.server] : []
            )
          : []
      for (const server of botServers) {
        const name = (server.name || '').trim()
        const on = (server.on || '').trim()
        const selector = isValidEnvironmentSelector(on)
          ? on
          : isValidEnvironmentSelector(name)
            ? name
            : ''
        if (!selector) continue
        add({ selector, id: '', name: name || selector })
      }
    } catch (caught) {
      if (!error) {
        error = describeError(caught)
        complete = false
      }
    }

    const servers = [...found.values()]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.selector < b.selector ? -1 : 1))
      .slice(0, this.maxServers)
    return { servers, error, complete }
  }

  private async doPoll(generation: number): Promise<void> {
    this.currentDelay = this.computeDelay()
    if (!this.isPollValid(generation)) return

    const discovery = await this.discoverServers()
    if (!this.isPollValid(generation)) return
    this.discoveryError = discovery.error

    const previousMeta = this.serverMeta
    if (!discovery.error || discovery.servers.length > 0 || previousMeta.size === 0) {
      const nextMeta = new Map<string, ServerMeta>()
      discovery.servers.forEach((server, index) => {
        nextMeta.set(server.selector, { ...server, order: index })
      })
      for (const selector of previousMeta.keys()) {
        if (nextMeta.has(selector)) continue
        this.entries = this.entries.filter((entry) => entry.serverKey !== selector)
        this.botHomesByServer.delete(selector)
        this.initializedServers.delete(selector)
      }
      this.serverMeta = nextMeta
    }
    if (discovery.complete) {
      this.backoff.prune(this.serverMeta.keys())
    }

    const servers = [...this.serverMeta.values()].sort((a, b) => a.order - b.order)
    this.refreshAggregate(generation, this.now())
    if (!this.isPollValid(generation)) return

    const dueServers = servers.filter(
      (server) => !this.backoff.shouldSkip(server.selector, this.now())
    )
    await runWithConcurrency(
      dueServers.map((server) => async () => {
        if (!this.isPollValid(generation)) return
        try {
          const worktrees = await this.cli.listWorktreePs(server.selector)
          if (!this.isPollValid(generation)) return
          const completedAt = this.now()
          this.backoff.recordSuccess(server.selector, completedAt)
          this.applyServerSuccess(generation, server, worktrees, completedAt)
        } catch (caught) {
          if (!this.isPollValid(generation)) return
          const completedAt = this.now()
          const message = describeError(caught)
          const failure = this.backoff.recordFailure(server.selector, completedAt, message)
          if (failure.shouldLog) {
            this.log(
              `远程服务器 ${server.name} 轮询失败（连续 ${failure.failures} 次，${Math.round(failure.delayMs / 1000)} 秒后重试）：${message}`
            )
          }
          this.applyServerFailure(generation, server, completedAt)
        }
      }),
      this.maxConcurrency
    )
    if (this.isPollValid(generation)) this.refreshAggregate(generation, this.now())
  }

  private applyServerSuccess(
    generation: number,
    server: ServerMeta,
    worktrees: OrcaRemoteWorktree[],
    completedAt: number
  ): void {
    if (!this.isPollValid(generation)) return
    const wasInitialized = this.initializedServers.has(server.selector)
    const previousMap = this.previousStates
    const nextPrevious = new Map(previousMap)

    const candidates: ServerCandidate[] = []
    const botHomes: IslandItemView[] = []
    for (const worktree of worktrees) {
      const botHome = projectRemoteBotHomeWorkspace(
        worktree,
        server.name,
        server.selector,
        this.resolveBotId
      )
      if (botHome) botHomes.push(botHome)
      const projected = projectRemoteWorktree(
        worktree,
        server.name,
        server.selector,
        completedAt,
        this.recentWindowMs,
        this.resolveBotId
      )
      for (const row of projected) {
        candidates.push(
          this.evaluateCandidate(row, previousMap.get(row.id), wasInitialized, completedAt)
        )
      }
    }

    const kept = this.capServerCandidates(candidates)
    const nextEntries: RemoteEntryInternal[] = []
    const fresh: IslandItemView[] = []
    for (const candidate of kept) {
      const { row, terminal, unread, freshUnread } = candidate
      const item: IslandItemView = {
        id: row.id,
        kind: row.kind,
        source: row.source,
        state: row.state,
        unread,
        title: row.title,
        subtitle: row.subtitle,
        ...(row.agent ? { agent: row.agent } : {}),
        ...(row.workspaceId ? { workspaceId: row.workspaceId } : {}),
        ...(row.workspaceName ? { workspaceName: row.workspaceName } : {}),
        ...(row.terminalId ? { terminalId: row.terminalId } : {}),
        ...(row.sessionId ? { sessionId: row.sessionId } : {}),
        ...(row.botName ? { botName: row.botName } : {}),
        hostLabel: row.hostLabel,
        startedAt: candidate.startedAt ?? row.startedAt,
        updatedAt: row.updatedAt,
        elapsedMs: candidate.elapsedMs ?? 0,
        ...(terminal && candidate.finishedAt !== null ? { finishedAt: candidate.finishedAt } : {}),
        target: row.target
      }
      nextPrevious.set(item.id, {
        state: item.state,
        unread,
        agentTimestamp: row.agentTimestamp,
        completionTimestamp: row.completionTimestamp,
        startedAt: candidate.startedAt,
        finishedAt: candidate.finishedAt,
        finishedAtSynthetic: candidate.finishedAtSynthetic,
        elapsedMs: candidate.elapsedMs,
        serverKey: server.selector
      })
      nextEntries.push({
        item,
        serverKey: server.selector,
        fingerprint: `${item.kind}|${item.state}|${item.updatedAt}|${item.title}|${item.botName ?? ''}`
      })
      if (terminal && freshUnread) fresh.push(item)
    }

    this.initializedServers.add(server.selector)
    this.previousStates = capPreviousStates(nextPrevious)
    this.entries = sortEntries([
      ...this.entries.filter((entry) => entry.serverKey !== server.selector),
      ...nextEntries
    ])
    this.botHomesByServer.set(server.selector, botHomes)
    this.refreshAggregate(generation, completedAt)
    if (!this.isPollValid(generation)) return
    if (fresh.length > 0) {
      try {
        this.onUnreadDone?.(fresh)
      } catch {
        // Notification hooks must never break polling.
      }
    }
  }

  private evaluateCandidate(
    row: RemoteProjectedItem,
    previous: PreviousState | undefined,
    wasInitialized: boolean,
    completedAt: number
  ): ServerCandidate {
    const terminal = isTerminalState(row.state)
    let unread = false
    let freshUnread = false
    let newCompletion = false
    if (terminal) {
      if (!wasInitialized) {
        // First successful poll of this server: quiet baseline from source.
        unread = row.unreadFromSource
      } else if (previous) {
        const previousTerminal = isTerminalState(previous.state)
        if (!previousTerminal) {
          // Real active -> terminal transition: unread + one notification.
          unread = true
          freshUnread = true
          newCompletion = true
        } else if (
          row.completionTimestamp !== null &&
          previous.completionTimestamp !== null &&
          row.completionTimestamp > previous.completionTimestamp
        ) {
          // A real new completion requires the terminal transition clock to
          // move forward; row-level updatedAt heartbeats from a running child
          // Agent never count.
          newCompletion = true
          unread = true
          freshUnread = !previous.unread
        } else {
          unread = previous.unread
        }
      } else {
        // Historical terminal rows observed for the first time on an
        // already-initialized server must not resurrect as unread/notify.
        unread = false
      }
    }

    let startedAt: number | null
    let finishedAt: number | null = null
    let finishedAtSynthetic = false
    let elapsedMs: number | null = null
    if (!terminal) {
      const previousActive = previous !== undefined && !isTerminalState(previous.state)
      startedAt = (previousActive ? previous.startedAt : null) ?? row.agentStartedAt ?? null
    } else {
      const preserve =
        previous !== undefined && isTerminalState(previous.state) && !newCompletion
      if (preserve) {
        if (previous.finishedAtSynthetic) {
          // Old-host rows may have a poll-synthesized finishedAt. Once a real
          // Agent completion timestamp arrives, use it instead of subtracting
          // a new startedAt from the old synthetic value.
          if (row.completionTimestamp !== null) {
            startedAt = previous.startedAt ?? row.agentStartedAt ?? null
            finishedAt = row.completionTimestamp
            finishedAtSynthetic = false
            elapsedMs = previous.elapsedMs ?? computeElapsedMs(startedAt, finishedAt)
          } else {
            startedAt = previous.startedAt
            finishedAt = previous.finishedAt
            finishedAtSynthetic = true
            elapsedMs = previous.elapsedMs
          }
        } else {
          startedAt = previous.startedAt ?? row.agentStartedAt ?? null
          finishedAt = previous.finishedAt ?? row.completionTimestamp ?? null
          finishedAtSynthetic = previous.finishedAt === null && row.completionTimestamp === null
          elapsedMs = previous.elapsedMs ?? computeElapsedMs(startedAt, finishedAt)
        }
      } else {
        const previousActive = previous !== undefined && !isTerminalState(previous.state)
        startedAt = previousActive
          ? previous.startedAt ?? row.agentStartedAt ?? null
          : row.agentStartedAt ?? previous?.startedAt ?? null
        if (row.completionTimestamp !== null) {
          finishedAt = row.completionTimestamp
          finishedAtSynthetic = false
        } else {
          finishedAt = completedAt
          finishedAtSynthetic = true
        }
        elapsedMs = computeElapsedMs(startedAt, finishedAt)
      }
    }

    return {
      row,
      terminal,
      unread,
      freshUnread,
      startedAt,
      finishedAt,
      finishedAtSynthetic,
      elapsedMs
    }
  }

  private capServerCandidates(candidates: ServerCandidate[]): ServerCandidate[] {
    if (candidates.length <= this.maxEntriesPerServer) return candidates
    const rank = (candidate: ServerCandidate): number => {
      if (candidate.row.state === 'blocked') return 0
      if (candidate.row.state === 'waiting') return 1
      if (candidate.row.state === 'working') return 2
      return candidate.unread ? 3 : 4
    }
    return [...candidates]
      .sort((a, b) => {
        const rankDiff = rank(a) - rank(b)
        if (rankDiff !== 0) return rankDiff
        if (a.row.updatedAt !== b.row.updatedAt) return b.row.updatedAt - a.row.updatedAt
        return a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0
      })
      .slice(0, this.maxEntriesPerServer)
  }

  private applyServerFailure(generation: number, server: ServerMeta, completedAt: number): void {
    if (!this.isPollValid(generation)) return
    // Drop only this server's visible rows; previousStates/initializedServers
    // are preserved so recovery neither re-notifies nor resurrects read rows.
    this.entries = this.entries.filter((entry) => entry.serverKey !== server.selector)
    this.botHomesByServer.delete(server.selector)
    this.refreshAggregate(generation, completedAt)
  }

  private refreshAggregate(generation: number, at: number): void {
    if (!this.isPollValid(generation)) return
    const servers = [...this.serverMeta.values()].sort((a, b) => a.order - b.order)
    const backoffErrors: string[] = []
    for (const server of servers) {
      const record = this.backoff.get(server.selector)
      if (record && record.consecutiveFailures > 0 && record.lastError) {
        backoffErrors.push(`${server.name}: ${record.lastError}`)
      }
    }
    const errorParts = [
      ...new Set([...(this.discoveryError ? [this.discoveryError] : []), ...backoffErrors])
    ]
    const lastError = errorParts.length > 0 ? clipText(errorParts.join('；'), 300) : null
    const signature = `${entriesSignature(this.entries)}\n${serverStatusSignature(servers, this.backoff)}\n${lastError ?? ''}`
    const changed = signature !== this.lastSignature
    const previousError = this.lastError
    this.lastSignature = signature
    this.lastError = lastError
    if (servers.length > 0 || this.discoveryError !== null) this.lastPolledAt = at
    const meaningful =
      this.entries.length > 0 || servers.length > 0 || lastError !== null || this.hasEmittedInitial
    if (changed && meaningful) {
      this.emitChange(this.hasEmittedInitial ? 'poll' : 'initial-poll')
      this.hasEmittedInitial = true
    } else if (lastError !== null && lastError !== previousError) {
      this.emitChange('poll-error')
    }
  }

  /** Clears the unread flag of one finished remote row. */
  markRead(id: string): boolean {
    const entry = this.entries.find((candidate) => candidate.item.id === id)
    if (!entry || !entry.item.unread) return false
    entry.item.unread = false
    const previous = this.previousStates.get(id)
    if (previous) previous.unread = false
    this.emitChange('read')
    return true
  }

  markAllRead(): boolean {
    let changed = false
    for (const entry of this.entries) {
      if (!entry.item.unread) continue
      entry.item.unread = false
      const previous = this.previousStates.get(entry.item.id)
      if (previous) previous.unread = false
      changed = true
    }
    if (changed) this.emitChange('read-all')
    return changed
  }

  getEntries(): IslandItemView[] {
    const now = this.now()
    return this.entries.map(({ item }) => ({
      ...item,
      elapsedMs: isTerminalState(item.state)
        ? Math.max(0, item.elapsedMs)
        : item.startedAt > 0
          ? Math.max(0, now - item.startedAt)
          : 0
    }))
  }

  /**
   * Remote Bot home rows for jump enrichment, including homes omitted from
   * `getEntries()` by the visibility filter. A failed or removed server is
   * dropped until the next successful poll.
   */
  getBotHomeEntries(): IslandItemView[] {
    return [...this.botHomesByServer.values()].flatMap((entries) =>
      entries.map((item) => ({
        ...item,
        ...(item.target ? { target: { ...item.target } } : {})
      }))
    )
  }

  getCounts(): IslandCounts {
    return countItems(this.entries.map(({ item }) => item))
  }

  getServers(): RemoteServerDescriptor[] {
    return [...this.serverMeta.values()]
      .sort((a, b) => a.order - b.order)
      .map(({ selector, name, id }) => ({ selector, name, id }))
  }

  getStatus(): RemoteMonitorView {
    const servers = [...this.serverMeta.values()].sort((a, b) => a.order - b.order)
    const serverList: RemoteServerStatusView[] = servers.map((server) => {
      const record = this.backoff.get(server.selector)
      const failures = record?.consecutiveFailures ?? 0
      let state: RemoteServerState
      if (failures > 0) state = 'backoff'
      else if (record && record.lastOkAt !== null) state = 'online'
      else state = 'offline'
      const agents = this.entries.filter(
        (entry) => entry.serverKey === server.selector && entry.item.id.startsWith('remote:agent:')
      ).length
      return {
        id: server.id,
        name: server.name,
        state,
        consecutiveFailures: failures,
        nextRetryAt: record?.nextRetryAt ?? null,
        lastOkAt: record?.lastOkAt ?? null,
        lastError: record?.lastError ?? null,
        agents
      }
    })
    const online = serverList.filter((server) => server.state === 'online').length
    return {
      enabled: this.enabled,
      ok: this.lastError === null,
      servers: serverList.length,
      online,
      backoff: serverList.length - online,
      agents: serverList.reduce((total, server) => total + server.agents, 0),
      bots: this.getRemoteBotCount ? this.getRemoteBotCount() : 0,
      items: this.entries.length,
      lastPolledAt: this.lastPolledAt,
      lastError: this.lastError,
      pollIntervalMs: this.currentDelay.delayMs,
      throttled: this.currentDelay.throttled,
      serverList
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

export function computeElapsedMs(
  startedAt: number | null,
  finishedAt: number | null
): number | null {
  if (startedAt === null || finishedAt === null) return null
  if (!Number.isFinite(startedAt) || !Number.isFinite(finishedAt)) return null
  const diff = finishedAt - startedAt
  if (!Number.isFinite(diff)) return null
  return diff >= 0 ? diff : 0
}

function sortEntries(entries: RemoteEntryInternal[]): RemoteEntryInternal[] {
  return entries.sort((a, b) => {
    const rank = itemSortRank(a.item) - itemSortRank(b.item)
    if (rank !== 0) return rank
    return a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0
  })
}

function capPreviousStates(
  states: Map<string, PreviousState>
): Map<string, PreviousState> {
  if (states.size <= MAX_PREVIOUS_STATES) return states
  const trimmed = new Map<string, PreviousState>()
  const skip = states.size - MAX_PREVIOUS_STATES
  let index = 0
  for (const [key, value] of states) {
    if (index++ < skip) continue
    trimmed.set(key, value)
  }
  return trimmed
}

function serverStatusSignature(
  servers: readonly ServerMeta[],
  backoff: RemoteBackoffTracker
): string {
  return servers
    .map((server) => {
      const record = backoff.get(server.selector)
      return `${server.selector}|${record?.consecutiveFailures ?? 0}|${record?.nextRetryAt ?? ''}|${record?.lastError ?? ''}`
    })
    .join('\n')
}

function entriesSignature(entries: readonly RemoteEntryInternal[]): string {
  return entries
    .map(({ item }) => {
      const target = item.target
      const targetDetail =
        target?.type === 'bot_chat'
          ? [target.environment ?? '', target.chatId ?? '', target.botId ?? '', target.environmentId ?? '', target.workspaceId ?? ''].join('|')
          : target && 'environment' in target
            ? target.environment ?? ''
            : ''
      return `${item.id}|${item.kind}|${item.botName ?? ''}|${item.state}|${item.unread}|${item.title}|${item.subtitle ?? ''}|${item.updatedAt}|${item.hostLabel ?? ''}|${target?.type ?? ''}|${targetDetail}`
    })
    .join('\n')
}

function sanitizeErrorText(input: unknown): string {
  const text = typeof input === 'string' ? input : input == null ? '' : String(input)
  return clipText(
    text
      .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' '),
    300
  )
}

function describeError(error: unknown): string {
  if (error instanceof OrcaCliError) {
    const code = sanitizeErrorText(error.code) || 'cli_error'
    return clipText(`${code}: ${sanitizeErrorText(error.message)}`, 300)
  }
  if (error && typeof error === 'object') {
    const value = error as { message?: unknown }
    if (typeof value.message === 'string' && value.message) return sanitizeErrorText(value.message)
  }
  return sanitizeErrorText(error ?? '未知错误') || '未知错误'
}
