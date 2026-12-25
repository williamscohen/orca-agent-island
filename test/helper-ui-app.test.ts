import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

type Listener = (event: Record<string, unknown>) => void

class FakeElement {
  readonly tagName: string
  className = ''
  hidden = false
  title = ''
  type = ''
  tabIndex = 0
  innerHTML = ''
  readonly style: Record<string, string> = {}
  readonly children: FakeElement[] = []
  private readonly attributes = new Map<string, string>()
  private readonly listeners = new Map<string, Listener[]>()
  private text = ''

  constructor(tagName: string) {
    this.tagName = tagName
  }

  get textContent(): string {
    return this.text
  }

  set textContent(value: string) {
    this.text = String(value)
    this.children.length = 0
  }

  get classList() {
    return {
      contains: (name: string): boolean => this.className.split(/\s+/).includes(name)
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.has(name) ? this.attributes.get(name)! : null
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value))
  }

  appendChild(child: FakeElement): FakeElement {
    this.children.push(child)
    return child
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  dispatch(type: string, event: Record<string, unknown>): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
  }

  querySelectorAll(selector: string): FakeElement[] {
    const className = selector.startsWith('.') ? selector.slice(1) : null
    const found: FakeElement[] = []
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (className && child.classList.contains(className)) found.push(child)
        visit(child)
      }
    }
    visit(this)
    return found
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

interface BootedApp {
  sent: Record<string, unknown>[]
  clock: { now: number }
  window: Record<string, unknown> & {
    __agentIsland: {
      applyState(payload: unknown): void
      setAvatar(key: string, dataUri: string): boolean
      messages: Record<string, Record<string, string>>
      t(key: string, vars?: Record<string, unknown>): string
    }
  }
  document: { documentElement: FakeElement; getElementById(id: string): FakeElement | null }
  shell: FakeElement
  capsule: FakeElement
  card: FakeElement
  toast: FakeElement
  fireInterval(ms: number): void
  fireTimeout(ms: number): void
  pointerDown(target?: FakeElement): void
  pointerMove(x: number, y: number, pointerId?: number): void
  pointerUp(pointerId?: number): void
  windowEvent(type: string, event: Record<string, unknown>): void
  applyState(payload: Record<string, unknown>): void
}

function bootApp(): BootedApp {
  const source = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/app.js'), 'utf8')
  const shell = new FakeElement('div')
  shell.className = 'shell'
  const card = new FakeElement('div')
  card.className = 'card'
  card.hidden = true
  const capsule = new FakeElement('div')
  capsule.className = 'capsule'
  const toast = new FakeElement('div')
  toast.className = 'toast'
  toast.hidden = true
  // Mirror the real index.html structure so shell-scoped queries find the
  // capsule/card avatars.
  shell.appendChild(capsule)
  shell.appendChild(card)
  shell.appendChild(toast)
  const documentElement = new FakeElement('html')
  const byId = new Map<string, FakeElement>([
    ['shell', shell],
    ['card', card],
    ['capsule', capsule],
    ['toast', toast]
  ])
  const document = {
    documentElement,
    getElementById: (id: string): FakeElement | null => byId.get(id) ?? null,
    createElement: (tag: string): FakeElement => new FakeElement(tag)
  }
  const sent: Record<string, unknown>[] = []
  const windowListeners = new Map<string, Listener[]>()
  const clock = { now: 1_700_000_000_000 }
  const intervals: { id: number; ms: number; fn: () => void }[] = []
  const timeouts = new Map<number, { fn: () => void; ms: number }>()
  let nextTimer = 1
  class FakeDate extends Date {
    static override now(): number {
      return clock.now
    }
  }
  const windowObj: Record<string, unknown> = {
    ipc: {
      postMessage: (raw: string): void => {
        sent.push(JSON.parse(raw) as Record<string, unknown>)
      }
    },
    addEventListener(type: string, listener: Listener): void {
      const list = windowListeners.get(type) ?? []
      list.push(listener)
      windowListeners.set(type, list)
    }
  }
  const sandbox: Record<string, unknown> = {
    window: windowObj,
    document,
    Date: FakeDate,
    setTimeout: (fn: () => void, ms: number): number => {
      const id = nextTimer++
      timeouts.set(id, { fn, ms })
      return id
    },
    clearTimeout: (id: number): void => {
      timeouts.delete(id)
    },
    setInterval: (fn: () => void, ms: number): number => {
      const id = nextTimer++
      intervals.push({ id, ms, fn })
      return id
    },
    clearInterval: (): void => {},
    console
  }
  runInNewContext(source, sandbox, { filename: 'helper/src/ui/app.js' })
  const appWindow = windowObj as BootedApp['window']

  const windowEvent = (type: string, event: Record<string, unknown>): void => {
    for (const listener of [...(windowListeners.get(type) ?? [])]) listener(event)
  }
  const pointerDown = (target: FakeElement = capsule): void => {
    capsule.dispatch('pointerdown', {
      button: 0,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
      target,
      preventDefault: () => {},
      stopPropagation: () => {}
    })
  }
  const pointerMove = (x: number, y: number, pointerId = 1): void => {
    windowEvent('pointermove', { pointerId, clientX: x, clientY: y })
  }
  const pointerUp = (pointerId = 1): void => {
    windowEvent('pointerup', { pointerId })
  }
  const applyState = (payload: Record<string, unknown>): void => {
    appWindow.__agentIsland.applyState(payload)
  }
  const fireInterval = (ms: number): void => {
    const timer = intervals.find((entry) => entry.ms === ms)
    if (!timer) throw new Error(`no interval registered for ${ms}ms`)
    timer.fn()
  }
  const fireTimeout = (ms: number): void => {
    const entry = [...timeouts.entries()].find(([, timer]) => timer.ms === ms)
    if (!entry) throw new Error(`no timeout registered for ${ms}ms`)
    timeouts.delete(entry[0])
    entry[1].fn()
  }
  return {
    sent,
    clock,
    window: appWindow,
    document,
    shell,
    capsule,
    card,
    toast,
    fireInterval,
    fireTimeout,
    pointerDown,
    pointerMove,
    pointerUp,
    windowEvent,
    applyState
  }
}

function makeItem(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    kind: 'agent',
    source: 'terminal',
    state: 'working',
    unread: false,
    title: `任务 ${id}`,
    elapsedMs: 0,
    startedAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides
  }
}

function makePayload(app: BootedApp, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    theme: 'dark',
    dockEdge: 'right',
    expanded: true,
    monitorBot: true,
    visible: true,
    receivedAtLocal: app.clock.now,
    snapshot: {
      type: 'snapshot',
      seq: 1,
      generatedAt: app.clock.now,
      counts: { working: 1, blocked: 0, waiting: 0, done: 0, failed: 0, unreadDone: 0, needsYou: 0, total: 1 },
      items: [makeItem('a')]
    },
    ...overrides
  }
}

