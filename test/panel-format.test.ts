import { describe, expect, it } from 'vitest'
import {
  CAPSULE_HISTORY_WINDOW_LABELS,
  DOCK_LABELS,
  PHASE_LABELS,
  SORT_MODE_LABELS,
  STATE_LABELS,
  VISIBILITY_LABELS,
  botHint,
  cleanupResultNotice,
  currentElapsed,
  escapeHtml,
  formatBytes,
  formatElapsed,
  formatRelativeTime,
  formatTokens,
  isUnreadFinished,
  parseScaleInputValue,
  phaseLabel,
  phaseTone,
  platformLabel,
  remoteHint,
  remoteServerStateLabel,
  remoteServerStateTone,
  sourceLabel,
  stateLabel,
  stateTone,
  targetLabel
} from '../src/panel/format'
import { cleanupReasonText } from '../src/i18n'
import {
  HELPER_PHASES,
  ISLAND_STATES,
  type AgentState,
  type BotMonitorView,
  type HelperCleanupResult,
  type HelperPhase,
  type RemoteMonitorView
} from '../src/types'

function botMonitor(partial: Partial<BotMonitorView> = {}): BotMonitorView {
  return {
    enabled: true,
    ok: true,
    bots: 2,
    needsYou: 0,
    items: 3,
    lastPolledAt: null,
    lastError: null,
    pollIntervalMs: 15_000,
    throttled: false,
    ...partial
  }
}

describe('escapeHtml', () => {
  it('escapes all HTML-significant characters', () => {
    expect(escapeHtml(`<img src="x" onerror='alert(1)'>&`)).toBe(
      '&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt;&amp;'
    )
  })

  it('renders nullish values as empty strings and numbers as text', () => {
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml(undefined)).toBe('')
    expect(escapeHtml(12)).toBe('12')
  })
})

describe('formatElapsed', () => {
  it('formats seconds, minutes, hours and days in Chinese', () => {
    expect(formatElapsed(0)).toBe('0 秒')
    expect(formatElapsed(999)).toBe('0 秒')
    expect(formatElapsed(42_000)).toBe('42 秒')
    expect(formatElapsed(60_000)).toBe('1 分钟')
    expect(formatElapsed(192_000)).toBe('3 分 12 秒')
    expect(formatElapsed(3_600_000)).toBe('1 小时')
    expect(formatElapsed(7_500_000)).toBe('2 小时 5 分')
    expect(formatElapsed(86_400_000)).toBe('1 天')
    expect(formatElapsed((3 * 24 + 4) * 3_600_000)).toBe('3 天 4 小时')
  })

  it('treats negative and non-finite input as zero', () => {
    expect(formatElapsed(-5)).toBe('0 秒')
    expect(formatElapsed(Number.NaN)).toBe('0 秒')
    expect(formatElapsed(Number.POSITIVE_INFINITY)).toBe('0 秒')
  })
})

describe('formatTokens', () => {
  it('formats compact token counts', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(1000)).toBe('1k')
    expect(formatTokens(1234)).toBe('1.2k')
    expect(formatTokens(12_345)).toBe('12.3k')
    expect(formatTokens(123_456)).toBe('123k')
    expect(formatTokens(1_000_000)).toBe('1M')
    expect(formatTokens(1_250_000)).toBe('1.25M')
    expect(formatTokens(123_000_000)).toBe('123M')
  })

  it('renders missing or negative counts as an em dash', () => {
    expect(formatTokens(undefined)).toBe('—')
    expect(formatTokens(null)).toBe('—')
    expect(formatTokens(-1)).toBe('—')
    expect(formatTokens(Number.NaN)).toBe('—')
  })
})

