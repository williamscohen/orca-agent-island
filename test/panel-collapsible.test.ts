import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PANEL_SECTIONS_STORAGE_KEY,
  focusHelperSection,
  handleCollapsibleClick,
  itemsSlotSnapshotState,
  readPanelSectionPrefs,
  resetItemsSlotState,
  resetPanelCollapsibleState,
  syncCollapsibleHeaders,
  syncItemsSlot,
  togglePanelSection,
  writePanelSectionPrefs
} from '../src/panel/main'
import {
  PANEL_SLOT_IDS,
  panelItemGroups,
  renderHelper,
  renderPanelSections,
  renderPanelSkeleton
} from '../src/panel/render'
import { t } from '../src/i18n'
import type {
  HelperStatusView,
  IslandItemView,
  IslandSettings,
  IslandStateView,
  UiLanguage
} from '../src/types'
import { parseHtml, type DomNode } from './helpers/html'

// ---------------------------------------------------------------------------
// Minimal DOM tree sufficient to run the real syncItemsSlot + collapsible DOM
// coordinators without a browser dependency.
// ---------------------------------------------------------------------------

class FakeText {
  readonly nodeType = 3
  parentNode: FakeElement | null = null
  constructor(public textContent: string) {}
  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null
    const siblings = this.parentNode.childNodes
    const index = siblings.indexOf(this)
    return index >= 0 ? (siblings[index + 1] ?? null) : null
  }
  get text(): string {
    return this.textContent
  }
}

type FakeNode = FakeElement | FakeText

function dataKeyToAttr(prop: string): string {
  return `data-${prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`
}

function matchesCompound(el: FakeElement, selector: string): boolean {
  if (selector === '*') return true
  const parts = selector.split(/(?=[.[])/).filter(Boolean)
  let first = parts[0]
  if (/^[a-zA-Z]/.test(first) && !parts[0].startsWith('[')) {
    if (el.tagName !== first.toLowerCase()) return false
    parts.shift()
  } else if (!first.startsWith('.') && !first.startsWith('[') && !first.startsWith('#')) {
    return false
  }
  for (const part of parts) {
    if (part.startsWith('#')) {
      if (el.getAttribute('id') !== part.slice(1)) return false
    } else if (part.startsWith('.')) {
      if (!el.classList.contains(part.slice(1))) return false
    } else if (part.startsWith('[')) {
      const inner = part.slice(1, -1)
      const eq = inner.indexOf('=')
      if (eq < 0) {
        if (!el.hasAttribute(inner)) return false
      } else {
        const name = inner.slice(0, eq)
        const rawVal = inner.slice(eq + 1).replace(/^"|"$/g, '')
        if (el.getAttribute(name) !== rawVal) return false
      }
    } else {
      return false
    }
  }
  return true
}

function matchesSelector(el: FakeElement, selector: string): boolean {
  const chain = selector.trim().split(/\s+/)
  if (chain.length === 1) return matchesCompound(el, chain[0])
  if (!matchesCompound(el, chain[chain.length - 1])) return false
  let current: FakeElement | null = el.parentNode
  for (let i = chain.length - 2; i >= 0; i -= 1) {
    while (current && !matchesCompound(current, chain[i])) current = current.parentNode
    if (!current) return false
    current = current.parentNode
  }
  return true
}

class FakeElement {
  readonly nodeType = 1
  tagName: string
  parentNode: FakeElement | null = null
  childNodes: FakeNode[] = []
  attrs = new Map<string, string>()
  innerHTMLWrites = 0
  insertBeforeCalls = 0
  selectionStart: number | null = null
  selectionEnd: number | null = null
  scrollCalls: ScrollIntoViewOptions[] = []
  private ownerDocument: FakeDocument

  constructor(tag: string, doc: FakeDocument) {
    this.tagName = tag.toLowerCase()
    this.ownerDocument = doc
  }

  get dataset(): Record<string, string> {
    return new Proxy(
      {},
      {
        get: (_target, prop) =>
          typeof prop === 'string' ? this.getAttribute(dataKeyToAttr(prop)) ?? undefined : undefined,
        set: (_target, prop, value) => {
          if (typeof prop === 'string') this.setAttribute(dataKeyToAttr(prop), String(value))
          return true
        }
      }
    ) as Record<string, string>
  }

  get classList() {
    const el = this
    const classes = () => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
    return {
      add: (...names: string[]) => el.setAttribute('class', [...new Set([...classes(), ...names])].join(' ')),
      remove: (...names: string[]) =>
        el.setAttribute('class', classes().filter((name) => !names.includes(name)).join(' ')),
      contains: (name: string) => classes().includes(name),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !classes().includes(name)
        if (next) el.classList.add(name)
        else el.classList.remove(name)
        return next
      }
    }
  }

  get id(): string {
    return this.getAttribute('id') ?? ''
  }

  get disabled(): boolean {
    return this.hasAttribute('disabled')
  }
  set disabled(value: boolean) {
    if (value) this.setAttribute('disabled', '')
    else this.removeAttribute('disabled')
  }

  get hidden(): boolean {
    return this.hasAttribute('hidden')
  }
  set hidden(value: boolean) {
    if (value) this.setAttribute('hidden', '')
    else this.removeAttribute('hidden')
  }

  get attributes(): { name: string; value: string }[] {
    return Array.from(this.attrs.entries()).map(([name, value]) => ({ name, value }))
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null
  }

  get firstElementChild(): FakeElement | null {
    return (this.childNodes.find((n) => n.nodeType === 1) as FakeElement | undefined) ?? null
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null
    const siblings = this.parentNode.childNodes
    const index = siblings.indexOf(this)
    return index >= 0 ? (siblings[index + 1] ?? null) : null
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((n): n is FakeElement => n.nodeType === 1)
  }

  get textContent(): string {
    return this.childNodes
      .map((node) => (node.nodeType === 3 ? (node as FakeText).textContent : (node as FakeElement).textContent))
      .join('')
  }
  set textContent(value: string) {
    this.replaceChildren(...(value ? [new FakeText(value)] : []))
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name.toLowerCase(), String(value))
  }
  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase())
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name.toLowerCase())
  }

  appendChild(node: FakeNode): FakeNode {
    return this.insertBefore(node, null)
  }

  insertBefore(node: FakeNode, ref: FakeNode | null): FakeNode {
    this.insertBeforeCalls += 1
    if (node === ref) return node
    if (node.parentNode) {
      const oldParent = node.parentNode
      const idx = oldParent.childNodes.indexOf(node)
      if (idx >= 0) oldParent.childNodes.splice(idx, 1)
    }
    const refIndex = ref ? this.childNodes.indexOf(ref) : -1
    const insertAt = refIndex >= 0 ? refIndex : this.childNodes.length
    this.childNodes.splice(insertAt, 0, node)
    node.parentNode = this
    return node
  }

  remove(): void {
    if (!this.parentNode) return
    const idx = this.parentNode.childNodes.indexOf(this)
    if (idx >= 0) this.parentNode.childNodes.splice(idx, 1)
    this.parentNode = null
  }

  replaceWith(other: FakeNode): void {
    if (!this.parentNode) return
    this.parentNode.insertBefore(other, this)
    this.remove()
  }

  replaceChildren(...nodes: FakeNode[]): void {
    for (const child of [...this.childNodes]) {
      child.parentNode = null
    }
    this.childNodes = []
    for (const node of nodes) this.appendChild(node)
  }

  cloneNode(deep = false): FakeElement {
    const copy = new FakeElement(this.tagName, this.ownerDocument)
    for (const [name, value] of this.attrs) copy.attrs.set(name, value)
    if (deep) {
      for (const child of this.childNodes) {
        copy.appendChild(
          child.nodeType === 1 ? (child as FakeElement).cloneNode(true) : new FakeText((child as FakeText).textContent)
        )
      }
    }
    return copy
  }

  focus(): void {
    this.ownerDocument.activeElement = this
  }

  scrollIntoView(options?: ScrollIntoViewOptions): void {
    this.scrollCalls.push(options ?? {})
  }

  closest(selector: string): FakeElement | null {
    let current: FakeElement | null = this
    while (current) {
      if (matchesSelector(current, selector)) return current
      current = current.parentNode
    }
    return null
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = []
    const visit = (el: FakeElement) => {
      for (const child of el.children) {
        if (matchesSelector(child, selector)) out.push(child)
        visit(child)
      }
    }
    visit(this)
    return out
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  get innerHTML(): string {
    return this.childNodes.map(serializeNode).join('')
  }
  set innerHTML(value: string) {
    this.innerHTMLWrites += 1
    const parsed = parseHtml(value)
    const nodes = parsed.children.map((node) => fromDomNode(node, this.ownerDocument))
    this.replaceChildren(...nodes)
  }
}

