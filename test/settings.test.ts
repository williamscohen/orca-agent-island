import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  SETTING_KEYS,
  applySettingsPatch,
  isDockEdge,
  isIslandScale,
  isVisibilityMode,
  normalizeHelperPath,
  parseSettings,
  roundIslandScale,
  settingsEqual,
  validateSettingsPatch
} from '../src/settings'
import {
  DEFAULT_ISLAND_SCALE,
  MAX_HELPER_PATH_LENGTH,
  MAX_ISLAND_SCALE,
  MIN_ISLAND_SCALE,
  type IslandSettings
} from '../src/types'

describe('settings defaults and parsing', () => {
  it('exposes the seven declared settings keys and expected defaults', () => {
    expect([...SETTING_KEYS]).toEqual([
      'visibility',
      'dockEdge',
      'enableBotMonitor',
      'enableRemoteMonitor',
      'enableNotifications',
      'helperBinaryPath',
      'islandScale'
    ])
    expect(DEFAULT_SETTINGS).toEqual({
      visibility: 'when-minimized',
      dockEdge: 'right',
      enableBotMonitor: true,
      enableRemoteMonitor: true,
      enableNotifications: true,
      helperBinaryPath: '',
      islandScale: 0.8
    })
    expect(DEFAULT_ISLAND_SCALE).toBe(0.8)
    expect(MIN_ISLAND_SCALE).toBe(0.6)
    expect(MAX_ISLAND_SCALE).toBe(1.3)
  })

  it('validates enums', () => {
    for (const value of ['when-minimized', 'when-unfocused', 'always']) expect(isVisibilityMode(value)).toBe(true)
    for (const value of ['left', 'right', 'top', 'bottom']) expect(isDockEdge(value)).toBe(true)
    expect(isVisibilityMode('never')).toBe(false)
    expect(isVisibilityMode(1)).toBe(false)
    expect(isDockEdge('diagonal')).toBe(false)
    expect(isDockEdge(null)).toBe(false)
  })

  it('normalizes helper paths (trim, strip control chars, cap length)', () => {
    expect(normalizeHelperPath('  C:\\tools\\helper.exe  ')).toBe('C:\\tools\\helper.exe')
    expect(normalizeHelperPath('a\u0000b\u001fc\u007fd')).toBe('abcd')
    expect(normalizeHelperPath('/usr/local/bin/helper\n')).toBe('/usr/local/bin/helper')
    expect(normalizeHelperPath(42)).toBe('')
    expect(normalizeHelperPath(null)).toBe('')
    expect(normalizeHelperPath(undefined)).toBe('')
    const long = 'x'.repeat(MAX_HELPER_PATH_LENGTH + 50)
    expect(normalizeHelperPath(long)).toHaveLength(MAX_HELPER_PATH_LENGTH)
  })

  it('parseSettings falls back per-field for missing or invalid values', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('nope')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings([])).toEqual(DEFAULT_SETTINGS)
    expect(
      parseSettings({
        visibility: 'always',
        dockEdge: 'top',
        enableBotMonitor: false,
        enableNotifications: 'yes',
        helperBinaryPath: '  /opt/helper  '
      })
    ).toEqual({
      visibility: 'always',
      dockEdge: 'top',
      enableBotMonitor: false,
      enableRemoteMonitor: true,
      enableNotifications: true,
      helperBinaryPath: '/opt/helper',
      islandScale: 0.8
    })
    expect(parseSettings({ visibility: 'bogus', dockEdge: 'diagonal', enableBotMonitor: 1 }).visibility).toBe(
      'when-minimized'
    )
    expect(parseSettings({ islandScale: 1.14 }).islandScale).toBe(1.14)
    expect(parseSettings({ islandScale: 1.137 }).islandScale).toBe(1.14)
    for (const bad of [null, '0.8', Number.NaN, Number.POSITIVE_INFINITY, 0.59, 1.31, -1, 2]) {
      expect(parseSettings({ islandScale: bad }).islandScale).toBe(0.8)
    }
  })
})

