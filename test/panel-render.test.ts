import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { describeRemoteBotItem } from '../src/main'
import { serverAvatarColor } from '../src/server-avatar'
import {
  PANEL_FOOTER_HTML,
  PANEL_SLOT_IDS,
  REMOTE_BOT_AVATAR_COLORS,
  itemRowSignature,
  helperDownloadDisabled,
  helperRedownloadDisabled,
  isHelperErrorForPanel,
  isInvalidCustomPathCode,
  isHelperNotInstalled,
  keyedItemRowSnapshots,
  normalizePanelSectionHtml,
  panelSectionHeaderInfo,
  panelItemGroups,
  panelSectionSignature,
  planKeyedItemRows,
  planPanelSlotUpdates,
  renderAgentBrandSvg,
  renderBrandMark,
  renderFatalNoOrca,
  renderFooter,
  renderHelper,
  renderItems,
  renderKpis,
  renderLoading,
  renderPanelSections,
  renderPanelSkeleton,
  renderRemoteBotAvatars,
  renderRemoteServers,
  renderTopbar,
  renderView,
  sanitizePanelMascots,
  type PanelNotice
} from '../src/panel/render'
import { reconcileChildOrder } from '../src/panel/reconcile'
import type { HelperStatusView, IslandItemView, IslandStateView, UiLanguage } from '../src/types'
import {
  allElements,
  byClass,
  byId,
  byTag,
  parseHtml,
  textAndAttrs,
  textOf,
  type DomNode
} from './helpers/html'

const NOW = 1_700_000_100_000

function xss(key: string): string {
  return `<img src=x onerror="window.__xss_${key}=1"><script>window.__xss_${key}=2</script>`
}

const FORBIDDEN_TAGS = new Set([
  'img',
  'script',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'base',
  'form'
])
const FORBIDDEN_ATTRS = new Set(['src', 'href', 'srcdoc', 'formaction', 'action'])

function assertSafeDom(root: DomNode, html: string): void {
  const elements = allElements(root)
  expect(elements.length).toBeGreaterThan(0)
  for (const el of elements) {
    expect(FORBIDDEN_TAGS.has(el.tag ?? ''), `forbidden tag <${el.tag}>`).toBe(false)
    for (const [name, value] of Object.entries(el.attrs)) {
      expect(name.startsWith('on'), `event-handler attr ${name} on <${el.tag}>`).toBe(false)
      expect(FORBIDDEN_ATTRS.has(name), `forbidden attr ${name} on <${el.tag}>`).toBe(false)
      expect(value.toLowerCase().includes('javascript:'), `javascript: URL in ${name}`).toBe(false)
    }
  }
  expect(html).not.toContain('http://')
  expect(html).not.toContain('https://')
}

function evilState(): IslandStateView {
  const item: IslandItemView = {
    id: xss('id'),
    kind: 'bot',
    source: 'bot_item',
    state: 'done',
    unread: true,
    title: xss('title'),
    subtitle: xss('subtitle'),
    agent: xss('agent'),
    workspaceId: 'ws-1',
    workspaceName: xss('workspace'),
    terminalId: 'term-1',
    question: xss('question'),
    botName: xss('botName'),
    itemNumber: xss('itemNumber') as unknown as number,
    messageCount: xss('messageCount') as unknown as number,
    tokens: 1234,
    elapsedMs: 1000,
    startedAt: NOW - 1000,
    updatedAt: NOW - 1000,
    finishedAt: NOW,
    target: { type: 'bot_chat', bot: 'reviewer', chatId: 'chat-1' }
  }
  const helper: HelperStatusView = {
    phase: xss('phase') as unknown as HelperStatusView['phase'],
    platform: 'win32-x64',
    supported: true,
    version: xss('version'),
    binaryPath: xss('binaryPath'),
    source: 'cache',
    cached: true,
    customPath: '',
    manifestReady: true,
    manifestDigest: xss('manifest'),
    running: true,
    pid: xss('pid') as unknown as number,
    readyAt: NOW - 1000,
    helperVersion: xss('helperVersion'),
    summary: xss('summary'),
    lastError: {
      code: xss('code'),
      title: xss('errorTitle'),
      message: xss('errorMsg'),
      unsignedGuidance: true,
      steps: [xss('step')],
      detail: xss('detail'),
      at: NOW
    }
  }
  return {
    generatedAt: NOW,
    protocolVersion: xss('protocol') as unknown as number,
    platform: 'win32-x64',
    islandVisible: true,
    degraded: true,
    degradedReason: xss('degradedReason'),
    counts: {
      working: xss('working') as unknown as number,
      blocked: 0,
      waiting: 0,
      done: 1,
      failed: 0,
      unreadDone: 1,
      needsYou: xss('needsYou') as unknown as number,
      total: xss('total') as unknown as number
    },
    items: [item],
    helper,
    helperVersion: xss('stateHelperVersion'),
    settings: {
      visibility: 'always',
      dockEdge: 'right',
      enableBotMonitor: true,
      enableRemoteMonitor: true,
      enableNotifications: true,
      helperBinaryPath: xss('helperPath'),
      islandScale: 1.15,
      sortMode: 'status-recent',
      capsuleHistoryWindow: '24h',
      language: 'zh-CN'
    },
    customPosition: null,
    botMonitor: {
      enabled: true,
      ok: false,
      bots: xss('bots') as unknown as number,
      needsYou: 0,
      items: xss('botItems') as unknown as number,
      lastPolledAt: xss('lastPolledAt') as unknown as number,
      lastError: xss('botError'),
      pollIntervalMs: 30_000,
      throttled: true
    },
    remoteMonitor: {
      enabled: true,
      ok: false,
      servers: 1,
      online: 0,
      backoff: 1,
      agents: xss('remoteAgents') as unknown as number,
      bots: xss('remoteBots') as unknown as number,
      items: xss('remoteItems') as unknown as number,
      lastPolledAt: xss('remoteLastPolledAt') as unknown as number,
      lastError: xss('remoteError'),
      pollIntervalMs: 15_000,
      throttled: false,
      serverList: [
        {
          id: xss('remoteId'),
          name: xss('remoteName'),
          state: 'backoff',
          consecutiveFailures: xss('remoteFailures') as unknown as number,
          nextRetryAt: NOW + 30_000,
          lastOkAt: xss('remoteLastOkAt') as unknown as number,
          lastError: xss('remoteServerError'),
          agents: xss('remoteServerAgents') as unknown as number
        }
      ]
    }
  }
}

const notice: PanelNotice = {
  tone: 'danger',
  text: xss('notice'),
  seq: 3
}

describe('panel render XSS regression (production templates)', () => {
  it('escapes every dynamic field in the full view and preserves malicious text literally', () => {
    const state = evilState()
    const pending = new Set([
      'refresh',
      'dismiss-all',
      'toggle',
      'visibility',
      'dockEdge',
      'botMonitor',
      'notifications',
      'helper-restart',
      'path'
    ])
    const html = renderView(state, {
      pending,
      notice,
      pathDraft: xss('pathDraft'),
      pathDirty: true,
      now: NOW
    })
    const doc = parseHtml(html)
    assertSafeDom(doc, html)

    // Every payload must survive as literal text or a literal attribute value
    // (never parsed into markup). This includes the full main template.
    const combined = textAndAttrs(doc)
    const keys = [
      'protocol',
      'notice',
      'working',
      'needsYou',
      'title',
      'subtitle',
      'agent',
      'workspace',
      'question',
      'botName',
      'itemNumber',
      'messageCount',
      'id',
      'version',
      'binaryPath',
      'manifest',
      'pid',
      'helperVersion',
      'summary',
      'code',
      'errorTitle',
      'errorMsg',
      'step',
      'detail',
      'pathDraft',
      'botError',
      'remoteAgents',
      'remoteBots',
      'remoteError',
      'remoteName',
      'remoteServerError',
      'remoteLastPolledAt'
    ]
    for (const key of keys) {
      expect(combined, key).toContain(xss(key))
    }

    // When no draft is being typed, the saved custom path is rendered and escaped.
    const savedPathHtml = renderView(
      { ...state, settings: { ...state.settings, helperBinaryPath: xss('helperPath') } },
      { pending, notice, pathDraft: null, pathDirty: false, now: NOW }
    )
    const savedPathDoc = parseHtml(savedPathHtml)
    assertSafeDom(savedPathDoc, savedPathHtml)
    expect(byId(savedPathDoc, 'helper-path-input')?.attrs.value).toBe(xss('helperPath'))
    expect(textAndAttrs(savedPathDoc)).toContain(xss('helperPath'))

    // Normal bot-monitor hint renders the bot/item counters and relative time.
    const botOkHtml = renderView(
      { ...state, botMonitor: { ...state.botMonitor, lastError: null } },
      { pending, notice, pathDraft: xss('pathDraft'), now: NOW }
    )
    const botOkDoc = parseHtml(botOkHtml)
    assertSafeDom(botOkDoc, botOkHtml)
    expect(textAndAttrs(botOkDoc)).toContain(xss('bots'))
    expect(textAndAttrs(botOkDoc)).toContain(xss('botItems'))
    expect(textAndAttrs(botOkDoc)).toContain(xss('lastPolledAt'))
    const relativeOk = allElements(botOkDoc).find((el) => 'data-relative-ts' in el.attrs)
    expect(relativeOk?.attrs['data-relative-ts']).toBe(xss('lastPolledAt'))

    // Targeted literal-text checks on the actual rendered elements.
    expect(byClass(doc, 'item-title')[0].children.map(textOf).join('')).toBe(xss('title'))
    expect(textOf(byClass(doc, 'item-question')[0])).toBe(xss('question'))
    expect(textOf(byClass(doc, 'error-msg')[0])).toBe(xss('errorMsg'))
    expect(textOf(byClass(doc, 'error-detail')[0])).toBe(xss('detail'))
    expect(textOf(byClass(doc, 'notice-body')[0])).toBe(xss('notice'))
    expect(textOf(byClass(doc, 'steps')[0])).toContain(xss('step'))
    expect(textOf(byClass(doc, 'helper-summary')[0])).toBe(xss('summary'))
    expect(textOf(byClass(doc, 'item-sub')[0])).toContain(xss('workspace'))
    expect(textOf(byClass(doc, 'item-sub')[0])).toContain(xss('agent'))
    expect(textOf(byClass(doc, 'item-sub')[0])).toContain(xss('subtitle'))
    expect(textOf(byClass(doc, 'item-meta')[0])).toContain(xss('itemNumber'))
    expect(textOf(byClass(doc, 'item-meta')[0])).toContain(xss('messageCount'))
    expect(textOf(byClass(doc, 'item-title-row')[0])).toContain(xss('botName'))
    expect(textOf(byClass(doc, 'brand-sub')[0])).toContain(xss('protocol'))
    expect(textOf(byClass(doc, 'banner-body')[0])).toContain('降级模式')
    expect(textOf(byClass(doc, 'footer-note')[0])).toContain('零遥测')
    expect(byClass(doc, 'kv-wide').map(textOf).join('\n')).toContain(xss('manifest'))
    expect(byClass(doc, 'kv-wide').map(textOf).join('\n')).toContain(xss('binaryPath'))
    expect(byClass(doc, 'pill').map(textOf).join('\n')).toContain(xss('pid'))
    expect(byClass(doc, 'pill').map(textOf).join('\n')).toContain(xss('helperVersion'))
    const pathInput = byId(doc, 'helper-path-input')
    expect(pathInput).not.toBeNull()
    expect(pathInput!.attrs.value).toBe(xss('pathDraft'))
    expect(byClass(doc, 'field-hint').map(textOf).join('\n')).toContain('有未保存的修改')

    // Malicious item id stays only in escaped data attributes.
    const itemEl = byClass(doc, 'item')[0]
    expect(itemEl.attrs['data-jump-id']).toBe(xss('id'))
    const buttons = byClass(doc, 'item-actions')[0]
    const actionButtons = allElements(buttons).filter((el) => el.tag === 'button')
    expect(actionButtons.length).toBeGreaterThanOrEqual(2)
    for (const button of actionButtons) {
      expect(button.attrs['data-id']).toBe(xss('id'))
    }
    // No payload ran or became executable.
    expect((globalThis as Record<string, unknown>).__xss_title).toBeUndefined()
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
  })

  it('escapes dynamic fields in non-running helper state, loading error and fatal template', () => {
    const state = evilState()
    const idle: IslandStateView = {
      ...state,
      helper: {
        ...state.helper,
        phase: 'error',
        running: false,
        pid: null,
        helperVersion: null,
        binaryPath: null,
        manifestDigest: null,
        manifestReady: false,
        summary: xss('idleSummary'),
        lastError: {
          code: xss('idleCode'),
          title: xss('idleTitle'),
          message: xss('idleMsg'),
          unsignedGuidance: false,
          at: NOW
        }
      },
      settings: { ...state.settings, helperBinaryPath: '' }
    }
    const helperHtml = renderHelper(idle, { pending: new Set(), pathDraft: xss('idlePath'), pathDirty: false })
    const helperDoc = parseHtml(helperHtml)
    assertSafeDom(helperDoc, helperHtml)
    expect(textAndAttrs(helperDoc)).toContain(xss('idleSummary'))
    expect(textAndAttrs(helperDoc)).toContain(xss('idleTitle'))
    expect(textAndAttrs(helperDoc)).toContain(xss('idlePath'))
    const download = allElements(helperDoc).find((el) => el.attrs['data-action'] === 'helper-download')
    expect(download).toBeDefined()
    expect(textOf(download!)).toContain('下载并启用桌面悬浮岛')
    expect(byId(helperDoc, 'helper-path-input')?.attrs.value).toBe(xss('idlePath'))

    const loadingHtml = renderLoading(false, xss('connectError'))
    const loadingDoc = parseHtml(loadingHtml)
    assertSafeDom(loadingDoc, loadingHtml)
    expect(textOf(byClass(loadingDoc, 'fatal-text')[0])).toBe(xss('connectError'))

    const spinnerHtml = renderLoading(true, null)
    const spinnerDoc = parseHtml(spinnerHtml)
    assertSafeDom(spinnerDoc, spinnerHtml)
    expect(textOf(byClass(spinnerDoc, 'fatal-title')[0])).toContain('正在加载')

    const emptyHtml = renderLoading(false, null)
    const emptyDoc = parseHtml(emptyHtml)
    assertSafeDom(emptyDoc, emptyHtml)
    expect(textOf(byClass(emptyDoc, 'fatal-title')[0])).toContain('暂无状态')

    const fatalHtml = renderFatalNoOrca()
    const fatalDoc = parseHtml(fatalHtml)
    assertSafeDom(fatalDoc, fatalHtml)
    expect(textOf(byClass(fatalDoc, 'fatal-title')[0])).toContain('请在 Orca 中打开此控制台')
  })

  it('renders buttons/labels consistently when pending flags are empty', () => {
    const state = evilState()
    state.helper.running = false
    state.helper.pid = null
    state.helper.lastError = null
    state.items = []
    state.counts.unreadDone = 0
    state.degraded = false
    const html = renderView(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    expect(byClass(doc, 'empty')[0]).toBeDefined()
    expect(textOf(byClass(doc, 'empty')[0])).toContain('岛上很安静')
    const buttons = allElements(doc).filter((el) => el.tag === 'button')
    expect(buttons.some((b) => b.attrs['data-action'] === 'refresh' && !('disabled' in b.attrs))).toBe(true)
    expect(buttons.some((b) => b.attrs['data-action'] === 'helper-download')).toBe(true)
    expect(buttons.some((b) => b.attrs['data-action'] === 'helper-restart')).toBe(true)
  })
})


// ---------------------------------------------------------------------------
// Bot avatars, free-position reset and island-size slider
// ---------------------------------------------------------------------------

const SAFE_PNG_URI = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x24]).toString('base64')}`
const SAFE_WEBP_URI = `data:image/webp;base64,${Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ').toString('base64')}`

function assertSafeAvatarDom(root: DomNode, html: string): void {
  const allowedImgAttrs = new Set(['class', 'src', 'alt', 'width', 'height', 'decoding'])
  for (const el of allElements(root)) {
    if (el.tag === 'img') {
      expect(el.attrs.class).toBe('item-avatar-img')
      for (const name of Object.keys(el.attrs)) {
        expect(allowedImgAttrs.has(name), `unexpected img attr ${name}`).toBe(true)
      }
      expect(el.attrs.src).toMatch(/^data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+$/)
      expect((el.attrs.src ?? '').length).toBeLessThanOrEqual(220 * 1024)
      expect(el.attrs.alt).toBe('')
      continue
    }
    expect(FORBIDDEN_TAGS.has(el.tag ?? ''), `forbidden tag <${el.tag}>`).toBe(false)
    for (const [name, value] of Object.entries(el.attrs)) {
      expect(name.startsWith('on'), `event-handler attr ${name} on <${el.tag}>`).toBe(false)
      expect(FORBIDDEN_ATTRS.has(name), `forbidden attr ${name} on <${el.tag}>`).toBe(false)
      expect(value.toLowerCase().includes('javascript:'), `javascript: URL in ${name}`).toBe(false)
    }
  }
  expect(html).not.toContain('http://')
  expect(html).not.toContain('https://')
}

function stateWithItems(items: IslandItemView[], patch: Partial<IslandStateView> = {}): IslandStateView {
  const base = evilState()
  return {
    ...base,
    degraded: false,
    degradedReason: null,
    settings: { ...base.settings, islandScale: 0.8 },
    items,
    counts: { working: items.length, blocked: 0, waiting: 0, done: 0, failed: 0, unreadDone: 0, needsYou: 0, total: items.length },
    ...patch
  }
}

function botRow(overrides: Partial<IslandItemView>): IslandItemView {
  return {
    id: 'bot:item:writer:1',
    kind: 'bot',
    source: 'bot_item',
    state: 'working',
    unread: false,
    title: 'Fictional task',
    botName: 'Writer',
    agent: 'claude',
    startedAt: NOW - 1000,
    updatedAt: NOW - 1000,
    elapsedMs: 1000,
    target: { type: 'bot_chat', bot: 'Writer', chatId: 'chat-1' },
    ...overrides
  }
}

describe('panel Bot avatars, custom position and island scale', () => {
  it('renders strict raster avatars as 24px circular images with validated background and safe fallbacks', () => {
    const items: IslandItemView[] = [
      botRow({ id: 'bot:item:writer:1', avatarKey: 'mascot:A1', avatarBg: '#AaBbCc', avatarEmoji: '🦄' }),
      botRow({ id: 'bot:item:writer:2', botName: 'Emoji Bot', avatarEmoji: '🤖' }),
      botRow({ id: 'bot:item:writer:3', botName: 'Initial Bot', agent: 'mystery' })
    ]
    const html = renderView(
      stateWithItems(items, { avatars: { 'mascot:A1': SAFE_PNG_URI, 'mascot:B2': SAFE_WEBP_URI } }),
      { now: NOW }
    )
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)

    const avatars = byClass(doc, 'item-avatar')
    expect(avatars).toHaveLength(3)
    expect(avatars[0].attrs.style).toBe('background-color:#AaBbCc')
    expect(textOf(avatars[0])).toBe('')
    const img = allElements(avatars[0]).find((el) => el.tag === 'img')!
    expect(img.attrs).toMatchObject({
      class: 'item-avatar-img',
      src: SAFE_PNG_URI,
      alt: '',
      width: '24',
      height: '24',
      decoding: 'sync'
    })
    expect('loading' in img.attrs).toBe(false)
    expect(byClass(doc, 'item-avatar-emoji')).toHaveLength(1)
    expect(textOf(avatars[1])).toBe('🤖')
    expect(byClass(doc, 'item-avatar-bot-fallback')).toHaveLength(1)
    expect(avatars[2].attrs.class).toBe('item-avatar item-avatar-bot-fallback')
    expect(byClass(doc, 'item-avatar-initial')).toHaveLength(0)
    expect(byClass(doc, 'item-avatar-img')).toHaveLength(1)

    // A WebP mapping also renders, and the image takes priority over emoji.
    const webpHtml = renderView(
      stateWithItems([botRow({ avatarKey: 'mascot:B2', avatarEmoji: '🦄' })], {
        avatars: { 'mascot:B2': SAFE_WEBP_URI }
      }),
      { now: NOW }
    )
    const webpDoc = parseHtml(webpHtml)
    assertSafeAvatarDom(webpDoc, webpHtml)
    expect(allElements(webpDoc).find((el) => el.tag === 'img')?.attrs.src).toBe(SAFE_WEBP_URI)
    expect(byClass(webpDoc, 'item-avatar-emoji')).toHaveLength(0)
  })

  it('rejects malicious avatar keys, backgrounds, emoji and data URIs', () => {
    const badItems: IslandItemView[] = [
      botRow({
        id: 'bot:item:x:1',
        avatarKey: xss('avatarKey'),
        avatarBg: 'red;background:url(javascript:alert(1))',
        avatarEmoji: xss('avatarEmoji').slice(0, 16)
      }),
      botRow({
        id: 'bot:item:x:2',
        avatarKey: 'mascot:A1',
        avatarBg: '#112233" onmouseover="alert(1)',
        avatarEmoji: '<b>💥</b>'
      }),
      botRow({
        id: 'bot:item:x:3',
        avatarKey: 'upload:v1:deadbeef',
        avatarBg: '#12345g',
        avatarEmoji: 'a\u0007b'
      }),
      botRow({
        id: 'bot:item:x:4',
        avatarKey: 'mascot:C3',
        avatarEmoji: 'x'.repeat(17)
      })
    ]
    const badAvatars = {
      'mascot:A1': 'javascript:alert(1)',
      'upload:v1:deadbeef': 'data:image/svg+xml;base64,PHN2Zz4=',
      'mascot:C3': `data:image/png;base64,AAAA" onerror="alert(1)`,
      'mascot:D4': 'https://example.invalid/a.webp',
      'mascot:E5': 'data:image/png,rawbytes',
      'mascot:F6': `data:image/png;base64,${'A'.repeat(220 * 1024)}`,
      __proto__: null
    } as unknown as Record<string, string>
    Object.assign(badAvatars, { [xss('avatarKey')]: SAFE_PNG_URI })

    const html = renderView(stateWithItems(badItems, { avatars: badAvatars }), { now: NOW })
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('data:image/svg+xml')
    expect(html).not.toContain('data:image/png;base64,AAAA')
    expect(html).not.toContain('onmouseover')
    expect(byClass(doc, 'item-avatar-img')).toHaveLength(0)
    const avatars = byClass(doc, 'item-avatar')
    expect(avatars).toHaveLength(4)
    // Emoji avatars carry no attacker-controlled style; SVG brand fallbacks
    // sit on the neutral CSS circle and never emit an inline background.
    expect(avatars[0].attrs.style).toBeUndefined()
    expect(avatars[1].attrs.style).toBeUndefined()
    for (const el of avatars.slice(2)) {
      expect(el.attrs.style).toBeUndefined()
    }
    // Short markup-like emoji strings stay literal text (escaped in HTML), while
    // invalid emoji fields fall back to the dedicated Bot glyph, never a brand mark.
    expect(textOf(avatars[0])).toBe(xss('avatarEmoji').slice(0, 16))
    expect(textOf(avatars[1])).toBe('<b>💥</b>')
    for (const avatar of avatars.slice(2)) {
      expect(avatar.attrs.class).toBe('item-avatar item-avatar-bot-fallback')
      expect(allElements(avatar).some((el) => el.tag === 'svg')).toBe(true)
    }
    // Non-object avatar maps degrade instead of throwing.
    for (const avatars of [null, [], 'x', 3] as unknown as IslandStateView['avatars'][]) {
      const fallbackHtml = renderView(stateWithItems(
        [botRow({ avatarKey: 'mascot:A1', avatarEmoji: '🤖' })],
        { avatars }
      ), { now: NOW })
      const fallbackDoc = parseHtml(fallbackHtml)
      assertSafeAvatarDom(fallbackDoc, fallbackHtml)
      expect(byClass(fallbackDoc, 'item-avatar-img')).toHaveLength(0)
      expect(textOf(byClass(fallbackDoc, 'item-avatar')[0])).toBe('🤖')
    }
  })

  it('shows the custom drag position hint and reset-centred control only when positioned', () => {
    const positioned = renderView(
      stateWithItems([botRow({})], { customPosition: { x: 123.4, y: -50.6 } }),
      { now: NOW }
    )
    const doc = parseHtml(positioned)
    assertSafeDom(doc, positioned)
    expect(byClass(doc, 'setting-hint').map(textOf).join('\n')).toContain('当前为自定义拖拽位置（123, -51）')
    const reset = allElements(doc).find((el) => el.attrs['data-action'] === 'reset-position')
    expect(reset).toBeDefined()
    expect(reset?.tag).toBe('button')
    expect(textOf(reset!)).toBe('重置居中')
    expect('disabled' in reset!.attrs).toBe(false)

    const pendingDoc = parseHtml(
      renderView(stateWithItems([botRow({})], { customPosition: { x: 123, y: -50 } }), {
        now: NOW,
        pending: new Set(['position-reset'])
      })
    )
    const pendingReset = allElements(pendingDoc).find((el) => el.attrs['data-action'] === 'reset-position')
    expect(pendingReset && 'disabled' in pendingReset.attrs).toBe(true)

    const docked = renderView(stateWithItems([botRow({})], { customPosition: null }), { now: NOW })
    const dockedDoc = parseHtml(docked)
    expect(byClass(dockedDoc, 'setting-hint').map(textOf).join('\n')).not.toContain('自定义拖拽位置')
    expect(allElements(dockedDoc).some((el) => el.attrs['data-action'] === 'reset-position')).toBe(false)
  })

  it('renders the island size slider with exact bounds, live readout and reset control', () => {
    const defaultHtml = renderView(
      stateWithItems([botRow({})], {
        settings: { ...evilState().settings, islandScale: 0.8 }
      }),
      { now: NOW }
    )
    const defaultDoc = parseHtml(defaultHtml)
    assertSafeDom(defaultDoc, defaultHtml)
    const input = byId(defaultDoc, 'setting-islandScale')
    expect(input).not.toBeNull()
    expect(input!.tag).toBe('input')
    expect(input!.attrs).toMatchObject({
      class: 'range',
      type: 'range',
      min: '60',
      max: '130',
      step: '1',
      value: '80',
      'data-setting': 'islandScale',
      'aria-label': '悬浮岛大小'
    })
    expect(textOf(byId(defaultDoc, 'setting-islandScale-value')!)).toBe('80%')
    expect(allElements(defaultDoc).some((el) => el.attrs['data-action'] === 'reset-scale')).toBe(false)
    expect(byClass(defaultDoc, 'setting-label').map(textOf)).toContain('悬浮岛大小')
    expect(byClass(defaultDoc, 'setting-hint').map(textOf).join('\n')).toContain('60%–130%')

    const customState = stateWithItems([botRow({})], {
      settings: { ...evilState().settings, islandScale: 1.15 }
    })
    const customHtml = renderView(customState, { now: NOW })
    const customDoc = parseHtml(customHtml)
    assertSafeDom(customDoc, customHtml)
    const customInput = byId(customDoc, 'setting-islandScale')!
    expect(customInput.attrs.value).toBe('115')
    expect(textOf(byId(customDoc, 'setting-islandScale-value')!)).toBe('115%')
    const resetScale = allElements(customDoc).find((el) => el.attrs['data-action'] === 'reset-scale')
    expect(resetScale).toBeDefined()
    expect(resetScale?.tag).toBe('button')
    expect(textOf(resetScale!)).toBe('重置')

    for (const invalid of [0.2, 2.1, Number.NaN, '1.0' as unknown as number]) {
      const invalidHtml = renderView(
        stateWithItems([botRow({})], { settings: { ...evilState().settings, islandScale: invalid } }),
        { now: NOW }
      )
      const invalidDoc = parseHtml(invalidHtml)
      assertSafeDom(invalidDoc, invalidHtml)
      expect(byId(invalidDoc, 'setting-islandScale')?.attrs.value, String(invalid)).toBe('80')
      expect(textOf(byId(invalidDoc, 'setting-islandScale-value')!)).toBe('80%')
      expect(allElements(invalidDoc).some((el) => el.attrs['data-action'] === 'reset-scale')).toBe(false)
    }
  })

  it('renders sortMode and capsuleHistoryWindow controls with Chinese labels and pending states', () => {
    const optionsOf = (doc: DomNode, id: string) =>
      byTag(byId(doc, id)!, 'option').map((option) => ({
        value: option.attrs.value,
        selected: 'selected' in option.attrs,
        label: textOf(option)
      }))

    const defaultHtml = renderView(stateWithItems([botRow({})]), { now: NOW })
    const defaultDoc = parseHtml(defaultHtml)
    assertSafeDom(defaultDoc, defaultHtml)
    const sort = byId(defaultDoc, 'setting-sortMode')!
    expect(sort.tag).toBe('select')
    expect(sort.attrs).toMatchObject({
      class: 'select',
      'data-setting': 'sortMode',
      'aria-label': '默认排序规则'
    })
    expect(optionsOf(defaultDoc, 'setting-sortMode')).toEqual([
      { value: 'status-recent', selected: true, label: '按状态与最近活跃' },
      { value: 'unread-first', selected: false, label: '未读优先' },
      { value: 'recent', selected: false, label: '仅按最近活跃' }
    ])
    const history = byId(defaultDoc, 'setting-capsuleHistoryWindow')!
    expect(history.tag).toBe('select')
    expect(history.attrs).toMatchObject({
      class: 'select',
      'data-setting': 'capsuleHistoryWindow',
      'aria-label': '悬浮岛胶囊历史范围'
    })
    expect(optionsOf(defaultDoc, 'setting-capsuleHistoryWindow')).toEqual([
      { value: '24h', selected: true, label: '最近 24 小时' },
      { value: '7d', selected: false, label: '最近 7 天' },
      { value: 'all', selected: false, label: '全部历史' }
    ])
    expect(byClass(defaultDoc, 'setting-label').map(textOf)).toEqual(
      expect.arrayContaining(['默认排序规则', '悬浮岛胶囊历史范围'])
    )

    const customHtml = renderView(
      stateWithItems([botRow({})], {
        settings: { ...evilState().settings, sortMode: 'recent', capsuleHistoryWindow: 'all' }
      }),
      { now: NOW }
    )
    const customDoc = parseHtml(customHtml)
    assertSafeDom(customDoc, customHtml)
    expect(optionsOf(customDoc, 'setting-sortMode').find((option) => option.selected)?.value).toBe('recent')
    expect(
      optionsOf(customDoc, 'setting-capsuleHistoryWindow').find((option) => option.selected)?.value
    ).toBe('all')
    const customHints = byClass(customDoc, 'setting-hint').map(textOf).join('\n')
    expect(customHints).toContain('需要你（待确认）> 等待中 优先，其余条目统一按最近活跃倒序')
    expect(customHints).toContain('显示全部已读历史')

    const pendingHtml = renderView(
      stateWithItems([botRow({})], {
        settings: { ...evilState().settings, sortMode: 'unread-first', capsuleHistoryWindow: '7d' }
      }),
      { now: NOW, pending: new Set(['sortMode', 'capsuleHistoryWindow']) }
    )
    const pendingDoc = parseHtml(pendingHtml)
    assertSafeDom(pendingDoc, pendingHtml)
    expect('disabled' in byId(pendingDoc, 'setting-sortMode')!.attrs).toBe(true)
    expect('disabled' in byId(pendingDoc, 'setting-capsuleHistoryWindow')!.attrs).toBe(true)
    expect(optionsOf(pendingDoc, 'setting-sortMode').find((option) => option.selected)?.value).toBe(
      'unread-first'
    )
    expect(
      optionsOf(pendingDoc, 'setting-capsuleHistoryWindow').find((option) => option.selected)?.value
    ).toBe('7d')
  })
})

