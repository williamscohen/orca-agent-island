// Panel-side state cache for the trimmed `island.state` push payload.
//
// The worker posts a budget-trimmed state through `orca.panels.post` (the host
// caps it at 256 KiB) while `island.getState` / `island.refresh` return the
// full state through the 1 MiB request channel. This pure module keeps a
// bounded copy of the static mascot catalog and validated avatar data URIs so
// trimmed pushes render identically, and reports which non-mascot avatar keys
// still need one background `island.getState` fetch.

import {
  isAvatarKey,
  type AvailableMascot,
  type IslandStateView
} from '../types'
import { isSafePanelAvatarUri, sanitizePanelMascots } from './render'

export const PANEL_CACHED_AVATARS_LIMIT = 128
const DANGEROUS_AVATAR_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const MAX_ATTEMPTED_MISSING_SIGNATURES = 64

export interface PanelStateCache {
  /** Sanitized local mascot catalog from the latest full state. */
  availableMascots: AvailableMascot[]
  /** True once an explicit availableMascots array has been observed. */
  mascotsInitialized?: boolean
  /** Validated avatar data URIs keyed by avatarKey; Map order is the LRU order. */
  avatars: Map<string, string>
}

export interface MergedPanelState {
  state: IslandStateView
  /** Avatar keys referenced by items/remoteBots that are missing from both
   *  the cache and availableMascots when the push omitted `avatars`. Includes
   *  unresolved `mascot:*` keys while the mascot catalog is not initialized. */
  missingAvatarKeys: string[]
}

export interface MissingAvatarFetchGate {
  inFlight: boolean
  lastSignature: string | null
  /** Signatures already attempted without a full state resolving them. */
  attempted: Set<string>
}

export function createPanelStateCache(): PanelStateCache {
  return { availableMascots: [], mascotsInitialized: false, avatars: new Map() }
}

