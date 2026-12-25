// Tracks Orca terminal agents: snapshot on start, incremental
// `agent.status.changed` events, and workspace lifecycle events.
//
// Unified state machine: working / blocked / waiting / done / failed.
// `failed` is derived when a `done` status carries a failure outcome
// (`mainAgent.outcome === 'failure'`, or `event.outcome === 'failure'`).
//
// Unread "finished" mark:
//   * A transition into done/failed from a non-terminal state (or done <-> failed)
//     sets `unread = true`.
//   * A repeated `done` event for an entry that is already done keeps the
//     current flag, so a dismissed badge does not come back on its own.
//   * The flag clears when the item is jumped to (click), dismissed from the
//     panel/helper, or when workspace focus moves to the entry's workspace.
//   * On the initial snapshot, a finished entry starts unread only when its
//     workspace reports `status.unread === true` (and failed entries start
//     unread when there is no workspace status to judge by).
//
// Host methods are guarded with `host.has(...)`; a missing method or a rejected
// call degrades to fewer fields instead of failing activation.

import {
  type AgentState,
  type IslandCounts,
  type IslandItemView,
  type JumpTarget,
  type UiLanguage
} from './types'
import {
  AGENT_BRAND_ALIASES,
  normalizeAgentId,
  resolveAgentBrandToken
} from './agent-brand'
import { clipText } from './protocol'
import { t } from './i18n'

export interface HostClient {
  has(method: string): boolean
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>
}

export interface WorkspaceStatusRow {
  state: 'working' | 'permission' | 'done' | 'active' | 'inactive'
  unread: boolean
  terminalCount: number
  lastActivityAt: number | null
}

export interface WorkspaceRow {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project?: string | null
  projectId?: string | null
  path: string
  branch: string | null
  hostId: string | null
  status?: WorkspaceStatusRow
}

export interface AgentRow {
  terminalId: string | null
  title: string | null
  agent: string | null
  state: 'working' | 'blocked' | 'waiting' | 'done'
  stateStartedAt: number
  sessionId?: string | null
  task?: { title: string } | null
}

export interface SessionRow {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  hostId?: string
  branch?: string | null
  createdAt?: number | null
  updatedAt: number
  messageCount: number
  totalTokens: number
  running: boolean
}

export type AgentEventOutcome =
  | 'success'
  | 'failure'
  | 'cancellation'
  | 'superseded'
  | 'interruption'
  | 'unconfirmed'

export interface AgentStatusChangedPayload {
  workspaceId: string | null
  workspaceListId?: string
  paneKey: string
  terminalId?: string
  title?: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  receivedAt?: number
  outcome?: AgentEventOutcome
  mainAgent?: {
    state: 'working' | 'blocked' | 'waiting' | 'done'
    outcome?: AgentEventOutcome
    stateStartedAt: number
  }
  sessionId?: string
}

export interface WorkspaceCreatedPayload {
  workspaceId: string
  workspaceListId?: string
  kind: 'worktree' | 'folder'
  path: string
  branch: string
}

export interface WorkspaceRemovedPayload {
  workspaceId: string
  workspaceListId?: string
  kind: 'worktree' | 'folder'
  path: string
}

export interface WorkspaceChangedPayload {
  context: {
    workspaceId?: string
    branch: string
    displayName: string
    terminals: { id: string; title?: string }[]
  } | null
}

/** Normalized alias -> canonical brand key, covering every Orca Coding Agent
 *  (`TuiAgent` + `dsb`) and common aliases. Null-prototype + frozen so names
 *  like `constructor` / `toString` / `__proto__` never resolve. */
export const INFER_AGENT_ALIASES: Readonly<Record<string, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, string>, AGENT_BRAND_ALIASES)
)

/** Common English words that double as agent aliases. Terminal-title
 *  inference only maps these when the whole normalized title is the word
 *  (`Continue`, `Pi`, `Factory`), never from prose tokens (`Continue work`,
 *  `Pi notes`, `Factory reset`). Display lookup (`resolveAgentBrandKey`)
 *  remains permissive. */
const EXACT_MATCH_ONLY_AGENT_WORDS: ReadonlySet<string> = new Set([
  'amp',
  'ante',
  'aug',
  'augment',
  'continue',
  'crush',
  'droid',
  'factory',
  'goose',
  'kilo',
  'muse',
  'pi'
])

function resolveInferAgentToken(token: string): string | null {
  if (!token || EXACT_MATCH_ONLY_AGENT_WORDS.has(token)) return null
  return resolveAgentBrandToken(token)
}

/** Conservative inference resolver: exact whole-title aliases (including the
 *  common-word ones), then unambiguous prose tokens / hyphenated pairs. */
