// Pure helpers for the plugin's own settings (`contributes.settings`).
// The host validates declared settings too, but the worker and the panel
// both defend against stale or hand-edited values with the same rules.

import {
  DOCK_EDGES,
  MAX_HELPER_PATH_LENGTH,
  VISIBILITY_MODES,
  type DockEdge,
  type IslandSettings,
  type VisibilityMode
} from './types'

export const SETTING_KEYS = [
  'visibility',
  'dockEdge',
  'enableBotMonitor',
  'enableNotifications',
  'helperBinaryPath'
] as const

export type SettingKey = (typeof SETTING_KEYS)[number]

export const DEFAULT_SETTINGS: IslandSettings = {
  visibility: 'when-minimized',
  dockEdge: 'right',
  enableBotMonitor: true,
  enableNotifications: true,
  helperBinaryPath: ''
}

export function isVisibilityMode(value: unknown): value is VisibilityMode {
  return typeof value === 'string' && (VISIBILITY_MODES as readonly string[]).includes(value)
}

export function isDockEdge(value: unknown): value is DockEdge {
  return typeof value === 'string' && (DOCK_EDGES as readonly string[]).includes(value)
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
    enableNotifications:
      typeof record.enableNotifications === 'boolean'
        ? record.enableNotifications
        : DEFAULT_SETTINGS.enableNotifications,
    helperBinaryPath: normalizeHelperPath(record.helperBinaryPath)
  }
}

export type SettingsPatchResult =
  | { ok: true; patch: Partial<IslandSettings> }
  | { ok: false; error: string }

/** Validates a patch coming from the panel. Unknown keys are refused so a
 *  typo cannot silently do nothing; at least one known key must be present. */
export function validateSettingsPatch(input: unknown): SettingsPatchResult {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '设置参数格式无效。' }
  }
  const record = input as Record<string, unknown>
  const patch: Partial<IslandSettings> = {}
  let count = 0
  for (const key of Object.keys(record)) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) {
      return { ok: false, error: `未知的设置项：${key}` }
    }
    const value = record[key]
    if (value === undefined) continue
    switch (key as SettingKey) {
      case 'visibility':
        if (!isVisibilityMode(value)) {
          return { ok: false, error: '显示时机只能是 when-minimized、when-unfocused 或 always。' }
        }
        patch.visibility = value
        count++
        break
      case 'dockEdge':
        if (!isDockEdge(value)) {
          return { ok: false, error: '停靠边缘只能是 left、right 或 top。' }
        }
        patch.dockEdge = value
        count++
        break
      case 'enableBotMonitor':
      case 'enableNotifications':
        if (typeof value !== 'boolean') {
          return { ok: false, error: `${key} 必须是布尔值。` }
        }
        if (key === 'enableBotMonitor') patch.enableBotMonitor = value
        else patch.enableNotifications = value
        count++
        break
      case 'helperBinaryPath': {
        if (typeof value !== 'string') {
          return { ok: false, error: 'helperBinaryPath 必须是字符串。' }
        }
        if (value.length > MAX_HELPER_PATH_LENGTH * 2) {
          return { ok: false, error: 'Helper 路径过长。' }
        }
        patch.helperBinaryPath = normalizeHelperPath(value)
        count++
        break
      }
    }
  }
  if (count === 0) return { ok: false, error: '没有需要更新的设置项。' }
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
    enableNotifications: patch.enableNotifications ?? current.enableNotifications,
    helperBinaryPath:
      patch.helperBinaryPath !== undefined
        ? normalizeHelperPath(patch.helperBinaryPath)
        : current.helperBinaryPath
  }
}

export function settingsEqual(a: IslandSettings, b: IslandSettings): boolean {
  return (
    a.visibility === b.visibility &&
    a.dockEdge === b.dockEdge &&
    a.enableBotMonitor === b.enableBotMonitor &&
    a.enableNotifications === b.enableNotifications &&
    a.helperBinaryPath === b.helperBinaryPath
  )
}
