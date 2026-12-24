// Shared fakes for unit tests. Nothing here touches a real Orca install, the
// network, or the user's real helper/cache directories.

import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import type { HostClient } from '../../src/agent-tracker'
import type {
  SpawnImpl,
  SpawnedProcess,
  SpawnedReadable,
  SpawnedWritable,
  FetchLike,
  FetchResponseLike
} from '../../src/helper-manager'

export interface HostCall {
  method: string
  params: unknown
}

export class MockHost {
  readonly calls: HostCall[] = []
  readonly methods = new Map<string, (params: unknown) => unknown | Promise<unknown>>()

  on(method: string, handler: (params: unknown) => unknown | Promise<unknown>): this {
    this.methods.set(method, handler)
    return this
  }

  has(method: string): boolean {
    return this.methods.has(method)
  }

  async call(method: string, params?: unknown): Promise<unknown> {
    this.calls.push({ method, params })
    const handler = this.methods.get(method)
    if (!handler) {
      const error = new Error(`host method not available: ${method}`) as Error & { code: string }
      error.code = 'unknown_method'
      throw error
    }
    return await handler(params)
  }

  callsOf(method: string): unknown[] {
    return this.calls.filter((call) => call.method === method).map((call) => call.params)
  }

  client(): HostClient {
    return {
      has: (method) => this.has(method),
      call: async <T>(method: string, params?: unknown) => (await this.call(method, params)) as T
    }
  }
}

export interface MockOrcaOptions {
  settings?: Record<string, JsonValue>
  storage?: Record<string, JsonValue>
  grantedCapabilities?: string[]
}

export interface MockOrca {
  orca: OrcaWorkerApi
  host: MockHost
  logs: string[]
  posts: { event: string; payload: unknown }[]
  commands: Map<string, (args: unknown, context: unknown) => unknown>
  eventHandlers: Map<string, ((payload: unknown) => unknown)[]>
  panelHandlers: Map<string, (input: unknown, context: unknown) => unknown>
  settingsStore: Record<string, JsonValue>
  storageStore: Record<string, JsonValue>
  permissionCalls: { key: string; value: JsonValue }[]
  emit(event: string, payload: unknown): Promise<void>
  request(name: string, input?: unknown): Promise<unknown>
  runCommand(id: string, args?: unknown): Promise<unknown>
  triggerSettingsChange(key: string): Promise<void>
}

