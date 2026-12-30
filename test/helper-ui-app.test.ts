import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

type Listener = (event: Record<string, unknown>) => void

type FocusOptions = { preventScroll?: boolean }

interface FakeFocusCall {
  element: FakeElement
  options: FocusOptions | undefined
}

interface FakeDocumentHost {
  activeElement: FakeElement | null
  focusHook: ((element: FakeElement, options?: FocusOptions) => void) | null
  rejectFocusOptions: boolean
  focusLog: FakeFocusCall[]
  onElementRemoved(node: FakeElement): void
}

class FakeElement {
  readonly tagName: string
  className = ''
  hidden = false
  inert = false
  title = ''
  type = ''
  tabIndex = 0
  innerHTML = ''
  scrollTop = 0
  scrollHeight = 0
  clientHeight = 0
  focused = false
  readonly style: Record<string, string> = {}
  readonly children: FakeElement[] = []
  private host: FakeDocumentHost | null
  private readonly attributes = new Map<string, string>()
  private readonly listeners = new Map<string, Listener[]>()
  private text = ''

  constructor(tagName: string, host: FakeDocumentHost | null = null) {
    this.tagName = tagName
    this.host = host
  }

  get textContent(): string {
    return this.text
  }

  set textContent(value: string) {
    this.text = String(value)
    for (const child of [...this.children]) {
      this.host?.onElementRemoved(child)
    }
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
    const existing = this.children.indexOf(child)
    if (existing >= 0) this.children.splice(existing, 1)
    this.children.push(child)
    child.host = this.host
    return child
  }

  insertBefore(child: FakeElement, ref: FakeElement | null): FakeElement {
    if (ref !== null && !this.children.includes(ref)) {
      throw new Error('insertBefore reference is not a child')
    }
    const existing = this.children.indexOf(child)
    if (existing >= 0) this.children.splice(existing, 1)
    if (ref === null) {
      this.children.push(child)
    } else {
      const index = this.children.indexOf(ref)
      this.children.splice(index, 0, child)
    }
    child.host = this.host
    return child
  }

  removeChild(child: FakeElement): FakeElement {
    const index = this.children.indexOf(child)
    if (index < 0) {
      throw new Error('removeChild target is not a child')
    }
    this.children.splice(index, 1)
    this.host?.onElementRemoved(child)
    return child
  }

  focus(options?: FocusOptions): void {
    if (this.host?.rejectFocusOptions && options && options.preventScroll) {
      throw new TypeError('focus options are not supported')
    }
    this.focused = true
    const host = this.host
    if (host) {
      host.activeElement = this
      host.focusLog.push({ element: this, options })
      if (host.focusHook) host.focusHook(this, options)
    }
  }

  blur(): void {
    this.focused = false
    if (this.host && this.host.activeElement === this) {
      this.host.activeElement = null
    }
  }

  contains(node: FakeElement): boolean {
    if (node === this) return true
    return this.children.some((child) => child.contains(node))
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
    // Mirror a real DOM NodeList: array-like but WITHOUT Array.prototype
    // methods such as `indexOf`. Code that needs an Array must convert first.
    Object.defineProperty(found, 'indexOf', { value: undefined, enumerable: false })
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
      setPhase(phaseName: string): void
      setSlots(leftCss: string, topCss: string, cardLeftCss: string, cardTopCss: string, capsuleWCss?: string, capsuleHCss?: string, toastLeftCss?: string, toastTopCss?: string): void
      messages: Record<string, Record<string, string>>
      t(key: string, vars?: Record<string, unknown>): string
    }
  }
  document: {
    documentElement: FakeElement
    readonly activeElement: FakeElement | null
    getElementById(id: string): FakeElement | null
    createElement(tag: string): FakeElement
  }
  shell: FakeElement
  capsule: FakeElement
  card: FakeElement
  toast: FakeElement
  toggleButton: FakeElement
  focusLog: FakeFocusCall[]
  setFocusHook(fn: ((element: FakeElement, options?: FocusOptions) => void) | null): void
  setFocusOptionsSupported(supported: boolean): void
  fireInterval(ms: number): void
  fireTimeout(ms: number): void
  pointerDown(target?: FakeElement, overrides?: Record<string, unknown>): void
  pointerMove(x: number, y: number, pointerId?: number): void
  pointerUp(pointerId?: number): void
  windowEvent(type: string, event: Record<string, unknown>): void
  applyState(payload: Record<string, unknown>): void
  flushAnimationFrame(): void
  setReducedMotion(matches: boolean): void
}