describe('helper app.js drag lifecycle (production script)', () => {
  it('defers hover collapse until the drag threshold and preserves drag state across applyState', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    app.sent.length = 0
    expect(app.sent).toEqual([])

    // Pressing the capsule alone must not send hover:false before it is a drag.
    app.pointerDown()
    expect(app.sent).toEqual([])
    // A tiny movement below 4px still emits nothing.
    app.pointerMove(11, 10)
    expect(app.sent).toEqual([])
    // Native state push (e.g. snapshot/visibility) while the pointer is merely
    // down must NOT clear the pending drag.
    app.applyState(makePayload(app, { expanded: false }))
    app.applyState(makePayload(app, { expanded: true }))
    expect(app.sent).toEqual([])

    // Crossing the threshold emits hover collapse first, then drag_start once.
    app.pointerMove(14, 10)
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }, { type: 'drag_start' }])
    app.pointerMove(40, 10)
    app.pointerMove(80, 30)
    expect(app.sent).toHaveLength(2)

    // State pushes with the same dock edge must preserve the started drag:
    // if it were cleared, a later pointer move would emit drag_start again.
    app.sent.length = 0
    app.applyState(makePayload(app, { expanded: false, dockEdge: 'right' }))
    app.pointerMove(120, 40)
    expect(app.sent).toEqual([])

    // The completed drag settles on a different dock edge, which clears the
    // drag state; further moves must not start a second drag.
    app.applyState(makePayload(app, { expanded: false, dockEdge: 'left' }))
    app.pointerMove(160, 50)
    expect(app.sent).toEqual([])
    // And a new press can start a fresh gesture afterward.
    app.pointerDown()
    app.pointerMove(165, 50)
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }, { type: 'drag_start' }])
  })

  it('starts a drag from the drag-handle child as well as the capsule', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    app.sent.length = 0
    const grip = app.capsule.querySelector('.drag-handle')
    expect(grip).not.toBeNull()
    app.pointerDown(grip!)
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }, { type: 'drag_start' }])
  })

  it('clears drag state on pointerup, pointercancel and blur', () => {
    for (const variant of ['pointerup', 'pointercancel', 'blur'] as const) {
      const app = bootApp()
      app.applyState(makePayload(app, { expanded: true }))
      app.sent.length = 0

      // Pending press (< threshold): ending the gesture stops a later drag.
      app.pointerDown()
      app.pointerMove(11, 10)
      app.windowEvent(variant, { pointerId: 1 })
      app.pointerMove(100, 100)
      expect(app.sent, `${variant} pending`).toEqual([])

      // Started drag: ending the gesture clears it so moves do not re-fire.
      app.pointerDown()
      app.pointerMove(15, 10)
      expect(app.sent, `${variant} started`).toEqual([
        { type: 'hover', hovered: false },
        { type: 'drag_start' }
      ])
      app.sent.length = 0
      app.windowEvent(variant, { pointerId: 1 })
      app.pointerMove(120, 120)
      expect(app.sent, `${variant} cleared`).toEqual([])
    }
  })
})

describe('helper app.js elapsed refresh (production script)', () => {
  it('matches rows by exact data-id without selector interpolation for hostile ids', () => {
    const app = bootApp()
    const hostileIds = [
      'normal',
      '__proto__',
      'a"b',
      'a\\b',
      'a]b',
      'a\nb',
      'a\u0000b',
      'x"] .row-time',
      'row[data-id="normal"]',
      '😀 id'
    ]
    const items = hostileIds.map((id) => makeItem(id))
    items.push(makeItem('done-id', { state: 'done', unread: true }))
    app.applyState(makePayload(app, { expanded: true, snapshot: { ...(((makePayload(app).snapshot) as Record<string, unknown>)), items } }))
    const rows = app.card.querySelectorAll('.row')
    expect(rows).toHaveLength(items.length)
    expect(rows.map((row) => row.getAttribute('data-id')).sort()).toEqual([...hostileIds, 'done-id'].sort())

    // Advance the injected clock without pushing new state; the 1s elapsed
    // timer must update every active row (and leave finished rows alone).
    app.clock.now += 5_000
    expect(() => app.fireInterval(1000)).not.toThrow()
    for (const row of rows) {
      const time = row.querySelector('.row-time')?.textContent ?? ''
      const id = row.getAttribute('data-id') ?? ''
      if (id === 'done-id') {
        expect(time, id).toBe('0s')
      } else {
        expect(time, id).toBe('5s')
      }
    }
  })
})