function serializeNode(node: FakeNode): string {
  if (node.nodeType === 3) {
    return (node as FakeText).textContent
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
  }
  const el = node as FakeElement
  const attrs = Array.from(el.attrs.entries())
    .map(([name, value]) => (value === '' ? ` ${name}=""` : ` ${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`))
    .join('')
  if (['input', 'br', 'img'].includes(el.tagName)) return `<${el.tagName}${attrs}>`
  return `<${el.tagName}${attrs}>${el.innerHTML}</${el.tagName}>`
}

function fromDomNode(node: DomNode, doc: FakeDocument): FakeNode {
  if (node.tag === null) return new FakeText(node.text)
  const el = new FakeElement(node.tag, doc)
  for (const [name, value] of Object.entries(node.attrs)) el.attrs.set(name, value)
  for (const child of node.children) el.appendChild(fromDomNode(child, doc))
  return el
}

class FakeDocument {
  root: FakeElement
  documentElement: FakeElement
  activeElement: FakeElement | null = null

  constructor() {
    this.root = new FakeElement('div', this)
    this.documentElement = new FakeElement('html', this)
    this.documentElement.setAttribute('lang', 'zh-CN')
  }

  getElementById(id: string): FakeElement | null {
    return this.root.querySelector(`[id="${id}"]`)
  }
  querySelector(selector: string): FakeElement | null {
    return this.root.querySelector(selector)
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.root.querySelectorAll(selector)
  }
  createElement(tag: string): FakeElement | { innerHTML: string; content: { firstElementChild: FakeElement | null } } {
    if (tag === 'template') {
      const doc = this
      let html = ''
      const content: { firstElementChild: FakeElement | null } = { firstElementChild: null }
      const template = {
        content,
        get innerHTML() {
          return html
        },
        set innerHTML(value: string) {
          html = value
          const parsed = parseHtml(value)
          const firstEl = parsed.children.find((n) => n.tag !== null)
          content.firstElementChild = firstEl
            ? (fromDomNode(firstEl, doc) as FakeElement)
            : null
        }
      }
      return template
    }
    return new FakeElement(tag, this)
  }
}

// ---------------------------------------------------------------------------
// State fixtures and controller mounting harness
// ---------------------------------------------------------------------------

function makeSettings(language: UiLanguage = 'zh-CN'): IslandSettings {
  return {
    visibility: 'when-minimized',
    dockEdge: 'right',
    enableBotMonitor: true,
    enableRemoteMonitor: false,
    enableNotifications: false,
    helperBinaryPath: '',
    islandScale: 0.8,
    sortMode: 'status-recent',
    capsuleHistoryWindow: '24h',
    language
  }
}

function makeHelper(overrides: Partial<HelperStatusView> = {}): HelperStatusView {
  return {
    phase: 'running',
    platform: 'darwin-arm64',
    supported: true,
    version: '0.2.4',
    binaryPath: '/Applications/Agent Island Helper',
    source: 'cache',
    cached: true,
    customPath: '',
    manifestReady: true,
    manifestDigest: 'abc123',
    running: true,
    pid: 4242,
    readyAt: 1_700_000_000_000,
    helperVersion: '0.2.4',
    lastError: null,
    summary: '运行中',
    ...overrides
  }
}

function makeItem(id: string, state: IslandItemView['state'], unread = false): IslandItemView {
  return {
    id,
    kind: 'bot',
    source: 'bot_item',
    state,
    unread,
    title: `Task ${id}`,
    botName: `Bot ${id}`,
    agent: 'codex',
    workspaceName: 'Demo Workspace',
    startedAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    elapsedMs: 60_000,
    target: { type: 'bot_chat', bot: `Bot ${id}`, chatId: `chat-${id}` }
  }
}

function makeState(
  overrides: Partial<IslandStateView> = {},
  language: UiLanguage = 'zh-CN'
): IslandStateView {
  const items = overrides.items ?? [makeItem('a', 'working'), makeItem('b', 'done', false)]
  const needsYou = items.filter((i) => i.state === 'blocked' || i.state === 'waiting').length
  return {
    generatedAt: 1_700_000_100_000,
    settings: makeSettings(language),
    islandVisible: true,
    counts: {
      working: items.filter((i) => i.state === 'working').length,
      blocked: items.filter((i) => i.state === 'blocked').length,
      waiting: 0,
      done: items.filter((i) => i.state === 'done').length,
      failed: items.filter((i) => i.state === 'failed').length,
      unreadDone: items.filter((i) => i.unread && (i.state === 'done' || i.state === 'failed')).length,
      needsYou,
      total: items.length
    },
    items,
    helper: makeHelper(),
    botMonitor: {
      enabled: true,
      ok: true,
      bots: 0,
      needsYou: 0,
      items: 0,
      lastPolledAt: 1_700_000_050_000,
      lastError: null,
      pollIntervalMs: 15_000,
      throttled: false
    },
    degraded: false,
    degradedReason: null,
    protocolVersion: 1,
    platform: 'darwin-arm64',
    helperVersion: '0.2.4',
    customPosition: null,
    ...overrides
  }
}