export function createMockOrca(options: MockOrcaOptions = {}): MockOrca {
  const host = new MockHost()
  const logs: string[] = []
  const posts: { event: string; payload: unknown }[] = []
  const commands = new Map<string, (args: unknown, context: unknown) => unknown>()
  const eventHandlers = new Map<string, ((payload: unknown) => unknown)[]>()
  const panelHandlers = new Map<string, (input: unknown, context: unknown) => unknown>()
  const settingsStore: Record<string, JsonValue> = { ...(options.settings ?? {}) }
  const storageStore: Record<string, JsonValue> = { ...(options.storage ?? {}) }
  const settingsListeners = new Set<(change: { key: string }) => void>()
  const storageListeners = new Set<(change: { key: string }) => void>()
  const permissionCalls: { key: string; value: JsonValue }[] = []

  host
    .on('settings.get', () => ({ settings: { ...settingsStore } }))
    .on('notifications.show', () => ({ delivered: true }))

  const makeDisposable = (dispose: () => void) => ({ dispose })

  const orca = {
    api: { major: 1, minor: 10 },
    commands: {
      register(id: string, handler: (args: unknown, context: unknown) => unknown) {
        commands.set(id, handler)
        return makeDisposable(() => commands.delete(id))
      }
    },
    events: {
      on(event: string, handler: (payload: unknown) => unknown) {
        const list = eventHandlers.get(event) ?? []
        list.push(handler)
        eventHandlers.set(event, list)
        return makeDisposable(() => {
          const current = eventHandlers.get(event)
          if (current) eventHandlers.set(event, current.filter((h) => h !== handler))
        })
      }
    },
    hooks: { on: () => makeDisposable(() => {}) },
    host: {
      has: (method: string) => host.has(method),
      call: (method: string, params?: unknown) => host.call(method, params)
    },
    panels: {
      handle(name: string, handler: (input: unknown, context: unknown) => unknown) {
        panelHandlers.set(name, handler)
        return makeDisposable(() => panelHandlers.delete(name))
      },
      post(event: string, payload: unknown) {
        posts.push({ event, payload })
      }
    },
    storage: {
      get: async (key: string) => (key in storageStore ? storageStore[key] : null),
      set: async (key: string, value: JsonValue) => {
        storageStore[key] = value
        for (const listener of storageListeners) listener({ key })
      },
      delete: async (key: string) => {
        delete storageStore[key]
        for (const listener of storageListeners) listener({ key })
      },
      keys: async () => Object.keys(storageStore),
      onDidChange: (listener: (change: { key: string }) => void) => {
        storageListeners.add(listener)
        return makeDisposable(() => storageListeners.delete(listener))
      }
    },
    settings: {
      get: async (key?: string) => (key === undefined ? { ...settingsStore } : settingsStore[key]),
      set: async (key: string, value: JsonValue) => {
        permissionCalls.push({ key, value })
        settingsStore[key] = value
        for (const listener of settingsListeners) listener({ key })
      },
      onDidChange: (listener: (change: { key: string }) => void) => {
        settingsListeners.add(listener)
        return makeDisposable(() => settingsListeners.delete(listener))
      }
    },
    secrets: {} as never,
    grantedCapabilities: options.grantedCapabilities ?? [],
    log: (message: string) => {
      logs.push(message)
    }
  } as unknown as OrcaWorkerApi

  const context = {
    panel: { id: 'test-panel', surface: 'panel', contributionId: 'console' },
    signal: new AbortController().signal
  }

  return {
    orca,
    host,
    logs,
    posts,
    commands,
    eventHandlers,
    panelHandlers,
    settingsStore,
    storageStore,
    permissionCalls,
    async emit(event, payload) {
      const list = eventHandlers.get(event) ?? []
      for (const handler of list) {
        await handler(payload)
      }
    },
    async request(name, input) {
      const handler = panelHandlers.get(name)
      if (!handler) {
        const error = new Error(`unknown request: ${name}`) as Error & { code: string }
        error.code = 'unknown_method'
        throw error
      }
      return await handler(input, context)
    },
    async runCommand(id, args) {
      const handler = commands.get(id)
      if (!handler) throw new Error(`missing command: ${id}`)
      return await handler(args, { signal: new AbortController().signal })
    },
    async triggerSettingsChange(key) {
      for (const listener of settingsListeners) listener({ key })
    }
  }
}

/** A fake child process for HelperManager spawn tests. */
export class FakeChild extends EventTarget {
  readonly stdout = new EventTarget()
  readonly stderr = new EventTarget()
  readonly pid = 4242
  readonly stdinChunks: string[] = []
  stdinEnded = false
  autoExitOnStdinEnd = true
  autoExitOnKill = true
  exitedFlag = false
  readonly kills: (string | number | undefined)[] = []
  readonly stdin: SpawnedWritable
  readonly stdoutStream: SpawnedReadable
  readonly stderrStream: SpawnedReadable

  constructor() {
    super()
    this.stdin = {
      write: (chunk: string) => {
        this.stdinChunks.push(chunk)
        return true
      },
      end: () => {
        if (this.stdinEnded) return
        this.stdinEnded = true
        if (this.autoExitOnStdinEnd) {
          queueMicrotask(() => this.exit(0, null))
        }
      },
      on: () => this.stdin
    }
    this.stdoutStream = {
      on: (event: 'data' | 'error', listener: (chunk: Buffer | string) => void) => {
        this.stdout.addEventListener(event, (e) => listener((e as CustomEvent).detail))
        return this.stdout
      }
    } as unknown as SpawnedReadable
    this.stderrStream = {
      on: (event: 'data' | 'error', listener: (chunk: Buffer | string) => void) => {
        this.stderr.addEventListener(event, (e) => listener((e as CustomEvent).detail))
        return this.stderr
      }
    } as unknown as SpawnedReadable
  }

