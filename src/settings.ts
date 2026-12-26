// Pure helpers for the plugin's own settings (`contributes.settings`).
// The host validates declared settings too, but the worker and the panel
// both defend against stale or hand-edited values with the same rules.

import {
  CAPSULE_HISTORY_WINDOWS,
  DEFAULT_CAPSULE_HISTORY_WINDOW,
  DEFAULT_ISLAND_SCALE,
  DEFAULT_SORT_MODE,
  DEFAULT_UI_LANGUAGE,
  DOCK_EDGES,
  MAX_HELPER_PATH_LENGTH,
  MAX_ISLAND_SCALE,
  MIN_ISLAND_SCALE,
  SORT_MODES,
  VISIBILITY_MODES,
  isUiLanguage,
  type CapsuleHistoryWindow,
  type DockEdge,
  type IslandSettings,
  type SortMode,
  type UiLanguage,
  type VisibilityMode
} from './types'
import { t } from './i18n'

export { isUiLanguage }

export const SETTING_KEYS = [
  'visibility',
  'dockEdge',
  'enableBotMonitor',
  'enableRemoteMonitor',
  'enableNotifications',
  'helperBinaryPath',
  'islandScale',
  'sortMode',
  'capsuleHistoryWindow',
  'language'
] as const

export type SettingKey = (typeof SETTING_KEYS)[number]

export const DEFAULT_SETTINGS: IslandSettings = {
  visibility: 'when-minimized',
  dockEdge: 'right',
  enableBotMonitor: true,
  enableRemoteMonitor: true,
  enableNotifications: false,
  helperBinaryPath: '',
  islandScale: DEFAULT_ISLAND_SCALE,
  sortMode: DEFAULT_SORT_MODE,
  capsuleHistoryWindow: DEFAULT_CAPSULE_HISTORY_WINDOW,
  language: DEFAULT_UI_LANGUAGE
}

export function isVisibilityMode(value: unknown): value is VisibilityMode {
  return typeof value === 'string' && (VISIBILITY_MODES as readonly string[]).includes(value)
}

export function isDockEdge(value: unknown): value is DockEdge {
  return typeof value === 'string' && (DOCK_EDGES as readonly string[]).includes(value)
}

export function isSortMode(value: unknown): value is SortMode {
  return typeof value === 'string' && (SORT_MODES as readonly string[]).includes(value)
}

export function isCapsuleHistoryWindow(value: unknown): value is CapsuleHistoryWindow {
  return (
    typeof value === 'string' && (CAPSULE_HISTORY_WINDOWS as readonly string[]).includes(value)
  )
}

/** Rounds a floating-island scale to two decimals. */
export function roundIslandScale(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : DEFAULT_ISLAND_SCALE
}

/** True for a finite number in the supported 0.6..1.3 display-scale range. */
export function isIslandScale(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= MIN_ISLAND_SCALE &&
    value <= MAX_ISLAND_SCALE
  )
}