const SAFE_PNG_URI = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x33]).toString('base64')}`
const SAFE_WEBP_URI = `data:image/webp;base64,${Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ').toString('base64')}`

function slotEvent(prevented: { value: boolean }): Record<string, unknown> {
  return {
    stopPropagation: () => {},
    preventDefault: () => {
      prevented.value = true
    }
  }
}

describe('helper app.js Bot identity, avatars and brand icons', () => {
  it('prefers botName for Bot items while agents keep the agent label', () => {
    const app = bootApp()
    const items = [
      makeItem('bot-1', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'Writer',
        agent: 'claude',
        workspaceName: 'wk'
      }),
      makeItem('bot-2', {
        kind: 'bot',
        source: 'bot_item',
        agent: 'claude',
        workspaceName: 'wk'
      }),
      makeItem('bot-3', {
        kind: 'bot',
        source: 'bot_item',
        workspaceName: 'wk'
      }),
      makeItem('bot-4', { kind: 'bot', source: 'bot_item' }),
      makeItem('agent-1', {
        kind: 'agent',
        agent: 'codex',
        botName: 'should-not-win',
        workspaceName: 'wk'
      })
    ]
    app.applyState(makePayload(app, {
      expanded: true,
      snapshot: { ...(makePayload(app).snapshot as Record<string, unknown>), items }
    }))
    const rows = app.card.querySelectorAll('.row')
    const byId = new Map(rows.map((row) => [row.getAttribute('data-id'), row]))
    expect(byId.get('bot-1')?.querySelector('.row-name')?.textContent).toBe('Writer')
    expect(byId.get('bot-2')?.querySelector('.row-name')?.textContent).toBe('claude')
    expect(byId.get('bot-3')?.querySelector('.row-name')?.textContent).toBe('wk')
    expect(byId.get('bot-4')?.querySelector('.row-name')?.textContent).toBe('Bot')
    expect(byId.get('agent-1')?.querySelector('.row-name')?.textContent).toBe('codex')
    const slots = app.capsule.querySelectorAll('.slot')
    const slot1 = slots.find((slot) => slot.getAttribute('data-id') === 'bot-1')!
    expect(slot1.getAttribute('aria-label')).toMatch(/^Writer · /)
    const slotAgent = slots.find((slot) => slot.getAttribute('data-id') === 'agent-1')!
    expect(slotAgent.getAttribute('aria-label')).toMatch(/^codex · /)
  })

  it('renders original static SVG brand icons on neutral circles for known agents without URLs', () => {
    const app = bootApp()
    const brands = [
      ['claude', 'claude'],
      ['claude-code', 'claude'],
      ['openclaude', 'claude'],
      ['claude-agent-teams', 'claude'],
      ['codex', 'codex'],
      ['openai', 'codex'],
      ['cursor-agent', 'cursor-agent'],
      ['opencode', 'opencode'],
      ['opencode2', 'opencode'],
      ['copilot', 'copilot'],
      ['Claude Code', 'claude'],
      ['droid', 'droid'],
      ['aider', 'aider'],
      ['pi', 'pi'],
      ['omp', 'omp'],
      ['grok', 'grok'],
      ['kilo', 'kilo']
    ] as const
    const items = brands.map(([agent], index) => makeItem(`brand-${index}`, { kind: 'agent', agent }))
    // Bots without a raster avatar or emoji fall back to their agent brand too.
    items.push(makeItem('brand-bot', { kind: 'bot', source: 'bot_item', agent: 'codex', botName: 'Writer' }))
    items.push(makeItem('unknown-agent', { kind: 'agent', agent: 'mystery' }))
    // PNG-only brands without an avatarKey never use the old hand-drawn glyph.
    items.push(makeItem('png-bare', { kind: 'agent', agent: 'antigravity' }))
    items.push(makeItem('png-hermes-bare', { kind: 'agent', agent: 'hermes' }))
    app.applyState(makePayload(app, {
      expanded: true,
      snapshot: { ...(makePayload(app).snapshot as Record<string, unknown>), items }
    }))
    const rows = app.card.querySelectorAll('.row')
    const rowById = new Map(rows.map((row) => [row.getAttribute('data-id'), row]))
    brands.forEach(([agent, canonical], index) => {
      const row = rowById.get(`brand-${index}`)!
      const brand = row.querySelector('.avatar-brand')
      if (canonical === 'cursor-agent') {
        // Cursor is a PNG brand icon now; without a data URI it keeps the neutral initial.
        expect(brand, agent).toBeNull()
        return
      }
      expect(brand, agent).not.toBeNull()
      // Neutral circle background comes from CSS variables, never inline brand colours.
      expect(brand?.style.backgroundColor, agent).toBe('')
      const glyph = brand?.querySelector('.avatar-glyph')
      expect(glyph?.innerHTML, agent).toContain('<svg class="brand-icon"')
      expect(glyph?.innerHTML, agent).not.toContain('http://')
      expect(glyph?.innerHTML, agent).not.toContain('https://')
      expect(glyph?.innerHTML, agent).not.toContain('xmlns')
      expect(glyph?.innerHTML, agent).not.toContain('<script')
    })
    const botBrand = rowById.get('brand-bot')!.querySelector('.avatar-brand')
    expect(botBrand).not.toBeNull()
    expect(botBrand?.style.backgroundColor).toBe('')
    expect(botBrand?.querySelector('.avatar-glyph')?.innerHTML).toContain('<svg class="brand-icon"')
    const slots = app.capsule.querySelectorAll('.avatar-brand')
    // The capsule caps visible slots at 8; visible branded slots use the same markup.
    expect(slots.length).toBeGreaterThan(0)
    expect(slots.length).toBeLessThanOrEqual(8)
    for (const slot of slots) {
      expect(slot.querySelector('.avatar-glyph')?.innerHTML ?? '').toContain('<svg class="brand-icon"')
    }
    const unknownRow = rowById.get('unknown-agent')!
    expect(unknownRow.querySelectorAll('.avatar-brand')).toHaveLength(0)
    expect(unknownRow.querySelector('.row-avatar')?.querySelector('.avatar-glyph')?.textContent).toBe('M')
    for (const id of ['png-bare', 'png-hermes-bare']) {
      const row = rowById.get(id)!
      expect(row.querySelectorAll('.avatar-brand')).toHaveLength(0)
      expect(row.querySelector('.avatar-brand-img')).toBeNull()
      expect(row.querySelector('.row-avatar')?.querySelector('.avatar-glyph')?.textContent).toBeTruthy()
    }
    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    expect(css).toContain('--brand-bg: #222733;')
    expect(css).toContain('--brand-ink: #f4f4f5;')
    expect(css).toContain('--brand-bg: #ffffff;')
    expect(css).toContain('--brand-ink: #18181b;')
    expect(css).toContain('box-shadow: inset 0 0 0 1px var(--brand-border);')
    expect(css).not.toContain('background: #D97757')
    expect(css).not.toContain('color: #ffffff;\n  border-radius: 50%')
  })

  it('uses cached raster avatars first, applies validated backgrounds and falls back on image error', () => {
    const app = bootApp()
    expect(app.window.__agentIsland.setAvatar('bad key', SAFE_PNG_URI)).toBe(false)
    expect(app.window.__agentIsland.setAvatar('mascot:A1', 'https://example.invalid/a.webp')).toBe(false)
    expect(app.window.__agentIsland.setAvatar('mascot:A1', 'data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
    expect(app.window.__agentIsland.setAvatar('mascot:A1', `data:image/png;base64,${'A'.repeat(220 * 1024)}`)).toBe(false)
    expect(app.window.__agentIsland.setAvatar('mascot:A1', SAFE_WEBP_URI)).toBe(true)

    const items = [
      makeItem('img-bot', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'Image Bot',
        avatarKey: 'mascot:A1',
        avatarBg: '#AaBbCc',
        avatarEmoji: '🦄'
      }),
      makeItem('bad-bg-bot', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'Default Bg',
        avatarKey: 'mascot:A1',
        avatarBg: 'red;background:url(javascript:alert(1))'
      }),
      makeItem('emoji-bot', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'Emoji Bot',
        avatarEmoji: '🤖'
      })
    ]
    app.applyState(makePayload(app, {
      expanded: true,
      snapshot: { ...(makePayload(app).snapshot as Record<string, unknown>), items }
    }))

    const slotAvatars = app.capsule.querySelectorAll('.avatar')
    const imageAvatar = slotAvatars[0]
    expect(imageAvatar.className).toBe('avatar')
    expect(imageAvatar.getAttribute('data-avatar-key')).toBe('mascot:A1')
    expect(imageAvatar.style.backgroundColor).toBe('#AaBbCc')
    const img = imageAvatar.querySelector('.avatar-img')
    expect(img?.tagName).toBe('img')
    expect(img?.getAttribute('src')).toBe(SAFE_WEBP_URI)
    expect(img?.getAttribute('alt')).toBe('')
    expect(img?.getAttribute('draggable')).toBe('false')
    expect(slotAvatars[1].style.backgroundColor).toBe('#b3dbf4')

    // Row avatar has the same raster image and preserves the trailing status dot.
    const rows = app.card.querySelectorAll('.row')
    const rowAvatar = rows.find((row) => row.getAttribute('data-id') === 'img-bot')!.querySelector('.row-avatar')!
    expect(rowAvatar.getAttribute('data-avatar-key')).toBe('mascot:A1')
    expect(rowAvatar.style.backgroundColor).toBe('#AaBbCc')
    expect(rowAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_WEBP_URI)
    expect(rowAvatar.children[rowAvatar.children.length - 1].className).toBe('row-dot')

    // Emoji fallback applies when no raster URI is cached; unsupported fields degrade.
    const emojiAvatar = slotAvatars[2]
    expect(emojiAvatar.className).toBe('avatar avatar-emoji')
    expect(emojiAvatar.style.backgroundColor).toBe('transparent')
    expect(emojiAvatar.querySelector('.avatar-glyph')?.textContent).toBe('🤖')

    // Simulate broken images: each container repaints in place with the emoji
    // fallback, and the row keeps its dot while the slot loses the failed img.
    img!.dispatch('error', {})
    expect(imageAvatar.querySelector('.avatar-img')).toBeNull()
    expect(imageAvatar.className).toBe('avatar avatar-emoji')
    expect(imageAvatar.querySelector('.avatar-glyph')?.textContent).toBe('🦄')
    const rowImg = rowAvatar.querySelector('.avatar-img')
    expect(rowImg).not.toBeNull()
    rowImg!.dispatch('error', {})
    expect(rowAvatar.querySelector('.avatar-img')).toBeNull()
    expect(rowAvatar.querySelector('.avatar-glyph')?.textContent).toBe('🦄')
    expect(rowAvatar.children[rowAvatar.children.length - 1].className).toBe('row-dot')

    // A new valid avatar clears the failure flag and repaints existing nodes.
    expect(app.window.__agentIsland.setAvatar('mascot:A1', SAFE_PNG_URI)).toBe(true)
    expect(imageAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    expect(rowAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    expect(imageAvatar.className).toBe('avatar')
  })

  it('pumps avatars that arrive after state via setAvatar and rejects hostile fields', () => {
    const app = bootApp()
    const items = [
      makeItem('late', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'Late Bot',
        avatarKey: 'upload:v1:deadbeef',
        avatarBg: '#112233'
      }),
      makeItem('hostile', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'Hostile Bot',
        avatarKey: '<img src=x onerror=alert(1)>',
        avatarBg: '"><script>alert(1)</script>',
        avatarEmoji: 'ok\u0000bad'
      })
    ]
    app.applyState(makePayload(app, {
      expanded: true,
      snapshot: { ...(makePayload(app).snapshot as Record<string, unknown>), items }
    }))
    const rows = app.card.querySelectorAll('.row')
    const lateRow = rows.find((row) => row.getAttribute('data-id') === 'late')!
    expect(lateRow.querySelector('.avatar-img')).toBeNull()
    expect(lateRow.querySelector('.row-avatar')?.style.backgroundColor).not.toBe('#112233')
    expect(lateRow.querySelector('.row-avatar')?.getAttribute('data-avatar-key')).toBe('')

    const hostileRow = rows.find((row) => row.getAttribute('data-id') === 'hostile')!
    const hostileAvatar = hostileRow.querySelector('.row-avatar')!
    expect(hostileAvatar.getAttribute('data-avatar-key')).toBe('')
    expect(hostileAvatar.style.backgroundColor).not.toContain('script')
    expect(hostileRow.querySelector('.avatar-glyph')?.textContent).toBe('H')
    expect(hostileRow.querySelectorAll('.avatar-img')).toHaveLength(0)

    expect(app.window.__agentIsland.setAvatar('upload:v1:deadbeef', SAFE_PNG_URI)).toBe(true)
    expect(lateRow.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    expect(lateRow.querySelector('.row-avatar')?.style.backgroundColor).toBe('#112233')
    const slotLate = app.capsule.querySelectorAll('.slot').find((slot) => slot.getAttribute('data-id') === 'late')!
    expect(slotLate.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
  })
})

describe('helper app.js free drag click suppression, layout metrics and card side', () => {
  it('drags from any slot target, suppresses only the click after a real drag, and keeps short presses as clicks', () => {
    const app = bootApp()
    app.applyState(makePayload(app, {
      expanded: true,
      snapshot: { ...(makePayload(app).snapshot as Record<string, unknown>), items: [makeItem('a')] }
    }))
    app.sent.length = 0
    const slot = app.capsule.querySelector('.slot')!

    // Press inside the slot and move < 4px: no drag messages and the click jumps.
    app.pointerDown(slot)
    app.pointerMove(12, 11)
    app.pointerUp()
    expect(app.sent).toEqual([])
    const firstClick = { value: false }
    slot.dispatch('click', slotEvent(firstClick))
    expect(firstClick.value).toBe(false)
    expect(app.sent).toEqual([{ type: 'jump', id: 'a' }])

    // A real drag from the slot starts once, then release ends the drag.
    app.sent.length = 0
    app.pointerDown(slot)
    app.pointerMove(14, 10)
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }, { type: 'drag_start' }])
    app.pointerMove(90, 10)
    app.pointerUp()
    app.sent.length = 0
    // The immediately following click is suppressed and prevented.
    const dragClick = { value: false }
    slot.dispatch('click', slotEvent(dragClick))
    expect(dragClick.value).toBe(true)
    expect(app.sent).toEqual([])
    // The next distinct click is delivered normally.
    const nextClick = { value: false }
    slot.dispatch('click', slotEvent(nextClick))
    expect(nextClick.value).toBe(false)
    expect(app.sent).toEqual([{ type: 'jump', id: 'a' }])

    // A new short press resets pending suppression without waiting for a click.
    app.sent.length = 0
    app.pointerDown(slot)
    app.pointerMove(14, 10)
    app.pointerUp()
    expect(app.sent).toHaveLength(2)
    app.sent.length = 0
    app.pointerDown(slot)
    app.pointerMove(11, 10)
    app.pointerUp()
    const afterPress = { value: false }
    slot.dispatch('click', slotEvent(afterPress))
    expect(afterPress.value).toBe(false)
    expect(app.sent).toEqual([{ type: 'jump', id: 'a' }])

    // A click on the capsule itself (no slot action) after a drag does nothing.
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(15, 10)
    app.pointerUp()
    app.sent.length = 0
    const unhandled = { value: false }
    slot.dispatch('click', slotEvent(unhandled))
    expect(unhandled.value).toBe(true)
    expect(app.sent).toEqual([])
  })

  it('clears a drag when coordinates settle on the same edge but not on unrelated state pushes', () => {
    const app = bootApp()
    const position = { x: 10, y: 20 }
    app.applyState(makePayload(app, { dockEdge: 'right', position, expanded: true }))
    app.sent.length = 0
    expect(app.sent).toEqual([])

    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }, { type: 'drag_start' }])
    app.sent.length = 0

    // Same edge and same position pushes (hover expansion/snapshot) keep the drag.
    app.applyState(makePayload(app, { dockEdge: 'right', position, expanded: false }))
    app.applyState(makePayload(app, { dockEdge: 'right', position, expanded: true }))
    app.pointerMove(60, 30)
    expect(app.sent).toEqual([])

    // Same edge, new position: the free drag completed and cleared the gesture.
    app.applyState(makePayload(app, { dockEdge: 'right', position: { x: 200, y: 240 }, expanded: true }))
    app.pointerMove(120, 80)
    expect(app.sent).toEqual([])

    // Starting a fresh drag works and then settles with the same new edge/position.
    app.pointerDown()
    app.pointerMove(30, 40)
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }, { type: 'drag_start' }])
    app.sent.length = 0
    app.applyState(makePayload(app, { dockEdge: 'right', position: { x: 50, y: 60 }, expanded: true }))
    app.pointerMove(140, 90)
    expect(app.sent).toEqual([])
  })

  it('applies scaled CSS variables and clamps invalid metric payloads to defaults', () => {
    const app = bootApp()
    app.applyState(makePayload(app, {
      expanded: true,
      scale: 1.3,
      metrics: {
        capsule_thickness: 78,
        capsule_pad: 13,
        slot: 59,
        avatar: 46,
        idle_slot: 49,
        badge: 21,
        shadow_pad: 16,
        card_gap: 6,
        edge_margin: 13,
        card_width: 386,
        card_height: 386,
        card_scale: 1.15
      }
    }))
    expect(app.shell.style).toMatchObject({
      '--capsule-thickness': '78px',
      '--capsule-pad': '13px',
      '--slot-size': '59px',
      '--avatar-size': '46px',
      '--idle-slot': '49px',
      '--badge-size': '21px',
      '--shadow-pad': '16px',
      '--card-gap': '6px',
      '--edge-margin': '13px',
      '--card-width': '386px',
      '--card-height': '386px',
      '--card-scale': '1.15'
    })

    // Camel-case aliases are accepted and out-of-range or non-numeric values
    // fall back per metric to the 0.8 reference defaults.
    const camel = bootApp()
    camel.applyState(makePayload(camel, {
      metrics: {
        capsuleThickness: 48,
        capsulePad: -5,
        slotSize: '36',
        avatarSize: 28,
        idleSlot: 30,
        badgeSize: 13,
        shadowPad: 16,
        cardGap: 6,
        edgeMargin: 8,
        cardWidth: 286,
        cardHeight: 0,
        cardScale: 0.85
      }
    }))
    expect(camel.shell.style).toMatchObject({
      '--capsule-thickness': '48px',
      '--capsule-pad': '8px',
      '--slot-size': '36px',
      '--avatar-size': '28px',
      '--idle-slot': '30px',
      '--badge-size': '13px',
      '--shadow-pad': '16px',
      '--card-gap': '6px',
      '--edge-margin': '8px',
      '--card-width': '286px',
      '--card-height': '286px',
      '--card-scale': '0.85'
    })

    // No metrics payload still sets the 0.8 reference variables.
    const defaults = bootApp()
    defaults.applyState(makePayload(defaults))
    expect(defaults.shell.style['--capsule-thickness']).toBe('48px')
    expect(defaults.shell.style['--slot-size']).toBe('36px')
    expect(defaults.shell.style['--card-width']).toBe('286px')
    expect(defaults.shell.style['--shadow-pad']).toBe('16px')
    expect(defaults.shell.style['--card-gap']).toBe('6px')
  })

  it('sets data-card-side from explicit cardSide or the dock edge without moving the capsule on hover', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { dockEdge: 'right', expanded: false }))
    expect(app.shell.getAttribute('data-card-side')).toBe('left')
    app.applyState(makePayload(app, { dockEdge: 'left', expanded: false }))
    expect(app.shell.getAttribute('data-card-side')).toBe('right')
    app.applyState(makePayload(app, { dockEdge: 'top', expanded: false }))
    expect(app.shell.getAttribute('data-card-side')).toBe('bottom')
    app.applyState(makePayload(app, {
      dockEdge: 'right',
      position: { x: -120.5, y: 340.25 },
      cardSide: 'top',
      expanded: true
    }))
    expect(app.shell.getAttribute('data-card-side')).toBe('top')
    expect(app.shell.getAttribute('data-expanded')).toBe('true')
    // Expanding for hover does not emit hover/drag or reposition the capsule.
    app.sent.length = 0
    const childrenBefore = app.capsule.children.slice()
    app.applyState(makePayload(app, {
      dockEdge: 'right',
      position: { x: -120.5, y: 340.25 },
      cardSide: 'top',
      expanded: false
    }))
    app.applyState(makePayload(app, {
      dockEdge: 'right',
      position: { x: -120.5, y: 340.25 },
      cardSide: 'top',
      expanded: true
    }))
    expect(app.sent).toEqual([])
    expect(app.shell.getAttribute('data-card-side')).toBe('top')
    expect(app.capsule.children.length).toBe(childrenBefore.length)
    // Invalid cardSide and position values fall back safely.
    app.applyState(makePayload(app, {
      dockEdge: 'left',
      position: { x: 'bad', y: 0 },
      cardSide: 'center',
      expanded: true
    }))
    expect(app.shell.getAttribute('data-card-side')).toBe('right')
    expect(app.sent).toEqual([])
  })
})