interface StorageMock {
  store: Map<string, string>
  getItem: ReturnType<typeof vi.fn>
  setItem: ReturnType<typeof vi.fn>
}

function createStorageMock(initial: Record<string, string> = {}): StorageMock {
  const store = new Map(Object.entries(initial))
  const getItem = vi.fn((key: string) => (store.has(key) ? store.get(key)! : null))
  const setItem = vi.fn((key: string, value: string) => {
    store.set(key, String(value))
  })
  return { store, getItem, setItem }
}

let fakeDoc: FakeDocument
let storageMock: StorageMock
let originalDescriptors: Record<string, PropertyDescriptor | undefined>
let reducedMotion = false

function mountPanel(state: IslandStateView): FakeElement {
  const app = new FakeElement('div', fakeDoc)
  app.setAttribute('id', 'app')
  fakeDoc.root.replaceChildren(app)
  app.innerHTML = renderPanelSkeleton(state.settings.language)
  const slots = renderPanelSections(state, {
    finishedExpanded: state.items.filter((i) => i.unread && (i.state === 'done' || i.state === 'failed')).length > 0
  })
  for (const slot of PANEL_SLOT_IDS) {
    const el = fakeDoc.getElementById(slot)!
    if (slot === 'slot-items') syncItemsSlot(el as unknown as HTMLElement, state, slots[slot])
    else el.innerHTML = slots[slot]
  }
  syncCollapsibleHeaders(state)
  return app
}

function pushState(state: IslandStateView, options: { skipSettings?: boolean } = {}): void {
  const slots = renderPanelSections(state, {
    finishedExpanded: true,
    advancedPathExpanded: true
  })
  for (const slot of PANEL_SLOT_IDS) {
    if (slot === 'slot-settings' && options.skipSettings) continue
    const el = fakeDoc.getElementById(slot)
    if (!el) continue
    if (slot === 'slot-items') syncItemsSlot(el as unknown as HTMLElement, state, slots[slot])
    else el.innerHTML = slots[slot]
  }
  syncCollapsibleHeaders(state)
}

function sectionState(id: 'overview' | 'settings' | 'helper') {
  const section = fakeDoc.getElementById(`section-${id}`)!
  const toggle = section.querySelector('.section-toggle')!
  const body = section.querySelector('.section-body')!
  const summary = section.querySelector('[data-section-summary]')!
  return {
    section,
    toggle,
    body,
    summary,
    expanded: toggle.getAttribute('aria-expanded') === 'true',
    hidden: body.hidden
  }
}

function finishedDom() {
  const group = fakeDoc.querySelector('.group[data-group="finished"]')!
  return {
    group,
    toggle: group.querySelector('[data-group-toggle]')!,
    body: group.querySelector('.group-body')!,
    badge: group.querySelector('[data-finished-unread]')!
  }
}

beforeEach(() => {
  resetItemsSlotState()
  resetPanelCollapsibleState()
  fakeDoc = new FakeDocument()
  storageMock = createStorageMock()
  reducedMotion = false
  originalDescriptors = {
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  }
  Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true })
  Object.defineProperty(globalThis, 'window', {
    value: {
      matchMedia: (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion
      })
    },
    configurable: true
  })
  Object.defineProperty(globalThis, 'localStorage', { value: storageMock, configurable: true })
})

afterEach(() => {
  for (const [key, descriptor] of Object.entries(originalDescriptors)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete (globalThis as Record<string, unknown>)[key]
  }
  resetItemsSlotState()
  resetPanelCollapsibleState()
})

describe('1. defaults, persistence whitelist and storage exception fallback', () => {
  it('uses overview/settings expanded and healthy helper collapsed by default', () => {
    const state = makeState()
    mountPanel(state)
    expect(sectionState('overview')).toMatchObject({ expanded: true, hidden: false })
    expect(sectionState('settings')).toMatchObject({ expanded: true, hidden: false })
    expect(sectionState('helper')).toMatchObject({ expanded: false, hidden: true })
    expect(sectionState('overview').summary.textContent).toBe('2 个条目 · 待确认 0')
    expect(sectionState('settings').summary.textContent).toBe('已开启 · 80%')
    expect(sectionState('helper').summary.textContent).toBe('运行中 · v0.2.4')
    expect(sectionState('helper').toggle.getAttribute('aria-label')).toContain('展开')
  })

  it('persists manual toggles and restores them on controller recreation', () => {
    const state = makeState()
    mountPanel(state)
    handleCollapsibleClick(sectionState('overview').toggle as unknown as HTMLElement)
    handleCollapsibleClick(sectionState('settings').toggle as unknown as HTMLElement)
    handleCollapsibleClick(sectionState('helper').toggle as unknown as HTMLElement)
    expect(sectionState('overview').expanded).toBe(false)
    expect(sectionState('settings').expanded).toBe(false)
    expect(sectionState('helper').expanded).toBe(true)

    const stored = JSON.parse(storageMock.store.get(PANEL_SECTIONS_STORAGE_KEY)!)
    expect(stored).toEqual({ overview: false, settings: false, helper: true })
    expect(Object.keys(stored).sort()).toEqual(['helper', 'overview', 'settings'])

    resetPanelCollapsibleState()
    resetItemsSlotState()
    mountPanel(state)
    expect(sectionState('overview').expanded).toBe(false)
    expect(sectionState('settings').expanded).toBe(false)
    expect(sectionState('helper').expanded).toBe(true)
  })

  it('ignores malformed JSON, non-objects, unknown keys and non-boolean values', () => {
    for (const raw of ['{broken', 'null', '[]', '[true]', '"str"', '123']) {
      storageMock.store.set(PANEL_SECTIONS_STORAGE_KEY, raw)
      resetPanelCollapsibleState()
      expect(readPanelSectionPrefs()).toEqual({})
    }
    storageMock.store.set(
      PANEL_SECTIONS_STORAGE_KEY,
      JSON.stringify({
        overview: 'false',
        settings: false,
        helper: 0,
        finished: true,
        advancedPath: 'true',
        hacker: true
      })
    )
    expect(readPanelSectionPrefs()).toEqual({ settings: false, finished: true })

    mountPanel(makeState())
    expect(sectionState('overview').expanded).toBe(true)
    expect(sectionState('settings').expanded).toBe(false)
    expect(sectionState('helper').expanded).toBe(false)
  })

  it('survives localStorage get/set throwing and localStorage getter throwing via memory fallback', () => {
    storageMock.getItem.mockImplementation(() => {
      throw new Error('SecurityError: get denied')
    })
    storageMock.setItem.mockImplementation(() => {
      throw new Error('SecurityError: set denied')
    })
    expect(() => writePanelSectionPrefs({ overview: false })).not.toThrow()
    expect(() => readPanelSectionPrefs()).not.toThrow()

    const state = makeState()
    mountPanel(state)
    expect(sectionState('overview').expanded).toBe(true)
    togglePanelSection('overview')
    expect(sectionState('overview').expanded).toBe(false)
    // Later state pushes keep the in-memory collapsed choice despite write failure.
    pushState({ ...state, generatedAt: state.generatedAt + 60_000 })
    expect(sectionState('overview').expanded).toBe(false)

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: opaque origin')
      }
    })
    expect(() => readPanelSectionPrefs()).not.toThrow()
    expect(() => writePanelSectionPrefs({ helper: true })).not.toThrow()
    expect(() => togglePanelSection('settings')).not.toThrow()
    expect(sectionState('settings').expanded).toBe(false)
  })
})