/** Normalizes a stored path/string: trimmed, no control characters, capped. */
export function normalizeHelperPath(value: unknown): string {
  if (typeof value !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return cleaned.length > MAX_HELPER_PATH_LENGTH
    ? cleaned.slice(0, MAX_HELPER_PATH_LENGTH)
    : cleaned
}

/** Reads a settings record from the host, falling back to defaults for
 *  anything missing or of the wrong shape. Never throws. */
export function parseSettings(raw: unknown): IslandSettings {
  const record =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  return {
    visibility: isVisibilityMode(record.visibility)
      ? record.visibility
      : DEFAULT_SETTINGS.visibility,
    dockEdge: isDockEdge(record.dockEdge) ? record.dockEdge : DEFAULT_SETTINGS.dockEdge,
    enableBotMonitor:
      typeof record.enableBotMonitor === 'boolean'
        ? record.enableBotMonitor
        : DEFAULT_SETTINGS.enableBotMonitor,
    enableRemoteMonitor:
      typeof record.enableRemoteMonitor === 'boolean'
        ? record.enableRemoteMonitor
        : DEFAULT_SETTINGS.enableRemoteMonitor,
    enableNotifications:
      typeof record.enableNotifications === 'boolean'
        ? record.enableNotifications
        : DEFAULT_SETTINGS.enableNotifications,
    helperBinaryPath: normalizeHelperPath(record.helperBinaryPath),
    islandScale: isIslandScale(record.islandScale)
      ? roundIslandScale(record.islandScale)
      : DEFAULT_SETTINGS.islandScale,
    sortMode: isSortMode(record.sortMode) ? record.sortMode : DEFAULT_SETTINGS.sortMode,
    capsuleHistoryWindow: isCapsuleHistoryWindow(record.capsuleHistoryWindow)
      ? record.capsuleHistoryWindow
      : DEFAULT_SETTINGS.capsuleHistoryWindow,
    language: isUiLanguage(record.language) ? record.language : DEFAULT_SETTINGS.language
  }
}

export type SettingsPatchResult =
  | { ok: true; patch: Partial<IslandSettings> }
  | { ok: false; error: string }

/** Validates a patch coming from the panel. Unknown keys are refused so a
 *  typo cannot silently do nothing; at least one known key must be present.
 *  Error messages use the current UI language (default zh-CN). */
export function validateSettingsPatch(
  input: unknown,
  language: UiLanguage = 'zh-CN'
): SettingsPatchResult {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: t(language, 'settingsError.invalid') }
  }
  const record = input as Record<string, unknown>
  const patch: Partial<IslandSettings> = {}
  let count = 0
  for (const key of Object.keys(record)) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) {
      return { ok: false, error: t(language, 'settingsError.unknown', { key }) }
    }
    const value = record[key]
    if (value === undefined) continue
    switch (key as SettingKey) {
      case 'visibility':
        if (!isVisibilityMode(value)) {
          return { ok: false, error: t(language, 'settingsError.visibility') }
        }
        patch.visibility = value
        count++
        break
      case 'dockEdge':
        if (!isDockEdge(value)) {
          return { ok: false, error: t(language, 'settingsError.dockEdge') }
        }
        patch.dockEdge = value
        count++
        break
      case 'enableBotMonitor':
      case 'enableRemoteMonitor':
      case 'enableNotifications':
        if (typeof value !== 'boolean') {
          return { ok: false, error: t(language, 'settingsError.boolean', { key }) }
        }
        if (key === 'enableBotMonitor') patch.enableBotMonitor = value
        else if (key === 'enableRemoteMonitor') patch.enableRemoteMonitor = value
        else patch.enableNotifications = value
        count++
        break
      case 'helperBinaryPath': {
        if (typeof value !== 'string') {
          return { ok: false, error: t(language, 'settingsError.pathString') }
        }
        if (value.length > MAX_HELPER_PATH_LENGTH * 2) {
          return { ok: false, error: t(language, 'settingsError.pathTooLong') }
        }
        patch.helperBinaryPath = normalizeHelperPath(value)
        count++
        break
      }
      case 'islandScale':
        if (!isIslandScale(value)) {
          return { ok: false, error: t(language, 'settingsError.scale') }
        }
        patch.islandScale = roundIslandScale(value)
        count++
        break
      case 'sortMode':
        if (!isSortMode(value)) {
          return { ok: false, error: t(language, 'settingsError.sortMode') }
        }
        patch.sortMode = value
        count++
        break
      case 'capsuleHistoryWindow':
        if (!isCapsuleHistoryWindow(value)) {
          return { ok: false, error: t(language, 'settingsError.capsuleHistoryWindow') }
        }
        patch.capsuleHistoryWindow = value
        count++
        break
      case 'language':
        if (!isUiLanguage(value)) {
          return { ok: false, error: t(language, 'settingsError.language') }
        }
        patch.language = value
        count++
        break
    }
  }
  if (count === 0) return { ok: false, error: t(language, 'settingsError.empty') }
  return { ok: true, patch }
}

export function applySettingsPatch(
  current: IslandSettings,
  patch: Partial<IslandSettings>
): IslandSettings {
  return {
    visibility: patch.visibility ?? current.visibility,
    dockEdge: patch.dockEdge ?? current.dockEdge,
    enableBotMonitor: patch.enableBotMonitor ?? current.enableBotMonitor,
    enableRemoteMonitor: patch.enableRemoteMonitor ?? current.enableRemoteMonitor,
    enableNotifications: patch.enableNotifications ?? current.enableNotifications,
    helperBinaryPath:
      patch.helperBinaryPath !== undefined
        ? normalizeHelperPath(patch.helperBinaryPath)
        : current.helperBinaryPath,
    islandScale:
      patch.islandScale !== undefined && isIslandScale(patch.islandScale)
        ? roundIslandScale(patch.islandScale)
        : current.islandScale,
    sortMode: patch.sortMode !== undefined && isSortMode(patch.sortMode) ? patch.sortMode : current.sortMode,
    capsuleHistoryWindow:
      patch.capsuleHistoryWindow !== undefined && isCapsuleHistoryWindow(patch.capsuleHistoryWindow)
        ? patch.capsuleHistoryWindow
        : current.capsuleHistoryWindow,
    language:
      patch.language !== undefined && isUiLanguage(patch.language)
        ? patch.language
        : current.language
  }
}

export function settingsEqual(a: IslandSettings, b: IslandSettings): boolean {
  return (
    a.visibility === b.visibility &&
    a.dockEdge === b.dockEdge &&
    a.enableBotMonitor === b.enableBotMonitor &&
    a.enableRemoteMonitor === b.enableRemoteMonitor &&
    a.enableNotifications === b.enableNotifications &&
    a.helperBinaryPath === b.helperBinaryPath &&
    a.islandScale === b.islandScale &&
    a.sortMode === b.sortMode &&
    a.capsuleHistoryWindow === b.capsuleHistoryWindow &&
    a.language === b.language
  )
}