function bootApp(options: { matchMedia?: boolean; reducedMotion?: boolean } = {}): BootedApp {
  const source = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/app.js'), 'utf8')
  const docHost: FakeDocumentHost = {
    activeElement: null,
    focusHook: null,
    rejectFocusOptions: false,
    focusLog: [],
    onElementRemoved(node: FakeElement): void {
      const active = docHost.activeElement
      if (active && (active === node || node.contains(active))) {
        docHost.activeElement = null
      }
    }
  }
  const shell = new FakeElement('div', docHost)
  shell.className = 'shell'
  const card = new FakeElement('div', docHost)
  card.className = 'card'
  card.hidden = true
  const capsule = new FakeElement('div', docHost)
  capsule.className = 'capsule'
  const toast = new FakeElement('div', docHost)
  toast.className = 'toast'
  toast.hidden = true
  const toggleButton = new FakeElement('button', docHost)
  toggleButton.className = 'island-toggle'
  toggleButton.setAttribute('aria-expanded', 'false')
  toggleButton.setAttribute('aria-controls', 'card')
  // Mirror the real index.html structure so shell-scoped queries find the
  // capsule/card avatars and the accessible toggle button.
  shell.appendChild(card)
  shell.appendChild(toggleButton)
  shell.appendChild(capsule)
  shell.appendChild(toast)
  const documentElement = new FakeElement('html', docHost)
  const byId = new Map<string, FakeElement>([
    ['shell', shell],
    ['card', card],
    ['capsule', capsule],
    ['toast', toast],
    ['island-toggle', toggleButton]
  ])
  const document = {
    documentElement,
    get activeElement(): FakeElement | null {
      return docHost.activeElement
    },
    getElementById: (id: string): FakeElement | null => byId.get(id) ?? null,
    createElement: (tag: string): FakeElement => new FakeElement(tag, docHost)
  }
  const sent: Record<string, unknown>[] = []
  const windowListeners = new Map<string, Listener[]>()
  const clock = { now: 1_700_000_000_000 }
  const animationFrames: Array<(time: number) => void> = []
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
  windowObj.requestAnimationFrame = (callback: (time: number) => void): number => {
    animationFrames.push(callback)
    return animationFrames.length
  }
  let reducedMotionMatches = options.reducedMotion === true
  const mediaListeners: Array<(event: { matches: boolean }) => void> = []
  if (options.matchMedia) {
    windowObj.matchMedia = (query: string): Record<string, unknown> => ({
      get matches(): boolean {
        return reducedMotionMatches
      },
      media: query,
      addEventListener(_type: string, listener: (event: { matches: boolean }) => void): void {
        mediaListeners.push(listener)
      },
      removeEventListener(): void {}
    })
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
  const pointerDown = (target: FakeElement = capsule, overrides: Record<string, unknown> = {}): void => {
    capsule.dispatch('pointerdown', {
      button: 0,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
      target,
      preventDefault: () => {},
      stopPropagation: () => {},
      ...overrides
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
  const flushAnimationFrame = (): void => {
    const batch = animationFrames.splice(0, animationFrames.length)
    for (const callback of batch) callback(clock.now)
  }
  const setReducedMotion = (matches: boolean): void => {
    reducedMotionMatches = matches
    for (const listener of [...mediaListeners]) listener({ matches })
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
    toggleButton,
    focusLog: docHost.focusLog,
    setFocusHook: (fn): void => {
      docHost.focusHook = fn
    },
    setFocusOptionsSupported: (supported): void => {
      docHost.rejectFocusOptions = !supported
    },
    fireInterval,
    fireTimeout,
    pointerDown,
    pointerMove,
    pointerUp,
    windowEvent,
    applyState,
    flushAnimationFrame,
    setReducedMotion
  }
}

function installCaptureSpies(app: BootedApp): { captured: number[]; released: number[] } {
  const captured: number[] = []
  const released: number[] = []
  const capsule = app.capsule as FakeElement & {
    setPointerCapture?: (pointerId: number) => void
    releasePointerCapture?: (pointerId: number) => void
  }
  capsule.setPointerCapture = (pointerId: number): void => {
    captured.push(pointerId)
  }
  capsule.releasePointerCapture = (pointerId: number): void => {
    released.push(pointerId)
  }
  return { captured, released }
}

function makeItem(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    kind: 'bot',
    source: 'bot_item',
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

    // Pressing the capsule sends pointer_press:true to suppress native hover,
    // but must not send hover:false before it is a drag.
    app.pointerDown()
    expect(app.sent).toEqual([{ type: 'pointer_press', pressed: true }])
    // A tiny movement below 4px still emits nothing new.
    app.pointerMove(11, 10)
    expect(app.sent).toEqual([{ type: 'pointer_press', pressed: true }])
    // Native state push (e.g. snapshot/visibility) while the pointer is merely
    // down must NOT clear the pending drag.
    app.applyState(makePayload(app, { expanded: false }))
    app.applyState(makePayload(app, { expanded: true }))
    expect(app.sent).toEqual([{ type: 'pointer_press', pressed: true }])

    // Crossing the threshold emits hover collapse first, then drag_start once.
    app.pointerMove(14, 10)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.pointerMove(40, 10)
    app.pointerMove(80, 30)
    expect(app.sent).toHaveLength(3)

    // State pushes with the same dock edge must preserve the started drag:
    // if it were cleared, a later pointer move would emit drag_start again.
    app.sent.length = 0
    app.applyState(makePayload(app, { expanded: false, dockEdge: 'right' }))
    app.pointerMove(120, 40)
    expect(app.sent).toEqual([])

    // The completed drag settles on a different dock edge, which clears the
    // drag state and notifies native with pointer_press:false + drag_end;
    // further moves must not start a second drag.
    app.applyState(makePayload(app, { expanded: false, dockEdge: 'left' }))
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
    app.sent.length = 0
    app.pointerMove(160, 50)
    expect(app.sent).toEqual([])
    // And a new press can start a fresh gesture afterward.
    app.pointerDown()
    app.pointerMove(165, 50)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
  })

  it('starts a drag from the drag-handle child as well as the capsule', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    app.sent.length = 0
    const grip = app.capsule.querySelector('.drag-handle')
    expect(grip).not.toBeNull()
    app.pointerDown(grip!)
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
  })

  it('clears drag state and emits drag_end on pointerup, pointercancel and blur', () => {
    for (const variant of ['pointerup', 'pointercancel', 'blur'] as const) {
      const app = bootApp()
      app.applyState(makePayload(app, { expanded: true }))
      app.sent.length = 0

      // Pending press (< threshold): ending the gesture stops a later drag,
      // sends pointer_press:false and never emits drag_end.
      app.pointerDown()
      app.pointerMove(11, 10)
      app.windowEvent(variant, { pointerId: 1 })
      app.pointerMove(100, 100)
      expect(app.sent, `${variant} pending`).toEqual([
        { type: 'pointer_press', pressed: true },
        { type: 'pointer_press', pressed: false }
      ])

      // Started drag: ending the gesture clears it so moves do not re-fire,
      // then notifies the native side once via pointer_press:false + drag_end.
      app.sent.length = 0
      app.pointerDown()
      app.pointerMove(15, 10)
      expect(app.sent, `${variant} started`).toEqual([
        { type: 'pointer_press', pressed: true },
        { type: 'hover', hovered: false },
        { type: 'drag_start' }
      ])
      app.sent.length = 0
      app.windowEvent(variant, { pointerId: 1 })
      app.pointerMove(120, 120)
      expect(app.sent, `${variant} cleared`).toEqual([
        { type: 'pointer_press', pressed: false },
        { type: 'drag_end' }
      ])
    }
  })

  it('does not capture the pointer for a short press and keeps child clicks working', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    const { captured, released } = installCaptureSpies(app)
    app.sent.length = 0
    const slot = app.capsule.querySelector('.slot')!

    app.pointerDown(slot)
    app.pointerMove(12, 11)
    app.pointerUp()
    expect(captured).toEqual([])
    expect(released).toEqual([])
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'pointer_press', pressed: false }
    ])

    const click = { value: false }
    slot.dispatch('click', slotEvent(click))
    expect(click.value).toBe(false)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'pointer_press', pressed: false },
      { type: 'jump', id: 'a' }
    ])
  })

  it('captures the pointer only after crossing the drag threshold and releases it on every drag end path', () => {
    for (const variant of ['pointerup', 'pointercancel', 'blur'] as const) {
      const app = bootApp()
      app.applyState(makePayload(app, { expanded: true }))
      const { captured, released } = installCaptureSpies(app)
      app.sent.length = 0

      app.pointerDown()
      expect(captured).toEqual([])
      app.pointerMove(13, 10)
      expect(captured).toEqual([])
      expect(app.sent).toEqual([{ type: 'pointer_press', pressed: true }])

      app.pointerMove(14, 10)
      expect(captured, `${variant} capture`).toEqual([1])
      expect(app.sent).toEqual([
        { type: 'pointer_press', pressed: true },
        { type: 'hover', hovered: false },
        { type: 'drag_start' }
      ])

      app.pointerMove(40, 10)
      expect(captured, `${variant} capture once`).toEqual([1])

      app.sent.length = 0
      app.windowEvent(variant, { pointerId: 1 })
      expect(released, `${variant} release`).toEqual([1])
      expect(app.sent, `${variant} drag_end`).toEqual([
        { type: 'pointer_press', pressed: false },
        { type: 'drag_end' }
      ])

      // A second drag starts from a clean capture state.
      app.sent.length = 0
      app.pointerDown()
      app.pointerMove(20, 10)
      expect(captured, `${variant} recapture`).toEqual([1, 1])
      expect(app.sent).toEqual([
        { type: 'pointer_press', pressed: true },
        { type: 'hover', hovered: false },
        { type: 'drag_start' }
      ])
      app.sent.length = 0
      app.pointerUp()
      expect(released, `${variant} rerelease`).toEqual([1, 1])
      expect(app.sent).toEqual([
        { type: 'pointer_press', pressed: false },
        { type: 'drag_end' }
      ])
    }
  })

  it('keeps drag_end working when releasePointerCapture throws and allows the next capture', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    const captured: number[] = []
    let releaseCalls = 0
    const capsule = app.capsule as FakeElement & {
      setPointerCapture?: (pointerId: number) => void
      releasePointerCapture?: (pointerId: number) => void
    }
    capsule.setPointerCapture = (pointerId: number): void => {
      captured.push(pointerId)
    }
    capsule.releasePointerCapture = (): void => {
      releaseCalls += 1
      throw new Error('release failed')
    }
    app.sent.length = 0

    app.pointerDown()
    app.pointerMove(20, 10)
    expect(captured).toEqual([1])
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.sent.length = 0
    app.pointerUp()
    expect(releaseCalls).toBe(1)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])

    // The failed release still clears captured state so the next drag captures.
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(captured).toEqual([1, 1])
    app.sent.length = 0
    app.pointerUp()
    expect(releaseCalls).toBe(2)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
  })

  it('tolerates setPointerCapture and releasePointerCapture exceptions', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    const capsule = app.capsule as FakeElement & {
      setPointerCapture?: (pointerId: number) => void
      releasePointerCapture?: (pointerId: number) => void
    }
    capsule.setPointerCapture = (): void => {
      throw new Error('capture failed')
    }
    capsule.releasePointerCapture = (): void => {
      throw new Error('release failed')
    }
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.sent.length = 0
    app.pointerUp()
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
  })

  it('ignores secondary pointerdown events while a press is already pending', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    const { captured, released } = installCaptureSpies(app)
    app.sent.length = 0

    app.pointerDown()
    expect(app.sent).toEqual([{ type: 'pointer_press', pressed: true }])
    // A second pointer or a non-primary pointer must not replace the gesture.
    app.pointerDown(app.capsule, { pointerId: 2, clientX: 80, clientY: 80 })
    app.pointerDown(app.capsule, { pointerId: 3, isPrimary: false })
    expect(app.sent).toEqual([{ type: 'pointer_press', pressed: true }])

    // The original pointer still drives the drag and capture uses its id.
    app.pointerMove(20, 10, 1)
    expect(captured).toEqual([1])
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.sent.length = 0
    app.pointerUp(1)
    expect(released).toEqual([1])
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
  })

  it('ignores non-primary pointerdown events', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    app.sent.length = 0
    app.pointerDown(app.capsule, { isPrimary: false })
    expect(app.sent).toEqual([])
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([])
  })

  it('emits pointer_press press/release pairs for releases and state cleanup', () => {
    for (const action of ['pointerup', 'pointercancel', 'blur'] as const) {
      const app = bootApp()
      app.applyState(makePayload(app, { expanded: true }))
      app.sent.length = 0
      app.pointerDown()
      expect(app.sent, `${action} press`).toEqual([{ type: 'pointer_press', pressed: true }])
      app.windowEvent(action, { pointerId: 1 })
      expect(app.sent, `${action} release`).toEqual([
        { type: 'pointer_press', pressed: true },
        { type: 'pointer_press', pressed: false }
      ])
      app.sent.length = 0
      app.windowEvent(action, { pointerId: 1 })
      // A second blur on the still-expanded card collapses it (Issue #47 H3).
      expect(app.sent, `${action} second release`).toEqual(
        action === 'blur' ? [{ type: 'hover', hovered: false }] : []
      )
    }

    const app = bootApp()
    app.applyState(makePayload(app, { dockEdge: 'right', position: { x: 10, y: 20 }, expanded: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.sent.length = 0
    app.applyState(makePayload(app, { dockEdge: 'right', position: { x: 200, y: 240 }, expanded: true }))
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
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


describe('helper app.js worker ordering (production script)', () => {
  it('preserves the worker snapshot order verbatim instead of re-sorting by priority', () => {
    const app = bootApp()
    const items = [
      makeItem('done-read', { state: 'done', unread: false }),
      makeItem('working-1', { state: 'working' }),
      makeItem('waiting-1', { state: 'waiting' }),
      makeItem('blocked-1', { state: 'blocked' }),
      makeItem('unread-done', { state: 'done', unread: true })
    ]
    const base = makePayload(app, { expanded: true })
    const snapshot = { ...(base.snapshot as Record<string, unknown>), items }
    app.applyState({ ...base, snapshot })

    // The capsule keeps the worker's order verbatim; the card groups rows by
    // status (needs you -> working -> done/failed) preserving order inside each.
    const expectedCapsule = ['done-read', 'working-1', 'waiting-1', 'blocked-1', 'unread-done']
    const slots = app.capsule.querySelectorAll('.slot').map((slot) => slot.getAttribute('data-id'))
    expect(slots).toEqual(expectedCapsule)
    const rows = app.card.querySelectorAll('.row')
    expect(rows.map((row) => row.getAttribute('data-id'))).toEqual([
      'blocked-1',
      'waiting-1',
      'working-1',
      'done-read',
      'unread-done'
    ])

    // priorityOf still drives visual styling metadata only.
    const priorityById = new Map(
      rows.map((row) => [row.getAttribute('data-id'), row.getAttribute('data-priority')])
    )
    expect(priorityById.get('blocked-1')).toBe('0')
    expect(priorityById.get('waiting-1')).toBe('1')
    expect(priorityById.get('working-1')).toBe('3')
    expect(priorityById.get('done-read')).toBe('4')
    expect(priorityById.get('unread-done')).toBe('2')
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

describe('helper app.js collapsed avatar and expanded row jump parity (Issue #60)', () => {
  it('emits the same jump command for a collapsed slot avatar and the expanded row', () => {
    const app = bootApp()
    const items = [
      makeItem('remote-bot-task', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'remote-bot-1',
        hostLabel: 'host-a'
      })
    ]
    const snapshot = {
      ...((makePayload(app).snapshot) as Record<string, unknown>),
      items
    }

    app.applyState(makePayload(app, { expanded: false, snapshot }))
    app.sent.length = 0
    const slot = app.capsule.querySelectorAll('.slot')[0]!
    slot.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'jump', id: 'remote-bot-task' }])

    app.applyState(makePayload(app, { expanded: true, snapshot }))
    app.sent.length = 0
    const row = app.card.querySelectorAll('.row')[0]!
    row.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'jump', id: 'remote-bot-task' }])
  })
})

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
    // Issue #45: terminal Agent rows never reach the floating island.
    expect(byId.has('agent-1')).toBe(false)
    const slots = app.capsule.querySelectorAll('.slot')
    const slot1 = slots.find((slot) => slot.getAttribute('data-id') === 'bot-1')!
    expect(slot1.getAttribute('aria-label')).toMatch(/^Writer · /)
    expect(slots.some((slot) => slot.getAttribute('data-id') === 'agent-1')).toBe(false)
  })

  it('filters terminal Agent rows out of the island and never assigns brand marks to Bot rows', () => {
    const app = bootApp()
    const items = [
      makeItem('claude-agent', { kind: 'agent', source: 'terminal', agent: 'claude', title: '终端 Agent 行' }),
      makeItem('codex-agent', { kind: 'agent', source: 'terminal', agent: 'codex', title: '终端 Agent 行 2' }),
      makeItem('brand-bot', { kind: 'bot', source: 'bot_item', agent: 'codex', botName: 'Writer' }),
      makeItem('unknown-bot', { kind: 'bot', source: 'bot_item', agent: 'mystery', botName: 'Mystery' })
    ]
    app.applyState(makePayload(app, {
      expanded: true,
      snapshot: { ...(makePayload(app).snapshot as Record<string, unknown>), items }
    }))
    // Only Bot rows render in the capsule and card; terminal Agents are filtered.
    const slots = app.capsule.querySelectorAll('.slot').map((slot) => slot.getAttribute('data-id'))
    expect(slots).toEqual(['brand-bot', 'unknown-bot'])
    const rows = app.card.querySelectorAll('.row')
    expect(rows.map((row) => row.getAttribute('data-id'))).toEqual(['brand-bot', 'unknown-bot'])
    expect(app.card.querySelectorAll('.avatar-brand')).toHaveLength(0)
    for (const row of rows) {
      const avatar = row.querySelector('.row-avatar')!
      expect(avatar.className).toContain('avatar-bot-fallback')
      const glyph = avatar.querySelector('.avatar-glyph')
      expect(glyph?.innerHTML).toContain('<svg class="bot-fallback-icon"')
      expect(glyph?.innerHTML).not.toContain('brand-icon')
      expect(glyph?.innerHTML).not.toContain('xmlns')
      expect(glyph?.innerHTML).not.toContain('http://')
      expect(glyph?.innerHTML).not.toContain('https://')
    }
    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    expect(css).toContain('--brand-bg: #222733;')
    expect(css).toContain('--brand-ink: #f4f4f5;')
    expect(css).toContain('.avatar-bot-fallback,')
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
    expect(hostileAvatar.className).toBe('row-avatar avatar-bot-fallback')
    const hostileGlyph = hostileRow.querySelector('.avatar-glyph')
    expect(hostileGlyph?.innerHTML).toContain('<svg class="bot-fallback-icon"')
    expect(hostileGlyph?.innerHTML).not.toContain('brand-icon')
    expect(hostileGlyph?.innerHTML).not.toContain('script')
    expect(hostileGlyph?.innerHTML).not.toContain('xmlns')
    expect(hostileGlyph?.innerHTML).not.toMatch(/\son[a-z]+=/i)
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
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'pointer_press', pressed: false }
    ])
    const firstClick = { value: false }
    slot.dispatch('click', slotEvent(firstClick))
    expect(firstClick.value).toBe(false)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'pointer_press', pressed: false },
      { type: 'jump', id: 'a' }
    ])

    // A real drag from the slot starts once, then release ends the drag.
    app.sent.length = 0
    app.pointerDown(slot)
    app.pointerMove(14, 10)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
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

    // A new drag resets pending suppression without waiting for a click.
    app.sent.length = 0
    app.pointerDown(slot)
    app.pointerMove(14, 10)
    app.pointerUp()
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' },
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
    app.sent.length = 0
    app.pointerDown(slot)
    app.pointerMove(11, 10)
    app.pointerUp()
    const afterPress = { value: false }
    slot.dispatch('click', slotEvent(afterPress))
    expect(afterPress.value).toBe(false)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'pointer_press', pressed: false },
      { type: 'jump', id: 'a' }
    ])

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
    const { captured, released } = installCaptureSpies(app)
    app.applyState(makePayload(app, { dockEdge: 'right', position, expanded: true }))
    app.sent.length = 0
    expect(app.sent).toEqual([])

    app.pointerDown()
    app.pointerMove(20, 10)
    expect(captured).toEqual([1])
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.sent.length = 0

    // Same edge and same position pushes (hover expansion/snapshot) keep the drag.
    app.applyState(makePayload(app, { dockEdge: 'right', position, expanded: false }))
    app.applyState(makePayload(app, { dockEdge: 'right', position, expanded: true }))
    app.pointerMove(60, 30)
    expect(app.sent).toEqual([])
    expect(released).toEqual([])

    // Same edge, new position: the free drag completed and cleared the gesture,
    // releasing pointer capture and notifying native with pointer_press:false
    // + drag_end.
    app.applyState(makePayload(app, { dockEdge: 'right', position: { x: 200, y: 240 }, expanded: true }))
    expect(released).toEqual([1])
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
    app.sent.length = 0
    app.pointerMove(120, 80)
    expect(app.sent).toEqual([])

    // Starting a fresh drag works, captures again, then settles with the same
    // new edge/position.
    app.pointerDown()
    app.pointerMove(30, 40)
    expect(captured).toEqual([1, 1])
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.sent.length = 0
    app.applyState(makePayload(app, { dockEdge: 'right', position: { x: 50, y: 60 }, expanded: true }))
    expect(released).toEqual([1, 1])
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
    app.sent.length = 0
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
        pad_top: 0,
        pad_right: 16,
        pad_bottom: 16,
        pad_left: 16,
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
      '--pad-top': '0px',
      '--pad-right': '16px',
      '--pad-bottom': '16px',
      '--pad-left': '16px',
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
        padTop: 0,
        padRight: 0,
        padBottom: 16,
        padLeft: -3,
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
      '--pad-top': '0px',
      '--pad-right': '0px',
      '--pad-bottom': '16px',
      '--pad-left': '16px',
      '--card-gap': '6px',
      '--edge-margin': '8px',
      '--card-width': '286px',
      '--card-height': '482px',
      '--card-scale': '0.85'
    })

    // No metrics payload still sets the 0.8 reference variables, including
    // backward-compatible 16px padding on all four sides.
    const defaults = bootApp()
    defaults.applyState(makePayload(defaults))
    expect(defaults.shell.style['--capsule-thickness']).toBe('48px')
    expect(defaults.shell.style['--slot-size']).toBe('36px')
    expect(defaults.shell.style['--card-width']).toBe('370px')
    expect(defaults.shell.style['--card-height']).toBe('482px')
    expect(defaults.shell.style['--shadow-pad']).toBe('16px')
    expect(defaults.shell.style['--pad-top']).toBe('16px')
    expect(defaults.shell.style['--pad-right']).toBe('16px')
    expect(defaults.shell.style['--pad-bottom']).toBe('16px')
    expect(defaults.shell.style['--pad-left']).toBe('16px')
    expect(defaults.shell.style['--card-gap']).toBe('6px')
    expect(defaults.shell.style['--capsule-offset-x']).toBe('')
    expect(defaults.shell.style['--capsule-offset-y']).toBe('')
    expect(defaults.shell.classList.contains('has-capsule-offset-x')).toBe(false)
    expect(defaults.shell.classList.contains('has-capsule-offset-y')).toBe(false)
  })

  it('syncs optional capsule offsets and strictly rejects invalid pad and offset metrics', () => {
    const app = bootApp()
    app.applyState(makePayload(app, {
      expanded: true,
      metrics: {
        capsuleOffsetX: 118,
        capsule_offset_x: 118,
        capsuleOffsetY: 0,
        capsule_offset_y: 0
      }
    }))
    expect(app.shell.style['--capsule-offset-x']).toBe('118px')
    expect(app.shell.style['--capsule-offset-y']).toBe('0px')
    expect(app.shell.classList.contains('has-capsule-offset-x')).toBe(true)
    expect(app.shell.classList.contains('has-capsule-offset-y')).toBe(true)

    // snake_case aliases are accepted and fractional offsets stay intact.
    const snake = bootApp()
    snake.applyState(makePayload(snake, {
      metrics: {
        capsule_offset_x: 12.5,
        capsule_offset_y: 7
      }
    }))
    expect(snake.shell.style['--capsule-offset-x']).toBe('12.5px')
    expect(snake.shell.style['--capsule-offset-y']).toBe('7px')
    expect(snake.shell.classList.contains('has-capsule-offset-x')).toBe(true)
    expect(snake.shell.classList.contains('has-capsule-offset-y')).toBe(true)

    // Invalid values for metricNonNegative / optional offsets: strings, NaN,
    // Infinity, negatives and values above the 4000 upper bound. Pads fall
    // back to 16px and capsule offsets/classes are cleared.
    const invalidValues: unknown[] = ['16', Number.NaN, Number.POSITIVE_INFINITY, -1, 4001]
    for (const bad of invalidValues) {
      const invalid = bootApp()
      invalid.applyState(makePayload(invalid, {
        expanded: true,
        metrics: {
          capsuleOffsetX: 30,
          capsuleOffsetY: 12,
          padTop: 0
        }
      }))
      expect(invalid.shell.classList.contains('has-capsule-offset-x')).toBe(true)
      expect(invalid.shell.classList.contains('has-capsule-offset-y')).toBe(true)
      invalid.applyState(makePayload(invalid, {
        expanded: true,
        metrics: {
          capsuleOffsetX: bad,
          capsuleOffsetY: bad,
          padTop: bad,
          padRight: bad,
          padBottom: bad,
          padLeft: bad
        }
      }))
      expect(invalid.shell.style['--capsule-offset-x']).toBe('')
      expect(invalid.shell.style['--capsule-offset-y']).toBe('')
      expect(invalid.shell.classList.contains('has-capsule-offset-x')).toBe(false)
      expect(invalid.shell.classList.contains('has-capsule-offset-y')).toBe(false)
      expect(invalid.shell.style['--pad-top']).toBe('16px')
      expect(invalid.shell.style['--pad-right']).toBe('16px')
      expect(invalid.shell.style['--pad-bottom']).toBe('16px')
      expect(invalid.shell.style['--pad-left']).toBe('16px')
    }

    // Missing or null offsets (e.g. collapsed payloads / older helpers) also
    // clear the variables and flags.
    app.applyState(makePayload(app, { expanded: false, metrics: {} }))
    expect(app.shell.style['--capsule-offset-x']).toBe('')
    expect(app.shell.style['--capsule-offset-y']).toBe('')
    expect(app.shell.classList.contains('has-capsule-offset-x')).toBe(false)
    expect(app.shell.classList.contains('has-capsule-offset-y')).toBe(false)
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

describe('helper app.js overflow button, capsule wheel scrolling and click/keyboard expansion', () => {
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
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])

    // After the native/Host side expands, clicking again collapses immediately.
    app.applyState(itemsPayload(app, eleven, { expanded: true, visible: true }))
    app.sent.length = 0
    const expandedOverflow = app.capsule.querySelector('.overflow')!
    expandedOverflow.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: false, manual: true }])
  })

  it('suppresses the first overflow click after a real drag and leaves short presses clickable', () => {
    const app = bootApp()
    const eleven = manyItems(11)
    app.applyState(itemsPayload(app, eleven, { expanded: true, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.pointerUp()
    app.sent.length = 0
    const overflow = app.capsule.querySelector('.overflow')!
    const suppressed = { value: false }
    overflow.dispatch('click', slotEvent(suppressed))
    expect(suppressed.value).toBe(true)
    expect(app.sent).toEqual([])
    overflow.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: false, manual: true }])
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
    expect(app.capsule.children).toHaveLength(10)
    expect(overflowText()).toBe('+3')
    const seen = new Set(initial)
    const hidden = allIds.filter((id) => !seen.has(id))
    expect(hidden).toHaveLength(3)

    const first = wheelEvent(app, 1, 0)
    expect(first.prevented).toBe(true)
    const afterOne = visibleIds()
    expect(afterOne).toHaveLength(8)
    expect(afterOne).toEqual([...initial.slice(1), hidden[0]])
    expect(app.capsule.children).toHaveLength(10)
    expect(overflowText()).toBe('+2')
    expect(app.sent).toEqual([])

    expect(wheelEvent(app, 0, -1).prevented).toBe(true)
    expect(visibleIds()).toEqual(initial)
    expect(overflowText()).toBe('+3')
    expect(wheelEvent(app, 0, 1).prevented).toBe(true)
    expect(visibleIds()).toEqual(afterOne)
    expect(overflowText()).toBe('+2')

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
    expect(wheelEvent(app, 5, 0).prevented).toBe(false)
    expect(wheelEvent(app, 0, -5).prevented).toBe(true)
    expect(overflowText()).toBe('+1')

    wheelEvent(app, 1, 0)
    expect(overflowText()).toBe('▲')
    app.applyState(itemsPayload(app, manyItems(9), { expanded: false, visible: true }))
    const clamped = visibleIds()
    expect(clamped).toHaveLength(8)
    expect(overflowText()).toBe('▲')
    expect(clamped).not.toContain('many-00')
    app.applyState(itemsPayload(app, manyItems(4), { expanded: false, visible: true }))
    expect(visibleIds()).toHaveLength(4)
    expect(app.capsule.querySelector('.overflow')).toBeNull()
    expect(wheelEvent(app, 1, 0).prevented).toBe(false)
    expect(wheelEvent(app, 0, 1).prevented).toBe(false)
    expect(app.sent).toEqual([])
  })

  it('does not expand on pointerenter or mouseenter; click expands and collapses', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.capsule.dispatch('pointerenter', {})
    app.capsule.dispatch('mouseenter', {})
    app.document.documentElement.dispatch('mouseenter', {})
    expect(app.sent).toEqual([])
    expect(() => app.fireTimeout(60)).toThrow('no timeout registered for 60ms')
    expect(app.shell.getAttribute('data-expanded')).toBe('false')

    app.capsule.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])

    app.applyState(makePayload(app, { expanded: true, visible: true }))
    app.sent.length = 0
    app.capsule.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: false, manual: true }])
  })

  it('collapses on Escape, outside pointerdown and keyboard Enter/Space expands', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.capsule.dispatch('keydown', { key: 'Enter', preventDefault(): void {}, stopPropagation(): void {} })
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])

    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.capsule.dispatch('keydown', { key: ' ', preventDefault(): void {}, stopPropagation(): void {} })
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])

    app.applyState(makePayload(app, { expanded: true, visible: true }))
    app.sent.length = 0
    app.capsule.dispatch('keydown', { key: 'Escape', preventDefault(): void {}, stopPropagation(): void {} })
    expect(app.sent).toEqual([{ type: 'hover', hovered: false, manual: true }])

    app.applyState(makePayload(app, { expanded: true, visible: true }))
    app.sent.length = 0
    app.document.documentElement.dispatch('keydown', { key: 'Escape', preventDefault(): void {} })
    expect(app.sent).toEqual([{ type: 'hover', hovered: false, manual: true }])

    app.applyState(makePayload(app, { expanded: true, visible: true }))
    app.sent.length = 0
    const outside = app.document.createElement('div')
    app.document.documentElement.dispatch('pointerdown', { target: outside, preventDefault(): void {} })
    expect(app.sent).toEqual([{ type: 'hover', hovered: false, manual: true }])

    app.applyState(makePayload(app, { expanded: true, visible: true }))
    app.sent.length = 0
    app.document.documentElement.dispatch('pointerdown', { target: app.card, preventDefault(): void {} })
    expect(app.sent).toEqual([])

    app.applyState(makePayload(app, { expanded: false, visible: false }))
    app.sent.length = 0
    app.capsule.dispatch('click', slotEvent({ value: false }))
    app.capsule.dispatch('keydown', { key: 'Enter', preventDefault(): void {}, stopPropagation(): void {} })
    expect(app.sent).toEqual([])
  })

  it('does not expand when a drag ends and suppresses only the following click', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.pointerUp()
    app.sent.length = 0
    const dragClick = { value: false }
    app.capsule.dispatch('click', slotEvent(dragClick))
    expect(dragClick.value).toBe(true)
    expect(app.sent).toEqual([])
    app.capsule.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])
  })
})

