import { describe, expect, it } from 'vitest'
import {
  PANEL_POST_MAX_BYTES_BUDGET,
  buildPanelPushState
} from '../src/main'
import type {
  AvailableMascot,
  IslandItemView,
  IslandStateView,
  RemoteBotSummary
} from '../src/types'

const PNG_URI = 'data:image/png;base64,iVBORw0KGgo='
const WEBP_URI = 'data:image/webp;base64,UklGRhAAAABXRUJQ'

function baseState(patch: Partial<IslandStateView> = {}): IslandStateView {
  return {
    generatedAt: 1000,
    settings: {
      visibility: 'always',
      dockEdge: 'right',
      enableBotMonitor: true,
      enableRemoteMonitor: true,
      enableNotifications: true,
      helperBinaryPath: '',
      islandScale: 0.8,
      sortMode: 'status-recent',
      capsuleHistoryWindow: '24h',
      language: 'zh-CN'
    },
    islandVisible: true,
    counts: {
      working: 0,
      blocked: 0,
      waiting: 0,
      done: 0,
      failed: 0,
      unreadDone: 0,
      needsYou: 0,
      total: 0
    },
    items: [],
    helper: {
      phase: 'ready',
      platform: 'win32-x64',
      supported: true,
      version: '0.2.0',
      binaryPath: null,
      source: 'none',
      cached: false,
      customPath: '',
      manifestReady: true,
      manifestDigest: null,
      running: true,
      pid: 1,
      readyAt: 1,
      helperVersion: '0.2.0',
      lastError: null,
      summary: 'ok'
    },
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
    helperVersion: '0.2.0',
    customPosition: null,
    ...patch
  }
}

function item(id: string, overrides: Partial<IslandItemView> = {}): IslandItemView {
  return {
    id,
    kind: 'bot',
    source: 'bot_item',
    state: 'working',
    unread: false,
    title: `Task ${id}`,
    botName: 'RemoteAlpha',
    startedAt: 1,
    updatedAt: 2,
    elapsedMs: 0,
    ...overrides
  }
}

function remoteBot(key: string, name: string): RemoteBotSummary {
  return {
    key,
    name,
    serverName: 'server-a',
    selector: 'server-a',
    hasOverride: false
  }
}

