import { describe, expect, it } from 'vitest'
import {
  PANEL_CACHED_AVATARS_LIMIT,
  beginMissingAvatarFetch,
  clearMissingAvatarFetchAttempts,
  completeMissingAvatarFetch,
  createMissingAvatarFetchGate,
  createPanelStateCache,
  mergePanelState,
  missingAvatarSignature,
  referencedPanelAvatarKeys
} from '../src/panel/state-cache'
import { lookupPanelAvatarUri, renderView } from '../src/panel/render'
import {
  createRemoteBotControlState,
  pruneRemoteBotControlState,
  recordRemoteBotAvatarError,
  rememberRemoteBotSelection,
  toggleRemoteBotPicker
} from '../src/panel/remote-bot-control'
import type {
  AvailableMascot,
  IslandItemView,
  IslandStateView,
  RemoteBotSummary
} from '../src/types'

const PNG_URI = 'data:image/png;base64,iVBORw0KGgo='
const WEBP_URI = 'data:image/webp;base64,UklGRhAAAABXRUJQ'
const MASCOTS: AvailableMascot[] = [
  { id: 'A1', key: 'mascot:A1', dataUri: PNG_URI },
  { id: 'B2', key: 'mascot:B2', dataUri: WEBP_URI },
  { id: 'C3', key: 'mascot:C3', dataUri: PNG_URI }
]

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
      version: '0.1.1',
      binaryPath: null,
      source: 'none',
      cached: false,
      customPath: '',
      manifestReady: true,
      manifestDigest: null,
      running: true,
      pid: 1,
      readyAt: 1,
      helperVersion: '0.1.1',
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
    helperVersion: '0.1.1',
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

function remoteBot(key: string, effectiveAvatarKey?: string): RemoteBotSummary {
  return {
    key,
    name: key,
    serverName: 'server-a',
    selector: 'server-a',
    ...(effectiveAvatarKey ? { effectiveAvatarKey } : {}),
    hasOverride: false
  }
}