describe('2-3. state push preservation, focus/slider stability and local-only toggles', () => {
  it('keeps user-collapsed sections closed across state pushes while summaries update in place', () => {
    const initial = makeState()
    mountPanel(initial)
    for (const id of ['overview', 'settings', 'helper'] as const) { if (sectionState(id).expanded) togglePanelSection(id) }
    expect(sectionState('overview').expanded).toBe(false)
    expect(sectionState('helper').expanded).toBe(false)

    const itemCount = 15
    const items = Array.from({ length: itemCount }, (_, i) =>
      makeItem(`item-${i}`, i === 0 ? 'blocked' : i < 14 ? 'working' : 'done', false)
    )
    const pushed = makeState({
      items,
      islandVisible: false,
      generatedAt: initial.generatedAt + 120_000,
      settings: { ...initial.settings, islandScale: 0.95 },
      helper: makeHelper({ helperVersion: '0.2.4' })
    })
    pushState(pushed)

    expect(sectionState('overview').expanded).toBe(false)
    expect(sectionState('settings').expanded).toBe(false)
    expect(sectionState('helper').expanded).toBe(false)
    expect(sectionState('overview').hidden).toBe(true)
    expect(sectionState('overview').section.getAttribute('data-collapsed')).toBe('true')
    // Summaries still refresh in place on collapsed sections.
    expect(sectionState('overview').summary.textContent).toBe('15 个条目 · 待确认 1')
    expect(sectionState('settings').summary.textContent).toBe('已关闭 · 95%')
    expect(sectionState('helper').summary.textContent).toContain('v0.2.4')

    // Restoring expansion reveals fresh item content.
    togglePanelSection('overview')
    expect(sectionState('overview').hidden).toBe(false)
    expect(fakeDoc.querySelectorAll('.item')).toHaveLength(15)
  })

  it('toggles without global render/innerHTML rebuilds and preserves input focus, selection and slider node', () => {
    const state = makeState({}, 'zh-CN')
    state.settings = { ...state.settings, helperBinaryPath: '/tmp/custom-helper' }
    mountPanel(state)
    const app = fakeDoc.getElementById('app')!
    // Fill helper slot when initially collapsed helper is opened.
    pushState(state)

    const pathInput = fakeDoc.getElementById('helper-path-input')!
    pathInput.focus()
    pathInput.selectionStart = 4
    pathInput.selectionEnd = 12
    const slider = fakeDoc.getElementById('setting-islandScale')!
    const beforeAppWrites = app.innerHTMLWrites

    const overviewBodyBefore = sectionState('overview').body
    handleCollapsibleClick(sectionState('overview').toggle as unknown as HTMLElement)
    handleCollapsibleClick(sectionState('settings').toggle as unknown as HTMLElement)
    handleCollapsibleClick(sectionState('helper').toggle as unknown as HTMLElement)
    handleCollapsibleClick(sectionState('helper').toggle as unknown as HTMLElement)

    expect(app.innerHTMLWrites).toBe(beforeAppWrites)
    expect(fakeDoc.getElementById('helper-path-input')).toBe(pathInput)
    expect(fakeDoc.getElementById('setting-islandScale')).toBe(slider)
    expect(fakeDoc.activeElement).toBe(pathInput)
    expect(pathInput.selectionStart).toBe(4)
    expect(pathInput.selectionEnd).toBe(12)
    expect(sectionState('overview').body).toBe(overviewBodyBefore)

    // Skip-settings planner contract while dragging remains intact.
    const mainSource = readFileSync(new URL('../src/panel/main.ts', import.meta.url), 'utf8')
    const toggleStart = mainSource.indexOf('export function togglePanelSection(')
    const toggleEnd = mainSource.indexOf('export function focusHelperSection(', toggleStart)
    const toggleBlock = mainSource.slice(toggleStart, toggleEnd)
    expect(toggleBlock).not.toContain('render()')
    expect(toggleBlock).not.toContain('sliderDragging')
    expect(mainSource).toContain('skipSettings: sliderDragging')
  })

  it('does not trigger collapse for independent data-action buttons', () => {
    const state = makeState({
      items: [makeItem('u', 'done', true)]
    })
    mountPanel(state)
    pushState(state)
    const overviewBefore = sectionState('overview').expanded
    const dismissAll = fakeDoc.querySelector('[data-action="dismiss-all"]')!
    expect(handleCollapsibleClick(dismissAll as unknown as HTMLElement)).toBe(false)
    expect(sectionState('overview').expanded).toBe(overviewBefore)

    const banner = fakeDoc.querySelector('[data-action="refresh"]')!
    expect(handleCollapsibleClick(banner as unknown as HTMLElement)).toBe(false)
  })
})

