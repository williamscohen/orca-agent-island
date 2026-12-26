// Pure state + payload builders for the console's remote Bot avatar picker.
// Extracted from `panel/main.ts` so click behavior, expanded-state retention
// across silent state pushes, payload construction and error reporting are
// unit-testable without a browser DOM.

import type { IslandRemoteBotAvatarInput } from '../panel-contract'
import {
  isAvatarBg,
  type AvailableMascot,
  type IslandActionResult,
  type RemoteBotSummary
} from '../types'
import { t } from '../i18n'
import type { UiLanguage } from '../types'
import { REMOTE_BOT_MASCOT_KEY_PATTERN, sanitizePanelMascots } from './render'

export interface RemoteBotControlState {
  /** Remote Bot keys whose inline picker is currently open. */
  expanded: Set<string>
  /** Last locally chosen mascot per remote Bot key. */
  selectedMascots: Map<string, string>
  /** Last locally chosen background colour per remote Bot key. */
  selectedColors: Map<string, string>
  /** Readable per-Bot error from the most recent failed request. */
  errors: Map<string, string>
}

export function createRemoteBotControlState(): RemoteBotControlState {
  return {
    expanded: new Set(),
    selectedMascots: new Map(),
    selectedColors: new Map(),
    errors: new Map()
  }
}

/** Toggles one inline picker and returns its new expanded state. */
export function toggleRemoteBotPicker(state: RemoteBotControlState, key: string): boolean {
  if (!key) return false
  if (state.expanded.has(key)) {
    state.expanded.delete(key)
    return false
  }
  state.expanded.add(key)
  return true
}

export function isRemoteBotPickerExpanded(
  state: RemoteBotControlState,
  key: string
): boolean {
  return state.expanded.has(key)
}

/** Collapses pickers and drops selection/error state for keys that no longer
 *  exist; live keys stay open and keep their local state. */
export function pruneRemoteBotControlState(
  state: RemoteBotControlState,
  bots: readonly Pick<RemoteBotSummary, 'key'>[]
): void {
  const live = new Set(bots.map((bot) => bot.key))
  for (const key of [...state.expanded]) {
    if (!live.has(key)) state.expanded.delete(key)
  }
  for (const key of [...state.errors.keys()]) {
    if (!live.has(key)) state.errors.delete(key)
  }
  for (const key of [...state.selectedMascots.keys()]) {
    if (!live.has(key)) state.selectedMascots.delete(key)
  }
  for (const key of [...state.selectedColors.keys()]) {
    if (!live.has(key)) state.selectedColors.delete(key)
  }
}

function validMascotKey(key: unknown): key is string {
  return typeof key === 'string' && REMOTE_BOT_MASCOT_KEY_PATTERN.test(key)
}

function usableMascots(
  state: { availableMascots?: AvailableMascot[] } | null | undefined
): AvailableMascot[] {
  return sanitizePanelMascots((state ?? {}) as Parameters<typeof sanitizePanelMascots>[0])
}

/**
 * Picks the mascot sent with a background-colour click: the locally selected
 * mascot, else the Bot's effective mascot, else the first locally available
 * mascot. Returns null when there is nothing safe to send.
 */
export function resolveMascotForColorClick(
  control: RemoteBotControlState,
  bot: RemoteBotSummary,
  state: { availableMascots?: AvailableMascot[] } | null | undefined
): string | null {
  const mascots = usableMascots(state)
  const availableKeys = new Set(mascots.map((mascot) => mascot.key))
  const selected = control.selectedMascots.get(bot.key)
  if (validMascotKey(selected) && availableKeys.has(selected)) return selected
  if (validMascotKey(bot.effectiveAvatarKey)) return bot.effectiveAvatarKey
  const first = mascots.find((mascot) => validMascotKey(mascot.key))
  return first ? first.key : null
}

/** Background colour preserved when only switching the mascot. */
export function currentColorForBot(
  control: RemoteBotControlState,
  bot: RemoteBotSummary
): string | null {
  const selected = control.selectedColors.get(bot.key)
  if (isAvatarBg(selected)) return selected
  if (bot.hasOverride && isAvatarBg(bot.effectiveAvatarBg)) return bot.effectiveAvatarBg
  if (bot.effectiveAvatarKey && isAvatarBg(bot.effectiveAvatarBg)) return bot.effectiveAvatarBg
  return null
}

/** Payload for a mascot click; preserves an existing override/auto colour. */
export function buildMascotSetInput(
  control: RemoteBotControlState,
  bot: RemoteBotSummary,
  mascotKey: string
): IslandRemoteBotAvatarInput | null {
  if (!bot.key || !validMascotKey(mascotKey)) return null
  const input: IslandRemoteBotAvatarInput = { key: bot.key, avatar: mascotKey }
  const color = currentColorForBot(control, bot)
  if (color) input.avatarColor = color
  return input
}

/** Payload for a colour-swatch click; always carries a valid mascot. */
export function buildColorSetInput(
  control: RemoteBotControlState,
  bot: RemoteBotSummary,
  state: { availableMascots?: AvailableMascot[] } | null | undefined,
  color: string
): IslandRemoteBotAvatarInput | null {
  if (!bot.key || !isAvatarBg(color)) return null
  const mascotKey = resolveMascotForColorClick(control, bot, state)
  if (!mascotKey) return null
  return { key: bot.key, avatar: mascotKey, avatarColor: color }
}

/** Payload for "恢复自动": `avatar: null` removes the stored override. */
export function buildResetInput(key: string): IslandRemoteBotAvatarInput | null {
  if (!key) return null
  return { key, avatar: null }
}

export function rememberRemoteBotSelection(
  control: RemoteBotControlState,
  input: IslandRemoteBotAvatarInput
): void {
  if (!input || typeof input.key !== 'string' || input.key === '') return
  if (input.avatar === null) {
    control.selectedMascots.delete(input.key)
    control.selectedColors.delete(input.key)
    return
  }
  if (validMascotKey(input.avatar)) {
    control.selectedMascots.set(input.key, input.avatar)
  }
  if (isAvatarBg(input.avatarColor)) {
    control.selectedColors.set(input.key, input.avatarColor)
  }
}

/** Applies one action result to the per-Bot error state. */
export function applyRemoteBotAvatarOutcome(
  control: RemoteBotControlState,
  key: string,
  result: IslandActionResult | null | undefined,
  fallbackError: string
): void {
  if (!key) return
  if (result && result.ok === true) {
    control.errors.delete(key)
    return
  }
  const fromResult =
    result && typeof result.error === 'string' && result.error.trim() ? result.error.trim() : ''
  control.errors.set(key, fromResult || fallbackError)
}

export function recordRemoteBotAvatarError(
  control: RemoteBotControlState,
  key: string,
  message: string,
  language: UiLanguage = 'zh-CN'
): void {
  if (!key) return
  const text = message.trim() || t(language, 'remoteBots.errorFallback')
  control.errors.set(key, text)
}

export function remoteBotExpandedSet(control: RemoteBotControlState): ReadonlySet<string> {
  return control.expanded
}

export function remoteBotErrorsRecord(
  control: RemoteBotControlState
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [key, value] of control.errors) {
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    out[key] = value
  }
  return out
}

export function remoteBotSelectedMascotsRecord(
  control: RemoteBotControlState
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [key, value] of control.selectedMascots) {
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    out[key] = value
  }
  return out
}