describe('formatRelativeTime', () => {
  const now = 1_700_000_000_000
  it('formats past timestamps in Chinese', () => {
    expect(formatRelativeTime(now - 2_000, now)).toBe('刚刚')
    expect(formatRelativeTime(now - 30_000, now)).toBe('30 秒前')
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5 分钟前')
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe('3 小时前')
    expect(formatRelativeTime(now - 2 * 86_400_000, now)).toBe('2 天前')
  })

  it('handles future and invalid timestamps', () => {
    expect(formatRelativeTime(now + 5_000, now)).toBe('即将')
    expect(formatRelativeTime(now + 120_000, now)).toBe('2 分钟后')
    expect(formatRelativeTime(now + 3 * 3_600_000, now)).toBe('3 小时后')
    expect(formatRelativeTime(now + 2 * 86_400_000, now)).toBe('2 天后')
    expect(formatRelativeTime(null, now)).toBe('—')
    expect(formatRelativeTime(undefined, now)).toBe('—')
    expect(formatRelativeTime(0, now)).toBe('—')
    expect(formatRelativeTime(Number.NaN, now)).toBe('—')
    expect(formatRelativeTime(null, now, '未知')).toBe('未知')
  })
})

describe('labels and tones', () => {
  it('has a Chinese label for every state and helper phase', () => {
    for (const state of ISLAND_STATES) {
      expect(STATE_LABELS[state]).toBeTruthy()
      expect(stateLabel(state)).toBe(STATE_LABELS[state])
    }
    expect(ISLAND_STATES).toEqual(['working', 'blocked', 'waiting', 'done', 'failed'])
    for (const phase of HELPER_PHASES) {
      expect(PHASE_LABELS[phase]).toBeTruthy()
      expect(phaseLabel(phase)).toBe(PHASE_LABELS[phase])
    }
    expect(HELPER_PHASES).toEqual([
      'idle',
      'downloading',
      'verifying',
      'ready',
      'starting',
      'running',
      'stopped',
      'error'
    ])
  })

  it('maps states to tones', () => {
    const expected: Record<AgentState, string> = {
      working: 'accent',
      blocked: 'warning',
      waiting: 'neutral',
      done: 'success',
      failed: 'danger'
    }
    for (const state of ISLAND_STATES) expect(stateTone(state)).toBe(expected[state])
    expect(stateTone('bogus' as AgentState)).toBe('neutral')
  })

  it('maps helper phases to tones', () => {
    const expected: Record<HelperPhase, string> = {
      idle: 'neutral',
      downloading: 'accent',
      verifying: 'accent',
      ready: 'accent',
      starting: 'accent',
      running: 'success',
      stopped: 'warning',
      error: 'danger'
    }
    for (const phase of HELPER_PHASES) expect(phaseTone(phase)).toBe(expected[phase])
  })

  it('provides labels for visibility modes, dock edges, platforms and sources', () => {
    expect(VISIBILITY_LABELS['when-minimized']).toBe('仅 Orca 最小化时')
    expect(VISIBILITY_LABELS['when-unfocused']).toBe('Orca 失去焦点时')
    expect(VISIBILITY_LABELS.always).toBe('始终显示')
    expect(DOCK_LABELS).toEqual({ left: '左侧', right: '右侧', top: '顶部', bottom: '底部' })
    expect(SORT_MODE_LABELS).toEqual({
      'status-recent': '按状态与最近活跃',
      'unread-first': '未读优先',
      recent: '仅按最近活跃'
    })
    expect(CAPSULE_HISTORY_WINDOW_LABELS).toEqual({
      '24h': '最近 24 小时',
      '7d': '最近 7 天',
      all: '全部历史'
    })
    expect(platformLabel('win32-x64')).toContain('Windows')
    expect(platformLabel('darwin-arm64')).toContain('Apple Silicon')
    expect(platformLabel('darwin-x64')).toContain('Intel')
    expect(platformLabel(null)).toBe('不支持的平台')
    expect(sourceLabel('custom')).toBe('自定义路径')
    expect(sourceLabel('cache')).toContain('已校验')
    expect(sourceLabel('none')).toBe('尚未就绪')
  })

  it('labels jump targets and returns empty text without one', () => {
    expect(targetLabel({ target: { type: 'terminal', terminalId: 't' } })).toBe('跳转到终端')
    expect(targetLabel({ target: { type: 'workspace', workspaceId: 'w' } })).toBe('打开工作区')
    expect(targetLabel({ target: { type: 'bot_chat', bot: 'b', chatId: 'c' } })).toBe('打开 Bot 会话')
    expect(targetLabel({ target: undefined })).toBe('')
  })
})

