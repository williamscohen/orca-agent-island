import { beforeEach, describe, expect, it } from 'vitest'
import { performLanguageSwitch } from '../src/panel/language'
import {
  itemsSlotSnapshotState,
  resetItemsSlotState,
  syncItemsSlot
} from '../src/panel/main'
import { renderItems } from '../src/panel/render'
import type {
  HelperStatusView,
  IslandItemView,
  IslandSettings,
  IslandStateView,
  UiLanguage
} from '../src/types'

function settings(language: UiLanguage): IslandSettings {
  return {
    visibility: 'when-minimized',
    dockEdge: 'right',
    enableBotMonitor: true,
    enableNotifications: true,
    helperBinaryPath: '',
    islandScale: 0.8,
    language
  }
}

function helper(): HelperStatusView {
  return {
    phase: 'running',
    platform: 'win32-x64',
    supported: true,
    version: '0.1.1',
    binaryPath: null,
    source: 'cache',
    cached: true,
    customPath: '',
    manifestReady: true,
    manifestDigest: 'abc',
    running: true,
    pid: 42,
    readyAt: 1,
    helperVersion: '0.1.1',
    lastError: null,
    summary: '运行中'
  }
}

function item(): IslandItemView {
  return {
    id: 'agent:w:t',
    kind: 'agent',
    source: 'terminal',
    state: 'working',
    unread: false,
    title: 'Task',
    agent: 'codex',
    workspaceName: 'repo',
    startedAt: 1,
    updatedAt: 2,
    elapsedMs: 1000,
    target: { type: 'terminal', terminalId: 't' }
  }
}

function state(language: UiLanguage, items: IslandItemView[] = [item()]): IslandStateView {
  return {
    generatedAt: 1_000,
    settings: settings(language),
    islandVisible: true,
    counts: {
      working: items.length,
      blocked: 0,
      waiting: 0,
      done: 0,
      failed: 0,
      unreadDone: 0,
      needsYou: 0,
      total: items.length
    },
    items,
    helper: helper(),
    botMonitor: {
      enabled: true,
      ok: true,
      bots: 0,
      needsYou: 0,
      items: 0,
      lastPolledAt: null,
      lastError: null,
      pollIntervalMs: 15_000,
      throttled: false
    },
    degraded: false,
    degradedReason: null,
    protocolVersion: 1,
    platform: 'win32-x64',
    helperVersion: '0.1.1',
    customPosition: null
  }
}

interface FakeContainer {
  innerHTML: string
  querySelectorCalls: number
  querySelector(selector: string): Element | null
}

function fakeContainer(action: 'throw' | 'null'): FakeContainer {
  let html = ''
  const container: FakeContainer = {
    querySelectorCalls: 0,
    get innerHTML() {
      return html
    },
    set innerHTML(value: string) {
      html = value
    },
    querySelector() {
      container.querySelectorCalls += 1
      if (action === 'throw') {
        throw new Error('incremental DOM path reached during a language switch')
      }
      return null
    }
  }
  return container
}