describe('4-5. helper error edge auto-expand and focus-helper navigation', () => {
  it('auto-expands once on healthy->error edge with danger tone and never loops on later pushes', () => {
    const state = makeState()
    mountPanel(state)
    expect(sectionState('helper').expanded).toBe(false)

    const failed = makeState({
      degraded: true,
      helper: makeHelper({
        phase: 'error',
        running: false,
        pid: null,
        summary: '启动失败',
        lastError: { code: 'E1', title: '启动错误', message: 'boom', unsignedGuidance: false, at: 1 }
      })
    })
    pushState(failed)
    const hs = sectionState('helper')
    expect(hs.expanded).toBe(true)
    expect(hs.hidden).toBe(false)
    expect(hs.section.getAttribute('data-tone')).toBe('danger')
    expect(hs.section.getAttribute('data-attention')).toBe('true')
    const attention = hs.section.querySelector('[data-section-attention]')!
    expect(attention.hidden).toBe(false)
    expect(attention.textContent).toBe(t('zh-CN', 'section.expandHelperOnError'))
    expect(hs.summary.textContent).toContain('启动失败')

    // User manually collapses again; continued error pushes must not reopen it.
    togglePanelSection('helper')
    expect(sectionState('helper').expanded).toBe(false)
    expect(sectionState('helper').section.getAttribute('data-attention')).toBe('false')
    pushState({ ...failed, generatedAt: failed.generatedAt + 10_000 })
    expect(sectionState('helper').expanded).toBe(false)
    expect(fakeDoc.getElementById('helper-card')!.scrollCalls).toHaveLength(0)

    // Recovery to healthy never forces collapse of an open section.
    togglePanelSection('helper')
    expect(sectionState('helper').expanded).toBe(true)
    pushState({ ...state, generatedAt: state.generatedAt + 20_000 })
    expect(sectionState('helper').expanded).toBe(true)
    expect(sectionState('helper').section.getAttribute('data-tone')).toBe('neutral')

    // A new error after recovery uses the false->true edge again.
    pushState({
      ...failed,
      generatedAt: failed.generatedAt + 30_000,
      helper: { ...failed.helper, summary: '再次失败' }
    })
    expect(sectionState('helper').expanded).toBe(true)
    expect(sectionState('helper').section.getAttribute('data-tone')).toBe('danger')
    expect(sectionState('helper').section.getAttribute('data-attention')).toBe('true')
  })

  it('normal lifecycle busy, stopped, idle, ready and degraded states never trigger helper attention or auto-expand', () => {
    const state = makeState()
    mountPanel(state)
    expect(sectionState('helper').expanded).toBe(false)

    const lifecycle: Array<{ phase: HelperStatusView['phase']; summary: string; running?: boolean }> = [
      { phase: 'ready', summary: '已就绪', running: false },
      { phase: 'stopped', summary: '已停止', running: false },
      { phase: 'idle', summary: '未运行', running: false },
      { phase: 'downloading', summary: '正在下载 Helper', running: false },
      { phase: 'verifying', summary: '正在校验 Helper', running: false },
      { phase: 'starting', summary: '正在启动 Helper', running: false },
      { phase: 'ready', summary: '已就绪', running: false },
      { phase: 'stopped', summary: '已停止', running: false },
      { phase: 'idle', summary: '未运行', running: false }
    ]
    lifecycle.forEach((entry, index) => {
      const next = makeState({
        generatedAt: state.generatedAt + (index + 1) * 10_000,
        // `degraded` is true whenever the helper is not running; that alone
        // must not be treated as an error by the console panel.
        degraded: true,
        helper: makeHelper({
          phase: entry.phase,
          running: entry.running ?? false,
          pid: null,
          summary: entry.summary,
          lastError: null
        })
      })
      pushState(next)
      const hs = sectionState('helper')
      expect(hs.expanded, `${entry.phase} must not auto-expand`).toBe(false)
      expect(hs.hidden).toBe(true)
      expect(hs.section.getAttribute('data-tone'), `${entry.phase} tone`).toBe('neutral')
      expect(hs.section.getAttribute('data-attention')).toBe('false')
      expect(hs.section.querySelector('[data-section-attention]')!.hidden).toBe(true)
      expect(hs.summary.textContent).toContain(entry.summary)
    })

    // A healthy -> restart (stopped/ready -> starting -> running) sequence
    // stays quiet and never flashes the attention badge.
    const restartPhases: Array<{ phase: HelperStatusView['phase']; summary: string; running: boolean; degraded: boolean }> = [
      { phase: 'running', summary: '运行中', running: true, degraded: false },
      { phase: 'ready', summary: '已就绪', running: false, degraded: true },
      { phase: 'starting', summary: '正在启动 Helper', running: false, degraded: true },
      { phase: 'running', summary: '运行中', running: true, degraded: false }
    ]
    restartPhases.forEach((entry, index) => {
      pushState(
        makeState({
          generatedAt: state.generatedAt + 200_000 + index * 10_000,
          degraded: entry.degraded,
          helper: makeHelper({
            phase: entry.phase,
            running: entry.running,
            pid: entry.running ? 4242 : null,
            summary: entry.summary,
            lastError: null
          })
        })
      )
      const hs = sectionState('helper')
      expect(hs.expanded, `restart ${entry.phase} must not auto-expand`).toBe(false)
      expect(hs.section.getAttribute('data-attention')).toBe('false')
      expect(hs.section.getAttribute('data-tone')).toBe('neutral')
    })

    // Only a real error edge expands once and shows the attention badge.
    pushState(
      makeState({
        generatedAt: state.generatedAt + 300_000,
        degraded: true,
        helper: makeHelper({
          phase: 'error',
          running: false,
          pid: null,
          summary: '启动失败',
          lastError: { code: 'E1', title: '启动错误', message: 'boom', unsignedGuidance: false, at: 1 }
        })
      })
    )
    expect(sectionState('helper').expanded).toBe(true)
    expect(sectionState('helper').section.getAttribute('data-attention')).toBe('true')
    expect(sectionState('helper').section.getAttribute('data-tone')).toBe('danger')

    // Manual collapse during the ongoing error is respected.
    togglePanelSection('helper')
    pushState(
      makeState({
        generatedAt: state.generatedAt + 310_000,
        degraded: true,
        helper: makeHelper({
          phase: 'error',
          running: false,
          pid: null,
          summary: '启动失败',
          lastError: { code: 'E1', title: '启动错误', message: 'boom', unsignedGuidance: false, at: 1 }
        })
      })
    )
    expect(sectionState('helper').expanded).toBe(false)
  })

  it('applies danger tone on error phase transition and expands initially unhealthy helper by default', () => {
    const state = makeState()
    mountPanel(state)
    pushState(
      makeState({
        helper: makeHelper({
          phase: 'error',
          running: false,
          summary: '启动失败',
          lastError: { code: 'E1', title: '启动错误', message: 'boom', unsignedGuidance: false, at: 1 }
        })
      })
    )
    expect(sectionState('helper').expanded).toBe(true)
    expect(sectionState('helper').section.getAttribute('data-tone')).toBe('danger')

    // An initially stopped/idle/ready helper (degraded but not failed) stays
    // collapsed with a neutral header.
    resetPanelCollapsibleState()
    resetItemsSlotState()
    mountPanel(
      makeState({ degraded: true, helper: makeHelper({ phase: 'stopped', running: false }) })
    )
    expect(sectionState('helper').expanded).toBe(false)
    expect(sectionState('helper').section.getAttribute('data-tone')).toBe('neutral')
    expect(sectionState('helper').section.getAttribute('data-attention')).toBe('false')

    // Unsupported/missing helpers start collapsed with the Issue #49
    // not-installed reminder and an inline install action in the header.
    resetPanelCollapsibleState()
    resetItemsSlotState()
    mountPanel(
      makeState({
        degraded: true,
        helper: makeHelper({
          supported: false,
          phase: 'error',
          running: false,
          summary: '当前平台不支持桌面悬浮岛'
        })
      })
    )
    expect(sectionState('helper').expanded).toBe(false)
    expect(sectionState('helper').section.getAttribute('data-tone')).toBe('warning')
    expect(sectionState('helper').summary.textContent).toBe('未安装 Helper')
    const installAction = sectionState('helper').section.querySelector('[data-helper-install-action]')!
    expect(installAction.hidden).toBe(false)
    expect(installAction.textContent).toBe('下载并启用')
    expect(installAction.getAttribute('data-action')).toBe('helper-download')
    // Unsupported platforms disable both the header shortcut and the body CTA.
    expect((installAction as unknown as { disabled?: boolean }).disabled).toBe(true)
    const bodyDownload = fakeDoc.querySelector('#helper-card [data-action="helper-download"]')
    expect(bodyDownload).not.toBeNull()
    expect(bodyDownload?.getAttribute('disabled')).not.toBeNull()

    resetPanelCollapsibleState()
    resetItemsSlotState()
    mountPanel(makeState())
    pushState(
      makeState({
        generatedAt: state.generatedAt + 40_000,
        degraded: true,
        helper: makeHelper({
          supported: false,
          phase: 'idle',
          running: false,
          summary: '当前平台不支持桌面悬浮岛'
        })
      })
    )
    expect(sectionState('helper').section.getAttribute('data-tone')).toBe('warning')
    expect(sectionState('helper').summary.textContent).toBe('未安装 Helper')
    expect(sectionState('helper').section.getAttribute('data-attention')).toBe('true')
  })

  it('starts with a collapsed Helper section first, remembers manual expansion and shows the install entry', () => {
    resetPanelCollapsibleState()
    resetItemsSlotState()
    const notInstalled = makeState({
      degraded: true,
      helper: makeHelper({
        phase: 'idle',
        running: false,
        supported: true,
        source: 'none',
        binaryPath: null,
        cached: false,
        helperVersion: null,
        manifestReady: false,
        manifestDigest: null,
        summary: '未下载'
      })
    })
    mountPanel(notInstalled)
    const sectionIds = fakeDoc
      .querySelectorAll('.panel-section')
      .map((el) => el.getAttribute('data-section-id'))
    expect(sectionIds[0]).toBe('helper')
    expect(sectionIds).toEqual(['helper', 'overview', 'settings'])
    const helper = sectionState('helper')
    expect(helper.expanded).toBe(false)
    expect(helper.body.hidden).toBe(true)
    expect(helper.section.getAttribute('data-tone')).toBe('warning')
    expect(helper.summary.textContent).toBe('未安装 Helper')
    const action = helper.section.querySelector('[data-helper-install-action]')!
    expect(action.hidden).toBe(false)
    expect(action.textContent).toBe('下载并启用')
    expect((action as unknown as { disabled?: boolean }).disabled).toBe(false)
    // The existing download button inside the expanded body remains available.
    expect(fakeDoc.querySelector('#helper-card [data-action="helper-download"]')).not.toBeNull()
    // Clicking the header toggles the section and remembers the manual choice.
    handleCollapsibleClick(helper.toggle as unknown as HTMLElement)
    expect(sectionState('helper').expanded).toBe(true)
    pushState({ ...notInstalled, generatedAt: notInstalled.generatedAt + 1000 })
    expect(sectionState('helper').expanded).toBe(true)

    // Installed + running keeps the existing running/version header without the install action.
    storageMock.store.clear()
    resetPanelCollapsibleState()
    resetItemsSlotState()
    mountPanel(
      makeState({
        helper: makeHelper({
          phase: 'running',
          running: true,
          helperVersion: '0.2.4',
          source: 'cache',
          binaryPath: '/Applications/Agent Island Helper',
          summary: '运行中'
        })
      })
    )
    const running = sectionState('helper')
    expect(running.expanded).toBe(false)
    expect(running.section.getAttribute('data-tone')).toBe('neutral')
    expect(running.summary.textContent).toBe('运行中 · v0.2.4')
    expect(running.section.querySelector('[data-helper-install-action]')!.hidden).toBe(true)
  })

  it('disables the header install shortcut for an invalid custom Helper path', () => {
    resetPanelCollapsibleState()
    resetItemsSlotState()
    const invalid = makeState({
      degraded: true,
      settings: { ...makeSettings(), helperBinaryPath: '/missing/helper' },
      helper: makeHelper({
        supported: true,
        phase: 'error',
        running: false,
        source: 'custom',
        customPath: '/missing/helper',
        binaryPath: '/missing/helper',
        lastError: {
          code: 'custom_path_missing',
          title: '未找到自定义 Helper',
          message: 'not found',
          unsignedGuidance: false,
          at: 1_700_000_000_000
        },
        summary: '错误'
      })
    })
    mountPanel(invalid)
    const action = sectionState('helper').section.querySelector('[data-helper-install-action]')!
    expect(action.hidden).toBe(false)
    expect((action as unknown as { disabled?: boolean }).disabled).toBe(true)
    const bodyDownload = fakeDoc.querySelector('#helper-card [data-action="helper-download"]')
    expect(bodyDownload?.getAttribute('disabled')).not.toBeNull()
  })

  it('focus-helper expands first then scrolls smooth, respects reduced motion, and no-ops without target DOM', () => {
    const state = makeState()
    mountPanel(state)
    const helperCard = fakeDoc.getElementById('helper-card')!
    expect(sectionState('helper').expanded).toBe(false)

    focusHelperSection()
    expect(sectionState('helper').expanded).toBe(true)
    expect(sectionState('helper').body.hidden).toBe(false)
    expect(helperCard.scrollCalls).toEqual([{ behavior: 'smooth', block: 'start' }])

    // Already expanded: scroll again without rewriting persisted prefs.
    const writesBefore = storageMock.setItem.mock.calls.length
    focusHelperSection()
    expect(storageMock.setItem.mock.calls.length).toBe(writesBefore)
    expect(helperCard.scrollCalls).toHaveLength(2)

    togglePanelSection('helper')
    expect(sectionState('helper').expanded).toBe(false)
    reducedMotion = true
    focusHelperSection()
    expect(sectionState('helper').expanded).toBe(true)
    expect(helperCard.scrollCalls.at(-1)).toEqual({ behavior: 'auto', block: 'start' })

    // Missing helper DOM (loading/fatal screen) never throws.
    fakeDoc.root.replaceChildren()
    expect(() => focusHelperSection()).not.toThrow()
  })
})

