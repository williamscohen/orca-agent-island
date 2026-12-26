// Pure state-adoption routing for the panel's single state write point:
// validate an incoming full/trimmed `island.state`, merge it with the panel
// caches, prune remote-Bot picker state to the live Bot list and clear the
// missing-avatar fetch attempts once nothing is missing. Kept DOM-free so the
// `adoptState` wiring is unit-testable without a browser shell.

import type { IslandStateView } from '../types'
import {
  pruneRemoteBotControlState,
  type RemoteBotControlState
} from './remote-bot-control'
import {
  clearMissingAvatarFetchAttempts,
  mergePanelState,
  type MissingAvatarFetchGate,
  type PanelStateCache
} from './state-cache'

export interface PanelStateAdoptionDeps {
  cache: PanelStateCache
  gate: MissingAvatarFetchGate
  /** Single panel state write point (`current` + `commitPanelState`). */
  setCurrentState(next: IslandStateView): void
  /** Starts the gated background `island.getState` refetch. */
  requestMissingAvatars(keys: readonly string[]): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Shape guard for incoming panel states. */
export function hasPanelStateShape(value: unknown): value is IslandStateView {
  return (
    isRecord(value) &&
    Array.isArray(value.items) &&
    isRecord(value.settings) &&
    isRecord(value.helper) &&
    isRecord(value.counts) &&
    isRecord(value.botMonitor)
  )
}

/** Prunes remote-Bot picker/selection/error state to the live Bot list and
 *  returns the state for the caller's single write point. */
export function commitPanelState(
  remoteBotControl: RemoteBotControlState,
  next: IslandStateView
): IslandStateView {
  pruneRemoteBotControlState(remoteBotControl, next.remoteBots ?? [])
  return next
}

/**
 * Validates and adopts one incoming full/trimmed state:
 *   1. rejects payloads missing required top-level objects/arrays;
 *   2. merges the payload with the panel state cache (restores mascots and
 *      referenced avatars, reports missing avatar keys);
 *   3. calls `setCurrentState` with the merged state (the panel's write point
 *      prunes remote-Bot picker state through `commitPanelState`);
 *   4. clears attempted missing-avatar signatures when nothing is missing;
 *   5. asks the caller to start the gated background refetch.
 * Returns the adopted state, or null when the payload is invalid.
 */
export function adoptPanelState(
  deps: PanelStateAdoptionDeps,
  value: unknown
): IslandStateView | null {
  if (!hasPanelStateShape(value)) return null
  const merged = mergePanelState(deps.cache, value)
  deps.setCurrentState(merged.state)
  if (merged.missingAvatarKeys.length === 0) {
    clearMissingAvatarFetchAttempts(deps.gate)
  }
  deps.requestMissingAvatars(merged.missingAvatarKeys)
  return merged.state
}