describe('helper app.js PNG brand avatars, late Bot avatar naming and bottom edge', () => {
  it('renders brand:<key> PNG icons with a pending placeholder and repaints when setAvatar arrives', () => {
    const app = bootApp()
    const items = [
      makeItem('dsh-agent', { kind: 'bot', source: 'bot_item', agent: 'dsh', botName: 'DshBot', avatarKey: 'brand:dsh' }),
      makeItem('deepseek-agent', { kind: 'bot', source: 'bot_item', agent: 'deepseek', botName: 'DeepBot', avatarKey: 'brand:dsh' }),
      makeItem('hermes-agent', { kind: 'bot', source: 'bot_item', agent: 'hermes', botName: 'HermesBot', avatarKey: 'brand:hermes', avatarBg: '#f8fafc' }),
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
      expect(avatar.className).not.toContain('avatar-brand-fullbleed')
      expect(avatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
      expect(avatar.style.backgroundColor).toBe('')
      const slotAvatar = slotFor(id).querySelector('.avatar')!
      expect(slotAvatar.className).toContain('avatar-brand-img')
      expect(slotAvatar.className).not.toContain('avatar-brand-fullbleed')
      expect(slotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    }
    // A light-backdrop brand carries its validated avatarBg on the neutral circle.
    expect(app.window.__agentIsland.setAvatar('brand:hermes', SAFE_WEBP_URI)).toBe(true)
    const hermesRowAvatar = rowFor('hermes-agent').querySelector('.row-avatar')!
    expect(hermesRowAvatar.className).toContain('avatar-brand-img')
    expect(hermesRowAvatar.className).toContain('avatar-brand-fullbleed')
    expect(hermesRowAvatar.style.backgroundColor).toBe('#f8fafc')
    expect(hermesRowAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_WEBP_URI)
    const hermesSlotAvatar = slotFor('hermes-agent').querySelector('.avatar')!
    expect(hermesSlotAvatar.className).toContain('avatar-brand-fullbleed')

    // Bot rows use the same brand:<key> path in both the card and the capsule.
    expect(app.window.__agentIsland.setAvatar('brand:antigravity', SAFE_PNG_URI)).toBe(true)
    const antigravityBotAvatar = rowFor('antigravity-bot').querySelector('.row-avatar')!
    expect(antigravityBotAvatar.className).toContain('avatar-brand-img')
    expect(antigravityBotAvatar.className).not.toContain('avatar-brand-fullbleed')
    expect(antigravityBotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    const antigravitySlotAvatar = slotFor('antigravity-bot').querySelector('.avatar')!
    expect(antigravitySlotAvatar.className).toContain('avatar-brand-img')
    expect(antigravitySlotAvatar.className).not.toContain('avatar-brand-fullbleed')
    expect(antigravitySlotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    const hermesBotAvatar = rowFor('hermes-bot').querySelector('.row-avatar')!
    expect(hermesBotAvatar.className).toContain('avatar-brand-img')
    expect(hermesBotAvatar.className).toContain('avatar-brand-fullbleed')
    expect(hermesBotAvatar.style.backgroundColor).toBe('#f8fafc')
    expect(hermesBotAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_WEBP_URI)
    const hermesBotSlotAvatar = slotFor('hermes-bot').querySelector('.avatar')!
    expect(hermesBotSlotAvatar.className).toContain('avatar-brand-fullbleed')

    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    expect(css).toContain('.avatar-brand-img .avatar-img')
    expect(css).toContain('object-fit: contain;')
    expect(css).toContain('width: 68%;')
    expect(css).toContain('object-fit: cover;')
    expect(css).toContain('.avatar-brand-img.avatar-brand-fullbleed .avatar-img')
    expect(css).toContain('.row-avatar.avatar-brand-img.avatar-brand-fullbleed .avatar-img')
    expect(css).toContain('width: 100%;')
    expect(css).toContain('height: 100%;')
  })

  it('keeps the real Bot name and updates the raster avatar in place when setAvatar arrives', () => {
    const app = bootApp()
    const item = makeItem('av-bot', {
      kind: 'bot',
      source: 'bot_item',
      agent: 'claude',
      botName: '高级开发',
      avatarKey: 'mascot:Z9',
      avatarBg: '#112233',
      title: '任务 av-bot'
    })
    app.applyState(itemsPayload(app, [item], { expanded: true, visible: true }))
    const row = app.card.querySelectorAll('.row').find((entry) => entry.getAttribute('data-id') === 'av-bot')!
    const slot = app.capsule.querySelectorAll('.slot').find((entry) => entry.getAttribute('data-id') === 'av-bot')!
    expect(row.querySelector('.row-name')?.textContent).toBe('高级开发')
    expect(slot.getAttribute('aria-label')).toBe('高级开发 · 任务 av-bot')
    const rowAvatar = row.querySelector('.row-avatar')!
    expect(rowAvatar.querySelector('.avatar-img')).toBeNull()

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
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.sent.length = 0
    app.applyState(makePayload(app, { dockEdge: 'bottom', expanded: false, visible: true }))
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
    app.sent.length = 0
    app.pointerMove(80, 30)
    expect(app.sent).toEqual([])
  })
})

describe('helper app.js hover card incremental rendering and scroll preservation', () => {
  const rowIds = (app: BootedApp): string[] =>
    app.card.querySelectorAll('.row').map((row) => row.getAttribute('data-id') ?? '')

  const rowFor = (app: BootedApp, id: string): FakeElement => {
    const row = app.card.querySelectorAll('.row').find((entry) => entry.getAttribute('data-id') === id)
    if (!row) throw new Error(`row ${id} not found`)
    return row
  }

  const listFor = (app: BootedApp): FakeElement => {
    const lists = app.card.querySelectorAll('.card-list')
    expect(lists).toHaveLength(1)
    return lists[0]
  }

  const snapshotWith = (
    app: BootedApp,
    items: Record<string, unknown>[],
    overrides: Record<string, unknown> = {}
  ): Record<string, unknown> => ({
    ...(makePayload(app).snapshot as Record<string, unknown>),
    items,
    ...overrides
  })

  it('keeps the .card-list node, row nodes and scrollTop across no-op and partial pushes', () => {
    const app = bootApp()
    const items = Array.from({ length: 8 }, (_, index) =>
      makeItem(`row-${index}`, { title: `任务 ${index}` })
    )
    app.applyState(itemsPayload(app, items, { expanded: true }))

    const list = listFor(app)
    list.scrollHeight = 1000
    list.clientHeight = 300
    list.scrollTop = 420
    const initialRows = app.card.querySelectorAll('.row')
    const initialById = new Map(initialRows.map((row) => [row.getAttribute('data-id'), row]))
    expect(rowIds(app)).toEqual(items.map((item) => item.id))

    // Same visible snapshot with a new seq/generatedAt: zero DOM rebuilds.
    app.applyState(itemsPayload(app, items, {
      expanded: true,
      snapshot: snapshotWith(app, items, { seq: 2, generatedAt: app.clock.now + 1000 })
    }))
    expect(listFor(app)).toBe(list)
    expect(list.scrollTop).toBe(420)
    const afterNoop = app.card.querySelectorAll('.row')
    expect(afterNoop).toHaveLength(initialRows.length)
    afterNoop.forEach((row, index) => expect(row).toBe(initialRows[index]))

    // Partial update: only row-3 changes; every other row keeps its node.
    const updated = items.map((item) =>
      item.id === 'row-3' ? { ...item, title: '更新后的任务 3' } : { ...item }
    )
    app.applyState(itemsPayload(app, updated, { expanded: true }))
    expect(listFor(app)).toBe(list)
    expect(list.scrollTop).toBe(420)
    expect(rowIds(app)).toEqual(items.map((item) => item.id))
    for (const item of items) {
      if (item.id === 'row-3') {
        expect(rowFor(app, 'row-3')).not.toBe(initialById.get('row-3'))
        expect(rowFor(app, 'row-3').querySelector('.row-title')?.textContent).toBe('更新后的任务 3')
      } else {
        const id = item.id as string
        expect(rowFor(app, id)).toBe(initialById.get(id))
      }
    }

    // Clamp to the effective scroll range after a content update.
    list.scrollTop = 900
    app.applyState(itemsPayload(app, updated.map((item) => ({ ...item, title: `${item.title}!` })), {
      expanded: true
    }))
    expect(list.scrollTop).toBe(700)
    list.scrollHeight = 500
    list.scrollTop = 400
    app.applyState(itemsPayload(app, updated.map((item) => ({ ...item, title: `${item.title}?` })), {
      expanded: true
    }))
    expect(list.scrollTop).toBe(200)

    // Environments without layout metrics keep the saved offset unchanged.
    ;(list as unknown as { scrollHeight?: number }).scrollHeight = undefined
    ;(list as unknown as { clientHeight?: number }).clientHeight = undefined
    list.scrollTop = 260
    app.applyState(itemsPayload(app, updated.map((item) => ({ ...item, title: `${item.title}#` })), {
      expanded: true
    }))
    expect(list.scrollTop).toBe(260)
  })

  it('reconciles added, removed, updated and reordered rows by item id', () => {
    const app = bootApp()
    const a = makeItem('a', { title: '任务 a' })
    const b = makeItem('b', { title: '任务 b' })
    const c = makeItem('c', { title: '任务 c' })
    app.applyState(itemsPayload(app, [a, b, c], { expanded: true }))
    const list = listFor(app)
    list.scrollHeight = 900
    list.clientHeight = 300
    list.scrollTop = 300
    const rowA = rowFor(app, 'a')
    const rowB = rowFor(app, 'b')
    const rowC = rowFor(app, 'c')

    // Reorder only: same nodes move, no content rebuild, scroll preserved.
    app.applyState(itemsPayload(app, [c, a, b], { expanded: true }))
    expect(listFor(app)).toBe(list)
    expect(rowIds(app)).toEqual(['c', 'a', 'b'])
    expect(rowFor(app, 'a')).toBe(rowA)
    expect(rowFor(app, 'b')).toBe(rowB)
    expect(rowFor(app, 'c')).toBe(rowC)
    expect(list.scrollTop).toBe(300)
    // Reused row nodes keep their jump handler bound to the same item.
    app.sent.length = 0
    rowFor(app, 'c').dispatch('click', {})
    expect(app.sent).toEqual([{ type: 'jump', id: 'c' }])

    // Add d, remove b, update a, reorder to [d, a, c].
    const d = makeItem('d', { title: '任务 d' })
    const aUpdated = { ...a, title: '新任务 a' }
    app.applyState(itemsPayload(app, [d, aUpdated, c], { expanded: true }))
    expect(listFor(app)).toBe(list)
    expect(rowIds(app)).toEqual(['d', 'a', 'c'])
    expect(app.card.querySelectorAll('.row')).toHaveLength(3)
    expect(list.children).toHaveLength(1)
    expect(list.querySelectorAll('.row')).toHaveLength(3)
    expect(rowIds(app)).not.toContain('b')
    expect(rowFor(app, 'd').querySelector('.row-title')?.textContent).toBe('任务 d')
    expect(rowFor(app, 'a')).not.toBe(rowA)
    expect(rowFor(app, 'a').querySelector('.row-title')?.textContent).toBe('新任务 a')
    expect(rowFor(app, 'c')).toBe(rowC)
    expect(list.scrollTop).toBe(300)

    // The worker owns ordering (PR #17): the helper keeps snapshot order
    // verbatim, even when a high-priority item arrives last.
    const blocked = makeItem('urgent', { state: 'blocked', title: '需要你' })
    const afterPriority = [d, aUpdated, c, blocked]
    app.applyState(itemsPayload(app, afterPriority, { expanded: true }))
    // Status grouping puts the blocked row first; order within each group is stable.
    expect(rowIds(app)).toEqual(['urgent', 'd', 'a', 'c'])
    expect(rowFor(app, 'c')).toBe(rowC)
    expect(list.scrollTop).toBe(300)
  })

  it('keeps collapse/expand boundaries clean without stale or duplicate lists', () => {
    const app = bootApp()
    const a = makeItem('a', { title: '任务 a' })
    const b = makeItem('b', { title: '任务 b' })
    const c = makeItem('c', { title: '任务 c' })
    app.applyState(itemsPayload(app, [a, b, c], { expanded: true }))
    const list = listFor(app)
    list.scrollHeight = 900
    list.clientHeight = 300
    list.scrollTop = 250
    const rowA = rowFor(app, 'a')
    const rowC = rowFor(app, 'c')
    expect(app.card.children.map((child) => child.className)).toEqual(['card-head', 'card-list'])

    // Collapse hides the card but keeps the list node for reuse.
    app.applyState(itemsPayload(app, [a, b, c], { expanded: false }))
    expect(app.shell.getAttribute('data-expanded')).toBe('false')
    expect(app.card.hidden).toBe(true)
    expect(app.card.querySelectorAll('.card-list')).toHaveLength(1)

    // Expand with a changed snapshot: reconcile in place, no stale rows.
    const aUpdated = { ...a, title: '更新后的 A' }
    const d = makeItem('d', { title: '任务 d' })
    const next = [aUpdated, c, d]
    app.applyState(itemsPayload(app, next, { expanded: true }))
    expect(app.shell.getAttribute('data-expanded')).toBe('true')
    expect(app.card.hidden).toBe(false)
    expect(app.card.querySelectorAll('.card-list')).toHaveLength(1)
    expect(listFor(app)).toBe(list)
    expect(app.card.children.map((child) => child.className)).toEqual(['card-head', 'card-list'])
    expect(rowIds(app)).toEqual(['a', 'c', 'd'])
    expect(rowFor(app, 'a')).not.toBe(rowA)
    expect(rowFor(app, 'a').querySelector('.row-title')?.textContent).toBe('更新后的 A')
    expect(rowFor(app, 'c')).toBe(rowC)
    expect(list.scrollTop).toBe(250)

    // Hover scroll offset survives a collapse/expand where the hidden scroller
    // reports 0, and is still clamped to the current range.
    list.scrollTop = 600
    app.applyState(itemsPayload(app, next, { expanded: false }))
    list.scrollTop = 0
    app.applyState(itemsPayload(app, next, { expanded: true }))
    expect(listFor(app)).toBe(list)
    expect(list.scrollTop).toBe(600)
    list.scrollTop = 580
    app.applyState(itemsPayload(app, next, { expanded: false }))
    list.scrollTop = 0
    list.scrollHeight = 500
    app.applyState(itemsPayload(app, next, { expanded: true }))
    expect(list.scrollTop).toBe(200)

    // Non-empty -> empty drops the list; empty -> non-empty creates a single
    // fresh list with only the new rows.
    app.applyState(itemsPayload(app, [], { expanded: true }))
    expect(app.card.querySelectorAll('.card-list')).toHaveLength(0)
    expect(app.card.querySelectorAll('.card-empty')).toHaveLength(1)
    expect(app.card.querySelectorAll('.row')).toHaveLength(0)
    expect(app.card.children.map((child) => child.className)).toEqual(['card-head', 'card-empty'])

    app.applyState(itemsPayload(app, [makeItem('e'), makeItem('f')], { expanded: true }))
    const freshList = listFor(app)
    expect(freshList).not.toBe(list)
    expect(app.card.querySelectorAll('.card-list')).toHaveLength(1)
    expect(app.card.querySelectorAll('.card-empty')).toHaveLength(0)
    expect(rowIds(app)).toEqual(['e', 'f'])
    expect(app.card.children.map((child) => child.className)).toEqual(['card-head', 'card-list'])
    expect(freshList.children).toHaveLength(1)
    expect(freshList.querySelectorAll('.row')).toHaveLength(2)
  })

  it('uses the real DOM insertBefore and removeChild branches for reorder, add and remove', () => {
    const app = bootApp()
    const a = makeItem('a', { title: '任务 a' })
    const b = makeItem('b', { title: '任务 b' })
    const c = makeItem('c', { title: '任务 c' })
    app.applyState(itemsPayload(app, [a, b, c], { expanded: true }))
    const list = listFor(app)
    const body = list.querySelector('.card-group-body')!
    expect(typeof body.insertBefore).toBe('function')
    expect(typeof body.removeChild).toBe('function')

    let insertCalls = 0
    let removeCalls = 0
    const originalInsert = body.insertBefore.bind(body)
    const originalRemove = body.removeChild.bind(body)
    body.insertBefore = (child: FakeElement, ref: FakeElement | null): FakeElement => {
      insertCalls += 1
      return originalInsert(child, ref)
    }
    body.removeChild = (child: FakeElement): FakeElement => {
      removeCalls += 1
      return originalRemove(child)
    }
    const rowA = rowFor(app, 'a')
    const rowB = rowFor(app, 'b')
    const rowC = rowFor(app, 'c')

    // Pure reorder moves existing nodes through insertBefore only.
    app.applyState(itemsPayload(app, [c, a, b], { expanded: true }))
    expect(rowIds(app)).toEqual(['c', 'a', 'b'])
    expect(rowFor(app, 'a')).toBe(rowA)
    expect(rowFor(app, 'b')).toBe(rowB)
    expect(rowFor(app, 'c')).toBe(rowC)
    expect(insertCalls).toBeGreaterThan(0)
    expect(removeCalls).toBe(0)

    // Replacing a row and removing another exercises both branches.
    insertCalls = 0
    removeCalls = 0
    const d = makeItem('d', { title: '任务 d' })
    app.applyState(itemsPayload(app, [{ ...a, title: '新 a' }, c, d], { expanded: true }))
    expect(rowIds(app)).toEqual(['a', 'c', 'd'])
    expect(insertCalls).toBeGreaterThan(0)
    expect(removeCalls).toBeGreaterThan(0)
    expect(body.querySelectorAll('.row')).toHaveLength(3)
  })

  it('restores focus with preventScroll and reasserts scrollTop after focus moves', () => {
    const app = bootApp()
    const items = Array.from({ length: 12 }, (_, index) =>
      makeItem(`row-${index}`, { title: `任务 ${index}` })
    )
    app.applyState(itemsPayload(app, items, { expanded: true }))
    const list = listFor(app)
    list.scrollHeight = 1200
    list.clientHeight = 300
    list.scrollTop = 480

    // Focus an offscreen row; the next update rebuilds it as a new node.
    const focusedBefore = rowFor(app, 'row-10')
    focusedBefore.focus()
    expect(app.document.activeElement).toBe(focusedBefore)
    expect(app.focusLog).toHaveLength(1)
    expect(app.focusLog[0].element).toBe(focusedBefore)
    app.focusLog.length = 0

    // Simulate a runtime that scrolls the scroller toward the focused row even
    // when asked not to; the app must put scrollTop back afterward.
    app.setFocusHook(() => {
      list.scrollTop = 0
    })
    const updated = items.map((item) =>
      item.id === 'row-10' ? { ...item, title: '更新后的任务 10' } : item
    )
    app.applyState(itemsPayload(app, updated, { expanded: true }))

    const replacement = rowFor(app, 'row-10')
    expect(replacement).not.toBe(focusedBefore)
    expect(replacement.querySelector('.row-title')?.textContent).toBe('更新后的任务 10')
    expect(app.document.activeElement).toBe(replacement)
    expect(app.focusLog).toHaveLength(1)
    expect(app.focusLog[0].element).toBe(replacement)
    expect(app.focusLog[0].options).toEqual({ preventScroll: true })
    expect(list.scrollTop).toBe(480)

    // The post-focus offset (not the 0 the runtime tried to apply) is what the
    // collapse/expand memory keeps.
    app.setFocusHook(null)
    app.applyState(itemsPayload(app, updated, { expanded: false }))
    list.scrollTop = 0
    app.applyState(itemsPayload(app, updated, { expanded: true }))
    expect(list.scrollTop).toBe(480)
  })

  it('falls back to plain focus when focus options are rejected and still restores scroll', () => {
    const app = bootApp()
    const items = Array.from({ length: 10 }, (_, index) =>
      makeItem(`row-${index}`, { title: `任务 ${index}` })
    )
    app.applyState(itemsPayload(app, items, { expanded: true }))
    const list = listFor(app)
    list.scrollHeight = 1000
    list.clientHeight = 300
    list.scrollTop = 360
    rowFor(app, 'row-8').focus()
    app.focusLog.length = 0
    app.setFocusOptionsSupported(false)
    app.setFocusHook(() => {
      list.scrollTop = 0
    })

    const updated = items.map((item) =>
      item.id === 'row-8' ? { ...item, title: '回退焦点任务 8' } : item
    )
    app.applyState(itemsPayload(app, updated, { expanded: true }))

    const replacement = rowFor(app, 'row-8')
    expect(replacement.querySelector('.row-title')?.textContent).toBe('回退焦点任务 8')
    expect(app.document.activeElement).toBe(replacement)
    expect(app.focusLog).toHaveLength(1)
    expect(app.focusLog[0].element).toBe(replacement)
    expect(app.focusLog[0].options).toBeUndefined()
    expect(list.scrollTop).toBe(360)
  })

  it('reuses duplicate-id rows FIFO and keeps focus on the matching duplicate', () => {
    const app = bootApp()
    const d1 = makeItem('dup', { title: '重复 1' })
    const d2 = makeItem('dup', { title: '重复 2' })
    const other = makeItem('other', { title: '其他' })
    app.applyState(itemsPayload(app, [d1, d2, other], { expanded: true }))
    const list = listFor(app)
    list.scrollHeight = 900
    list.clientHeight = 300
    list.scrollTop = 240

    const dupRows = (): FakeElement[] =>
      app.card.querySelectorAll('.row').filter((row) => row.getAttribute('data-id') === 'dup')
    const initial = dupRows()
    expect(initial).toHaveLength(2)
    expect(initial.map((row) => row.querySelector('.row-title')?.textContent)).toEqual(['重复 1', '重复 2'])
    const [dup1, dup2] = initial
    const otherNode = rowFor(app, 'other')

    // No-op push reuses both duplicate rows in FIFO order.
    app.applyState(itemsPayload(app, [d1, d2, other], { expanded: true }))
    const afterNoop = dupRows()
    expect(afterNoop).toHaveLength(2)
    expect(afterNoop[0]).toBe(dup1)
    expect(afterNoop[1]).toBe(dup2)
    expect(rowFor(app, 'other')).toBe(otherNode)
    expect(list.scrollTop).toBe(240)

    // Updating the first duplicate replaces only that row.
    const d1Updated = { ...d1, title: '重复 1 更新' }
    app.applyState(itemsPayload(app, [d1Updated, d2, other], { expanded: true }))
    const afterFirstUpdate = dupRows()
    expect(afterFirstUpdate).toHaveLength(2)
    expect(afterFirstUpdate[0]).not.toBe(dup1)
    expect(afterFirstUpdate[0].querySelector('.row-title')?.textContent).toBe('重复 1 更新')
    expect(afterFirstUpdate[1]).toBe(dup2)
    expect(list.scrollTop).toBe(240)

    // Focus on the second duplicate stays on that node when the first changes.
    dup2.focus()
    app.focusLog.length = 0
    app.setFocusHook(() => {
      list.scrollTop = 0
    })
    const d1Third = { ...d1, title: '重复 1 再次更新' }
    app.applyState(itemsPayload(app, [d1Third, d2, other], { expanded: true }))
    expect(dupRows()[1]).toBe(dup2)
    expect(app.document.activeElement).toBe(dup2)
    expect(app.focusLog).toHaveLength(0)
    expect(list.scrollTop).toBe(240)

    // Focus on the first duplicate follows its replacement, never its sibling.
    app.setFocusHook(null)
    const firstNow = dupRows()[0]
    firstNow.focus()
    app.focusLog.length = 0
    app.setFocusHook(() => {
      list.scrollTop = 0
    })
    const d1Fourth = { ...d1, title: '重复 1 第四次' }
    app.applyState(itemsPayload(app, [d1Fourth, d2, other], { expanded: true }))
    const afterFourth = dupRows()
    expect(afterFourth[0]).not.toBe(firstNow)
    expect(afterFourth[1]).toBe(dup2)
    expect(app.document.activeElement).toBe(afterFourth[0])
    expect(app.focusLog).toHaveLength(1)
    expect(app.focusLog[0].element).toBe(afterFourth[0])
    expect(app.focusLog[0].options).toEqual({ preventScroll: true })
    expect(list.scrollTop).toBe(240)

    // Removing the focused duplicate clears focus instead of moving it to the
    // surviving sibling with the same id.
    app.setFocusHook(null)
    dup2.focus()
    app.focusLog.length = 0
    app.applyState(itemsPayload(app, [d1Fourth, other], { expanded: true }))
    expect(dupRows()).toHaveLength(1)
    expect(app.document.activeElement).toBeNull()
    expect(app.focusLog).toHaveLength(0)
  })
})

describe('helper app.js brand token resolution guard', () => {
  it('rejects long malformed agent tokens quickly without rendering brand SVGs for Bot rows', () => {
    const app = bootApp()
    const started = Date.now()
    const items = [
      makeItem('huge-digit-end', { kind: 'bot', source: 'bot_item', botName: 'Huge1', agent: `${'a'.repeat(20_000)}1` }),
      makeItem('huge-backtrack-shape', { kind: 'bot', source: 'bot_item', botName: 'Huge2', agent: `claude${'9'.repeat(20_000)}b` }),
      makeItem('long-alias-prefix', { kind: 'bot', source: 'bot_item', botName: 'Huge3', agent: `claude${'9'.repeat(20_000)}` }),
      makeItem('huge-letters', { kind: 'bot', source: 'bot_item', botName: 'Huge4', agent: 'a'.repeat(20_000) }),
      makeItem('valid-versioned', { kind: 'bot', source: 'bot_item', botName: 'Versioned', agent: 'claude2' }),
      makeItem('valid-hyphenated', { kind: 'bot', source: 'bot_item', botName: 'Hyphenated', agent: 'claude-code' })
    ]
    app.applyState(itemsPayload(app, items, { expanded: true }))
    const elapsed = Date.now() - started
    expect(elapsed).toBeLessThan(1000)

    const rows = app.card.querySelectorAll('.row')
    expect(rows).toHaveLength(items.length)
    for (const row of rows) {
      expect(row.querySelector('.avatar-brand')).toBeNull()
      expect(row.querySelector('.avatar-brand-pending')).toBeNull()
      expect(row.querySelector('.avatar-bot-fallback')).not.toBeNull()
    }
  })
})
describe('helper app.js remote Bot title display (Issue #21)', () => {
  it('shows botName for kind bot rows even without a cached avatar and falls back cleanly', () => {
    const app = bootApp()
    const items = [
      makeItem('remote-bot-alpha', {
        kind: 'bot',
        source: 'terminal',
        botName: 'RemoteAlpha',
        title: '整理发布说明',
        agent: 'claude',
        workspaceName: 'ws'
      }),
      makeItem('remote-bot-empty-name', {
        kind: 'bot',
        source: 'terminal',
        botName: '',
        title: '空 Bot 名称',
        agent: 'claude',
        workspaceName: 'ws'
      }),
      makeItem('remote-bot-missing-name', {
        kind: 'bot',
        source: 'terminal',
        title: '缺少 Bot 名称',
        workspaceName: 'ws'
      }),
      makeItem('remote-bot-nothing', {
        kind: 'bot',
        source: 'terminal'
      })
    ]
    app.applyState(
      makePayload(app, {
        expanded: true,
        snapshot: { ...(makePayload(app).snapshot as Record<string, unknown>), items }
      })
    )
    const rows = app.card.querySelectorAll('.row')
    const byId = new Map(rows.map((row) => [row.getAttribute('data-id'), row]))
    expect(byId.get('remote-bot-alpha')?.querySelector('.row-name')?.textContent).toBe('RemoteAlpha')
    expect(byId.get('remote-bot-empty-name')?.querySelector('.row-name')?.textContent).toBe('claude')
    expect(byId.get('remote-bot-missing-name')?.querySelector('.row-name')?.textContent).toBe('ws')
    expect(byId.get('remote-bot-nothing')?.querySelector('.row-name')?.textContent).toBe('Bot')
    const alphaRow = byId.get('remote-bot-alpha')!
    expect(alphaRow.textContent).not.toContain('undefined')
    expect(alphaRow.textContent).not.toContain('null')
  })
})
describe('helper app.js dedicated Bot fallback avatar', () => {
  it('renders the static Bot glyph for bodiless Bots instead of agent brands, while keeping avatar Bots intact', () => {
    const app = bootApp()
    expect(app.window.__agentIsland.setAvatar('mascot:A1', SAFE_PNG_URI)).toBe(true)
    const items = [
      makeItem('bot-fallback', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'RemoteAlpha',
        agent: 'claude',
        avatarKey: 'mascot:A1',
        avatarBg: '#aabbcc'
      }),
      makeItem('bot-no-avatar', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'RemoteBeta',
        agent: 'codex'
      }),
      makeItem('bot-emoji', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'RemoteGamma',
        agent: 'claude',
        avatarEmoji: '🤖'
      }),
      makeItem('agent-claude', {
        kind: 'agent',
        source: 'terminal',
        agent: 'claude'
      })
    ]
    app.applyState(itemsPayload(app, items, { expanded: true, visible: true }))
    const rows = app.card.querySelectorAll('.row')
    const rowFor = (id: string) => rows.find((row) => row.getAttribute('data-id') === id)!
    const slotFor = (id: string) =>
      app.capsule.querySelectorAll('.slot').find((slot) => slot.getAttribute('data-id') === id)!

    // Bot with a cached raster avatar keeps the image path and background.
    const rasterAvatar = rowFor('bot-fallback').querySelector('.row-avatar')!
    expect(rasterAvatar.getAttribute('data-avatar-key')).toBe('mascot:A1')
    expect(rasterAvatar.style.backgroundColor).toBe('#aabbcc')
    expect(rasterAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)

    // Bot without raster/emoji uses the dedicated Bot glyph in row and capsule.
    const botAvatar = rowFor('bot-no-avatar').querySelector('.row-avatar')!
    expect(botAvatar.className).toBe('row-avatar avatar-bot-fallback')
    expect(botAvatar.getAttribute('data-avatar-key')).toBe('')
    expect(botAvatar.style.backgroundColor).toBe('')
    expect(botAvatar.querySelector('.avatar-brand')).toBeNull()
    expect(botAvatar.querySelector('.avatar-brand-pending')).toBeNull()
    expect(botAvatar.querySelector('.avatar-img')).toBeNull()
    const glyph = botAvatar.querySelector('.avatar-glyph')!
    expect(glyph.innerHTML).toContain('<svg class="bot-fallback-icon"')
    expect(glyph.innerHTML).not.toContain('brand-icon')
    expect(glyph.innerHTML).not.toContain('xmlns')
    expect(glyph.innerHTML).not.toContain('http://')
    expect(glyph.innerHTML).not.toContain('https://')
    expect(glyph.innerHTML).not.toMatch(/\son[a-z]+=/i)
    expect(glyph.innerHTML).toContain('viewBox="0 0 24 24"')
    const slotAvatar = slotFor('bot-no-avatar').querySelector('.avatar')!
    expect(slotAvatar.className).toBe('avatar avatar-bot-fallback')
    expect(slotAvatar.querySelector('.avatar-glyph')?.innerHTML).toContain('<svg class="bot-fallback-icon"')

    // Bot emoji still renders as emoji without brand fallback.
    const emojiAvatar = rowFor('bot-emoji').querySelector('.row-avatar')!
    expect(emojiAvatar.className).toBe('row-avatar avatar-emoji')
    expect(emojiAvatar.querySelector('.avatar-glyph')?.textContent).toBe('🤖')

    // Issue #45: terminal Agent rows are filtered out of the island entirely.
    expect(rows.some((row) => row.getAttribute('data-id') === 'agent-claude')).toBe(false)
    expect(app.card.querySelectorAll('.avatar-brand')).toHaveLength(0)

    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    expect(css).toContain('--bot-bg: #2a3140;')
    expect(css).toContain('--bot-ink: #dbe4f5;')
    expect(css).toContain('--bot-bg: #eef2f9;')
    expect(css).toContain('--bot-ink: #334155;')
    expect(css).toContain('.avatar-bot-fallback,')
  })
})

describe('helper app.js Issue #45 Bot-only island + Issue #46 remote placeholder', () => {
  it('filters kind agent rows out of both the capsule and the card', () => {
    const app = bootApp()
    const items = [
      makeItem('agent-row', { kind: 'agent', source: 'terminal', agent: 'claude', workspaceName: 'Project A', title: '终端任务' }),
      makeItem('bot-row', { kind: 'bot', source: 'bot_item', botName: 'WatchBot', workspaceName: 'Project A', title: 'Bot 任务' })
    ]
    app.applyState(itemsPayload(app, items, { expanded: true, visible: true }))
    const slotIds = app.capsule.querySelectorAll('.slot').map((slot) => slot.getAttribute('data-id'))
    expect(slotIds).toEqual(['bot-row'])
    const rowIds = app.card.querySelectorAll('.row').map((row) => row.getAttribute('data-id'))
    expect(rowIds).toEqual(['bot-row'])
    expect(app.card.querySelectorAll('.row').some((row) => row.getAttribute('data-id') === 'agent-row')).toBe(false)
  })

  it('renders a stable server-colour + Bot-initial placeholder for remote Bots and keeps manual/auto avatars first', () => {
    const app = bootApp()
    const alpha = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
      makeItem('alpha', {
        kind: 'bot',
        source: 'bot_item',
        botName: '远程助手',
        hostLabel: 'server-a',
        ...overrides
      })
    const beta = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
      makeItem('beta', {
        kind: 'bot',
        source: 'bot_item',
        botName: 'BetaBot',
        hostLabel: 'server-b',
        ...overrides
      })
    app.applyState(itemsPayload(app, [alpha(), beta()], { expanded: true, visible: true }))
    const slotFor = (id: string) =>
      app.capsule.querySelectorAll('.slot').find((slot) => slot.getAttribute('data-id') === id)!
    const avatarA = slotFor('alpha').querySelector('.avatar')!
    const avatarB = slotFor('beta').querySelector('.avatar')!
    expect(avatarA.className).toContain('avatar-remote-initial')
    expect(avatarA.querySelector('.avatar-glyph')?.textContent).toBe('远')
    expect(avatarB.querySelector('.avatar-glyph')?.textContent).toBe('B')
    expect(avatarA.style.backgroundColor).toMatch(/^#[0-9a-f]{6}$/)
    expect(avatarB.style.backgroundColor).toMatch(/^#[0-9a-f]{6}$/)
    expect(avatarA.style.backgroundColor).not.toBe(avatarB.style.backgroundColor)
    const colorA = avatarA.style.backgroundColor

    // Refreshing with new sequence/order keeps the exact same server colour.
    app.applyState(itemsPayload(app, [beta(), alpha()], { expanded: true, visible: true, seq: 2 }))
    expect(slotFor('alpha').querySelector('.avatar')?.style.backgroundColor).toBe(colorA)

    // A cached raster avatar and emoji both take priority over the placeholder.
    expect(app.window.__agentIsland.setAvatar('mascot:A1', SAFE_PNG_URI)).toBe(true)
    app.applyState(itemsPayload(app, [alpha({ avatarKey: 'mascot:A1', avatarBg: '#112233' })], { expanded: true, visible: true }))
    const rasterAvatar = app.capsule.querySelector('.slot')!.querySelector('.avatar')!
    expect(rasterAvatar.className).not.toContain('avatar-remote-initial')
    expect(rasterAvatar.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    expect(rasterAvatar.style.backgroundColor).toBe('#112233')

    app.applyState(itemsPayload(app, [alpha({ avatarEmoji: '🚀' })], { expanded: true, visible: true }))
    const emojiAvatar = app.capsule.querySelector('.slot')!.querySelector('.avatar')!
    expect(emojiAvatar.className).toContain('avatar-emoji')
    expect(emojiAvatar.querySelector('.avatar-glyph')?.textContent).toBe('🚀')

    // Local Bots without avatars keep the dedicated Bot glyph.
    app.applyState(itemsPayload(app, [makeItem('local', { kind: 'bot', source: 'bot_item', botName: 'LocalBot' })], { expanded: true, visible: true }))
    expect(app.capsule.querySelector('.slot')!.querySelector('.avatar')!.className).toContain('avatar-bot-fallback')
  })
})

describe('helper app.js Issue #48 waiting is separate from needs-you', () => {
  it('keeps waiting rows out of the needs-you group, shows them in a neutral waiting group and never marks them as alerts', () => {
    const app = bootApp()
    const items = [
      makeItem('blocked-row', { state: 'blocked', botName: 'Blocker', title: '待确认任务' }),
      makeItem('waiting-row', { state: 'waiting', botName: 'Waiter', title: '等待中任务' }),
      makeItem('working-row', { state: 'working', botName: 'Worker', title: '进行中任务' })
    ]
    app.applyState(itemsPayload(app, items, { expanded: true, visible: true }))
    const groups = app.card.querySelectorAll('.card-group')
    expect(groups.map((group) => group.getAttribute('data-group'))).toEqual(['needs', 'waiting', 'working'])
    const needs = groups.find((group) => group.getAttribute('data-group') === 'needs')!
    const waiting = groups.find((group) => group.getAttribute('data-group') === 'waiting')!
    expect(needs.querySelectorAll('.row').map((row) => row.getAttribute('data-id'))).toEqual(['blocked-row'])
    expect(waiting.querySelectorAll('.row').map((row) => row.getAttribute('data-id'))).toEqual(['waiting-row'])
    expect(waiting.getAttribute('data-collapsed')).toBeNull()
    expect(waiting.querySelector('.card-group-body')!.hidden).toBe(false)
    expect(waiting.querySelector('.card-group-title')?.textContent).toBe('等待中')
    expect(app.card.querySelector('.card-summary')?.textContent).toContain('待确认 1')
    expect(app.card.querySelector('.card-summary')?.textContent).toContain('等待中 1')

    // Only the blocked slot carries the needs-you warning badge; waiting stays neutral.
    const slotFor = (id: string) =>
      app.capsule.querySelectorAll('.slot').find((slot) => slot.getAttribute('data-id') === id)!
    expect(slotFor('blocked-row').querySelector('.badge')).not.toBeNull()
    expect(slotFor('waiting-row').querySelector('.badge')).toBeNull()

    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    expect(css).toContain('.row[data-state="waiting"] .row-state-bar {')
    expect(css).toContain('background: var(--dim);')
    expect(css).toContain('.slot[data-state="waiting"] .ring-arc {')
  })
})

describe('helper app.js Issue #47 grouped click-expand card and inline row details', () => {
  it('groups rows by status in needs-you -> working -> done/failed order with finished collapsed by default', () => {
    const app = bootApp()
    const items = [
      makeItem('w1', { state: 'working', workspaceName: '项目 A', title: '进行中任务' }),
      makeItem('d1', { state: 'done', workspaceName: '项目 B', title: '完成任务' }),
      makeItem('n1', { state: 'blocked', workspaceName: '项目 C', title: '待确认任务' }),
      makeItem('f1', { state: 'failed', workspaceName: '项目 D', title: '失败任务' })
    ]
    app.applyState(itemsPayload(app, items, { expanded: true, visible: true }))
    const groups = app.card.querySelectorAll('.card-group')
    expect(groups.map((group) => group.getAttribute('data-group'))).toEqual(['needs', 'working', 'finished'])
    expect(groups.map((group) => group.querySelector('.card-group-count')?.textContent)).toEqual(['1', '1', '2'])
    expect(groups[0].querySelector('.row')?.getAttribute('data-id')).toBe('n1')
    expect(groups[1].querySelector('.row')?.getAttribute('data-id')).toBe('w1')

    const finished = groups[2]
    const finishedBody = finished.querySelector('.card-group-body')!
    expect(finishedBody.hidden).toBe(true)
    expect(finished.getAttribute('data-collapsed')).toBe('true')
    const toggle = finished.querySelector('.card-group-toggle')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    // Clicking the group header expands the finished group with both rows.
    toggle.dispatch('click', { stopPropagation(): void {} })
    const expandedGroups = app.card.querySelectorAll('.card-group')
    const expandedFinished = expandedGroups.find((group) => group.getAttribute('data-group') === 'finished')!
    expect(expandedFinished.getAttribute('data-collapsed')).toBe('false')
    expect(expandedFinished.querySelector('.card-group-body')!.hidden).toBe(false)
    expect(
      expandedFinished.querySelectorAll('.row').map((row) => row.getAttribute('data-id'))
    ).toEqual(['d1', 'f1'])
  })

  it('shows full project name, single-line task title and inline secondary details under the hovered row', () => {
    const app = bootApp()
    const longProject = '一个非常非常长的示例项目名称-用于验证完整显示而不被省略号截断'
    const item = makeItem('detail-row', {
      state: 'working',
      workspaceName: longProject,
      title: '任务标题',
      subtitle: '最近一条消息摘要',
      botName: 'WorkerBot',
      hostLabel: 'server-a',
      messageCount: 3,
      tokens: 5200
    })
    app.applyState(itemsPayload(app, [item], { expanded: true, visible: true }))
    const row = app.card.querySelector('.row')!
    expect(row.querySelector('.row-project')?.textContent).toBe(longProject)
    expect(row.querySelector('.row-title')?.textContent).toBe('任务标题')
    const detail = row.querySelector('.row-detail')!
    expect(detail).not.toBeNull()
    expect(detail.hidden).toBe(true)

    row.dispatch('mouseenter', {})
    expect(detail.hidden).toBe(false)
    const detailValues = detail
      .querySelectorAll('.row-detail-value')
      .map((node) => node.textContent)
    expect(detailValues).toContain(longProject)
    expect(detailValues).toContain('最近一条消息摘要')
    expect(detailValues).toContain('server-a')
    const detailMeta = detail.querySelector('.row-meta')?.textContent ?? ''
    expect(detailMeta).toContain('3 条消息')
    expect(detailMeta).toContain('Token 5.2k')

    row.dispatch('mouseleave', {})
    expect(detail.hidden).toBe(true)

    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    // Project names wrap in full; task titles stay single-line with ellipsis.
    const projectRule = css.slice(css.indexOf('.row-project {'), css.indexOf('.row-project {') + 260)
    expect(projectRule).toContain('white-space: normal;')
    expect(projectRule).toContain('overflow-wrap: anywhere;')
    expect(projectRule).not.toContain('text-overflow: ellipsis')
    const titleRule = css.slice(css.indexOf('.row-title {'), css.indexOf('.row-title {') + 200)
    expect(titleRule).toContain('white-space: nowrap;')
    expect(titleRule).toContain('text-overflow: ellipsis;')
    // Card has a fixed 360–400px width and fixed height with internal scrolling.
    expect(css).toContain('width: var(--card-width, 380px);')
    expect(css).toContain('height: var(--card-height, 480px);')
    expect(css).toContain('overflow-y: auto;')
  })

  it('keeps the card fixed while inline details expand and clamps the list scroll', () => {
    const app = bootApp()
    const items = Array.from({ length: 8 }, (_, index) =>
      makeItem(`row-${index}`, { state: 'working', workspaceName: `项目 ${index}`, title: `任务 ${index}`, subtitle: '摘要' })
    )
    app.applyState(itemsPayload(app, items, { expanded: true, visible: true }))
    const list = app.card.querySelector('.card-list')!
    list.scrollHeight = 1000
    list.clientHeight = 300
    list.scrollTop = 720
    const cardNode = app.card
    const row = app.card.querySelectorAll('.row')[0]!
    row.dispatch('mouseenter', {})
    // The same card/list nodes remain mounted, card metrics are untouched and
    // the scroll position is clamped instead of moving the card.
    expect(app.card).toBe(cardNode)
    expect(app.card.querySelector('.card-list')).toBe(list)
    expect(list.scrollTop).toBeLessThanOrEqual(700)
    expect(row.querySelector('.row-detail')!.hidden).toBe(false)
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
      summary: 'In progress 1 · Needs you 1 · Done 1',
      clearAll: 'Mark all read',
      empty: 'No tasks in progress',
      botOff: 'Bot monitoring is off (informational only; Agent tasks are unaffected)',
      toast: 'Done',
      dismiss: 'Dismiss this notification',
      messages: '3 messages',
      overflow: '2 more; click to expand all details'
    },
    'zh-CN': {
      summary: '进行中 1 · 待确认 1 · 已完成 1',
      clearAll: '全部已读',
      empty: '暂无进行中的任务',
      botOff: 'Bot 监控已关闭（仅提示，不影响 Agent 任务）',
      toast: '已完成',
      dismiss: '清除此通知',
      messages: '3 条消息',
      overflow: '还有 2 项，点击展开全部详情'
    },
    ko: {
      summary: '진행 중 1 · 확인 필요 1 · 완료 1',
      clearAll: '모두 읽음',
      empty: '진행 중인 작업이 없습니다',
      botOff: 'Bot 모니터링이 꺼져 있습니다(안내만 표시되며 Agent 작업에는 영향 없음)',
      toast: '완료됨',
      dismiss: '이 알림 지우기',
      messages: '메시지 3개',
      overflow: '2개 더 있음. 클릭하여 전체 상세 보기'
    },
    ja: {
      summary: '進行中 1 · 要確認 1 · 完了 1',
      clearAll: 'すべて既読',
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
      expect(app.card.querySelector('.card-summary')?.textContent).toBe('进行中 0 · 待确认 0 · 已完成 1')
      expect(app.card.querySelector('.clear-all')?.textContent).toBe('全部已读')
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
    expect(app.card.querySelector('.card-summary')?.textContent).toBe('In progress 1 · Needs you 0 · Done 0')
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

  it('leaves #shell without hardcoded data-phase or data-native-phase for non-macOS', () => {
    const html = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/index.html'), 'utf8')
    const shellTag = html.match(/<div[^>]*id="shell"[^>]*>/)?.[0] ?? ''
    expect(shellTag).not.toBe('')
    expect(shellTag).not.toContain('data-phase')
    expect(html.match(/<html[^>]*>/)?.[0] ?? '').not.toContain('data-native-phase')
  })
})

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

function collectCssRules(css: string): Array<{ selector: string; body: string }> {
  const clean = stripCssComments(css)
  const rules: Array<{ selector: string; body: string }> = []
  const pattern = /([^{}]+)\{([^{}]*)\}/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(clean)) !== null) {
    for (const selector of match[1].split(',').map((part) => part.trim())) {
      if (selector) rules.push({ selector, body: match[2] })
    }
  }
  return rules
}

describe('question bubble outer/inner line-clamp contract', () => {
  it('renders full title on .row-question and full text in unique .row-question-text child', () => {
    const app = bootApp()
    const question = '请确认发布策略 Should we ship v2.4 before Friday 18:00 to all 外部通道？参考构建号 BV1xx411c7mD 与回滚预案 Rollback Plan 含特殊符号 <tag> & "引号"。'
    app.applyState(makePayload(app, {
      expanded: true,
      snapshot: {
        type: 'snapshot',
        seq: 1,
        generatedAt: app.clock.now,
        items: [makeItem('needs-q', { state: 'blocked', question })]
      }
    }))
    const bubble = app.card.querySelector('.row-question')
    expect(bubble).not.toBeNull()
    expect(bubble!.title).toBe(question)
    expect(bubble!.children).toHaveLength(1)
    const inner = bubble!.children[0]
    expect(inner.className).toBe('row-question-text')
    expect(inner.textContent).toBe(question)
  })

  it('keeps line-clamp only on padding-free .row-question-text and never on .row-question', () => {
    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    const rules = collectCssRules(css)
    const outerRules = rules.filter((rule) => rule.selector === '.row-question')
    const innerRules = rules.filter((rule) => rule.selector === '.row-question-text')
    expect(outerRules.length).toBeGreaterThan(0)
    expect(innerRules.length).toBeGreaterThan(0)
    for (const rule of outerRules) {
      expect(rule.body).not.toContain('line-clamp')
      expect(rule.body).not.toContain('-webkit-box')
    }
    for (const rule of innerRules) {
      expect(rule.body).toContain('line-height: 15px')
      expect(rule.body).toContain('overflow-wrap: anywhere')
      expect(rule.body).toContain('-webkit-line-clamp: 3')
      expect(rule.body).not.toMatch(/(^|[\s;])padding[\s-]*:/)
    }
  })
})

describe('native fixed-canvas phase and platform CSS isolation', () => {
  it('applies setPhase/setSlots without animation_ready IPC and never rebuilds capsule on expanded-only flips', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    expect(app.sent.filter((msg) => msg.type === 'animation_ready')).toEqual([])

    app.sent.length = 0
    const capsuleNodes = app.capsule.children.slice()
    app.window.__agentIsland.setSlots('1px', '2px', '3px', '4px')
    app.window.__agentIsland.setPhase('expanded-stable')
    app.applyState(makePayload(app, { expanded: false }))
    app.window.__agentIsland.setPhase('collapsed-stable')
    expect(app.sent.filter((msg) => msg.type === 'animation_ready')).toEqual([])
    expect(app.sent.filter((msg) => msg.type === 'hover')).toEqual([])
    expect(app.shell.getAttribute('data-phase')).toBe('collapsed-stable')
    expect(app.document.documentElement.getAttribute('data-native-phase')).toBe('1')
    expect(app.shell.style['--capsule-left']).toBe('1px')
    expect(app.shell.style['--capsule-top']).toBe('2px')
    expect(app.shell.style['--card-left']).toBe('3px')
    expect(app.shell.style['--card-top']).toBe('4px')
    expect(app.capsule.children.length).toBe(capsuleNodes.length)
    for (let i = 0; i < capsuleNodes.length; i += 1) {
      expect(app.capsule.children[i]).toBe(capsuleNodes[i])
    }
  })

  it('scopes every phase rule to html[data-native-phase="1"] and keeps baseline rules untouched', () => {
    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    const rules = collectCssRules(css)
    const scopePrefix = 'html[data-native-phase="1"]'
    for (const rule of rules) {
      if (rule.selector.includes('data-phase') || rule.selector.includes('data-native-phase')) {
        expect(rule.selector.startsWith(scopePrefix), `unscoped phase selector: ${rule.selector}`).toBe(true)
      }
    }
    const unscopedShell = rules.filter((rule) => rule.selector === '.shell')
    expect(unscopedShell.length).toBe(1)
    for (const rule of unscopedShell) {
      expect(rule.body).not.toMatch(/opacity\s*:/)
      expect(rule.body).not.toMatch(/transition\s*:/)
    }
    const unscopedCard = rules.filter((rule) => rule.selector === '.card')
    expect(unscopedCard).toHaveLength(1)
    for (const rule of unscopedCard) {
      expect(rule.body).not.toMatch(/position\s*:/)
      expect(rule.body).not.toMatch(/opacity\s*:/)
    }
    const unscopedHidden = rules.filter((rule) => rule.selector === '.card[hidden]')
    expect(unscopedHidden).toHaveLength(1)
    expect(unscopedHidden[0].body).toContain('display: none')
    expect(unscopedHidden[0].body).not.toContain('display: flex')
    const unscopedCapsule = rules.filter((rule) => rule.selector === '.capsule')
    for (const rule of unscopedCapsule) {
      expect(rule.body).toContain('position: relative')
      expect(rule.body).not.toContain('--capsule-left')
    }
    // Reduced-motion rules never alter unscoped shell/card outside macOS scope.
    const reducedBlocks = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/g) ?? []
    expect(reducedBlocks.length).toBeGreaterThan(0)
    for (const block of reducedBlocks) {
      if (block.includes('.shell')) {
        expect(block).toContain('html[data-native-phase="1"] .shell')
        expect(block).not.toMatch(/^\s*\.shell/m)
      }
    }
  })

  it('keeps Windows/default DOM behavior on applyState without native phase calls', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true, visible: true }))
    expect(app.shell.hidden).toBe(false)
    expect(app.shell.getAttribute('data-phase')).toBeNull()
    expect(app.document.documentElement.getAttribute('data-native-phase')).toBeNull()
    expect(app.card.hidden).toBe(false)
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    expect(app.shell.hidden).toBe(false)
    expect(app.shell.getAttribute('data-phase')).toBeNull()
    expect(app.card.hidden).toBe(true)
    expect(app.shell.style['--capsule-left']).toBeUndefined()
  })

  it('anchors macOS toast to native safe-window slot variables without touching baseline .toast rules', () => {
    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    const rules = collectCssRules(css)
    const scopedToast = rules.filter((rule) => rule.selector === 'html[data-native-phase="1"] .shell .toast')
    expect(scopedToast).toHaveLength(1)
    expect(scopedToast[0].body).toContain('left: var(--toast-left')
    expect(scopedToast[0].body).toContain('top: var(--toast-top')
    expect(scopedToast[0].body).toContain('right: auto')
    expect(scopedToast[0].body).toContain('bottom: auto')
    expect(scopedToast[0].body).toContain('transform: none')
    for (const rule of rules) {
      if ((rule.body.includes('--toast-left') || rule.body.includes('--toast-top')) && rule.selector.includes('.toast')) {
        expect(rule.selector.startsWith('html[data-native-phase="1"]')).toBe(true)
      }
    }
    const baseToast = rules.filter((rule) => rule.selector === '.toast')
    expect(baseToast).toHaveLength(1)
    expect(baseToast[0].body).not.toContain('--toast-left')
    const leftEdgeToast = rules.filter((rule) => rule.selector.includes('.shell[data-edge="left"] .toast'))
    expect(leftEdgeToast.length).toBeGreaterThan(0)
    for (const rule of leftEdgeToast) {
      expect(rule.body).toContain('left: 50%')
    }

    const app = bootApp()
    app.window.__agentIsland.setSlots('10px', '20px', '70px', '30px', '48px', '124px', '36px', '78px')
    expect(app.shell.style['--capsule-left']).toBe('10px')
    expect(app.shell.style['--capsule-w']).toBe('48px')
    expect(app.shell.style['--capsule-h']).toBe('124px')
    expect(app.shell.style['--toast-left']).toBe('36px')
    expect(app.shell.style['--toast-top']).toBe('78px')
    app.window.__agentIsland.setSlots('1px', '2px', '3px', '4px')
    expect(app.shell.style['--capsule-left']).toBe('1px')
    expect(app.shell.style['--capsule-w']).toBe('48px')
    expect(app.shell.style['--capsule-h']).toBe('124px')
    expect(app.shell.style['--toast-left']).toBe('36px')
    expect(app.shell.style['--toast-top']).toBe('78px')
  })
})

