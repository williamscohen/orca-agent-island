import { describe, expect, it, vi } from 'vitest'
import {
  AgentTracker,
  INFER_AGENT_ALIASES,
  countItems,
  deriveAgentState,
  inferAgentKind,
  isTerminalState,
  itemSortRank,
  nextUnreadFlag,
  sortItems,
  type AgentStatusChangedPayload,
  type WorkspaceRow
} from '../src/agent-tracker'
import type { IslandItemView } from '../src/types'
import { MockHost } from './helpers/fakes'

const T0 = 1_700_000_000_000

function makeHost(): { host: MockHost; logs: string[] } {
  const host = new MockHost()
  const logs: string[] = []
  host
    .on('workspace.list', () => ({
      workspaces: [
        {
          id: 'ws-1',
          kind: 'worktree',
          name: 'repo-a',
          path: '/work/repo-a',
          branch: 'feat/a',
          hostId: 'local',
          status: { state: 'active', unread: true, terminalCount: 2, lastActivityAt: T0 }
        },
        {
          id: 'ws-2',
          kind: 'worktree',
          name: 'repo-b',
          path: '/work/repo-b',
          branch: 'main',
          hostId: 'local',
          status: { state: 'done', unread: false, terminalCount: 1, lastActivityAt: T0 }
        }
      ],
      truncated: false
    }))
    .on('agents.list', (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      if (workspaceId === 'ws-1') {
        return {
          agents: [
            {
              terminalId: 't1',
              title: '终端标题一',
              agent: 'claude',
              state: 'working',
              stateStartedAt: T0 - 5_000,
              sessionId: 's1',
              task: { title: '实现 Phase 1' }
            },
            {
              terminalId: 't2',
              title: '完成的任务',
              agent: 'codex',
              state: 'done',
              stateStartedAt: T0 - 60_000,
              sessionId: 's2',
              task: null
            }
          ]
        }
      }
      if (workspaceId === 'ws-2') {
        return {
          agents: [
            {
              terminalId: 't3',
              title: null,
              agent: 'claude',
              state: 'done',
              stateStartedAt: T0 - 10_000,
              sessionId: null,
              task: null
            }
          ]
        }
      }
      return { agents: [] }
    })
    .on('agent.listSessions', () => ({
      sessions: [
        {
          sessionId: 's1',
          agent: 'claude',
          title: '会话一',
          workspaceId: 'ws-1',
          hostId: 'local',
          branch: 'feat/a',
          createdAt: T0 - 100_000,
          updatedAt: T0,
          messageCount: 12,
          totalTokens: 3456,
          running: true
        },
        {
          sessionId: 's2',
          agent: 'codex',
          title: '会话二',
          workspaceId: 'ws-1',
          hostId: 'local',
          branch: 'feat/a',
          createdAt: T0 - 200_000,
          updatedAt: T0,
          messageCount: 4,
          totalTokens: 789,
          running: false
        }
      ],
      truncated: false
    }))
  return { host, logs }
}

function makeTracker(host: MockHost, nowRef = { value: T0 }) {
  const changes: string[] = []
  const tracker = new AgentTracker({
    host: host.client(),
    now: () => nowRef.value,
    log: (message) => changes.push(`log:${message}`),
    onChange: (reason) => changes.push(reason)
  })
  return { tracker, changes, nowRef }
}

function item(partial: Partial<IslandItemView> & Pick<IslandItemView, 'id' | 'state' | 'unread'>): IslandItemView {
  return {
    kind: 'agent',
    source: 'terminal',
    title: partial.id,
    startedAt: T0,
    updatedAt: T0,
    elapsedMs: 0,
    ...partial
  }
}

describe('pure state helpers', () => {
  it('derives five states from the host four-state status', () => {
    expect(deriveAgentState('working', null)).toBe('working')
    expect(deriveAgentState('blocked', null)).toBe('blocked')
    expect(deriveAgentState('waiting', null)).toBe('waiting')
    expect(deriveAgentState('done', null)).toBe('done')
    expect(deriveAgentState('done', 'success')).toBe('done')
    expect(deriveAgentState('done', 'failure')).toBe('failed')
    expect(deriveAgentState('done', 'cancellation')).toBe('done')
    expect(deriveAgentState('working', 'failure')).toBe('working')
    expect(isTerminalState('done')).toBe(true)
    expect(isTerminalState('failed')).toBe(true)
    expect(isTerminalState('working')).toBe(false)
  })

  it('computes unread flags across transitions', () => {
    expect(nextUnreadFlag(null, 'done', true)).toBe(true)
    expect(nextUnreadFlag(null, 'failed', true)).toBe(true)
    expect(nextUnreadFlag(null, 'working', false)).toBe(false)
    expect(nextUnreadFlag({ state: 'working', unread: false }, 'done', false)).toBe(true)
    expect(nextUnreadFlag({ state: 'blocked', unread: false }, 'failed', false)).toBe(true)
    expect(nextUnreadFlag({ state: 'done', unread: true }, 'working', false)).toBe(false)
    expect(nextUnreadFlag({ state: 'done', unread: true }, 'done', false)).toBe(true)
    expect(nextUnreadFlag({ state: 'done', unread: false }, 'done', false)).toBe(false)
    expect(nextUnreadFlag({ state: 'done', unread: false }, 'failed', false)).toBe(true)
    expect(nextUnreadFlag({ state: 'failed', unread: true }, 'failed', false)).toBe(true)
  })

  it('ranks tiers for status-recent (default), unread-first and recent', () => {
    // status-recent: needs you > waiting > working > unread finished > read finished.
    expect(itemSortRank({ state: 'blocked', unread: false })).toBe(0)
    expect(itemSortRank({ state: 'waiting', unread: false })).toBe(1)
    expect(itemSortRank({ state: 'working', unread: false })).toBe(2)
    expect(itemSortRank({ state: 'done', unread: true })).toBe(3)
    expect(itemSortRank({ state: 'failed', unread: true })).toBe(3)
    expect(itemSortRank({ state: 'done', unread: false })).toBe(4)
    expect(itemSortRank({ state: 'failed', unread: false })).toBe(4)

    // unread-first: needs you > waiting > unread finished > working > read finished.
    expect(itemSortRank({ state: 'blocked', unread: false }, 'unread-first')).toBe(0)
    expect(itemSortRank({ state: 'waiting', unread: false }, 'unread-first')).toBe(1)
    expect(itemSortRank({ state: 'done', unread: true }, 'unread-first')).toBe(2)
    expect(itemSortRank({ state: 'failed', unread: true }, 'unread-first')).toBe(2)
    expect(itemSortRank({ state: 'working', unread: false }, 'unread-first')).toBe(3)
    expect(itemSortRank({ state: 'done', unread: false }, 'unread-first')).toBe(4)
    expect(itemSortRank({ state: 'failed', unread: false }, 'unread-first')).toBe(4)

    // recent: needs you > waiting > everything else (no inner tiers).
    expect(itemSortRank({ state: 'blocked', unread: false }, 'recent')).toBe(0)
    expect(itemSortRank({ state: 'waiting', unread: false }, 'recent')).toBe(1)
    for (const state of ['working', 'done', 'failed'] as const) {
      for (const unread of [false, true]) {
        expect(itemSortRank({ state, unread }, 'recent')).toBe(2)
      }
    }
  })

  it('sorts deterministically by mode with updatedAt descending and id tie-breaks', () => {
    const items = [
      item({ id: 'read-failed-old', state: 'failed', unread: false, updatedAt: 1 }),
      item({ id: 'read-done-new', state: 'done', unread: false, updatedAt: 60 }),
      item({ id: 'unread-failed', state: 'failed', unread: true, updatedAt: 20 }),
      item({ id: 'unread-done', state: 'done', unread: true, updatedAt: 50 }),
      item({ id: 'working-new', state: 'working', unread: false, updatedAt: 70 }),
      item({ id: 'working-old', state: 'working', unread: false, updatedAt: 10 }),
      item({ id: 'waiting-mid', state: 'waiting', unread: false, updatedAt: 30 }),
      item({ id: 'blocked-old', state: 'blocked', unread: false, updatedAt: 5 }),
      item({ id: 'tie-a', state: 'working', unread: false, updatedAt: 70 }),
      item({ id: 'tie-b', state: 'working', unread: false, updatedAt: 70 })
    ]
    const originalIds = items.map((entry) => entry.id)

    // Default is status-recent.
    expect(sortItems(items).map((entry) => entry.id)).toEqual([
      'blocked-old',
      'waiting-mid',
      'tie-a',
      'tie-b',
      'working-new',
      'working-old',
      'unread-done',
      'unread-failed',
      'read-done-new',
      'read-failed-old'
    ])
    expect(sortItems(items, 'status-recent').map((entry) => entry.id)).toEqual(
      sortItems(items).map((entry) => entry.id)
    )
    expect(sortItems(items, 'unread-first').map((entry) => entry.id)).toEqual([
      'blocked-old',
      'waiting-mid',
      'unread-done',
      'unread-failed',
      'tie-a',
      'tie-b',
      'working-new',
      'working-old',
      'read-done-new',
      'read-failed-old'
    ])
    expect(sortItems(items, 'recent').map((entry) => entry.id)).toEqual([
      'blocked-old',
      'waiting-mid',
      'tie-a',
      'tie-b',
      'working-new',
      'read-done-new',
      'unread-done',
      'unread-failed',
      'working-old',
      'read-failed-old'
    ])
    // Sorting returns a new array and leaves the input order untouched.
    expect(items.map((entry) => entry.id)).toEqual(originalIds)
  })

  it('keeps tied updatedAt entries stable by id and counts groups', () => {
    const items = [
      item({ id: 'd1', state: 'done', unread: false, updatedAt: 5 }),
      item({ id: 'w1', state: 'working', unread: false, updatedAt: 3 }),
      item({ id: 'b1', state: 'blocked', unread: false, updatedAt: 1 }),
      item({ id: 'done-unread', state: 'done', unread: true, updatedAt: 2 }),
      item({ id: 'done-unread2', state: 'done', unread: true, updatedAt: 9 }),
      item({ id: 'f1', state: 'failed', unread: true, updatedAt: 4 }),
      item({ id: 'w2', state: 'waiting', unread: false, updatedAt: 8 }),
      item({ id: 'tie-z', state: 'working', unread: false, updatedAt: 3 }),
      item({ id: 'tie-a', state: 'working', unread: false, updatedAt: 3 })
    ]
    const sorted = sortItems(items)
    expect(sorted.map((i) => i.id)).toEqual([
      'b1',
      'w2',
      'tie-a',
      'tie-z',
      'w1',
      'done-unread2',
      'f1',
      'done-unread',
      'd1'
    ])
    expect(countItems(items)).toEqual({
      working: 3,
      blocked: 1,
      waiting: 1,
      done: 3,
      failed: 1,
      unreadDone: 3,
      needsYou: 1,
      total: 9
    })
  })
})

