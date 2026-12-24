import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  SETTING_KEYS,
  applySettingsPatch,
  isDockEdge,
  isVisibilityMode,
  normalizeHelperPath,
  parseSettings,
  settingsEqual,
  validateSettingsPatch
} from '../src/settings'
import { MAX_HELPER_PATH_LENGTH, type IslandSettings } from '../src/types'

describe('settings defaults and parsing', () => {
  it('exposes the five declared settings keys and expected defaults', () => {
    expect([...SETTING_KEYS]).toEqual([
      'visibility',
      'dockEdge',
      'enableBotMonitor',
      'enableNotifications',
      'helperBinaryPath'
    ])
    expect(DEFAULT_SETTINGS).toEqual({
      visibility: 'when-minimized',
      dockEdge: 'right',
      enableBotMonitor: true,
      enableNotifications: true,
      helperBinaryPath: ''
    })
  })

  it('validates enums', () => {
    for (const value of ['when-minimized', 'when-unfocused', 'always']) expect(isVisibilityMode(value)).toBe(true)
    for (const value of ['left', 'right', 'top']) expect(isDockEdge(value)).toBe(true)
    expect(isVisibilityMode('never')).toBe(false)
    expect(isVisibilityMode(1)).toBe(false)
    expect(isDockEdge('bottom')).toBe(false)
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
      enableNotifications: true,
      helperBinaryPath: '/opt/helper'
    })
    expect(parseSettings({ visibility: 'bogus', dockEdge: 'diagonal', enableBotMonitor: 1 }).visibility).toBe(
      'when-minimized'
    )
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
    expect(validateSettingsPatch({ dockEdge: 'bottom' }).ok).toBe(false)
    expect(validateSettingsPatch({ enableBotMonitor: 'true' }).ok).toBe(false)
    expect(validateSettingsPatch({ enableNotifications: 0 }).ok).toBe(false)
    expect(validateSettingsPatch({ helperBinaryPath: 123 }).ok).toBe(false)
    const tooLong = validateSettingsPatch({ helperBinaryPath: 'a'.repeat(MAX_HELPER_PATH_LENGTH * 2 + 1) })
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) expect(tooLong.error).toContain('过长')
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
  })
})