describe('capsule render signature completeness on shared UI', () => {
  const snapshotPayload = (app: BootedApp, items: Array<Record<string, unknown>>, seq: number, expanded = true) =>
    makePayload(app, {
      expanded,
      snapshot: { type: 'snapshot', seq, generatedAt: app.clock.now, items }
    })

  it('updates avatarEmoji glyph when only emoji changes on Windows/default and native phase', () => {
    for (const nativePhase of [false, true]) {
      const app = bootApp()
      if (nativePhase) app.window.__agentIsland.setPhase('collapsed-stable')
      const item = (emoji: string): Record<string, unknown> =>
        makeItem('emoji-1', { kind: 'bot', source: 'bot_item', botName: 'EmojiBot', avatarEmoji: emoji })
      app.applyState(snapshotPayload(app, [item('🚀')], 1))
      const slotBefore = app.capsule.querySelector('.slot')!
      expect(slotBefore.querySelector('.avatar-glyph')?.textContent).toBe('🚀')
      app.applyState(snapshotPayload(app, [item('🎉')], 2))
      const slotAfter = app.capsule.querySelector('.slot')!
      expect(slotAfter.querySelector('.avatar-glyph')?.textContent).toBe('🎉')
      expect(slotAfter).not.toBe(slotBefore)
      if (!nativePhase) {
        expect(app.document.documentElement.getAttribute('data-native-phase')).toBeNull()
      }
    }
  })

  it('switches img src immediately when avatarKey moves between two cached keys', () => {
    const app = bootApp()
    expect(app.window.__agentIsland.setAvatar('custom:a', SAFE_PNG_URI)).toBe(true)
    expect(app.window.__agentIsland.setAvatar('custom:b', SAFE_WEBP_URI)).toBe(true)
    const item = (key: string): Record<string, unknown> =>
      makeItem('key-1', { kind: 'bot', source: 'bot_item', botName: 'ImgBot', avatarKey: key })
    app.applyState(snapshotPayload(app, [item('custom:a')], 1))
    expect(app.capsule.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
    app.applyState(snapshotPayload(app, [item('custom:b')], 2))
    expect(app.capsule.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_WEBP_URI)
    app.applyState(snapshotPayload(app, [item('custom:a')], 3))
    expect(app.capsule.querySelector('.avatar-img')?.getAttribute('src')).toBe(SAFE_PNG_URI)
  })

  it('updates fallback mode when kind changes and background when avatarBg changes', () => {
    const app = bootApp()
    const base = { kind: 'bot', source: 'bot_item', botName: '例', title: 'Same Title' }
    app.applyState(snapshotPayload(app, [makeItem('kind-1', base)], 1))
    const initialSlot = app.capsule.querySelector('.slot')!
    const initialAvatar = initialSlot.querySelector('.avatar')!
    expect(initialAvatar.className).toContain('avatar-bot-fallback')
    expect(initialSlot.querySelector('.avatar-glyph')?.innerHTML).toContain('bot-fallback-icon')

    // Adding remote server identity switches to the stable server-colour initial.
    app.applyState(snapshotPayload(app, [makeItem('kind-1', { ...base, hostLabel: 'server-a' })], 2))
    const botSlot = app.capsule.querySelector('.slot')!
    const botAvatar = botSlot.querySelector('.avatar')!
    expect(botAvatar.className).toContain('avatar-remote-initial')
    expect(botAvatar.querySelector('.avatar-glyph')?.textContent).toBe('例')
    expect(botAvatar.style.backgroundColor).toMatch(/^#[0-9a-f]{6}$/)

    expect(app.window.__agentIsland.setAvatar('custom:bg', SAFE_PNG_URI)).toBe(true)
    const withBg = (bg: string): Record<string, unknown> =>
      makeItem('bg-1', { kind: 'bot', source: 'bot_item', botName: 'BgBot', avatarKey: 'custom:bg', avatarBg: bg, state: 'working' })
    app.applyState(snapshotPayload(app, [withBg('#112233')], 3))
    expect(app.capsule.querySelector('.slot')!.querySelector('.avatar')?.style.backgroundColor).toBe('#112233')
    app.applyState(snapshotPayload(app, [withBg('#445566')], 4))
    expect(app.capsule.querySelector('.slot')!.querySelector('.avatar')?.style.backgroundColor).toBe('#445566')
  })

  it('has no colon or pipe delimiter collisions in capsule slot labels', () => {
    const app = bootApp()
    const item = (name: string, title: string, seq: number): Record<string, unknown> =>
      makeItem('delim-1', { kind: 'bot', source: 'bot_item', botName: name, title, state: 'working', unread: false })
    app.applyState(snapshotPayload(app, [item('A:B', 'C|D', 1)], 1))
    const before = app.capsule.querySelector('.slot')!
    expect(before.getAttribute('aria-label')).toBe('A:B · C|D')
    expect(before.title).toBe('A:B · C|D')

    app.applyState(snapshotPayload(app, [item('A:B|C', 'D', 2)], 2))
    const after = app.capsule.querySelector('.slot')!
    expect(after.getAttribute('aria-label')).toBe('A:B|C · D')
    expect(after.title).toBe('A:B|C · D')
    expect(after).not.toBe(before)

    app.applyState(snapshotPayload(app, [item('A', 'B:C|D', 3)], 3))
    const third = app.capsule.querySelector('.slot')!
    expect(third.getAttribute('aria-label')).toBe('A · B:C|D')
  })

  it('keeps identical slot node references when only expanded toggles', () => {
    const app = bootApp()
    const item = makeItem('stable-1', {
      kind: 'bot',
      source: 'bot_item',
      botName: 'StableBot',
      avatarEmoji: '🚀',
      avatarBg: '#112233'
    })
    app.applyState(snapshotPayload(app, [item], 1, true))
    const nodes = app.capsule.children.slice()
    app.applyState(snapshotPayload(app, [item], 2, false))
    app.applyState(snapshotPayload(app, [item], 3, true))
    expect(app.capsule.children.length).toBe(nodes.length)
    for (let i = 0; i < nodes.length; i += 1) {
      expect(app.capsule.children[i]).toBe(nodes[i])
    }
  })
})

describe('native phase interaction contracts (inert, overflow, reduced motion)', () => {
  it('sets card.inert and blurs focused descendants on collapse without removing card DOM', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true }))
    expect(app.card.inert).toBe(false)
    expect(app.card.getAttribute('aria-hidden')).toBe('false')
    const row = app.card.querySelector('.row')!
    expect(row).not.toBeNull()
    row.focus()
    expect(app.document.activeElement).toBe(row)

    app.applyState(makePayload(app, { expanded: false }))
    expect(app.card.inert).toBe(true)
    expect(app.card.getAttribute('aria-hidden')).toBe('true')
    expect(row.focused).toBe(false)
    // Focus returns to the island capsule (not document.body) on collapse.
    expect(app.document.activeElement).toBe(app.capsule)
    expect(app.capsule.focused).toBe(true)
    expect(app.card.hidden).toBe(true)

    app.applyState(makePayload(app, { expanded: true }))
    expect(app.card.inert).toBe(false)
    expect(app.card.hidden).toBe(false)
  })

  it('sends hover expand intent when overflow is clicked during Collapsing', () => {
    const app = bootApp()
    const items = Array.from({ length: 11 }, (_, i) => makeItem(`ov-${i}`))
    app.applyState(makePayload(app, {
      expanded: true,
      snapshot: { type: 'snapshot', seq: 1, generatedAt: app.clock.now, items }
    }))
    app.window.__agentIsland.setPhase('collapsing')
    app.sent.length = 0
    app.capsule.querySelector('.overflow')!.dispatch('click', {
      preventDefault(): void {},
      stopPropagation(): void {}
    })
    expect(app.sent).toContainEqual({ type: 'hover', hovered: true, manual: true })

    app.window.__agentIsland.setPhase('expanded-stable')
    app.sent.length = 0
    app.capsule.querySelector('.overflow')!.dispatch('click', {
      preventDefault(): void {},
      stopPropagation(): void {}
    })
    expect(app.sent).toEqual([{ type: 'hover', hovered: false, manual: true }])
  })

  it('reports prefers-reduced-motion on startup and change when matchMedia exists', () => {
    const plain = bootApp()
    expect(plain.sent.some((msg) => msg.type === 'reduced_motion')).toBe(false)

    const app = bootApp({ matchMedia: true, reducedMotion: false })
    expect(app.sent[0]).toEqual({ type: 'reduced_motion', reduced: false })
    expect(app.sent[1]).toEqual({ type: 'ready' })
    app.setReducedMotion(true)
    expect(app.sent[app.sent.length - 1]).toEqual({ type: 'reduced_motion', reduced: true })
    app.setReducedMotion(false)
    expect(app.sent[app.sent.length - 1]).toEqual({ type: 'reduced_motion', reduced: false })
  })
})