describe('AgentTracker snapshot', () => {
  it('loads workspaces, agents and sessions with the documented host calls', async () => {
    const { host, logs } = makeHost()
    const { tracker, changes } = makeTracker(host)
    await tracker.init()

    expect(host.callsOf('workspace.list')).toEqual([{ includeStatus: true }])
    expect(host.callsOf('agents.list')).toEqual([{ workspaceId: 'ws-1' }, { workspaceId: 'ws-2' }])
    expect(host.callsOf('agent.listSessions')).toEqual([{ limit: 50 }])
    expect(logs).toEqual([])

    const items = tracker.getEntries()
    // Sorted by status-recent: working, unread done, read done.
    expect(items.map((i) => i.id)).toEqual(['agent:ws-1:t1', 'agent:ws-1:t2', 'agent:ws-2:t3'])

    const working = tracker.getEntry('agent:ws-1:t1')!
    const done1 = tracker.getEntry('agent:ws-1:t2')!
    const done2 = tracker.getEntry('agent:ws-2:t3')!
    expect(working).toMatchObject({
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: '实现 Phase 1',
      workspaceId: 'ws-1',
      workspaceName: 'repo-a',
      agent: 'claude',
      terminalId: 't1',
      sessionId: 's1',
      tokens: 3456,
      messageCount: 12,
      target: { type: 'terminal', workspaceId: 'ws-1', terminalId: 't1' }
    })
    expect(working.elapsedMs).toBe(T0 - (T0 - 5_000))

    // Task title absent: falls back to the terminal title.
    expect(done1).toMatchObject({
      state: 'done',
      unread: true,
      title: '完成的任务',
      tokens: 789,
      messageCount: 4
    })
    expect(done1.finishedAt).toBe(T0)

    // No titles/session: falls back to the workspace name; unread from workspace.status.
    expect(done2).toMatchObject({ state: 'done', unread: false, title: 'repo-b', workspaceName: 'repo-b' })
    expect(tracker.getCounts()).toMatchObject({ working: 1, done: 2, unreadDone: 1, needsYou: 0, total: 3 })
    expect(changes).toContain('snapshot')
  })

  it('computes elapsed time dynamically for working entries', async () => {
    const { host } = makeHost()
    const nowRef = { value: T0 }
    const { tracker } = makeTracker(host, nowRef)
    await tracker.init()
    nowRef.value = T0 + 7_000
    const working = tracker.getEntry('agent:ws-1:t1')
    expect(working?.elapsedMs).toBe(12_000)
    const done = tracker.getEntry('agent:ws-1:t2')
    expect(done?.elapsedMs).toBe(60_000)
  })

  it('preserves unread across refreshes for unchanged finished entries and updates state changes', async () => {
    const { host } = makeHost()
    const nowRef = { value: T0 }
    const { tracker } = makeTracker(host, nowRef)
    await tracker.init()
    expect(tracker.getEntry('agent:ws-1:t2')?.unread).toBe(true)

    tracker.markRead('agent:ws-1:t2')
    expect(tracker.getEntry('agent:ws-1:t2')?.unread).toBe(false)

    nowRef.value = T0 + 1000
    await tracker.refresh()
    expect(tracker.getEntry('agent:ws-1:t2')?.unread).toBe(false)

    // t2 goes back to working, then finishes again → unread again.
    host.on('agents.list', (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      if (workspaceId === 'ws-1') {
        return {
          agents: [
            { terminalId: 't1', title: '终端标题一', agent: 'claude', state: 'done', stateStartedAt: T0, sessionId: 's1', task: { title: '实现 Phase 1' } },
            { terminalId: 't2', title: '完成的任务', agent: 'codex', state: 'done', stateStartedAt: T0, sessionId: 's2', task: null }
          ]
        }
      }
      return { agents: [] }
    })
    await tracker.refresh()
    expect(tracker.getEntry('agent:ws-1:t1')?.state).toBe('done')
    expect(tracker.getEntry('agent:ws-1:t1')?.unread).toBe(true)
    expect(tracker.getEntry('agent:ws-1:t2')?.unread).toBe(false)
  })

  it('reloadSnapshot uses real activity timestamps for terminal and active entries', async () => {
    const host = new MockHost()
    const workspace = (id: string, lastActivityAt: number | null, unread = false) => ({
      id,
      kind: 'worktree',
      name: id,
      path: `/work/${id}`,
      branch: 'main',
      hostId: 'local',
      status: { state: 'done', unread, terminalCount: 1, lastActivityAt }
    })
    const agent = (
      terminalId: string,
      state: 'working' | 'done',
      stateStartedAt: number,
      sessionId: string | null
    ) => ({
      terminalId,
      title: terminalId,
      agent: 'claude',
      state,
      stateStartedAt,
      sessionId,
      task: null
    })
    const agentsByWorkspace: Record<string, Record<string, unknown>[]> = {
      'ws-session': [agent('t-session', 'done', T0 - 90_000, 's-terminal')],
      'ws-workspace': [agent('t-workspace', 'done', T0 - 100_000, null)],
      'ws-state': [agent('t-state', 'done', T0 - 70_000, null)],
      'ws-invalid': [agent('t-invalid', 'done', 0, null)],
      'ws-active': [agent('a-session', 'working', T0 - 80_000, 's-active')],
      'ws-active2': [agent('a-workspace', 'working', T0 - 60_000, null)],
      'ws-active3': [agent('a-state', 'working', T0 - 25_000, null)],
      'ws-active-invalid': [agent('a-invalid', 'working', 0, null)]
    }
    host
      .on('workspace.list', () => ({
        workspaces: [
          workspace('ws-session', T0 - 50_000),
          workspace('ws-workspace', T0 - 40_000),
          workspace('ws-state', null),
          workspace('ws-invalid', 0),
          workspace('ws-active', T0 - 20_000),
          workspace('ws-active2', T0 - 15_000),
          workspace('ws-active3', null),
          workspace('ws-active-invalid', 0)
        ]
      }))
      .on('agents.list', (params) => {
        const id = String((params as { workspaceId?: string } | undefined)?.workspaceId ?? '')
        return { agents: agentsByWorkspace[id] ?? [] }
      })
      .on('agent.listSessions', () => ({
        sessions: [
          {
            sessionId: 's-terminal',
            agent: 'claude',
            title: 's',
            workspaceId: 'ws-session',
            updatedAt: T0 - 10_000,
            messageCount: 1,
            totalTokens: 1,
            running: false
          },
          {
            sessionId: 's-active',
            agent: 'claude',
            title: 's',
            workspaceId: 'ws-active',
            updatedAt: T0 - 5_000,
            messageCount: 1,
            totalTokens: 1,
            running: true
          }
        ]
      }))
    const { tracker } = makeTracker(host, { value: T0 })
    await tracker.init()

    // Terminal: session.updatedAt > workspace.lastActivityAt > stateStartedAt > now.
    expect(tracker.getEntry('agent:ws-session:t-session')).toMatchObject({
      updatedAt: T0 - 10_000,
      finishedAt: T0 - 10_000,
      elapsedMs: 80_000
    })
    expect(tracker.getEntry('agent:ws-workspace:t-workspace')).toMatchObject({
      updatedAt: T0 - 40_000,
      finishedAt: T0 - 40_000,
      elapsedMs: 60_000
    })
    expect(tracker.getEntry('agent:ws-state:t-state')).toMatchObject({
      updatedAt: T0 - 70_000,
      finishedAt: T0 - 70_000,
      elapsedMs: 0
    })
    expect(tracker.getEntry('agent:ws-invalid:t-invalid')).toMatchObject({
      updatedAt: T0,
      finishedAt: T0,
      elapsedMs: 0
    })

    // Active: max of every valid activity signal, falling back to now only
    // when every signal is absent/zero.
    expect(tracker.getEntry('agent:ws-active:a-session')?.updatedAt).toBe(T0 - 5_000)
    expect(tracker.getEntry('agent:ws-active2:a-workspace')?.updatedAt).toBe(T0 - 15_000)
    expect(tracker.getEntry('agent:ws-active3:a-state')?.updatedAt).toBe(T0 - 25_000)
    expect(tracker.getEntry('agent:ws-active-invalid:a-invalid')?.updatedAt).toBe(T0)
  })

  it('reloadSnapshot falls back to prior.updatedAt and keeps terminal elapsed non-negative', async () => {
    const host = new MockHost()
    const nowRef = { value: T0 }
    let lastActivityAt: number | null = 0
    let stateStartedAt = 0
    host
      .on('workspace.list', () => ({
        workspaces: [
          {
            id: 'ws-1',
            kind: 'worktree',
            name: 'repo-a',
            path: '/work/repo-a',
            branch: 'main',
            hostId: 'local',
            status: { state: 'done', unread: false, terminalCount: 1, lastActivityAt }
          }
        ]
      }))
      .on('agents.list', () => ({
        agents: [
          { terminalId: 't-done', title: 'done', agent: 'claude', state: 'done', stateStartedAt, sessionId: null, task: null },
          { terminalId: 't-work', title: 'work', agent: 'claude', state: 'working', stateStartedAt, sessionId: null, task: null }
        ]
      }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const { tracker } = makeTracker(host, nowRef)
    await tracker.init()

    // All signals invalid on the first load → now.
    expect(tracker.getEntry('agent:ws-1:t-done')).toMatchObject({ updatedAt: T0, finishedAt: T0 })
    expect(tracker.getEntry('agent:ws-1:t-work')?.updatedAt).toBe(T0)

    // Refresh at a later clock with still no signals: output timestamps stay at
    // prior.updatedAt instead of being overwritten by the poll time.
    nowRef.value = T0 + 5_000
    await tracker.refresh()
    expect(tracker.getEntry('agent:ws-1:t-done')).toMatchObject({
      updatedAt: T0,
      finishedAt: T0,
      elapsedMs: 0
    })
    expect(tracker.getEntry('agent:ws-1:t-work')?.updatedAt).toBe(T0)

    // Active entries keep the max of prior.updatedAt and other valid signals.
    lastActivityAt = T0 - 1_000
    stateStartedAt = T0 - 2_000
    nowRef.value = T0 + 10_000
    await tracker.refresh()
    expect(tracker.getEntry('agent:ws-1:t-work')?.updatedAt).toBe(T0)
    expect(tracker.getEntry('agent:ws-1:t-done')?.updatedAt).toBe(T0 - 1_000)

    // A terminal row whose new stateStartedAt is later than its kept
    // prior.finishedAt yields elapsedMs 0 instead of a negative gap.
    lastActivityAt = null
    stateStartedAt = T0 + 20_000
    nowRef.value = T0 + 20_000
    await tracker.refresh()
    const done = tracker.getEntry('agent:ws-1:t-done')!
    expect(done.finishedAt).toBe(T0)
    expect(done.elapsedMs).toBe(0)
    expect(done.elapsedMs).toBeGreaterThanOrEqual(0)
  })

  it('degrades gracefully when the host lacks every method', async () => {
    const host = new MockHost()
    const { tracker } = makeTracker(host)
    await expect(tracker.init()).resolves.toBeUndefined()
    expect(tracker.getEntries()).toEqual([])
    const transition = tracker.handleAgentEvent({
      workspaceId: null,
      paneKey: 'pane-1',
      terminalId: 't9',
      title: '无工作区 Agent',
      state: 'working',
      receivedAt: T0
    })
    expect(transition.entry.id).toBe('agent:unknown:t9')
    expect(transition.entry.target).toEqual({ type: 'terminal', terminalId: 't9' })
    expect(tracker.getEntries()).toHaveLength(1)
  })

  it('keeps running when one host call rejects', async () => {
    const { host } = makeHost()
    host.on('workspace.list', () => {
      throw new Error('boom')
    })
    const logs: string[] = []
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      log: (message) => logs.push(message),
      onChange: () => {}
    })
    await expect(tracker.init()).resolves.toBeUndefined()
    expect(logs.some((line) => line.includes('workspace.list 失败'))).toBe(true)
  })
})