function itemsPayload(app: BootedApp, items: Record<string, unknown>[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return makePayload(app, {
    snapshot: { ...(makePayload(app).snapshot as Record<string, unknown>), items },
    ...overrides
  })
}

function wheelEvent(app: BootedApp, deltaY: number, deltaX: number): { prevented: boolean } {
  const prevented = { value: false }
  app.capsule.dispatch('wheel', {
    deltaY,
    deltaX,
    preventDefault: () => {
      prevented.value = true
    }
  })
  return { prevented: prevented.value }
}

describe('helper app.js overflow button, capsule wheel scrolling and pointerenter hover', () => {
  const manyItems = (count: number): Record<string, unknown>[] =>
    Array.from({ length: count }, (_, index) =>
      makeItem(`many-${String(index).padStart(2, '0')}`, { title: `任务 ${index}` })
    )

  it('renders the overflow as an accessible button that immediately toggles expanded/collapsed', () => {
    const app = bootApp()
    const eleven = manyItems(11)
    app.applyState(itemsPayload(app, eleven, { expanded: false, visible: true }))
    app.sent.length = 0
    const overflow = app.capsule.querySelector('.overflow')!
    expect(overflow).not.toBeNull()
    expect(overflow.tagName).toBe('button')
    expect(overflow.type).toBe('button')
    expect(overflow.textContent).toBe('+3')
    expect(overflow.title).toBe('还有 3 项，点击展开全部详情')
    expect(overflow.getAttribute('aria-label')).toBe('还有 3 项，点击展开全部详情')

    const expandClick = { value: false }
    overflow.dispatch('click', slotEvent(expandClick))
    expect(expandClick.value).toBe(true)
    expect(app.sent).toEqual([{ type: 'hover', hovered: true }])

    // After the native/Host side expands, clicking again collapses immediately.
    app.applyState(itemsPayload(app, eleven, { expanded: true, visible: true }))
    app.sent.length = 0
    const expandedOverflow = app.capsule.querySelector('.overflow')!
    expandedOverflow.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }])
  })

  it('suppresses the first overflow click after a real drag and leaves short presses clickable', () => {
    const app = bootApp()
    const eleven = manyItems(11)
    app.applyState(itemsPayload(app, eleven, { expanded: true, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }, { type: 'drag_start' }])
    app.pointerUp()
    app.sent.length = 0
    const overflow = app.capsule.querySelector('.overflow')!
    const suppressed = { value: false }
    overflow.dispatch('click', slotEvent(suppressed))
    expect(suppressed.value).toBe(true)
    expect(app.sent).toEqual([])
    // The next genuine click is no longer suppressed.
    overflow.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }])
  })

  it('scrolls through all capsule items with vertical or horizontal wheel and clamps per snapshot', () => {
    const app = bootApp()
    const eleven = manyItems(11)
    const allIds = eleven.map((item) => String(item.id))
    app.applyState(itemsPayload(app, eleven, { expanded: false, visible: true }))
    app.sent.length = 0
    const visibleIds = (): string[] =>
      app.capsule.querySelectorAll('.slot').map((slot) => slot.getAttribute('data-id') ?? '')
    const overflowText = (): string => app.capsule.querySelector('.overflow')?.textContent ?? ''
    const initial = visibleIds()
    expect(initial).toHaveLength(8)
    expect(app.capsule.children).toHaveLength(10) // grip + 8 slots + overflow
    expect(overflowText()).toBe('+3')
    const seen = new Set(initial)
    const hidden = allIds.filter((id) => !seen.has(id))
    expect(hidden).toHaveLength(3)

    const first = wheelEvent(app, 1, 0)
    expect(first.prevented).toBe(true)
    const afterOne = visibleIds()
    expect(afterOne).toHaveLength(8)
    expect(afterOne).toEqual([...initial.slice(1), hidden[0]])
    expect(app.capsule.children).toHaveLength(10) // slot count/height stays fixed
    expect(overflowText()).toBe('+2')
    expect(app.sent).toEqual([])

    // Wheel deltaX also scrolls; negative/positive moves one slot per event.
    expect(wheelEvent(app, 0, -1).prevented).toBe(true)
    expect(visibleIds()).toEqual(initial)
    expect(overflowText()).toBe('+3')
    expect(wheelEvent(app, 0, 1).prevented).toBe(true)
    expect(visibleIds()).toEqual(afterOne)
    expect(overflowText()).toBe('+2')

    // Reach the bottom: overflow shows ▲ and a bottom-specific label.
    while (overflowText() !== '▲') {
      wheelEvent(app, 1, 0)
    }
    const bottomIds = visibleIds()
    expect(bottomIds).toHaveLength(8)
    expect(app.capsule.children).toHaveLength(10)
    for (const id of hidden) expect(bottomIds).toContain(id)
    const bottomOverflow = app.capsule.querySelector('.overflow')!
    expect(bottomOverflow.textContent).toBe('▲')
    expect(bottomOverflow.title).toBe('已到底部，点击展开全部详情')
    expect(bottomOverflow.getAttribute('aria-label')).toBe('已到底部，点击展开全部详情')
    // Further scrolling at the bottom is a no-op and does not prevent default.
    expect(wheelEvent(app, 5, 0).prevented).toBe(false)
    expect(wheelEvent(app, 0, -5).prevented).toBe(true)
    expect(overflowText()).toBe('+1')

    // Reaching bottom again and receiving a smaller snapshot clamps the offset.
    wheelEvent(app, 1, 0)
    expect(overflowText()).toBe('▲')
    app.applyState(itemsPayload(app, manyItems(9), { expanded: false, visible: true }))
    const clamped = visibleIds()
    expect(clamped).toHaveLength(8)
    expect(overflowText()).toBe('▲')
    expect(clamped).not.toContain('many-00')
    // Snapshot with <= 8 items clears overflow and rejects wheel scrolling.
    app.applyState(itemsPayload(app, manyItems(4), { expanded: false, visible: true }))
    expect(visibleIds()).toHaveLength(4)
    expect(app.capsule.querySelector('.overflow')).toBeNull()
    expect(wheelEvent(app, 1, 0).prevented).toBe(false)
    expect(wheelEvent(app, 0, 1).prevented).toBe(false)
    expect(app.sent).toEqual([])
  })

  it('binds pointerenter on the capsule to request expansion without waiting for document mouseenter', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.capsule.dispatch('pointerenter', {})
    expect(app.sent).toEqual([])
    app.fireTimeout(60)
    expect(app.sent).toEqual([{ type: 'hover', hovered: true }])
  })

  it('cancels pending hover-enter/hover-leave timers when clicking the overflow button', () => {
    const app = bootApp()
    const eleven = manyItems(11)
    app.applyState(itemsPayload(app, eleven, { expanded: false, visible: true }))
    app.sent.length = 0

    // A pending pointerenter expand timer must not fire again after the click.
    app.capsule.dispatch('pointerenter', {})
    app.capsule.querySelector('.overflow')!.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: true }])
    expect(() => app.fireTimeout(60)).toThrow('no timeout registered for 60ms')
    expect(app.sent).toEqual([{ type: 'hover', hovered: true }])

    // A pending mouseleave collapse timer must not emit a reverse hover later.
    app.applyState(itemsPayload(app, eleven, { expanded: true, visible: true }))
    app.sent.length = 0
    app.document.documentElement.dispatch('mouseleave', {})
    app.capsule.querySelector('.overflow')!.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }])
    expect(() => app.fireTimeout(150)).toThrow('no timeout registered for 150ms')
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }])
  })
})