describe('6. finished subgroup defaults, unread edge and keyed DOM preservation', () => {
  it('defaults collapsed without unread, expanded with unread and auto-opens once on new unread edge', () => {
    const readOnly = makeState({ items: [makeItem('d1', 'done', false)] })
    mountPanel(readOnly)
    const fd = finishedDom()
    expect(fd.toggle.getAttribute('aria-expanded')).toBe('false')
    expect(fd.body.hidden).toBe(true)
    expect(fd.badge.hidden).toBe(true)
    expect(panelItemGroups(readOnly).find((g) => g.key === 'finished')!.items).toHaveLength(1)

    // Manual expand -> push with unchanged unread keeps expanded.
    handleCollapsibleClick(fd.toggle as unknown as HTMLElement)
    expect(finishedDom().body.hidden).toBe(false)
    pushState(readOnly)
    expect(finishedDom().body.hidden).toBe(false)

    // Manual collapse while no new unread -> unchanged unread push does not reopen.
    handleCollapsibleClick(finishedDom().toggle as unknown as HTMLElement)
    expect(finishedDom().body.hidden).toBe(true)
    pushState({ ...readOnly, generatedAt: readOnly.generatedAt + 5000 })
    expect(finishedDom().body.hidden).toBe(true)

    // New unread arrives -> auto-expand once.
    const withUnread = makeState({
      items: [makeItem('d1', 'done', false), makeItem('d2', 'done', true)]
    })
    pushState(withUnread)
    expect(finishedDom().body.hidden).toBe(false)
    expect(finishedDom().toggle.getAttribute('aria-expanded')).toBe('true')
    expect(finishedDom().badge.hidden).toBe(false)
    expect(finishedDom().badge.textContent).toContain('1')

    // Subsequent same-unread pushes respect manual collapse again.
    handleCollapsibleClick(finishedDom().toggle as unknown as HTMLElement)
    pushState({ ...withUnread, generatedAt: withUnread.generatedAt + 1000 })
    expect(finishedDom().body.hidden).toBe(true)
    expect(itemsSlotSnapshotState().snapshots.map((s) => s.id).sort()).toEqual(['d1', 'd2'])
  })

  it('defaults finished open with unread and keeps row/avatar DOM identity across cross-group moves', () => {
    const initialItems = [
      makeItem('move-me', 'working', false),
      makeItem('fin-1', 'done', true)
    ]
    const initial = makeState({ items: initialItems })
    mountPanel(initial)
    expect(finishedDom().body.hidden).toBe(false)

    const rowBefore = fakeDoc.querySelector('[data-item-id="move-me"]')!;
    const finishedRowBefore = fakeDoc.querySelector('[data-item-id="fin-1"]')!

    const moved = makeState({
      items: [
        makeItem('move-me', 'done', true),
        makeItem('fin-1', 'done', true),
        makeItem('blocked-1', 'blocked', false)
      ]
    })
    pushState(moved)

    const rowAfter = fakeDoc.querySelector('[data-item-id="move-me"]')!
    expect(rowAfter).toBe(rowBefore)
    expect(fakeDoc.querySelector('[data-item-id="fin-1"]')).toBe(finishedRowBefore)
    // Moved row now lives inside the finished .group-body wrapper, keeping group order.
    expect(rowAfter.parentNode!.tagName).toBe('div')
    expect(rowAfter.parentNode!.classList.contains('group-body')).toBe(true)
    const groupKeys = fakeDoc
      .querySelectorAll('.group[data-group]')
      .map((el) => el.getAttribute('data-group'))
    expect(groupKeys).toEqual(['attention', 'finished'])
    // Snapshot records stay intact and match rendered rows.
    expect(itemsSlotSnapshotState().snapshots).toHaveLength(3)
  })
})