function resolveInferAgentKey(value: string): string | null {
  const normalized = normalizeAgentId(value)
  if (!normalized) return null
  const direct = AGENT_BRAND_ALIASES[normalized]
  if (direct) return direct
  const tokens = value.toLowerCase().split(/[^a-z0-9]+/)
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!token) continue
    const next = tokens[index + 1]
    if (next) {
      const pair = resolveInferAgentToken(token + next)
      if (pair) return pair
    }
    const resolved = resolveInferAgentToken(token)
    if (resolved) return resolved
  }
  return null
}

/** Conservative word-boundary inference for Coding Agent names from terminal
 *  titles, pane keys and ids. Path-like strings and soft substrings are
 *  ignored so ordinary project directory names are not misclassified. */
export function inferAgentKind(...values: Array<string | null | undefined>): string | undefined {
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const value = raw.trim()
    if (!value) continue
    // A path or directory-like title is never treated as an agent identity.
    if (/[\\/]/.test(value) || /^[a-zA-Z]:/.test(value) || value.startsWith('~')) continue
    const canonical = resolveInferAgentKey(value)
    if (canonical) return canonical
  }
  return undefined
}

export interface AgentTransition {
  entry: IslandItemView
  previousState: AgentState | null
  state: AgentState
  isNew: boolean
  /** Transitioned into blocked/waiting (a person is needed). */
  enteredNeedsAttention: boolean
  /** Transitioned into done/failed. */
  enteredTerminal: boolean
}

interface AgentEntry {
  id: string
  kind: 'agent'
  source: 'terminal'
  state: AgentState
  unread: boolean
  title: string
  subtitle?: string
  agent?: string
  workspaceId?: string
  workspaceName?: string
  terminalId?: string
  sessionId?: string
  tokens?: number
  messageCount?: number
  startedAt: number
  updatedAt: number
  finishedAt?: number
  target?: JumpTarget
  paneKey?: string
  terminalTitle?: string
  taskTitle?: string
  /** Internal workspace filesystem path used only for local Bot-avatar
   *  matching in the worker; never copied into `IslandItemView` or snapshots. */
  workspacePath?: string
  /** True when `title` is the generic terminal-agent fallback; rendered in the
   *  current UI language on read so existing rows switch instantly. */
  titleFallback?: boolean
}

export interface AgentTrackerOptions {
  host: HostClient
  now?: () => number
  log?: (message: string) => void
  /** Called after any state mutation (debounce/post separately). */
  onChange?: (reason: string) => void
  /** Cap on workspaces queried during a snapshot (default 32). */
  maxWorkspaces?: number
  /** Number of sessions requested from `agent.listSessions` (default 50). */
  sessionLimit?: number
  /** Current UI language getter; defaults to zh-CN (tests/back-compat). */
  getLanguage?: () => UiLanguage
}

const TERMINAL_STATES: ReadonlySet<AgentState> = new Set(['done', 'failed'])

export function isTerminalState(state: AgentState): boolean {
  return TERMINAL_STATES.has(state)
}

/** Maps the host's four-state agent status (+ optional outcome) to our five. */
export function deriveAgentState(
  state: 'working' | 'blocked' | 'waiting' | 'done',
  outcome?: AgentEventOutcome | null
): AgentState {
  if (state === 'done' && outcome === 'failure') return 'failed'
  return state
}

/** Pure unread transition used by events, snapshots and tests. */
export function nextUnreadFlag(
  previous: { state: AgentState; unread: boolean } | null,
  nextState: AgentState,
  isNew: boolean
): boolean {
  if (!isTerminalState(nextState)) return false
  if (previous === null) return isNew
  if (!isTerminalState(previous.state)) return true
  if (previous.state !== nextState) return true
  return previous.unread
}

/** Sort rank used by the panel and the helper hover card:
 *  Needs you/blocked > unread done > unread failed > working > waiting >
 *  failed (read) > done (read). */
export function itemSortRank(item: Pick<IslandItemView, 'state' | 'unread'>): number {
  if (item.state === 'blocked') return 0
  if (item.state === 'done') return item.unread ? 1 : 6
  if (item.state === 'failed') return item.unread ? 2 : 5
  if (item.state === 'working') return 3
  return 4 // waiting
}