describe('botHint', () => {
  const now = 1_700_000_000_000
  it('escapes dynamic error text and relative time markup', () => {
    const hint = botHint(
      botMonitor({
        ok: false,
        lastError: '<img src=x onerror=alert(1)> & "quoted"',
        lastPolledAt: now - 30_000
      }),
      now
    )
    expect(hint).not.toContain('<img')
    expect(hint).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quoted&quot;')
    expect(hint).toContain('30 秒前')
    expect(hint).toContain(`（上次成功 <span data-relative-ts="${now - 30_000}">30 秒前</span>）`)
    expect(hint).toContain('轮询异常：')
  })

  it('escapes error text even without a previous successful poll', () => {
    const hint = botHint(botMonitor({ ok: false, lastError: '<script>alert(1)</script>', lastPolledAt: null }), now)
    expect(hint).toBe('轮询异常：&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('summarizes disabled, throttled and normal polling states', () => {
    expect(botHint(botMonitor({ enabled: false, lastError: 'ignored' }), now)).toBe(
      '已关闭：不会轮询 orca bot 列表。'
    )
    expect(botHint(botMonitor({ lastPolledAt: null }), now)).toBe('已监控 2 个 Bot · 3 条可见事项 · 尚未轮询')
    const throttled = botHint(
      botMonitor({ throttled: true, pollIntervalMs: 60_000, lastPolledAt: now - 3 * 60_000 }),
      now
    )
    expect(throttled).toContain('已自适应降频至 60 秒')
    expect(throttled).toContain(`<span data-relative-ts="${now - 3 * 60_000}">3 分钟前</span>`)
    expect(throttled).not.toContain('<script')
  })
})

describe('item helpers', () => {
  it('isUnreadFinished only matches unread done/failed rows', () => {
    expect(isUnreadFinished({ state: 'done', unread: true })).toBe(true)
    expect(isUnreadFinished({ state: 'failed', unread: true })).toBe(true)
    expect(isUnreadFinished({ state: 'done', unread: false })).toBe(false)
    expect(isUnreadFinished({ state: 'working', unread: true })).toBe(false)
    expect(isUnreadFinished({ state: 'blocked', unread: true })).toBe(false)
  })

  it('currentElapsed freezes finished rows and drifts active ones', () => {
    expect(currentElapsed({ state: 'working', elapsedMs: 5_000 }, 1000, 4000)).toBe(8_000)
    expect(currentElapsed({ state: 'blocked', elapsedMs: 0 }, 1000, 1000)).toBe(0)
    expect(currentElapsed({ state: 'done', elapsedMs: 5_000 }, 1000, 9000)).toBe(5_000)
    expect(currentElapsed({ state: 'failed', elapsedMs: 2_000 }, 1000, 9000)).toBe(2_000)
    expect(currentElapsed({ state: 'working', elapsedMs: 5_000 }, Number.NaN, 9000)).toBe(5_000)
    expect(currentElapsed({ state: 'working', elapsedMs: -10 }, 1000, 500)).toBe(0)
  })
})

describe('island scale slider input parsing', () => {
  it('maps exact percent inputs including 1.14 / 114 without snapping to 5% steps', () => {
    expect(parseScaleInputValue('114')).toBe(1.14)
    expect(parseScaleInputValue('80')).toBe(0.8)
    expect(parseScaleInputValue('60')).toBe(0.6)
    expect(parseScaleInputValue('130')).toBe(1.3)
    expect(parseScaleInputValue('113')).toBe(1.13)
    expect(parseScaleInputValue('115')).toBe(1.15)
    expect(parseScaleInputValue('112.9')).toBe(1.13)
  })

  it('clamps the percent range and falls back for non-finite raw values', () => {
    expect(parseScaleInputValue('59')).toBe(0.6)
    expect(parseScaleInputValue('131')).toBe(1.3)
    expect(parseScaleInputValue('')).toBe(0.8)
    expect(parseScaleInputValue('abc')).toBe(0.8)
    expect(parseScaleInputValue('NaN')).toBe(0.8)
    expect(parseScaleInputValue('Infinity')).toBe(0.8)
    expect(parseScaleInputValue('junk', 1.14)).toBe(1.14)
  })
})


function remoteMonitor(partial: Partial<RemoteMonitorView> = {}): RemoteMonitorView {
  return {
    enabled: true,
    ok: true,
    servers: 2,
    online: 1,
    backoff: 1,
    agents: 3,
    bots: 4,
    items: 5,
    lastPolledAt: 1_700_000_000_000,
    lastError: null,
    pollIntervalMs: 15_000,
    throttled: false,
    serverList: [],
    ...partial
  }
}

describe('remote server panel helpers', () => {
  it('labels and tones server states', () => {
    expect(remoteServerStateLabel('online')).toBe('在线')
    expect(remoteServerStateLabel('backoff')).toBe('退避中')
    expect(remoteServerStateLabel('offline')).toBe('离线')
    expect(remoteServerStateTone('online')).toBe('success')
    expect(remoteServerStateTone('backoff')).toBe('warning')
    expect(remoteServerStateTone('offline')).toBe('danger')
  })

  it('renders disabled, discovery-empty and summary hints', () => {
    const now = 1_700_000_010_000
    expect(remoteHint(undefined, now)).toContain('尚未发现')
    expect(remoteHint(remoteMonitor({ enabled: false }), now)).toContain('已关闭')
    expect(remoteHint(remoteMonitor({ servers: 0, online: 0, backoff: 0, lastPolledAt: null }), now)).toContain(
      '尚未发现'
    )
    const hint = remoteHint(remoteMonitor(), now)
    expect(hint).toContain('在线 1/2 台服务器')
    expect(hint).toContain('远程 Agent 3')
    expect(hint).toContain('远程 Bot 4')
    expect(hint).toContain('data-remote-relative-ts="1700000000000"')
    expect(hint).toContain('10 秒前')
  })

  it('shows throttling and escapes dynamic error text', () => {
    const now = 1_700_000_010_000
    const hint = remoteHint(
      remoteMonitor({
        throttled: true,
        pollIntervalMs: 60_000,
        lastError: '<img src=x onerror=alert(1)>'
      }),
      now
    )
    expect(hint).toContain('降频至 60 秒')
    expect(hint).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(hint).not.toContain('<img')
    const emptyWithError = remoteHint(
      remoteMonitor({ servers: 0, online: 0, backoff: 0, lastPolledAt: null, lastError: '<script>x</script>' }),
      now
    )
    expect(emptyWithError).toContain('发现异常')
    expect(emptyWithError).toContain('&lt;script&gt;')
    expect(emptyWithError).not.toContain('<script>')
  })
})

describe('localized formatting (en / zh-CN / ko / ja)', () => {
  it('formats elapsed durations per language', () => {
    expect(formatElapsed(42_000, 'en')).toBe('42s')
    expect(formatElapsed(192_000, 'en')).toBe('3m 12s')
    expect(formatElapsed(7_500_000, 'en')).toBe('2h 5m')
    expect(formatElapsed((3 * 24 + 4) * 3_600_000, 'en')).toBe('3d 4h')
    expect(formatElapsed(42_000, 'ko')).toBe('42초')
    expect(formatElapsed(192_000, 'ko')).toBe('3분 12초')
    expect(formatElapsed(7_500_000, 'ko')).toBe('2시간 5분')
    expect(formatElapsed(42_000, 'ja')).toBe('42秒')
    expect(formatElapsed(192_000, 'ja')).toBe('3分12秒')
    expect(formatElapsed(7_500_000, 'ja')).toBe('2時間5分')
    expect(formatElapsed(192_000, 'fr' as never)).toBe('3 分 12 秒')
  })

  it('formats relative timestamps per language', () => {
    const now = 1_700_000_000_000
    expect(formatRelativeTime(now - 2_000, now, '—', 'en')).toBe('just now')
    expect(formatRelativeTime(now - 30_000, now, '—', 'en')).toBe('30s ago')
    expect(formatRelativeTime(now - 5 * 60_000, now, '—', 'en')).toBe('5m ago')
    expect(formatRelativeTime(now + 120_000, now, '—', 'en')).toBe('in 2m')
    expect(formatRelativeTime(now - 2_000, now, '—', 'ko')).toBe('방금')
    expect(formatRelativeTime(now - 5 * 60_000, now, '—', 'ko')).toBe('5분 전')
    expect(formatRelativeTime(now + 2 * 86_400_000, now, '—', 'ko')).toBe('2일 후')
    expect(formatRelativeTime(now - 2_000, now, '—', 'ja')).toBe('たった今')
    expect(formatRelativeTime(now - 3 * 3_600_000, now, '—', 'ja')).toBe('3時間前')
    expect(formatRelativeTime(now + 5_000, now, '—', 'ja')).toBe('まもなく')
    expect(formatRelativeTime(null, now, 'n/a', 'en')).toBe('n/a')
  })

  it('localizes state, phase, visibility, dock, source, target and platform labels', () => {
    expect(stateLabel('working', 'en')).toBe('Working')
    expect(stateLabel('blocked', 'ko')).toBe('확인 필요')
    expect(stateLabel('done', 'ja')).toBe('完了')
    expect(phaseLabel('running', 'en')).toBe('Running')
    expect(phaseLabel('error', 'ko')).toBe('오류')
    expect(phaseLabel('idle', 'ja')).toBe('未ダウンロード')
    expect(VISIBILITY_LABELS['when-minimized']).toBe('仅 Orca 最小化时')
    expect(VISIBILITY_LABELS.always).toBe('始终显示')
    expect(DOCK_LABELS.left).toBe('左侧')
    expect(targetLabel({ target: { type: 'terminal', terminalId: 't' } }, 'en')).toBe('Open terminal')
    expect(targetLabel({ target: { type: 'bot_chat', bot: 'b', chatId: 'c' } }, 'ja')).toBe('Bot チャットを開く')
    expect(platformLabel(null, 'en')).toBe('Unsupported platform')
    expect(platformLabel('win32-x64', 'ja')).toBe('Windows x64')
    expect(sourceLabel('custom', 'ko')).toBe('사용자 지정 경로')
    expect(sourceLabel('cache', 'en')).toBe('Cached build (verified)')
  })

  it('escapes bot hints and keeps relative markup localized', () => {
    const now = 1_700_000_000_000
    const error = botHint(
      botMonitor({ ok: false, lastError: '<img src=x onerror=alert(1)>', lastPolledAt: now - 30_000 }),
      now,
      'en'
    )
    expect(error).not.toContain('<img')
    expect(error).toContain('Polling error: &lt;img src=x onerror=alert(1)&gt;')
    expect(error).toContain(`<span data-relative-ts="${now - 30_000}">30s ago</span>`)
    expect(botHint(botMonitor({ enabled: false }), now, 'ja')).toBe(
      'オフ：orca bot リストはポーリングされません。'
    )
    expect(botHint(botMonitor({ lastPolledAt: null }), now, 'ko')).toBe(
      'Bot 2개 모니터링 중 · 표시 항목 3개 · 아직 폴링하지 않음'
    )
    expect(botHint(botMonitor({ bots: 1, items: 1, lastPolledAt: null }), now, 'en')).toBe(
      'Monitoring 1 bot · 1 visible item · Not polled yet'
    )
    expect(botHint(botMonitor({ bots: 2, items: 1, lastPolledAt: null }), now, 'en')).toBe(
      'Monitoring 2 bots · 1 visible item · Not polled yet'
    )
  })
})

describe('formatBytes and cleanupResultNotice', () => {
  it('carries at unit boundaries without printing 1024 of a smaller unit', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(Number.NaN)).toBe('0 B')
    expect(formatBytes(1023.4)).toBe('1023 B')
    expect(formatBytes(1023.6)).toBe('1.0 KiB')
    expect(formatBytes(1024)).toBe('1.0 KiB')
    expect(formatBytes(1023.99 * 1024)).toBe('1.00 MiB')
    expect(formatBytes(1024 * 1024 - 1)).toBe('1.00 MiB')
    expect(formatBytes(1024 * 1024)).toBe('1.00 MiB')
    expect(formatBytes(1023.995 * 1024 * 1024)).toBe('1.00 GiB')
  })

  it('formats success, partial, skipped-only and nothing cleanup notices', () => {
    const base: HelperCleanupResult = {
      removedVersions: [],
      skippedVersions: [],
      freedBytes: 0,
      skippedFiles: [],
      skippedReasons: []
    }
    const nothing = cleanupResultNotice('zh-CN', base)
    expect(nothing).toEqual({ tone: 'info', text: '没有可清理的旧版本缓存。' })

    const done = cleanupResultNotice('zh-CN', {
      ...base,
      removedVersions: ['0.1.0', '0.2.1'],
      freedBytes: 3072
    })
    expect(done.tone).toBe('success')
    expect(done.text).toContain('0.1.0, 0.2.1')
    expect(done.text).toContain('3.0 KiB')

    const partial = cleanupResultNotice('en', {
      ...base,
      removedVersions: ['0.1.0'],
      skippedVersions: ['0.2.1'],
      freedBytes: 1024,
      skippedFiles: [
        { version: '0.2.1', file: 'locked.bin', code: 'remove_failed', detail: 'EACCES: permission denied' }
      ],
      skippedReasons: [{ version: '0.2.1', code: 'protected_custom_path' }]
    })
    expect(partial.tone).toBe('warning')
    expect(partial.text).toContain('0.1.0')
    expect(partial.text).toContain('0.2.1')
    expect(partial.text).toContain('0.2.1/locked.bin: delete failed (EACCES: permission denied)')
    expect(partial.text).toContain('0.2.1: protected by the custom Helper path')

    const skippedOnly = cleanupResultNotice('zh-CN', {
      ...base,
      skippedVersions: ['0.2.1'],
      skippedReasons: [{ version: '0.2.1', code: 'protected_custom_path' }]
    })
    expect(skippedOnly.tone).toBe('warning')
    expect(skippedOnly.text).toContain('未能清理旧版本：0.2.1')
    expect(skippedOnly.text).toContain('受自定义 Helper 路径保护')
    expect(skippedOnly.text).not.toContain('protected_custom_path')
    expect(skippedOnly.text).not.toContain('—')
    expect(skippedOnly.text).not.toContain('已清理旧版本')
  })

  it('localizes cleanup reason codes in all four languages with OS detail as supplement', () => {
    expect(cleanupReasonText('zh-CN', 'symbolic_link')).toBe('符号链接或目录联接（未跟随）')
    expect(cleanupReasonText('en', 'remove_failed', 'EACCES')).toBe('delete failed (EACCES)')
    expect(cleanupReasonText('ko', 'protected_custom_path')).toContain('사용자 지정')
    expect(cleanupReasonText('ja', 'outside_cache_root')).toContain('キャッシュルート')
    expect(cleanupReasonText('zh-CN', 'cache_root_symlink')).toContain('缓存根目录')
    expect(cleanupReasonText('zh-CN', 'unknown_code')).toBe('unknown_code')
  })
})