describe('validateSettingsPatch', () => {
  it('accepts each supported key with a valid value', () => {
    expect(validateSettingsPatch({ visibility: 'always' })).toEqual({ ok: true, patch: { visibility: 'always' } })
    expect(validateSettingsPatch({ dockEdge: 'left' })).toEqual({ ok: true, patch: { dockEdge: 'left' } })
    expect(validateSettingsPatch({ enableBotMonitor: false })).toEqual({
      ok: true,
      patch: { enableBotMonitor: false }
    })
    expect(validateSettingsPatch({ enableNotifications: false })).toEqual({
      ok: true,
      patch: { enableNotifications: false }
    })
    expect(validateSettingsPatch({ helperBinaryPath: '  /x/y  ' })).toEqual({
      ok: true,
      patch: { helperBinaryPath: '/x/y' }
    })
    expect(validateSettingsPatch({ islandScale: 0.6 })).toEqual({ ok: true, patch: { islandScale: 0.6 } })
    expect(validateSettingsPatch({ islandScale: 1.3 })).toEqual({ ok: true, patch: { islandScale: 1.3 } })
    expect(validateSettingsPatch({ islandScale: 1.137 })).toEqual({ ok: true, patch: { islandScale: 1.14 } })
    expect(
      validateSettingsPatch({ visibility: 'when-unfocused', dockEdge: 'top', enableBotMonitor: true })
    ).toEqual({
      ok: true,
      patch: { visibility: 'when-unfocused', dockEdge: 'top', enableBotMonitor: true }
    })
  })

  it('ignores explicit undefined values but refuses an empty patch', () => {
    expect(validateSettingsPatch({ visibility: undefined })).toEqual({
      ok: false,
      error: '没有需要更新的设置项。'
    })
    expect(validateSettingsPatch({})).toEqual({ ok: false, error: '没有需要更新的设置项。' })
  })

  it('refuses unknown keys so a typo cannot silently do nothing', () => {
    expect(validateSettingsPatch({ colour: 'red' })).toEqual({ ok: false, error: '未知的设置项：colour' })
    expect(validateSettingsPatch({ visibility: 'always', theme: 'dark' }).ok).toBe(false)
  })

  it('refuses wrong types and values', () => {
    expect(validateSettingsPatch(null).ok).toBe(false)
    expect(validateSettingsPatch([]).ok).toBe(false)
    expect(validateSettingsPatch('always').ok).toBe(false)
    expect(validateSettingsPatch({ visibility: 'never' }).ok).toBe(false)
    expect(validateSettingsPatch({ dockEdge: 'diagonal' }).ok).toBe(false)
    expect(validateSettingsPatch({ enableBotMonitor: 'true' }).ok).toBe(false)
    expect(validateSettingsPatch({ enableNotifications: 0 }).ok).toBe(false)
    expect(validateSettingsPatch({ helperBinaryPath: 123 }).ok).toBe(false)
    const tooLong = validateSettingsPatch({ helperBinaryPath: 'a'.repeat(MAX_HELPER_PATH_LENGTH * 2 + 1) })
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) expect(tooLong.error).toContain('过长')
    for (const badScale of [0.59, 1.31, Number.NaN, Number.POSITIVE_INFINITY, '0.8', null]) {
      const result = validateSettingsPatch({ islandScale: badScale })
      expect(result.ok, String(badScale)).toBe(false)
      if (!result.ok) expect(result.error).toContain('0.6')
    }
  })

  it('rounds and range-checks islandScale helpers', () => {
    expect(roundIslandScale(0.804)).toBe(0.8)
    expect(roundIslandScale(1.006)).toBe(1.01)
    expect(roundIslandScale(Number.NaN)).toBe(DEFAULT_ISLAND_SCALE)
    expect(isIslandScale(0.6)).toBe(true)
    expect(isIslandScale(0.8)).toBe(true)
    expect(isIslandScale(1.3)).toBe(true)
    expect(isIslandScale(0.599)).toBe(false)
    expect(isIslandScale(1.3001)).toBe(false)
    expect(isIslandScale(Number.NaN)).toBe(false)
    expect(isIslandScale(Number.POSITIVE_INFINITY)).toBe(false)
    expect(isIslandScale('0.8')).toBe(false)
  })

  it('allows clearing the helper path', () => {
    expect(validateSettingsPatch({ helperBinaryPath: '' })).toEqual({ ok: true, patch: { helperBinaryPath: '' } })
    expect(validateSettingsPatch({ helperBinaryPath: '   ' })).toEqual({ ok: true, patch: { helperBinaryPath: '' } })
  })
})

describe('applySettingsPatch and settingsEqual', () => {
  const base: IslandSettings = { ...DEFAULT_SETTINGS }

  it('applies only the provided fields', () => {
    expect(applySettingsPatch(base, { visibility: 'always' })).toEqual({ ...base, visibility: 'always' })
    expect(applySettingsPatch(base, { dockEdge: 'left', helperBinaryPath: 0 as never })).toEqual({
      ...base,
      dockEdge: 'left',
      helperBinaryPath: ''
    })
    expect(base).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps boolean false values (no ||= bugs)', () => {
    const next = applySettingsPatch(
      { ...base, enableBotMonitor: true, enableNotifications: true },
      { enableBotMonitor: false, enableNotifications: false }
    )
    expect(next.enableBotMonitor).toBe(false)
    expect(next.enableNotifications).toBe(false)
  })

  it('normalizes helper paths on apply', () => {
    expect(applySettingsPatch(base, { helperBinaryPath: '  /some/path  ' }).helperBinaryPath).toBe('/some/path')
  })

  it('compares settings structurally', () => {
    expect(settingsEqual(base, { ...base })).toBe(true)
    expect(settingsEqual(base, { ...base, dockEdge: 'left' })).toBe(false)
    expect(settingsEqual(base, { ...base, enableNotifications: false })).toBe(false)
    expect(settingsEqual(base, { ...base, helperBinaryPath: '/a' })).toBe(false)
    expect(settingsEqual(base, { ...base, islandScale: 1.0 })).toBe(false)
    expect(applySettingsPatch(base, { islandScale: 1.137 }).islandScale).toBe(1.14)
    expect(roundIslandScale(1.14)).toBe(1.14)
    expect(isIslandScale(1.14)).toBe(true)
    expect(applySettingsPatch(base, { islandScale: 1.14 }).islandScale).toBe(1.14)
    expect(validateSettingsPatch({ islandScale: 1.14 })).toEqual({ ok: true, patch: { islandScale: 1.14 } })
    expect(parseSettings({ islandScale: 1.14 }).islandScale).toBe(1.14)
  })
})