export function sortItems<T extends Pick<IslandItemView, 'state' | 'unread' | 'updatedAt' | 'id'>>(
  items: readonly T[]
): T[] {
  return [...items].sort((a, b) => {
    const rank = itemSortRank(a) - itemSortRank(b)
    if (rank !== 0) return rank
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

export function countItems(items: readonly Pick<IslandItemView, 'state' | 'unread'>[]): IslandCounts {
  const counts: IslandCounts = {
    working: 0,
    blocked: 0,
    waiting: 0,
    done: 0,
    failed: 0,
    unreadDone: 0,
    needsYou: 0,
    total: items.length
  }
  for (const item of items) {
    counts[item.state] += 1
    if (item.unread && (item.state === 'done' || item.state === 'failed')) counts.unreadDone += 1
  }
  counts.needsYou = counts.blocked + counts.waiting
  return counts
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown, max = 512): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || trimmed
}

function parseWorkspace(raw: unknown): WorkspaceRow | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  if (!id) return null
  const statusRaw = isRecord(raw.status) ? raw.status : null
  const status: WorkspaceStatusRow | undefined = statusRaw
    ? {
        state: (['working', 'permission', 'done', 'active', 'inactive'] as const).includes(
          statusRaw.state as never
        )
          ? (statusRaw.state as WorkspaceStatusRow['state'])
          : 'inactive',
        unread: statusRaw.unread === true,
        terminalCount: num(statusRaw.terminalCount) ?? 0,
        lastActivityAt: num(statusRaw.lastActivityAt)
      }
    : undefined
  return {
    id,
    kind: raw.kind === 'folder' ? 'folder' : 'worktree',
    name: str(raw.name) || basename(str(raw.path)) || id,
    project: typeof raw.project === 'string' ? raw.project : null,
    projectId: typeof raw.projectId === 'string' ? raw.projectId : null,
    path: str(raw.path, 2048),
    branch: typeof raw.branch === 'string' ? raw.branch : null,
    hostId: typeof raw.hostId === 'string' ? raw.hostId : null,
    ...(status ? { status } : {})
  }
}

function parseAgentRow(raw: unknown): AgentRow | null {
  if (!isRecord(raw)) return null
  const state = raw.state
  if (state !== 'working' && state !== 'blocked' && state !== 'waiting' && state !== 'done') {
    return null
  }
  const task = isRecord(raw.task) && typeof raw.task.title === 'string' ? { title: raw.task.title } : null
  return {
    terminalId: typeof raw.terminalId === 'string' && raw.terminalId ? raw.terminalId : null,
    title: typeof raw.title === 'string' && raw.title ? raw.title : null,
    agent: typeof raw.agent === 'string' && raw.agent ? raw.agent : null,
    state,
    stateStartedAt: num(raw.stateStartedAt) ?? 0,
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId ? raw.sessionId : null,
    task
  }
}

function parseSessionRow(raw: unknown): SessionRow | null {
  if (!isRecord(raw)) return null
  const sessionId = str(raw.sessionId)
  if (!sessionId) return null
  return {
    sessionId,
    agent: str(raw.agent, 128),
    title: str(raw.title, 400),
    workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : null,
    hostId: typeof raw.hostId === 'string' ? raw.hostId : undefined,
    branch: typeof raw.branch === 'string' ? raw.branch : null,
    createdAt: num(raw.createdAt),
    updatedAt: num(raw.updatedAt) ?? 0,
    messageCount: num(raw.messageCount) ?? 0,
    totalTokens: num(raw.totalTokens) ?? 0,
    running: raw.running === true
  }
}

export class AgentTracker {
  private readonly host: HostClient
  private readonly now: () => number
  private readonly log: (message: string) => void
  private readonly onChange: ((reason: string) => void) | undefined
  private readonly maxWorkspaces: number
  private readonly sessionLimit: number
  private readonly getLanguage: () => UiLanguage
  private readonly entries = new Map<string, AgentEntry>()
  private readonly workspaces = new Map<string, WorkspaceRow>()
  private readonly paneAliases = new Map<string, string>()
  private readonly workspaceAliases = new Map<string, string>()
  /** Latest `agent.listSessions` index used by event-time agent inference. */
  private sessionsById = new Map<string, SessionRow>()
  private readonly agentBackfillInFlight = new Set<string>()
  private readonly agentBackfillDirty = new Set<string>()
  private focusedWorkspaceId: string | null = null
  private initialized = false

  constructor(options: AgentTrackerOptions) {
    this.host = options.host
    this.now = options.now ?? (() => Date.now())
    this.log = options.log ?? (() => {})
    this.onChange = options.onChange
    this.maxWorkspaces = options.maxWorkspaces ?? 32
    this.sessionLimit = options.sessionLimit ?? 50
    this.getLanguage = options.getLanguage ?? (() => 'zh-CN')
  }

  /** Initial snapshot: workspaces, their agents, and session token counts. */
  async init(): Promise<void> {
    this.initialized = true
    await this.reloadSnapshot()
  }

  /** Re-reads the snapshot, preserving unread flags for unchanged entries. */
  async refresh(): Promise<void> {
    await this.reloadSnapshot()
  }

  private async reloadSnapshot(): Promise<void> {
    const previous = new Map<string, AgentEntry>(this.entries)
    const previousCount = previous.size

    const loadedWorkspaces = await this.loadWorkspaces()
    if (loadedWorkspaces !== null) {
      this.workspaces.clear()
      for (const workspace of loadedWorkspaces) this.workspaces.set(workspace.id, workspace)
    }
    const workspaces = [...this.workspaces.values()]

    const sessions = await this.loadSessions()
    this.sessionsById = sessions

    // Query agents per workspace. `agents.list({ workspaceId })` needs host
    // API 1.10; if the host lacks it, fall back to the focused workspace once.
    const collected: { workspace: WorkspaceRow | null; agent: AgentRow }[] = []
    const queried: string[] = []
    let attempted = false
    if (workspaces.length > 0 && this.host.has('agents.list')) {
      attempted = true
      const slice = workspaces.slice(0, this.maxWorkspaces)
      for (const workspace of slice) {
        try {
          const rows = await this.callAgents(workspace.id)
          queried.push(workspace.id)
          for (const agent of rows) collected.push({ workspace, agent })
        } catch (error) {
          this.log(`agents.list(${workspace.id}) 失败：${describeError(error, this.getLanguage())}`)
        }
      }
    } else if (this.host.has('agents.list')) {
      attempted = true
      try {
        const rows = await this.callAgents(undefined)
        const focused = this.focusedWorkspaceId ?? null
        const workspace = focused ? (this.workspaces.get(focused) ?? null) : null
        for (const agent of rows) collected.push({ workspace, agent })
      } catch (error) {
        this.log(`agents.list() 失败：${describeError(error, this.getLanguage())}`)
      }
    }

    if (!attempted) {
      // The host offers no agents.list at all: keep whatever we had.
      this.emitChange('snapshot')
      return
    }

    const next = new Map<string, AgentEntry>()
    for (const { workspace, agent } of collected) {
      const state = deriveAgentState(agent.state, null)
      const key = this.entryIdForSnapshot(workspace?.id, agent)
      const prior = previous.get(key) ?? null
      const now = this.now()
      const startedAt = agent.stateStartedAt > 0 ? agent.stateStartedAt : now
      const session = agent.sessionId ? sessions.get(agent.sessionId) : null
      const workspaceName = workspace?.name
      const taskTitle = agent.task?.title?.trim() || ''
      const terminalTitle = agent.title?.trim() || ''
      const agentName =
        agent.agent?.trim() ||
        session?.agent?.trim() ||
        inferAgentKind(agent.title, agent.terminalId)
      const explicitFallback = session?.title?.trim() || workspaceName || agentName
      const fallbackTitle =
        explicitFallback || t(this.getLanguage(), 'tracker.terminalAgent')
      const title = clipText(taskTitle || terminalTitle || fallbackTitle, 200)
      const titleFallback = !(taskTitle || terminalTitle || explicitFallback)
      const subtitle = workspaceName && workspaceName !== title ? workspaceName : undefined
      const isTerminal = isTerminalState(state)
      let unread: boolean
      if (prior) {
        const sameState = prior.state === state
        unread = sameState ? prior.unread : nextUnreadFlag(prior, state, false)
      } else if (isTerminal) {
        if (workspace?.status) unread = workspace.status.unread === true
        else unread = state === 'failed'
      } else {
        unread = false
      }
      const entry: AgentEntry = {
        id: key,
        kind: 'agent',
        source: 'terminal',
        state,
        unread,
        title,
        ...(titleFallback ? { titleFallback: true } : {}),
        startedAt,
        updatedAt: now,
        terminalTitle: terminalTitle || undefined,
        taskTitle: taskTitle || undefined,
        ...(subtitle ? { subtitle } : {}),
        ...(workspace?.id ? { workspaceId: workspace.id } : {}),
        ...(workspace?.path ? { workspacePath: workspace.path } : {}),
        ...(workspaceName ? { workspaceName } : {}),
        ...(agentName ? { agent: agentName } : {}),
        ...(agent.terminalId ? { terminalId: agent.terminalId } : {}),
        ...(agent.sessionId ? { sessionId: agent.sessionId } : {}),
        ...(session ? { tokens: session.totalTokens, messageCount: session.messageCount } : {}),
        ...(prior?.paneKey ? { paneKey: prior.paneKey } : {}),
        ...(isTerminal ? { finishedAt: prior?.finishedAt ?? now } : {}),
        ...(this.targetFor(workspace?.id, agent.terminalId, agent.sessionId)
          ? { target: this.targetFor(workspace?.id, agent.terminalId, agent.sessionId) }
          : {})
      }
      next.set(key, entry)
    }

    // Keep event-only entries (panes that arrived while the snapshot loaded and
    // were not in any queried workspace) rather than dropping live events.
    if (queried.length > 0 || collected.length > 0) {
      for (const [id, entry] of previous) {
        if (next.has(id)) continue
        if (entry.id.startsWith('agent:pane:') && nowWithin(entry.updatedAt, this.now(), 10 * 60_000)) {
          next.set(id, entry)
        }
      }
    }

    this.entries.clear()
    for (const [id, entry] of next) this.entries.set(id, entry)
    this.rebuildAliases()
    if (this.entries.size !== previousCount || this.initialized) {
      this.emitChange('snapshot')
    }
  }

  /** Returns null when the method is unavailable or the call failed, so a
   *  refresh keeps the workspace metadata it already had. */
  private async loadWorkspaces(): Promise<WorkspaceRow[] | null> {
    if (!this.host.has('workspace.list')) return null
    try {
      const result = await this.host.call<Record<string, unknown>>('workspace.list', {
        includeStatus: true
      })
      const rows = isRecord(result) && Array.isArray(result.workspaces) ? result.workspaces : []
      return rows.flatMap((raw) => {
        const row = parseWorkspace(raw)
        return row ? [row] : []
      })
    } catch (error) {
      this.log(`workspace.list 失败：${describeError(error, this.getLanguage())}`)
      return null
    }
  }

  private async loadSessions(): Promise<Map<string, SessionRow>> {
    const out = new Map<string, SessionRow>()
    if (!this.host.has('agent.listSessions')) return out
    try {
      const result = await this.host.call<Record<string, unknown>>('agent.listSessions', {
        limit: this.sessionLimit
      })
      // Orca 1.4.321 returns `{ sessions, truncated }`.
      const list = isRecord(result) && Array.isArray(result.sessions) ? result.sessions : []
      for (const raw of list) {
        const row = parseSessionRow(raw)
        if (row) out.set(row.sessionId, row)
      }
    } catch (error) {
      this.log(`agent.listSessions 失败：${describeError(error, this.getLanguage())}`)
    }
    return out
  }

  private async callAgents(workspaceId: string | undefined): Promise<AgentRow[]> {
    const params = workspaceId ? { workspaceId } : undefined
    const result = await this.host.call<Record<string, unknown>>('agents.list', params)
    const rows = isRecord(result) && Array.isArray(result.agents) ? result.agents : []
    return rows.flatMap((raw) => {
      const row = parseAgentRow(raw)
      return row ? [row] : []
    })
  }

  private entryIdForSnapshot(workspaceId: string | undefined, agent: AgentRow): string {
    if (agent.terminalId) return `agent:${workspaceId ?? 'unknown'}:${agent.terminalId}`
    if (agent.sessionId) return `agent:session:${agent.sessionId}`
    return `agent:title:${workspaceId ?? 'unknown'}:${agent.agent ?? 'agent'}:${agent.title ?? ''}`
  }

  private targetFor(
    workspaceId: string | undefined,
    terminalId: string | null | undefined,
    _sessionId?: string | null
  ): JumpTarget | undefined {
    if (terminalId && workspaceId) return { type: 'terminal', workspaceId, terminalId }
    if (terminalId) return { type: 'terminal', terminalId }
    if (workspaceId) return { type: 'workspace', workspaceId }
    return undefined
  }

  /** Resolves an event's workspace id to the id `workspace.list` uses. */
  private resolveWorkspaceId(raw: string | null | undefined, listed?: string): string | undefined {
    if (listed) {
      if (raw) this.workspaceAliases.set(raw, listed)
      return listed
    }
    if (!raw) return undefined
    const aliased = this.workspaceAliases.get(raw)
    if (aliased) return aliased
    if (this.workspaces.has(raw)) return raw
    return raw
  }

  private rebuildAliases(): void {
    // Workspace alias map is kept between snapshots. Pane aliases are rebuilt
    // from the entries that carry a paneKey or terminalId.
    this.paneAliases.clear()
    for (const entry of this.entries.values()) {
      if (entry.paneKey) this.paneAliases.set(entry.paneKey, entry.id)
    }
  }

  /** Resolves an agent name for an event: cached session first, then safe
   *  word-boundary inference from the event's title/pane/terminal id. */
  private agentNameForEvent(payload: AgentStatusChangedPayload): string | undefined {
    if (payload.sessionId) {
      const sessionAgent = this.sessionsById.get(payload.sessionId)?.agent?.trim()
      if (sessionAgent) return sessionAgent
    }
    return inferAgentKind(payload.title, payload.paneKey, payload.terminalId)
  }

  /** Schedules one debounced read-only `agents.list({ workspaceId })` backfill
   *  for event-only entries that still lack an agent name. Never blocks the
   *  event loop and never throws; failures are logged quietly. If another
   *  backfill need arrives while a request is in flight, a `dirty` flag makes
   *  the in-flight request run one coalesced follow-up round instead of
   *  dropping the newer entries. */
  private scheduleAgentBackfill(workspaceId: string): void {
    if (!this.host.has('agents.list')) return
    if (this.agentBackfillInFlight.has(workspaceId)) {
      this.agentBackfillDirty.add(workspaceId)
      return
    }
    this.agentBackfillInFlight.add(workspaceId)
    void Promise.resolve().then(() => this.drainAgentBackfill(workspaceId))
  }

  private async drainAgentBackfill(workspaceId: string): Promise<void> {
    try {
      let firstRound = true
      for (;;) {
        // Keep a dirty mark that arrived before this round started (or while
        // the previous request was in flight) so one follow-up round runs.
        if (!firstRound) this.agentBackfillDirty.delete(workspaceId)
        firstRound = false
        try {
          await this.backfillWorkspaceAgents(workspaceId)
        } catch (error) {
          this.log(`agents.list 回填失败：${describeError(error, this.getLanguage())}`)
        }
        if (!this.agentBackfillDirty.has(workspaceId)) break
      }
    } finally {
      this.agentBackfillInFlight.delete(workspaceId)
    }
  }

  private async backfillWorkspaceAgents(workspaceId: string): Promise<void> {
    if (!this.host.has('agents.list')) return
    const rows = await this.callAgents(workspaceId)
    let changed = false
    for (const entry of this.entries.values()) {
      if (entry.agent) continue
      if (entry.workspaceId !== workspaceId) continue
      const match = rows.find((row) => {
        if (row.terminalId && entry.terminalId && row.terminalId === entry.terminalId) return true
        if (row.sessionId && entry.sessionId && row.sessionId === entry.sessionId) return true
        const rowTitle = row.title?.trim()
        if (!rowTitle) return false
        return rowTitle === entry.title.trim() || rowTitle === entry.terminalTitle?.trim()
      })
      const agentName = match?.agent?.trim()
      if (!agentName) continue
      entry.agent = agentName
      changed = true
    }
    if (changed) this.emitChange('agent-backfill')
  }

  /**
   * Applies one `agent.status.changed` event. Returns what changed so the
   * caller can decide about notifications.
   */
  handleAgentEvent(payload: AgentStatusChangedPayload): AgentTransition {
    const now = this.now()
    const receivedAt = num(payload.receivedAt) ?? now
    const wsId = this.resolveWorkspaceId(payload.workspaceId, payload.workspaceListId)
    const workspace = wsId ? this.workspaces.get(wsId) : undefined
    const rawState = payload.mainAgent?.state ?? payload.state
    const outcome = payload.mainAgent?.outcome ?? payload.outcome ?? null
    const nextState = deriveAgentState(rawState, outcome)

    let entry: AgentEntry | undefined
    if (payload.terminalId) {
      for (const candidate of this.entries.values()) {
        if (candidate.terminalId !== payload.terminalId) continue
        if (wsId && candidate.workspaceId && candidate.workspaceId !== wsId) continue
        entry = candidate
        break
      }
    }
    if (!entry) {
      const aliasId = this.paneAliases.get(payload.paneKey)
      if (aliasId) entry = this.entries.get(aliasId)
    }
    if (!entry && payload.sessionId) {
      for (const candidate of this.entries.values()) {
        if (candidate.sessionId === payload.sessionId) {
          entry = candidate
          break
        }
      }
    }

    const eventAgent = this.agentNameForEvent(payload)
    const previousState: AgentState | null = entry ? entry.state : null
    const previousUnread = entry ? entry.unread : false
    const isNew = entry === undefined
    const entryId = entry
      ? entry.id
      : payload.terminalId
        ? `agent:${wsId ?? 'unknown'}:${payload.terminalId}`
        : `agent:pane:${payload.paneKey}`

    if (!entry) {
      const workspaceName = workspace?.name
      const explicitTitle = payload.title?.trim() || workspaceName || payload.sessionId
      const title = clipText(
        explicitTitle || t(this.getLanguage(), 'tracker.terminalAgent'),
        200
      )
      entry = {
        id: entryId,
        kind: 'agent',
        source: 'terminal',
        state: nextState,
        unread: false,
        title,
        ...(explicitTitle ? {} : { titleFallback: true }),
        startedAt:
          payload.mainAgent?.stateStartedAt && payload.mainAgent.stateStartedAt > 0
            ? payload.mainAgent.stateStartedAt
            : receivedAt,
        updatedAt: receivedAt,
        ...(workspaceName ? { workspaceName, subtitle: workspaceName } : {}),
        ...(wsId ? { workspaceId: wsId, ...(workspace?.path ? { workspacePath: workspace.path } : {}) } : {}),
        ...(eventAgent ? { agent: eventAgent } : {}),
        ...(payload.terminalId ? { terminalId: payload.terminalId } : {}),
        ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
        ...(payload.title ? { terminalTitle: payload.title } : {}),
        paneKey: payload.paneKey
      }
      this.entries.set(entry.id, entry)
    } else {
      const stateChanged = previousState !== nextState
      entry.state = nextState
      entry.updatedAt = Math.max(entry.updatedAt, receivedAt)
      entry.paneKey = payload.paneKey
      if (!entry.agent && eventAgent) entry.agent = eventAgent
      if (wsId) entry.workspaceId = wsId
      if (workspace?.name) {
        entry.workspaceName = workspace.name
        if (!entry.subtitle) entry.subtitle = workspace.name
      }
      if (workspace?.path) entry.workspacePath = workspace.path
      if (payload.terminalId) {
        const previousTerminalId = entry.terminalId
        entry.terminalId = payload.terminalId
        // Pane-only events may have created a workspace fallback target before
        // the terminal id arrived; upgrade it to the real terminal target. If
        // the terminal id changes later, refresh the terminal target as well
        // while preserving other target kinds (e.g. bot_chat).
        const targetIsStaleTerminal =
          entry.target?.type === 'terminal' &&
          (entry.target.terminalId !== payload.terminalId ||
            previousTerminalId !== payload.terminalId)
        if (!entry.target || entry.target.type === 'workspace' || targetIsStaleTerminal) {
          entry.target = this.targetFor(entry.workspaceId, payload.terminalId)
        }
      }
      if (payload.sessionId) entry.sessionId = payload.sessionId
      if (payload.title && !entry.taskTitle) entry.terminalTitle = payload.title
      if (stateChanged) {
        const startedAt = payload.mainAgent?.stateStartedAt
        entry.startedAt = startedAt && startedAt > 0 ? startedAt : receivedAt
      }
      if (isTerminalState(nextState)) {
        if (stateChanged || entry.finishedAt === undefined) entry.finishedAt = receivedAt
      } else {
        delete entry.finishedAt
      }
      const explicitTitle = payload.title?.trim() || workspace?.name
      if (explicitTitle && (!entry.title || entry.titleFallback)) {
        entry.title = clipText(explicitTitle, 200)
        delete entry.titleFallback
      } else if (!entry.title) {
        entry.title = clipText(t(this.getLanguage(), 'tracker.terminalAgent'), 200)
        entry.titleFallback = true
      }
    }

    entry.unread = nextUnreadFlag(
      previousState === null ? null : { state: previousState, unread: previousUnread },
      nextState,
      isNew
    )

    this.paneAliases.set(payload.paneKey, entry.id)
    if (!entry.target || entry.target.type === 'workspace') {
      if (entry.terminalId) {
        entry.target = this.targetFor(entry.workspaceId, entry.terminalId, entry.sessionId)
      } else if (entry.workspaceId && !entry.target) {
        // Pane-only events (e.g. structured-agent-session panes without a
        // terminal id) must still be jumpable via their workspace target.
        entry.target = { type: 'workspace', workspaceId: entry.workspaceId }
      }
    }
    if (isNew && !entry.agent && entry.workspaceId) {
      this.scheduleAgentBackfill(entry.workspaceId)
    }

    const transition: AgentTransition = {
      entry: this.view(entry),
      previousState,
      state: nextState,
      isNew,
      enteredNeedsAttention:
        (nextState === 'blocked' || nextState === 'waiting') && previousState !== nextState,
      enteredTerminal:
        isTerminalState(nextState) && (previousState === null || previousState !== nextState)
    }
    this.emitChange('agent-event')
    return transition
  }

  /** `workspace.created`: remember the workspace and try to load its agents. */
  async handleWorkspaceCreated(payload: WorkspaceCreatedPayload): Promise<void> {
    const listedId = payload.workspaceListId ?? payload.workspaceId
    this.workspaceAliases.set(payload.workspaceId, listedId)
    if (!this.workspaces.has(listedId)) {
      this.workspaces.set(listedId, {
        id: listedId,
        kind: payload.kind === 'folder' ? 'folder' : 'worktree',
        name: basename(payload.path) || payload.branch || listedId,
        path: payload.path,
        branch: payload.branch ?? null,
        hostId: null
      })
    }
    this.emitChange('workspace-created')
    if (!this.host.has('agents.list')) return
    try {
      const rows = await this.callAgents(listedId)
      for (const agent of rows) {
        if (!agent.terminalId) continue
        const id = `agent:${listedId}:${agent.terminalId}`
        if (this.entries.has(id)) continue
        const event: AgentStatusChangedPayload = {
          workspaceId: payload.workspaceId,
          workspaceListId: listedId,
          paneKey: agent.terminalId,
          terminalId: agent.terminalId,
          ...(agent.title ? { title: agent.title } : {}),
          state: agent.state,
          receivedAt: this.now(),
          ...(agent.stateStartedAt > 0
            ? { mainAgent: { state: agent.state, stateStartedAt: agent.stateStartedAt } }
            : {}),
          ...(agent.sessionId ? { sessionId: agent.sessionId } : {})
        }
        this.handleAgentEvent(event)
      }
    } catch (error) {
      this.log(`新工作区 agents.list 失败：${describeError(error, this.getLanguage())}`)
    }
  }

  /** `workspace.removed`: drop the workspace and its agent entries. */
  handleWorkspaceRemoved(payload: WorkspaceRemovedPayload): void {
    const id = this.resolveWorkspaceId(payload.workspaceId, payload.workspaceListId)
    if (!id) return
    this.workspaces.delete(id)
    let changed = false
    for (const [entryId, entry] of this.entries) {
      if (entry.workspaceId === id) {
        this.entries.delete(entryId)
        changed = true
      }
    }
    this.rebuildAliases()
    if (this.focusedWorkspaceId === id) this.focusedWorkspaceId = null
    if (changed) this.emitChange('workspace-removed')
  }

  /**
   * `workspace.changed`: track the focused workspace; moving focus to another
   * workspace clears the unread finished marks of that workspace's entries.
   */
  handleWorkspaceChanged(payload: WorkspaceChangedPayload): void {
    const ctx = payload.context
    const wsId = ctx?.workspaceId
      ? this.resolveWorkspaceId(ctx.workspaceId)
      : undefined
    let changed = false
    if (wsId && wsId !== this.focusedWorkspaceId) {
      this.focusedWorkspaceId = wsId
      let cleared = false
      for (const entry of this.entries.values()) {
        if (entry.workspaceId === wsId && entry.unread) {
          entry.unread = false
          cleared = true
        }
      }
      changed = true
      if (cleared) changed = true
    } else if (!ctx && this.focusedWorkspaceId !== null) {
      this.focusedWorkspaceId = null
    }
    if (changed) this.emitChange('workspace-changed')
  }

  setFocusedWorkspace(workspaceId: string | null): void {
    if (workspaceId === this.focusedWorkspaceId) return
    this.focusedWorkspaceId = workspaceId
  }

  markRead(id: string): boolean {
    const entry = this.entries.get(id)
    if (!entry || !entry.unread) return false
    entry.unread = false
    this.emitChange('dismiss')
    return true
  }

  markAllRead(): number {
    let cleared = 0
    for (const entry of this.entries.values()) {
      if (entry.unread) {
        entry.unread = false
        cleared += 1
      }
    }
    if (cleared > 0) this.emitChange('dismiss-all')
    return cleared
  }

  /** Clears the unread marks of finished entries. With `id`, only that entry. */
  dismiss(id?: string): number {
    if (id) return this.markRead(id) ? 1 : 0
    return this.markAllRead()
  }

  /** Clears only terminal (done/failed) unread entries; kept for helper `dismiss_done`. */
  dismissDone(id?: string, all?: boolean): number {
    if (all === true || !id) return this.markAllRead()
    return this.markRead(id) ? 1 : 0
  }

  has(id: string): boolean {
    return this.entries.has(id)
  }

  getEntry(id: string): IslandItemView | undefined {
    const entry = this.entries.get(id)
    return entry ? this.view(entry) : undefined
  }

  getEntries(): IslandItemView[] {
    return sortItems([...this.entries.values()].map((entry) => this.view(entry)))
  }

  getCounts(): IslandCounts {
    return countItems([...this.entries.values()])
  }

  getWorkspaces(): WorkspaceRow[] {
    return [...this.workspaces.values()]
  }

  /** Internal-only lookup for worker-side Bot avatar matching. The path is
   *  never included in views, snapshots, logs or helper payloads. */
  getEntryWorkspacePath(id: string): string | undefined {
    return this.entries.get(id)?.workspacePath
  }

  /** Internal-only pane key lookup used by worker-side Bot chat target fill. */
  getEntryPaneKey(id: string): string | undefined {
    return this.entries.get(id)?.paneKey
  }

  getFocusedWorkspaceId(): string | null {
    return this.focusedWorkspaceId
  }

  private view(entry: AgentEntry): IslandItemView {
    const now = this.now()
    const isTerminal = isTerminalState(entry.state)
    const end = isTerminal ? (entry.finishedAt ?? entry.updatedAt) : now
    const elapsedMs = Math.max(0, end - entry.startedAt)
    return {
      id: entry.id,
      kind: entry.kind,
      source: entry.source,
      state: entry.state,
      unread: entry.unread,
      title: entry.titleFallback
        ? t(this.getLanguage(), 'tracker.terminalAgent')
        : entry.title,
      ...(entry.subtitle ? { subtitle: entry.subtitle } : {}),
      ...(entry.agent ? { agent: entry.agent } : {}),
      ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
      ...(entry.workspaceName ? { workspaceName: entry.workspaceName } : {}),
      ...(entry.terminalId ? { terminalId: entry.terminalId } : {}),
      ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
      ...(entry.tokens !== undefined ? { tokens: entry.tokens } : {}),
      ...(entry.messageCount !== undefined ? { messageCount: entry.messageCount } : {}),
      startedAt: entry.startedAt,
      updatedAt: entry.updatedAt,
      ...(entry.finishedAt !== undefined ? { finishedAt: entry.finishedAt } : {}),
      elapsedMs,
      ...(entry.target ? { target: entry.target } : {})
    }
  }

  private emitChange(reason: string): void {
    try {
      this.onChange?.(reason)
    } catch {
      // Listener errors must never break tracking.
    }
  }
}

function nowWithin(timestamp: number, now: number, windowMs: number): boolean {
  return now - timestamp <= windowMs
}

function describeError(error: unknown, language: UiLanguage = 'zh-CN'): string {
  if (error && typeof error === 'object') {
    const value = error as { code?: unknown; message?: unknown }
    const code = typeof value.code === 'string' ? `${value.code}: ` : ''
    const message = typeof value.message === 'string' ? value.message : ''
    return clipText(`${code}${message}` || t(language, 'panel.unknownError'), 200)
  }
  return clipText(String(error ?? t(language, 'panel.unknownError')), 200)
}