describe('buildPanelPushState panel push budget', () => {
  it('omits availableMascots and trims only catalog-resolvable mascot avatars without mutating input', () => {
    const state = baseState({
      items: [
        item('i1', { avatarKey: 'mascot:A1' }),
        item('i2', { avatarKey: 'mascot:Z9' }),
        item('i3', { avatarKey: 'upload:u1' }),
        item('i4', { avatarKey: 'brand:claude' })
      ],
      avatars: {
        'mascot:A1': PNG_URI,
        'mascot:Z9': WEBP_URI,
        'upload:u1': WEBP_URI,
        'brand:claude': PNG_URI
      },
      availableMascots: [
        { id: 'A1', key: 'mascot:A1', dataUri: PNG_URI },
        { id: 'B2', key: 'mascot:B2', dataUri: WEBP_URI }
      ]
    })
    const before = JSON.stringify(state)
    const push = buildPanelPushState(state)
    expect(push).not.toBe(state)
    expect(push.avatars).not.toBe(state.avatars)
    expect('availableMascots' in push).toBe(false)
    expect(push.availableMascots).toBeUndefined()
    // mascot:A1 is in the catalog (trimmed); mascot:Z9 is not (kept).
    expect(push.avatars).toEqual({
      'mascot:Z9': WEBP_URI,
      'upload:u1': WEBP_URI,
      'brand:claude': PNG_URI
    })
    // Input state and nested objects are untouched.
    expect(JSON.stringify(state)).toBe(before)
    expect(state.availableMascots).toHaveLength(2)
    expect(state.avatars?.['mascot:A1']).toBe(PNG_URI)

    // Without a catalog, mascot avatars are kept (no false trimming).
    const noCatalog = buildPanelPushState(
      baseState({
        avatars: { 'mascot:A1': PNG_URI },
        items: [item('i1', { avatarKey: 'mascot:A1' })]
      })
    )
    expect(noCatalog.avatars).toEqual({ 'mascot:A1': PNG_URI })
    expect('availableMascots' in noCatalog).toBe(false)
  })

  it('drops avatars when the trimmed payload still exceeds maxBytes and respects a custom budget', () => {
    const bigUriOne = `data:image/png;base64,${Buffer.alloc(100 * 1024, 0x41).toString('base64')}`
    const bigUriTwo = `data:image/png;base64,${Buffer.alloc(100 * 1024, 0x42).toString('base64')}`
    const state = baseState({
      items: [
        item('i1', { avatarKey: 'upload:big-one' }),
        item('i2', { avatarKey: 'upload:big-two' })
      ],
      avatars: { 'upload:big-one': bigUriOne, 'upload:big-two': bigUriTwo },
      availableMascots: [{ id: 'A1', key: 'mascot:A1', dataUri: PNG_URI }]
    })
    const fullBytes = Buffer.byteLength(JSON.stringify(state), 'utf8')
    expect(fullBytes).toBeGreaterThan(256 * 1024)

    const push = buildPanelPushState(state)
    expect(push.availableMascots).toBeUndefined()
    expect('avatars' in push).toBe(false)
    const pushBytes = Buffer.byteLength(JSON.stringify(push), 'utf8')
    expect(pushBytes).toBeLessThan(PANEL_POST_MAX_BYTES_BUDGET)
    expect(pushBytes).toBeLessThan(256 * 1024)

    // With a large enough budget the same payload keeps avatars.
    const generous = buildPanelPushState(state, 1024 * 1024)
    expect(generous.avatars).toEqual({
      'upload:big-one': bigUriOne,
      'upload:big-two': bigUriTwo
    })
    // Custom small maxBytes also drops avatars.
    const tight = buildPanelPushState(state, 512)
    expect('avatars' in tight).toBe(false)
  })

  it('keeps an upload image when catalog + mascot trimming alone brings the push within budget', () => {
    const uploadUri = `data:image/png;base64,${'B'.repeat(40 * 1024)}`
    const mascots: AvailableMascot[] = []
    const avatars: Record<string, string> = {}
    for (let i = 1; i <= 20; i += 1) {
      const key = `mascot:A${i}`
      const dataUri = `data:image/webp;base64,${'C'.repeat(11 * 1024)}`
      mascots.push({ id: `A${i}`, key, dataUri })
      avatars[key] = dataUri
    }
    avatars['upload:photo'] = uploadUri
    const state = baseState({
      items: [item('i1', { avatarKey: 'upload:photo' })],
      avatars,
      availableMascots: mascots
    })
    const push = buildPanelPushState(state)
    expect(push.availableMascots).toBeUndefined()
    expect(push.avatars).toEqual({ 'upload:photo': uploadUri })
    expect(Buffer.byteLength(JSON.stringify(push), 'utf8')).toBeLessThan(256 * 1024)
  })

  it('keeps the 69-item + 20-mascot + large-image push under 256 KiB', () => {
    const mascots: AvailableMascot[] = []
    const avatars: Record<string, string> = {}
    for (let i = 1; i <= 20; i += 1) {
      const key = `mascot:A${i}`
      const dataUri = `data:image/webp;base64,${Buffer.alloc(11_000, 0x41 + i).toString('base64')}`
      mascots.push({ id: `A${i}`, key, dataUri })
      avatars[key] = dataUri
    }
    const largeUpload = `data:image/png;base64,${Buffer.alloc(160 * 1024, 0x42).toString('base64')}`
    avatars['upload:huge'] = largeUpload
    const items: IslandItemView[] = Array.from({ length: 69 }, (_, index) => {
      const number = index + 1
      const avatarKey = index < 20 ? `mascot:A${index + 1}` : 'upload:huge'
      return item(`bot:item:server-a:RemoteAlpha:${number}`, {
        title: `远程任务 ${number} ${'t'.repeat(190)}`,
        subtitle: `远程 server-a · Bot · RemoteAlpha · #${number} ${'s'.repeat(140)}`,
        question: `请确认 ${number} ${'q'.repeat(210)}`,
        botName: number === 69 ? 'RemoteAlpha' : `RemoteBot${number}`,
        avatarKey,
        avatarBg: '#aabbcc',
        itemNumber: number
      })
    })
    const state = baseState({
      items,
      remoteBots: [remoteBot('bot:remote-alpha', 'RemoteAlpha'), remoteBot('bot:remote-beta', 'RemoteBeta')],
      avatars,
      availableMascots: mascots
    })
    const rawBytes = Buffer.byteLength(JSON.stringify(state), 'utf8')
    const stage2Payload = buildPanelPushState(state, Number.MAX_SAFE_INTEGER)
    const stage2Bytes = Buffer.byteLength(JSON.stringify(stage2Payload), 'utf8')
    const before = JSON.stringify(state)
    const push = buildPanelPushState(state)
    const pushBytes = Buffer.byteLength(JSON.stringify(push), 'utf8')

    expect(rawBytes).toBeGreaterThan(256 * 1024)
    expect(stage2Bytes).toBeGreaterThan(PANEL_POST_MAX_BYTES_BUDGET)
    expect('availableMascots' in stage2Payload).toBe(false)
    expect(stage2Payload.avatars).toEqual({ 'upload:huge': largeUpload })
    expect(push).not.toHaveProperty('availableMascots')
    expect(push).not.toHaveProperty('avatars')
    expect(pushBytes).toBeLessThan(PANEL_POST_MAX_BYTES_BUDGET)
    expect(pushBytes).toBeLessThan(256 * 1024)
    expect(JSON.stringify(state)).toBe(before)
    // Measured on this fixture: raw=869,894 B; stage2 (catalog + mascot avatar
    // trim)=281,040 B; final (avatars omitted)=62,533 B, all deterministic.
    expect(rawBytes).toBe(869894)
    expect(stage2Bytes).toBe(281040)
    expect(pushBytes).toBe(62533)
  })
})