describe('language selector change handler (performLanguageSwitch)', () => {
  it('optimistically switches, persists through the request callback and adopts the returned state', async () => {
    const calls: string[] = []
    const enState = state('en')
    const result = await performLanguageSwitch({
      current: 'zh-CN',
      next: 'en',
      optimistic: (language) => calls.push(`optimistic:${language}`),
      rollback: (language) => calls.push(`rollback:${language}`),
      request: async (language) => {
        calls.push(`request:${language}`)
        return { ok: true, state: enState }
      },
      adoptState: (adopted) => calls.push(`adopt:${adopted.settings.language}`)
    })
    expect(result).toMatchObject({ status: 'success', previous: 'zh-CN', language: 'en' })
    expect(calls).toEqual(['optimistic:en', 'request:en', 'adopt:en'])
  })

  it('rolls back the optimistic language when the request returns ok:false', async () => {
    const calls: string[] = []
    const result = await performLanguageSwitch({
      current: 'zh-CN',
      next: 'ja',
      optimistic: (language) => calls.push(`optimistic:${language}`),
      rollback: (language) => calls.push(`rollback:${language}`),
      request: async () => ({ ok: false, error: 'save denied', state: state('zh-CN') }),
      adoptState: (adopted) => calls.push(`adopt:${adopted.settings.language}`)
    })
    expect(result).toMatchObject({ status: 'failed', previous: 'zh-CN', language: 'ja', error: 'save denied' })
    expect(calls).toEqual(['optimistic:ja', 'adopt:zh-CN', 'rollback:zh-CN'])
  })

  it('rolls back and reports a localized request failure when the request rejects', async () => {
    const calls: string[] = []
    const result = await performLanguageSwitch({
      current: 'en',
      next: 'ko',
      optimistic: (language) => calls.push(`optimistic:${language}`),
      rollback: (language) => calls.push(`rollback:${language}`),
      request: async () => {
        throw new Error('socket closed')
      }
    })
    expect(result).toMatchObject({
      status: 'failed',
      previous: 'en',
      language: 'ko',
      error: 'Request failed: socket closed'
    })
    expect(calls).toEqual(['optimistic:ko', 'rollback:en'])
  })

  it('ignores invalid or unchanged selector values without touching state or the worker', async () => {
    let touched = false
    for (const next of ['fr', 'en-US', '', 'zh-CN']) {
      const result = await performLanguageSwitch({
        current: 'zh-CN',
        next,
        optimistic: () => {
          touched = true
        },
        rollback: () => {
          touched = true
        },
        request: async () => {
          touched = true
          return { ok: true, state: state('en') }
        }
      })
      expect(result.status, next).toBe('ignored')
    }
    expect(touched).toBe(false)
  })
})

describe('items slot language switch behaviour (syncItemsSlot)', () => {
  beforeEach(() => {
    resetItemsSlotState()
  })

  it('rebuilds the card and refreshes cached row snapshots when the language changes', () => {
    const zhState = state('zh-CN')
    const enState = state('en')
    const zhHtml = renderItems(zhState)
    const enHtml = renderItems(enState)
    const container = fakeContainer('throw')

    syncItemsSlot(container as unknown as HTMLElement, zhState, zhHtml)
    expect(container.innerHTML).toBe(zhHtml)
    expect(container.innerHTML).toContain('运行中')
    expect(itemsSlotSnapshotState().language).toBe('zh-CN')
    const zhSnapshot = itemsSlotSnapshotState().snapshots
    expect(zhSnapshot).toHaveLength(1)
    expect(zhSnapshot[0].group).toBe('working')

    // A language change must take the rebuild branch: querySelector (and the
    // incremental DOM coordinator) must never run, and the English headings
    // replace the Chinese ones in one shot.
    syncItemsSlot(container as unknown as HTMLElement, enState, enHtml)
    expect(container.querySelectorCalls).toBe(0)
    expect(container.innerHTML).toBe(enHtml)
    expect(container.innerHTML).toContain('Working')
    expect(container.innerHTML).not.toContain('运行中')
    const enStateCache = itemsSlotSnapshotState()
    expect(enStateCache.language).toBe('en')
    expect(enStateCache.snapshots).toHaveLength(1)
    expect(enStateCache.snapshots[0].signature).not.toBe(zhSnapshot[0].signature)
  })

  it('replaces the empty state when switching from an empty zh card to Korean', () => {
    const container = fakeContainer('throw')
    const zhEmpty = state('zh-CN', [])
    syncItemsSlot(container as unknown as HTMLElement, zhEmpty, renderItems(zhEmpty))
    expect(container.innerHTML).toContain('岛上很安静')
    const koEmpty = state('ko', [])
    syncItemsSlot(container as unknown as HTMLElement, koEmpty, renderItems(koEmpty))
    expect(container.querySelectorCalls).toBe(0)
    expect(container.innerHTML).toContain('플로팅 아일랜드가 조용합니다')
    expect(container.innerHTML).not.toContain('岛上很安静')
    expect(itemsSlotSnapshotState()).toMatchObject({ language: 'ko', snapshots: [] })
  })

  it('keeps using the incremental path when the language is unchanged', () => {
    const enState = state('en')
    syncItemsSlot(fakeContainer('throw') as unknown as HTMLElement, enState, renderItems(enState))
    const container = fakeContainer('null')
    const nextHtml = renderItems(state('en'))
    syncItemsSlot(container as unknown as HTMLElement, enState, nextHtml)
    expect(container.querySelectorCalls).toBe(1)
    expect(container.innerHTML).toBe(nextHtml)
    expect(itemsSlotSnapshotState().language).toBe('en')
  })
})
