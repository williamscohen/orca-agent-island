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
  window: Record<string, unknown> & { __agentIsland: { applyState(payload: unknown): void } }
  document: { documentElement: FakeElement; getElementById(id: string): FakeElement | null }
  shell: FakeElement
  capsule: FakeElement
  card: FakeElement
  toast: FakeElement
  fireInterval(ms: number): void
  pointerDown(target?: FakeElement): void
  pointerMove(x: number, y: number, pointerId?: number): void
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
  const timeouts = new Map<number, () => void>()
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
    setTimeout: (fn: () => void, _ms: number): number => {
      const id = nextTimer++
      timeouts.set(id, fn)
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
  const applyState = (payload: Record<string, unknown>): void => {
    appWindow.__agentIsland.applyState(payload)
  }
  const fireInterval = (ms: number): void => {
    const timer = intervals.find((entry) => entry.ms === ms)
    if (!timer) throw new Error(`no interval registered for ${ms}ms`)
    timer.fn()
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
    pointerDown,
    pointerMove,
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