describe('bottom dock edge and manifest schema', () => {
  it('round-trips bottom in settings parsing and validated patches', () => {
    expect(parseSettings({ dockEdge: 'bottom' }).dockEdge).toBe('bottom')
    expect(validateSettingsPatch({ dockEdge: 'bottom' })).toEqual({ ok: true, patch: { dockEdge: 'bottom' } })
    expect(applySettingsPatch(DEFAULT_SETTINGS, { dockEdge: 'bottom' }).dockEdge).toBe('bottom')
  })

  it('declares bottom in orca-plugin.json with aligned enum labels and default right', () => {
    const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
      contributes: { settings: Array<Record<string, unknown>> }
    }
    const dock = manifest.contributes.settings.find((setting) => setting.key === 'dockEdge')!
    expect(dock).toBeDefined()
    expect(dock.default).toBe('right')
    expect(dock.enum).toEqual(['left', 'right', 'top', 'bottom'])
    expect(dock.enumLabels).toEqual(['左侧', '右侧', '顶部', '底部'])
    expect((dock.enum as string[]).length).toBe((dock.enumLabels as string[]).length)
  })
})

describe('enableRemoteMonitor setting', () => {
  it('defaults to true, parses booleans and falls back for invalid values', () => {
    expect(DEFAULT_SETTINGS.enableRemoteMonitor).toBe(true)
    expect(parseSettings({}).enableRemoteMonitor).toBe(true)
    expect(parseSettings({ enableRemoteMonitor: false }).enableRemoteMonitor).toBe(false)
    expect(parseSettings({ enableRemoteMonitor: true }).enableRemoteMonitor).toBe(true)
    expect(parseSettings({ enableRemoteMonitor: 'false' }).enableRemoteMonitor).toBe(true)
    expect(parseSettings({ enableRemoteMonitor: 0 }).enableRemoteMonitor).toBe(true)
  })

  it('validates, applies and compares the toggle', () => {
    expect(validateSettingsPatch({ enableRemoteMonitor: false })).toEqual({
      ok: true,
      patch: { enableRemoteMonitor: false }
    })
    expect(validateSettingsPatch({ enableRemoteMonitor: true })).toEqual({
      ok: true,
      patch: { enableRemoteMonitor: true }
    })
    expect(validateSettingsPatch({ enableRemoteMonitor: 'true' }).ok).toBe(false)
    expect(validateSettingsPatch({ enableRemoteMonitor: 1 }).ok).toBe(false)
    const off = applySettingsPatch(DEFAULT_SETTINGS, { enableRemoteMonitor: false })
    expect(off.enableRemoteMonitor).toBe(false)
    expect(off.enableBotMonitor).toBe(true)
    expect(applySettingsPatch(off, { enableRemoteMonitor: true }).enableRemoteMonitor).toBe(true)
    expect(settingsEqual(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS })).toBe(true)
    expect(settingsEqual(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, enableRemoteMonitor: false })).toBe(false)
  })

  it('declares enableRemoteMonitor in orca-plugin.json without adding capabilities', () => {
    const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
      version: string
      contributes: { settings: Array<Record<string, unknown>> }
      capabilities: Array<{ kind: string }>
    }
    const setting = manifest.contributes.settings.find((entry) => entry.key === 'enableRemoteMonitor')
    expect(setting).toMatchObject({ key: 'enableRemoteMonitor', type: 'boolean', default: true })
    expect(typeof setting?.title).toBe('string')
    expect(typeof setting?.description).toBe('string')
    expect(manifest.version).toBe('0.1.1')
    expect(manifest.capabilities.map((capability) => capability.kind)).toEqual([
      'agent:read',
      'workspace:read',
      'workspace:write',
      'history:read',
      'notifications:show',
      'settings:own',
      'storage:own'
    ])
  })
})