describe('7-8. four-language summaries/aria labels and XSS safety', () => {
  it('updates localized summaries and aria-labels in en, ko and ja without raw key fallbacks', () => {
    const state = makeState()
    mountPanel(state)
    for (const lang of ['en', 'ko', 'ja'] as const) {
      const localized = makeState(
        {
          settings: { ...state.settings, language: lang },
          items: [makeItem('w1', 'blocked')]
        },
        lang
      )
      pushState(localized)
      const ov = sectionState('overview')
      const expectedSummary = t(lang, 'section.overviewSummary', { total: 1, needsYou: 1 })
      expect(ov.summary.textContent).toBe(expectedSummary)
      expect(ov.toggle.getAttribute('aria-label')).toBe(
        t(lang, 'section.toggleAriaLabel', {
          action: t(lang, 'section.collapse'),
          label: t(lang, 'items.title')
        })
      )
      expect(ov.summary.textContent).not.toContain('{')
      expect(ov.toggle.getAttribute('aria-label')).not.toContain('section.')
    }
  })

  it('syncs outer .section-title text across zh-CN to en, ko and ja without expanding collapsed sections', () => {
    const state = makeState({}, 'zh-CN')
    mountPanel(state)
    const initialTitles = {
      overview: sectionState('overview').section.querySelector('.section-title')!.textContent,
      settings: sectionState('settings').section.querySelector('.section-title')!.textContent,
      helper: sectionState('helper').section.querySelector('.section-title')!.textContent
    }
    expect(initialTitles).toEqual({
      overview: t('zh-CN', 'items.title'),
      settings: t('zh-CN', 'settings.title'),
      helper: t('zh-CN', 'helper.title')
    })

    // Collapse overview manually and leave settings expanded; helper starts collapsed.
    togglePanelSection('overview')
    expect(sectionState('overview').hidden).toBe(true)

    for (const lang of ['en', 'ko', 'ja'] as const) {
      const localized = makeState({ settings: { ...state.settings, language: lang } }, lang)
      pushState(localized)
      expect(sectionState('overview').section.querySelector('.section-title')!.textContent).toBe(
        t(lang, 'items.title')
      )
      expect(sectionState('settings').section.querySelector('.section-title')!.textContent).toBe(
        t(lang, 'settings.title')
      )
      expect(sectionState('helper').section.querySelector('.section-title')!.textContent).toBe(
        t(lang, 'helper.title')
      )
      expect(sectionState('overview').section.querySelector('.section-title')!.textContent).not.toBe(
        initialTitles.overview
      )
      expect(sectionState('overview').expanded).toBe(false)
      expect(sectionState('overview').hidden).toBe(true)
      expect(sectionState('helper').expanded).toBe(false)
      expect(sectionState('helper').hidden).toBe(true)
      expect(sectionState('settings').expanded).toBe(true)
      expect(sectionState('settings').hidden).toBe(false)
    }
  })

  it('escapes XSS in titles, helper summary/version/error and aria attributes without injecting tags', () => {
    const payload = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>'
    const evilItem = makeItem(`xss-${payload}`, 'done', true)
    evilItem.title = payload
    const evilState = makeState({
      items: [evilItem],
      settings: { ...makeSettings(), helperBinaryPath: `"/tmp/${payload}` },
      helper: makeHelper({
        summary: payload,
        helperVersion: `" onmouseover="${payload}`,
        lastError: {
          code: 'BAD',
          title: payload,
          message: payload,
          unsignedGuidance: false,
          at: 1
        }
      })
    })
    mountPanel(evilState)
    pushState(evilState)

    expect(fakeDoc.querySelectorAll('script')).toHaveLength(0)
    expect(fakeDoc.querySelectorAll('img')).toHaveLength(0)
    for (const el of fakeDoc.root.querySelectorAll('*') as unknown as FakeElement[]) {
      for (const attr of el.attributes) {
        expect(attr.name.startsWith('on')).toBe(false)
      }
    }
    // Dynamic summary written via textContent stays plain text, not parsed markup.
    const summaryEl = sectionState('helper').summary
    expect(summaryEl.textContent).toContain('<img src=x')
    expect(summaryEl.children).toHaveLength(0)
    expect(serializedPanelContainsUnescapedMarkup()).toBe(false)
  })
})

function serializedPanelContainsUnescapedMarkup(): boolean {
  const html = fakeDoc.root.innerHTML
  // Every angle bracket originating from payload must be serialized as text, not tags.
  const parserTree = parseHtml(html)
  const visit = (node: DomNode): boolean => {
    if (node.tag === 'script') return true
    if (node.attrs && Object.keys(node.attrs).some((key) => key.startsWith('on'))) return true
    return node.children.some(visit)
  }
  return visit(parserTree)
}