describe('helper app.js PR #50 review fixes (H3/H5/M1/M2/M4/M7/M8)', () => {
  const placeholderFixture = JSON.parse(
    readFileSync(path.resolve(process.cwd(), 'test/fixtures/remote-placeholder.json'), 'utf8')
  ) as {
    cases: Array<{
      name: string
      item: Record<string, unknown>
      expected: { serverKey: string; text: string; color: string }
    }>
  }

  it('M7: renders the shared golden fixture colour and initial identically to the TS placeholder', () => {
    for (const testCase of placeholderFixture.cases) {
      const app = bootApp()
      const raw = testCase.item
      const item = makeItem(String(raw.id), raw)
      app.applyState(itemsPayload(app, [item], { expanded: true, visible: true }))
      const row = app.card.querySelector('.row')!
      const avatar = row.querySelector('.row-avatar')!
      expect(avatar.className, testCase.name).toContain('avatar-remote-initial')
      expect(avatar.querySelector('.avatar-glyph')?.textContent, testCase.name).toBe(
        testCase.expected.text
      )
      expect(avatar.style.backgroundColor, testCase.name).toBe(testCase.expected.color)
      const slotAvatar = app.capsule.querySelector('.slot')!.querySelector('.avatar')!
      expect(slotAvatar.className, testCase.name).toContain('avatar-remote-initial')
      expect(slotAvatar.querySelector('.avatar-glyph')?.textContent, testCase.name).toBe(
        testCase.expected.text
      )
      expect(slotAvatar.style.backgroundColor, testCase.name).toBe(testCase.expected.color)
    }
  })

  it('M6: 远程办公 and 办公 get distinct server keys and colours in the Helper', () => {
    const app = bootApp()
    app.applyState(
      itemsPayload(
        app,
        [
          makeItem('office-a', { kind: 'bot', source: 'bot_item', botName: 'A', hostLabel: '远程办公' }),
          makeItem('office-b', { kind: 'bot', source: 'bot_item', botName: 'B', hostLabel: '办公' })
        ],
        { expanded: true, visible: true }
      )
    )
    const slots = app.capsule.querySelectorAll('.slot')
    const colorA = slots[0].querySelector('.avatar')!.style.backgroundColor
    const colorB = slots[1].querySelector('.avatar')!.style.backgroundColor
    expect(colorA).toMatch(/^#[0-9a-f]{6}$/)
    expect(colorB).toMatch(/^#[0-9a-f]{6}$/)
    expect(colorA).not.toBe(colorB)
  })

  it('H5: reconciles while focus is on a descendant of a row without throwing', () => {
    const app = bootApp()
    const first = makeItem('a', { title: '任务 a' })
    app.applyState(itemsPayload(app, [first], { expanded: true, visible: true }))
    const row = app.card.querySelector('.row')!
    const child = row.querySelector('.row-title')!
    child.focus()
    expect(app.document.activeElement).toBe(child)
    expect(() =>
      app.applyState(itemsPayload(app, [{ ...first, title: '新任务 a' }], { expanded: true, visible: true }))
    ).not.toThrow()
    const replacement = app.card.querySelector('.row')!
    expect(replacement).not.toBe(row)
    expect(app.document.activeElement).toBe(replacement)
  })

  it('M1: capsule keydown ignores events bubbling from focused slot/overflow buttons', () => {
    const app = bootApp()
    app.applyState(itemsPayload(app, [makeItem('a')], { expanded: false, visible: true }))
    app.sent.length = 0
    const slot = app.capsule.querySelector('.slot')!
    const prevented = { value: false }
    const stopped = { value: false }
    app.capsule.dispatch('keydown', {
      key: 'Enter',
      target: slot,
      preventDefault: () => {
        prevented.value = true
      },
      stopPropagation: () => {
        stopped.value = true
      }
    })
    expect(prevented.value).toBe(false)
    expect(stopped.value).toBe(false)
    expect(app.sent).toEqual([])
    // Native keyboard activation of the slot still jumps.
    slot.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'jump', id: 'a' }])
    // Keydown on the capsule itself still toggles.
    app.sent.length = 0
    app.capsule.dispatch('keydown', {
      key: 'Enter',
      target: app.capsule,
      preventDefault(): void {},
      stopPropagation(): void {}
    })
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])
  })

  it('M2: exposes aria-expanded/aria-controls on the dedicated toggle, not role=toolbar', () => {
    const html = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/index.html'), 'utf8')
    expect(html).toContain('id="island-toggle"')
    expect(html).toContain('aria-controls="card"')
    expect(html).toMatch(/id="island-toggle"[^>]*aria-expanded="false"/)
    const capsuleTag = /<div id="capsule"[^>]*>/.exec(html)?.[0] ?? ''
    expect(capsuleTag).toContain('role="toolbar"')
    expect(capsuleTag).toContain('aria-controls="card"')
    expect(capsuleTag).not.toContain('aria-expanded')

    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    expect(app.toggleButton.getAttribute('aria-expanded')).toBe('false')
    expect(app.toggleButton.getAttribute('aria-controls')).toBe('card')
    expect(app.capsule.getAttribute('aria-expanded')).toBeNull()
    app.sent.length = 0
    app.toggleButton.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])
    app.applyState(makePayload(app, { expanded: true, visible: true }))
    expect(app.toggleButton.getAttribute('aria-expanded')).toBe('true')
    expect(app.capsule.getAttribute('aria-expanded')).toBeNull()
  })

  it('M4: pointercancel/blur clear drag click suppression so the next activation works', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent.at(-1)).toEqual({ type: 'drag_start' })
    app.windowEvent('pointercancel', { pointerId: 1 })
    app.sent.length = 0
    // Keyboard activation after pointercancel must not be swallowed.
    app.capsule.dispatch('keydown', {
      key: 'Enter',
      target: app.capsule,
      preventDefault(): void {},
      stopPropagation(): void {}
    })
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])

    // pointerup still suppresses the click that immediately follows it.
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    app.windowEvent('pointerup', { pointerId: 1 })
    app.sent.length = 0
    const suppressedClick = { value: false }
    app.capsule.dispatch('click', slotEvent(suppressedClick))
    expect(suppressedClick.value).toBe(true)
    expect(app.sent).toEqual([])

    // Suppression also expires after a short window instead of leaking forever.
    app.pointerDown()
    app.pointerMove(20, 10)
    app.windowEvent('pointerup', { pointerId: 1 })
    app.clock.now += 5_000
    app.sent.length = 0
    app.capsule.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])
  })

  it('H3: window blur collapses an expanded card when no drag is active', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true, visible: true }))
    app.sent.length = 0
    app.windowEvent('blur', {})
    expect(app.sent).toEqual([{ type: 'hover', hovered: false }])

    // Collapsed or invisible islands do not emit a hover collapse on blur.
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.windowEvent('blur', {})
    expect(app.sent).toEqual([])
    app.applyState(makePayload(app, { expanded: true, visible: false }))
    app.sent.length = 0
    app.windowEvent('blur', {})
    expect(app.sent).toEqual([])
  })

  it('M8: failed rows are reported separately from done in the card summary', () => {
    const app = bootApp()
    app.applyState(
      itemsPayload(
        app,
        [
          makeItem('failed-only', { state: 'failed', botName: 'FailBot', title: '失败任务' }),
          makeItem('done-read', { state: 'done', unread: false, botName: 'DoneBot', title: '完成任务' })
        ],
        { expanded: true, visible: true }
      )
    )
    const summary = app.card.querySelector('.card-summary')?.textContent ?? ''
    expect(summary).toContain('已完成 1')
    expect(summary).toContain('失败 1')

    app.applyState(
      itemsPayload(
        app,
        [makeItem('failed-only-2', { state: 'failed', botName: 'FailBot', title: '失败任务' })],
        { expanded: true, visible: true, language: 'en' }
      )
    )
    const enSummary = app.card.querySelector('.card-summary')?.textContent ?? ''
    expect(enSummary).toContain('Failed 1')
    expect(enSummary).not.toContain('Done 1')
  })

  it('Low: renders no branch detail row and uses priority 2 for unread finished emphasis', () => {
    const app = bootApp()
    app.applyState(
      itemsPayload(
        app,
        [makeItem('unread-done', { state: 'done', unread: true, branch: 'feature/x' })],
        { expanded: true, visible: true }
      )
    )
    const row = app.card.querySelector('.row')!
    expect(row.getAttribute('data-priority')).toBe('2')
    const labels = row
      .querySelectorAll('.row-detail-label')
      .map((node) => node.textContent)
    expect(labels).not.toContain('分支')
    expect(labels).not.toContain('Branch')
    const css = readFileSync(path.resolve(process.cwd(), 'helper/src/ui/styles.css'), 'utf8')
    expect(css).toContain('.row[data-priority="2"]')
    expect(css).not.toContain('.row[data-priority="1"]')
  })
})