export function createMissingAvatarFetchGate(): MissingAvatarFetchGate {
  return { inFlight: false, lastSignature: null, attempted: new Set() }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCacheableAvatarKey(key: unknown): key is string {
  return isAvatarKey(key) && !DANGEROUS_AVATAR_KEYS.has(key)
}

function cloneMascot(mascot: AvailableMascot): AvailableMascot {
  return { id: mascot.id, key: mascot.key, dataUri: mascot.dataUri }
}

function cacheAvatarUri(cache: PanelStateCache, key: string, uri: string): boolean {
  if (!isCacheableAvatarKey(key) || !isSafePanelAvatarUri(uri)) return false
  cache.avatars.delete(key)
  cache.avatars.set(key, uri)
  while (cache.avatars.size > PANEL_CACHED_AVATARS_LIMIT) {
    const oldest = cache.avatars.keys().next().value
    if (oldest === undefined) break
    cache.avatars.delete(oldest)
  }
  return true
}

function touchCachedAvatar(cache: PanelStateCache, key: string): string | undefined {
  const uri = cache.avatars.get(key)
  if (!isSafePanelAvatarUri(uri)) {
    if (cache.avatars.has(key)) cache.avatars.delete(key)
    return undefined
  }
  cache.avatars.delete(key)
  cache.avatars.set(key, uri)
  return uri
}

/** Unique, sorted avatar keys actually referenced by visible items and remote
 *  Bot summaries (used to backfill trimmed pushes without reviving old keys). */
export function referencedPanelAvatarKeys(
  state: Pick<IslandStateView, 'items' | 'remoteBots'>
): string[] {
  const keys = new Set<string>()
  if (Array.isArray(state.items)) {
    for (const item of state.items) {
      if (item && isCacheableAvatarKey(item.avatarKey)) keys.add(item.avatarKey)
    }
  }
  if (Array.isArray(state.remoteBots)) {
    for (const bot of state.remoteBots) {
      if (bot && isCacheableAvatarKey(bot.effectiveAvatarKey)) keys.add(bot.effectiveAvatarKey)
    }
  }
  return [...keys].sort()
}

/**
 * Merges one incoming state (possibly a trimmed push) with the panel caches.
 * The input object and its nested maps are never mutated. The returned state:
 *   * restores cached `availableMascots` when the push omits them;
 *   * keeps only validated new `avatars` entries plus cached URIs for keys
 *     actually referenced by `items` / `remoteBots` (never unreferenced old keys);
 *   * reports missing non-mascot avatar keys when `avatars` was omitted.
 */
export function mergePanelState(
  cache: PanelStateCache,
  incoming: IslandStateView
): MergedPanelState {
  let availableMascots: AvailableMascot[] | undefined
  if (Array.isArray(incoming.availableMascots)) {
    const sanitized = sanitizePanelMascots({
      availableMascots: incoming.availableMascots
    } as IslandStateView)
    cache.availableMascots = sanitized.map(cloneMascot)
    cache.mascotsInitialized = true
    availableMascots = sanitized.map(cloneMascot)
  } else if (cache.mascotsInitialized === true || cache.availableMascots.length > 0) {
    availableMascots = cache.availableMascots.map(cloneMascot)
  }

  const rawAvatars: unknown = incoming.avatars
  const referenced = referencedPanelAvatarKeys(incoming)
  const newAvatars: Record<string, string> = {}
  if (isPlainRecord(rawAvatars)) {
    for (const key of Object.keys(rawAvatars)) {
      const uri = rawAvatars[key]
      if (isCacheableAvatarKey(key) && isSafePanelAvatarUri(uri)) newAvatars[key] = uri
    }
  }

  // Touch referenced cached entries before inserting new avatars so the LRU
  // bound does not evict a key referenced by the same state.
  const backfilled: Record<string, string> = {}
  for (const key of referenced) {
    if (Object.prototype.hasOwnProperty.call(newAvatars, key)) continue
    const cached = touchCachedAvatar(cache, key)
    if (cached) backfilled[key] = cached
  }
  for (const key of Object.keys(newAvatars)) {
    cacheAvatarUri(cache, key, newAvatars[key])
  }

  const mergedAvatars: Record<string, string> = { ...newAvatars }
  for (const key of referenced) {
    if (Object.prototype.hasOwnProperty.call(mergedAvatars, key)) continue
    if (Object.prototype.hasOwnProperty.call(backfilled, key)) mergedAvatars[key] = backfilled[key]
  }

  const missingAvatarKeys: string[] = []
  const mascotCatalogReady = availableMascots !== undefined
  if (rawAvatars === undefined || !mascotCatalogReady) {
    // `availableMascots` stays undefined only while the mascot catalog has
    // never been observed (for example the first full state failed and the
    // following push omitted it). Stage-2 trimmed pushes still carry an
    // `avatars` object with only non-catalog keys (such as `brand:*`), so the
    // unresolved `mascot:*` references must be reported even when `avatars`
    // is present; once the catalog is initialized (even as an explicit empty
    // list) it stays authoritative and mascot references are not refetched.
    // Non-mascot missing keys are only reported when `avatars` was omitted.
    const mascotKeys = new Set((availableMascots ?? []).map((mascot) => mascot.key))
    for (const key of referenced) {
      const isMascotKey = key.startsWith('mascot:')
      if (isMascotKey && mascotCatalogReady) continue
      if (!isMascotKey && rawAvatars !== undefined) continue
      if (Object.prototype.hasOwnProperty.call(mergedAvatars, key)) continue
      if (mascotKeys.has(key)) continue
      if (isSafePanelAvatarUri(cache.avatars.get(key))) continue
      missingAvatarKeys.push(key)
    }
  }

  const next: IslandStateView = { ...incoming, avatars: mergedAvatars }
  if (availableMascots !== undefined) next.availableMascots = availableMascots
  return { state: next, missingAvatarKeys }
}

export function missingAvatarSignature(keys: readonly string[]): string {
  return [...new Set(keys.filter((key) => typeof key === 'string' && key.length > 0))]
    .sort()
    .join('\n')
}

/**
 * Starts at most one background refetch per missing-key signature. Returns a
 * non-null signature only when a fetch should start; callers must call
 * `completeMissingAvatarFetch` when the request settles.
 */
export function beginMissingAvatarFetch(
  gate: MissingAvatarFetchGate,
  keys: readonly string[]
): string | null {
  if (gate.inFlight) return null
  const signature = missingAvatarSignature(keys)
  if (!signature || gate.attempted.has(signature)) return null
  gate.attempted.add(signature)
  if (gate.attempted.size > MAX_ATTEMPTED_MISSING_SIGNATURES) {
    const oldest = gate.attempted.values().next().value
    if (oldest !== undefined) gate.attempted.delete(oldest)
  }
  gate.lastSignature = signature
  gate.inFlight = true
  return signature
}

export function completeMissingAvatarFetch(gate: MissingAvatarFetchGate): void {
  gate.inFlight = false
}

/** Clears attempted signatures once a state no longer reports any missing
 *  avatar keys (for example after a full refetch resolved them). */
export function clearMissingAvatarFetchAttempts(gate: MissingAvatarFetchGate): void {
  gate.attempted.clear()
  gate.lastSignature = null
}