describe('Coding Agent name inference, session fallback and async backfill', () => {
  function workspaceList() {
    return {
      workspaces: [
        {
          id: 'ws-1',
          kind: 'worktree',
          name: 'repo-a',
          path: '/work/repo-a',
          branch: 'feat/a',
          hostId: 'local',
          status: { state: 'active', unread: false, terminalCount: 1, lastActivityAt: T0 }
        }
      ]
    }
  }

  it('infers known agent aliases with safe word boundaries and ignores paths/soft substrings', () => {
    expect(inferAgentKind('Claude Code')).toBe('claude')
    expect(inferAgentKind('claude-code')).toBe('claude')
    expect(inferAgentKind('openclaude')).toBe('claude')
    expect(inferAgentKind('Codex CLI')).toBe('codex')
    expect(inferAgentKind('openai')).toBe('codex')
    expect(inferAgentKind('Antigravity')).toBe('antigravity')
    expect(inferAgentKind('agy')).toBe('antigravity')
    expect(inferAgentKind('gemini-cli')).toBe('gemini')
    expect(inferAgentKind('deepseek')).toBe('dsh')
    expect(inferAgentKind('dsh')).toBe('dsh')
    expect(inferAgentKind('dsb')).toBe('dsh')
    expect(inferAgentKind('reasonix')).toBe('reasonix')
    expect(inferAgentKind('cursor-agent')).toBe('cursor')
    expect(inferAgentKind('opencode2')).toBe('opencode')
    expect(inferAgentKind('hermes')).toBe('hermes')
    expect(inferAgentKind('copilot')).toBe('copilot')
    expect(inferAgentKind('kimi-k2')).toBe('kimi')
    expect(inferAgentKind('qwen3')).toBe('qwen-code')
    expect(inferAgentKind('aider')).toBe('aider')
    expect(inferAgentKind('cline')).toBe('cline')
    expect(inferAgentKind('kiro')).toBe('kiro')
    expect(inferAgentKind('droid')).toBe('droid')
    expect(inferAgentKind('devin')).toBe('devin')
    // Path-like project directory names and accidental substrings do not match.
    expect(inferAgentKind('/work/claude-project')).toBeUndefined()
    expect(inferAgentKind('C:\\work\\codex-demo')).toBeUndefined()
    expect(inferAgentKind('strategy')).toBeUndefined()
    expect(inferAgentKind('repository')).toBeUndefined()
    expect(inferAgentKind('mystery')).toBeUndefined()
    expect(inferAgentKind(null, undefined, '')).toBeUndefined()
  })

  it('keeps common-word agents exact-title only while unambiguous brands infer from prose', () => {
    for (const title of [
      'Factory reset',
      'Augment docs',
      'Pi notes',
      'Continue work',
      'Goose recipes',
      'Amp volume',
      'Crush docs',
      'Muse essay',
      'Ante up',
      'Droid build',
      'Kilo docs',
      'Cursor position',
      'Place the cursor'
    ]) {
      expect(inferAgentKind(title), title).toBeUndefined()
    }
    expect(inferAgentKind('Continue')).toBe('continue')
    expect(inferAgentKind('continue')).toBe('continue')
    expect(inferAgentKind('Pi')).toBe('pi')
    expect(inferAgentKind('pi')).toBe('pi')
    expect(inferAgentKind('Factory')).toBe('droid')
    expect(inferAgentKind('Droid')).toBe('droid')
    expect(inferAgentKind('Augment')).toBe('aug')
    expect(inferAgentKind('Aug')).toBe('aug')
    expect(inferAgentKind('Cursor')).toBe('cursor')
    expect(inferAgentKind('cursor')).toBe('cursor')
    expect(inferAgentKind('Cursor CLI')).toBe('cursor')
    expect(inferAgentKind('Continue CLI')).toBe('continue')
    expect(inferAgentKind('Factory Droid')).toBe('droid')
    expect(inferAgentKind('Fix claude bug')).toBe('claude')
    expect(inferAgentKind('codex review')).toBe('codex')
    expect(inferAgentKind('Debug antigravity session')).toBe('antigravity')
    expect(inferAgentKind('OpenCode refactor')).toBe('opencode')
    expect(inferAgentKind('qwen3 run')).toBe('qwen-code')
  })

  it('never resolves Object.prototype names as agent aliases', () => {
    expect(inferAgentKind('constructor.ts')).toBeUndefined()
    expect(inferAgentKind('toString')).toBeUndefined()
    expect(inferAgentKind('__proto__')).toBeUndefined()
    expect(inferAgentKind('hasOwnProperty')).toBeUndefined()
    expect(inferAgentKind('valueOf')).toBeUndefined()
  })

  it('covers every Orca Coding Agent id and alias through the shared brand resolver', () => {
    const expected: Record<string, string> = {
      claude: 'claude',
      'claude-agent-teams': 'claude',
      codebuddy: 'codebuddy',
      openclaude: 'claude',
      codex: 'codex',
      autohand: 'autohand',
      opencode: 'opencode',
      opencode2: 'opencode',
      'mimo-code': 'mimo-code',
      'minimax-code': 'minimax-code',
      pi: 'pi',
      omp: 'omp',
      qoder: 'qoder',
      'qoder-cn': 'qoder-cn',
      gemini: 'gemini',
      antigravity: 'antigravity',
      aider: 'aider',
      goose: 'goose',
      amp: 'amp',
      kilo: 'kilo',
      kiro: 'kiro',
      crush: 'crush',
      aug: 'aug',
      cline: 'cline',
      codebuff: 'codebuff',
      freebuff: 'freebuff',
      'command-code': 'command-code',
      continue: 'continue',
      cursor: 'cursor',
      droid: 'droid',
      kimi: 'kimi',
      'mistral-vibe': 'mistral-vibe',
      'qwen-code': 'qwen-code',
      rovo: 'rovo',
      hermes: 'hermes',
      openclaw: 'openclaw',
      copilot: 'copilot',
      grok: 'grok',
      devin: 'devin',
      ante: 'ante',
      trae: 'trae',
      muse: 'muse',
      zcode: 'zcode',
      'prime-agent': 'prime-agent',
      dsh: 'dsh',
      reasonix: 'reasonix',
      jcode: 'jcode',
      dsb: 'dsh',
      deepseek: 'dsh',
      dst: 'dsh',
      qwen: 'qwen-code',
      openai: 'codex',
      claudecode: 'claude',
      'cursor-agent': 'cursor',
      agy: 'antigravity',
      mcode: 'minimax-code',
      ohmypi: 'omp'
    }
    expect(Object.keys(expected)).toHaveLength(57)
    const exactOnly = new Set(['amp', 'ante', 'aug', 'continue', 'crush', 'cursor', 'droid', 'goose', 'kilo', 'muse', 'pi'])
    for (const [input, canonical] of Object.entries(expected)) {
      expect(inferAgentKind(input), input).toBe(canonical)
      if (exactOnly.has(input)) {
        // Common-word aliases never match inside prose titles.
        expect(inferAgentKind(`Session · ${input} · demo`), `title ${input}`).toBeUndefined()
      } else {
        expect(inferAgentKind(`Session · ${input} · demo`), `title ${input}`).toBe(canonical)
      }
    }
    // Hyphenated ids with aliases across tokens resolve to the compound key.
    expect(inferAgentKind('Qoder CN CLI')).toBe('qoder-cn')
    expect(inferAgentKind('Prime Agent')).toBe('prime-agent')
    expect(inferAgentKind('Command Code')).toBe('command-code')
    // Frozen null-prototype alias table is not polluted by prototype keys.
    expect(Object.getPrototypeOf(INFER_AGENT_ALIASES)).toBeNull()
    expect(Object.isFrozen(INFER_AGENT_ALIASES)).toBe(true)
    expect(INFER_AGENT_ALIASES.constructor).toBeUndefined()
  })

  it('reloadSnapshot falls back to session.agent and then safe inference', async () => {
    const host = new MockHost()
    const logs: string[] = []
    host
      .on('workspace.list', () => workspaceList())
      .on('agents.list', () => ({
        agents: [
          { terminalId: 't-session', title: '普通任务', agent: null, state: 'working', stateStartedAt: T0, sessionId: 's-gemini', task: null },
          { terminalId: 't-title', title: 'Codex CLI', agent: null, state: 'working', stateStartedAt: T0, sessionId: null, task: null },
          { terminalId: 't-path', title: '/work/claude-project', agent: null, state: 'working', stateStartedAt: T0, sessionId: null, task: null }
        ]
      }))
      .on('agent.listSessions', () => ({
        sessions: [
          { sessionId: 's-gemini', agent: 'gemini', title: '会话', workspaceId: 'ws-1', updatedAt: T0, messageCount: 1, totalTokens: 10, running: true }
        ]
      }))
    const tracker = new AgentTracker({ host: host.client(), now: () => T0, log: (m) => logs.push(m) })
    await tracker.init()
    expect(tracker.getEntry('agent:ws-1:t-session')?.agent).toBe('gemini')
    expect(tracker.getEntry('agent:ws-1:t-title')?.agent).toBe('codex')
    expect(tracker.getEntry('agent:ws-1:t-path')?.agent).toBeUndefined()
    expect(logs).toEqual([])
  })

  it('handleAgentEvent fills agent from cached session or title/pane/terminal inference', async () => {
    const host = new MockHost()
    host
      .on('workspace.list', () => workspaceList())
      .on('agents.list', () => ({ agents: [] }))
      .on('agent.listSessions', () => ({
        sessions: [
          { sessionId: 's-hermes', agent: 'hermes', title: '会话', workspaceId: 'ws-1', updatedAt: T0, messageCount: 1, totalTokens: 10, running: true }
        ]
      }))
    const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
    await tracker.init()
    const bySession = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-session',
      sessionId: 's-hermes',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(bySession.entry.agent).toBe('hermes')
    const byTitle = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-title',
      title: 'Antigravity',
      state: 'working',
      receivedAt: T0 + 20
    })
    expect(byTitle.entry.agent).toBe('antigravity')
    const byTerminal = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-terminal',
      terminalId: 'terminal-claude-123',
      state: 'working',
      receivedAt: T0 + 30
    })
    expect(byTerminal.entry.agent).toBe('claude')
    const unknown = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-unknown',
      terminalId: 'term-42',
      title: '普通窗口',
      state: 'working',
      receivedAt: T0 + 40
    })
    expect(unknown.entry.agent).toBeUndefined()

    // An existing entry missing agent is filled on a later event too.
    const existing = tracker.getEntry(unknown.entry.id)!
    expect(existing.agent).toBeUndefined()
    const filled = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-unknown',
      terminalId: 'term-42',
      title: 'Codex',
      state: 'working',
      receivedAt: T0 + 50
    })
    expect(filled.entry.agent).toBe('codex')
  })

  it('backfills missing agent names asynchronously per workspace with debounce and quiet errors', async () => {
    const host = new MockHost()
    host
      .on('workspace.list', () => workspaceList())
      .on('agents.list', () => ({ agents: [] }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const changes: string[] = []
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      log: (message) => changes.push(`log:${message}`),
      onChange: (reason) => changes.push(reason)
    })
    await tracker.init()
    let backfillCalls = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    host.on('agents.list', async (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      if (workspaceId !== 'ws-1') return { agents: [] }
      backfillCalls += 1
      const call = backfillCalls
      await gate
      const rows = [
        { terminalId: 't-new', title: '新终端', agent: 'kimi', state: 'working', stateStartedAt: T0, sessionId: null, task: null }
      ]
      // A newer entry only becomes visible on the coalesced follow-up round.
      if (call >= 2) {
        rows.push({ terminalId: 't-new-2', title: '另一个新终端', agent: 'qoder', state: 'working', stateStartedAt: T0, sessionId: null, task: null })
      }
      return { agents: rows }
    })
    // Two events in the same burst for the same workspace schedule one call.
    const first = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-new',
      terminalId: 't-new',
      title: '新终端',
      state: 'working',
      receivedAt: T0 + 10
    })
    const second = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-new-2',
      terminalId: 't-new-2',
      title: '另一个新终端',
      state: 'working',
      receivedAt: T0 + 11
    })
    // Non-blocking: events return before the host read completes.
    expect(first.entry.agent).toBeUndefined()
    expect(second.entry.agent).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(backfillCalls).toBe(1)
    release()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The second event arrived while the first read was in flight: the dirty
    // flag runs one coalesced follow-up round instead of dropping it.
    expect(backfillCalls).toBe(2)
    expect(tracker.getEntry('agent:ws-1:t-new')?.agent).toBe('kimi')
    expect(tracker.getEntry('agent:ws-1:t-new-2')?.agent).toBe('qoder')
    expect(changes).toContain('agent-backfill')

    // Failures are swallowed and recorded through the logger only.
    host.on('agents.list', () => {
      throw new Error('agents.list denied')
    })
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-error',
      terminalId: 't-error',
      title: '无 agent 终端',
      state: 'working',
      receivedAt: T0 + 20
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(changes.some((entry) => entry.startsWith('log:agents.list 回填失败'))).toBe(true)
    expect(tracker.getEntry('agent:ws-1:t-error')?.agent).toBeUndefined()
    tracker.dispose()
  })

  it('coalesces dirty backfill rounds without concurrent storms and recovers after failures', async () => {
    const host = new MockHost()
    host
      .on('workspace.list', () => workspaceList())
      .on('agent.listSessions', () => ({ sessions: [] }))
    const logs: string[] = []
    const changes: string[] = []
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      log: (message) => logs.push(message),
      onChange: (reason) => changes.push(reason)
    })
    await tracker.init()
    type Gate = { resolve: (value: unknown) => void; reject: (error: unknown) => void }
    const gates: Gate[] = []
    let calls = 0
    let active = 0
    let maxActive = 0
    host.on('agents.list', (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      if (workspaceId !== 'ws-1') return { agents: [] }
      calls += 1
      active += 1
      maxActive = Math.max(maxActive, active)
      const call = calls
      return new Promise((resolve, reject) => {
        gates.push({
          resolve: (rows) => {
            active -= 1
            resolve({ agents: rows })
          },
          reject: (error) => {
            active -= 1
            reject(error)
          }
        })
        void call
      })
    })
    const flush = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-d1',
      terminalId: 'td1',
      title: '无 agent 终端 1',
      state: 'working',
      receivedAt: T0 + 10
    })
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-d2',
      terminalId: 'td2',
      title: '无 agent 终端 2',
      state: 'working',
      receivedAt: T0 + 11
    })
    await flush()
    expect(calls).toBe(1)
    expect(active).toBe(1)
    expect(maxActive).toBe(1)

    // A third entry arrives while call 1 is in flight; dirty coalesces it.
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-d3',
      terminalId: 'td3',
      title: '无 agent 终端 3',
      state: 'working',
      receivedAt: T0 + 12
    })
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-d4',
      terminalId: 'td4',
      title: '无 agent 终端 4',
      state: 'working',
      receivedAt: T0 + 13
    })
    await flush()
    expect(calls).toBe(1)
    expect(maxActive).toBe(1)
    gates[0].resolve([
      { terminalId: 'td1', title: '无 agent 终端 1', agent: 'kimi', state: 'working', stateStartedAt: T0, sessionId: null, task: null }
    ])
    await flush()
    // Exactly one follow-up round covers both dirty entries; still one at a time.
    expect(calls).toBe(2)
    expect(maxActive).toBe(1)
    gates[1].resolve([
      { terminalId: 'td1', title: '无 agent 终端 1', agent: 'kimi', state: 'working', stateStartedAt: T0, sessionId: null, task: null },
      { terminalId: 'td3', title: '无 agent 终端 3', agent: 'cline', state: 'working', stateStartedAt: T0, sessionId: null, task: null },
      { terminalId: 'td4', title: '无 agent 终端 4', agent: 'trae', state: 'working', stateStartedAt: T0, sessionId: null, task: null }
    ])
    await flush()
    expect(calls).toBe(2)
    expect(maxActive).toBe(1)
    expect(tracker.getEntry('agent:ws-1:td1')?.agent).toBe('kimi')
    expect(tracker.getEntry('agent:ws-1:td2')?.agent).toBeUndefined()
    expect(tracker.getEntry('agent:ws-1:td3')?.agent).toBe('cline')
    expect(tracker.getEntry('agent:ws-1:td4')?.agent).toBe('trae')

    // A failing round logs quietly and leaves the workspace usable for later needs.
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-d5',
      terminalId: 'td5',
      title: '无 agent 终端 5',
      state: 'working',
      receivedAt: T0 + 14
    })
    await flush()
    expect(calls).toBe(3)
    gates[2].reject(new Error('agents.list denied'))
    await flush()
    expect(logs.some((line) => line.startsWith('agents.list 回填失败'))).toBe(true)
    expect(calls).toBe(3)
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-d6',
      terminalId: 'td6',
      title: '无 agent 终端 6',
      state: 'working',
      receivedAt: T0 + 15
    })
    await flush()
    expect(calls).toBe(4)
    gates[3].resolve([
      { terminalId: 'td5', title: '无 agent 终端 5', agent: 'kiro', state: 'working', stateStartedAt: T0, sessionId: null, task: null }
    ])
    await flush()
    expect(tracker.getEntry('agent:ws-1:td5')?.agent).toBe('kiro')
    expect(changes).toContain('agent-backfill')
    tracker.dispose()
  })

  it('retries backfill for an existing entry that still lacks an agent (not only new entries)', async () => {
    const host = new MockHost()
    let rows: Record<string, unknown>[] = []
    host
      .on('workspace.list', () => workspaceList())
      .on('agents.list', (params) => {
        const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
        return { agents: workspaceId === 'ws-1' ? rows : [] }
      })
      .on('agent.listSessions', () => ({ sessions: [] }))
    const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
    await tracker.init()
    const first = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-race',
      terminalId: 't-race',
      title: '普通窗口',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(first.isNew).toBe(true)
    expect(first.entry.agent).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tracker.getEntry('agent:ws-1:t-race')?.agent).toBeUndefined()

    // The agents.list row becomes available later; a subsequent event for the
    // SAME entry (isNew === false) must trigger another bounded backfill.
    rows = [
      {
        terminalId: 't-race',
        title: '普通窗口',
        agent: 'kimi',
        state: 'done',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ]
    const next = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-race',
      terminalId: 't-race',
      title: '普通窗口',
      state: 'done',
      receivedAt: T0 + 20
    })
    expect(next.isNew).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tracker.getEntry('agent:ws-1:t-race')?.agent).toBe('kimi')
    tracker.dispose()
  })

  it('backfills once a workspaceId arrives on a later event (first event had no workspace)', async () => {
    const host = new MockHost()
    let rows: Record<string, unknown>[] = []
    host
      .on('workspace.list', () => workspaceList())
      .on('agents.list', (params) => {
        const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
        return { agents: workspaceId === 'ws-1' ? rows : [] }
      })
      .on('agent.listSessions', () => ({ sessions: [] }))
    const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
    await tracker.init()
    const noWorkspace = tracker.handleAgentEvent({
      workspaceId: null,
      paneKey: 'pane-late',
      terminalId: 't-late',
      title: '普通窗口',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(noWorkspace.isNew).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tracker.getEntry('agent:unknown:t-late')?.agent).toBeUndefined()

    rows = [
      {
        terminalId: 't-late',
        title: '迟到窗口',
        agent: 'cline',
        state: 'done',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ]
    const withWorkspace = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-late',
      terminalId: 't-late',
      title: '普通窗口',
      state: 'done',
      receivedAt: T0 + 20
    })
    expect(withWorkspace.isNew).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tracker.getEntry('agent:unknown:t-late')?.agent).toBe('cline')
    tracker.dispose()
  })

  it('bounds backfill retries (immediate + 1.5s + 5s + one state-change retry) and stops at the cap', async () => {
    vi.useFakeTimers()
    try {
      const host = new MockHost()
      let calls = 0
      host
        .on('workspace.list', () => workspaceList())
        .on('agents.list', (params) => {
          if ((params as { workspaceId?: string } | undefined)?.workspaceId === 'ws-1') calls += 1
          return { agents: [] }
        })
        .on('agent.listSessions', () => ({ sessions: [] }))
      const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
      await tracker.init()
      calls = 0
      const event = (state: 'working' | 'done' | 'waiting', receivedAt: number) => ({
        workspaceId: 'ws-1',
        paneKey: 'pane-bounded',
        terminalId: 't-bounded',
        title: '未知窗口',
        state,
        receivedAt
      })
      tracker.handleAgentEvent(event('working', T0 + 10))
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toBe(1)
      await vi.advanceTimersByTimeAsync(1_500)
      expect(calls).toBe(2)
      await vi.advanceTimersByTimeAsync(3_500)
      expect(calls).toBe(3)

      // A state change gets one more bounded attempt (attempt 4 of 4).
      tracker.handleAgentEvent(event('done', T0 + 5_100))
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toBe(4)

      // Further events and elapsed time never loop past the cap.
      tracker.handleAgentEvent(event('working', T0 + 5_200))
      tracker.handleAgentEvent(event('waiting', T0 + 5_300))
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toBe(4)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(calls).toBe(4)
      tracker.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears pending backfill retry timers on workspace removal and dispose', async () => {
    vi.useFakeTimers()
    try {
      const host = new MockHost()
      let calls = 0
      host
        .on('workspace.list', () => workspaceList())
        .on('agents.list', () => {
          calls += 1
          return { agents: [] }
        })
        .on('agent.listSessions', () => ({ sessions: [] }))
      const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
      await tracker.init()
      calls = 0
      tracker.handleAgentEvent({
        workspaceId: 'ws-1',
        paneKey: 'pane-rm',
        terminalId: 't-rm',
        title: '未知远端',
        state: 'working',
        receivedAt: T0 + 10
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toBe(1)
      tracker.handleWorkspaceRemoved({ workspaceId: 'ws-1', kind: 'worktree', path: '/work/repo-a' })
      await vi.advanceTimersByTimeAsync(10_000)
      expect(calls).toBe(1)

      tracker.handleAgentEvent({
        workspaceId: 'ws-2',
        paneKey: 'pane-dispose',
        terminalId: 't-dispose',
        title: '未知终端',
        state: 'working',
        receivedAt: T0 + 20
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toBe(2)
      tracker.dispose()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(calls).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back to agent.listSessions with a cooldown and conservative unique matching', async () => {
    const host = new MockHost()
    let now = T0
    let sessions: Record<string, unknown>[] = []
    const fallbackCalls: Array<Record<string, unknown>> = []
    host
      .on('workspace.list', () => workspaceList())
      .on('agents.list', () => ({ agents: [] }))
      .on('agent.listSessions', (params) => {
        const query = (params ?? {}) as Record<string, unknown>
        if (query.workspaceId) {
          fallbackCalls.push(query)
          return { sessions }
        }
        return { sessions: [] }
      })
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => now,
      sessionLookupCooldownMs: 30_000
    })
    await tracker.init()
    const event = (paneKey: string, title: string, extra: Record<string, unknown> = {}) => ({
      workspaceId: 'ws-1',
      paneKey,
      title,
      state: 'working' as const,
      receivedAt: now,
      ...extra
    })
    tracker.handleAgentEvent(event('p-sess', '普通任务 A', { sessionId: 's-id' }))
    tracker.handleAgentEvent(event('p-prio', 'Shared Title', { sessionId: 's-prio' }))
    tracker.handleAgentEvent(event('p-title', 'Unique Task'))
    tracker.handleAgentEvent(event('p-amb', 'Ambiguous Task'))
    tracker.handleAgentEvent(event('p-shared-1', 'Shared Title'))
    tracker.handleAgentEvent(event('p-shared-2', 'Shared Title'))
    tracker.handleAgentEvent(event('p-cross', 'Cross Task'))
    sessions = [
      { sessionId: 's-id', agent: 'kimi', title: '别的标题', workspaceId: 'ws-1', updatedAt: T0, messageCount: 1, totalTokens: 1, running: true },
      { sessionId: 's-prio', agent: 'kiro', title: 'Shared Title', workspaceId: 'ws-1', updatedAt: T0, messageCount: 1, totalTokens: 1, running: true },
      { sessionId: 's-u', agent: 'trae', title: 'Unique Task', workspaceId: 'ws-1', updatedAt: T0, messageCount: 1, totalTokens: 1, running: true },
      { sessionId: 's-a1', agent: 'gemini', title: 'Ambiguous Task', workspaceId: 'ws-1', updatedAt: T0, messageCount: 1, totalTokens: 1, running: true },
      { sessionId: 's-a2', agent: 'cline', title: 'Ambiguous Task', workspaceId: 'ws-1', updatedAt: T0, messageCount: 1, totalTokens: 1, running: true },
      { sessionId: 's-shared', agent: 'qoder', title: 'Shared Title', workspaceId: 'ws-1', updatedAt: T0, messageCount: 1, totalTokens: 1, running: true },
      { sessionId: 's-cross', agent: 'dsh', title: 'Cross Task', workspaceId: 'ws-2', updatedAt: T0, messageCount: 1, totalTokens: 1, running: true }
    ]
    const settle = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    await settle()
    expect(fallbackCalls).toEqual([{ workspaceId: 'ws-1', limit: 20 }])
    expect(tracker.getEntry('agent:pane:p-sess')?.agent).toBe('kimi')
    expect(tracker.getEntry('agent:pane:p-prio')?.agent).toBe('kiro')
    expect(tracker.getEntry('agent:pane:p-title')?.agent).toBe('trae')
    // Ambiguous session titles, shared entry titles and other workspaces never bind.
    expect(tracker.getEntry('agent:pane:p-amb')?.agent).toBeUndefined()
    expect(tracker.getEntry('agent:pane:p-shared-1')?.agent).toBeUndefined()
    expect(tracker.getEntry('agent:pane:p-shared-2')?.agent).toBeUndefined()
    expect(tracker.getEntry('agent:pane:p-cross')?.agent).toBeUndefined()

    // Inside the cooldown window no second fallback call is made.
    now = T0 + 1_000
    sessions = [
      ...sessions,
      { sessionId: 's-new', agent: 'zcode', title: 'Another Unique', workspaceId: 'ws-1', updatedAt: now, messageCount: 1, totalTokens: 1, running: true }
    ]
    tracker.handleAgentEvent(event('p-new', 'Another Unique'))
    await settle()
    expect(fallbackCalls).toHaveLength(1)
    expect(tracker.getEntry('agent:pane:p-new')?.agent).toBeUndefined()

    // After the cooldown the conservative lookup runs again and resolves it.
    now = T0 + 31_000
    tracker.handleAgentEvent({ ...event('p-new', 'Another Unique'), state: 'done' })
    await settle()
    expect(fallbackCalls).toHaveLength(2)
    expect(fallbackCalls[1]).toEqual({ workspaceId: 'ws-1', limit: 20 })
    expect(tracker.getEntry('agent:pane:p-new')?.agent).toBe('zcode')
    tracker.dispose()
  })
})

describe('AgentTracker snapshot prioritization', () => {
  it('queries active/recent workspaces first, then terminal count, then lastActivityAt', async () => {
    const host = new MockHost()
    const rows: Record<string, unknown>[] = []
    const add = (
      id: string,
      status: { state: string; terminalCount: number; lastActivityAt: number | null }
    ): void => {
      rows.push({
        id,
        kind: 'worktree',
        name: id,
        path: `/work/${id}`,
        branch: 'main',
        hostId: 'local',
        status: { unread: false, ...status }
      })
    }
    for (let i = 0; i < 10; i += 1) add(`inactive-0-${i}`, { state: 'inactive', terminalCount: 0, lastActivityAt: null })
    for (let i = 0; i < 10; i += 1) add(`inactive-2-${i}`, { state: 'inactive', terminalCount: 2, lastActivityAt: T0 })
    for (let i = 0; i < 10; i += 1) add(`active-0-${i}`, { state: 'active', terminalCount: 0, lastActivityAt: T0 - 5_000 })
    for (let i = 0; i < 10; i += 1) add(`active-1-${i}`, { state: 'working', terminalCount: 1, lastActivityAt: T0 - 1_000 })
    for (let i = 0; i < 10; i += 1) add(`active-1-recent-${i}`, { state: 'working', terminalCount: 1, lastActivityAt: T0 - i * 10 })
    host
      .on('workspace.list', () => ({ workspaces: rows }))
      .on('agents.list', () => ({ agents: [] }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
    await tracker.init()
    const queried = host
      .callsOf('agents.list')
      .map((params) => (params as { workspaceId: string }).workspaceId)
    expect(queried).toEqual([
      ...Array.from({ length: 10 }, (_, i) => `active-1-recent-${i}`),
      ...Array.from({ length: 10 }, (_, i) => `active-1-${i}`),
      ...Array.from({ length: 10 }, (_, i) => `active-0-${i}`),
      ...Array.from({ length: 10 }, (_, i) => `inactive-2-${i}`),
      ...Array.from({ length: 10 }, (_, i) => `inactive-0-${i}`)
    ])
    tracker.dispose()
  })

  it('raises the default snapshot workspace cap from 32 to 64', async () => {
    const host = new MockHost()
    const rows = Array.from({ length: 70 }, (_, index) => ({
      id: `ws-${index}`,
      kind: 'worktree',
      name: `repo-${index}`,
      path: `/work/repo-${index}`,
      branch: 'main',
      hostId: 'local',
      status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: T0 - index }
    }))
    host
      .on('workspace.list', () => ({ workspaces: rows }))
      .on('agents.list', () => ({ agents: [] }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
    await tracker.init()
    const queried = host
      .callsOf('agents.list')
      .map((params) => (params as { workspaceId: string }).workspaceId)
    expect(queried).toHaveLength(64)
    expect(queried[0]).toBe('ws-0')
    expect(queried[63]).toBe('ws-63')
    expect(queried).not.toContain('ws-64')
    tracker.dispose()
  })
})

describe('AgentTracker events', () => {
  async function setup() {
    const { host } = makeHost()
    const nowRef = { value: T0 }
    const { tracker, changes } = makeTracker(host, nowRef)
    await tracker.init()
    return { host, tracker, changes, nowRef }
  }

  function payload(partial: Partial<AgentStatusChangedPayload> & Pick<AgentStatusChangedPayload, 'paneKey' | 'state'>): AgentStatusChangedPayload {
    return { workspaceId: 'ws-1', terminalId: 't1', ...partial }
  }

  it('runs a full working → blocked → done → read → failed cycle', async () => {
    const { tracker } = await setup()
    // t1 starts as working; blocked makes it need attention.
    const blocked = tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'blocked', receivedAt: T0 + 1000 }))
    expect(blocked.previousState).toBe('working')
    expect(blocked.state).toBe('blocked')
    expect(blocked.enteredNeedsAttention).toBe(true)
    expect(blocked.enteredTerminal).toBe(false)
    expect(blocked.entry.unread).toBe(false)

    const done = tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'done', receivedAt: T0 + 2000 }))
    expect(done.previousState).toBe('blocked')
    expect(done.state).toBe('done')
    expect(done.enteredTerminal).toBe(true)
    expect(done.entry.unread).toBe(true)
    expect(done.entry.finishedAt).toBe(T0 + 2000)

    // Repeating done is not a new terminal transition.
    const repeat = tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'done', receivedAt: T0 + 3000 }))
    expect(repeat.enteredTerminal).toBe(false)
    expect(repeat.entry.unread).toBe(true)

    // Failed via mainAgent.outcome failure.
    const failed = tracker.handleAgentEvent(
      payload({
        paneKey: 'pane-t1',
        state: 'done',
        receivedAt: T0 + 4000,
        mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: T0 + 3500 }
      })
    )
    expect(failed.state).toBe('failed')
    expect(failed.enteredTerminal).toBe(true)
    expect(failed.entry.unread).toBe(true)

    // Read, then failure persists read state when repeated.
    tracker.markRead(failed.entry.id)
    const repeatedFailed = tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'done', receivedAt: T0 + 5000, mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: T0 + 3500 } }))
    expect(repeatedFailed.entry.unread).toBe(false)

    // Back to working clears unread and finishedAt.
    const working = tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'working', receivedAt: T0 + 6000 }))
    expect(working.entry.state).toBe('working')
    expect(working.entry.unread).toBe(false)
    expect(working.entry.finishedAt).toBeUndefined()
    expect(working.enteredTerminal).toBe(false)
    expect(working.enteredNeedsAttention).toBe(false)
  })

  it('creates a new entry for an unknown pane and tracks waiting', async () => {
    const { tracker } = await setup()
    const created = tracker.handleAgentEvent(
      payload({ workspaceId: null, paneKey: 'new-pane', terminalId: undefined, title: '新任务', state: 'waiting', receivedAt: T0 + 10 })
    )
    expect(created.isNew).toBe(true)
    expect(created.entry.id).toBe('agent:pane:new-pane')
    expect(created.entry.state).toBe('waiting')
    // Issue #48: waiting is not needs-you attention.
    expect(created.enteredNeedsAttention).toBe(false)
    expect(created.entry.unread).toBe(false)

    // Same pane later gains a terminalId → same entry, target attached.
    const updated = tracker.handleAgentEvent(
      payload({ workspaceId: null, paneKey: 'new-pane', terminalId: 't-new', state: 'working', receivedAt: T0 + 20 })
    )
    expect(updated.isNew).toBe(false)
    expect(updated.entry.id).toBe('agent:pane:new-pane')
    expect(updated.entry.terminalId).toBe('t-new')
    expect(updated.entry.target).toEqual({ type: 'terminal', terminalId: 't-new' })
  })

  it('maps event workspaceId through workspaceListId aliases and preserves agent.agent', async () => {
    const { host, tracker } = await setup()
    let rows: Record<string, unknown>[] = []
    host.on('agents.list', () => ({ agents: rows }))
    // The agent event raced ahead of workspace.created and left an entry with
    // no agent kind; workspace.created must fill it and keep agent.agent for
    // the rows it synthesizes as events.
    tracker.handleAgentEvent(payload({ workspaceId: 'runtime-id', workspaceListId: 'listed-id', terminalId: 't-alias', paneKey: 'p-alias', title: '别名终端', state: 'working', receivedAt: T0 + 1 }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tracker.getEntry('agent:listed-id:t-alias')?.agent).toBeUndefined()
    rows = [
      { terminalId: 't-alias', title: '别名终端', agent: 'claude', state: 'working', stateStartedAt: T0, sessionId: null, task: null },
      { terminalId: 't-alias-2', title: '别名终端二', agent: 'codex', state: 'working', stateStartedAt: T0, sessionId: null, task: null }
    ]
    await tracker.handleWorkspaceCreated({ workspaceId: 'runtime-id', workspaceListId: 'listed-id', kind: 'worktree', path: '/work/new-repo', branch: 'feat/new' })
    expect(tracker.getWorkspaces().some((w) => w.id === 'listed-id' && w.name === 'new-repo')).toBe(true)
    const entry = tracker.getEntry('agent:listed-id:t-alias')
    expect(entry).toMatchObject({ state: 'working', workspaceId: 'listed-id', terminalId: 't-alias', agent: 'claude' })
    const created = tracker.getEntry('agent:listed-id:t-alias-2')
    expect(created).toMatchObject({ state: 'working', workspaceId: 'listed-id', workspaceName: 'new-repo', terminalId: 't-alias-2', agent: 'codex' })

    // A later event naming the runtime id resolves to the listed id.
    const next = tracker.handleAgentEvent(payload({ workspaceId: 'runtime-id', terminalId: 't-alias', paneKey: 'p-alias', state: 'done', receivedAt: T0 + 1000 }))
    expect(next.entry.id).toBe('agent:listed-id:t-alias')
    expect(next.entry.unread).toBe(true)
    tracker.dispose()
  })

  it('removes entries when a workspace is removed', async () => {
    const { tracker, changes } = await setup()
    expect(tracker.getEntry('agent:ws-1:t1')).toBeDefined()
    tracker.handleWorkspaceRemoved({ workspaceId: 'ws-1', kind: 'worktree', path: '/work/repo-a' })
    expect(tracker.getEntry('agent:ws-1:t1')).toBeUndefined()
    expect(tracker.getEntry('agent:ws-1:t2')).toBeUndefined()
    expect(tracker.getEntry('agent:ws-2:t3')).toBeDefined()
    expect(changes).toContain('workspace-removed')
  })

  it('clears unread in the focused workspace on workspace.changed and on demand', async () => {
    const { tracker } = await setup()
    expect(tracker.getEntry('agent:ws-1:t2')?.unread).toBe(true)
    tracker.handleWorkspaceChanged({ context: { workspaceId: 'ws-1', branch: 'feat/a', displayName: 'repo-a', terminals: [] } })
    expect(tracker.getFocusedWorkspaceId()).toBe('ws-1')
    expect(tracker.getEntry('agent:ws-1:t2')?.unread).toBe(false)

    // Another finished entry becomes unread, then markAllRead / dismiss clear it.
    tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'done', receivedAt: T0 + 1000 }))
    expect(tracker.getEntry('agent:ws-1:t1')?.unread).toBe(true)
    expect(tracker.markAllRead()).toBe(1)
    expect(tracker.getCounts().unreadDone).toBe(0)

    tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'blocked', receivedAt: T0 + 2000 }))
    tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'done', receivedAt: T0 + 3000 }))
    expect(tracker.dismissDone('agent:ws-1:t1')).toBe(1)
    expect(tracker.getEntry('agent:ws-1:t1')?.unread).toBe(false)

    // Focus null clears the tracked focus.
    tracker.handleWorkspaceChanged({ context: null })
    expect(tracker.getFocusedWorkspaceId()).toBeNull()
  })

  it('dismiss(id) and dismiss() only clear unread marks', async () => {
    const { tracker } = await setup()
    expect(tracker.dismiss('agent:ws-1:t1')).toBe(0) // working entry is not unread
    expect(tracker.dismiss('missing')).toBe(0)
    expect(tracker.dismiss('agent:ws-1:t2')).toBe(1)
    expect(tracker.has('agent:ws-1:t2')).toBe(true)

    tracker.handleAgentEvent(payload({ terminalId: 't1', paneKey: 'pane-t1', state: 'blocked', receivedAt: T0 + 1 }))
    tracker.handleAgentEvent(payload({ terminalId: 't1', paneKey: 'pane-t1', state: 'done', receivedAt: T0 + 2 }))
    tracker.handleAgentEvent(payload({ terminalId: 't2', paneKey: 'pane-t2', state: 'blocked', receivedAt: T0 + 3 }))
    tracker.handleAgentEvent(payload({ terminalId: 't2', paneKey: 'pane-t2', state: 'done', receivedAt: T0 + 4, mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: T0 + 4 } }))
    expect(tracker.getCounts().unreadDone).toBe(2)
    expect(tracker.dismiss()).toBe(2)
    expect(tracker.getCounts().unreadDone).toBe(0)
  })

  it('ignores malformed events without throwing', async () => {
    const { tracker } = await setup()
    const before = tracker.getEntries().length
    const transition = tracker.handleAgentEvent({ workspaceId: null, paneKey: '', state: 'done', receivedAt: T0 } as AgentStatusChangedPayload)
    // Empty paneKey still lands on a deterministic pane id; nothing throws.
    expect(transition.entry.id).toBe('agent:pane:')
    expect(tracker.getEntries().length).toBe(before + 1)
  })

  it('retains the workspace path internally only and never exposes it in views', async () => {
    const { tracker } = await setup()
    const id = 'agent:ws-1:t1'
    expect(tracker.getEntryWorkspacePath(id)).toBe('/work/repo-a')
    expect(tracker.getEntryPaneKey(id)).toBeUndefined()
    // Pane key is retained internally after an event aliases the entry.
    tracker.handleAgentEvent(payload({ paneKey: 'pane-t1', state: 'working', receivedAt: T0 + 5 }))
    expect(tracker.getEntryPaneKey(id)).toBe('pane-t1')
    const entry = tracker.getEntries().find((row) => row.id === id)
    expect(entry).toBeDefined()
    expect('workspacePath' in (entry as object)).toBe(false)
    expect('paneKey' in (entry as object)).toBe(false)
    expect(JSON.stringify(tracker.getEntries())).not.toContain('/work/repo-a')
    expect(JSON.stringify(entry)).not.toContain('pane-t1')
    expect(JSON.stringify(tracker.getWorkspaces())).not.toContain('workspacePath')
    expect(tracker.getEntryWorkspacePath('missing')).toBeUndefined()
    expect(tracker.getEntryPaneKey('missing')).toBeUndefined()
  })

  it('fills a workspace target for pane-only entries without a terminalId', async () => {
    const { tracker } = await setup()
    const paneKey = 'structured-agent-session-12345678-1234-1234-1234-123456789abc:p1'
    const transition = tracker.handleAgentEvent(
      payload({ paneKey, terminalId: undefined, title: 'Orca 高级开发', state: 'working', receivedAt: T0 + 10 })
    )
    expect(transition.isNew).toBe(true)
    expect(transition.entry.id).toBe(`agent:pane:${paneKey}`)
    expect(transition.entry.terminalId).toBeUndefined()
    expect(transition.entry.workspaceId).toBe('ws-1')
    expect(transition.entry.target).toEqual({ type: 'workspace', workspaceId: 'ws-1' })
    expect(tracker.getEntryWorkspacePath(transition.entry.id)).toBe('/work/repo-a')
    expect(tracker.getEntryPaneKey(transition.entry.id)).toBe(paneKey)

    // Without any workspaceId there is still no bogus target.
    const orphan = tracker.handleAgentEvent(
      payload({ workspaceId: null, paneKey: 'orphan-pane', terminalId: undefined, title: 'Tao', state: 'done', receivedAt: T0 + 20 })
    )
    expect(orphan.entry.workspaceId).toBeUndefined()
    expect(orphan.entry.target).toBeUndefined()
    expect(tracker.getEntryWorkspacePath(orphan.entry.id)).toBeUndefined()

    // A terminalId-bearing entry keeps its terminal target.
    const regular = tracker.getEntries().find((row) => row.id === 'agent:ws-1:t1')
    expect(regular?.target).toEqual({ type: 'terminal', workspaceId: 'ws-1', terminalId: 't1' })
    // The synthesized pane row serializes without the internal path.
    expect(JSON.stringify(tracker.getEntries().find((row) => row.id === transition.entry.id))).not.toContain('/work/repo-a')
  })

  it('upgrades a pane-only workspace fallback target once terminalId arrives', async () => {
    const { tracker } = await setup()
    const paneKey = 'late-terminal-pane'
    const first = tracker.handleAgentEvent(
      payload({ workspaceId: 'ws-1', paneKey, terminalId: undefined, title: 'Orca 继续开发', state: 'working', receivedAt: T0 + 10 })
    )
    expect(first.entry.target).toEqual({ type: 'workspace', workspaceId: 'ws-1' })
    const second = tracker.handleAgentEvent(
      payload({ workspaceId: 'ws-1', paneKey, terminalId: 't-late', title: 'Orca 继续开发', state: 'working', receivedAt: T0 + 20 })
    )
    expect(second.entry.id).toBe(first.entry.id)
    expect(second.entry.terminalId).toBe('t-late')
    expect(second.entry.target).toEqual({
      type: 'terminal',
      workspaceId: 'ws-1',
      terminalId: 't-late'
    })
  })

  it('refreshes a terminal target when a later event reports a new terminalId', async () => {
    const { tracker } = await setup()
    const paneKey = 'rotating-terminal-pane'
    const first = tracker.handleAgentEvent(
      payload({ workspaceId: 'ws-1', paneKey, terminalId: 't-old', title: '任务', state: 'working', receivedAt: T0 + 10 })
    )
    expect(first.entry.target).toEqual({
      type: 'terminal',
      workspaceId: 'ws-1',
      terminalId: 't-old'
    })
    const second = tracker.handleAgentEvent(
      payload({ workspaceId: 'ws-1', paneKey, terminalId: 't-new', title: '任务', state: 'working', receivedAt: T0 + 20 })
    )
    expect(second.entry.id).toBe(first.entry.id)
    expect(second.entry.terminalId).toBe('t-new')
    expect(second.entry.target).toEqual({
      type: 'terminal',
      workspaceId: 'ws-1',
      terminalId: 't-new'
    })
    // Repeating the same terminalId keeps the target stable.
    const third = tracker.handleAgentEvent(
      payload({ workspaceId: 'ws-1', paneKey, terminalId: 't-new', title: '任务', state: 'blocked', receivedAt: T0 + 30 })
    )
    expect(third.entry.target).toEqual({
      type: 'terminal',
      workspaceId: 'ws-1',
      terminalId: 't-new'
    })
  })
})

