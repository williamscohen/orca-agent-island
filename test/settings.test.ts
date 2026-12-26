import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  SETTING_KEYS,
  applySettingsPatch,
  isCapsuleHistoryWindow,
  isDockEdge,
  isIslandScale,
  isSortMode,
  isUiLanguage,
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
  it('exposes the ten declared settings keys and expected defaults', () => {
    expect([...SETTING_KEYS]).toEqual([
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
    ])
    expect(DEFAULT_SETTINGS).toEqual({
      visibility: 'when-minimized',
      dockEdge: 'right',
      enableBotMonitor: true,
      enableRemoteMonitor: true,
      enableNotifications: false,
      helperBinaryPath: '',
      islandScale: 0.8,
      sortMode: 'status-recent',
      capsuleHistoryWindow: '24h',
      language: 'zh-CN'
    })
    expect(DEFAULT_ISLAND_SCALE).toBe(0.8)
    expect(MIN_ISLAND_SCALE).toBe(0.6)
    expect(MAX_ISLAND_SCALE).toBe(1.3)
  })

  it('validates enums', () => {
    for (const value of ['when-minimized', 'when-unfocused', 'always']) expect(isVisibilityMode(value)).toBe(true)
    for (const value of ['left', 'right', 'top', 'bottom']) expect(isDockEdge(value)).toBe(true)
    for (const value of ['status-recent', 'unread-first', 'recent']) expect(isSortMode(value)).toBe(true)
    for (const value of ['24h', '7d', 'all']) expect(isCapsuleHistoryWindow(value)).toBe(true)
    for (const value of ['en', 'zh-CN', 'ko', 'ja']) expect(isUiLanguage(value)).toBe(true)
    expect(isVisibilityMode('never')).toBe(false)
    expect(isVisibilityMode(1)).toBe(false)
    expect(isDockEdge('diagonal')).toBe(false)
    expect(isDockEdge(null)).toBe(false)
    expect(isSortMode('oldest-first')).toBe(false)
    expect(isSortMode(null)).toBe(false)
    expect(isCapsuleHistoryWindow('30d')).toBe(false)
    expect(isCapsuleHistoryWindow(24)).toBe(false)
    for (const bad of ['fr', 'en-US', 'ZH-CN', '', 1, null, undefined]) {
      expect(isUiLanguage(bad)).toBe(false)
    }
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
      enableNotifications: false,
      helperBinaryPath: '/opt/helper',
      islandScale: 0.8,
      sortMode: 'status-recent',
      capsuleHistoryWindow: '24h',
      language: 'zh-CN'
    })
    expect(parseSettings({ visibility: 'bogus', dockEdge: 'diagonal', enableBotMonitor: 1 }).visibility).toBe(
      'when-minimized'
    )
    expect(parseSettings({ sortMode: 'unread-first' }).sortMode).toBe('unread-first')
    expect(parseSettings({ sortMode: 'recent' }).sortMode).toBe('recent')
    expect(parseSettings({ sortMode: 'oldest-first' }).sortMode).toBe('status-recent')
    expect(parseSettings({ capsuleHistoryWindow: '7d' }).capsuleHistoryWindow).toBe('7d')
    expect(parseSettings({ capsuleHistoryWindow: 'all' }).capsuleHistoryWindow).toBe('all')
    expect(parseSettings({ capsuleHistoryWindow: '30d' }).capsuleHistoryWindow).toBe('24h')
    expect(parseSettings({ islandScale: 1.14 }).islandScale).toBe(1.14)
    expect(parseSettings({ islandScale: 1.137 }).islandScale).toBe(1.14)
    for (const bad of [null, '0.8', Number.NaN, Number.POSITIVE_INFINITY, 0.59, 1.31, -1, 2]) {
      expect(parseSettings({ islandScale: bad }).islandScale).toBe(0.8)
    }
  })

  it('parses each supported language and falls back to zh-CN for invalid values', () => {
    for (const language of ['en', 'zh-CN', 'ko', 'ja'] as const) {
      expect(parseSettings({ language }).language).toBe(language)
    }
    for (const bad of ['fr', 'en-US', 'ZH-CN', '', 1, null, true, {}]) {
      expect(parseSettings({ language: bad }).language, String(bad)).toBe('zh-CN')
    }
    expect(parseSettings({}).language).toBe('zh-CN')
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
    expect(validateSettingsPatch({ sortMode: 'unread-first' })).toEqual({
      ok: true,
      patch: { sortMode: 'unread-first' }
    })
    expect(validateSettingsPatch({ sortMode: 'recent' })).toEqual({
      ok: true,
      patch: { sortMode: 'recent' }
    })
    expect(validateSettingsPatch({ capsuleHistoryWindow: '7d' })).toEqual({
      ok: true,
      patch: { capsuleHistoryWindow: '7d' }
    })
    expect(validateSettingsPatch({ capsuleHistoryWindow: 'all' })).toEqual({
      ok: true,
      patch: { capsuleHistoryWindow: 'all' }
    })
    for (const language of ['en', 'zh-CN', 'ko', 'ja'] as const) {
      expect(validateSettingsPatch({ language })).toEqual({ ok: true, patch: { language } })
    }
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
    for (const badSort of ['oldest-first', 'recent-first', '', 1, null, undefined]) {
      if (badSort === undefined) continue
      const result = validateSettingsPatch({ sortMode: badSort })
      expect(result.ok, String(badSort)).toBe(false)
      if (!result.ok) expect(result.error).toContain('status-recent')
    }
    for (const badWindow of ['30d', '1h', '', 24, null, undefined]) {
      if (badWindow === undefined) continue
      const result = validateSettingsPatch({ capsuleHistoryWindow: badWindow })
      expect(result.ok, String(badWindow)).toBe(false)
      if (!result.ok) expect(result.error).toContain('24h')
    }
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
    for (const badLanguage of ['fr', 'en-US', 'ZH-CN', '', 1, null, true]) {
      const result = validateSettingsPatch({ language: badLanguage })
      expect(result.ok, String(badLanguage)).toBe(false)
      if (!result.ok) expect(result.error).toContain('en')
    }
  })

  it('localizes validation errors for the selected UI language', () => {
    expect(validateSettingsPatch({ language: 'fr' }, 'en')).toEqual({
      ok: false,
      error: 'Language must be en, zh-CN, ko or ja.'
    })
    expect(validateSettingsPatch({ dockEdge: 'diagonal' }, 'ja').ok).toBe(false)
    const ja = validateSettingsPatch({ dockEdge: 'diagonal' }, 'ja')
    if (!ja.ok) expect(ja.error).toContain('left')
    const ko = validateSettingsPatch({ language: 'fr' }, 'ko')
    if (!ko.ok) expect(ko.error).toContain('인터페이스')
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
    expect(settingsEqual(base, { ...base, enableNotifications: true })).toBe(false)
    expect(settingsEqual(base, { ...base, helperBinaryPath: '/a' })).toBe(false)
    expect(settingsEqual(base, { ...base, islandScale: 1.0 })).toBe(false)
    expect(settingsEqual(base, { ...base, sortMode: 'recent' })).toBe(false)
    expect(settingsEqual(base, { ...base, capsuleHistoryWindow: 'all' })).toBe(false)
    expect(settingsEqual(base, { ...base, language: 'en' })).toBe(false)
    expect(applySettingsPatch(base, { language: 'ko' }).language).toBe('ko')
    expect(applySettingsPatch(base, { language: 'bogus' as never }).language).toBe('zh-CN')
    expect(applySettingsPatch(base, { islandScale: 1.137 }).islandScale).toBe(1.14)
    expect(applySettingsPatch(base, { sortMode: 'unread-first' }).sortMode).toBe('unread-first')
    expect(applySettingsPatch(base, { capsuleHistoryWindow: '7d' }).capsuleHistoryWindow).toBe('7d')
    expect(applySettingsPatch(base, { sortMode: 'bogus' as never }).sortMode).toBe('status-recent')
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
      contributes: { settings: Array<Record<string, unknown>>; capabilities?: Array<Record<string, unknown>> }
    }
    const dock = manifest.contributes.settings.find((setting) => setting.key === 'dockEdge')!
    expect(dock).toBeDefined()
    expect(dock.default).toBe('right')
    expect(dock.enum).toEqual(['left', 'right', 'top', 'bottom'])
    expect(dock.enumLabels).toEqual(['左侧', '右侧', '顶部', '底部'])
    expect((dock.enum as string[]).length).toBe((dock.enumLabels as string[]).length)
  })

  it('declares sortMode and capsuleHistoryWindow in orca-plugin.json with aligned enum labels', () => {
    const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
      contributes: { settings: Array<Record<string, unknown>> }
    }
    const sortMode = manifest.contributes.settings.find((setting) => setting.key === 'sortMode')!
    expect(sortMode).toBeDefined()
    expect(sortMode.default).toBe('status-recent')
    expect(sortMode.enum).toEqual(['status-recent', 'unread-first', 'recent'])
    expect(sortMode.enumLabels).toEqual(['按状态与最近活跃', '未读优先', '仅按最近活跃'])
    expect((sortMode.enum as string[]).length).toBe((sortMode.enumLabels as string[]).length)

    const historyWindow = manifest.contributes.settings.find(
      (setting) => setting.key === 'capsuleHistoryWindow'
    )!
    expect(historyWindow).toBeDefined()
    expect(historyWindow.default).toBe('24h')
    expect(historyWindow.enum).toEqual(['24h', '7d', 'all'])
    expect(historyWindow.enumLabels).toEqual(['最近 24 小时', '最近 7 天', '全部历史'])
    expect((historyWindow.enum as string[]).length).toBe(
      (historyWindow.enumLabels as string[]).length
    )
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
    expect(manifest.version).toBe('0.2.1')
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

  it('declares the language setting with the four offline enum labels and no new capabilities', () => {
    const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
      contributes: { settings: Array<Record<string, unknown>> }
      capabilities?: Array<Record<string, unknown>>
    }
    const language = manifest.contributes.settings.find((setting) => setting.key === 'language')!
    expect(language).toBeDefined()
    expect(language.type).toBe('string')
    expect(language.default).toBe('zh-CN')
    expect(language.enum).toEqual(['en', 'zh-CN', 'ko', 'ja'])
    expect(language.enumLabels).toEqual(['English', '简体中文', '한국어', '日本語'])
    expect((language.enum as string[]).length).toBe((language.enumLabels as string[]).length)
    expect((manifest.capabilities ?? []).map((cap) => cap.kind)).toEqual([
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

describe('enableNotifications default and explicit opt-in preservation', () => {
  it('defaults to false and preserves explicitly saved boolean values', () => {
    expect(DEFAULT_SETTINGS.enableNotifications).toBe(false)
    expect(parseSettings({}).enableNotifications).toBe(false)
    expect(parseSettings(null).enableNotifications).toBe(false)
    expect(parseSettings({ enableNotifications: true }).enableNotifications).toBe(true)
    expect(parseSettings({ enableNotifications: false }).enableNotifications).toBe(false)
    expect(parseSettings({ enableNotifications: 'true' }).enableNotifications).toBe(false)
    expect(applySettingsPatch(DEFAULT_SETTINGS, { enableNotifications: true }).enableNotifications).toBe(true)
    expect(
      applySettingsPatch({ ...DEFAULT_SETTINGS, enableNotifications: true }, {}).enableNotifications
    ).toBe(true)
  })

  it('declares enableNotifications off by default with rationale and unchanged capabilities', () => {
    const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
      version: string
      contributes: { settings: Array<Record<string, unknown>> }
      capabilities: Array<{ kind: string }>
    }
    const setting = manifest.contributes.settings.find((entry) => entry.key === 'enableNotifications')!
    expect(setting).toMatchObject({ key: 'enableNotifications', type: 'boolean', default: false })
    expect(String(setting.description)).toContain('默认关闭')
    expect(String(setting.description)).toContain('publisher.id')
    expect(String(setting.description)).toContain('Orca')
    expect(String(setting.description)).toContain('失败')
    expect(String(setting.description)).toContain('完工')
    expect(String(setting.description)).toContain('待确认')
    expect(String(setting.description)).toContain('Bot')
    expect(manifest.version).toBe('0.2.1')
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
