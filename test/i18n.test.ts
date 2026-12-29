import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  LANGUAGE_LABELS,
  MESSAGES,
  formatElapsedIn,
  formatRelativeTimeIn,
  languageLabel,
  languageOptions,
  normalizeLanguage,
  t,
  tPlural
} from '../src/i18n'
import { UI_LANGUAGES } from '../src/types'

const SECTION_I18N_KEYS = [
  'section.collapse',
  'section.expand',
  'section.overviewSummary',
  'section.settingsSummaryOn',
  'section.settingsSummaryOff',
  'section.helperSummary',
  'section.unreadSummary',
  'section.expandHelperOnError',
  'section.toggleAriaLabel'
] as const

describe('offline i18n dictionary completeness', () => {
  const zhKeys = Object.keys(MESSAGES['zh-CN']).sort()

  it('defines the four supported languages with the exact endonym labels', () => {
    expect([...UI_LANGUAGES]).toEqual(['en', 'zh-CN', 'ko', 'ja'])
    expect(LANGUAGE_LABELS).toEqual({
      en: 'English',
      'zh-CN': '简体中文',
      ko: '한국어',
      ja: '日本語'
    })
    expect(languageOptions()).toEqual([
      { value: 'en', label: 'English' },
      { value: 'zh-CN', label: '简体中文' },
      { value: 'ko', label: '한국어' },
      { value: 'ja', label: '日本語' }
    ])
  })

  it('has no missing or extra keys in any language', () => {
    expect(zhKeys.length).toBeGreaterThan(100)
    for (const lang of UI_LANGUAGES) {
      const dict: Record<string, string> = MESSAGES[lang]
      const keys = Object.keys(dict).sort()
      expect(keys, `${lang} key set`).toEqual(zhKeys)
      for (const key of zhKeys) {
        const value = dict[key]
        expect(typeof value, `${lang}:${key}`).toBe('string')
        expect(value.trim().length, `${lang}:${key}`).toBeGreaterThan(0)
      }
    }
  })

  it('aligns the {placeholder} set of every key across all four languages', () => {
    const placeholders = (value: string): string[] =>
      [...new Set(value.match(/\{(\w+)\}/g) ?? [])].sort()
    for (const lang of UI_LANGUAGES) {
      expect(Object.keys(MESSAGES[lang]).sort(), `${lang} keys`).toEqual(zhKeys)
      for (const key of zhKeys) {
        const expected = placeholders(MESSAGES['zh-CN'][key as keyof typeof MESSAGES['zh-CN']])
        const actual = placeholders(
          (MESSAGES[lang] as Record<string, string>)[key]
        )
        expect(actual, `${lang}:${key} placeholders`).toEqual(expected)
      }
    }
  })

  it('interpolates placeholders consistently and safely', () => {
    expect(t('en', 'kpi.needsYouSub', { blocked: 2, waiting: 3 })).toBe('Blocked 2 · Waiting 3')
    expect(t('zh-CN', 'kpi.needsYouSub', { blocked: 2, waiting: 3 })).toBe('待确认 2 · 等待中 3')
    expect(t('ko', 'item.messages.other', { count: 4 })).toBe('메시지 4개')
    expect(t('ja', 'item.messages.other', { count: 4 })).toBe('4 件のメッセージ')
    expect(tPlural('en', 1, 'item.messages.one', 'item.messages.other', { count: 1 })).toBe('1 message')
    expect(tPlural('en', 2, 'item.messages.one', 'item.messages.other', { count: 2 })).toBe('2 messages')
    expect(tPlural('en', 1, 'item.tokens.one', 'item.tokens.other', { count: 1 })).toBe('1 token')
    expect(tPlural('zh-CN', 1, 'item.messages.one', 'item.messages.other', { count: 1 })).toBe('1 条消息')
    expect(tPlural('ja', 1, 'item.tokens.one', 'item.tokens.other', { count: 1 })).toBe('1 トークン')
    // Missing variables stay literal instead of printing "undefined".
    expect(t('en', 'kpi.needsYouSub', { blocked: 1 })).toBe('Blocked 1 · Waiting {waiting}')
    // Unknown keys fall back to the key itself instead of throwing.
    expect(t('en', 'definitely.missing' as never)).toBe('definitely.missing')
  })

  it('falls back to zh-CN for unknown or malformed language values', () => {
    for (const bad of ['fr', 'en-US', 'ZH-CN', '', null, undefined, 42, {}]) {
      expect(normalizeLanguage(bad), String(bad)).toBe('zh-CN')
      expect(languageLabel(bad), String(bad)).toBe('简体中文')
      expect(t(bad as never, 'topbar.refresh')).toBe('刷新状态')
    }
    for (const bad of ['fr', 'en-US', '', null]) {
      expect(formatElapsedIn(42_000, bad)).toBe('42 秒')
      expect(formatRelativeTimeIn(1_000, 2_000, '—', bad)).toBe('刚刚')
    }
  })

  it('stays fully offline and free of external links or network primitives', () => {
    const source = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('http://')
    expect(source).not.toContain('https://')
    expect(source).not.toMatch(/\bfetch\s*\(/)
    expect(source).not.toMatch(/\bWebSocket\b/)
    expect(source).not.toMatch(/\bXMLHttpRequest\b/)
    expect(source).not.toContain('\r')
  })

  it('guards relative time against non-finite clocks and keeps dead keys removed', () => {
    const now = 1_700_000_000_000
    expect(formatRelativeTimeIn(now - 1000, Number.NaN, 'n/a')).toBe('n/a')
    expect(formatRelativeTimeIn(now - 1000, Number.POSITIVE_INFINITY, 'n/a')).toBe('n/a')
    expect(formatRelativeTimeIn(Number.NaN, now, 'n/a')).toBe('n/a')
    for (const lang of UI_LANGUAGES) {
      expect('status.degraded' in MESSAGES[lang]).toBe(false)
      for (const deadKey of [
        'settings.on',
        'settings.off',
        'items.subtitle.one',
        'items.subtitle.other'
      ]) {
        expect(deadKey in MESSAGES[lang], `${lang}:${deadKey}`).toBe(false)
      }
      expect(MESSAGES[lang]['statusBar.needsYou']).toContain('{count}')
    }
    expect(t('en', 'statusBar.needsYou', { count: 2 })).toBe('2 needs you')
  })

  it('uses unified Korean Helper / 플로팅 아일랜드 and Japanese ヘルパー / アイランド terminology', () => {
    for (const value of Object.values(MESSAGES.ko as Record<string, string>)) {
      expect(value, 'ko leftover 도우미').not.toContain('도우미')
      expect(value, 'ko leftover 섬').not.toMatch(/섬/)
    }
    const koValues = Object.values(MESSAGES.ko as Record<string, string>).join('\n')
    expect(koValues).toContain('플로팅 아일랜드')
    expect(koValues).toContain('Helper')
    expect(koValues).not.toContain('(으)로')
    expect(koValues).not.toContain('플로팅 아일랜드을')
    expect(koValues).not.toContain('플로팅 아일랜드이')
    expect(koValues).toContain('플로팅 아일랜드를')
    expect(koValues).toContain('플로팅 아일랜드가')
    const jaValues = Object.values(MESSAGES.ja as Record<string, string>).join('\n')
    expect(jaValues).not.toMatch(/フローティング島|島が|島は/)
    expect(jaValues).not.toContain('Helper')
    expect(jaValues).toContain('フローティングアイランド')
    expect(jaValues).toContain('ヘルパー')
    expect(MESSAGES.ja['helper.notRunning']).toBe('未起動')
    expect(MESSAGES.ja['summary.idleNotRunning']).toBe('未起動')
    expect(MESSAGES.ja['summary.stopped']).toBe('停止')
    expect(MESSAGES.ja['phase.stopped']).toBe('停止')
    expect(MESSAGES.ja['item.tokens.other']).toContain('トークン')
    expect(t('en', 'command.refreshed', { needsYou: 2, working: 1, unreadDone: 3, total: 6 })).toContain(
      '2 needs you'
    )
    expect(t('en', 'command.refreshed', { needsYou: 2, working: 1, unreadDone: 3, total: 6 })).not.toContain(
      'blocked'
    )
    // Error-code suffixes avoid full-width parentheses in en/ko.
    expect(t('en', 'error.codeSuffix', { code: 'E1' })).toBe(' (E1)')
    expect(t('ko', 'error.codeSuffix', { code: 'E1' })).toBe(' (E1)')
    expect(t('zh-CN', 'error.codeSuffix', { code: 'E1' })).toBe('（E1）')
    expect(t('ja', 'error.codeSuffix', { code: 'E1' })).toBe('（E1）')
  })

  it('keeps the Chinese dictionary byte-compatible with the historical UI wording', () => {
    expect(t('zh-CN', 'topbar.refresh')).toBe('刷新状态')
    expect(t('zh-CN', 'items.empty')).toContain('岛上很安静')
    expect(t('zh-CN', 'notify.agentDoneTitle', { title: 'T' })).toBe('Agent 完工：T')
    expect(t('zh-CN', 'notify.botNeedsYouTitle', { bot: 'Orca Bot「reviewer」', number: ' #3' })).toBe(
      'Orca Bot「reviewer」需要你确认 #3'
    )
    expect(t('zh-CN', 'helper.degradedStrong')).toBe('降级模式说明：')
  })
})

describe('notification setting copy and fallback localization', () => {
  it('documents default-off rationale and localized fallback labels in all four languages', () => {
    const fallback: Record<string, string> = {
      en: 'Terminal Agent',
      'zh-CN': '终端 Agent',
      ko: '터미널 Agent',
      ja: 'ターミナル Agent'
    }
    const checks: Record<string, { on: string[]; off: string[] }> = {
      en: {
        on: ['fails', 'finishes', 'needs confirmation', 'Bot', 'publisher.id', 'off by default'],
        off: ['Off by default', 'Orca', 'publisher.id', 'failure', 'completion', 'Bot']
      },
      'zh-CN': {
        on: ['失败', '完工', '待确认', 'Bot', 'publisher.id', '默认为关闭'],
        off: ['默认', 'Orca', 'publisher.id', '失败', '完工', '待确认', 'Bot']
      },
      ko: {
        on: ['실패', '완료', '확인', 'Bot', 'publisher.id', '기본값은 꺼짐'],
        off: ['기본적으로 꺼짐', 'Orca', 'publisher.id', '실패', '완료', 'Bot']
      },
      ja: {
        on: ['失敗', '完了', '要確認', 'Bot', 'publisher.id', 'デフォルトはオフ'],
        off: ['デフォルトはオフ', 'Orca', 'publisher.id', '失敗', '完了', 'Bot']
      }
    }
    for (const lang of UI_LANGUAGES) {
      expect(t(lang, 'notify.agentFallback'), lang).toBe(fallback[lang])
      const hintOn = t(lang, 'settings.notificationsHintOn')
      const hintOff = t(lang, 'settings.notificationsHintOff')
      for (const needle of checks[lang].on) expect(hintOn, `${lang}:on:${needle}`).toContain(needle)
      for (const needle of checks[lang].off) expect(hintOff, `${lang}:off:${needle}`).toContain(needle)
    }
  })
})

describe('collapsible section i18n completeness and aria labels', () => {
  it('provides every section key in all four languages with aligned placeholders', () => {
    const placeholders = (value: string): string[] =>
      [...new Set(value.match(/\{(\w+)\}/g) ?? [])].sort()
    for (const key of SECTION_I18N_KEYS) {
      for (const lang of UI_LANGUAGES) {
        const value = MESSAGES[lang][key]
        expect(typeof value, `${lang}:${key}`).toBe('string')
        expect(value.trim().length, `${lang}:${key}`).toBeGreaterThan(0)
        expect(t(lang, key), `${lang}:${key} fallback`).not.toBe(key)
        expect(placeholders(value), `${lang}:${key}`).toEqual(
          placeholders(MESSAGES['zh-CN'][key])
        )
      }
    }
  })

  it('formats natural section summaries and dynamic expand/collapse aria labels', () => {
    expect(t('zh-CN', 'section.overviewSummary', { total: 15, needsYou: 1 })).toBe(
      '15 个条目 · 待确认 1'
    )
    expect(t('en', 'section.overviewSummary', { total: 15, needsYou: 1 })).toBe(
      '15 items · Needs you 1'
    )
    expect(t('ko', 'section.overviewSummary', { total: 15, needsYou: 1 })).toBe(
      '항목 15개 · 처리 필요 1개'
    )
    expect(t('ja', 'section.overviewSummary', { total: 15, needsYou: 1 })).toBe(
      '15 件 · 要対応 1 件'
    )
    expect(t('zh-CN', 'section.settingsSummaryOn', { percent: 80 })).toBe('已开启 · 80%')
    expect(t('en', 'section.settingsSummaryOff', { percent: 110 })).toBe('Off · 110%')
    expect(t('zh-CN', 'section.helperSummary', { summary: '运行中', version: '0.2.1' })).toBe(
      '运行中 · v0.2.1'
    )
    for (const lang of UI_LANGUAGES) {
      const expandLabel = t(lang, 'section.toggleAriaLabel', {
        action: t(lang, 'section.expand'),
        label: t(lang, 'items.title')
      })
      const collapseLabel = t(lang, 'section.toggleAriaLabel', {
        action: t(lang, 'section.collapse'),
        label: t(lang, 'items.title')
      })
      expect(expandLabel).toContain(t(lang, 'section.expand'))
      expect(expandLabel).toContain(t(lang, 'items.title'))
      expect(collapseLabel).toContain(t(lang, 'section.collapse'))
      expect(collapseLabel).not.toContain('{')
      expect(expandLabel).not.toContain('{')
      for (const labelKey of ['items.title', 'settings.title', 'helper.title', 'helper.pathLabel'] as const) {
        const label = t(lang, labelKey)
        expect(label).not.toBe(labelKey)
        expect(label.length).toBeGreaterThan(0)
      }
    }
  })
})

describe('v0.2.6 helper maintenance copy', () => {
  it('uses accurate current-version cacheDelete titles and provides the new error keys in all languages', () => {
    expect(t('zh-CN', 'helper.error.cacheDelete.title')).toContain('当前版本')
    expect(t('en', 'helper.error.cacheDelete.title')).toContain('current version')
    expect(t('ko', 'helper.error.cacheDelete.title')).toContain('현재 버전')
    expect(t('ja', 'helper.error.cacheDelete.title')).toContain('現在のバージョン')
    for (const lang of UI_LANGUAGES) {
      for (const key of [
        'helper.error.stopFailed.title',
        'helper.error.stopFailed.message',
        'helper.error.cacheUnsafe.title',
        'helper.error.cacheUnsafe.message',
        'helper.oldVersionsError',
        'helper.error.customPathChanged.title',
        'helper.error.customPathChanged.message',
        'helper.error.helperBusy.title',
        'helper.error.helperBusy.message',
        'helper.oldVersionProtected',
        'helper.oldVersionSkipped',
        'cleanup.reason.symbolic_link',
        'cleanup.reason.protected_custom_path',
        'cleanup.reason.cache_root_symlink',
        'cleanup.reason.detailSuffix',
        'panel.helperCleanupSkipped',
        'panel.helperCleanupDetail'
      ] as const) {
        expect(t(lang, key), `${lang}:${key}`).not.toBe(key)
      }
    }
  })
})