describe('panel state cache merge (trimmed push compatibility)', () => {
  it('restores cached availableMascots and referenced mascot avatars without reviving old keys', () => {
    const cache = createPanelStateCache()
    const full = baseState({
      items: [item('item-a', { avatarKey: 'mascot:A1', avatarBg: '#112233' })],
      remoteBots: [remoteBot('bot:alpha', 'mascot:B2')],
      avatars: {
        'mascot:A1': PNG_URI,
        'mascot:B2': WEBP_URI,
        'upload:old': PNG_URI
      },
      availableMascots: [
        ...MASCOTS,
        { id: 'BAD', key: 'mascot:BAD', dataUri: 'https://example.invalid/a.webp' as unknown as string }
      ]
    })
    const first = mergePanelState(cache, full)
    expect(first.missingAvatarKeys).toEqual([])
    expect(first.state.availableMascots?.map((mascot) => mascot.key)).toEqual([
      'mascot:A1',
      'mascot:B2',
      'mascot:C3'
    ])
    expect(first.state.avatars).toEqual({
      'mascot:A1': PNG_URI,
      'mascot:B2': WEBP_URI,
      'upload:old': PNG_URI
    })
    expect(cache.avatars.size).toBe(3)
    expect(cache.availableMascots.map((mascot) => mascot.key)).toEqual([
      'mascot:A1',
      'mascot:B2',
      'mascot:C3'
    ])

    // Trimmed push: no availableMascots, mascot:* avatars removed, old
    // unreferenced upload key absent. Referenced cached entries are restored
    // and unreferenced cache entries are not resurrected.
    const trimmedIncoming = baseState({
      items: [item('item-a', { avatarKey: 'mascot:A1', avatarBg: '#112233' })],
      remoteBots: [remoteBot('bot:alpha', 'mascot:B2')],
      avatars: { 'upload:new': WEBP_URI }
    })
    const beforeJson = JSON.stringify(trimmedIncoming)
    const trimmed = mergePanelState(cache, trimmedIncoming)
    expect(JSON.stringify(trimmedIncoming)).toBe(beforeJson)
    expect(trimmed.missingAvatarKeys).toEqual([])
    expect(trimmed.state.availableMascots?.map((mascot) => mascot.key)).toEqual([
      'mascot:A1',
      'mascot:B2',
      'mascot:C3'
    ])
    expect(trimmed.state.avatars).toEqual({
      'upload:new': WEBP_URI,
      'mascot:A1': PNG_URI,
      'mascot:B2': WEBP_URI
    })
    expect(trimmed.state.avatars).not.toHaveProperty('upload:old')

    // Push omitting avatars and availableMascots entirely: cached mascot URI is
    // backfilled for referenced keys and a non-cached mascot resolves through
    // the restored sanitized catalog (shared lookupPanelAvatarUri).
    const absorbed = mergePanelState(
      cache,
      baseState({
        items: [item('item-a', { avatarKey: 'mascot:A1' }), item('item-b', { avatarKey: 'mascot:C3' })],
        remoteBots: [remoteBot('bot:beta', 'mascot:C3')]
      })
    )
    expect(absorbed.missingAvatarKeys).toEqual([])
    expect(absorbed.state.availableMascots?.map((mascot) => mascot.key)).toEqual([
      'mascot:A1',
      'mascot:B2',
      'mascot:C3'
    ])
    expect(absorbed.state.avatars).toEqual({ 'mascot:A1': PNG_URI })
    expect(lookupPanelAvatarUri('mascot:C3', absorbed.state)).toBe(PNG_URI)
    const html = renderView(absorbed.state, { now: 1000 })
    expect(html).toContain(`src="${PNG_URI}"`)

    // Mutating returned mascot objects/arrays cannot poison the cache.
    absorbed.state.availableMascots![0].id = 'MUTATED'
    absorbed.state.availableMascots!.pop()
    expect(cache.availableMascots.map((mascot) => mascot.id)).toEqual(['A1', 'B2', 'C3'])

    // An explicit empty catalog is remembered and restored; a cache that was
    // never initialized never invents mascots.
    const emptyCatalogCache = createPanelStateCache()
    expect(
      mergePanelState(emptyCatalogCache, baseState({ availableMascots: [] })).state.availableMascots
    ).toEqual([])
    expect(
      mergePanelState(emptyCatalogCache, baseState()).state.availableMascots
    ).toEqual([])
    expect(
      mergePanelState(createPanelStateCache(), baseState()).state.availableMascots
    ).toBeUndefined()
  })

  it('reports missing non-mascot keys only when avatars are omitted and gates one refetch per signature', () => {
    const cache = createPanelStateCache()
    const items = [
      item('item-a', { avatarKey: 'upload:missing-a' }),
      item('item-b', { avatarKey: 'upload:missing-a' }),
      item('item-c', { avatarKey: 'mascot:A1' })
    ]
    const bots = [
      remoteBot('bot:alpha', 'brand:claude'),
      remoteBot('bot:beta', 'upload:missing-a')
    ]
    const omitted = mergePanelState(cache, baseState({ items, remoteBots: bots }))
    expect(omitted.missingAvatarKeys).toEqual(['brand:claude', 'upload:missing-a'])
    expect(omitted.state.avatars).toEqual({})
    expect(omitted.state.availableMascots).toBeUndefined()

    const gate = createMissingAvatarFetchGate()
    let requests = 0
    const attempt = (keys: readonly string[]): string | null => {
      const signature = beginMissingAvatarFetch(gate, keys)
      if (signature !== null) requests += 1
      return signature
    }
    expect(attempt(omitted.missingAvatarKeys)).toBe('brand:claude\nupload:missing-a')
    // In-flight protection blocks concurrent requests.
    expect(attempt(omitted.missingAvatarKeys)).toBeNull()
    completeMissingAvatarFetch(gate)
    // Same missing signature after completion never loops.
    expect(attempt(omitted.missingAvatarKeys)).toBeNull()
    expect(attempt(mergePanelState(cache, baseState({ items, remoteBots: bots })).missingAvatarKeys)).toBeNull()
    expect(requests).toBe(1)

    // A different missing-key signature triggers exactly one new request.
    const other = mergePanelState(
      cache,
      baseState({ items: [item('item-d', { avatarKey: 'upload:other' })] })
    )
    expect(other.missingAvatarKeys).toEqual(['upload:other'])
    expect(attempt(other.missingAvatarKeys)).toBe('upload:other')
    expect(requests).toBe(2)
    completeMissingAvatarFetch(gate)
    // Alternating signatures never re-fetch one already attempted.
    expect(attempt(omitted.missingAvatarKeys)).toBeNull()
    expect(requests).toBe(2)
    // Clearing attempts after a state reports no missing keys allows a fresh
    // fetch later (e.g. a cache eviction).
    clearMissingAvatarFetchAttempts(gate)
    expect(attempt(omitted.missingAvatarKeys)).toBe('brand:claude\nupload:missing-a')
    expect(requests).toBe(3)
    completeMissingAvatarFetch(gate)
    clearMissingAvatarFetchAttempts(gate)

    // An explicit (even empty) avatars map never triggers the omitted-avatars path.
    expect(
      mergePanelState(cache, baseState({ items, remoteBots: bots, avatars: {} })).missingAvatarKeys
    ).toEqual([])
    expect(missingAvatarSignature(['b', 'a', 'b', ''])).toBe('a\nb')

    // A full-state refetch with the missing upload URI fills the cache and
    // clears the missing set, so subsequent trimmed pushes need no refetch.
    const refetched = mergePanelState(
      cache,
      baseState({
        items: [item('item-e', { avatarKey: 'upload:m' })],
        avatars: { 'upload:m': WEBP_URI }
      })
    )
    expect(refetched.missingAvatarKeys).toEqual([])
    expect(cache.avatars.get('upload:m')).toBe(WEBP_URI)
    const afterRefetch = mergePanelState(
      cache,
      baseState({ items: [item('item-e', { avatarKey: 'upload:m' })] })
    )
    expect(afterRefetch.missingAvatarKeys).toEqual([])
    expect(afterRefetch.state.avatars).toEqual({ 'upload:m': WEBP_URI })
  })

  it('bounds cached avatars at 128 valid LRU entries and validates keys/URIs', () => {
    expect(PANEL_CACHED_AVATARS_LIMIT).toBe(128)
    const cache = createPanelStateCache()
    const avatars: Record<string, string> = {
      'bad key': PNG_URI,
      'upload:bad-http': 'https://example.invalid/a.png',
      'upload:bad-svg': 'data:image/svg+xml;base64,AAAA'
    }
    for (let i = 0; i < 130; i += 1) {
      avatars[`upload:${i}`] = PNG_URI
    }
    const merged = mergePanelState(cache, baseState({ avatars }))
    expect(Object.keys(merged.state.avatars ?? {})).toHaveLength(130)
    expect(merged.state.avatars).not.toHaveProperty('bad key')
    expect(merged.state.avatars).not.toHaveProperty('upload:bad-http')
    expect(merged.state.avatars).not.toHaveProperty('upload:bad-svg')
    expect(cache.avatars.size).toBe(PANEL_CACHED_AVATARS_LIMIT)
    expect(cache.avatars.has('upload:0')).toBe(false)
    expect(cache.avatars.has('upload:1')).toBe(false)
    expect(cache.avatars.has('upload:129')).toBe(true)

    // Reference an entry (touch) and add one new valid entry: the touched
    // entry survives while the least-recently-used key is evicted.
    const touched = mergePanelState(
      cache,
      baseState({
        items: [item('item-a', { avatarKey: 'upload:2' })],
        avatars: { 'upload:new': WEBP_URI }
      })
    )
    expect(touched.state.avatars).toEqual({
      'upload:new': WEBP_URI,
      'upload:2': PNG_URI
    })
    expect(cache.avatars.size).toBe(PANEL_CACHED_AVATARS_LIMIT)
    expect(cache.avatars.has('upload:2')).toBe(true)
    expect(cache.avatars.has('upload:new')).toBe(true)
    expect(cache.avatars.has('upload:3')).toBe(false)
  })

  it('prunes remote Bot picker state after a merged push removes an offline Bot', () => {
    const cache = createPanelStateCache()
    const control = createRemoteBotControlState()
    toggleRemoteBotPicker(control, 'bot:alpha')
    toggleRemoteBotPicker(control, 'bot:beta')
    recordRemoteBotAvatarError(control, 'bot:alpha', 'alpha error')
    recordRemoteBotAvatarError(control, 'bot:beta', 'beta error')
    rememberRemoteBotSelection(control, { key: 'bot:alpha', avatar: 'mascot:A1' })
    rememberRemoteBotSelection(control, { key: 'bot:beta', avatar: 'mascot:B2', avatarColor: '#112233' })

    const merged = mergePanelState(
      cache,
      baseState({
        remoteBots: [remoteBot('bot:alpha', 'mascot:A1')],
        availableMascots: MASCOTS
      })
    )
    pruneRemoteBotControlState(control, merged.state.remoteBots ?? [])
    expect([...control.expanded]).toEqual(['bot:alpha'])
    expect(control.errors.has('bot:beta')).toBe(false)
    expect(control.errors.get('bot:alpha')).toBe('alpha error')
    expect(control.selectedMascots.has('bot:beta')).toBe(false)
    expect(control.selectedMascots.get('bot:alpha')).toBe('mascot:A1')
    expect(control.selectedColors.has('bot:beta')).toBe(false)

    // A merged push with no remoteBots clears all remaining Bot UI state.
    const empty = mergePanelState(cache, baseState({ remoteBots: [] }))
    pruneRemoteBotControlState(control, empty.state.remoteBots ?? [])
    expect(control.expanded.size).toBe(0)
    expect(control.errors.size).toBe(0)
    expect(control.selectedMascots.size).toBe(0)
  })

  it('shares lookupPanelAvatarUri between item rows and remote Bot previews', () => {
    const state = baseState({
      avatars: {
        'mascot:A1': PNG_URI,
        'upload:bad': 'https://example.invalid/a.png'
      },
      availableMascots: [
        ...MASCOTS,
        { id: 'BAD', key: 'mascot:BAD', dataUri: 'data:image/svg+xml;base64,AAAA' }
      ]
    })
    // state.avatars wins over the mascot catalog copy.
    expect(lookupPanelAvatarUri('mascot:A1', state)).toBe(PNG_URI)
    // An invalid state.avatars value falls back to the sanitized mascot copy.
    expect(
      lookupPanelAvatarUri('mascot:A1', {
        ...state,
        avatars: { 'mascot:A1': 'javascript:alert(1)' }
      })
    ).toBe(PNG_URI)
    expect(lookupPanelAvatarUri('mascot:B2', state)).toBe(WEBP_URI)
    expect(lookupPanelAvatarUri('mascot:BAD', state)).toBeUndefined()
    expect(lookupPanelAvatarUri('upload:bad', state)).toBeUndefined()
    expect(lookupPanelAvatarUri('__proto__', state)).toBeUndefined()
    expect(lookupPanelAvatarUri('mascot:A1', state, [])).toBe(PNG_URI)
    expect(lookupPanelAvatarUri('mascot:B2', { ...state, avatars: {} })).toBe(WEBP_URI)
    expect(
      lookupPanelAvatarUri('mascot:B2', { ...state, avatars: {}, availableMascots: [] }, [
        { id: 'B2', key: 'mascot:B2', dataUri: PNG_URI }
      ])
    ).toBe(PNG_URI)
    expect(referencedPanelAvatarKeys({ items: [item('i', { avatarKey: 'mascot:A1' })] })).toEqual([
      'mascot:A1'
    ])
  })
})