describe('helper app.js PR #50 round-2 review fixes (R2-H1, R2-M1, R2-M4, focus order)', () => {
  it('R2-H1: a drag longer than 600ms still suppresses the click dispatched after pointerup', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toContainEqual({ type: 'drag_start' })
    // Hold the drag well past the suppression window from threshold crossing.
    app.clock.now += 750
    app.pointerUp()
    app.sent.length = 0
    const trailingClick = { value: false }
    app.capsule.dispatch('click', slotEvent(trailingClick))
    expect(trailingClick.value).toBe(true)
    expect(app.sent).toEqual([])
    // A later click (suppression consumed) toggles normally.
    app.capsule.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])
  })

  it('R2-H1: suppression window starts at release time and still expires after 600ms', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    app.pointerUp()
    app.clock.now += 650
    app.sent.length = 0
    app.capsule.dispatch('click', slotEvent({ value: false }))
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])
  })

  it('R2-H1: a long drag that releases on a slot suppresses the slot jump too', () => {
    const app = bootApp()
    app.applyState(itemsPayload(app, [makeItem('slot-a')], { expanded: false, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    app.clock.now += 900
    app.pointerUp()
    app.sent.length = 0
    const slot = app.capsule.querySelector('.slot')!
    const click = { value: false }
    slot.dispatch('click', slotEvent(click))
    expect(click.value).toBe(true)
    expect(app.sent).toEqual([])
  })

  it('R2-M1: native dock/position settle before pointerup keeps click suppression', () => {
    const app = bootApp()
    app.applyState(
      makePayload(app, {
        dockEdge: 'right',
        position: { x: 10, y: 20 },
        expanded: false,
        visible: true
      })
    )
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: true },
      { type: 'hover', hovered: false },
      { type: 'drag_start' }
    ])
    app.sent.length = 0
    app.applyState(
      makePayload(app, {
        dockEdge: 'left',
        position: { x: 200, y: 240 },
        expanded: false,
        visible: true
      })
    )
    expect(app.sent).toEqual([
      { type: 'pointer_press', pressed: false },
      { type: 'drag_end' }
    ])
    // Real pointerup arrives after the settle while dragging is already false.
    app.clock.now += 800
    app.pointerUp()
    app.sent.length = 0
    const click = { value: false }
    app.capsule.dispatch('click', slotEvent(click))
    expect(click.value).toBe(true)
    expect(app.sent).toEqual([])
  })

  it('M4: keyboard/AT click (detail 0) is never consumed; blur clears suppression', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    app.sent.length = 0
    app.pointerDown()
    app.pointerMove(20, 10)
    app.pointerUp()
    app.sent.length = 0
    // detail === 0 marks keyboard/assistive activation: let it through.
    app.capsule.dispatch('click', {
      detail: 0,
      preventDefault(): void {},
      stopPropagation(): void {}
    })
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])

    // Suppression left by a drag is cleared by blur (no click follows blur).
    const app2 = bootApp()
    app2.applyState(makePayload(app2, { expanded: true, visible: true }))
    app2.sent.length = 0
    app2.pointerDown()
    app2.pointerMove(20, 10)
    app2.windowEvent('blur', {})
    app2.sent.length = 0
    const click2 = { value: false }
    app2.capsule.dispatch('click', slotEvent(click2))
    // Not suppressed: the click handler ran (and toggled the expanded card).
    expect(app2.sent).toEqual([{ type: 'hover', hovered: false, manual: true }])
  })

  it('M1: capsule keydown ignores an overflow-button target and native overflow click still works', () => {
    const app = bootApp()
    const manyItems = Array.from({ length: 11 }, (_, index) =>
      makeItem(`ov-${index}`, { title: `任务 ${index}` })
    )
    app.applyState(itemsPayload(app, manyItems, { expanded: false, visible: true }))
    app.sent.length = 0
    const overflow = app.capsule.querySelector('.overflow')!
    const prevented = { value: false }
    const stopped = { value: false }
    app.capsule.dispatch('keydown', {
      key: ' ',
      target: overflow,
      preventDefault: () => {
        prevented.value = true
      },
      stopPropagation: () => {
        stopped.value = true
      }
    })
    expect(prevented.value).toBe(false)
    expect(stopped.value).toBe(false)
    expect(app.sent).toEqual([])
    overflow.dispatch('click', { preventDefault(): void {}, stopPropagation(): void {} })
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])
  })

  it('R2-M4: merged terminal→Bot snapshot rows keep the Agent SVG brand, then Bot fallback', () => {
    const app = bootApp()
    const items = [
      makeItem('merged-claude', {
        kind: 'bot',
        source: 'terminal',
        agent: 'claude',
        botName: 'Tao',
        target: { type: 'bot_chat', bot: 'Tao', chatId: 'chat-1' }
      }),
      makeItem('merged-unknown', {
        kind: 'bot',
        source: 'terminal',
        agent: 'mystery-agent',
        botName: 'Tao',
        target: { type: 'bot_chat', bot: 'Tao', chatId: 'chat-2' }
      })
    ]
    app.applyState(itemsPayload(app, items, { expanded: true, visible: true }))
    const rowFor = (id: string) =>
      app.card.querySelectorAll('.row').find((row) => row.getAttribute('data-id') === id)!
    const claudeAvatar = rowFor('merged-claude').querySelector('.row-avatar')!
    expect(claudeAvatar.className).toContain('avatar-brand')
    expect(claudeAvatar.querySelector('.avatar-glyph')?.innerHTML).toContain('<svg')
    expect(claudeAvatar.className).not.toContain('avatar-bot-fallback')
    const slotClaude = app.capsule
      .querySelectorAll('.slot')
      .find((slot) => slot.getAttribute('data-id') === 'merged-claude')!
      .querySelector('.avatar')!
    expect(slotClaude.className).toContain('avatar-brand')
    const unknownAvatar = rowFor('merged-unknown').querySelector('.row-avatar')!
    expect(unknownAvatar.className).toContain('avatar-bot-fallback')
    expect(unknownAvatar.querySelector('.row-avatar')).toBeNull()
    // Local regular Bot rows (source bot_item) keep the dedicated Bot glyph.
    const app2 = bootApp()
    app2.applyState(
      itemsPayload(
        app2,
        [makeItem('regular-bot', { kind: 'bot', source: 'bot_item', agent: 'claude', botName: 'Local' })],
        { expanded: true, visible: true }
      )
    )
    expect(app2.card.querySelectorAll('.row')[0].querySelector('.row-avatar')!.className).toContain(
      'avatar-bot-fallback'
    )
  })

  it('Low: collapse moves focus to capsule before applying inert/aria-hidden', () => {
    const app = bootApp()
    app.applyState(makePayload(app, { expanded: true, visible: true }))
    const row = app.card.querySelector('.row')!
    row.focus()
    let inertAtFocus: boolean | null = null
    let ariaHiddenAtFocus: string | null = null
    app.setFocusHook((element) => {
      if (element === app.capsule) {
        inertAtFocus = app.card.inert
        ariaHiddenAtFocus = app.card.getAttribute('aria-hidden')
      }
    })
    app.applyState(makePayload(app, { expanded: false, visible: true }))
    expect(inertAtFocus).toBe(false)
    expect(ariaHiddenAtFocus).toBe('false')
    expect(app.card.inert).toBe(true)
    expect(app.card.getAttribute('aria-hidden')).toBe('true')
    expect(app.document.activeElement).toBe(app.capsule)
  })
})


describe('PR #50 round-3 cleanup (late pointercancel clears settle suppression)', () => {
  it('a late pointercancel after native settle clears the click suppression', () => {
    const app = bootApp()
    app.applyState(
      makePayload(app, {
        dockEdge: 'right',
        position: { x: 10, y: 20 },
        expanded: false,
        visible: true
      })
    )
    app.pointerDown()
    app.pointerMove(20, 10)
    app.applyState(
      makePayload(app, {
        dockEdge: 'left',
        position: { x: 200, y: 240 },
        expanded: false,
        visible: true
      })
    )
    // Resolution: pointercancel arrives after the settle cleaned drag state.
    app.windowEvent('pointercancel', { pointerId: 1 })
    app.sent.length = 0
    const click = { value: false }
    app.capsule.dispatch('click', slotEvent(click))
    expect(app.sent).toEqual([{ type: 'hover', hovered: true, manual: true }])
  })
})