  on(event: string, listener: (...args: unknown[]) => void): this {
    if (event === 'data') {
      // Route stream-style listeners registered directly on the process too.
      this.addEventListener(event, (e) => listener((e as CustomEvent).detail))
      return this
    }
    // Process events (`exit`, `error`) deliver their arguments(positionally) like Node's ChildProcess.
    super.addEventListener(event, (e) => listener(...((e as CustomEvent).detail as unknown[])))
    return this
  }

  emitProcessEvent(type: 'exit' | 'error', ...args: unknown[]): void {
    this.dispatchEvent(new CustomEvent(type, { detail: args }))
  }

  emitStdout(text: string | Buffer): void {
    const chunk = typeof text === 'string' ? Buffer.from(text, 'utf8') : text
    this.stdout.dispatchEvent(new CustomEvent('data', { detail: chunk }))
  }

  emitStderr(text: string): void {
    this.stderr.dispatchEvent(new CustomEvent('data', { detail: Buffer.from(text, 'utf8') }))
  }

  sendReady(platform = 'win32-x64', helperVersion = '0.1.0'): void {
    this.emitStdout(`${JSON.stringify({ type: 'ready', protocol: 1, helperVersion, platform })}\n`)
  }

  exit(code: number | null = 0, signal: string | null = null): void {
    if (this.exitedFlag) return
    this.exitedFlag = true
    this.emitProcessEvent('exit', code, signal)
  }

  kill(signal?: string | number): boolean {
    this.kills.push(signal)
    if (this.autoExitOnKill) {
      const sig = typeof signal === 'string' ? signal : 'SIGTERM'
      queueMicrotask(() => this.exit(null, sig))
    }
    return true
  }

  asProcess(): SpawnedProcess {
    return {
      pid: this.pid,
      stdin: this.stdin,
      stdout: this.stdoutStream,
      stderr: this.stderrStream,
      on: (event: string, listener: (...args: never[]) => void) => {
        this.on(event, listener as unknown as (...args: unknown[]) => void)
        return this
      },
      kill: (signal?: NodeJS.Signals | number) => this.kill(signal)
    } as unknown as SpawnedProcess
  }
}

export interface SpawnRecord {
  command: string
  args: string[]
  options: unknown
  child: FakeChild
}

export function createFakeSpawn(
  configure?: (child: FakeChild, index: number) => void
): { spawn: SpawnImpl; records: SpawnRecord[] } {
  const records: SpawnRecord[] = []
  const spawn: SpawnImpl = (command, args, options) => {
    const child = new FakeChild()
    const record: SpawnRecord = { command, args, options, child }
    records.push(record)
    const index = records.length - 1
    queueMicrotask(() => configure?.(child, index))
    return child.asProcess()
  }
  return { spawn, records }
}

export function createFakeFetch(
  handler: (url: string, init?: FetchInit) => FetchResponseLike | Promise<FetchResponseLike>
): { fetch: FetchLike; urls: string[]; inits: FetchInit[] } {
  const urls: string[] = []
  const inits: FetchInit[] = []
  const fetch: FetchLike = async (url, init) => {
    urls.push(url)
    inits.push(init ?? {})
    return await handler(url, init)
  }
  return { fetch, urls, inits }
}

type FetchInit = { signal?: AbortSignal; redirect?: 'manual' | 'follow' }

export function makeResponse(
  bytes: Uint8Array,
  options: {
    ok?: boolean
    status?: number
    contentLength?: string | null
    location?: string | null
    body?: FetchResponseLike['body']
  } = {}
): FetchResponseLike {
  const buffer = Buffer.from(bytes)
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    headers: {
      get: (name: string) => {
        const key = name.toLowerCase()
        if (key === 'content-length') {
          return options.contentLength === undefined ? String(buffer.length) : options.contentLength
        }
        if (key === 'location') return options.location ?? null
        return null
      }
    },
    ...(options.body !== undefined ? { body: options.body } : {}),
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
  }
}

/** Waits until `predicate` is true or the timeout elapses (for async lifecycle tests). */
export async function waitFor(predicate: () => boolean, timeoutMs = 2000, stepMs = 5): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, stepMs))
  }
}
