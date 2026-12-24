import { describe, expect, it } from 'vitest'
import {
  renderFatalNoOrca,
  renderHelper,
  renderLoading,
  renderView,
  type PanelNotice
} from '../src/panel/render'
import type { HelperStatusView, IslandItemView, IslandStateView } from '../src/types'
import {
  allElements,
  byClass,
  byId,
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
      enableNotifications: true,
      helperBinaryPath: xss('helperPath'),
      islandScale: 1.15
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
      'total',
      'title',
      'subtitle',
      'agent',
      'workspace',
      'question',
      'botName',
      'itemNumber',
      'messageCount',
      'id',
      'phase',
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
      'botError'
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
  const allowedImgAttrs = new Set(['class', 'src', 'alt', 'width', 'height', 'loading'])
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
      botRow({ id: 'bot:item:writer:3', botName: 'Initial Bot' })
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
      loading: 'lazy'
    })
    expect(byClass(doc, 'item-avatar-emoji')).toHaveLength(1)
    expect(textOf(avatars[1])).toBe('🤖')
    expect(byClass(doc, 'item-avatar-initial')).toHaveLength(1)
    expect(textOf(avatars[2])).toBe('I')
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
    for (const el of avatars) {
      expect(el.attrs.style).toBeUndefined()
    }
    // Short markup-like emoji strings stay literal text (escaped in HTML), while
    // invalid emoji fields fall back to the Bot initial.
    expect(textOf(avatars[0])).toBe(xss('avatarEmoji').slice(0, 16))
    expect(textOf(avatars[1])).toBe('<b>💥</b>')
    expect(textOf(avatars[2])).toBe('W')
    expect(textOf(avatars[3])).toBe('W')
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
      step: '5',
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
})