describe('panel incremental skeleton, static agent brand avatars and slider precision', () => {
  const AGENT_SVG_BRANDS: Record<string, { viewBox: string; inks: string[] }> = {
    claude: { viewBox: '0 0 24 24', inks: ['#D97757'] },
    codex: { viewBox: '0 0 24 24', inks: ['currentColor'] },
    opencode: { viewBox: '0 0 512 512', inks: ['currentColor'] },
    copilot: { viewBox: '0 0 16 16', inks: ['currentColor'] },
    aider: { viewBox: '0 0 436 436', inks: ['currentColor'] },
    pi: { viewBox: '0 0 800 800', inks: ['currentColor'] },
    grok: { viewBox: '0 0 35 33', inks: ['currentColor'] },
    droid: { viewBox: '0 0 20 20', inks: ['#000', '#fff'] },
    omp: { viewBox: '0 0 64 64', inks: ['#9362f4'] },
    kilo: { viewBox: '0 0 512 512', inks: ['black', '#FAF74F'] }
  }
  const AGENT_SVG_AGENTS = Object.keys(AGENT_SVG_BRANDS)
  const AGENT_PNG_ONLY = [
    'antigravity',
    'hermes',
    'dsh',
    'deepseek',
    'cursor',
    'gemini',
    'kimi',
    'qwen',
    'qwen-code',
    'trae',
    'cline'
  ]

  function relativeState(): IslandStateView {
    const base = stateWithItems([botRow({ id: 'bot:item:writer:9', title: 'Alpha' })], {
      customPosition: { x: 12, y: 34 },
      settings: { ...evilState().settings, dockEdge: 'bottom', islandScale: 1.14 }
    })
    return {
      ...base,
      botMonitor: {
        ...base.botMonitor,
        enabled: true,
        ok: true,
        lastError: null,
        lastPolledAt: NOW - 5000,
        throttled: false,
        pollIntervalMs: 120_000
      }
    }
  }

  it('mounts a fixed eight-slot skeleton and maps every section to its slot', () => {
    expect(PANEL_SLOT_IDS).toEqual([
      'slot-topbar',
      'slot-notice',
      'slot-banner',
      'slot-kpis',
      'slot-items',
      'slot-settings',
      'slot-helper',
      'slot-footer'
    ])
    const skeleton = renderPanelSkeleton()
    const doc = parseHtml(skeleton)
    assertSafeDom(doc, skeleton)
    for (const slot of PANEL_SLOT_IDS) {
      expect(byId(doc, slot), slot).not.toBeNull()
      expect(byId(doc, slot)?.tag).toBe('div')
    }
    expect(byId(doc, 'panel-skeleton')).not.toBeNull()
    expect(renderFooter()).toBe(PANEL_FOOTER_HTML)

    const sections = renderPanelSections(relativeState(), { now: NOW })
    expect(Object.keys(sections).sort()).toEqual([...PANEL_SLOT_IDS].sort())
    expect(sections['slot-footer']).toBe(PANEL_FOOTER_HTML)
    expect(sections['slot-banner']).toBe('')
    expect(renderPanelSections({ ...relativeState(), degraded: true }, { now: NOW })['slot-banner']).not.toBe('')
    // Full renderView still embeds every section for the legacy/XSS templates.
    const full = renderView(relativeState(), { now: NOW })
    for (const slot of PANEL_SLOT_IDS) {
      expect(full, slot).toContain(sections[slot])
    }
  })

  it('normalizes clock-only text in signatures and ignores unchanged sections', () => {
    const itemsHtml = '<div class="item-meta"><span data-elapsed-id="a">42 秒</span></div>'
    expect(panelSectionSignature('slot-items', itemsHtml)).toBe(
      panelSectionSignature('slot-items', itemsHtml.replace('42 秒', '3 分钟'))
    )
    expect(panelSectionSignature('slot-items', itemsHtml)).not.toBe(
      panelSectionSignature('slot-items', itemsHtml.replace('data-elapsed-id="a"', 'data-elapsed-id="b"'))
    )
    expect(panelSectionSignature('slot-items', itemsHtml.replace('42 秒', '3 分钟'))).not.toBe(
      panelSectionSignature('slot-items', itemsHtml.replace('42 秒', '3 分钟').replace('class="item-meta"', 'class="item-meta changed"'))
    )
    const settingsHtml = '<span data-relative-ts="123">5 秒前</span>'
    expect(normalizePanelSectionHtml('slot-settings', settingsHtml)).toBe(
      '<span data-relative-ts="·">·</span>'
    )
    // Both the relative text and the lastPolledAt timestamp attribute are
    // normalized: a quiet poll updates the attribute/text in place instead of
    // rebuilding the settings slot.
    expect(panelSectionSignature('slot-settings', settingsHtml)).toBe(
      panelSectionSignature('slot-settings', settingsHtml.replace('5 秒前', '10 分钟前'))
    )
    expect(panelSectionSignature('slot-settings', settingsHtml)).toBe(
      panelSectionSignature('slot-settings', settingsHtml.replace('data-relative-ts="123"', 'data-relative-ts="124"'))
    )
    expect(panelSectionSignature('slot-settings', settingsHtml)).toBe(
      panelSectionSignature(
        'slot-settings',
        settingsHtml.replace('123', '999').replace('5 秒前', '12 分钟前')
      )
    )
    expect(normalizePanelSectionHtml('slot-footer', '<span data-elapsed-id="a">42 秒</span>')).toBe(
      '<span data-elapsed-id="a">42 秒</span>'
    )

    const state = relativeState()
    const early = renderPanelSections(state, { now: NOW })
    const later = renderPanelSections(state, { now: NOW + 600_000 })
    // Clock advance changes only relative-time text inside the settings slot.
    expect(early['slot-items']).toBe(later['slot-items'])
    expect(early['slot-settings']).not.toBe(later['slot-settings'])
    expect(panelSectionSignature('slot-settings', early['slot-settings'])).toBe(
      panelSectionSignature('slot-settings', later['slot-settings'])
    )
    const polledLater = renderPanelSections(
      { ...state, botMonitor: { ...state.botMonitor, lastPolledAt: NOW - 1000 } },
      { now: NOW + 600_000 }
    )
    expect(early['slot-settings']).not.toBe(polledLater['slot-settings'])
    expect(panelSectionSignature('slot-settings', early['slot-settings'])).toBe(
      panelSectionSignature('slot-settings', polledLater['slot-settings'])
    )
    // A new elapsedMs from a later snapshot changes items HTML text only; the
    // normalized signature stays equal so the slot is refreshed by tick().
    const elapsedState = {
      ...state,
      items: [botRow({ id: 'bot:item:writer:9', title: 'Alpha', elapsedMs: 5000 })]
    }
    const elapsedSections = renderPanelSections(elapsedState, { now: NOW })
    expect(early['slot-items']).not.toBe(elapsedSections['slot-items'])
    expect(panelSectionSignature('slot-items', early['slot-items'])).toBe(
      panelSectionSignature('slot-items', elapsedSections['slot-items'])
    )
  })

  it('plans only changed slots, preserves settings while dragging and updates everything on first mount', () => {
    const stateA = stateWithItems([botRow({ id: 'bot:item:writer:1', title: 'Alpha' })], {
      customPosition: { x: 12, y: 34 }
    })
    const sectionsA = renderPanelSections(stateA, { now: NOW })
    const first = planPanelSlotUpdates({}, sectionsA)
    expect(first.updates.map((update) => update.slot)).toEqual([...PANEL_SLOT_IDS])
    expect(Object.keys(first.signatures).sort()).toEqual([...PANEL_SLOT_IDS].sort())

    // Clock-only advance produces no updates at all: zero innerHTML rewrites.
    const clockOnly = planPanelSlotUpdates(first.signatures, renderPanelSections(stateA, { now: NOW + 300_000 }))
    expect(clockOnly.updates).toEqual([])

    // A title change touches only the items slot.
    const stateB = {
      ...stateA,
      items: [botRow({ id: 'bot:item:writer:1', title: 'Beta' })]
    }
    const sectionsB = renderPanelSections(stateB, { now: NOW + 300_000 })
    const titlePlan = planPanelSlotUpdates(first.signatures, sectionsB)
    expect(titlePlan.updates.map((update) => update.slot)).toEqual(['slot-items'])
    expect(titlePlan.updates[0].html).toBe(sectionsB['slot-items'])

    // Settings change while dragging the slider is deferred entirely.
    const stateC = { ...stateB, settings: { ...stateB.settings, islandScale: 1.14 } }
    const sectionsC = renderPanelSections(stateC, { now: NOW + 300_000 })
    const skipped = planPanelSlotUpdates(titlePlan.signatures, sectionsC, { skipSettings: true })
    expect(skipped.updates).toEqual([])
    expect(skipped.signatures['slot-settings']).toBe(titlePlan.signatures['slot-settings'])

    // When settings and items both change during a drag, only items update.
    const stateD = {
      ...stateB,
      settings: { ...stateB.settings, islandScale: 1.14 },
      items: [botRow({ id: 'bot:item:writer:1', title: 'Gamma' })]
    }
    const sectionsD = renderPanelSections(stateD, { now: NOW + 300_000 })
    const dragWithItems = planPanelSlotUpdates(titlePlan.signatures, sectionsD, { skipSettings: true })
    expect(dragWithItems.updates.map((update) => update.slot)).toEqual(['slot-items'])

    // Once the drag finishes the pending settings change lands.
    const afterDrag = planPanelSlotUpdates(dragWithItems.signatures, renderPanelSections(stateD, { now: NOW + 300_000 }))
    expect(afterDrag.updates.map((update) => update.slot)).toEqual(['slot-settings'])
    expect(afterDrag.updates[0].html).toContain('step="1"')
    expect(afterDrag.updates[0].html).toContain('value="114"')
  })

  it('drives incremental slot updates, keyed item rows and in-place clocks from panel/main.ts', () => {
    const panelMain = readFileSync(new URL('../src/panel/main.ts', import.meta.url), 'utf8')
    expect(panelMain).toContain('renderPanelSkeleton(uiLanguage())')
    expect(panelMain).toContain('planPanelSlotUpdates')
    expect(panelMain).toContain('skipSettings: sliderDragging')
    expect(panelMain).toContain('container.innerHTML = update.html')
    expect(panelMain).toContain('syncItemsSlot(container, current, update.html)')
    expect(panelMain).toContain('planKeyedItemRows(keyedItemSnapshots, state)')
    expect(panelMain).toContain('preserveAvatar')
    expect(panelMain).toContain('if (rowPlan.preserveAvatar && oldAvatar && newAvatar)')
    expect(panelMain).not.toContain('oldAvatar.outerHTML === newAvatar.outerHTML')
    expect(panelMain).toContain('rowEl.replaceChildren')
    expect(panelMain).toContain("import { reconcileChildOrder } from './reconcile'")
    const syncStart = panelMain.indexOf('function syncItemsSlot(')
    const syncEnd = panelMain.indexOf('\nfunction render()', syncStart)
    expect(syncStart).toBeGreaterThan(-1)
    expect(syncEnd).toBeGreaterThan(syncStart)
    const syncBody = panelMain.slice(syncStart, syncEnd)
    expect(syncBody.match(/reconcileChildOrder\(/g) ?? []).toHaveLength(2)
    expect(syncBody).toMatch(
      /reconcileChildOrder\(\s*card,\s*card\.querySelector<HTMLElement>\('\.card-header'\),\s*desiredGroups\s*\)/
    )
    expect(syncBody).toMatch(
      /reconcileChildOrder\(\s*rowContainer,\s*rowContainer === groupEl \? groupEl\.querySelector<HTMLElement>\('\.group-head'\) : null,\s*desiredRows\s*\)/
    )
    expect(syncBody).not.toContain('anchor')
    expect(syncBody).not.toMatch(/groupEl\.insertBefore\(rowEl,\s*anchor\)/)
    expect(syncBody).not.toMatch(/card\.insertBefore\(groupEl,\s*anchor\)/)
    expect(panelMain).toContain('if (document.activeElement !== el) el.focus({ preventScroll: true })')
    expect(panelMain).toContain("querySelectorAll<HTMLElement>('[data-elapsed-id]')")
    expect(panelMain).toContain("querySelectorAll<HTMLElement>('[data-relative-ts]')")
    expect(panelMain).toContain("el.dataset.relativeTs = nextTs")
    expect(panelMain).toContain('el.textContent = formatElapsed(currentElapsed(item, current.generatedAt, now), language)')
    expect(panelMain).toContain("el.textContent = formatRelativeTime(ts, now, '—', language)")
    expect(panelMain).not.toContain('root.innerHTML = renderView')
    expect(panelMain).not.toContain('renderView(')
    const panelStyles = readFileSync(new URL('../src/panel/styles.css', import.meta.url), 'utf8')
    expect(panelStyles).toContain('#panel-skeleton {')
    expect(panelStyles).toContain("[id^='slot-']")
    expect(panelStyles).toContain('display: flex;')
    expect(panelStyles).toContain('display: block;')
    expect(panelStyles).toContain("[id^='slot-']:empty")
    expect(panelStyles).not.toContain('display: contents')
  })

  it('plans keyed item DOM updates without replacing unchanged rows or avatars', () => {
    const baseItems = [
      botRow({ id: 'item-a', title: 'Alpha', state: 'working', avatarKey: 'mascot:A1', elapsedMs: 1000 }),
      botRow({ id: 'item-b', title: 'Beta', state: 'blocked', avatarKey: '', elapsedMs: 2000 }),
      botRow({ id: 'item-c', title: 'Gamma', state: 'done', unread: true, avatarKey: '', elapsedMs: 3000 })
    ]
    const stateA = stateWithItems(baseItems, { avatars: { 'mascot:A1': SAFE_PNG_URI } })
    const groups = panelItemGroups(stateA)
    expect(groups.map((group) => group.key)).toEqual(['attention', 'working', 'finished'])
    expect(groups.find((group) => group.key === 'attention')?.items.map((item) => item.id)).toEqual(['item-b'])
    expect(groups.find((group) => group.key === 'working')?.items.map((item) => item.id)).toEqual(['item-a'])
    expect(groups.find((group) => group.key === 'finished')?.items.map((item) => item.id)).toEqual(['item-c'])
    // Group membership lives on rendered rows/groups for keyed DOM lookup.
    const rendered = renderView(stateA, { now: NOW })
    expect(rendered).toContain('data-group="attention"')
    expect(rendered).toContain('data-group="working"')
    expect(rendered).toContain('data-group="finished"')
    expect(rendered).toContain('data-item-id="item-a"')

    const snapshotsA = keyedItemRowSnapshots(stateA)
    expect(snapshotsA.map((row) => [row.id, row.group])).toEqual([
      ['item-b', 'attention'],
      ['item-a', 'working'],
      ['item-c', 'finished']
    ])
    const firstPlan = planKeyedItemRows([], stateA)
    expect(firstPlan.rows.every((row) => row.action === 'create' && row.updateContent)).toBe(true)
    expect(firstPlan.removeIds).toEqual([])

    // Elapsed clock advances only: every row is keep (zero DOM replacement),
    // and row signatures stay stable.
    const elapsedState = stateWithItems(
      baseItems.map((item) => ({ ...item, elapsedMs: item.elapsedMs + 9000 })),
      { avatars: { 'mascot:A1': SAFE_PNG_URI } }
    )
    expect(itemRowSignature(baseItems[0], stateA)).toBe(itemRowSignature(elapsedState.items[0], elapsedState))
    const clockPlan = planKeyedItemRows(snapshotsA, elapsedState)
    expect(clockPlan.rows.map((row) => row.action)).toEqual(['keep', 'keep', 'keep'])
    expect(clockPlan.rows.every((row) => !row.updateContent)).toBe(true)
    expect(clockPlan.removeIds).toEqual([])

    // A title/state change on one row is an in-place update that preserves the
    // decoded avatar because its key/URI is unchanged; untouched rows stay keep.
    const updatedState = stateWithItems(
      baseItems.map((item) => (item.id === 'item-a' ? { ...item, title: 'Alpha 2' } : item)),
      { avatars: { 'mascot:A1': SAFE_PNG_URI } }
    )
    const updatePlan = planKeyedItemRows(snapshotsA, updatedState)
    const updated = updatePlan.rows.find((row) => row.id === 'item-a')!
    expect(updated.action).toBe('update')
    expect(updated.updateContent).toBe(true)
    expect(updated.preserveAvatar).toBe(true)
    expect(updatePlan.rows.filter((row) => row.id !== 'item-a').every((row) => row.action === 'keep')).toBe(true)
    expect(updatePlan.removeIds).toEqual([])

    // Changing state moves a row to another group; it is marked move and keeps
    // the same identity (so the DOM coordinator reuses the row node).
    const movedState = stateWithItems(
      [
        { ...baseItems[0], state: 'waiting' },
        baseItems[1],
        baseItems[2]
      ],
      { avatars: { 'mascot:A1': SAFE_PNG_URI } }
    )
    const movePlan = planKeyedItemRows(snapshotsA, movedState)
    const moved = movePlan.rows.find((row) => row.id === 'item-a')!
    expect(moved.group).toBe('waiting')
    expect(moved.action).toBe('move')
    expect(moved.updateContent).toBe(true)
    expect(moved.preserveAvatar).toBe(true)

    // Reordering within a group marks moved rows without changing ids.
    const reorderState = stateWithItems(
      [baseItems[0], baseItems[1], baseItems[2]],
      { avatars: { 'mascot:A1': SAFE_PNG_URI } }
    )
    const reorderBase = stateWithItems(
      [
        baseItems[0],
        botRow({ id: 'item-a2', title: 'Alpha 2', state: 'working', avatarKey: '', elapsedMs: 1000 }),
        baseItems[1],
        baseItems[2]
      ],
      { avatars: { 'mascot:A1': SAFE_PNG_URI } }
    )
    const reordered = stateWithItems(
      [
        botRow({ id: 'item-a2', title: 'Alpha 2', state: 'working', avatarKey: '', elapsedMs: 1000 }),
        baseItems[0],
        baseItems[1],
        baseItems[2]
      ],
      { avatars: { 'mascot:A1': SAFE_PNG_URI } }
    )
    const reorderPlan = planKeyedItemRows(keyedItemRowSnapshots(reorderBase), reordered)
    expect(reorderPlan.rows.find((row) => row.id === 'item-a')?.action).toBe('move')
    expect(reorderPlan.rows.find((row) => row.id === 'item-a2')?.action).toBe('move')
    expect(reorderPlan.removeIds).toEqual([])

    // Add + delete are represented explicitly.
    const addDeleteState = stateWithItems(
      [
        baseItems[0],
        baseItems[1],
        botRow({ id: 'item-new', title: 'New', state: 'done', unread: false, avatarKey: '', elapsedMs: 0 })
      ],
      { avatars: { 'mascot:A1': SAFE_PNG_URI } }
    )
    const addDeletePlan = planKeyedItemRows(snapshotsA, addDeleteState)
    expect(addDeletePlan.removeIds).toEqual(['item-c'])
    const addedRow = addDeletePlan.rows.find((row) => row.id === 'item-new')!
    expect(addedRow.action).toBe('create')
    expect(addedRow.updateContent).toBe(true)
    // Keep an unused variable reference out while documenting order stability.
    expect(reorderState.items[0].id).toBe('item-a')
  })

  it('rejects non-string agent values in brand lookup without throwing', () => {
    expect(renderAgentBrandSvg(undefined as unknown as string, '')).toBeNull()
    expect(renderAgentBrandSvg(null as unknown as string, '')).toBeNull()
    expect(renderAgentBrandSvg(42 as unknown as string, '')).toBeNull()
    expect(renderAgentBrandSvg({} as unknown as string, '')).toBeNull()
  })

  it('renders concise static inline SVG brand avatars with neutral circles and no xmlns or links', () => {
    for (const agent of AGENT_SVG_AGENTS) {
      const spec = AGENT_SVG_BRANDS[agent]
      const svg = renderAgentBrandSvg(agent, '')
      expect(svg, agent).not.toBeNull()
      expect(svg!, agent).toContain('class="item-avatar item-avatar-brand"')
      expect(svg!, agent).not.toContain('style="background-color')
      expect(svg!, agent).toContain(`<svg class="item-avatar-svg" viewBox="${spec.viewBox}"`)
      for (const ink of spec.inks) expect(svg!, agent).toContain(ink)
      expect(svg!, agent).not.toContain('xmlns')
      expect(svg!, agent).not.toContain('http://')
      expect(svg!, agent).not.toContain('https://')
      expect(svg!, agent).not.toContain('<script')
      expect(svg!, agent).not.toContain('onerror')
      expect(svg!, agent).not.toContain('gradient')
      const doc = parseHtml(svg!)
      assertSafeDom(doc, svg!)
      expect(byClass(doc, 'item-avatar-brand')).toHaveLength(1)
      expect(allElements(doc).some((el) => el.tag === 'svg')).toBe(true)
      expect(allElements(doc).some((el) => 'xmlns' in el.attrs)).toBe(false)
    }
    // SVG aliases resolve to the same static glyph; PNG-only keys stay out of
    // the inline SVG path (they arrive through `state.avatars`).
    expect(renderAgentBrandSvg('claude-code', '')).toBe(renderAgentBrandSvg('claude', ''))
    expect(renderAgentBrandSvg('claude-agent-teams', '')).toBe(renderAgentBrandSvg('claude', ''))
    expect(renderAgentBrandSvg('Claude Code', '')).toBe(renderAgentBrandSvg('claude', ''))
    expect(renderAgentBrandSvg('openai', '')).toBe(renderAgentBrandSvg('codex', ''))
    expect(renderAgentBrandSvg('opencode2', '')).toBe(renderAgentBrandSvg('opencode', ''))
    expect(renderAgentBrandSvg('MysteryAgent', '')).toBeNull()
    expect(renderAgentBrandSvg('', '')).toBeNull()
    for (const agent of AGENT_PNG_ONLY) {
      expect(renderAgentBrandSvg(agent, ''), agent).toBeNull()
    }

    const html = renderView(
      stateWithItems([
        botRow({ id: 'agent-row', kind: 'agent', source: 'terminal', botName: undefined as unknown as string, agent: 'claude' }),
        // A Bot without raster/emoji avatar gets the dedicated Bot glyph, not an agent brand.
        botRow({ id: 'bot-brand-row', kind: 'bot', source: 'bot_item', agent: 'codex', botName: 'Codex Bot' })
      ]),
      { now: NOW }
    )
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    const avatars = byClass(doc, 'item-avatar-brand')
    expect(avatars).toHaveLength(1)
    for (const avatar of avatars) {
      expect(allElements(avatar).some((el) => el.tag === 'svg')).toBe(true)
      expect(allElements(avatar).some((el) => el.tag === 'img')).toBe(false)
      expect(avatar.attrs.style).toBeUndefined()
    }
    const botFallback = byClass(doc, 'item-avatar-bot-fallback')
    expect(botFallback).toHaveLength(1)
    expect(textOf(botFallback[0])).toBe('')
    expect(allElements(botFallback[0]).some((el) => el.tag === 'svg')).toBe(true)
    expect(botFallback[0].attrs.style).toBeUndefined()
    const panelStyles = readFileSync(new URL('../src/panel/styles.css', import.meta.url), 'utf8')
    expect(panelStyles).toContain('--ai-brand-bg: #222733;')
    expect(panelStyles).toContain('--ai-brand-ink: #f4f4f5;')
    expect(panelStyles).toContain('--ai-brand-bg: #ffffff;')
    expect(panelStyles).toContain('--ai-brand-ink: #18181b;')
    expect(panelStyles).toContain('box-shadow: inset 0 0 0 1px var(--ai-brand-border);')
    expect(panelStyles).not.toContain('#D97757')
    expect(panelStyles).not.toContain('color: #ffffff;')
    expect(panelStyles).not.toContain('color: var(--ai-primary);')
    expect(panelStyles).toContain('width: 16px;')
    expect(panelStyles).toContain('height: 16px;')
    // PNG brand avatars are contained at 68% inside the neutral circle; Bot
    // avatars keep their full-bleed cover treatment.
    expect(panelStyles).toContain('object-fit: cover;')
    expect(panelStyles).toContain('object-fit: contain;')
    expect(panelStyles).toContain('width: 68%;')
    expect(panelStyles).toContain('height: 68%;')
    expect(panelStyles).toContain('.item-avatar-brand-img.item-avatar-brand-fullbleed .item-avatar-img')
    expect(panelStyles).toContain('width: 100%;')
    expect(panelStyles).toContain('height: 100%;')
    // The full HTML uses no external URLs or lazy-loaded data images.
    expect(html).not.toContain('loading="lazy"')
    const renderSource = readFileSync(new URL('../src/panel/render.ts', import.meta.url), 'utf8')
    expect(renderSource).not.toContain('loading="lazy"')
    expect(renderSource).toContain('decoding="sync"')
  })

  it('renders PNG brand avatars from state.avatars with pending placeholders and Bot avatar protection', () => {
    const items: IslandItemView[] = [
      botRow({
        id: 'agent-antigravity',
        kind: 'agent',
        source: 'terminal',
        agent: 'antigravity',
        botName: undefined as unknown as string,
        avatarKey: 'brand:antigravity'
      }),
      botRow({
        id: 'agent-hermes',
        kind: 'agent',
        source: 'terminal',
        agent: 'hermes',
        botName: undefined as unknown as string,
        avatarKey: 'brand:hermes',
        avatarBg: '#f8fafc'
      }),
      botRow({
        id: 'agent-dsh-pending',
        kind: 'agent',
        source: 'terminal',
        agent: 'dsh',
        botName: undefined as unknown as string,
        avatarKey: 'brand:dsh'
      }),
      botRow({
        id: 'bot-mascot',
        kind: 'bot',
        source: 'bot_item',
        avatarKey: 'mascot:A1',
        avatarBg: '#112233'
      })
    ]
    const state = stateWithItems(items, {
      avatars: {
        'brand:antigravity': SAFE_PNG_URI,
        'brand:hermes': SAFE_WEBP_URI,
        'mascot:A1': SAFE_PNG_URI
      }
    })
    const html = renderView(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)
    const brandImages = byClass(doc, 'item-avatar-brand-img')
    expect(brandImages).toHaveLength(2)
    expect(brandImages[0].attrs.style).toBeUndefined()
    expect(brandImages[1].attrs.style).toBe('background-color:#f8fafc')
    // Opaque/framed square tiles (Hermes) render full-bleed as a circle;
    // transparent marks (Antigravity) keep the 68% contained treatment.
    expect(brandImages[0].attrs.class).toBe('item-avatar item-avatar-brand-img')
    expect(brandImages[1].attrs.class).toBe(
      'item-avatar item-avatar-brand-img item-avatar-brand-fullbleed'
    )
    for (const avatar of brandImages) {
      const img = allElements(avatar).find((el) => el.tag === 'img')!
      expect(img.attrs.class).toBe('item-avatar-img')
      expect(img.attrs.src).toMatch(/^data:image\/(?:png|webp);base64,/)
    }
    // Missing data URI → neutral placeholder, never the old hand-drawn glyph.
    const pending = byClass(doc, 'item-avatar-brand-pending')
    expect(pending).toHaveLength(1)
    expect(pending[0].attrs.style).toBeUndefined()
    expect(textOf(pending[0])).toBe('D')
    expect(allElements(pending[0]).some((el) => el.tag === 'svg')).toBe(false)
    // Bot raster avatars stay full-bleed: no brand class, validated background.
    const mascot = byClass(doc, 'item-avatar').find(
      (el) =>
        el.attrs.class === 'item-avatar' &&
        allElements(el).some((child) => child.tag === 'img' && child.attrs.src === SAFE_PNG_URI)
    )!
    expect(mascot.attrs.class).toBe('item-avatar')
    expect(mascot.attrs.style).toBe('background-color:#112233')

    // Keyed rows see the avatar change when state.avatars arrives later.
    const pendingState = stateWithItems([items[2]], { avatars: {} })
    const arrivedState = stateWithItems([items[2]], { avatars: { 'brand:dsh': SAFE_PNG_URI } })
    const before = keyedItemRowSnapshots(pendingState)
    const plan = planKeyedItemRows(before, arrivedState)
    expect(plan.rows[0].avatarSignature).not.toBe(before[0].avatarSignature)
    expect(plan.rows[0].preserveAvatar).toBe(false)
    expect(plan.rows[0].action).toBe('update')
  })

  it('renders PNG brand avatars on Bot rows from state.avatars with neutral pending fallback', () => {
    const items: IslandItemView[] = [
      botRow({
        id: 'bot:item:antigravity-bot:1',
        botName: 'Antigravity Bot',
        agent: 'antigravity',
        avatarKey: 'brand:antigravity'
      }),
      botRow({
        id: 'bot:item:hermes-bot:2',
        botName: 'Hermes Bot',
        agent: 'hermes',
        avatarKey: 'brand:hermes',
        avatarBg: '#f8fafc'
      }),
      botRow({
        id: 'bot:item:dsh-bot:3',
        botName: 'DeepSeek Bot',
        agent: 'dsh',
        avatarKey: 'brand:dsh'
      })
    ]
    const state = stateWithItems(items, {
      avatars: {
        'brand:antigravity': SAFE_PNG_URI,
        'brand:hermes': SAFE_PNG_URI
      }
    })
    const html = renderView(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)
    const brandImages = byClass(doc, 'item-avatar-brand-img')
    expect(brandImages).toHaveLength(2)
    expect(brandImages[0].attrs.class).toBe('item-avatar item-avatar-brand-img')
    expect(brandImages[1].attrs.class).toBe(
      'item-avatar item-avatar-brand-img item-avatar-brand-fullbleed'
    )
    expect(brandImages[1].attrs.style).toBe('background-color:#f8fafc')
    for (const avatar of brandImages) {
      const img = allElements(avatar).find((el) => el.tag === 'img')!
      expect(img.attrs.class).toBe('item-avatar-img')
      expect(img.attrs.src).toBe(SAFE_PNG_URI)
    }
    // Missing data URI on a Bot row never renders a brand pending glyph or brand
    // SVG: it falls back to the dedicated Bot icon.
    expect(byClass(doc, 'item-avatar-brand-pending')).toHaveLength(0)
    const botFallback = byClass(doc, 'item-avatar-bot-fallback')
    expect(botFallback).toHaveLength(1)
    expect(botFallback[0].attrs.style).toBeUndefined()
    expect(allElements(botFallback[0]).some((el) => el.tag === 'svg')).toBe(true)
    expect(textOf(botFallback[0])).toBe('')
  })

  it('shows the exact 114% slider value for islandScale 1.14 with step 1', () => {
    const state = stateWithItems([botRow({})], {
      settings: { ...evilState().settings, islandScale: 1.14 }
    })
    const html = renderView(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    const input = byId(doc, 'setting-islandScale')!
    expect(input.attrs).toMatchObject({
      type: 'range',
      min: '60',
      max: '130',
      step: '1',
      value: '114'
    })
    expect(textOf(byId(doc, 'setting-islandScale-value')!)).toBe('114%')
    expect(byClass(doc, 'setting-hint').map(textOf).join('\n')).toContain('60%–130%')
  })
})

class FakeNode {
  parentNode: FakeNode | null = null
  children: FakeNode[] = []
  insertCalls = 0

  constructor(readonly name: string) {}

  get firstChild(): FakeNode | null {
    return this.children[0] ?? null
  }

  get nextSibling(): FakeNode | null {
    const parent = this.parentNode
    if (!parent) return null
    const index = parent.children.indexOf(this)
    return index >= 0 && index + 1 < parent.children.length ? parent.children[index + 1] : null
  }

  insertBefore(node: FakeNode, child: FakeNode | null): FakeNode {
    this.insertCalls += 1
    if (node === child) return node
    if (node.parentNode) {
      const oldIndex = node.parentNode.children.indexOf(node)
      if (oldIndex >= 0) node.parentNode.children.splice(oldIndex, 1)
    }
    node.parentNode = this
    let index = child ? this.children.indexOf(child) : this.children.length
    if (index < 0) index = this.children.length
    this.children.splice(index, 0, node)
    return node
  }
}

function fakeParent(childNames: string[]): {
  parent: FakeNode
  node: (name: string) => FakeNode
  names: () => string[]
} {
  const parent = new FakeNode('parent')
  const nodes = new Map<string, FakeNode>()
  for (const name of childNames) {
    const child = new FakeNode(name)
    child.parentNode = parent
    parent.children.push(child)
    nodes.set(name, child)
  }
  return {
    parent,
    node: (name: string) => {
      let found = nodes.get(name)
      if (!found) {
        found = new FakeNode(name)
        nodes.set(name, found)
      }
      return found
    },
    names: () => parent.children.map((child) => child.name)
  }
}

function expectLinked(parent: FakeNode, expectedNames: string[]): void {
  expect(parent.children.map((child) => child.name)).toEqual(expectedNames)
  let cursor = parent.firstChild
  for (const name of expectedNames) {
    expect(cursor?.name).toBe(name)
    expect(cursor?.parentNode).toBe(parent)
    cursor = cursor?.nextSibling ?? null
  }
  expect(cursor).toBeNull()
}

describe('panel keyed child-order reconciliation', () => {
  it('keeps an unchanged order with zero insertBefore calls', () => {
    const { parent, node, names } = fakeParent(['A', 'B'])
    const moves = reconcileChildOrder(parent, null, [node('A'), node('B')])
    expect(moves).toBe(0)
    expect(parent.insertCalls).toBe(0)
    expect(names()).toEqual(['A', 'B'])
    expectLinked(parent, ['A', 'B'])
  })

  it('appends trailing nodes strictly in order', () => {
    const { parent, node, names } = fakeParent(['A'])
    const moves = reconcileChildOrder(parent, null, [node('A'), node('B'), node('C')])
    expect(moves).toBe(2)
    expect(parent.insertCalls).toBe(2)
    expect(names()).toEqual(['A', 'B', 'C'])
    expectLinked(parent, ['A', 'B', 'C'])
  })

  it('prepends a head node without reversing the existing tail', () => {
    const { parent, node, names } = fakeParent(['A', 'B'])
    const moves = reconcileChildOrder(parent, null, [node('C'), node('A'), node('B')])
    expect(moves).toBe(1)
    expect(parent.insertCalls).toBe(1)
    expect(names()).toEqual(['C', 'A', 'B'])
    expectLinked(parent, ['C', 'A', 'B'])
  })

  it('fully reverses nodes with the minimum moves', () => {
    const { parent, node, names } = fakeParent(['A', 'B', 'C'])
    const moves = reconcileChildOrder(parent, null, [node('C'), node('B'), node('A')])
    expect(moves).toBe(2)
    expect(parent.insertCalls).toBe(2)
    expect(names()).toEqual(['C', 'B', 'A'])
    expectLinked(parent, ['C', 'B', 'A'])
  })

  it('reorders groups from working to attention/working/finished', () => {
    const { parent, node, names } = fakeParent(['working'])
    const moves = reconcileChildOrder(parent, null, [
      node('attention'),
      node('working'),
      node('finished')
    ])
    expect(moves).toBe(2)
    expect(parent.insertCalls).toBe(2)
    expect(names()).toEqual(['attention', 'working', 'finished'])
    expectLinked(parent, ['attention', 'working', 'finished'])
  })

  it('keeps trailing whitespace after reordered rows when using an afterNode', () => {
    const { parent, node, names } = fakeParent(['header', 'A', 'ws'])
    const moves = reconcileChildOrder(parent, node('header'), [node('A'), node('B')])
    expect(moves).toBe(1)
    expect(parent.insertCalls).toBe(1)
    expect(names()).toEqual(['header', 'A', 'B', 'ws'])
    expectLinked(parent, ['header', 'A', 'B', 'ws'])
  })

  it('falls back to firstChild when afterNode is not a child of parent', () => {
    const detached = fakeParent(['A', 'B'])
    const orphan = new FakeNode('orphan')
    expect(reconcileChildOrder(detached.parent, orphan, [detached.node('A'), detached.node('B')])).toBe(0)
    expect(detached.parent.insertCalls).toBe(0)
    expectLinked(detached.parent, ['A', 'B'])

    const foreignParent = fakeParent(['X'])
    const foreign = foreignParent.node('X')
    const moves = reconcileChildOrder(detached.parent, foreign, [detached.node('B'), detached.node('A')])
    expect(moves).toBe(1)
    expect(detached.parent.insertCalls).toBe(1)
    expectLinked(detached.parent, ['B', 'A'])
    expectLinked(foreignParent.parent, ['X'])
  })
})

// ---------------------------------------------------------------------------
// Control panel brand mark (Issue #15)
// ---------------------------------------------------------------------------

describe('panel brand mark', () => {
  const LEGACY_ISLAND_PATHS = [
    'M12 3l8 4.5-8 4.5-8-4.5L12 3z',
    'M4 12l8 4.5 8-4.5',
    'M4 16.5L12 21l8-4.5'
  ]

  it('renders the Agent Island card-and-capsule inline SVG brand mark with no unsafe SVG features', () => {
    const html = renderBrandMark()
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    expect(byClass(doc, 'brand-mark')).toHaveLength(1)
    const svgs = allElements(doc).filter((el) => el.tag === 'svg')
    expect(svgs).toHaveLength(1)
    expect(svgs[0].attrs.class).toBe('brand-mark-svg')
    expect(svgs[0].attrs.viewbox).toBe('0 0 30 30')
    expect(svgs[0].attrs.width).toBe('30')
    expect(svgs[0].attrs.height).toBe('30')

    // Pure static vectors only: no namespace, links, scripts, event handlers,
    // foreignObject, embedded HTML or external paint servers.
    expect(html).not.toContain('xmlns')
    expect(html).not.toContain('http://')
    expect(html).not.toContain('https://')
    expect(html.toLowerCase()).not.toContain('<script')
    expect(html.toLowerCase()).not.toContain('<foreignobject')
    expect(html.toLowerCase()).not.toContain('<image')
    expect(html.toLowerCase()).not.toContain('<use')
    expect(html).not.toMatch(/\son[a-z]+\s*=/i)
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('url(')
    expect(html).not.toContain('style=')
    expect(allElements(doc).every((el) => el.tag === 'div' || el.tag === 'svg' || el.tag === 'rect' || el.tag === 'circle')).toBe(true)

    // Product icon motifs: left task card, right tall white capsule, status dots
    // (orange / teal ring / blue) and a green completion dot.
    const rects = allElements(doc).filter((el) => el.tag === 'rect')
    expect(rects.some((el) => el.attrs.x === '4.4' && el.attrs.y === '8.2' && el.attrs.fill === '#0b1f3f')).toBe(true)
    expect(rects.some((el) => el.attrs.x === '18' && el.attrs.y === '5.6' && el.attrs.rx === '3.4' && el.attrs.fill === '#f7fbff')).toBe(true)
    const circles = allElements(doc).filter((el) => el.tag === 'circle')
    expect(circles.some((el) => el.attrs.fill === '#ff7a45')).toBe(true)
    expect(circles.some((el) => el.attrs.fill === '#12b8a6')).toBe(true)
    expect(circles.some((el) => el.attrs.fill === '#3f8cff')).toBe(true)
    expect(circles.some((el) => el.attrs.fill === '#2bd17e')).toBe(true)
    // The capsule status dots share one vertical axis; the completion dot sits
    // at its top-right shoulder.
    const capsuleDots = circles.filter((el) => el.attrs.cx === '21.4')
    expect(capsuleDots).toHaveLength(4)
    expect(circles.some((el) => el.attrs.cx === '25.2' && el.attrs.cy === '6.7' && el.attrs.fill === '#2bd17e')).toBe(true)
  })

  it('replaces the legacy island diamond icon in renderTopbar without touching brand text or actions', () => {
    const state = evilState()
    const html = renderTopbar(state)
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    const marks = byClass(doc, 'brand-mark')
    expect(marks).toHaveLength(1)
    const markSvgs = allElements(marks[0]).filter((el) => el.tag === 'svg')
    expect(markSvgs).toHaveLength(1)
    expect(markSvgs[0].attrs.class).toBe('brand-mark-svg')
    expect(markSvgs[0].attrs.viewbox).toBe('0 0 30 30')
    for (const legacy of LEGACY_ISLAND_PATHS) {
      expect(html).not.toContain(legacy)
    }
    // No generic `.icon` wrapper / three-layer diamond glyph remains in the mark.
    expect(marks[0].children.map((child) => child.tag)).toEqual(['svg'])
    expect(allElements(marks[0]).some((el) => el.tag === 'path')).toBe(false)

    expect(textOf(byClass(doc, 'brand-title')[0])).toBe('Agent Island')
    expect(textOf(byClass(doc, 'brand-sub')[0])).toContain('v0.2.7')
    expect(textOf(byClass(doc, 'brand-sub')[0])).toContain(xss('protocol'))
    expect(allElements(doc).some((el) => el.attrs['data-action'] === 'refresh')).toBe(true)

    const viewHtml = renderView(state, { now: NOW })
    const viewDoc = parseHtml(viewHtml)
    assertSafeDom(viewDoc, viewHtml)
    expect(byClass(viewDoc, 'brand-mark')).toHaveLength(1)
    for (const legacy of LEGACY_ISLAND_PATHS) {
      expect(viewHtml).not.toContain(legacy)
    }
  })

  it('sizes the 30px brand mark and keeps dark/light theme contrast in panel styles', () => {
    const panelStyles = readFileSync(new URL('../src/panel/styles.css', import.meta.url), 'utf8')
    const darkRule = /(?:^|\n)\.brand-mark\s*\{([^}]*)\}/.exec(panelStyles)
    expect(darkRule).not.toBeNull()
    expect(darkRule![1]).toMatch(/(?:^|\n)\s*width:\s*30px;/)
    expect(darkRule![1]).toMatch(/(?:^|\n)\s*height:\s*30px;/)
    expect(darkRule![1]).toContain('linear-gradient(')
    expect(darkRule![1]).not.toContain('--orca-primary')
    expect(darkRule![1]).not.toContain('#7c3aed')
    expect(darkRule![1]).toContain('inset 0 0 0 1px rgba(255, 255, 255, 0.16)')

    const svgRule = /(?:^|\n)\.brand-mark-svg\s*\{([^}]*)\}/.exec(panelStyles)
    expect(svgRule).not.toBeNull()
    expect(svgRule![1]).toMatch(/(?:^|\n)\s*width:\s*30px;/)
    expect(svgRule![1]).toMatch(/(?:^|\n)\s*height:\s*30px;/)

    const lightRule = /(?:^|\n)html\.light\s+\.brand-mark\s*\{([^}]*)\}/.exec(panelStyles)
    expect(lightRule).not.toBeNull()
    expect(lightRule![1]).toContain('linear-gradient(')
    expect(lightRule![1]).toContain('inset 0 0 0 1px rgba(255, 255, 255, 0.22)')
    expect(lightRule![1]).toContain('rgba(15, 23, 42, 0.18)')

    const renderSource = readFileSync(new URL('../src/panel/render.ts', import.meta.url), 'utf8')
    expect(renderSource).toContain('renderBrandMark()')
    expect(renderSource).not.toContain("icon('island'")
    expect(renderSource).not.toContain('M12 3l8 4.5-8 4.5-8-4.5L12 3z')
  })
})