describe('terminal Agent reference group (Issue #45)', () => {
  it('keeps agent rows in a collapsed-by-default group and toggles it open without touching Bot groups', () => {
    const agent: IslandItemView = {
      ...makeItem('agent-1', 'working'),
      kind: 'agent',
      source: 'terminal',
      botName: undefined,
      target: { type: 'terminal', terminalId: 'term-agent-1' }
    }
    const state = makeState({
      items: [makeItem('bot-1', 'working'), agent]
    })
    mountPanel(state)
    const group = fakeDoc.querySelector('.group[data-group="agents"]')!
    expect(group).not.toBeNull()
    const toggle = group.querySelector('[data-group-toggle="agents"]')!
    const body = group.querySelector('.group-body')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(body.hidden).toBe(true)
    expect(group.querySelector('[data-item-id="agent-1"]')).not.toBeNull()
    expect(fakeDoc.querySelector('.group[data-group="working"] [data-item-id="bot-1"]')).not.toBeNull()
    expect(group.querySelector('[data-item-id="bot-1"]')).toBeNull()
    expect(itemsSlotSnapshotState().snapshots.map((row) => [row.id, row.group])).toEqual([
      ['bot-1', 'working'],
      ['agent-1', 'agents']
    ])

    handleCollapsibleClick(toggle as unknown as HTMLElement)
    expect(fakeDoc.querySelector('.group[data-group="agents"] .group-body')!.hidden).toBe(false)
    expect(
      fakeDoc.querySelector('.group[data-group="agents"] [data-group-toggle="agents"]')!.getAttribute('aria-expanded')
    ).toBe('true')
    // A later state push keeps the user's expanded preference.
    pushState({ ...state, generatedAt: state.generatedAt + 1000 })
    expect(fakeDoc.querySelector('.group[data-group="agents"] .group-body')!.hidden).toBe(false)
  })
})

describe('advanced helper path sub-section auto-open behavior', () => {
  it('auto-opens when a custom path is configured or custom path errors, and toggles locally', () => {
    const clean = makeState()
    mountPanel(clean)
    const pathBody = fakeDoc.getElementById('helper-path-body')!
    const pathToggle = fakeDoc.querySelector('[data-path-toggle]')!
    expect(pathBody.hidden).toBe(true)

    handleCollapsibleClick(pathToggle as unknown as HTMLElement)
    expect(fakeDoc.getElementById('helper-path-body')!.hidden).toBe(false)

    const withPath = makeState()
    withPath.settings = { ...withPath.settings, helperBinaryPath: '/opt/local/helper' }
    pushState(withPath)
    expect(fakeDoc.getElementById('helper-path-body')!.hidden).toBe(false)
    expect(fakeDoc.getElementById('helper-path-input')!.getAttribute('value')).toBe('/opt/local/helper')
  })

  it('does not auto-open custom path form on cache-miss ENOENT, but does on custom-path errors', () => {
    const cacheMiss = makeState({
      helper: makeHelper({
        phase: 'error',
        running: false,
        source: 'cache',
        lastError: { code: 'ENOENT', title: '缺失', message: 'cache missing', unsignedGuidance: false, at: 1 }
      })
    })
    mountPanel(cacheMiss)
    pushState(cacheMiss)
    expect(fakeDoc.getElementById('helper-path-body')!.hidden).toBe(true)

    const customError = makeState()
    customError.settings = { ...customError.settings, helperBinaryPath: '/missing/custom-helper' }
    customError.helper = makeHelper({
      phase: 'error',
      running: false,
      source: 'custom',
      customPath: '/missing/custom-helper',
      lastError: {
        code: 'ENOENT',
        title: '缺失',
        message: 'custom missing',
        unsignedGuidance: false,
        at: 1
      }
    })
    pushState(customError)
    expect(fakeDoc.getElementById('helper-path-body')!.hidden).toBe(false)
  })
})

describe('single-title cards and incremental items meta bar reconciliation', () => {
  it('mounts settings and helper cards without inner card-header and keeps meta bar in sync without losing rows', () => {
    const initial = makeState({
      items: [makeItem('w1', 'working'), makeItem('d1', 'done', false)]
    })
    initial.botMonitor = { ...initial.botMonitor, enabled: false }
    mountPanel(initial)
    expect(fakeDoc.getElementById('settings-card')!.querySelector('.card-header')).toBeNull()
    expect(fakeDoc.getElementById('helper-card')!.querySelector('.card-header')).toBeNull()
    expect(fakeDoc.getElementById('remote-card')!.querySelector('.card-header')).not.toBeNull()
    expect(fakeDoc.getElementById('items-card')!.querySelector('.items-meta-bar')).toBeNull()

    const rowBefore = fakeDoc.querySelector('[data-item-id="w1"]')!
    const pushWithItems = (state: IslandStateView) => {
      const html = renderPanelSections(state)['slot-items']
      syncItemsSlot(fakeDoc.getElementById('slot-items')! as unknown as HTMLElement, state, html)
    }

    // New unread finished item -> meta bar and dismiss-all button appear via incremental sync.
    const unreadState = makeState({
      items: [makeItem('w1', 'working'), makeItem('d1', 'done', true)]
    })
    unreadState.botMonitor = { ...unreadState.botMonitor, enabled: false }
    pushWithItems(unreadState)
    const metaBar = fakeDoc.getElementById('items-card')!.querySelector('.items-meta-bar')!
    expect(metaBar).not.toBeNull()
    expect(metaBar.querySelector('[data-action="dismiss-all"]')).not.toBeNull()
    expect(metaBar.querySelector('.card-subtitle')).toBeNull()
    expect(fakeDoc.querySelector('[data-item-id="w1"]')).toBe(rowBefore)

    // Bot monitor enabled without unread -> note stays while dismiss-all button is removed in place.
    const botOnly = makeState({
      items: [makeItem('w1', 'working'), makeItem('d1', 'done', false)]
    })
    botOnly.botMonitor = { ...botOnly.botMonitor, enabled: true }
    pushWithItems(botOnly)
    const barAfter = fakeDoc.getElementById('items-card')!.querySelector('.items-meta-bar')!
    expect(barAfter).toBe(metaBar)
    expect(barAfter.querySelector('.card-subtitle')!.textContent).toBe('含 Orca Bot')
    expect(barAfter.querySelector('[data-action="dismiss-all"]')).toBeNull()
    expect(fakeDoc.querySelector('[data-item-id="w1"]')).toBe(rowBefore)

    // Both disabled + read -> meta bar removed cleanly without touching item rows.
    pushWithItems(unreadState.items.length ? { ...botOnly, botMonitor: { ...botOnly.botMonitor, enabled: false } } : botOnly)
    expect(fakeDoc.getElementById('items-card')!.querySelector('.items-meta-bar')).toBeNull()
    expect(fakeDoc.querySelector('[data-item-id="w1"]')).toBe(rowBefore)
  })
})
