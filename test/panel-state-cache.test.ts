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
import { adoptPanelState, commitPanelState, hasPanelStateShape } from '../src/panel/state-adopt'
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
const PNG_ALT_URI = 'data:image/png;base64,iVBORw0KGgoAAAAB'
const WEBP_URI = 'data:image/webp;base64,UklGRhAAAABXRUJQ'
const MASCOTS: AvailableMascot[] = [
  { id: 'A1', key: 'mascot:A1', dataUri: PNG_URI },
  { id: 'B2', key: 'mascot:B2', dataUri: WEBP_URI },
  { id: 'C3', key: 'mascot:C3', dataUri: PNG_ALT_URI }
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
    // Distinct URIs prove mascot:C3 resolves through the restored catalog
    // rather than accidentally reusing the cached mascot:A1 bytes.
    expect(lookupPanelAvatarUri('mascot:C3', absorbed.state)).toBe(PNG_ALT_URI)
    expect(lookupPanelAvatarUri('mascot:C3', absorbed.state)).not.toBe(PNG_URI)
    const html = renderView(absorbed.state, { now: 1000 })
    expect(html).toContain(`src="${PNG_ALT_URI}"`)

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

  it('reports missing non-mascot and unresolved mascot keys only when avatars are omitted and gates one refetch per signature', () => {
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
    // The mascot catalog was never initialized, so the unresolved mascot:A1
    // reference is reported alongside the missing non-mascot keys.
    expect(omitted.missingAvatarKeys).toEqual(['brand:claude', 'mascot:A1', 'upload:missing-a'])
    expect(omitted.state.avatars).toEqual({})
    expect(omitted.state.availableMascots).toBeUndefined()

    const gate = createMissingAvatarFetchGate()
    let requests = 0
    const attempt = (keys: readonly string[]): string | null => {
      const signature = beginMissingAvatarFetch(gate, keys)
      if (signature !== null) requests += 1
      return signature
    }
    expect(attempt(omitted.missingAvatarKeys)).toBe('brand:claude\nmascot:A1\nupload:missing-a')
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
    expect(attempt(omitted.missingAvatarKeys)).toBe('brand:claude\nmascot:A1\nupload:missing-a')
    expect(requests).toBe(3)
    completeMissingAvatarFetch(gate)
    clearMissingAvatarFetchAttempts(gate)

    // An explicit (even empty) avatars map never reports missing non-mascot
    // keys; while the mascot catalog is still uninitialized, only unresolved
    // mascot:* references remain reportable (Stage-2 trimmed pushes).
    expect(
      mergePanelState(cache, baseState({ items, remoteBots: bots, avatars: {} })).missingAvatarKeys
    ).toEqual(['mascot:A1'])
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
      // The catalog copy for mascot:A1 deliberately differs from state.avatars
      // so precedence and fallback can never pass through identical URIs.
      availableMascots: [
        { id: 'A1', key: 'mascot:A1', dataUri: PNG_ALT_URI },
        { id: 'B2', key: 'mascot:B2', dataUri: WEBP_URI },
        { id: 'BAD', key: 'mascot:BAD', dataUri: 'data:image/svg+xml;base64,AAAA' }
      ]
    })
    // state.avatars wins over the mascot catalog copy.
    expect(lookupPanelAvatarUri('mascot:A1', state)).toBe(PNG_URI)
    expect(PNG_URI).not.toBe(PNG_ALT_URI)
    // An invalid state.avatars value falls back to the sanitized mascot copy.
    expect(
      lookupPanelAvatarUri('mascot:A1', {
        ...state,
        avatars: { 'mascot:A1': 'javascript:alert(1)' }
      })
    ).toBe(PNG_ALT_URI)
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
    // Explicit mascot list override: catalog B2 (WEBP) is replaced by PNG_URI,
    // a different URI, proving the override list is actually consulted.
    expect(
      lookupPanelAvatarUri('mascot:B2', { ...state, avatars: {} }, [
        { id: 'B2', key: 'mascot:B2', dataUri: PNG_ALT_URI }
      ])
    ).toBe(PNG_ALT_URI)
    expect(referencedPanelAvatarKeys({ items: [item('i', { avatarKey: 'mascot:A1' })] })).toEqual([
      'mascot:A1'
    ])
  })

  it('reports unresolved mascot keys while the catalog is uninitialized and gates one refetch', () => {
    const cache = createPanelStateCache()
    const push = baseState({
      items: [item('item-a', { avatarKey: 'mascot:A1' })],
      remoteBots: [remoteBot('bot:alpha', 'mascot:B2')]
    })
    const first = mergePanelState(cache, push)
    expect(cache.mascotsInitialized).toBe(false)
    expect(first.missingAvatarKeys).toEqual(['mascot:A1', 'mascot:B2'])
    expect(first.state.availableMascots).toBeUndefined()

    const gate = createMissingAvatarFetchGate()
    let requests = 0
    const attempt = (keys: readonly string[]): string | null => {
      const signature = beginMissingAvatarFetch(gate, keys)
      if (signature !== null) requests += 1
      return signature
    }
    expect(attempt(first.missingAvatarKeys)).toBe('mascot:A1\nmascot:B2')
    // Concurrent and repeated pushes with the same signature never refetch.
    expect(attempt(first.missingAvatarKeys)).toBeNull()
    expect(attempt(mergePanelState(cache, push).missingAvatarKeys)).toBeNull()
    expect(requests).toBe(1)
    completeMissingAvatarFetch(gate)
    expect(attempt(mergePanelState(cache, push).missingAvatarKeys)).toBeNull()
    expect(requests).toBe(1)

    // A mascot avatar URI already present in the push or the avatar cache
    // resolves the reference without a refetch.
    const resolved = mergePanelState(
      cache,
      baseState({
        items: [item('item-a', { avatarKey: 'mascot:A1' })],
        remoteBots: [remoteBot('bot:alpha', 'mascot:B2')],
        avatars: { 'mascot:A1': PNG_URI, 'mascot:B2': WEBP_URI }
      })
    )
    expect(resolved.missingAvatarKeys).toEqual([])
    expect(resolved.state.avatars).toEqual({ 'mascot:A1': PNG_URI, 'mascot:B2': WEBP_URI })
  })

  it('reports unresolved mascot keys on Stage-2 pushes before the catalog is initialized', () => {
    const cache = createPanelStateCache()
    expect(cache.mascotsInitialized).toBe(false)
    // Normal Stage-2 trimmed push: availableMascots is omitted while avatars
    // remains an object with only non-catalog keys such as brand:*.
    const stage2Push = baseState({
      items: [
        item('item-brand', { avatarKey: 'brand:claude' }),
        item('item-b1', { avatarKey: 'mascot:B1' }),
        item('item-upload', { avatarKey: 'upload:missing' })
      ],
      avatars: { 'brand:claude': PNG_URI }
    })
    const first = mergePanelState(cache, stage2Push)
    expect(cache.mascotsInitialized).toBe(false)
    expect(first.state.availableMascots).toBeUndefined()
    expect(first.state.avatars).toEqual({ 'brand:claude': PNG_URI })
    // Only the unresolved mascot key is reported; the missing non-mascot key
    // is not because this push carried an explicit avatars object.
    expect(first.missingAvatarKeys).toEqual(['mascot:B1'])
    const gate = createMissingAvatarFetchGate()
    expect(beginMissingAvatarFetch(gate, first.missingAvatarKeys)).toBe('mascot:B1')
    completeMissingAvatarFetch(gate)

    // A full getState initializes the mascot catalog; the same Stage-2 push
    // then reports no missing keys and triggers no refetch.
    const full = mergePanelState(
      cache,
      baseState({
        availableMascots: [...MASCOTS, { id: 'B1', key: 'mascot:B1', dataUri: PNG_ALT_URI }],
        avatars: { 'brand:claude': PNG_URI, 'mascot:B1': PNG_ALT_URI }
      })
    )
    expect(cache.mascotsInitialized).toBe(true)
    expect(full.missingAvatarKeys).toEqual([])
    const second = mergePanelState(cache, stage2Push)
    expect(second.missingAvatarKeys).toEqual([])
    expect(second.state.availableMascots?.map((mascot) => mascot.key)).toContain('mascot:B1')
    expect(beginMissingAvatarFetch(gate, second.missingAvatarKeys)).toBeNull()

    // An explicit empty catalog is also authoritative for Stage-2 pushes.
    const emptyCatalog = createPanelStateCache()
    mergePanelState(emptyCatalog, baseState({ availableMascots: [] }))
    expect(emptyCatalog.mascotsInitialized).toBe(true)
    expect(mergePanelState(emptyCatalog, stage2Push).missingAvatarKeys).toEqual([])
  })

  it('stays authoritative once the mascot catalog is initialized (even explicitly empty)', () => {
    const populated = createPanelStateCache()
    mergePanelState(populated, baseState({ availableMascots: MASCOTS }))
    expect(populated.mascotsInitialized).toBe(true)
    const push = baseState({
      items: [item('item-a', { avatarKey: 'mascot:A1' }), item('item-b', { avatarKey: 'mascot:Z9' })]
    })
    expect(mergePanelState(populated, push).missingAvatarKeys).toEqual([])
    // Restored catalog still resolves known mascots and keeps unknown ones
    // unresolved without triggering a refetch.
    expect(lookupPanelAvatarUri('mascot:A1', mergePanelState(populated, push).state)).toBe(PNG_URI)
    expect(lookupPanelAvatarUri('mascot:Z9', mergePanelState(populated, push).state)).toBeUndefined()

    const explicitEmpty = createPanelStateCache()
    mergePanelState(explicitEmpty, baseState({ availableMascots: [] }))
    expect(explicitEmpty.mascotsInitialized).toBe(true)
    expect(mergePanelState(explicitEmpty, push).missingAvatarKeys).toEqual([])

    // Non-mascot missing keys are still reported alongside nothing else.
    expect(
      mergePanelState(explicitEmpty, baseState({ items: [item('x', { avatarKey: 'upload:u1' })] }))
        .missingAvatarKeys
    ).toEqual(['upload:u1'])
  })

  it('bounds attempted missing-avatar signatures at 64 with in-flight protection', () => {
    const gate = createMissingAvatarFetchGate()
    for (let i = 0; i < 64; i += 1) {
      expect(beginMissingAvatarFetch(gate, [`upload:${i}`]), `attempt ${i}`).toBe(`upload:${i}`)
      completeMissingAvatarFetch(gate)
    }
    for (let i = 0; i < 64; i += 1) {
      expect(beginMissingAvatarFetch(gate, [`upload:${i}`]), `repeat ${i}`).toBeNull()
    }
    // The 65th distinct signature evicts the oldest attempt record.
    expect(beginMissingAvatarFetch(gate, ['upload:64'])).toBe('upload:64')
    // In-flight protection blocks concurrent requests, even for new keys.
    expect(beginMissingAvatarFetch(gate, ['upload:65'])).toBeNull()
    expect(beginMissingAvatarFetch(gate, ['upload:0'])).toBeNull()
    completeMissingAvatarFetch(gate)
    // The evicted oldest signature can be attempted again; adding it evicts
    // the next oldest, while the newest signature remains remembered.
    expect(beginMissingAvatarFetch(gate, ['upload:0'])).toBe('upload:0')
    completeMissingAvatarFetch(gate)
    expect(beginMissingAvatarFetch(gate, ['upload:1'])).toBe('upload:1')
    completeMissingAvatarFetch(gate)
    expect(beginMissingAvatarFetch(gate, ['upload:64'])).toBeNull()
    expect(beginMissingAvatarFetch(gate, ['upload:63'])).toBeNull()
  })

  it('wires adoptPanelState through commitPanelState pruning and missing-avatar attempt clearing', () => {
    const cache = createPanelStateCache()
    const gate = createMissingAvatarFetchGate()
    const control = createRemoteBotControlState()
    let current: IslandStateView | null = null
    const missingRequests: string[][] = []
    const deps = {
      cache,
      gate,
      setCurrentState: (next: IslandStateView): void => {
        current = commitPanelState(control, next)
      },
      requestMissingAvatars: (keys: readonly string[]): void => {
        missingRequests.push([...keys])
      }
    }

    expect(hasPanelStateShape(null)).toBe(false)
    expect(hasPanelStateShape({})).toBe(false)
    expect(hasPanelStateShape(baseState())).toBe(true)
    expect(adoptPanelState(deps, { items: [] })).toBeNull()
    expect(current).toBeNull()

    // Seed remote-Bot picker state and stale missing-avatar attempts.
    toggleRemoteBotPicker(control, 'bot:alpha')
    toggleRemoteBotPicker(control, 'bot:beta')
    recordRemoteBotAvatarError(control, 'bot:beta', 'beta error')
    rememberRemoteBotSelection(control, { key: 'bot:beta', avatar: 'mascot:B2' })
    recordRemoteBotAvatarError(control, 'bot:alpha', 'alpha error')
    rememberRemoteBotSelection(control, { key: 'bot:alpha', avatar: 'mascot:A1' })
    expect(beginMissingAvatarFetch(gate, ['upload:stale'])).toBe('upload:stale')
    completeMissingAvatarFetch(gate)

    const full = baseState({
      remoteBots: [remoteBot('bot:alpha', 'mascot:A1')],
      availableMascots: MASCOTS
    })
    const adopted = adoptPanelState(deps, full)
    expect(adopted).not.toBeNull()
    expect(current).toEqual(adopted)
    // Remote-Bot picker state is pruned to the live Bot list by the write point.
    expect([...control.expanded]).toEqual(['bot:alpha'])
    expect(control.errors.has('bot:beta')).toBe(false)
    expect(control.errors.get('bot:alpha')).toBe('alpha error')
    expect(control.selectedMascots.has('bot:beta')).toBe(false)
    expect(control.selectedMascots.get('bot:alpha')).toBe('mascot:A1')
    // Nothing is missing: stale attempt signatures are cleared and an empty
    // request list is handed to the gated refetch helper.
    expect([...gate.attempted]).toEqual([])
    expect(gate.lastSignature).toBeNull()
    expect(missingRequests).toEqual([[]])

    // A trimmed push with a missing upload avatar reports the key and does NOT
    // clear the attempted signature; a resolved push clears it again.
    const trimmed = baseState({
      remoteBots: [remoteBot('bot:alpha', 'mascot:A1')],
      items: [item('item-a', { avatarKey: 'upload:missing' })]
    })
    const trimmedState = adoptPanelState(deps, trimmed)
    expect(trimmedState).not.toBeNull()
    expect(missingRequests.at(-1)).toEqual(['upload:missing'])
    expect(beginMissingAvatarFetch(gate, ['upload:missing'])).toBe('upload:missing')
    completeMissingAvatarFetch(gate)
    adoptPanelState(deps, trimmed)
    expect(missingRequests.at(-1)).toEqual(['upload:missing'])
    expect([...gate.attempted]).toEqual(['upload:missing'])

    const resolved = baseState({
      remoteBots: [remoteBot('bot:alpha', 'mascot:A1')],
      items: [item('item-a', { avatarKey: 'upload:missing' })],
      avatars: { 'upload:missing': WEBP_URI }
    })
    const resolvedState = adoptPanelState(deps, resolved)
    expect(resolvedState?.avatars).toEqual({ 'upload:missing': WEBP_URI })
    expect(missingRequests.at(-1)).toEqual([])
    expect([...gate.attempted]).toEqual([])

    // Uninitialized mascot catalog pushes pass unresolved mascot keys through
    // the same missing-avatar channel.
    const freshCache = createPanelStateCache()
    const freshGate = createMissingAvatarFetchGate()
    let freshCurrent: IslandStateView | null = null
    const freshRequests: string[][] = []
    const freshAdopted = adoptPanelState(
      {
        cache: freshCache,
        gate: freshGate,
        setCurrentState: (next) => {
          freshCurrent = commitPanelState(createRemoteBotControlState(), next)
        },
        requestMissingAvatars: (keys) => {
          freshRequests.push([...keys])
        }
      },
      baseState({ items: [item('item-a', { avatarKey: 'mascot:A1' })] })
    )
    expect(freshAdopted).not.toBeNull()
    expect(freshCurrent).toEqual(freshAdopted)
    expect(freshRequests).toEqual([['mascot:A1']])
    expect(beginMissingAvatarFetch(freshGate, ['mascot:A1'])).toBe('mascot:A1')
    completeMissingAvatarFetch(freshGate)
  })
})