describe('remote server console section', () => {
  function remoteState(
    remote: Partial<NonNullable<IslandStateView['remoteMonitor']>> = {},
    items: IslandItemView[] = []
  ): IslandStateView {
    const base = stateWithItems(items)
    return {
      ...base,
      remoteMonitor: {
        enabled: true,
        ok: false,
        servers: 2,
        online: 1,
        backoff: 1,
        agents: 3,
        bots: 4,
        items: 3,
        lastPolledAt: NOW,
        lastError: null,
        pollIntervalMs: 15_000,
        throttled: false,
        serverList: [
          {
            id: 'env-a',
            name: 'remote-a',
            state: 'online',
            consecutiveFailures: 0,
            nextRetryAt: null,
            lastOkAt: NOW,
            lastError: null,
            agents: 2
          },
          {
            id: 'env-b',
            name: 'remote-b',
            state: 'backoff',
            consecutiveFailures: 2,
            nextRetryAt: NOW + 60_000,
            lastOkAt: NOW - 120_000,
            lastError: 'timeout\u001b[31m',
            agents: 1
          }
        ],
        ...remote
      }
    }
  }

  it('renders online/backoff servers, remote counts, last poll and sanitized errors', () => {
    const state = remoteState({ lastError: 'remote-b: timeout' })
    const html = renderView(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    const card = byId(doc, 'remote-card')
    expect(card).not.toBeNull()
    const text = textOf(card!)
    expect(text).toContain('远程服务器')
    expect(text).toContain('在线 1/2')
    expect(text).toContain('在线 1/2 台服务器')
    expect(text).toContain('远程 Agent 3')
    expect(text).toContain('远程 Bot 4')
    expect(text).toContain('remote-a')
    expect(text).toContain('remote-b')
    expect(text).toContain('在线')
    expect(text).toContain('退避中')
    expect(text).toContain('连续失败 2 次')
    expect(text).toContain('2 个 Agent')
    expect(text).toContain('timeout')
    expect(text).toContain('remote-b: timeout')
    const relative = allElements(card!).find((el) => 'data-remote-relative-ts' in el.attrs)
    expect(relative?.attrs['data-remote-relative-ts']).toBe(String(NOW))
    const retry = allElements(card!).find((el) => 'data-remote-retry-ts' in el.attrs)
    expect(retry?.attrs['data-remote-retry-ts']).toBe(String(NOW + 60_000))
    expect(textOf(retry!)).toContain('1 分钟后')

    // The toggle lives in the settings card and is rendered enabled.
    const toggle = byId(doc, 'toggle-remote-monitor')
    expect(toggle).not.toBeNull()
    expect(toggle?.attrs['data-action']).toBe('toggle-remote-monitor')
    expect('checked' in (toggle?.attrs ?? {})).toBe(true)
  })

  it('renders the disabled hint, empty discovery hint and pending disabled state', () => {
    const disabledBase = stateWithItems([], { settings: { ...evilState().settings, enableRemoteMonitor: false } })
    const disabledHtml = renderView(
      { ...disabledBase, remoteMonitor: { ...remoteState().remoteMonitor!, enabled: false, servers: 0, online: 0, backoff: 0, serverList: [], lastPolledAt: null } },
      { now: NOW, pending: new Set(['remoteMonitor']) }
    )
    const disabledDoc = parseHtml(disabledHtml)
    assertSafeDom(disabledDoc, disabledHtml)
    const disabledCard = byId(disabledDoc, 'remote-card')!
    expect(textOf(disabledCard)).toContain('已关闭')
    expect(textOf(disabledCard)).toContain('不会轮询远程 Orca Server')
    const toggle = byId(disabledDoc, 'toggle-remote-monitor')!
    expect('checked' in toggle.attrs).toBe(false)
    expect('disabled' in toggle.attrs).toBe(true)

    const empty = renderRemoteServers(
      {
        ...stateWithItems([]),
        remoteMonitor: {
          enabled: true,
          ok: true,
          servers: 0,
          online: 0,
          backoff: 0,
          agents: 0,
          bots: 0,
          items: 0,
          lastPolledAt: null,
          lastError: null,
          pollIntervalMs: 15_000,
          throttled: false,
          serverList: []
        }
      },
      { now: NOW }
    )
    const emptyDoc = parseHtml(empty)
    assertSafeDom(emptyDoc, empty)
    expect(textOf(emptyDoc)).toContain('尚未发现已配对的 Remote Orca Server')
  })

  it('escapes server names and errors in the remote card', () => {
    const state = remoteState({
      lastError: xss('remoteOverall'),
      serverList: [
        {
          id: xss('remoteServerId'),
          name: xss('remoteServerName'),
          state: 'backoff',
          consecutiveFailures: 1,
          nextRetryAt: NOW + 30_000,
          lastOkAt: null,
          lastError: xss('remoteServerErr'),
          agents: 1
        }
      ]
    })
    const html = renderRemoteServers(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    const combined = textAndAttrs(doc)
    expect(combined).toContain(xss('remoteOverall'))
    expect(combined).toContain(xss('remoteServerName'))
    expect(combined).toContain(xss('remoteServerErr'))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
  })

  it('labels remote rows with a server badge and keeps remote target metadata', () => {
    const remoteItem = botRow({
      id: 'remote:agent:remote-a:pane-1',
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      title: '远程任务',
      subtitle: '远程 remote-a · feature/login',
      hostLabel: 'remote-a',
      workspaceId: 'wt-1',
      workspaceName: 'feature/login',
      terminalId: 'term_1',
      agent: 'claude',
      target: { type: 'terminal', terminalId: 'term_1', workspaceId: 'wt-1', environment: 'remote-a' }
    })
    const html = renderView(stateWithItems([remoteItem]), { now: NOW })
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    const row = byClass(doc, 'item')[0]
    expect(textOf(row)).toContain('远程 · remote-a')
    expect(textOf(row)).toContain('远程 remote-a · feature/login')
    expect(row.attrs['data-jump-id']).toBe('remote:agent:remote-a:pane-1')
    const jumpButton = allElements(row).find(
      (el) => el.tag === 'button' && el.attrs['data-action'] === 'jump'
    )
    expect(jumpButton).toBeDefined()
    expect(textOf(jumpButton!)).toContain('跳转到终端')
  })

  it('keeps remote timestamps clock-stable in the settings slot signature', () => {
    const state = remoteState()
    const early = renderPanelSections(state, { now: NOW })
    const later = renderPanelSections(state, { now: NOW + 900_000 })
    expect(early['slot-settings']).not.toBe(later['slot-settings'])
    expect(panelSectionSignature('slot-settings', early['slot-settings'])).toBe(
      panelSectionSignature('slot-settings', later['slot-settings'])
    )
    const first = planPanelSlotUpdates({}, early)
    const clockOnly = planPanelSlotUpdates(first.signatures, later)
    expect(clockOnly.updates).toEqual([])
  })
})

describe('dedicated Bot fallback avatar and remote Bot avatar picker', () => {
  function botOnlyState(overrides: Partial<IslandItemView> = {}): IslandItemView {
    return botRow({
      id: 'bot:item:server-a:RemoteAlpha:1',
      kind: 'bot',
      source: 'bot_item',
      agent: 'claude',
      botName: 'RemoteAlpha',
      ...overrides
    })
  }

  it('renders the static Bot glyph (never an agent brand) when a Bot has no avatar', () => {
    const state = stateWithItems([
      botOnlyState({ id: 'bot:fallback-claude', agent: 'claude' }),
      botOnlyState({ id: 'bot:fallback-antigravity', agent: 'antigravity' }),
      botOnlyState({ id: 'bot:fallback-invalid-bg', avatarBg: 'red;background:url(x)' }),
      botOnlyState({ id: 'bot:emoji', avatarEmoji: '🤖' }),
      botOnlyState({ id: 'bot:image', avatarKey: 'mascot:A1', avatarBg: '#112233' }),
      botRow({
        id: 'agent:claude',
        kind: 'agent',
        source: 'terminal',
        agent: 'claude',
        botName: undefined as unknown as string
      })
    ], { avatars: { 'mascot:A1': SAFE_PNG_URI } })
    const html = renderView(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)
    const avatars = byClass(doc, 'item-avatar')
    const fallbacks = byClass(doc, 'item-avatar-bot-fallback')
    expect(fallbacks).toHaveLength(3)
    for (const fallback of fallbacks) {
      expect(fallback.attrs.class).toBe('item-avatar item-avatar-bot-fallback')
      expect(fallback.attrs.style).toBeUndefined()
      const svg = allElements(fallback).find((el) => el.tag === 'svg')!
      expect(svg).toBeDefined()
      expect(svg.attrs.viewbox).toBe('0 0 24 24')
      expect(allElements(fallback).some((el) => el.tag === 'img')).toBe(false)
      expect(allElements(fallback).some((child) => 'onclick' in child.attrs)).toBe(false)
    }
    // Path matches the existing ICON_PATHS.bot glyph; no xmlns or brand markup.
    const fallbackHtml = html.slice(html.indexOf('item-avatar-bot-fallback'))
    expect(fallbackHtml).toContain('<rect x="4" y="7.5" width="16" height="12" rx="3"')
    expect(fallbackHtml).toContain('<path d="M9.5 16.6h5"')
    expect(html).not.toContain('xmlns')
    expect(html).not.toContain('item-avatar-brand-pending')
    expect(byClass(doc, 'item-avatar-emoji')).toHaveLength(1)
    expect(textOf(byClass(doc, 'item-avatar-emoji')[0])).toBe('🤖')
    const image = avatars.find((avatar) => allElements(avatar).some((el) => el.tag === 'img'))!
    expect(image.attrs.style).toBe('background-color:#112233')
    expect(allElements(image).find((el) => el.tag === 'img')?.attrs.src).toBe(SAFE_PNG_URI)
    // Non-Bot agents keep their original brand behavior.
    expect(byClass(doc, 'item-avatar-brand')).toHaveLength(1)
    const agentBrand = byClass(doc, 'item-avatar-brand')[0]
    expect(allElements(agentBrand).some((el) => el.tag === 'svg')).toBe(true)
    expect(agentBrand.attrs.style).toBeUndefined()
    expect(html).not.toMatch(/\sonclick=/i)
    expect(html).not.toMatch(/\sonchange=/i)
  })

  it('renders the compact remote Bot avatar area with previews, buttons and expanded picker', () => {
    const xssName = xss('remoteBotName')
    const xssError = xss('remoteBotError')
    const state: IslandStateView = {
      ...stateWithItems([], { avatars: { 'mascot:A1': SAFE_PNG_URI } }),
      remoteBots: [
        {
          key: 'bot:remote-alpha',
          botId: 'remote-alpha',
          name: 'RemoteAlpha',
          serverName: 'server-a',
          selector: 'server-a',
          autoAvatar: 'mascot:A1',
          autoAvatarColor: '#aabbcc',
          effectiveAvatarKey: 'mascot:A1',
          effectiveAvatarBg: '#aabbcc',
          hasOverride: true
        },
        {
          key: 'bot:remote-beta',
          botId: 'remote-beta',
          name: xssName,
          serverName: 'server-b',
          selector: 'server-b',
          effectiveAvatarEmoji: '🦄',
          hasOverride: false
        },
        {
          key: 'bot:remote-gamma',
          botId: 'remote-gamma',
          name: 'RemoteGamma',
          serverName: 'server-c',
          selector: 'server-c',
          hasOverride: false
        }
      ],
      availableMascots: [
        { id: 'A1', key: 'mascot:A1', dataUri: SAFE_PNG_URI },
        { id: 'B2', key: 'mascot:B2', dataUri: SAFE_WEBP_URI },
        { id: 'BADURL', key: 'mascot:B3', dataUri: 'https://example.invalid/a.webp' as unknown as string },
        { id: 'BADKEY', key: 'brand:claude', dataUri: SAFE_PNG_URI },
        { id: 'SVG', key: 'mascot:B4', dataUri: 'data:image/svg+xml;base64,AAAA' }
      ]
    }
    const html = renderView(state, {
      now: NOW,
      remoteBotExpanded: new Set(['bot:remote-alpha']),
      remoteBotErrors: { 'bot:remote-alpha': xssError },
      remoteBotSelectedMascots: { 'bot:remote-alpha': 'mascot:A1' }
    })
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)
    const card = byId(doc, 'remote-card')!
    expect(card).not.toBeNull()
    const section = byId(doc, 'remote-bots')!
    expect(section).not.toBeNull()
    expect(textOf(section)).toContain('远程 Bot 头像')
    expect(textOf(section)).toContain('RemoteAlpha')
    expect(textOf(section)).toContain('server-a')
    const rows = byClass(doc, 'remote-bot-row')
    expect(rows).toHaveLength(3)
    const alphaRow = rows.find((row) => row.attrs['data-remote-bot-key'] === 'bot:remote-alpha')!
    expect(alphaRow.attrs['data-remote-bot-override']).toBe('true')
    const previewImg = allElements(alphaRow).find((el) => el.tag === 'img' && el.attrs.class === 'item-avatar-img')!
    expect(previewImg.attrs.src).toBe(SAFE_PNG_URI)
    expect(previewImg.attrs.width).toBe('24')
    expect(byClass(alphaRow, 'remote-bot-avatar-preview')[0].attrs.style).toBe('background-color:#aabbcc')
    const toggleButton = allElements(alphaRow).find(
      (el) => el.tag === 'button' && el.attrs['data-action'] === 'remote-bot-avatar-toggle'
    )!
    expect(toggleButton.attrs['data-remote-bot-key']).toBe('bot:remote-alpha')
    expect(toggleButton.attrs['aria-expanded']).toBe('true')
    expect(textOf(toggleButton)).toBe('更换头像')
    const resetButton = allElements(alphaRow).find(
      (el) => el.tag === 'button' && el.attrs['data-action'] === 'remote-bot-avatar-reset'
    )!
    expect(resetButton).toBeDefined()
    expect(textOf(resetButton)).toBe('恢复自动')

    // Expanded picker: only safe mascots render (validated key + isSafePanelAvatarUri).
    const picker = byClass(alphaRow, 'remote-bot-picker')[0]
    expect(picker).toBeDefined()
    const mascotButtons = allElements(picker).filter(
      (el) => el.tag === 'button' && el.attrs['data-action'] === 'remote-bot-avatar-mascot'
    )
    expect(mascotButtons.map((button) => button.attrs['data-mascot-key'])).toEqual([
      'mascot:A1',
      'mascot:B2'
    ])
    expect(mascotButtons[0].attrs['data-selected']).toBe('true')
    expect(mascotButtons[1].attrs['data-selected']).toBe('false')
    const thumbs = allElements(picker).filter((el) => el.tag === 'img')
    expect(thumbs.map((img) => img.attrs.src)).toEqual([SAFE_PNG_URI, SAFE_WEBP_URI])
    for (const thumb of thumbs) {
      expect(thumb.attrs.alt).toBe('')
      expect(thumb.attrs.decoding).toBe('sync')
    }
    const swatches = allElements(picker).filter(
      (el) => el.tag === 'button' && el.attrs['data-action'] === 'remote-bot-avatar-color'
    )
    expect(swatches).toHaveLength(6)
    expect(swatches.map((swatch) => swatch.attrs['data-avatar-color'])).toEqual([
      '#b3dbf4',
      '#f4c4cf',
      '#c9b8e8',
      '#bfe5c8',
      '#f7dfb0',
      '#d6d9e0'
    ])
    expect(REMOTE_BOT_AVATAR_COLORS).toEqual([
      '#b3dbf4',
      '#f4c4cf',
      '#c9b8e8',
      '#bfe5c8',
      '#f7dfb0',
      '#d6d9e0'
    ])
    for (const swatch of swatches) {
      expect(swatch.attrs.style).toMatch(/^background-color:#[0-9a-f]{6}$/)
      expect(swatch.attrs['data-remote-bot-key']).toBe('bot:remote-alpha')
      expect('disabled' in swatch.attrs).toBe(false)
    }
    // Readable escaped error text is rendered in the row.
    const errorEl = byClass(alphaRow, 'remote-bot-error')[0]
    expect(errorEl).toBeDefined()
    expect(errorEl.attrs.role).toBe('alert')
    expect(textOf(errorEl)).toBe(xssError)
    expect(html).not.toContain('<script')
    expect(html).not.toMatch(/\sonclick=/i)
    expect(html).not.toMatch(/\sonchange=/i)
    expect(html).not.toContain('http://')
    expect(html).not.toContain('https://')
    expect(textAndAttrs(doc)).toContain(xssName)

    // Beta has no override -> no reset button; emoji preview; collapsed by default.
    const betaRow = rows.find((row) => row.attrs['data-remote-bot-key'] === 'bot:remote-beta')!
    expect(betaRow.attrs['data-remote-bot-override']).toBe('false')
    expect(
      allElements(betaRow).some(
        (el) => el.tag === 'button' && el.attrs['data-action'] === 'remote-bot-avatar-reset'
      )
    ).toBe(false)
    expect(byClass(betaRow, 'remote-bot-avatar-emoji')[0]).toBeDefined()
    expect(textOf(byClass(betaRow, 'remote-bot-avatar-emoji')[0])).toBe('🦄')
    expect(byClass(betaRow, 'remote-bot-picker')).toHaveLength(0)
    expect(
      allElements(betaRow).some(
        (el) => el.tag === 'button' && el.attrs['data-action'] === 'remote-bot-avatar-toggle'
      )
    ).toBe(true)

    // Gamma has no avatar -> stable server-colour + Bot-initial placeholder
    // (never a brand mark or empty grey block).
    const gammaRow = rows.find((row) => row.attrs['data-remote-bot-key'] === 'bot:remote-gamma')!
    const placeholderPreview = byClass(gammaRow, 'remote-bot-avatar-placeholder')[0]
    expect(placeholderPreview).toBeDefined()
    expect(textOf(placeholderPreview)).toBe('R')
    expect(placeholderPreview.attrs.style).toMatch(/^background-color:#[0-9a-f]{6}$/)
    expect(allElements(gammaRow).some((el) => el.tag === 'img')).toBe(false)
    expect(allElements(gammaRow).some((el) => el.tag === 'svg')).toBe(false)

    // panel sections forward expanded/error state into the settings slot.
    const sections = renderPanelSections(state, {
      now: NOW,
      remoteBotExpanded: new Set(['bot:remote-beta']),
      remoteBotErrors: { 'bot:remote-beta': '失败原因' }
    })
    expect(sections['slot-settings']).toContain('data-remote-bot-key="bot:remote-beta"')
    expect(sections['slot-settings']).toContain('失败原因')
    const betaExpanded = parseHtml(sections['slot-settings'])
    const betaPicker = byClass(betaExpanded, 'remote-bot-picker')[0]
    expect(betaPicker).toBeDefined()
    expect(byClass(betaPicker, 'remote-bot-avatar-fallback')).toHaveLength(0)
  })

  it('disables colour swatches and shows a hint when no safe mascots are available', () => {
    const state: IslandStateView = {
      ...stateWithItems([]),
      remoteBots: [
        {
          key: 'bot:remote-alpha',
          name: 'RemoteAlpha',
          serverName: 'server-a',
          selector: 'server-a',
          hasOverride: false
        }
      ],
      availableMascots: [
        { id: 'BAD', key: 'mascot:B3', dataUri: 'https://example.invalid/a.webp' as unknown as string }
      ]
    }
    const html = renderRemoteBotAvatars(state, {
      expandedRemoteBots: new Set(['bot:remote-alpha'])
    })
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)
    expect(html).not.toContain('<img')
    const picker = byClass(doc, 'remote-bot-picker')[0]
    expect(picker).toBeDefined()
    expect(textOf(picker)).toContain('未发现可用的本地 Orca 吉祥物')
    const swatches = allElements(picker).filter(
      (el) => el.tag === 'button' && el.attrs['data-action'] === 'remote-bot-avatar-color'
    )
    expect(swatches).toHaveLength(6)
    for (const swatch of swatches) {
      expect('disabled' in swatch.attrs).toBe(true)
    }
    expect(
      allElements(picker).some(
        (el) => el.tag === 'button' && el.attrs['data-action'] === 'remote-bot-avatar-mascot'
      )
    ).toBe(false)
    expect(sanitizePanelMascots(state)).toEqual([])
    expect(renderRemoteBotAvatars(stateWithItems([]))).toBe('')
    const noRemoteState = stateWithItems([])
    expect(renderRemoteServers(noRemoteState, { now: NOW })).not.toContain('remote-bots')
  })

  it('never renders an unsafe preview URI or unvalidated emoji/background', () => {
    const state: IslandStateView = {
      ...stateWithItems([], {
        avatars: {
          'mascot:A1': 'javascript:alert(1)',
          'mascot:B2': 'data:image/svg+xml;base64,AAAA'
        }
      }),
      remoteBots: [
        {
          key: 'bot:remote-alpha',
          name: 'RemoteAlpha',
          serverName: 'server-a',
          selector: 'server-a',
          effectiveAvatarKey: 'mascot:A1',
          effectiveAvatarBg: '#112233" onmouseover="alert(1)',
          hasOverride: false
        },
        {
          key: 'bot:remote-beta',
          name: 'RemoteBeta',
          serverName: 'server-b',
          selector: 'server-b',
          effectiveAvatarKey: 'mascot:B2',
          effectiveAvatarEmoji: '<b>💥</b>',
          hasOverride: false
        }
      ]
    }
    const html = renderRemoteBotAvatars(state)
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('onmouseover')
    expect(html).not.toContain('svg+xml')
    expect(byClass(doc, 'remote-bot-avatar-fallback')).toHaveLength(0)
    expect(byClass(doc, 'remote-bot-avatar-placeholder')).toHaveLength(1)
    expect(textOf(byClass(doc, 'remote-bot-avatar-placeholder')[0])).toBe('R')
    expect(byClass(doc, 'remote-bot-avatar-emoji')).toHaveLength(1)
    expect(textOf(byClass(doc, 'remote-bot-avatar-emoji')[0])).toBe('<b>💥</b>')
  })
})

describe('idle remote Bot preview fallback to availableMascots', () => {
  function idleRemoteState(patch: Partial<IslandStateView> = {}): IslandStateView {
    return {
      ...stateWithItems([], { avatars: {} }),
      remoteBots: [
        {
          key: 'bot:remote-alpha',
          botId: 'remote-alpha',
          name: 'RemoteAlpha',
          serverName: 'server-a',
          selector: 'server-a',
          autoAvatar: 'mascot:A1',
          autoAvatarColor: '#112233',
          effectiveAvatarKey: 'mascot:A1',
          effectiveAvatarBg: '#112233',
          hasOverride: true
        }
      ],
      availableMascots: [{ id: 'A1', key: 'mascot:A1', dataUri: SAFE_WEBP_URI }],
      ...patch
    }
  }

  it('renders the selected mascot thumbnail for an idle Bot with no items and an empty avatars map', () => {
    const state = idleRemoteState()
    expect(state.items).toEqual([])
    expect(state.avatars).toEqual({})
    const html = renderView(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)
    const row = byClass(doc, 'remote-bot-row')[0]
    const preview = byClass(row, 'remote-bot-avatar-preview')[0]
    expect(preview.attrs.class).toBe('remote-bot-avatar-preview')
    expect(preview.attrs.style).toBe('background-color:#112233')
    const img = allElements(preview).find((el) => el.tag === 'img')!
    expect(img).toBeDefined()
    expect(img.attrs.src).toBe(SAFE_WEBP_URI)
    expect(img.attrs.class).toBe('item-avatar-img')
    expect(byClass(row, 'remote-bot-avatar-fallback')).toHaveLength(0)
    expect(html).not.toContain('remote-bot-avatar-fallback"')
  })

  it('prefers state.avatars when present, validates both URIs, and keeps the Bot fallback when nothing is usable', () => {
    // Referenced state.avatars entry wins over the mascot list copy.
    const referenced = renderRemoteBotAvatars(
      idleRemoteState({
        avatars: { 'mascot:A1': SAFE_PNG_URI },
        availableMascots: [{ id: 'A1', key: 'mascot:A1', dataUri: SAFE_WEBP_URI }]
      })
    )
    const referencedDoc = parseHtml(referenced)
    assertSafeAvatarDom(referencedDoc, referenced)
    expect(
      allElements(byClass(referencedDoc, 'remote-bot-avatar-preview')[0]).find((el) => el.tag === 'img')
        ?.attrs.src
    ).toBe(SAFE_PNG_URI)

    // An unsafe state.avatars value never renders; a validated mascot URI still can.
    const unsafeAvatar = renderRemoteBotAvatars(
      idleRemoteState({
        avatars: { 'mascot:A1': 'javascript:alert(1)' },
        availableMascots: [{ id: 'A1', key: 'mascot:A1', dataUri: SAFE_PNG_URI }]
      })
    )
    const unsafeAvatarDoc = parseHtml(unsafeAvatar)
    assertSafeAvatarDom(unsafeAvatarDoc, unsafeAvatar)
    expect(unsafeAvatar).not.toContain('javascript:')
    expect(
      allElements(byClass(unsafeAvatarDoc, 'remote-bot-avatar-preview')[0]).find((el) => el.tag === 'img')
        ?.attrs.src
    ).toBe(SAFE_PNG_URI)

    // No available mascots -> stable server-colour + Bot-initial placeholder.
    const empty = renderRemoteBotAvatars(idleRemoteState({ availableMascots: [] }))
    const emptyDoc = parseHtml(empty)
    assertSafeAvatarDom(emptyDoc, empty)
    expect(byClass(emptyDoc, 'remote-bot-avatar-placeholder')).toHaveLength(1)
    expect(textOf(byClass(emptyDoc, 'remote-bot-avatar-placeholder')[0])).toBe('R')
    expect(allElements(emptyDoc).some((el) => el.tag === 'img')).toBe(false)

    // Unsafe mascot URIs are filtered by sanitizePanelMascots -> placeholder.
    const unsafeMascot = renderRemoteBotAvatars(
      idleRemoteState({
        availableMascots: [
          { id: 'A1', key: 'mascot:A1', dataUri: 'https://example.invalid/a.webp' as unknown as string }
        ]
      })
    )
    const unsafeMascotDoc = parseHtml(unsafeMascot)
    assertSafeAvatarDom(unsafeMascotDoc, unsafeMascot)
    expect(byClass(unsafeMascotDoc, 'remote-bot-avatar-placeholder')).toHaveLength(1)
    expect(unsafeMascot).not.toContain('<img')
    expect(unsafeMascot).not.toContain('https://')
  })
})

describe('Issue #45/#46/#48 panel Bot-only grouping, remote placeholders and waiting', () => {
  it('groups waiting separately after needs-you, uses neutral tone and keeps the needs-you KPI to blocked only', () => {
    const items = [
      botRow({ id: 'b-blocked', state: 'blocked' }),
      botRow({ id: 'b-waiting', state: 'waiting' }),
      botRow({ id: 'b-working', state: 'working' }),
      botRow({ id: 'a-agent', kind: 'agent', source: 'terminal', target: { type: 'terminal', terminalId: 't1' } })
    ]
    const state = stateWithItems(items, {
      counts: { working: 1, blocked: 1, waiting: 1, done: 0, failed: 0, unreadDone: 0, needsYou: 1, total: 4 }
    })
    expect(panelItemGroups(state).map((group) => group.key)).toEqual([
      'attention',
      'waiting',
      'working',
      'finished',
      'agents'
    ])
    const doc = parseHtml(renderView(state, { now: NOW }))
    const groups = allElements(doc).filter((el) => el.attrs.class?.includes('group') && el.attrs['data-group'])
    expect(groups.map((el) => el.attrs['data-group'])).toEqual(['attention', 'waiting', 'working', 'agents'])
    const attention = groups.find((el) => el.attrs['data-group'] === 'attention')!
    const waiting = groups.find((el) => el.attrs['data-group'] === 'waiting')!
    expect(byClass(attention, 'item').map((el) => el.attrs['data-item-id'])).toEqual(['b-blocked'])
    expect(byClass(waiting, 'item').map((el) => el.attrs['data-item-id'])).toEqual(['b-waiting'])
    // Both the row dot and the state badge are neutral (no warning/amber).
    const waitingRow = byClass(waiting, 'item').find((el) => el.attrs['data-item-id'] === 'b-waiting')!
    const rowDot = byClass(waitingRow, 'item-dot')[0]
    expect(rowDot.attrs['data-tone']).toBe('neutral')
    const stateBadge = byClass(waitingRow, 'badge').find((el) => textOf(el).includes('等待中'))!
    expect(stateBadge.attrs['data-tone']).toBe('neutral')
    // Terminal Agent row stays in the collapsed-by-default reference group.
    const agents = groups.find((el) => el.attrs['data-group'] === 'agents')!
    const agentsToggle = allElements(agents).find((el) => el.attrs['data-group-toggle'] === 'agents')!
    expect(agentsToggle.attrs['aria-expanded']).toBe('false')
    expect(byClass(agents, 'item').map((el) => el.attrs['data-item-id'])).toEqual(['a-agent'])

    const kpis = renderKpis(state)
    const kpiDoc = parseHtml(kpis)
    const needsKpi = byClass(kpiDoc, 'kpi').find((kpi) => textOf(kpi).includes('待确认'))!
    expect(textOf(allElements(needsKpi).find((el) => el.attrs.class === 'kpi-value')!)).toBe('1')
    expect(textOf(needsKpi)).toContain('待确认 1 · 等待中 1')
  })

  it('uses stable server-colour + initial placeholders on remote Bot rows and keeps avatars ahead of placeholders', () => {
    const items = [
      botRow({ id: 'bot:item:server-a:Alpha:1', botName: 'Alpha', hostLabel: 'server-a' }),
      botRow({ id: 'bot:item:server-a:中文:2', botName: '中文助手', hostLabel: 'server-a' }),
      botRow({ id: 'bot:item:server-b:Beta:1', botName: 'Beta', hostLabel: 'server-b' }),
      botRow({
        id: 'bot:item:server-a:Emoji:1',
        botName: 'EmojiBot',
        hostLabel: 'server-a',
        avatarEmoji: '🚀'
      }),
      botRow({
        id: 'bot:item:server-a:Image:1',
        botName: 'ImageBot',
        hostLabel: 'server-a',
        avatarKey: 'mascot:A1'
      })
    ]
    const state = stateWithItems(items, { avatars: { 'mascot:A1': SAFE_PNG_URI } })
    const html = renderView(state, { now: NOW })
    const doc = parseHtml(html)
    assertSafeAvatarDom(doc, html)
    const placeholders = byClass(doc, 'item-avatar-remote-initial')
    expect(placeholders).toHaveLength(3)
    const initialByRow = new Map(
      byClass(doc, 'item').map((row) => [
        row.attrs['data-item-id'],
        textOf(byClass(row, 'item-avatar-remote-initial')[0] ?? { tag: null, attrs: {}, children: [] })
      ])
    )
    expect(initialByRow.get('bot:item:server-a:Alpha:1')).toBe('A')
    expect(initialByRow.get('bot:item:server-a:中文:2')).toBe('中')
    expect(initialByRow.get('bot:item:server-b:Beta:1')).toBe('B')
    const colorFor = (id: string): string => {
      const row = byClass(doc, 'item').find((el) => el.attrs['data-item-id'] === id)!
      const avatar = byClass(row, 'item-avatar-remote-initial')[0]
      return avatar.attrs.style ?? ''
    }
    expect(colorFor('bot:item:server-a:Alpha:1')).toBe(colorFor('bot:item:server-a:中文:2'))
    expect(colorFor('bot:item:server-a:Alpha:1')).not.toBe(colorFor('bot:item:server-b:Beta:1'))
    expect(colorFor('bot:item:server-a:Alpha:1')).toMatch(/^background-color:#[0-9a-f]{6}$/)
    // Emoji and raster avatars win over the placeholder.
    const emojiRow = byClass(doc, 'item').find((el) => el.attrs['data-item-id'] === 'bot:item:server-a:Emoji:1')!
    expect(byClass(emojiRow, 'item-avatar-emoji')).toHaveLength(1)
    expect(byClass(emojiRow, 'item-avatar-remote-initial')).toHaveLength(0)
    const imageRow = byClass(doc, 'item').find((el) => el.attrs['data-item-id'] === 'bot:item:server-a:Image:1')!
    expect(allElements(imageRow).some((el) => el.tag === 'img')).toBe(true)
    expect(byClass(imageRow, 'item-avatar-remote-initial')).toHaveLength(0)
  })
})

describe('panel UI language switching (en / zh-CN / ko / ja)', () => {
  const cases: Array<{
    lang: UiLanguage
    pill: string
    refresh: string
    items: string
    settings: string
    helper: string
    dismissAll: string
    footer: string
    aria: string
    degraded: string
  }> = [
    {
      lang: 'en',
      pill: 'Island running',
      refresh: 'Refresh',
      items: 'Live overview',
      settings: 'Island controls',
      helper: 'Desktop floating-island helper',
      dismissAll: 'Mark all read (1)',
      footer: 'collects no data',
      aria: 'Interface language',
      degraded: 'Degraded mode'
    },
    {
      lang: 'zh-CN',
      pill: '悬浮岛运行中',
      refresh: '刷新状态',
      items: '实时概览',
      settings: '悬浮岛控制',
      helper: '桌面悬浮岛 Helper',
      dismissAll: '全部标为已读（1）',
      footer: '不收集任何数据',
      aria: '界面语言',
      degraded: '降级模式'
    },
    {
      lang: 'ko',
      pill: '플로팅 아일랜드 실행 중',
      refresh: '상태 새로고침',
      items: '실시간 개요',
      settings: '플로팅 아일랜드 제어',
      helper: '데스크톱 플로팅 아일랜드 Helper',
      dismissAll: '모두 읽음으로 표시(1)',
      footer: '데이터도 수집하지 않습니다',
      aria: '인터페이스 언어',
      degraded: '저하 모드'
    },
    {
      lang: 'ja',
      pill: 'アイランド実行中',
      refresh: '状態を更新',
      items: 'リアルタイム概要',
      settings: 'フローティングアイランドの制御',
      helper: 'デスクトップフローティングアイランドヘルパー',
      dismissAll: 'すべて既読にする（1）',
      footer: 'データを収集しません',
      aria: '表示言語',
      degraded: '縮退モード'
    }
  ]

  for (const c of cases) {
    it(`renders ${c.lang} labels across topbar, banner, KPIs, items, settings, helper and footer`, () => {
      const state: IslandStateView = {
        ...evilState(),
        settings: { ...evilState().settings, language: c.lang }
      }
      const html = renderView(state, { now: NOW })
      const skeletonHtml = renderPanelSkeleton(c.lang)
      const skeletonDoc = parseHtml(skeletonHtml)
      const doc = parseHtml(html)
      assertSafeDom(doc, html)

      const topbarSelect = byId(doc, 'topbar-language')
      const settingsSelect = byId(doc, 'setting-language')
      expect(topbarSelect).not.toBeNull()
      expect(settingsSelect).not.toBeNull()
      expect(topbarSelect!.attrs['data-setting']).toBe('language')
      expect(settingsSelect!.attrs['data-setting']).toBe('language')
      expect(topbarSelect!.attrs['aria-label']).toBe(c.aria)
      expect(settingsSelect!.attrs['aria-label']).toBe(c.aria)
      for (const select of [topbarSelect!, settingsSelect!]) {
        const options = allElements(select).filter((el) => el.tag === 'option')
        expect(options.map((o) => o.attrs.value)).toEqual(['en', 'zh-CN', 'ko', 'ja'])
        expect(options.map(textOf)).toEqual(['English', '简体中文', '한국어', '日本語'])
        expect(options.filter((o) => 'selected' in o.attrs).map((o) => o.attrs.value)).toEqual([c.lang])
      }

      expect(textOf(byClass(doc, 'pill')[0])).toBe(c.pill)
      expect(html).toContain(c.refresh)
      expect(textOf(byClass(skeletonDoc, 'section-title')[0])).toBe(c.helper)
      expect(textOf(byClass(skeletonDoc, 'section-title')[1])).toBe(c.items)
      expect(textOf(byClass(skeletonDoc, 'section-title')[2])).toBe(c.settings)
      // Inner cards no longer repeat the outer section title.
      expect(byId(doc, 'settings-card') && byClass(byId(doc, 'settings-card')!, 'card-header')).toEqual([])
      expect(byClass(byId(doc, 'helper-card')!, 'card-header')).toEqual([])
      expect(byClass(byId(doc, 'items-card')!, 'card-title')).toEqual([])
      expect(byClass(byId(doc, 'remote-card')!, 'card-header')).toHaveLength(1)
      expect(html).toContain(c.dismissAll)
      expect(html).toContain(c.footer)
      expect(textOf(byClass(doc, 'banner-title')[0])).toBe(c.degraded)
      // The old Chinese-only labels must not leak into non-Chinese renders.
      if (c.lang !== 'zh-CN') {
        expect(skeletonHtml + html).not.toContain('刷新状态')
        expect(skeletonHtml + html).not.toContain('实时概览')
        expect(skeletonHtml + html).not.toContain('悬浮岛控制')
        expect(skeletonHtml + html).not.toContain('全部标为已读')
      }
    })
  }

  it('falls back to zh-CN for unknown or malformed state languages', () => {
    for (const bad of ['fr', 'en-US', '', null, undefined, 42]) {
      const state: IslandStateView = {
        ...evilState(),
        settings: { ...evilState().settings, language: bad as unknown as UiLanguage }
      }
      const html = renderView(state, { now: NOW })
      const doc = parseHtml(html)
      expect(html, String(bad)).toContain('悬浮岛运行中')
      expect(renderPanelSkeleton('zh-CN'), String(bad)).toContain('实时概览')
      const select = byId(doc, 'topbar-language')!
      const selected = allElements(select)
        .filter((el) => el.tag === 'option' && 'selected' in el.attrs)
        .map((el) => el.attrs.value)
      expect(selected).toEqual(['zh-CN'])
    }
  })

  it('disables both language selectors while a language update is in flight', () => {
    const state: IslandStateView = {
      ...evilState(),
      settings: { ...evilState().settings, language: 'en' }
    }
    const busy = parseHtml(renderView(state, { pending: new Set(['language']), now: NOW }))
    expect('disabled' in byId(busy, 'topbar-language')!.attrs).toBe(true)
    expect('disabled' in byId(busy, 'setting-language')!.attrs).toBe(true)
    const idle = parseHtml(renderView(state, { pending: new Set(), now: NOW }))
    expect('disabled' in byId(idle, 'topbar-language')!.attrs).toBe(false)
    expect('disabled' in byId(idle, 'setting-language')!.attrs).toBe(false)
  })

  it('renders English singular counts for items, tokens and messages in rows', () => {
    const one = botRow({
      id: 'one',
      title: 'One',
      state: 'working',
      tokens: 1,
      messageCount: 1
    })
    const en: IslandStateView = {
      ...stateWithItems([one]),
      settings: { ...evilState().settings, language: 'en', islandScale: 0.8 }
    }
    const html = renderView(en, { now: NOW })
    expect(html).toContain('1 token')
    expect(html).toContain('1 message')
    expect(html).not.toContain('1 items')
    expect(html).not.toContain('1 tokens')
    expect(html).not.toContain('1 messages')
    const emptyEn: IslandStateView = {
      ...stateWithItems([]),
      settings: { ...evilState().settings, language: 'en', islandScale: 0.8 }
    }
    const emptyDoc = parseHtml(renderView(emptyEn, { now: NOW }))
    expect(textOf(byClass(emptyDoc, 'card-subtitle')[0])).toBe('incl. Orca Bot')
  })

  it('localizes empty states, item badges, relative time and helper summaries', () => {
    const en: IslandStateView = {
      ...stateWithItems([]),
      settings: { ...evilState().settings, language: 'en', islandScale: 0.8 },
      botMonitor: { ...evilState().botMonitor, lastError: null, lastPolledAt: NOW - 30_000, throttled: false },
      helper: {
        ...evilState().helper,
        phase: 'idle',
        running: false,
        manifestReady: true,
        source: 'none',
        customPath: '',
        lastError: null,
        summary: '未下载'
      }
    }
    const enDoc = parseHtml(renderView(en, { now: NOW, pathDirty: true, pathDraft: 'x' }))
    expect(textOf(byClass(enDoc, 'empty')[0])).toContain('All quiet on the island')
    expect(textOf(byClass(enDoc, 'helper-summary')[0])).toBe('Not downloaded')
    expect(textOf(byClass(enDoc, 'field-hint')[0])).toContain('Unsaved changes')

    const ko: IslandStateView = { ...en, settings: { ...en.settings, language: 'ko' } }
    const koDoc = parseHtml(renderView(ko, { now: NOW }))
    expect(textOf(byClass(koDoc, 'empty')[0])).toContain('플로팅 아일랜드가 조용합니다')
    expect(textOf(byClass(koDoc, 'helper-summary')[0])).toBe('다운로드 안 됨')
    expect(textOf(byClass(koDoc, 'setting-hint')[0])).toContain('마스터 스위치')

    const ja: IslandStateView = { ...en, settings: { ...en.settings, language: 'ja' } }
    const jaHtml = renderView(ja, { now: NOW })
    expect(jaHtml).toContain('アイランドは静かです')
    expect(jaHtml).toContain('未ダウンロード')
    expect(jaHtml).toContain('30秒前')
  })
})

describe('collapsible panel sections markup and summaries', () => {
  it('mounts three stable section wrappers around existing slots with accessible toggle buttons', () => {
    const skeleton = renderPanelSkeleton()
    const doc = parseHtml(skeleton)
    assertSafeDom(doc, skeleton)
    const sections = allElements(doc).filter((el) => el.attrs['data-section-id'] !== undefined)
    expect(sections.map((el) => el.attrs['data-section-id'])).toEqual([
      'helper',
      'overview',
      'settings'
    ])
    for (const id of ['overview', 'settings', 'helper']) {
      const wrapper = byId(doc, `section-${id}`)!
      const toggle = allElements(wrapper).find(
        (el) => el.tag === 'button' && el.attrs['data-section-toggle'] === id
      )!
      expect(toggle.attrs.type).toBe('button')
      expect(toggle.attrs['aria-controls']).toBe(`section-${id}-body`)
      expect(toggle.attrs['aria-label']).toBeTruthy()
      expect(byClass(wrapper, 'section-chevron').length).toBe(1)
      expect(byClass(wrapper, 'section-title').length).toBe(1)
      expect(byClass(wrapper, 'section-summary').length).toBe(1)
      expect(byId(doc, `section-${id}-body`)?.attrs.class).toContain('section-body')
    }
    expect('hidden' in byId(doc, 'section-helper-body')!.attrs).toBe(true)
    expect('hidden' in byId(doc, 'section-overview-body')!.attrs).toBe(false)
    expect('hidden' in byId(doc, 'section-settings-body')!.attrs).toBe(false)
    expect(byId(doc, 'section-overview-body')!.attrs).toBeTruthy()
    const overviewBodyIds = allElements(byId(doc, 'section-overview-body')!)
      .map((el) => el.attrs.id)
      .filter(Boolean)
    expect(overviewBodyIds).toEqual(['slot-kpis', 'slot-items'])
    expect(allElements(byId(doc, 'section-settings-body')!).map((el) => el.attrs.id).filter(Boolean)).toEqual([
      'slot-settings'
    ])
    expect(allElements(byId(doc, 'section-helper-body')!).map((el) => el.attrs.id).filter(Boolean)).toEqual([
      'slot-helper'
    ])
    expect(
      allElements(byId(doc, 'section-overview')!).find((el) => el.attrs['data-section-toggle'])!.attrs[
        'aria-expanded'
      ]
    ).toBe('true')
    expect(
      allElements(byId(doc, 'section-helper')!).find((el) => el.attrs['data-section-toggle'])!.attrs[
        'aria-expanded'
      ]
    ).toBe('false')
  })

  it('computes localized summary text and helper warning/danger tones', () => {
    const base = stateWithItems([
      botRow({ id: 'w1', state: 'working' }),
      botRow({ id: 'b1', state: 'blocked' }),
      botRow({ id: 'd1', state: 'done', unread: true })
    ])
    const zh = stateWithItems(base.items, {
      counts: { ...base.counts, total: 15, needsYou: 1, working: 14, blocked: 1 },
      settings: { ...base.settings, language: 'zh-CN', islandScale: 0.8 },
      helper: { ...base.helper, running: true, phase: 'running', helperVersion: '0.2.4', summary: '运行中' }
    })
    expect(panelSectionHeaderInfo(zh, 'overview')).toMatchObject({
      title: '实时概览',
      summary: '15 个条目 · 待确认 1',
      tone: 'neutral'
    })
    expect(panelSectionHeaderInfo(zh, 'settings')).toMatchObject({
      summary: '已开启 · 80%'
    })
    expect(panelSectionHeaderInfo(zh, 'helper')).toEqual({
      title: '桌面悬浮岛 Helper',
      summary: '运行中 · v0.2.4',
      tone: 'neutral'
    })
    expect(
      panelSectionHeaderInfo(
        { ...zh, islandVisible: false, settings: { ...zh.settings, islandScale: 0.93 } },
        'settings'
      ).summary
    ).toBe('已关闭 · 93%')
    expect(
      panelSectionHeaderInfo(
        { ...zh, settings: { ...zh.settings, islandScale: 9 } },
        'settings'
      ).summary
    ).toBe('已开启 · 80%')

    const stopped = {
      ...zh,
      degraded: true,
      helper: {
        ...zh.helper,
        running: false,
        phase: 'stopped' as const,
        summary: '已停止',
        lastError: null
      }
    }
    // Stopped/idle/ready-not-running and busy lifecycle phases are neutral,
    // never warning, even while `state.degraded` is true.
    expect(panelSectionHeaderInfo(stopped, 'helper').tone).toBe('neutral')
    expect(isHelperErrorForPanel(stopped)).toBe(false)
    for (const phase of ['idle', 'ready', 'downloading', 'verifying', 'starting'] as const) {
      const normal = {
        ...stopped,
        helper: { ...stopped.helper, phase, summary: phase }
      }
      expect(panelSectionHeaderInfo(normal, 'helper').tone, phase).toBe('neutral')
      expect(isHelperErrorForPanel(normal), phase).toBe(false)
    }
    expect(
      panelSectionHeaderInfo(
        { ...stopped, helper: { ...stopped.helper, phase: 'error', lastError: null } },
        'helper'
      ).tone
    ).toBe('danger')
    expect(
      isHelperErrorForPanel({
        ...stopped,
        helper: { ...stopped.helper, phase: 'error', lastError: null }
      })
    ).toBe(true)
    // Unsupported platforms have no usable Helper binary: the header shows the
    // not-installed reminder with warning tone (Issue #49) while still being
    // treated as an error state internally.
    const unsupported = {
      ...stopped,
      helper: { ...stopped.helper, supported: false, phase: 'idle' as const }
    }
    expect(panelSectionHeaderInfo(unsupported, 'helper').tone).toBe('warning')
    expect(panelSectionHeaderInfo(unsupported, 'helper').summary).toBe('未安装 Helper')
    expect(isHelperErrorForPanel(unsupported)).toBe(true)
    // Not downloaded (idle, source none, no binary) also uses the reminder.
    const notDownloaded = {
      ...stopped,
      helper: {
        ...stopped.helper,
        supported: true,
        phase: 'idle' as const,
        source: 'none' as const,
        binaryPath: null,
        cached: false,
        helperVersion: null
      }
    }
    expect(panelSectionHeaderInfo(notDownloaded, 'helper')).toEqual({
      title: '桌面悬浮岛 Helper',
      summary: '未安装 Helper',
      tone: 'warning'
    })
    // Running/installed helpers keep the existing neutral summary.
    expect(panelSectionHeaderInfo(zh, 'helper')).toEqual({
      title: '桌面悬浮岛 Helper',
      summary: '运行中 · v0.2.4',
      tone: 'neutral'
    })
    // A fatal lastError outside a busy phase is also an error.
    expect(
      isHelperErrorForPanel({
        ...stopped,
        helper: {
          ...stopped.helper,
          phase: 'stopped',
          lastError: { code: 'E1', title: '启动错误', message: 'boom', unsignedGuidance: false, at: 1 }
        }
      })
    ).toBe(true)

    const en = { ...zh, settings: { ...zh.settings, language: 'en' as const } }
    expect(panelSectionHeaderInfo(en, 'overview').summary).toBe('15 items · Needs you 1')
    expect(panelSectionHeaderInfo(en, 'settings').summary).toBe('On · 80%')
  })

  it('renders collapsible finished group with rows kept inside group-body and plain other groups', () => {
    const readOnly = stateWithItems([
      botRow({ id: 'done-read', state: 'done', unread: false }),
      botRow({ id: 'fail-read', state: 'failed', unread: false })
    ])
    const collapsedHtml = renderItems(readOnly)
    const doc = parseHtml(collapsedHtml)
    assertSafeDom(doc, collapsedHtml)
    const group = allElements(doc).find((el) => el.attrs['data-group'] === 'finished')!
    const toggle = allElements(group).find((el) => el.attrs['data-group-toggle'] === 'finished')!
    const body = byId(group, 'finished-group-body')!
    expect(toggle.attrs['aria-expanded']).toBe('false')
    expect(toggle.attrs['aria-controls']).toBe('finished-group-body')
    expect('hidden' in body.attrs).toBe(true)
    expect(group.attrs['data-collapsed']).toBe('true')
    expect(byClass(group, 'item').map((el) => el.attrs['data-item-id'])).toEqual([
      'done-read',
      'fail-read'
    ])
    expect(allElements(group).filter((el) => el.attrs['data-finished-unread'] !== undefined)[0].attrs).toHaveProperty('hidden')
    expect(panelItemGroups(readOnly).find((g) => g.key === 'finished')?.items).toHaveLength(2)
    expect(keyedItemRowSnapshots(readOnly)).toHaveLength(2)

    const unreadState = stateWithItems([
      botRow({ id: 'done-unread', state: 'done', unread: true })
    ])
    const unreadDoc = parseHtml(renderItems(unreadState))
    const unreadToggle = allElements(unreadDoc).find(
      (el) => el.attrs['data-group-toggle'] === 'finished'
    )!
    expect(unreadToggle.attrs['aria-expanded']).toBe('true')
    expect(
      'hidden' in byId(unreadDoc, 'finished-group-body')!.attrs
    ).toBe(false)
    expect(textOf(allElements(unreadDoc).find((el) => el.attrs['data-finished-unread'] !== undefined)!)).toContain('1')

    const manual = parseHtml(renderItems(unreadState, new Set(), { finishedExpanded: false }))
    expect(
      allElements(manual).find((el) => el.attrs['data-group-toggle'] === 'finished')!.attrs[
        'aria-expanded'
      ]
    ).toBe('false')

    const mixed = parseHtml(
      renderItems(
        stateWithItems([
          botRow({ id: 'a1', state: 'blocked' }),
          botRow({ id: 'w1', state: 'working' })
        ])
      )
    )
    for (const key of ['attention', 'working']) {
      const plainGroup = allElements(mixed).find((el) => el.attrs['data-group'] === key)!
      expect(allElements(plainGroup).some((el) => el.attrs['data-group-toggle'] !== undefined)).toBe(
        false
      )
    }
  })

  it('renders collapsible advanced helper path form with auto-open defaults and XSS escaping', () => {
    const clean = stateWithItems([], {
      settings: { ...evilState().settings, helperBinaryPath: '' }
    })
    const cleanDoc = parseHtml(renderHelper(clean))
    const toggle = allElements(cleanDoc).find((el) => el.attrs['data-path-toggle'] !== undefined)!
    expect(toggle.tag).toBe('button')
    expect(toggle.attrs['aria-expanded']).toBe('false')
    expect(toggle.attrs['aria-controls']).toBe('helper-path-body')
    expect('hidden' in byId(cleanDoc, 'helper-path-body')!.attrs).toBe(true)

    const configured = stateWithItems([], {
      settings: { ...evilState().settings, helperBinaryPath: xss('pathValue') }
    })
    const configuredHtml = renderHelper(configured)
    const configuredDoc = parseHtml(configuredHtml)
    assertSafeDom(configuredDoc, configuredHtml)
    expect(configuredHtml).not.toContain('<script')
    const openToggle = allElements(configuredDoc).find(
      (el) => el.attrs['data-path-toggle'] !== undefined
    )!
    expect(openToggle.attrs['aria-expanded']).toBe('true')
    expect('hidden' in byId(configuredDoc, 'helper-path-body')!.attrs).toBe(false)
    expect(byId(configuredDoc, 'helper-path-input')!.attrs['aria-label']).toBe(
      '自定义 Helper 路径（高级）'
    )
  })

  it('includes accessible collapsible styles with chevron motion, tones and reduced-motion rules', () => {
    const css = readFileSync(new URL('../src/panel/styles.css', import.meta.url), 'utf8')
    expect(css).toContain('[hidden] {')
    expect(css).toContain('display: none !important;')
    expect(css).toContain(".section-toggle[aria-expanded='true'] .section-chevron")
    expect(css).toContain('transform: rotate(90deg);')
    expect(css).toContain(".panel-section[data-tone='warning']")
    expect(css).toContain(".panel-section[data-tone='danger']")
    expect(css).toContain('min-width: 0;')
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.section-chevron \{\s*transition: none;/
    )
    expect(css).not.toContain('http://')
    expect(css).not.toContain('https://')
  })
})

describe('single-title section layout and compact items meta bar', () => {
  it('removes inner duplicate headers for settings and helper while keeping remote card header', () => {
    const state = stateWithItems([
      botRow({ id: 's1', state: 'working' })
    ])
    const helperDoc = parseHtml(renderHelper(state))
    expect(byClass(helperDoc, 'card-header')).toHaveLength(0)
    expect(textOf(byClass(helperDoc, 'helper-summary')[0]).length).toBeGreaterThan(0)

    const settingsOnly = parseHtml(renderPanelSections(state)['slot-settings'])
    const cards = byTag(settingsOnly, 'section')
    const settingsCard = cards.find((el) => el.attrs.id === 'settings-card')!
    const remoteCard = cards.find((el) => el.attrs.id === 'remote-card')!
    expect(byClass(settingsCard, 'card-header')).toHaveLength(0)
    expect(byClass(settingsCard, 'card-title')).toHaveLength(0)
    expect(textOf(byClass(settingsCard, 'setting-label')[0])).toContain('启用悬浮岛')
    expect(byId(settingsCard, 'toggle-island')).not.toBeNull()
    expect(byClass(remoteCard, 'card-header')).toHaveLength(1)
    expect(textOf(byClass(remoteCard, 'card-title')[0])).toContain('远程服务器')
  })

  it('renders lightweight items meta bar only when bot hint or unread dismiss-all action is needed', () => {
    const withUnread = stateWithItems([
      botRow({ id: 'u1', state: 'done', unread: true })
    ])
    withUnread.botMonitor = { ...withUnread.botMonitor, enabled: false }
    const unreadDoc = parseHtml(renderItems(withUnread))
    const itemsCard = byId(unreadDoc, 'items-card')!
    expect(byClass(itemsCard, 'card-title')).toHaveLength(0)
    expect(byClass(itemsCard, 'card-subtitle')).toHaveLength(0)
    expect(byClass(itemsCard, 'items-meta-bar')).toHaveLength(1)
    expect(
      allElements(itemsCard).filter((el) => el.attrs['data-action'] === 'dismiss-all')
    ).toHaveLength(1)

    const quiet = stateWithItems([
      botRow({ id: 'r1', state: 'done', unread: false })
    ])
    quiet.botMonitor = { ...quiet.botMonitor, enabled: false }
    const quietHtml = renderItems(quiet)
    const quietDoc = parseHtml(quietHtml)
    expect(byClass(byId(quietDoc, 'items-card')!, 'items-meta-bar')).toHaveLength(0)
    expect(allElements(byId(quietDoc, 'items-card')!).some((el) => el.attrs['data-action'] === 'dismiss-all')).toBe(false)
    expect(quietHtml).not.toContain('items-meta-bar')

    const botOnly = stateWithItems([
      botRow({ id: 'r2', state: 'done', unread: false })
    ])
    botOnly.botMonitor = { ...botOnly.botMonitor, enabled: true }
    const botDoc = parseHtml(renderItems(botOnly))
    const botBar = byClass(byId(botDoc, 'items-card')!, 'items-meta-bar')
    expect(botBar).toHaveLength(1)
    expect(textOf(byClass(botBar[0], 'card-subtitle')[0])).toBe('含 Orca Bot')
    expect(allElements(botBar[0]).some((el) => el.attrs['data-action'] === 'dismiss-all')).toBe(false)
  })
})


describe('PR #50 review fixes (H1 panel grouping, Issue #49 not-installed branches)', () => {
  it('H1: groups a merged structured-pane Bot row with Bots, not the Agent reference group', () => {
    const merged: IslandItemView = {
      id: 'agent:pane:structured-agent-session-12345678-1234-1234-1234-123456789abc:pane-1',
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: '真实会话标题',
      botName: 'Tao',
      startedAt: NOW - 1000,
      updatedAt: NOW,
      elapsedMs: 1000,
      target: {
        type: 'bot_chat',
        bot: 'Tao',
        chatId: '12345678-1234-1234-1234-123456789abc'
      }
    }
    const plainAgent: IslandItemView = {
      ...merged,
      id: 'agent:w1:t1',
      title: '普通终端任务',
      botName: undefined,
      target: { type: 'terminal', terminalId: 't1' }
    }
    const state = stateWithItems([merged, plainAgent])
    const groups = panelItemGroups(state)
    expect(groups.find((group) => group.key === 'working')?.items.map((item) => item.id)).toEqual([
      merged.id
    ])
    expect(groups.find((group) => group.key === 'agents')?.items.map((item) => item.id)).toEqual([
      plainAgent.id
    ])
    const doc = parseHtml(renderView(state, { now: NOW }))
    const workingGroup = allElements(doc).find(
      (el) => el.attrs.class?.includes('group') && el.attrs['data-group'] === 'working'
    )!
    expect(byClass(workingGroup, 'item').map((el) => el.attrs['data-item-id'])).toEqual([merged.id])
  })

  it('covers every isHelperNotInstalled failure branch', () => {
    const base = stateWithItems([]).helper
    const helper = (overrides: Partial<HelperStatusView>): HelperStatusView => ({
      ...base,
      running: false,
      supported: true,
      phase: 'error',
      source: 'none',
      binaryPath: '/x/helper',
      lastError: {
        code: 'download_failed',
        title: 't',
        message: 'm',
        unsignedGuidance: false,
        at: NOW
      },
      ...overrides
    })
    const withCode = (code: string, extra: Partial<HelperStatusView> = {}): HelperStatusView =>
      helper({
        lastError: {
          code,
          title: 't',
          message: 'm',
          unsignedGuidance: false,
          at: NOW
        },
        ...extra
      })
    for (const code of [
      'download_failed',
      'custom_path_missing',
      'custom_path_not_executable',
      'manifest_placeholder',
      'cache_unavailable',
      'binary_missing',
      'unsupported_platform'
    ]) {
      expect(isHelperNotInstalled(withCode(code)), code).toBe(true)
    }
    // A cache/custom binary behind an unrelated error stays installed.
    expect(isHelperNotInstalled(withCode('spawn_failed', { source: 'cache', binaryPath: '/x' }))).toBe(
      false
    )
    expect(isHelperNotInstalled(withCode('spawn_failed', { source: 'custom', binaryPath: '/x' }))).toBe(
      false
    )
    // Even with a non-null binaryPath the failure codes above stay "not installed".
    for (const code of [
      'download_failed',
      'custom_path_missing',
      'custom_path_not_executable',
      'manifest_placeholder',
      'cache_unavailable'
    ]) {
      expect(isHelperNotInstalled(withCode(code, { source: 'cache', binaryPath: '/x/helper' })), `cache:${code}`).toBe(
        true
      )
    }
    expect(isHelperNotInstalled(withCode('unknown_code', { binaryPath: null }))).toBe(true)
    expect(isHelperNotInstalled(withCode('unknown_code', { binaryPath: '/x/helper' }))).toBe(true)
    // Busy phases and a running helper are never "not installed".
    for (const phase of ['downloading', 'verifying', 'starting'] as const) {
      expect(isHelperNotInstalled(helper({ phase })), phase).toBe(false)
    }
    expect(isHelperNotInstalled(helper({ running: true, supported: false }))).toBe(false)
    expect(isHelperNotInstalled(helper({ supported: false }))).toBe(true)
    // idle/ready/stopped without a cached or custom binary is not installed.
    expect(isHelperNotInstalled(helper({ phase: 'idle', lastError: null }))).toBe(true)
    expect(
      isHelperNotInstalled(
        helper({ phase: 'stopped', source: 'cache', binaryPath: '/x', lastError: null })
      )
    ).toBe(false)
  })
})


describe('PR #50 round-2 review fixes (R2-M3 preview identity, R2-M4 merged row avatar/badge)', () => {
  interface PlaceholderFixture {
    cases: Array<{
      name: string
      item: Partial<IslandItemView>
      expected: { serverKey: string; text: string; color: string }
    }>
  }
  const fixture = JSON.parse(
    readFileSync(path.resolve(process.cwd(), 'test/fixtures/remote-placeholder.json'), 'utf8')
  ) as PlaceholderFixture

  function fixtureItem(raw: Partial<IslandItemView>): IslandItemView {
    return {
      id: 'bot:item:test:1',
      kind: 'bot',
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: '',
      startedAt: NOW - 1000,
      updatedAt: NOW - 1000,
      elapsedMs: 1000,
      ...raw
    }
  }

  it('R2-M3: remote Bot preview initial/colour matches the shared fixture and row identity', () => {
    for (const testCase of fixture.cases) {
      const item = fixtureItem(testCase.item)
      const summary = {
        ...describeRemoteBotItem(item),
        hasOverride: false
      }
      const state = stateWithItems([], { remoteBots: [summary] })
      const doc = parseHtml(renderRemoteBotAvatars(state))
      const preview = byClass(doc, 'remote-bot-avatar-placeholder')[0]
      expect(preview, testCase.name).toBeDefined()
      expect(textOf(preview), testCase.name).toBe(testCase.expected.text)
      expect(preview.attrs.style, testCase.name).toBe(
        `background-color:${testCase.expected.color}`
      )
      // Row placeholder for the same item has the identical initial/colour.
      const rowDoc = parseHtml(renderItems(stateWithItems([item])))
      const rowAvatar = byClass(rowDoc, 'item-avatar-remote-initial')[0]
      expect(textOf(rowAvatar), testCase.name).toBe(testCase.expected.text)
      expect(rowAvatar.attrs.style, testCase.name).toBe(
        `background-color:${testCase.expected.color}`
      )
    }
    // Layer-order regression: the preview placeholder rule must beat the muted
    // preview base colour regardless of declaration order.
    const styles = readFileSync(path.resolve(process.cwd(), 'src/panel/styles.css'), 'utf8')
    expect(styles).toContain('.remote-bot-avatar-preview.remote-bot-avatar-placeholder {')
    const previewBase = styles.indexOf('.remote-bot-avatar-preview {')
    const overrideIndex = styles.indexOf('.remote-bot-avatar-preview.remote-bot-avatar-placeholder {')
    expect(overrideIndex).toBeGreaterThan(previewBase)
  })

  it('R2-M4 / Low: merged semantic Bot rows use the Bot badge and match the Helper avatar branch', () => {
    const merged: IslandItemView = {
      id: 'agent:pane:structured-agent-session-12345678-1234-1234-1234-123456789abc:pane-1',
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: '真实会话标题',
      botName: 'Tao',
      agent: 'claude',
      startedAt: NOW - 1000,
      updatedAt: NOW,
      elapsedMs: 1000,
      target: {
        type: 'bot_chat',
        bot: 'Tao',
        chatId: '12345678-1234-1234-1234-123456789abc'
      }
    }
    const unknownAgentMerged: IslandItemView = {
      ...merged,
      id: 'agent:pane:unknown-agent-pane',
      agent: 'mystery-agent'
    }
    const doc = parseHtml(renderItems(stateWithItems([merged, unknownAgentMerged])))
    const rows = byClass(doc, 'item')
    const claudeRow = rows.find((row) => row.attrs['data-item-id'] === merged.id)!
    expect(
      byClass(claudeRow, 'badge').some((badge) => textOf(badge).includes('Bot · Tao'))
    ).toBe(true)
    // Agent claude brand SVG is kept for merged terminal→Bot rows (same as Helper).
    expect(byClass(claudeRow, 'item-avatar-brand').length).toBe(1)
    expect(allElements(claudeRow).some((el) => el.tag === 'svg')).toBe(true)
    expect(byClass(claudeRow, 'item-avatar-bot-fallback').length).toBe(0)

    const unknownRow = rows.find((row) => row.attrs['data-item-id'] === unknownAgentMerged.id)!
    expect(
      byClass(unknownRow, 'badge').some((badge) => textOf(badge).includes('Bot · Tao'))
    ).toBe(true)
    expect(byClass(unknownRow, 'item-avatar-bot-fallback').length).toBe(1)
    expect(byClass(unknownRow, 'item-avatar-brand').length).toBe(0)
  })
})


describe('PR #50 round-3 cleanup (S1 placeholderColor validation)', () => {
  it('replaces a malicious placeholderColor with the safe serverAvatarColor output', () => {
    const summary = {
      key: 'remote:server-a:Evil',
      name: 'Evil',
      serverName: 'server-a',
      selector: 'server-a',
      placeholderText: 'E',
      placeholderColor: '#fff" onmouseover="window.__xss=1',
      placeholderServerKey: 'server-a',
      hasOverride: false
    }
    const state = stateWithItems([], { remoteBots: [summary] })
    const html = renderRemoteBotAvatars(state)
    const doc = parseHtml(html)
    const preview = byClass(doc, 'remote-bot-avatar-placeholder')[0]
    expect(preview).toBeDefined()
    expect(preview.attrs.style).toBe(`background-color:${serverAvatarColor('server-a')}`)
    expect(html).not.toContain('onmouseover')
    expect(html).not.toContain('placeholderColor')
    // No injected attribute beyond the single style attribute.
    expect(Object.keys(preview.attrs).sort()).toEqual(['aria-hidden', 'class', 'style'])
    // A valid hex value is still honored.
    const safe = { ...summary, placeholderColor: '#123abc' }
    const safeDoc = parseHtml(renderRemoteBotAvatars(stateWithItems([], { remoteBots: [safe] })))
    expect(byClass(safeDoc, 'remote-bot-avatar-placeholder')[0].attrs.style).toBe(
      'background-color:#123abc'
    )
  })
})

describe('Helper re-download and old-version cleanup UI (Issue #56)', () => {
  function cleanHelper(overrides: Partial<HelperStatusView> = {}): HelperStatusView {
    return {
      phase: 'running',
      platform: 'win32-x64',
      supported: true,
      version: '0.2.4',
      binaryPath: '/cache/0.2.4/helper.exe',
      source: 'cache',
      cached: true,
      customPath: '',
      manifestReady: true,
      manifestDigest: 'a'.repeat(64),
      running: true,
      pid: 4242,
      readyAt: NOW,
      helperVersion: '0.2.4',
      lastError: null,
      summary: '运行中',
      oldCacheVersions: [],
      ...overrides
    }
  }

  function helperState(
    helper: HelperStatusView,
    helperBinaryPath = ''
  ): IslandStateView {
    return stateWithItems([], {
      settings: { ...evilState().settings, helperBinaryPath },
      helper
    })
  }

  function buttonByAction(doc: DomNode, action: string): DomNode | undefined {
    return allElements(doc).find((el) => el.attrs['data-action'] === action)
  }

  it('lists old cached versions with sizes and renders enabled re-download and cleanup buttons', () => {
    const state = helperState(
      cleanHelper({
        oldCacheVersions: [
          { version: '0.1.0', bytes: 1024 },
          { version: '0.2.1', bytes: 2048 }
        ]
      })
    )
    const html = renderHelper(state)
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    const redownload = buttonByAction(doc, 'helper-redownload')!
    expect(redownload).toBeDefined()
    expect(textOf(redownload)).toContain('重新下载 Helper')
    expect('disabled' in redownload.attrs).toBe(false)
    const cleanup = buttonByAction(doc, 'helper-cleanup')!
    expect(cleanup).toBeDefined()
    expect(textOf(cleanup)).toContain('清理旧版本')
    expect('disabled' in cleanup.attrs).toBe(false)
    expect(html).toContain('data-old-version="0.1.0"')
    expect(html).toContain('data-old-version="0.2.1"')
    expect(html).toContain('1.0 KiB')
    expect(html).toContain('2.0 KiB')
    expect(html).toContain('3.0 KiB')
  })

  it('disables both actions and shows progress while downloading or pending', () => {
    const base = helperState(
      cleanHelper({ oldCacheVersions: [{ version: '0.1.0', bytes: 10 }] })
    )
    const firstDownload = parseHtml(
      renderHelper(
        { ...base, helper: { ...base.helper, phase: 'downloading', running: false } },
        { pending: new Set(['helper-download']) }
      )
    )
    assertSafeDom(firstDownload, renderHelper(
      { ...base, helper: { ...base.helper, phase: 'downloading', running: false } },
      { pending: new Set(['helper-download']) }
    ))
    const firstDownloadRedownload = buttonByAction(firstDownload, 'helper-redownload')!
    expect('disabled' in firstDownloadRedownload.attrs).toBe(true)
    // A normal first download must not label the redownload button as re-downloading.
    expect(textOf(firstDownloadRedownload)).toContain('重新下载 Helper')
    expect(textOf(firstDownloadRedownload)).not.toContain('正在重新下载')
    expect('disabled' in buttonByAction(firstDownload, 'helper-cleanup')!.attrs).toBe(true)
    expect('disabled' in buttonByAction(firstDownload, 'helper-restart')!.attrs).toBe(true)
    const firstDownloadButton = buttonByAction(firstDownload, 'helper-download')!
    expect('disabled' in firstDownloadButton.attrs).toBe(true)
    expect(textOf(firstDownloadButton)).toContain('正在下载…')

    const redownloading = parseHtml(
      renderHelper(
        { ...base, helper: { ...base.helper, phase: 'downloading', running: false } },
        { pending: new Set(['helper-redownload']) }
      )
    )
    const redownload = buttonByAction(redownloading, 'helper-redownload')!
    expect('disabled' in redownload.attrs).toBe(true)
    expect(textOf(redownload)).toContain('正在重新下载…')
    expect('disabled' in buttonByAction(redownloading, 'helper-cleanup')!.attrs).toBe(true)
    expect('disabled' in buttonByAction(redownloading, 'helper-restart')!.attrs).toBe(true)
    expect('disabled' in buttonByAction(redownloading, 'helper-download')!.attrs).toBe(true)

    const pendingRedownload = parseHtml(
      renderHelper(base, { pending: new Set(['helper-redownload']) })
    )
    const pendingRedownloadButton = buttonByAction(pendingRedownload, 'helper-redownload')!
    expect('disabled' in pendingRedownloadButton.attrs).toBe(true)
    expect(textOf(pendingRedownloadButton)).toContain('处理中…')
    expect('disabled' in buttonByAction(pendingRedownload, 'helper-cleanup')!.attrs).toBe(true)
    expect('disabled' in buttonByAction(pendingRedownload, 'helper-restart')!.attrs).toBe(true)

    const idleBase = helperState(
      cleanHelper({
        phase: 'ready',
        running: false,
        oldCacheVersions: [{ version: '0.1.0', bytes: 10 }]
      })
    )
    const pendingCleanup = parseHtml(
      renderHelper(idleBase, { pending: new Set(['helper-cleanup']) })
    )
    const pendingCleanupButton = buttonByAction(pendingCleanup, 'helper-cleanup')!
    expect('disabled' in pendingCleanupButton.attrs).toBe(true)
    expect(textOf(pendingCleanupButton)).toContain('正在清理…')
    expect('disabled' in buttonByAction(pendingCleanup, 'helper-redownload')!.attrs).toBe(true)
    expect('disabled' in buttonByAction(pendingCleanup, 'helper-download')!.attrs).toBe(true)
    expect('disabled' in buttonByAction(pendingCleanup, 'helper-restart')!.attrs).toBe(true)
  })

  it('keeps cleanup available with a custom path while disabling re-download', () => {
    const customPath = '/custom/helper.exe'
    const html = renderHelper(
      helperState(
        cleanHelper({
          phase: 'ready',
          running: false,
          source: 'custom',
          cached: false,
          binaryPath: customPath,
          customPath,
          oldCacheVersions: [{ version: '0.1.0', bytes: 1024 }]
        }),
        customPath
      )
    )
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    const redownload = buttonByAction(doc, 'helper-redownload')!
    expect('disabled' in redownload.attrs).toBe(true)
    expect(redownload.attrs.title).toContain('自定义 Helper 路径')
    const cleanup = buttonByAction(doc, 'helper-cleanup')!
    expect('disabled' in cleanup.attrs).toBe(false)
    expect(html).toContain('仅清理缓存目录中的旧版本')
  })

  it('disables cleanup when there are no old versions and preserves the not-installed download entry', () => {
    const noOld = renderHelper(helperState(cleanHelper({ oldCacheVersions: [] })))
    const noOldDoc = parseHtml(noOld)
    const cleanup = buttonByAction(noOldDoc, 'helper-cleanup')!
    expect('disabled' in cleanup.attrs).toBe(true)
    expect(noOld).toContain('没有旧版本缓存')

    const notInstalled = renderHelper(
      helperState(
        cleanHelper({
          phase: 'error',
          running: false,
          source: 'none',
          cached: false,
          binaryPath: null,
          helperVersion: null,
          lastError: {
            code: 'download_failed',
            title: '下载 Helper 失败',
            message: '下载 Helper 时出错：HTTP 404',
            unsignedGuidance: false,
            at: NOW
          }
        })
      )
    )
    const notInstalledDoc = parseHtml(notInstalled)
    assertSafeDom(notInstalledDoc, notInstalled)
    const download = buttonByAction(notInstalledDoc, 'helper-download')!
    expect(download).toBeDefined()
    expect('disabled' in download.attrs).toBe(false)
    expect(textOf(download)).toContain('下载并启用桌面悬浮岛')
  })

  it('shows cache root read errors instead of "no old versions" and disables cleanup', () => {
    const state = helperState(
      cleanHelper({
        oldCacheVersions: [],
        oldCacheError: 'cache_root_read_failed',
        oldCacheErrorDetail: 'EACCES: permission denied'
      })
    )
    const html = renderHelper(state)
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    expect(html).toContain('无法读取旧版本缓存：无法读取缓存根目录（EACCES: permission denied）')
    expect(html).not.toContain('没有旧版本缓存')
    const cleanup = buttonByAction(doc, 'helper-cleanup')!
    expect('disabled' in cleanup.attrs).toBe(true)
  })

  it('lists protected and skipped old versions with badges and excludes them from freeable bytes', () => {
    const state = helperState(
      cleanHelper({
        oldCacheVersions: [
          { version: '0.1.0', bytes: 2048, status: 'removable' },
          { version: '0.2.0', bytes: 4096, status: 'protected', reasonCode: 'protected_custom_path' },
          { version: '0.3.0', bytes: 0, status: 'skipped', reasonCode: 'symbolic_link' }
        ]
      })
    )
    const html = renderHelper(state)
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    expect(html).toContain('data-old-version="0.1.0"')
    expect(html).toContain('data-old-version-state="protected"')
    expect(html).toContain('data-old-version-state="skipped"')
    expect(html).toContain('受保护')
    expect(html).toContain('已跳过')
    expect(html).toContain('2.0 KiB')
    expect(html).not.toContain('6.0 KiB')
    const cleanup = buttonByAction(doc, 'helper-cleanup')!
    expect('disabled' in cleanup.attrs).toBe(false)
  })

  it('keeps checksum_mismatch and cache_write_failed out of not-installed when a cached binary is present', () => {
    const cached = cleanHelper({
      phase: 'error',
      running: false,
      source: 'cache',
      cached: true,
      binaryPath: '/cache/0.2.4/helper.exe',
      lastError: {
        code: 'checksum_mismatch',
        title: '缓存 Helper 校验失败',
        message: '校验不一致',
        unsignedGuidance: false,
        at: NOW
      }
    })
    expect(isHelperNotInstalled(cached)).toBe(false)
    expect(
      isHelperNotInstalled({
        ...cached,
        lastError: { ...cached.lastError!, code: 'cache_write_failed' }
      })
    ).toBe(false)
    expect(
      isHelperNotInstalled({
        ...cached,
        source: 'none',
        binaryPath: null,
        lastError: { ...cached.lastError!, code: 'cache_write_failed' }
      })
    ).toBe(true)
    expect(
      isHelperNotInstalled({
        ...cached,
        source: 'none',
        binaryPath: null,
        lastError: { ...cached.lastError!, code: 'checksum_mismatch' }
      })
    ).toBe(true)
  })

  it('disables Download & enable during restart and disables path controls during maintenance', () => {
    const idle = helperState(
      cleanHelper({
        phase: 'ready',
        running: false,
        oldCacheVersions: [{ version: '0.1.0', bytes: 10, status: 'removable' }]
      })
    )
    const restarting = parseHtml(renderHelper(idle, { pending: new Set(['helper-restart']) }))
    expect('disabled' in buttonByAction(restarting, 'helper-download')!.attrs).toBe(true)
    for (const pendingKey of [
      'helper-download',
      'helper-redownload',
      'helper-cleanup',
      'helper-restart'
    ]) {
      const doc = parseHtml(
        renderHelper(idle, { pending: new Set([pendingKey]), pathDraft: '/custom/helper.exe' })
      )
      const input = byId(doc, 'helper-path-input')!
      expect('disabled' in input.attrs, pendingKey).toBe(true)
      const save = buttonByAction(doc, 'save-path')!
      expect('disabled' in save.attrs, pendingKey).toBe(true)
      const clear = buttonByAction(doc, 'clear-path')!
      expect('disabled' in clear.attrs, pendingKey).toBe(true)
    }
  })

  it('keeps cache_delete_failed with an intact cached binary out of the not-installed state', () => {
    const state = helperState(
      cleanHelper({
        phase: 'error',
        running: false,
        source: 'cache',
        cached: true,
        binaryPath: '/cache/0.2.4/helper.exe',
        lastError: {
          code: 'cache_delete_failed',
          title: '无法删除当前版本的 Helper 缓存',
          message: '删除当前版本的缓存 Helper 失败：EBUSY',
          unsignedGuidance: false,
          at: NOW
        }
      })
    )
    expect(isHelperNotInstalled(state.helper)).toBe(false)
    const header = panelSectionHeaderInfo(state, 'helper')
    expect(header.summary).not.toBe('未安装 Helper')
    const html = renderHelper(state)
    expect(html).toContain('无法删除当前版本的 Helper 缓存')
  })

  it('does not treat custom_path_changed as an invalid custom path or not-installed', () => {
    const changed = helperState(
      cleanHelper({
        phase: 'error',
        running: false,
        source: 'cache',
        cached: true,
        binaryPath: '/cache/0.2.4/helper.exe',
        lastError: {
          code: 'custom_path_changed',
          title: '检测到新的自定义 Helper 路径',
          message: '维护操作过程中设置了新的自定义 Helper 路径，已中止',
          unsignedGuidance: false,
          at: NOW
        }
      })
    )
    expect(isHelperNotInstalled(changed.helper)).toBe(false)
    expect(isInvalidCustomPathCode('custom_path_changed')).toBe(false)
    expect(isInvalidCustomPathCode('custom_path_missing')).toBe(true)
    expect(isInvalidCustomPathCode('custom_path_not_executable')).toBe(true)
    expect(helperDownloadDisabled(changed.helper, new Set())).toBe(false)
    expect(helperRedownloadDisabled(changed.helper, new Set(), false)).toBe(false)

    const invalid = helperState(
      cleanHelper({
        phase: 'error',
        running: false,
        source: 'custom',
        cached: false,
        customPath: '/missing/helper',
        binaryPath: '/missing/helper',
        lastError: {
          code: 'custom_path_missing',
          title: '自定义 Helper 路径不存在',
          message: '自定义 Helper 路径不存在',
          unsignedGuidance: false,
          at: NOW
        }
      }),
      '/missing/helper'
    )
    expect(isHelperNotInstalled(invalid.helper)).toBe(true)
    expect(helperDownloadDisabled(invalid.helper, new Set())).toBe(true)
  })

  it('escapes old version names and tolerates malformed byte counts', () => {
    const evil = helperState(
      cleanHelper({
        oldCacheVersions: [{ version: xss('oldVersion'), bytes: Number.NaN }]
      })
    )
    const html = renderHelper(evil)
    const doc = parseHtml(html)
    assertSafeDom(doc, html)
    expect(textAndAttrs(doc)).toContain(xss('oldVersion'))
    expect(html).toContain('0 B')
  })
})
