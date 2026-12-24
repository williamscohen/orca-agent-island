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
      helperBinaryPath: xss('helperPath')
    },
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