describe('agent tracker localization fallbacks', () => {
  it('re-localizes generic terminal-agent fallback titles live for event rows', async () => {
    const host = new MockHost()
    host.on('agent.listSessions', () => ({ sessions: [], truncated: false }))
    const lang = { value: 'zh-CN' as 'zh-CN' | 'en' | 'ko' | 'ja' }
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      log: () => {},
      getLanguage: () => lang.value
    })
    tracker.handleAgentEvent({
      workspaceId: null,
      paneKey: 'pane-fallback',
      terminalId: 't2',
      state: 'working',
      receivedAt: T0
    } as AgentStatusChangedPayload)
    const fallbackTitle = (): string | undefined =>
      tracker.getEntries().find((entry) => entry.id === 'agent:unknown:t2')?.title
    expect(fallbackTitle()).toBe('终端 Agent')
    lang.value = 'en'
    expect(fallbackTitle()).toBe('Terminal Agent')
    lang.value = 'ko'
    expect(fallbackTitle()).toBe('터미널 Agent')
    lang.value = 'ja'
    expect(fallbackTitle()).toBe('ターミナル Agent')
    lang.value = 'zh-CN'
    expect(fallbackTitle()).toBe('终端 Agent')
  })
})

describe('notification title backfill and subtitle deduplication', () => {
  const workspace = {
    id: 'ws-1',
    kind: 'worktree' as const,
    name: 'my-workspace',
    path: '/work/my-workspace',
    branch: 'main',
    hostId: 'local',
    status: { state: 'active' as const, unread: false, terminalCount: 1, lastActivityAt: T0 }
  }

  function hostWith(rows: () => Record<string, unknown>[], sessions: Record<string, unknown>[] = []) {
    const host = new MockHost()
    host
      .on('workspace.list', () => ({ workspaces: [workspace] }))
      .on('agents.list', () => ({ agents: rows() }))
      .on('agent.listSessions', () => ({ sessions }))
    return host
  }

  it('keeps workspace fallback titles upgradeable and never duplicates subtitle', async () => {
    const host = hostWith(() => [
      {
        terminalId: 't-ws',
        title: 'my-workspace',
        agent: 'claude',
        state: 'working',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ])
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await tracker.init()
    const initial = tracker.getEntry('agent:ws-1:t-ws')!
    expect(initial.title).toBe('my-workspace')
    expect(initial.subtitle).toBeUndefined()
    expect(tracker.hasTitleFallback('agent:ws-1:t-ws')).toBe(true)

    const upgraded = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-1',
      terminalId: 't-ws',
      title: 'Implement login page',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(upgraded.entry.title).toBe('Implement login page')
    expect(upgraded.entry.subtitle).toBe('my-workspace')
    expect(upgraded.entry.subtitle).not.toBe(upgraded.entry.title)
    expect(tracker.hasTitleFallback('agent:ws-1:t-ws')).toBe(false)
    tracker.dispose()
  })

  it('backfills task.title and terminal titles for workspace fallback entries', async () => {
    let rows: Record<string, unknown>[] = [
      {
        terminalId: 't-task',
        title: 'my-workspace',
        agent: 'claude',
        state: 'working',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      },
      {
        terminalId: 't-terminal',
        title: 'my-workspace',
        agent: 'codex',
        state: 'working',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ]
    const host = hostWith(() => rows)
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await tracker.init()
    expect(tracker.getEntry('agent:ws-1:t-task')?.title).toBe('my-workspace')
    expect(tracker.getEntry('agent:ws-1:t-terminal')?.title).toBe('my-workspace')

    rows = [
      {
        terminalId: 't-task',
        title: 'Terminal 1',
        agent: 'claude',
        state: 'done',
        stateStartedAt: T0,
        sessionId: null,
        task: { title: 'Ship notification fix' }
      },
      {
        terminalId: 't-terminal',
        title: 'Real terminal title',
        agent: 'codex',
        state: 'done',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ]
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-task',
      terminalId: 't-task',
      state: 'done',
      receivedAt: T0 + 10
    })
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-terminal',
      terminalId: 't-terminal',
      state: 'done',
      receivedAt: T0 + 20
    })
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))

    const taskEntry = tracker.getEntry('agent:ws-1:t-task')!
    expect(taskEntry.title).toBe('Ship notification fix')
    expect(taskEntry.subtitle).toBe('my-workspace')
    expect(tracker.hasTitleFallback('agent:ws-1:t-task')).toBe(false)
    const terminalEntry = tracker.getEntry('agent:ws-1:t-terminal')!
    expect(terminalEntry.title).toBe('Real terminal title')
    expect(terminalEntry.subtitle).toBe('my-workspace')
    expect(tracker.hasTitleFallback('agent:ws-1:t-terminal')).toBe(false)
    tracker.dispose()
  })

  it('never sets subtitle equal to title on event create, update, or title upgrade paths', async () => {
    const host = hostWith(() => [], [
      {
        sessionId: 's-real',
        agent: 'claude',
        title: 'Session task title',
        workspaceId: 'ws-1',
        updatedAt: T0,
        messageCount: 1,
        totalTokens: 10,
        running: true
      }
    ])
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await tracker.init()

    // Event create with no title and no session: workspace fallback, no subtitle.
    const created = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-a',
      terminalId: 't-a',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(created.entry.title).toBe('my-workspace')
    expect(created.entry.subtitle).toBeUndefined()

    // Directory-like payload title is still fallback and not duplicated.
    const directory = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-a',
      terminalId: 't-a',
      title: 'my-workspace',
      state: 'working',
      receivedAt: T0 + 20
    })
    expect(directory.entry.title).toBe('my-workspace')
    expect(directory.entry.subtitle).toBeUndefined()

    // Real payload title upgrades and moves the workspace name to subtitle.
    const upgraded = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-a',
      terminalId: 't-a',
      title: 'Fix notification duplication',
      state: 'done',
      receivedAt: T0 + 30
    })
    expect(upgraded.entry.title).toBe('Fix notification duplication')
    expect(upgraded.entry.subtitle).toBe('my-workspace')
    expect(upgraded.entry.subtitle).not.toBe(upgraded.entry.title)

    // Cached session title upgrades a workspace fallback when an event arrives.
    const sessionFallback = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-s',
      terminalId: 't-s',
      sessionId: 's-real',
      state: 'working',
      receivedAt: T0 + 40
    })
    expect(sessionFallback.entry.title).toBe('Session task title')
    expect(sessionFallback.entry.subtitle).toBe('my-workspace')
    expect(sessionFallback.entry.subtitle).not.toBe(sessionFallback.entry.title)

    // Snapshot-style rename back to the workspace name clears the old subtitle.
    const snapshotOnly = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-b',
      terminalId: 't-b',
      title: undefined,
      state: 'working',
      receivedAt: T0 + 50
    })
    expect(snapshotOnly.entry.subtitle).toBeUndefined()
    tracker.dispose()
  })

  it('resolves a real task title with a bounded best-effort lookup before notifying', async () => {
    const host = hostWith(() => [
      {
        terminalId: 't-notify',
        title: 'my-workspace',
        agent: 'claude',
        state: 'working',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ])
    const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
    await tracker.init()
    const id = 'agent:ws-1:t-notify'
    expect(tracker.hasTitleFallback(id)).toBe(true)
    host.on('agents.list', () => ({
      agents: [
        {
          terminalId: 't-notify',
          title: 'Terminal 1',
          agent: 'claude',
          state: 'done',
          stateStartedAt: T0,
          sessionId: null,
          task: { title: 'Real task title' }
        }
      ]
    }))
    const resolved = await tracker.resolveTitleForNotification(id, 100)
    expect(resolved?.title).toBe('Real task title')
    expect(resolved?.subtitle).toBe('my-workspace')
    expect(tracker.hasTitleFallback(id)).toBe(false)
    tracker.dispose()
  })

  it('degrades safely when notification title backfill fails or times out', async () => {
    const host = hostWith(() => [
      {
        terminalId: 't-fail',
        title: 'my-workspace',
        agent: 'claude',
        state: 'working',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ])
    const tracker = new AgentTracker({ host: host.client(), now: () => T0 })
    await tracker.init()
    const id = 'agent:ws-1:t-fail'

    host.on('agents.list', () => new Promise(() => {}))
    const timedOut = await tracker.resolveTitleForNotification(id, 10)
    expect(timedOut).toBeUndefined()
    expect(tracker.getEntry(id)?.title).toBe('my-workspace')

    host.on('agents.list', () => {
      throw new Error('boom')
    })
    const failed = await tracker.resolveTitleForNotification(id, 50)
    expect(failed).toBeUndefined()
    expect(tracker.getEntry(id)?.title).toBe('my-workspace')
    tracker.dispose()
  })
})