describe('helper app.js PNG brand avatars, late Bot avatar naming and bottom edge', () => {
  it('renders brand:<key> PNG icons with a pending placeholder and repaints when setAvatar arrives', () => {
    const app = bootApp()
    const items = [
      makeItem('dsh-agent', { kind: 'agent', agent: 'dsh', avatarKey: 'brand:dsh' }),
      makeItem('deepseek-agent', { kind: 'agent', agent: 'deepseek', avatarKey: 'brand:dsh' }),
      makeItem('hermes-agent', { kind: 'agent', agent: 'hermes', avatarKey: 'brand:hermes', avatarBg: '#f8fafc' }),
      makeItem('antigravity-bot', {
        kind: 'bot',
        source: 'bot_item',
        agent: 'antigravity',
        avatarKey: 'brand:antigravity',
        botName: '示例 Bot'
      }),
      makeItem('hermes-bot', {
        kind: 'bot',
        source: 'bot_chat',
        agent: 'hermes',
        avatarKey: 'brand:hermes',
        avatarBg: '#f8fafc',
        botName: '示例 Bot'
      })
    ]
    app.applyState(itemsPayload(app, items, { expanded: true, visible: true }))
    const rowsFor = () => app.card.querySelectorAll('.row')
    const slotFor = (id: string) => app.capsule.querySelectorAll('.slot').find((slot) => slot.getAttribute('data-id') === id)!
    const rowFor = (id: string) => rowsFor().find((row) => row.getAttribute('data-id') === id)!
    // Before the data URI arrives: neutral pending placeholder, no legacy svg.
    for (const id of ['dsh-agent', 'deepseek-agent', 'hermes-agent']) {
      const avatar = rowFor(id).querySelector('.row-avatar')!
      expect(avatar.className).toContain('avatar-brand-pending')
      expect(avatar.querySelector('.avatar-glyph')?.innerHTML).toBe('')
      expect(avatar.querySelector('.avatar-img')).toBeNull()
      expect(avatar.querySelector('.avatar-glyph')?.textContent).toMatch(/^[A-Z]$/)
    }
    for (const id of ['antigravity-bot', 'hermes-bot']) {
      const avatar = rowFor(id).querySelector('.row-avatar')!
      expect(avatar.className).toContain('avatar-brand-pending')
      expect(avatar.querySelector('.avatar-glyph')?.innerHTML).toBe('')
      expect(avatar.querySelector('.avatar-img')).toBeNull()
      expect(avatar.querySelector('.avatar-glyph')?.textContent?.length).toBeGreaterThan(0)
    }
    expect(rowFor('dsh-agent').querySelector('.row-avatar')?.querySelector('.avatar-glyph')?.textContent).toBe('D')
    expect(rowFor('hermes-agent').querySelector('.row-avatar')?.querySelector('.avatar-glyph')?.textContent).toBe('H')
    expect(rowFor('hermes-agent').querySelector('.row-avatar')?.getAttribute('data-avatar-key')).toBe('brand:hermes')

    // setAvatar repaints every instance of the key in place (rows + capsule slots).
    expect(app.window.__agentIsland.setAvatar('brand:dsh', SAFE_PNG_URI)).toBe(true)
    for (const id of ['dsh-agent', 'deepseek-agent']) {
      const avatar = rowFor(id).querySelector('.row-avatar')!
      expect(avatar.className).toContain('avatar-brand-img')
      expect(avatar.className).not.toContain('avatar-brand-pending')
      expect(avatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
      expect(avatar.style.backgroundColor).toBe('')
      const slotAvatar = slotFor(id).querySelector('.avatar')!
      expect(slotAvatar.className).toContain('avatar-brand-img')
      expect(slotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    }
    // A light-backdrop brand carries its validated avatarBg on the neutral circle.
    expect(app.window.__agentIsland.setAvatar('brand:hermes', SAFE_WEBP_URI)).toBe(true)
    const hermesRowAvatar = rowFor('hermes-agent').querySelector('.row-avatar')!
    expect(hermesRowAvatar.className).toContain('avatar-brand-img')
    expect(hermesRowAvatar.style.backgroundColor).toBe('#f8fafc')
    expect(hermesRowAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_WEBP_URI)

    // Bot rows use the same brand:<key> path in both the card and the capsule.
    expect(app.window.__agentIsland.setAvatar('brand:antigravity', SAFE_PNG_URI)).toBe(true)
    const antigravityBotAvatar = rowFor('antigravity-bot').querySelector('.row-avatar')!
    expect(antigravityBotAvatar.className).toContain('avatar-brand-img')
    expect(antigravityBotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    const antigravitySlotAvatar = slotFor('antigravity-bot').querySelector('.avatar')!
    expect(antigravitySlotAvatar.className).toContain('avatar-brand-img')
    expect(antigravitySlotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    const hermesBotAvatar = rowFor('hermes-bot').querySelector('.row-avatar')!
    expect(hermesBotAvatar.className).toContain('avatar-brand-img')
    expect(hermesBotAvatar.style.backgroundColor).toBe('#f8fafc')
    expect(hermesBotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_WEBP_URI)

    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    expect(css).toContain('.avatar-brand-img .avatar-img')
    expect(css).toContain('object-fit: contain;')
    expect(css).toContain('width: 68%;')
    expect(css).toContain('object-fit: cover;')
  })

  it('prefers the real Bot name once an Agent-looking item gets a cached avatar, updating names in place', () => {
    const app = bootApp()
    const item = makeItem('av-bot', {
      kind: 'agent',
      agent: 'claude',
      botName: '高级开发',
      avatarKey: 'mascot:Z9',
      avatarBg: '#112233',
      title: '任务 av-bot'
    })
    app.applyState(itemsPayload(app, [item], { expanded: true, visible: true }))
    const row = app.card.querySelectorAll('.row').find((entry) => entry.getAttribute('data-id') === 'av-bot')!
    const slot = app.capsule.querySelectorAll('.slot').find((entry) => entry.getAttribute('data-id') === 'av-bot')!
    // No raster data yet: the Agent label stays primary.
    expect(row.querySelector('.row-name')?.textContent).toBe('claude')
    expect(slot.getAttribute('aria-label')).toBe('claude · 任务 av-bot')
    const rowAvatar = row.querySelector('.row-avatar')!
    expect(rowAvatar.querySelector('.avatar-img')).toBeNull()
    expect(rowAvatar.className).toContain('avatar-brand')

    // Late avatar arrives: real Bot avatar and Bot name replace the fallback in place.
    expect(app.window.__agentIsland.setAvatar('mascot:Z9', SAFE_PNG_URI)).toBe(true)
    expect(row.querySelector('.row-name')?.textContent).toBe('高级开发')
    expect(rowAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    expect(rowAvatar.style.backgroundColor).toBe('#112233')
    expect(rowAvatar.getAttribute('data-avatar-key')).toBe('mascot:Z9')
    expect(slot.getAttribute('aria-label')).toBe('高级开发 · 任务 av-bot')
    expect(slot.title).toBe('高级开发 · 任务 av-bot')
    const slotAvatar = slot.querySelector('.avatar')!
    expect(slotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    expect(slotAvatar.getAttribute('data-avatar-key')).toBe('mascot:Z9')
  })

  it('accepts the bottom dock edge as horizontal with the detail card opening upward', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { dockEdge: 'bottom', expanded: false, visible: true }))
    expect(app.shell.getAttribute('data-edge')).toBe('bottom')
    expect(app.shell.getAttribute('data-card-side')).toBe('top')
    app.sent.length = 0
    app.applyState(makePayload(app, { dockEdge: 'bottom', expanded: true, visible: true }))
    expect(app.shell.getAttribute('data-edge')).toBe('bottom')
    expect(app.shell.getAttribute('data-card-side')).toBe('top')
    expect(app.sent).toEqual([])
    // A drag that settles on the bottom edge clears an in-flight drag.
    app.applyState(makePayload(app, { dockEdge: 'top', expanded: false, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }, { type: 'drag_start' }])
    app.applyState(makePayload(app, { dockEdge: 'bottom', expanded: false, visible: true }))
    app.sent.length = 0
    app.pointerMove(80, 30)
    expect(app.sent).toEqual([])
  })
})

describe('helper app.js embedded 4-language UI dictionary', () => {
  function snapshotWith(items: Record<string, unknown>[], counts: Record<string, number> = {}) {
    return {
      type: 'snapshot',
      seq: 1,
      generatedAt: 1_700_000_000_000,
      counts: {
        working: 0,
        blocked: 0,
        waiting: 0,
        done: 0,
        failed: 0,
        unreadDone: 0,
        needsYou: 0,
        total: items.length,
        ...counts
      },
      items
    }
  }

  const expectations = {
    en: {
      summary: 'Active 2 · Needs you 1 · Unread done 1',
      clearAll: 'Clear all',
      empty: 'No tasks in progress',
      botOff: 'Bot monitoring is off (informational only; Agent tasks are unaffected)',
      toast: 'Done',
      dismiss: 'Dismiss this notification',
      messages: '3 messages',
      overflow: '2 more; click to expand all details'
    },
    'zh-CN': {
      summary: '进行中 2 · 需要你 1 · 未读完成 1',
      clearAll: '全部清除',
      empty: '暂无进行中的任务',
      botOff: 'Bot 监控已关闭（仅提示，不影响 Agent 任务）',
      toast: '已完成',
      dismiss: '清除此通知',
      messages: '3 条消息',
      overflow: '还有 2 项，点击展开全部详情'
    },
    ko: {
      summary: '진행 중 2 · 확인 필요 1 · 미확인 완료 1',
      clearAll: '모두 지우기',
      empty: '진행 중인 작업이 없습니다',
      botOff: 'Bot 모니터링이 꺼져 있습니다(안내만 표시되며 Agent 작업에는 영향 없음)',
      toast: '완료됨',
      dismiss: '이 알림 지우기',
      messages: '메시지 3개',
      overflow: '2개 더 있음. 클릭하여 전체 상세 보기'
    },
    ja: {
      summary: '実行中 2 · 要確認 1 · 未読の完了 1',
      clearAll: 'すべてクリア',
      empty: '進行中のタスクはありません',
      botOff: 'Bot 監視はオフです（表示のみで Agent タスクには影響しません）',
      toast: '完了',
      dismiss: 'この通知をクリア',
      messages: '3 件のメッセージ',
      overflow: 'あと 2 件。クリックして全詳細を展開'
    }
  } as const

  for (const lang of ['en', 'zh-CN', 'ko', 'ja'] as const) {
    it(`renders card title, summary, empty state, clear-all, bot-off hint, row tooltip and toast in ${lang}`, () => {
      const expected = expectations[lang]
      const app = bootApp()
      const items = [
        makeItem('working', { state: 'working', title: 'Working task' }),
        makeItem('blocked', { state: 'blocked', title: 'Blocked task' }),
        makeItem('done', { state: 'done', unread: true, title: 'Done task', messageCount: 3 })
      ]
      const payload = makePayload(app, {
        language: lang,
        expanded: true,
        monitorBot: false,
        snapshot: snapshotWith(items, { working: 1, blocked: 1, done: 1, unreadDone: 1, needsYou: 1 })
      })
      // Seed an earlier snapshot without the done item so the next push fires
      // the completion toast.
      app.applyState({
        ...payload,
        snapshot: snapshotWith([items[0]], { working: 1 })
      })
      app.clock.now += 2000
      app.applyState(payload)

      expect(app.card.querySelector('.card-summary')?.textContent).toBe(expected.summary)
      expect(app.card.querySelector('.clear-all')?.textContent).toBe(expected.clearAll)
      expect(app.card.querySelector('.card-foot')?.textContent).toBe(expected.botOff)
      expect(app.toast.textContent).toBe(expected.toast)
      expect(app.toast.hidden).toBe(false)

      const rows = app.card.querySelectorAll('.row')
      const doneRow = rows.find((row) => row.getAttribute('data-id') === 'done')!
      expect(doneRow.querySelector('.row-dismiss')?.title).toBe(expected.dismiss)
      expect(doneRow.querySelector('.row-dismiss')?.getAttribute('aria-label')).toBe(expected.dismiss)
      expect(doneRow.querySelector('.row-meta')?.textContent).toContain(expected.messages)

      // Empty state uses the same language.
      app.applyState({ ...payload, snapshot: snapshotWith([]) })
      expect(app.card.querySelector('.card-empty')?.textContent).toBe(expected.empty)

      // Overflow tooltip is localized too (10 items -> 8 visible, 2 remaining).
      const many = Array.from({ length: 10 }, (_, i) => makeItem(`m${i}`))
      app.applyState({ ...payload, snapshot: snapshotWith(many, { working: 10 }) })
      const overflow = app.capsule.querySelector('.overflow')!
      expect(overflow.title).toBe(expected.overflow)
      expect(overflow.getAttribute('aria-label')).toBe(expected.overflow)
    })
  }

  it('falls back to zh-CN for unknown or missing language payloads', () => {
    for (const language of ['fr', 'en-US', '', null, 42, undefined] as const) {
      const app = bootApp()
      const payload = makePayload(app, {
        language,
        expanded: true,
        monitorBot: false,
        snapshot: snapshotWith([makeItem('done', { state: 'done', unread: true })], {
          done: 1,
          unreadDone: 1
        })
      })
      app.applyState(payload)
      expect(app.card.querySelector('.card-summary')?.textContent).toBe('未读完成 1')
      expect(app.card.querySelector('.clear-all')?.textContent).toBe('全部清除')
      expect(app.card.querySelector('.card-foot')?.textContent).toContain('Bot 监控已关闭')
    }
  })
})

describe('helper app.js language metadata, plurals and dictionary alignment', () => {
  it('syncs <html lang>, capsule aria-label and clears the static Chinese toast initial text', () => {
    const app = bootApp()
    expect(app.document.documentElement.getAttribute('lang')).toBe('zh-CN')
    expect(app.capsule.getAttribute('aria-label')).toBe('Agent Island 悬浮岛')
    expect(app.toast.textContent).toBe('')
    expect(app.toast.hidden).toBe(true)
    app.applyState(makePayload(app, { language: 'en', expanded: true }))
    expect(app.document.documentElement.getAttribute('lang')).toBe('en')
    expect(app.capsule.getAttribute('aria-label')).toBe('Agent Island floating island')
    app.applyState(makePayload(app, { language: 'ko', expanded: true }))
    expect(app.document.documentElement.getAttribute('lang')).toBe('ko')
    expect(app.capsule.getAttribute('aria-label')).toBe('Agent Island 플로팅 아일랜드')
    app.applyState(makePayload(app, { language: 'ja', expanded: true }))
    expect(app.document.documentElement.getAttribute('lang')).toBe('ja')
    expect(app.capsule.getAttribute('aria-label')).toBe('Agent Island フローティングアイランド')
    // Unknown values fall back to zh-CN and update the metadata again.
    app.applyState(makePayload(app, { language: 'fr', expanded: true }))
    expect(app.document.documentElement.getAttribute('lang')).toBe('zh-CN')
    expect(app.capsule.getAttribute('aria-label')).toBe('Agent Island 悬浮岛')
  })

  it('uses English singular forms for 1 item, 1 message and 1 visible item in bot hints', () => {
    const app = bootApp()
    const done = makeItem('done-1', { state: 'done', unread: true, messageCount: 1 })
    app.applyState(makePayload(app, {
      language: 'en',
      expanded: true,
      monitorBot: false,
      snapshot: {
        type: 'snapshot',
        seq: 1,
        generatedAt: 1_700_000_000_000,
        counts: { working: 0, blocked: 0, waiting: 0, done: 0, failed: 0, unreadDone: 0, needsYou: 0, total: 1 },
        items: [done]
      }
    }))
    const dismiss = app.card.querySelector('.row-dismiss')
    expect(dismiss?.title).toBe('Dismiss this notification')
    const meta = app.card.querySelector('.row-meta')?.textContent ?? ''
    expect(meta).toContain('1 message')
    expect(meta).not.toContain('1 messages')
    // Snapshot without counts falls back to a singular item count.
    app.applyState(makePayload(app, {
      language: 'en',
      expanded: true,
      snapshot: { items: [makeItem('solo')] }
    }))
    expect(app.card.querySelector('.card-summary')?.textContent).toBe('1 item')
    expect(app.window.__agentIsland.t('overflowMore', { count: undefined })).toBe(
      ' more; click to expand all details'
    )
    expect(app.window.__agentIsland.t('overflowMore', { count: null })).toBe(
      ' more; click to expand all details'
    )
  })

  it('keeps the {placeholder} set of every embedded dictionary key aligned across all four languages', () => {
    const app = bootApp()
    const messages = app.window.__agentIsland.messages
    const zhKeys = Object.keys(messages['zh-CN']).sort()
    expect(zhKeys).toContain('capsuleAriaLabel')
    expect(zhKeys.length).toBeGreaterThanOrEqual(14)
    const placeholders = (value: string): string[] =>
      [...new Set(value.match(/\{(\w+)\}/g) ?? [])].sort()
    for (const lang of ['en', 'zh-CN', 'ko', 'ja']) {
      expect(Object.keys(messages[lang]).sort(), `${lang} key set`).toEqual(zhKeys)
      for (const key of zhKeys) {
        expect(placeholders(messages[lang][key]), `${lang}:${key}`).toEqual(
          placeholders(messages['zh-CN'][key])
        )
      }
    }
    for (const value of Object.values(messages.ko)) {
      expect(value).not.toContain('도우미')
      expect(value).not.toMatch(/섬/)
    }
    const jaValues = Object.values(messages.ja).join('\n')
    expect(jaValues).not.toMatch(/フローティング島|島が|島は/)
    expect(messages.ja.capsuleAriaLabel).toContain('アイランド')
  })
})

describe('helper index.html static markup', () => {
  it('contains no hardcoded Chinese aria-label or toast text', () => {
    const html = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/index.html'), 'utf8')
    expect(html).not.toContain('悬浮岛')
    expect(html).not.toContain('已完成')
    expect(html).toContain('id="capsule"')
    expect(html).toContain('aria-label="Agent Island"')
    expect(html).toContain('<div id="toast" class="toast" hidden></div>')
  })
})