describe('PR #34 Round 2 title precision, lifecycle and workspace.created backfill', () => {
  const workspaceRow = (name = 'my-workspace', workspacePath = '/work/my-workspace') => ({
    id: 'ws-1',
    kind: 'worktree' as const,
    name,
    path: workspacePath,
    branch: 'main',
    hostId: 'local',
    status: { state: 'active' as const, unread: false, terminalCount: 1, lastActivityAt: T0 }
  })

  const settle = async (): Promise<void> => {
    for (let index = 0; index < 6; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  it('keeps slash-containing real titles in snapshot, event and backfill paths', async () => {
    const realTitles = [
      'Fix CI/CD pipeline',
      'Update src/main.ts',
      'Merge PR #24/#25',
      'A: fix',
      'feat/auth'
    ]
    const host = new MockHost()
    let rows: Record<string, unknown>[] = [
      ...realTitles.map((title, index) => ({
        terminalId: `t-real-${index}`,
        title,
        agent: 'claude',
        state: 'working',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      })),
      {
        terminalId: 't-backfill',
        title: 'my-workspace',
        agent: 'claude',
        state: 'working',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ]
    host
      .on('workspace.list', () => ({ workspaces: [workspaceRow()] }))
      .on('agents.list', () => ({ agents: rows }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await tracker.init()
    realTitles.forEach((title, index) => {
      const id = `agent:ws-1:t-real-${index}`
      expect(tracker.getEntry(id)?.title, title).toBe(title)
      expect(tracker.hasTitleFallback(id), title).toBe(false)
    })
    expect(tracker.getEntry('agent:ws-1:t-backfill')?.title).toBe('my-workspace')
    expect(tracker.hasTitleFallback('agent:ws-1:t-backfill')).toBe(true)

    // Event create keeps a slash-containing real title.
    const created = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-real',
      terminalId: 't-event',
      title: 'Fix CI/CD pipeline',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(created.entry.title).toBe('Fix CI/CD pipeline')
    expect(tracker.hasTitleFallback(created.entry.id)).toBe(false)

    // Event update upgrades a fallback entry with a slash-containing real title.
    const fallback = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-fallback',
      terminalId: 't-fallback',
      state: 'working',
      receivedAt: T0 + 20
    })
    expect(tracker.hasTitleFallback(fallback.entry.id)).toBe(true)
    const upgraded = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-fallback',
      terminalId: 't-fallback',
      title: 'Update src/main.ts',
      state: 'working',
      receivedAt: T0 + 30
    })
    expect(upgraded.entry.title).toBe('Update src/main.ts')
    expect(tracker.hasTitleFallback(fallback.entry.id)).toBe(false)

    // Backfill keeps a slash-containing terminal title as a real title.
    rows = rows.map((row) =>
      row.terminalId === 't-backfill'
        ? { ...row, title: 'Merge PR #24/#25' }
        : row
    )
    tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-backfill',
      terminalId: 't-backfill',
      state: 'working',
      receivedAt: T0 + 40
    })
    await settle()
    expect(tracker.getEntry('agent:ws-1:t-backfill')?.title).toBe('Merge PR #24/#25')
    expect(tracker.hasTitleFallback('agent:ws-1:t-backfill')).toBe(false)
    tracker.dispose()
  })

  it('still filters directory paths and workspace paths with trailing separators', async () => {
    const directoryTitles = [
      '/work/my-workspace',
      'C:\\work\\my-workspace',
      '~/projects/demo',
      './sub',
      'my-workspace',
      '/work/my-workspace/',
      '~'
    ]
    const host = new MockHost()
    host
      .on('workspace.list', () => ({
        workspaces: [workspaceRow('my-workspace', '/work/my-workspace/')]
      }))
      .on('agents.list', () => ({
        agents: directoryTitles.map((title, index) => ({
          terminalId: `t-dir-${index}`,
          title,
          agent: 'claude',
          state: 'working',
          stateStartedAt: T0,
          sessionId: null,
          task: null
        }))
      }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await tracker.init()
    directoryTitles.forEach((title, index) => {
      const id = `agent:ws-1:t-dir-${index}`
      expect(tracker.getEntry(id)?.title, title).toBe('my-workspace')
      expect(tracker.hasTitleFallback(id), title).toBe(true)
    })

    // Event create with a directory path stays a fallback title.
    const eventDir = tracker.handleAgentEvent({
      workspaceId: 'ws-1',
      paneKey: 'pane-dir',
      terminalId: 't-event-dir',
      title: '/work/my-workspace/',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(eventDir.entry.title).toBe('my-workspace')
    expect(tracker.hasTitleFallback(eventDir.entry.id)).toBe(true)
    tracker.dispose()

    // A full workspace path with trailing separator and a different display name.
    const pathHost = new MockHost()
    pathHost
      .on('workspace.list', () => ({
        workspaces: [workspaceRow('display-name', '/work/my-workspace/')]
      }))
      .on('agents.list', () => ({
        agents: [
          {
            terminalId: 't-full-path',
            title: '/work/my-workspace',
            agent: 'claude',
            state: 'working',
            stateStartedAt: T0,
            sessionId: null,
            task: null
          }
        ]
      }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const pathTracker = new AgentTracker({
      host: pathHost.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await pathTracker.init()
    expect(pathTracker.getEntry('agent:ws-1:t-full-path')?.title).toBe('display-name')
    expect(pathTracker.hasTitleFallback('agent:ws-1:t-full-path')).toBe(true)
    pathTracker.dispose()
  })

  it('backfills a missing agent alongside the title during notification resolution', async () => {
    const host = new MockHost()
    let rows: Record<string, unknown>[] = [
      {
        terminalId: 't-agent',
        title: 'my-workspace',
        agent: null,
        state: 'working',
        stateStartedAt: T0,
        sessionId: null,
        task: null
      }
    ]
    host
      .on('workspace.list', () => ({ workspaces: [workspaceRow()] }))
      .on('agents.list', () => ({ agents: rows }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await tracker.init()
    expect(tracker.getEntry('agent:ws-1:t-agent')?.agent).toBeUndefined()
    rows = [
      {
        terminalId: 't-agent',
        title: 'Terminal 1',
        agent: 'claude',
        state: 'done',
        stateStartedAt: T0,
        sessionId: null,
        task: { title: 'Ship notification fix' }
      }
    ]
    const resolved = await tracker.resolveTitleForNotification('agent:ws-1:t-agent', 100)
    expect(resolved?.title).toBe('Ship notification fix')
    expect(resolved?.subtitle).toBe('my-workspace')
    expect(tracker.getEntry('agent:ws-1:t-agent')?.agent).toBe('claude')
    tracker.dispose()
  })

  it('does not mutate removed, replaced or disposed entries after notification resolution awaits', async () => {
    const setup = () => {
      const host = new MockHost()
      let resolveAgents: ((value: { agents: Record<string, unknown>[] }) => void) | null = null
      let deferNext = false
      let call = 0
      host
        .on('workspace.list', () => ({ workspaces: [workspaceRow()] }))
        .on('agent.listSessions', () => ({ sessions: [] }))
        .on('agents.list', () => {
          call += 1
          if (deferNext && call > 1) {
            deferNext = false
            return new Promise<{ agents: Record<string, unknown>[] }>((resolve) => {
              resolveAgents = resolve
            })
          }
          return {
            agents: [
              {
                terminalId: 't-life',
                title: 'my-workspace',
                agent: 'claude',
                state: 'working',
                stateStartedAt: T0,
                sessionId: null,
                task: null
              }
            ]
          }
        })
      const changes: string[] = []
      const tracker = new AgentTracker({
        host: host.client(),
        now: () => T0,
        backfillRetryDelaysMs: [],
        onChange: (reason) => changes.push(reason)
      })
      return {
        host,
        tracker,
        changes,
        defer: () => {
          deferNext = true
        },
        get resolve() {
          return resolveAgents
        }
      }
    }

    // Workspace removal while the lookup is pending.
    const removed = setup()
    await removed.tracker.init()
    removed.defer()
    const removedPromise = removed.tracker.resolveTitleForNotification('agent:ws-1:t-life', 1_000)
    await settle()
    expect(removed.resolve).not.toBeNull()
    removed.tracker.handleWorkspaceRemoved({
      workspaceId: 'ws-1',
      kind: 'worktree',
      path: '/work/my-workspace'
    })
    removed.changes.length = 0
    removed.resolve!({
      agents: [
        {
          terminalId: 't-life',
          title: 'Terminal 1',
          agent: 'claude',
          state: 'done',
          stateStartedAt: T0,
          sessionId: null,
          task: { title: 'Should not apply' }
        }
      ]
    })
    await expect(removedPromise).resolves.toBeUndefined()
    expect(removed.changes).not.toContain('agent-backfill')
    removed.tracker.dispose()

    // Dispose while the lookup is pending.
    const disposed = setup()
    await disposed.tracker.init()
    disposed.defer()
    const disposedPromise = disposed.tracker.resolveTitleForNotification('agent:ws-1:t-life', 1_000)
    await settle()
    expect(disposed.resolve).not.toBeNull()
    disposed.changes.length = 0
    disposed.tracker.dispose()
    disposed.resolve!({
      agents: [
        {
          terminalId: 't-life',
          title: 'Terminal 1',
          agent: 'claude',
          state: 'done',
          stateStartedAt: T0,
          sessionId: null,
          task: { title: 'Should not apply' }
        }
      ]
    })
    await expect(disposedPromise).resolves.toBeUndefined()
    expect(disposed.changes).not.toContain('agent-backfill')

    // Snapshot replacement while the lookup is pending.
    const replaced = setup()
    await replaced.tracker.init()
    replaced.defer()
    const replacedPromise = replaced.tracker.resolveTitleForNotification('agent:ws-1:t-life', 1_000)
    await settle()
    expect(replaced.resolve).not.toBeNull()
    await replaced.tracker.refresh()
    replaced.changes.length = 0
    replaced.resolve!({
      agents: [
        {
          terminalId: 't-life',
          title: 'Terminal 1',
          agent: 'claude',
          state: 'done',
          stateStartedAt: T0,
          sessionId: null,
          task: { title: 'Should not apply' }
        }
      ]
    })
    await expect(replacedPromise).resolves.toBeUndefined()
    expect(replaced.changes).not.toContain('agent-backfill')
    expect(replaced.tracker.getEntry('agent:ws-1:t-life')?.title).toBe('my-workspace')
    replaced.tracker.dispose()
  })

  it('fills an empty fallback title from a directory-like row title without clearing fallback state', async () => {
    const host = new MockHost()
    host
      .on('workspace.list', () => ({ workspaces: [] }))
      .on('agent.listSessions', () => ({ sessions: [] }))
      .on('agents.list', (params) => {
        const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
        if (workspaceId !== 'w-unknown') return { agents: [] }
        return {
          agents: [
            {
              terminalId: 't-empty',
              title: '/work/my-workspace',
              agent: 'claude',
              state: 'working',
              stateStartedAt: T0,
              sessionId: null,
              task: null
            }
          ]
        }
      })
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await tracker.init()
    const created = tracker.handleAgentEvent({
      workspaceId: 'w-unknown',
      paneKey: 'pane-empty',
      terminalId: 't-empty',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(created.entry.title).toBe('终端 Agent')
    expect(tracker.hasTitleFallback(created.entry.id)).toBe(true)
    await settle()
    const entry = tracker.getEntry(created.entry.id)!
    expect(entry.title).toBe('/work/my-workspace')
    expect(entry.subtitle).toBeUndefined()
    expect(tracker.hasTitleFallback(created.entry.id)).toBe(true)
    tracker.dispose()
  })

  it('backfills task titles for existing entries when workspace.created resolves rows', async () => {
    const host = new MockHost()
    host
      .on('workspace.list', () => ({ workspaces: [] }))
      .on('agent.listSessions', () => ({ sessions: [] }))
    const tracker = new AgentTracker({
      host: host.client(),
      now: () => T0,
      backfillRetryDelaysMs: []
    })
    await tracker.init()
    const created = tracker.handleAgentEvent({
      workspaceId: 'w-new',
      paneKey: 'pane-created',
      terminalId: 't-created',
      state: 'working',
      receivedAt: T0 + 10
    })
    expect(created.entry.id).toBe('agent:w-new:t-created')
    expect(tracker.hasTitleFallback(created.entry.id)).toBe(true)

    host.on('agents.list', (params) => {
      const workspaceId = (params as { workspaceId?: string } | undefined)?.workspaceId
      if (workspaceId !== 'w-new') return { agents: [] }
      return {
        agents: [
          {
            terminalId: 't-created',
            title: 'Terminal 1',
            agent: 'claude',
            state: 'working',
            stateStartedAt: T0,
            sessionId: null,
            task: { title: 'Ship release notes' }
          }
        ]
      }
    })
    await tracker.handleWorkspaceCreated({
      workspaceId: 'w-raw',
      workspaceListId: 'w-new',
      kind: 'worktree',
      path: '/work/my-workspace',
      branch: 'main'
    })
    const entry = tracker.getEntry('agent:w-new:t-created')!
    expect(entry.title).toBe('Ship release notes')
    expect(entry.subtitle).toBe('my-workspace')
    expect(entry.agent).toBe('claude')
    expect(tracker.hasTitleFallback('agent:w-new:t-created')).toBe(false)
    tracker.dispose()
  })
})
