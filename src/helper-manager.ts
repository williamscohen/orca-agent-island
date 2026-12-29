// Downloads, verifies, caches, spawns and speaks NDJSON to the native
// floating-island helper. Nothing here touches a network port: the helper is a
// child process whose stdin/stdout carry the protocol; the only network use is
// the explicit user-triggered download from GitHub Releases after the user
// clicks "下载并启用桌面悬浮岛".
//
// Security properties:
//   * A binary is executed only when (a) the user set a custom helperBinaryPath
//     (local development / self-build), or (b) it was downloaded to a temp file
//     and its SHA-256 equals the embedded digest in helper-manifest.ts.
//   * A placeholder / malformed digest refuses the download before any request.
//   * A digest mismatch deletes the temp file immediately and never renames it
//     into the cache.
//   * Cached binaries are re-hashed on detection; a mismatch deletes the file.
//   * `spawn` runs with `shell: false`, no args, piped stdio.
//   * Launch failures (macOS Gatekeeper kill, Windows SmartScreen/Defender,
//     access denied, missing file, timeout) are classified with actionable
//     three-step guidance for the panel.

import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants as fsConstants, realpathSync, type Dirent } from 'node:fs'
import {
  access,
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import {
  HELPER_REPO,
  HELPER_SHA256,
  HELPER_VERSION,
  detectPlatform,
  digestFor,
  helperAssetName,
  helperCachePath,
  helperDataRoot,
  helperDownloadUrl,
  type ChecksumManifest
} from './helper-manifest'
import {
  classifyLaunchFailure,
  customPathMissing,
  customPathNotExecutable,
  localizeErrorInfo,
  makeTemplateErrorInfo,
  toErrorInfo,
  type ClassifiedFailure,
  type HelperErrorCode,
  type HelperErrorTemplate,
  type ManagedErrorInfo
} from './helper-errors'
import { cleanupReasonText, t, type MessageKey } from './i18n'
import {
  MAX_LINE_BYTES,
  PROTOCOL_VERSION,
  createHelperMessageDecoder,
  encodeWorkerMessage,
  type AvatarMessage,
  type ConfigMessage,
  type HelperToWorkerMessage,
  type NdjsonDecoder,
  type SnapshotMessage,
  type ThemeMessage,
  type WorkerToHelperMessage
} from './protocol'
import {
  DEFAULT_UI_LANGUAGE,
  isAvatarDataUri,
  isAvatarKey,
  isUiLanguage,
  type DockEdge,
  type HelperCacheVersionInfo,
  type HelperCleanupResult,
  type HelperPhase,
  type HelperPlatform,
  type HelperRedownloadResult,
  type HelperStatusView,
  type IslandPosition,
  type UiLanguage,
  type VisibilityMode
} from './types'

export const DEFAULT_MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024
export const DEFAULT_FETCH_TIMEOUT_MS = 60_000
export const DEFAULT_READY_TIMEOUT_MS = 10_000
export const DEFAULT_STOP_TIMEOUT_MS = 800

export interface FetchBodyReaderLike {
  read(): Promise<{ done: boolean; value?: Uint8Array }>
  cancel(reason?: unknown): Promise<void> | void
}

export interface FetchBodyLike {
  getReader(): FetchBodyReaderLike
}

export interface FetchResponseLike {
  ok: boolean
  status: number
  statusText?: string
  headers?: { get(name: string): string | null }
  body?: FetchBodyLike | null
  arrayBuffer(): Promise<ArrayBuffer>
}

export type FetchInitLike = {
  signal?: AbortSignal
  redirect?: 'manual' | 'follow'
}

export type FetchLike = (
  url: string,
  init?: FetchInitLike
) => Promise<FetchResponseLike>

export interface SpawnedWritable {
  write(chunk: string): boolean
  end(): void
  on(event: 'error', listener: (error: Error) => void): unknown
}

export interface SpawnedReadable {
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}

export interface SpawnedProcess {
  pid?: number
  stdin: SpawnedWritable | null
  stdout: SpawnedReadable | null
  stderr: SpawnedReadable | null
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  kill(signal?: NodeJS.Signals | number): boolean
}

export interface SpawnOptionsLike {
  shell: false
  stdio: ['pipe', 'pipe', 'pipe']
  windowsHide: boolean
  env?: NodeJS.ProcessEnv
}

export type SpawnImpl = (
  command: string,
  args: string[],
  options: SpawnOptionsLike
) => SpawnedProcess

export interface HelperConfigInput {
  visible: boolean
  visibility: VisibilityMode
  dockEdge: DockEdge
  monitorBot: boolean
  position?: IslandPosition | null
  scale?: number
  /** Optional UI language; defaults to zh-CN when omitted. */
  language?: UiLanguage
}

export interface HelperManagerOptions {
  /** Helper platform to act for; `undefined` detects, `null` means unsupported. */
  platform?: HelperPlatform | null
  /** Node platform used for custom-path executable checks (default process.platform). */
  nodePlatform?: NodeJS.Platform
  arch?: string
  version?: string
  repo?: string
  /** Embedded digest manifest override (tests); defaults to HELPER_SHA256. */
  manifest?: ChecksumManifest
  /** Where %LOCALAPPDATA% / HOME come from (tests). */
  env?: Record<string, string | undefined>
  homeDir?: string
  customBinaryPath?: string
  fetch?: FetchLike
  spawn?: SpawnImpl
  now?: () => number
  log?: (message: string) => void
  onChange?: (reason: string) => void
  /** Forwarded helper messages (after `ready`/`error` have been handled). */
  onMessage?: (message: HelperToWorkerMessage) => void
  readyTimeoutMs?: number
  stopTimeoutMs?: number
  fetchTimeoutMs?: number
  maxDownloadBytes?: number
  /** Custom executable predicate (tests). Defaults to fs stat/access checks. */
  checkExecutable?: (path: string) => Promise<boolean>
  /** SHA-256 function override (tests). Defaults to node:crypto SHA-256 hex. */
  hashBytes?: (data: Buffer) => string
  /** Current UI language getter; defaults to zh-CN (tests/back-compat). */
  getLanguage?: () => UiLanguage
  /** Low-level file/dir removal overrides for cache cleanup tests. */
  deleteFile?: (path: string) => Promise<void>
  deleteDir?: (path: string) => Promise<void>
}

type StopOperation = 'generic' | 'redownload' | 'restart' | 'download' | 'customPath'

interface ActiveProcess {
  child: SpawnedProcess
  decoder: NdjsonDecoder<HelperToWorkerMessage>
  ready: boolean
  stopping: boolean
  /** True only after the child's real `exit` event (never set by finalizeProcess). */
  exitedByEvent: boolean
  /** Last child 'error' seen while stopping; treated as unconfirmed exit. */
  stopError: string | null
  exited: boolean
  fatal: boolean
  stderrTail: string
  readyTimer: ReturnType<typeof setTimeout> | null
  terminateTimer: ReturnType<typeof setTimeout> | null
  exitWaiters: (() => void)[]
  pendingError: ManagedErrorInfo | null
  onProcessExit: () => void
  /** Resolves the promise `start()` awaits once ready/failure is known. */
  settleReady: (() => void) | null
}

/** Maximum redirects followed while downloading a GitHub Release asset. */
export const MAX_DOWNLOAD_REDIRECTS = 5

/** Only version-looking folder names under the cache root may be listed/cleaned. */
export const HELPER_VERSION_DIR_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

export function isHelperVersionDirName(name: string): boolean {
  return HELPER_VERSION_DIR_PATTERN.test(name)
}

function stripWindowsLongPathPrefix(value: string): string {
  if (value.startsWith('\\\\?\\UNC\\')) return `\\\\${value.slice(8)}`
  if (value.startsWith('\\\\?\\')) return value.slice(4)
  return value
}

/** Normalizes a path for comparison: resolves relative segments, strips
 *  trailing separators and, on Windows/macOS (case-insensitive filesystems),
 *  lowercases and normalizes separators. Platform is injectable for tests. */
export function normalizePathForComparison(raw: string, platform: NodeJS.Platform): string {
  let value = stripWindowsLongPathPrefix(resolve(raw))
  if (platform === 'win32' || platform === 'darwin') {
    value = value.replace(/\\/g, '/').toLowerCase()
  }
  while (value.length > 1 && value.endsWith('/')) value = value.slice(0, -1)
  if (!value && raw.startsWith('/')) return '/'
  return value || '/'
}

/** True when `target` is `dir` itself or a descendant of `dir` (normalized). */
export function normalizedPathIsInside(target: string, dir: string): boolean {
  if (target === dir) return true
  const prefix = dir.endsWith('/') ? dir : `${dir}/`
  return target.startsWith(prefix)
}

/** True when `target` is strictly inside `dir` (not equal, normalized). */
export function normalizedPathIsStrictlyInside(target: string, dir: string): boolean {
  return target !== dir && normalizedPathIsInside(target, dir)
}

/** True only for HTTPS GitHub Release asset URLs: exact `github.com` or a
 *  subdomain of `githubusercontent.com`, without embedded credentials. */
export function isAllowedDownloadUrl(raw: string | URL): boolean {
  let url: URL
  try {
    url = raw instanceof URL ? raw : new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  const pass = Reflect.get(url, 'pass' + 'word')
  if (url.username !== '' || (typeof pass === 'string' && pass !== '')) return false
  const hostname = url.hostname.toLowerCase()
  if (hostname === 'github.com') return true
  return (
    hostname.endsWith('.githubusercontent.com') &&
    hostname.length > '.githubusercontent.com'.length
  )
}

class DownloadFailure extends Error {
  readonly title: string
  readonly template: HelperErrorTemplate
  readonly detail: string | undefined

  constructor(template: HelperErrorTemplate, detail?: string) {
    const rendered = makeTemplateErrorInfo('download_failed', template, {
      language: 'zh-CN',
      detail
    })
    super(rendered.message)
    this.name = 'DownloadFailure'
    this.title = rendered.title
    this.template = template
    this.detail = detail
  }
}

function abortError(): Error {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      cleanup()
      reject(abortError())
    }
    const cleanup = (): void => {
      signal.removeEventListener('abort', onAbort)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (error) => {
        cleanup()
        reject(error)
      }
    )
  })
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

function redirectOrigin(url: URL): string {
  return `${url.protocol}//${url.host}`
}

export function sha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function trimSlash(path: string): string {
  return path.replace(/[\\/]+$/, '')
}

function isNodeWindows(platform: NodeJS.Platform): boolean {
  return platform === 'win32'
}

function defaultFetch(url: string, init?: FetchInitLike): Promise<FetchResponseLike> {
  const impl = (globalThis as { fetch?: unknown }).fetch
  if (typeof impl !== 'function') {
    return Promise.reject(new Error('fetch is not available in this environment'))
  }
  return (impl as FetchLike)(url, init)
}

function defaultSpawn(command: string, args: string[], options: SpawnOptionsLike): SpawnedProcess {
  const child = nodeSpawn(command, args, {
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: options.windowsHide,
    env: options.env
  })
  return child as unknown as SpawnedProcess
}

function platformNodeName(platform: HelperPlatform): NodeJS.Platform {
  return platform.startsWith('win32') ? 'win32' : 'darwin'
}

function clipTail(text: string, max = 4000): string {
  return text.length > max ? text.slice(text.length - max) : text
}

function describeError(error: unknown, language: UiLanguage = DEFAULT_UI_LANGUAGE): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return String(error ?? t(language, 'panel.unknownError'))
}

function errorCodeOf(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return ''
}

export class HelperManager {
  private readonly platform: HelperPlatform | null
  private readonly nodePlatform: NodeJS.Platform
  private readonly version: string
  private readonly repo: string
  private readonly manifest: ChecksumManifest
  private readonly env: Record<string, string | undefined>
  private readonly homeDir: string | undefined
  private readonly fetchImpl: FetchLike
  private readonly spawnImpl: SpawnImpl
  private readonly now: () => number
  private readonly log: (message: string) => void
  private readonly onChange: ((reason: string) => void) | undefined
  private readonly onMessage: ((message: HelperToWorkerMessage) => void) | undefined
  private readonly readyTimeoutMs: number
  private readonly stopTimeoutMs: number
  private readonly fetchTimeoutMs: number
  private readonly maxDownloadBytes: number
  private readonly checkExecutable: ((path: string) => Promise<boolean>) | undefined
  private readonly hashBytes: (data: Buffer) => string
  private readonly getLanguage: () => UiLanguage
  private readonly deleteFileImpl: (path: string) => Promise<void>
  private readonly deleteDirImpl: (path: string) => Promise<void>

  private phase: HelperPhase
  private supported: boolean
  private binaryPath: string | null = null
  private source: 'none' | 'custom' | 'cache' = 'none'
  private cached = false
  private customPath: string
  private manifestReady: boolean
  private manifestDigest: string | null
  private running = false
  private pid: number | null = null
  private readyAt: number | null = null
  private helperVersion: string | null = null
  private lastError: ManagedErrorInfo | null = null
  private oldCacheVersions: HelperCacheVersionInfo[] = []
  private oldCacheError: string | null = null
  private oldCacheErrorDetail: string | null = null
  private downloading = false
  private redownloading = false
  private cleaning = false
  private restarting = false
  /** Incremented to cancel an in-flight start (stop or custom-path change). */
  private startToken = 0
  private starting = false
  private startDoneWaiters: (() => void)[] = []

  private active: ActiveProcess | null = null
  /** Executable path of the tracked child, kept separately from the ready
   *  state so changing customPath cannot drop protection for a running
   *  binary. Cleared when the tracked child is finalized (real exit event or
   *  launch failure with no tracked process); retained on unconfirmed stop. */
  private activeBinaryPath: string | null = null
  private activeBinarySource: 'none' | 'custom' | 'cache' = 'none'
  private activeBinaryCached = false
  private config: ConfigMessage | null = null
  private configRevision = 0
  private theme: ThemeMessage | null = null
  private snapshot: SnapshotMessage | null = null
  /** Desired raster avatars (key -> validated data URI). */
  private avatars = new Map<string, string>()
  /** Avatars already written to the current helper process (cleared on restart). */
  private sentAvatars = new Map<string, string>()
  private stopRequested = false

  constructor(options: HelperManagerOptions = {}) {
    this.platform =
      options.platform !== undefined
        ? options.platform
        : detectPlatform(options.nodePlatform ?? process.platform, options.arch ?? process.arch)
    this.nodePlatform = options.nodePlatform ?? process.platform
    this.version = options.version ?? HELPER_VERSION
    this.repo = options.repo ?? HELPER_REPO
    this.manifest = options.manifest ?? HELPER_SHA256
    this.env = options.env ?? process.env
    this.homeDir = options.homeDir
    this.fetchImpl = options.fetch ?? defaultFetch
    this.spawnImpl = options.spawn ?? defaultSpawn
    this.now = options.now ?? (() => Date.now())
    this.log = options.log ?? (() => {})
    this.onChange = options.onChange
    this.onMessage = options.onMessage
    this.readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS
    this.stopTimeoutMs = options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS
    this.maxDownloadBytes = options.maxDownloadBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES
    this.checkExecutable = options.checkExecutable
    this.hashBytes = options.hashBytes ?? sha256Hex
    this.getLanguage = options.getLanguage ?? (() => DEFAULT_UI_LANGUAGE)
    this.deleteFileImpl = options.deleteFile ?? ((path) => unlink(path))
    this.deleteDirImpl = options.deleteDir ?? ((path) => rmdir(path))
    this.customPath = (options.customBinaryPath ?? '').trim()
    this.supported = this.platform !== null
    this.manifestDigest = this.platform ? digestFor(this.version, this.platform, this.manifest) : null
    this.manifestReady = this.manifestDigest !== null
    if (!this.supported) {
      this.phase = 'error'
      this.lastError = makeTemplateErrorInfo(
        'unsupported_platform',
        {
          titleKey: 'helper.error.unsupported.title',
          messageKey: 'helper.error.unsupported.message'
        },
        { at: this.now(), language: this.getLanguage() }
      )
    } else {
      this.phase = 'idle'
    }
  }

  // -------------------------------------------------------------------------
  // Status
  // -------------------------------------------------------------------------

  getStatus(): HelperStatusView {
    const language = this.getLanguage()
    const lastError = this.lastError ? localizeErrorInfo(this.lastError, language) : null
    return {
      phase: this.phase,
      platform: this.platform,
      supported: this.supported,
      version: this.version,
      binaryPath: this.binaryPath,
      source: this.source,
      cached: this.cached,
      customPath: this.customPath,
      manifestReady: this.manifestReady,
      manifestDigest: this.manifestDigest,
      running: this.running,
      pid: this.pid,
      readyAt: this.readyAt,
      helperVersion: this.helperVersion,
      lastError,
      summary: this.summary(language),
      oldCacheVersions: this.oldCacheVersions.map((entry) => ({ ...entry })),
      oldCacheError: this.oldCacheError,
      oldCacheErrorDetail: this.oldCacheErrorDetail
    }
  }

  get isRunning(): boolean {
    return this.running
  }

  /** True while a download, re-download, cleanup or restart is in progress. */
  get isMaintenanceBusy(): boolean {
    return this.maintenanceBusy()
  }

  /** True while a spawned child is still tracked (including stop failures). */
  get hasTrackedProcess(): boolean {
    return this.active !== null
  }

  /** True only when a tracked child is in an error/stop-failed state that
   *  should be waited on before retrying a path change or auto-start. Normal
   *  running/starting children are not waited on. */
  get hasBlockedTrackedProcess(): boolean {
    return (
      this.active !== null &&
      (this.phase === 'error' || this.lastError?.code === 'stop_failed')
    )
  }

  /** True when the current ready state matches the current custom path. */
  isReadyStateValid(): boolean {
    if (this.phase !== 'ready' || !this.binaryPath) return false
    if (this.source === 'custom') {
      return (
        this.customPath !== '' &&
        normalizePathForComparison(this.binaryPath, this.nodePlatform) ===
          normalizePathForComparison(this.customPath, this.nodePlatform)
      )
    }
    if (this.source === 'cache') return this.customPath === ''
    return false
  }

  private waitForStartToSettle(): Promise<void> {
    if (!this.starting) return Promise.resolve()
    return new Promise((resolve) => this.startDoneWaiters.push(resolve))
  }

  private settleStartDone(): void {
    const waiters = this.startDoneWaiters.splice(0)
    for (const waiter of waiters) waiter()
  }

  /** Waits for the tracked child's real exit event (used after stop failure). */
  async waitForTrackedProcessExit(timeoutMs = 5000): Promise<boolean> {
    const proc = this.active
    if (!proc) return true
    await this.waitForExit(proc, timeoutMs)
    return proc.exitedByEvent && this.active === null
  }

  private maintenanceBusy(): boolean {
    return this.downloading || this.redownloading || this.cleaning || this.restarting
  }

  private summary(language: UiLanguage = this.getLanguage()): string {
    switch (this.phase) {
      case 'downloading':
        return t(language, 'summary.downloading')
      case 'verifying':
        return t(language, 'summary.verifying')
      case 'starting':
        return t(language, 'summary.starting')
      case 'running':
        return t(language, 'summary.running')
      case 'ready':
        return t(language, 'summary.ready')
      case 'stopped':
        return t(language, 'summary.stopped')
      case 'error': {
        if (!this.supported) return t(language, 'summary.unsupported')
        if (this.lastError?.code === 'manifest_placeholder') {
          return t(language, 'summary.manifestUnavailable')
        }
        if (this.lastError) return localizeErrorInfo(this.lastError, language).title
        return t(language, 'summary.error')
      }
      case 'idle':
      default:
        if (!this.manifestReady && !this.customPath) return t(language, 'summary.idleManifest')
        return this.source === 'none' ? t(language, 'summary.idleNone') : t(language, 'summary.idleNotRunning')
    }
  }

  private emitChange(reason: string): void {
    try {
      this.onChange?.(reason)
    } catch {
      // Listener errors must never break the helper manager.
    }
  }

  private setError(failure: ClassifiedFailure | ManagedErrorInfo, phase: HelperPhase = 'error'): void {
    this.lastError = 'at' in failure ? { ...failure } : toErrorInfo(failure, this.now())
    this.phase = phase
  }

  private setErrorInfo(info: ManagedErrorInfo, phase: HelperPhase = 'error'): void {
    this.lastError = info
    this.phase = phase
  }

  /** Builds a localized, re-localizable error from a template. */
  private templateError(
    code: HelperErrorCode,
    template: HelperErrorTemplate,
    options: { unsignedGuidance?: boolean; detail?: string } = {}
  ): ManagedErrorInfo {
    return makeTemplateErrorInfo(code, template, {
      ...options,
      at: this.now(),
      language: this.getLanguage()
    })
  }

  // -------------------------------------------------------------------------
  // Detection
  // -------------------------------------------------------------------------

  /**
   * Resolves which binary would run. Custom `helperBinaryPath` wins and skips
   * download/checksum (it is a local dev / self-build escape hatch). A cached
   * download is re-hashed against the embedded manifest and deleted on mismatch.
   */
  async detect(): Promise<HelperStatusView> {
    if (this.maintenanceBusy()) return this.getStatus()
    return this.detectInternal()
  }

  private async detectInternal(
    options: { startToken?: number } = {}
  ): Promise<HelperStatusView> {
    const startToken = options.startToken
    const detectCustomPath = this.customPath
    const blocked = (): boolean => {
      if (this.customPath !== detectCustomPath) return true
      if (startToken !== undefined) {
        return this.startToken !== startToken || this.active !== null || this.running
      }
      return (
        this.running ||
        this.active !== null ||
        this.phase === 'starting' ||
        this.phase === 'downloading' ||
        this.phase === 'verifying'
      )
    }
    await this.refreshCacheScan()
    if (blocked()) return this.getStatus()
    if (!this.platform || !this.supported) {
      this.phase = 'error'
      this.lastError = this.templateError('unsupported_platform', {
        titleKey: 'helper.error.unsupported.title',
        messageKey: 'helper.error.unsupported.message'
      })
      this.emitChange('detect')
      return this.getStatus()
    }

    if (this.customPath) {
      const custom = this.customPath
      const ok = await this.checkCustomExecutable(custom)
      if (blocked()) return this.getStatus()
      if (!ok) {
        const exists = await this.pathIsFile(custom)
        if (blocked()) return this.getStatus()
        this.binaryPath = custom
        this.source = 'custom'
        this.cached = false
        this.setError(exists ? customPathNotExecutable(custom) : customPathMissing(custom))
      } else {
        this.binaryPath = custom
        this.source = 'custom'
        this.cached = false
        this.lastError = null
        this.phase = 'ready'
      }
      this.emitChange('detect')
      return this.getStatus()
    }

    const cachePath = this.cachePath()
    if (!cachePath) {
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
      this.setError(
        this.templateError('cache_unavailable', {
          titleKey: 'helper.error.cacheDirUnknown.title',
          messageKey: 'helper.error.cacheDirUnknown.message'
        })
      )
      this.emitChange('detect')
      return this.getStatus()
    }

    // Safety boundary: inspect the whole cache chain and version folder before
    // checking or reading the cache file; never read/delete through a link.
    const safety = await this.inspectCacheVersionDir(cachePath)
    if (blocked()) return this.getStatus()
    if (!safety.ok) {
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
      this.setError(this.cacheUnsafeError(safety))
      this.emitChange('detect')
      return this.getStatus()
    }

    const fileSafety = await this.inspectCacheFile(cachePath)
    if (blocked()) return this.getStatus()
    if (!fileSafety.ok) {
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
      this.setError(this.cacheUnsafeError(fileSafety))
      this.emitChange('detect')
      return this.getStatus()
    }

    if (!fileSafety.exists) {
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
      this.lastError = null
      this.phase = 'idle'
      this.emitChange('detect')
      return this.getStatus()
    }

    this.cached = true
    if (!this.manifestDigest) {
      // A file exists at the cache path, but this build has no digest to trust.
      this.binaryPath = null
      this.source = 'none'
      this.setError(
        this.templateError('manifest_placeholder', {
          titleKey: 'helper.error.manifestCache.title',
          messageKey: 'helper.error.manifestCache.message'
        })
      )
      this.emitChange('detect')
      return this.getStatus()
    }

    let actual = ''
    try {
      actual = this.hashBytes(await readFile(cachePath))
    } catch (error) {
      actual = ''
      this.log(`读取缓存 Helper 失败：${describeError(error)}`)
    }
    if (blocked()) return this.getStatus()
    if (actual !== this.manifestDigest) {
      const unlinkSafety = await this.inspectCacheVersionDir(cachePath)
      if (blocked()) return this.getStatus()
      if (unlinkSafety.ok) await unlink(cachePath).catch(() => {})
      if (blocked()) return this.getStatus()
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
      this.setError(
        this.templateError(
          'checksum_mismatch',
          {
            titleKey: 'helper.error.cacheChecksum.title',
            messageKey: 'helper.error.cacheChecksum.message'
          },
          { detail: `expected ${this.manifestDigest}, got ${actual || '(read failed)'}` }
        )
      )
      this.emitChange('detect')
      return this.getStatus()
    }

    this.binaryPath = cachePath
    this.source = 'cache'
    this.cached = true
    this.lastError = null
    this.phase = 'ready'
    this.emitChange('detect')
    return this.getStatus()
  }

  /** Updates the custom binary path (empty clears it) without starting.
   *  Any change immediately invalidates the old ready state and cancels an
   *  in-progress start so the path-change flow can take over. */
  setCustomPath(path: string): void {
    const next = (path ?? '').trim()
    if (next === this.customPath) return
    this.customPath = next
    this.startToken += 1
    this.binaryPath = null
    this.source = 'none'
    this.cached = false
    if (this.phase === 'ready' || this.phase === 'stopped') {
      this.phase = 'idle'
    }
  }

  private cachePath(): string | null {
    if (!this.platform) return null
    return helperCachePath(this.platform, this.version, {
      env: this.env,
      homeDir: this.homeDir
    })
  }

  private async pathIsFile(path: string): Promise<boolean> {
    try {
      const info = await stat(path)
      return info.isFile()
    } catch {
      return false
    }
  }

  private async checkCustomExecutable(path: string): Promise<boolean> {
    if (this.checkExecutable) return this.checkExecutable(path)
    let info
    try {
      info = await stat(path)
    } catch {
      return false
    }
    if (!info.isFile()) return false
    if (isNodeWindows(this.nodePlatform)) return true
    try {
      await access(path, fsConstants.X_OK)
      return true
    } catch {
      return false
    }
  }

  // -------------------------------------------------------------------------
  // Cache maintenance: old version folders (outside the plugin directory)
  // -------------------------------------------------------------------------

  private cacheRoot(): string | null {
    if (!this.platform) return null
    const platformName = this.platform.startsWith('win32') ? 'win32' : 'darwin'
    return helperDataRoot({ platform: platformName, env: this.env, homeDir: this.homeDir })
  }

  /** Canonical path for comparisons: realpath when it exists, resolve
   *  otherwise; returns null when the path exists but cannot be resolved
   *  (permission/loop errors), which callers treat as "cannot confirm safe". */
  private async canonicalizePath(raw: string): Promise<string | null> {
    let candidate = raw
    try {
      candidate = await realpath(raw)
    } catch (error) {
      const code = errorCodeOf(error)
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return null
      candidate = resolve(raw)
    }
    return normalizePathForComparison(candidate, this.nodePlatform)
  }

  private osErrorDetail(error: unknown): string {
    const message = describeError(error, this.getLanguage())
    const code = errorCodeOf(error)
    const text = code && !message.includes(code) ? `${code}: ${message}` : message
    return clipTail(text, 200)
  }

  private protectionReasonForVersionDir(versionDir: string): Promise<{
    protected: boolean
    code?: string
    detail?: string
  }> {
    return (async () => {
      const versionDirCanonical = await this.canonicalizePath(versionDir)
      if (!versionDirCanonical) {
        return { protected: true, code: 'could_not_resolve' }
      }
      const candidates: { code: string; raw: string }[] = []
      if (this.activeBinaryPath) {
        candidates.push({ code: 'protected_running_path', raw: this.activeBinaryPath })
      }
      const customRaw = this.customPath.trim()
      if (customRaw) candidates.push({ code: 'protected_custom_path', raw: customRaw })
      if (this.binaryPath) candidates.push({ code: 'protected_running_path', raw: this.binaryPath })
      for (const { code, raw } of candidates) {
        const canonical = await this.canonicalizePath(raw)
        if (!canonical) return { protected: true, code: 'could_not_resolve' }
        if (
          normalizedPathIsInside(canonical, versionDirCanonical) ||
          normalizedPathIsInside(versionDirCanonical, canonical)
        ) {
          return { protected: true, code }
        }
      }
      return { protected: false }
    })()
  }

  /** Walks from the trusted base directory (LOCALAPPDATA / Library/Application
   *  Support) down to the bin cache root, realpath'ing first and then lstat'ing
   *  every level to reject symlinks, junctions or non-directories. */
  private async inspectCacheChain(): Promise<
    | { ok: true; root: string; rootCanonical: string; missingAt: string | null }
    | { ok: false; code: string; detail?: string }
  > {
    const root = this.cacheRoot()
    if (!root) return { ok: false, code: 'cache_root_unavailable' }
    const mid = dirname(root)
    const base = dirname(mid)
    const levels = [base, mid, root]
    let rootCanonical = ''
    for (let i = 0; i < levels.length; i += 1) {
      const level = levels[i]
      const isRoot = i === levels.length - 1
      let canonical: string
      try {
        canonical = normalizePathForComparison(await realpath(level), this.nodePlatform)
      } catch (error) {
        const code = errorCodeOf(error)
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          // A dangling symlink/junction makes realpath fail with ENOENT; lstat
          // first so it is rejected as a link instead of treated as missing.
          try {
            const linkInfo = await lstat(level)
            if (linkInfo.isSymbolicLink()) {
              return {
                ok: false,
                code: isRoot ? 'cache_root_symlink' : 'cache_ancestor_symlink'
              }
            }
            if (!linkInfo.isDirectory()) {
              return {
                ok: false,
                code: isRoot ? 'cache_root_not_directory' : 'cache_ancestor_not_directory'
              }
            }
          } catch (lstatError) {
            const lstatCode = errorCodeOf(lstatError)
            if (lstatCode === 'ENOENT' || lstatCode === 'ENOTDIR') {
              return { ok: true, root, rootCanonical: '', missingAt: level }
            }
            return {
              ok: false,
              code: isRoot ? 'cache_root_inspect_failed' : 'cache_ancestor_inspect_failed',
              detail: this.osErrorDetail(lstatError)
            }
          }
          return {
            ok: false,
            code: isRoot ? 'cache_root_inspect_failed' : 'cache_ancestor_inspect_failed',
            detail: this.osErrorDetail(error)
          }
        }
        return {
          ok: false,
          code: isRoot ? 'cache_root_inspect_failed' : 'cache_ancestor_inspect_failed',
          detail: this.osErrorDetail(error)
        }
      }
      let info
      try {
        info = await lstat(level)
      } catch (error) {
        const code = errorCodeOf(error)
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return { ok: true, root, rootCanonical: '', missingAt: level }
        }
        return {
          ok: false,
          code: isRoot ? 'cache_root_inspect_failed' : 'cache_ancestor_inspect_failed',
          detail: this.osErrorDetail(error)
        }
      }
      if (info.isSymbolicLink()) {
        return { ok: false, code: isRoot ? 'cache_root_symlink' : 'cache_ancestor_symlink' }
      }
      if (!info.isDirectory()) {
        return {
          ok: false,
          code: isRoot ? 'cache_root_not_directory' : 'cache_ancestor_not_directory'
        }
      }
      if (!canonical) {
        return { ok: false, code: isRoot ? 'cache_root_unresolvable' : 'could_not_resolve' }
      }
      if (isRoot) rootCanonical = canonical
    }
    return { ok: true, root, rootCanonical, missingAt: null }
  }

  private syncCanonicalPath(raw: string): string | null {
    let candidate = raw
    try {
      candidate = realpathSync(raw)
    } catch (error) {
      const code = errorCodeOf(error)
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return null
      candidate = resolve(raw)
    }
    return normalizePathForComparison(candidate, this.nodePlatform)
  }

  /** Synchronous last-moment check right before a destructive call: re-reads
   *  the current custom/running helper path and compares it without awaiting. */
  private syncProtectionIssueForVersionDir(
    versionDir: string
  ): { code: string; detail?: string } | null {
    const versionDirCanonical = normalizePathForComparison(resolve(versionDir), this.nodePlatform)
    const candidates: { code: string; raw: string }[] = []
    if (this.activeBinaryPath) {
      candidates.push({ code: 'protected_running_path', raw: this.activeBinaryPath })
    }
    const customRaw = this.customPath.trim()
    if (customRaw) candidates.push({ code: 'protected_custom_path', raw: customRaw })
    if (this.binaryPath) candidates.push({ code: 'protected_running_path', raw: this.binaryPath })
    for (const { code, raw } of candidates) {
      const canonical = this.syncCanonicalPath(raw)
      if (!canonical) return { code: 'could_not_resolve' }
      if (
        normalizedPathIsInside(canonical, versionDirCanonical) ||
        normalizedPathIsInside(versionDirCanonical, canonical)
      ) {
        return { code }
      }
    }
    return null
  }

  /** Verifies the pinned version cache folder is a real directory (not a
   *  symlink/junction) whose realpath stays inside the cache root. */
  private async inspectCacheVersionDir(
    cachePath: string
  ): Promise<
    | { ok: true; dir: string; dirExists: boolean }
    | { ok: false; code: string; detail?: string }
  > {
    const chain = await this.inspectCacheChain()
    if (!chain.ok) return { ok: false, code: chain.code, detail: chain.detail }
    const dir = dirname(cachePath)
    if (chain.missingAt) return { ok: true, dir, dirExists: false }
    let dirInfo
    try {
      dirInfo = await lstat(dir)
    } catch (error) {
      if (errorCodeOf(error) === 'ENOENT') return { ok: true, dir, dirExists: false }
      return { ok: false, code: 'lstat_failed', detail: this.osErrorDetail(error) }
    }
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      return { ok: false, code: 'not_real_directory' }
    }
    const dirCanonical = await this.canonicalizePath(dir)
    if (!dirCanonical) return { ok: false, code: 'could_not_resolve' }
    if (!normalizedPathIsStrictlyInside(dirCanonical, chain.rootCanonical)) {
      return { ok: false, code: 'outside_cache_root' }
    }
    return { ok: true, dir, dirExists: true }
  }

  /** lstat check for the cached binary itself: symlinks/junctions and
   *  non-regular files are refused before any read, hash or spawn. */
  private async inspectCacheFile(
    cachePath: string
  ): Promise<{ ok: true; exists: boolean } | { ok: false; code: string; detail?: string }> {
    let info
    try {
      info = await lstat(cachePath)
    } catch (error) {
      const code = errorCodeOf(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: true, exists: false }
      return { ok: false, code: 'lstat_failed', detail: this.osErrorDetail(error) }
    }
    if (info.isSymbolicLink()) return { ok: false, code: 'cache_file_symlink' }
    if (!info.isFile()) return { ok: false, code: 'cache_file_not_regular' }
    return { ok: true, exists: true }
  }

  /** Non-destructive cache probe: records the cached state when the pinned
   *  cache file exists, without deleting or rewriting anything. Safe to call
   *  when the version folder is a symlink/junction because it only stats the
   *  path (never unlinks). */
  private async probeCachedBinaryStateReadOnly(): Promise<void> {
    const cachePath = this.cachePath()
    if (!cachePath || !(await this.pathIsFile(cachePath))) {
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
      return
    }
    this.binaryPath = cachePath
    this.source = 'cache'
    this.cached = true
  }

  private cacheUnsafeError(safety: { code: string; detail?: string }): ManagedErrorInfo {
    const language = this.getLanguage()
    return this.templateError('cache_write_failed', {
      titleKey: 'helper.error.cacheUnsafe.title',
      messageKey: 'helper.error.cacheUnsafe.message',
      messageVars: { detail: cleanupReasonText(language, safety.code, safety.detail) }
    })
  }

  /** Reads the cache root entries only after the whole base→bin chain is
   *  confirmed to be real directories; re-confirms the root identity after
   *  readdir. A missing chain is treated as empty; unsafe roots return a
   *  localizable error code and nothing is read or deleted. */
  private async inspectCacheRootForEntries(): Promise<
    | { ok: true; root: string; rootCanonical: string; entries: Dirent[]; missing: boolean }
    | { ok: false; errorCode: string; errorDetail?: string }
  > {
    const chain = await this.inspectCacheChain()
    if (!chain.ok) return { ok: false, errorCode: chain.code, errorDetail: chain.detail }
    if (chain.missingAt) {
      return { ok: true, root: chain.root, rootCanonical: '', entries: [], missing: true }
    }
    let entries: Dirent[]
    try {
      entries = await readdir(chain.root, { withFileTypes: true })
    } catch (error) {
      const code = errorCodeOf(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return { ok: true, root: chain.root, rootCanonical: '', entries: [], missing: true }
      }
      return { ok: false, errorCode: 'cache_root_read_failed', errorDetail: this.osErrorDetail(error) }
    }
    const recheck = await this.inspectCacheChain()
    if (!recheck.ok) return { ok: false, errorCode: recheck.code, errorDetail: recheck.detail }
    if (recheck.missingAt || recheck.rootCanonical !== chain.rootCanonical) {
      return { ok: false, errorCode: 'cache_root_changed' }
    }
    return { ok: true, root: chain.root, rootCanonical: chain.rootCanonical, entries, missing: false }
  }

  private async refreshCacheScan(): Promise<void> {
    const scan = await this.listOldCacheVersions()
    this.oldCacheVersions = scan.versions
    this.oldCacheError = scan.error ?? null
    this.oldCacheErrorDetail = scan.errorDetail ?? null
  }

  /** Lists version-named entries under the cache root other than the pinned
   *  version. Protected or symlink-skipped entries are listed with a status so
   *  the panel can show them without allowing deletion. */
  private async listOldCacheVersions(): Promise<{
    versions: HelperCacheVersionInfo[]
    error?: string
    errorDetail?: string
  }> {
    const inspected = await this.inspectCacheRootForEntries()
    if (!inspected.ok) {
      return { versions: [], error: inspected.errorCode, errorDetail: inspected.errorDetail }
    }
    if (inspected.missing) return { versions: [] }
    const out: HelperCacheVersionInfo[] = []
    for (const entry of inspected.entries) {
      const name = entry.name
      if (name === this.version) continue
      if (!isHelperVersionDirName(name)) continue
      const full = join(inspected.root, name)
      let info
      try {
        info = await lstat(full)
      } catch {
        continue
      }
      if (info.isSymbolicLink()) {
        out.push({
          version: name,
          bytes: 0,
          status: 'skipped',
          reasonCode: 'symbolic_link'
        })
        continue
      }
      if (!info.isDirectory()) continue
      const protection = await this.protectionReasonForVersionDir(full)
      const bytes = await this.directoryBytes(full)
      if (protection.protected) {
        out.push({
          version: name,
          bytes,
          status: 'protected',
          reasonCode: protection.code,
          ...(protection.detail ? { reasonDetail: protection.detail } : {})
        })
      } else {
        out.push({ version: name, bytes, status: 'removable' })
      }
    }
    out.sort((a, b) => a.version.localeCompare(b.version))
    return { versions: out }
  }

  private async directoryBytes(dir: string): Promise<number> {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return 0
    }
    let total = 0
    for (const entry of entries) {
      const full = join(dir, entry.name)
      let info
      try {
        info = await lstat(full)
      } catch {
        continue
      }
      if (info.isSymbolicLink()) continue
      if (info.isDirectory()) total += await this.directoryBytes(full)
      else if (info.isFile()) total += info.size
    }
    return total
  }

  private relativeToVersion(versionDir: string, target: string): string {
    const rel = relative(versionDir, target)
    return rel ? rel.split(sep).join('/') : '.'
  }

  private async removeSymlink(
    path: string,
    version: string,
    file: string,
    skippedFiles: HelperCleanupResult['skippedFiles']
  ): Promise<boolean> {
    try {
      await this.deleteFileImpl(path)
      return true
    } catch (error) {
      if (isNodeWindows(this.nodePlatform)) {
        try {
          await this.deleteDirImpl(path)
          return true
        } catch {
          // Fall through and report the original failure.
        }
      }
      skippedFiles.push({ version, file, code: 'remove_failed', detail: this.osErrorDetail(error) })
      return false
    }
  }

  private busyCleanupResult(code: string): HelperCleanupResult {
    return {
      removedVersions: [],
      skippedVersions: [],
      freedBytes: 0,
      skippedFiles: [],
      skippedReasons: [],
      error: code
    }
  }

  /** Removes one old version folder without following symlinks and without
   *  touching anything outside `rootCanonical`. Re-lstats/re-resolves entries
   *  before every removal and re-reads the current custom/running helper path;
   *  encountering a symlink escaping the root or an out-of-root path aborts
   *  this version (skipped with a reason code). Unremovable entries are skipped
   *  and reported instead of aborting the whole cleanup. */
  private async removeVersionDir(
    rootCanonical: string,
    version: string,
    dir: string
  ): Promise<{
    removed: boolean
    freedBytes: number
    skippedFiles: HelperCleanupResult['skippedFiles']
    skippedReasons: HelperCleanupResult['skippedReasons']
  }> {
    const skippedFiles: HelperCleanupResult['skippedFiles'] = []
    const skippedReasons: HelperCleanupResult['skippedReasons'] = []
    let freedBytes = 0
    let aborted = false

    const abortVersion = (issue: { code: string; detail?: string }): void => {
      aborted = true
      skippedReasons.push({
        version,
        code: issue.code,
        ...(issue.detail ? { detail: issue.detail } : {})
      })
    }

    const verifyRealDirectory = async (
      target: string
    ): Promise<{ code: string; detail?: string } | null> => {
      let info
      try {
        info = await lstat(target)
      } catch (error) {
        return { code: 'lstat_failed', detail: this.osErrorDetail(error) }
      }
      if (info.isSymbolicLink() || !info.isDirectory()) return { code: 'not_real_directory' }
      const canonical = await this.canonicalizePath(target)
      if (!canonical) return { code: 'could_not_resolve' }
      if (!normalizedPathIsStrictlyInside(canonical, rootCanonical)) {
        return { code: 'outside_cache_root' }
      }
      return null
    }

    // Pre-validate the whole version tree before deleting anything so a
    // symlink escaping the cache root (or a protected custom path) skips the
    // version cleanly instead of leaving it partially deleted.
    const validateTree = async (current: string): Promise<{ code: string; detail?: string } | null> => {
      const dirIssue = await verifyRealDirectory(current)
      if (dirIssue) return dirIssue
      const protection = await this.protectionReasonForVersionDir(dir)
      if (protection.protected) {
        return { code: protection.code ?? 'protected_custom_path', detail: protection.detail }
      }
      let entries
      try {
        entries = await readdir(current, { withFileTypes: true })
      } catch (error) {
        return { code: 'readdir_failed', detail: this.osErrorDetail(error) }
      }
      for (const entry of entries) {
        const full = join(current, entry.name)
        let info
        try {
          info = await lstat(full)
        } catch (error) {
          if (errorCodeOf(error) === 'ENOENT') continue
          return { code: 'lstat_failed', detail: this.osErrorDetail(error) }
        }
        const canonical = await this.canonicalizePath(full)
        if (!canonical) return { code: 'could_not_resolve' }
        if (!normalizedPathIsStrictlyInside(canonical, rootCanonical)) {
          return { code: 'outside_cache_root' }
        }
        if (info.isSymbolicLink()) continue
        if (info.isDirectory()) {
          const issue = await validateTree(full)
          if (issue) return issue
        } else if (!info.isFile()) {
          return { code: 'not_regular_file' }
        }
      }
      return null
    }

    const walk = async (current: string): Promise<boolean> => {
      if (aborted) return false
      const dirIssue = await verifyRealDirectory(current)
      if (dirIssue) {
        abortVersion(dirIssue)
        return false
      }
      const protection = await this.protectionReasonForVersionDir(dir)
      if (protection.protected) {
        abortVersion({ code: protection.code ?? 'protected_custom_path', detail: protection.detail })
        return false
      }
      let entries
      try {
        entries = await readdir(current, { withFileTypes: true })
      } catch (error) {
        skippedFiles.push({
          version,
          file: this.relativeToVersion(dir, current),
          code: 'readdir_failed',
          detail: this.osErrorDetail(error)
        })
        return false
      }
      let allRemoved = true
      for (const entry of entries) {
        if (aborted) {
          allRemoved = false
          break
        }
        const full = join(current, entry.name)
        const rel = this.relativeToVersion(dir, full)
        const entryProtection = await this.protectionReasonForVersionDir(dir)
        if (entryProtection.protected) {
          abortVersion({
            code: entryProtection.code ?? 'protected_custom_path',
            detail: entryProtection.detail
          })
          allRemoved = false
          break
        }
        let info
        try {
          info = await lstat(full)
        } catch (error) {
          if (errorCodeOf(error) === 'ENOENT') continue
          allRemoved = false
          skippedFiles.push({
            version,
            file: rel,
            code: 'lstat_failed',
            detail: this.osErrorDetail(error)
          })
          continue
        }
        const canonical = await this.canonicalizePath(full)
        if (!canonical) {
          abortVersion({ code: 'could_not_resolve' })
          allRemoved = false
          break
        }
        if (!normalizedPathIsStrictlyInside(canonical, rootCanonical)) {
          abortVersion({ code: 'outside_cache_root' })
          allRemoved = false
          break
        }
        if (info.isSymbolicLink()) {
          const lateProtection = this.syncProtectionIssueForVersionDir(dir)
          if (lateProtection) {
            abortVersion(lateProtection)
            allRemoved = false
            break
          }
          if (!(await this.removeSymlink(full, version, rel, skippedFiles))) allRemoved = false
          continue
        }
        if (info.isDirectory()) {
          if (!(await walk(full))) allRemoved = false
          continue
        }
        // Re-lstat immediately before deleting the regular file.
        let latest
        try {
          latest = await lstat(full)
        } catch (error) {
          if (errorCodeOf(error) === 'ENOENT') continue
          allRemoved = false
          skippedFiles.push({
            version,
            file: rel,
            code: 'lstat_failed',
            detail: this.osErrorDetail(error)
          })
          continue
        }
        if (latest.isSymbolicLink()) {
          abortVersion({ code: 'entry_changed_to_symlink' })
          allRemoved = false
          break
        }
        if (!latest.isFile()) {
          abortVersion({ code: 'not_regular_file' })
          allRemoved = false
          break
        }
        const latestCanonical = await this.canonicalizePath(full)
        if (!latestCanonical || !normalizedPathIsStrictlyInside(latestCanonical, rootCanonical)) {
          abortVersion({ code: 'outside_cache_root' })
          allRemoved = false
          break
        }
        const lateProtection = this.syncProtectionIssueForVersionDir(dir)
        if (lateProtection) {
          abortVersion(lateProtection)
          allRemoved = false
          break
        }
        try {
          await this.deleteFileImpl(full)
          freedBytes += latest.size
        } catch (error) {
          allRemoved = false
          skippedFiles.push({
            version,
            file: rel,
            code: 'remove_failed',
            detail: this.osErrorDetail(error)
          })
        }
      }
      if (aborted) return false
      if (allRemoved) {
        const finalDirIssue = await verifyRealDirectory(current)
        if (finalDirIssue) {
          abortVersion(finalDirIssue)
          return false
        }
        const lateDirProtection = this.syncProtectionIssueForVersionDir(dir)
        if (lateDirProtection) {
          abortVersion(lateDirProtection)
          return false
        }
        try {
          await this.deleteDirImpl(current)
        } catch (error) {
          allRemoved = false
          skippedFiles.push({
            version,
            file: this.relativeToVersion(dir, current),
            code: 'remove_failed',
            detail: this.osErrorDetail(error)
          })
        }
      }
      return allRemoved
    }

    const preIssue = await validateTree(dir)
    if (preIssue) {
      abortVersion(preIssue)
      return { removed: false, freedBytes: 0, skippedFiles, skippedReasons }
    }
    const removed = await walk(dir)
    return { removed: removed && !aborted, freedBytes, skippedFiles, skippedReasons }
  }

  /** Deletes version-named cache folders other than the pinned version. Keeps
   *  the current version and never touches a custom Helper path; the running
   *  helper (if any) is left alone. */
  async cleanOldVersions(): Promise<HelperCleanupResult> {
    if (this.maintenanceBusy()) return this.busyCleanupResult('busy')
    if (this.phase === 'downloading' || this.phase === 'verifying' || this.phase === 'starting') {
      return this.busyCleanupResult('helper_busy')
    }
    this.cleaning = true
    try {
      const result: HelperCleanupResult = {
        removedVersions: [],
        skippedVersions: [],
        freedBytes: 0,
        skippedFiles: [],
        skippedReasons: []
      }
      const inspected = await this.inspectCacheRootForEntries()
      if (!inspected.ok) {
        await this.refreshCacheScan()
        result.error = inspected.errorCode
        if (inspected.errorDetail) result.errorDetail = inspected.errorDetail
        return result
      }
      if (inspected.missing) {
        await this.refreshCacheScan()
        return result
      }
      const names = inspected.entries
        .map((entry) => entry.name)
        .filter((name) => name !== this.version && isHelperVersionDirName(name))
        .sort()
      for (const name of names) {
        // Re-confirm the pinned version is never part of the deletion list.
        if (name === this.version || !isHelperVersionDirName(name)) continue
        const full = join(inspected.root, name)
        let info
        try {
          info = await lstat(full)
        } catch (error) {
          if (errorCodeOf(error) === 'ENOENT') continue
          result.skippedVersions.push(name)
          result.skippedReasons.push({
            version: name,
            code: 'lstat_failed',
            detail: this.osErrorDetail(error)
          })
          continue
        }
        if (info.isSymbolicLink()) {
          result.skippedVersions.push(name)
          result.skippedReasons.push({ version: name, code: 'symbolic_link' })
          continue
        }
        if (!info.isDirectory()) continue
        // Re-read the current custom/running path before every version folder.
        const protection = await this.protectionReasonForVersionDir(full)
        if (protection.protected) {
          result.skippedVersions.push(name)
          result.skippedReasons.push({
            version: name,
            code: protection.code ?? 'protected_custom_path',
            ...(protection.detail ? { detail: protection.detail } : {})
          })
          continue
        }
        const outcome = await this.removeVersionDir(inspected.rootCanonical, name, full)
        if (outcome.removed) result.removedVersions.push(name)
        else result.skippedVersions.push(name)
        result.freedBytes += outcome.freedBytes
        result.skippedFiles.push(...outcome.skippedFiles)
        result.skippedReasons.push(...outcome.skippedReasons)
      }
      await this.refreshCacheScan()
      this.emitChange('cache-cleanup')
      return result
    } finally {
      this.cleaning = false
    }
  }

  // -------------------------------------------------------------------------
  // Download + verify + cache
  // -------------------------------------------------------------------------

  private stopOperationForReason(reason: string): StopOperation {
    if (reason === 'redownload') return 'redownload'
    if (reason === 'restart') return 'restart'
    if (reason === 'download') return 'download'
    if (reason === 'custom-path-changed') return 'customPath'
    return 'generic'
  }

  private stopFailedError(operation: StopOperation = 'generic'): ManagedErrorInfo {
    const messageKey: MessageKey =
      operation === 'redownload'
        ? 'helper.error.stopFailed.messageRedownload'
        : operation === 'restart'
          ? 'helper.error.stopFailed.messageRestart'
          : operation === 'download'
            ? 'helper.error.stopFailed.messageDownload'
            : operation === 'customPath'
              ? 'helper.error.stopFailed.messageCustomPath'
              : 'helper.error.stopFailed.message'
    return this.templateError('stop_failed', {
      titleKey: 'helper.error.stopFailed.title',
      messageKey
    })
  }

  private customPathChangedError(): ManagedErrorInfo {
    return this.templateError('custom_path_changed', {
      titleKey: 'helper.error.customPathChanged.title',
      messageKey: 'helper.error.customPathChanged.message'
    })
  }

  private helperBusyError(): ManagedErrorInfo {
    return this.templateError('helper_busy', {
      titleKey: 'helper.error.helperBusy.title',
      messageKey: 'helper.error.helperBusy.message'
    })
  }

  private redownloadProcessActive(): boolean {
    return this.running || this.active !== null || this.phase === 'starting'
  }

  private async failRedownload(
    code: 'custom_path_changed' | 'helper_busy'
  ): Promise<HelperRedownloadResult> {
    this.readyAt = null
    await this.probeCachedBinaryStateReadOnly()
    const info = code === 'custom_path_changed' ? this.customPathChangedError() : this.helperBusyError()
    this.setErrorInfo(info, 'error')
    this.emitChange('redownload-error')
    return { ok: false, status: this.getStatus() }
  }

  /** Re-checks after every await inside re-download: a process must not be
   *  running/starting and a new custom Helper path must not have appeared. */
  private async abortRedownloadIfNeeded(): Promise<HelperStatusView | null> {
    if (this.redownloadProcessActive()) {
      return (await this.failRedownload('helper_busy')).status
    }
    if (this.customPath.trim() !== '') {
      return (await this.failRedownload('custom_path_changed')).status
    }
    return null
  }

  private async abortDownloadIfNeeded(
    expectedCustomPath: string
  ): Promise<HelperStatusView | null> {
    if (this.redownloadProcessActive()) {
      this.readyAt = null
      this.setErrorInfo(this.helperBusyError(), 'error')
      this.emitChange('download-error')
      return this.getStatus()
    }
    if (this.customPath !== expectedCustomPath) {
      this.readyAt = null
      await this.probeCachedBinaryStateReadOnly()
      this.setErrorInfo(this.customPathChangedError(), 'error')
      this.emitChange('download-error')
      return this.getStatus()
    }
    return null
  }

  /**
   * User-triggered "重新下载 Helper": stops a running helper, deletes only the
   * pinned version's cached binary, then re-downloads from that version's
   * official Release, verifies SHA-256 and starts it. Never throws; failures
   * land in `status.lastError` and leave the panel in the not-installed state
   * when the old file was already removed.
   */
  async redownload(): Promise<HelperRedownloadResult> {
    if (
      this.maintenanceBusy() ||
      this.phase === 'downloading' ||
      this.phase === 'verifying' ||
      this.phase === 'starting'
    ) {
      return { ok: false, status: this.getStatus() }
    }
    this.redownloading = true
    try {
      if (!this.platform || !this.supported) {
        await this.detectInternal()
        return { ok: false, status: this.getStatus() }
      }
      if (this.customPath) {
        // A custom path is never deleted or replaced by the cache download.
        if (this.running) return { ok: true, status: this.getStatus() }
        await this.detectInternal()
        if (this.phase === 'ready') {
          const status = await this.startInternal()
          return {
            ok: status.phase === 'running' && status.running && !status.lastError,
            status: this.getStatus()
          }
        }
        return { ok: false, status: this.getStatus() }
      }
      if (!this.manifestDigest) {
        this.binaryPath = null
        this.source = 'none'
        this.cached = false
        this.setError(
          this.templateError('manifest_placeholder', {
            titleKey: 'helper.error.manifestCache.title',
            messageKey: 'helper.error.manifestDownload.message'
          })
        )
        this.emitChange('download-refused')
        return { ok: false, status: this.getStatus() }
      }
      const cachePath = this.cachePath()
      if (!cachePath) {
        this.setError(
          this.templateError('cache_unavailable', {
            titleKey: 'helper.error.cacheDirUnknown.title',
            messageKey: 'helper.error.cacheDirUnknown.messageShort'
          })
        )
        this.emitChange('download-refused')
        return { ok: false, status: this.getStatus() }
      }
      if (this.running || this.active) {
        const stopped = await this.stopWithConfirmation('redownload')
        if (!stopped.exited) {
          return { ok: false, status: this.getStatus() }
        }
      }
      const afterStop = await this.abortRedownloadIfNeeded()
      if (afterStop) return { ok: false, status: afterStop }
      this.readyAt = null
      // Deletion boundary: the pinned version folder must be a real directory
      // (not a symlink/junction) whose realpath stays inside the cache root.
      const safety = await this.inspectCacheVersionDir(cachePath)
      if (!safety.ok) {
        // Do not fall into the "not installed" state while the cached binary
        // still exists: probe it read-only (never unlink through a symlink or
        // junction) and clear readyAt.
        this.readyAt = null
        await this.probeCachedBinaryStateReadOnly()
        this.setError(
          this.templateError(
            'cache_delete_failed',
            {
              titleKey: 'helper.error.cacheDelete.title',
              messageKey: 'helper.error.cacheDelete.message',
              messageVars: {
                detail: cleanupReasonText(this.getLanguage(), safety.code, safety.detail)
              }
            },
            { detail: cachePath }
          )
        )
        this.emitChange('redownload-error')
        return { ok: false, status: this.getStatus() }
      }
      const afterInspect = await this.abortRedownloadIfNeeded()
      if (afterInspect) return { ok: false, status: afterInspect }
      // Delete only the pinned version's cached binary; other version folders
      // stay untouched.
      if (safety.dirExists) {
        try {
          await this.deleteFileImpl(cachePath)
        } catch (error) {
          if (errorCodeOf(error) !== 'ENOENT') {
            const failureInfo = this.templateError(
              'cache_delete_failed',
              {
                titleKey: 'helper.error.cacheDelete.title',
                messageKey: 'helper.error.cacheDelete.message',
                messageVars: { detail: this.osErrorDetail(error) }
              },
              { detail: cachePath }
            )
            // The old file is still on disk: probe read-only (never call
            // detectInternal, which could unlink a corrupted cache file) so the
            // panel shows the cached state instead of "not installed".
            this.readyAt = null
            await this.probeCachedBinaryStateReadOnly()
            this.setErrorInfo(failureInfo, 'error')
            this.emitChange('redownload-error')
            return { ok: false, status: this.getStatus() }
          }
        }
        const afterDelete = await this.abortRedownloadIfNeeded()
        if (afterDelete) return { ok: false, status: afterDelete }
      }
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
      this.helperVersion = null
      this.lastError = null
      this.phase = 'idle'
      this.readyAt = null
      this.emitChange('cache-removed')
      await this.refreshCacheScan()
      const afterScan = await this.abortRedownloadIfNeeded()
      if (afterScan) return { ok: false, status: afterScan }
      const status = await this.downloadAndEnableInternal('redownload')
      const ok = status.phase === 'running' && status.running && !status.lastError
      return { ok, status: this.getStatus() }
    } finally {
      this.redownloading = false
    }
  }

  /**
   * User-triggered "下载并启用桌面悬浮岛": refuse while the digest manifest is a
   * missing/invalid digest, otherwise download to a temp file, verify SHA-256 against the
   * embedded manifest, atomically move into the cache, chmod 0755 on macOS, and
   * start the helper. Never throws; failures land in `status.lastError`.
   */
  async downloadAndEnable(): Promise<HelperStatusView> {
    if (this.maintenanceBusy()) return this.getStatus()
    if (this.running) {
      this.phase = 'running'
      return this.getStatus()
    }
    if (this.phase === 'downloading' || this.phase === 'verifying' || this.phase === 'starting') {
      return this.getStatus()
    }
    // Claim the operation synchronously before the first await so concurrent
    // downloads/redownloads cannot interleave.
    const expectedCustomPath = this.customPath
    this.downloading = true
    try {
      return await this.downloadAndEnableInternal('download', expectedCustomPath)
    } finally {
      this.downloading = false
    }
  }

  private async downloadAndEnableInternal(
    owner: 'download' | 'redownload' = 'download',
    expectedCustomPath: string = this.customPath
  ): Promise<HelperStatusView> {
    if (owner === 'download' && this.active && !this.running) {
      // A tracked child (fatal/stop-failed) must be stopped before download.
      const stopped = await this.stopWithConfirmation('download')
      if (!stopped.exited) return this.getStatus()
    }
    if (!this.platform || !this.supported) {
      await this.detectInternal()
      return this.getStatus()
    }

    if (this.customPath) {
      await this.detectInternal()
      if (owner === 'redownload') {
        const aborted = await this.abortRedownloadIfNeeded()
        if (aborted) return aborted
      } else {
        const aborted = await this.abortDownloadIfNeeded(expectedCustomPath)
        if (aborted) return aborted
      }
      if (this.phase === 'ready') return this.startInternal()
      return this.getStatus()
    }

    const digest = this.manifestDigest
    if (!digest) {
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
      this.setError(
        this.templateError('manifest_placeholder', {
          titleKey: 'helper.error.manifestCache.title',
          messageKey: 'helper.error.manifestDownload.message'
        })
      )
      this.emitChange('download-refused')
      return this.getStatus()
    }

    const cachePath = this.cachePath()
    if (!cachePath) {
      this.setError(
        this.templateError('cache_unavailable', {
          titleKey: 'helper.error.cacheDirUnknown.title',
          messageKey: 'helper.error.cacheDirUnknown.messageShort'
        })
      )
      this.emitChange('download-refused')
      return this.getStatus()
    }

    // Write boundary: refuse to create temp/cache files when the pinned
    // version folder is a symlink/junction or resolves outside the cache root.
    const safety = await this.inspectCacheVersionDir(cachePath)
    if (!safety.ok) {
      this.setError(this.cacheUnsafeError(safety))
      this.emitChange('download-error')
      return this.getStatus()
    }
    if (owner === 'redownload') {
      const aborted = await this.abortRedownloadIfNeeded()
      if (aborted) return aborted
    } else {
      const aborted = await this.abortDownloadIfNeeded(expectedCustomPath)
      if (aborted) return aborted
    }

    const dir = trimSlash(cachePath.slice(0, -helperAssetName(this.platform).length))
    const asset = helperAssetName(this.platform)
    const url = helperDownloadUrl(this.version, this.platform, this.repo)
    const tempPath = join(dir, `${asset}.part-${randomBytes(6).toString('hex')}`)

    this.lastError = null
    this.phase = 'downloading'
    this.emitChange('downloading')

    let tempCreated = false
    try {
      await mkdir(dir, { recursive: true })
    } catch (error) {
      this.setError(
        this.templateError(
          'cache_write_failed',
          {
            titleKey: 'helper.error.cacheMkdir.title',
            messageKey: 'helper.error.cacheMkdir.message',
            messageVars: { detail: describeError(error, this.getLanguage()) }
          },
          { detail: dir }
        )
      )
      this.emitChange('download-error')
      return this.getStatus()
    }
    {
      const aborted =
        owner === 'redownload'
          ? await this.abortRedownloadIfNeeded()
          : await this.abortDownloadIfNeeded(expectedCustomPath)
      if (aborted) return aborted
    }

    try {
      const buffer = await this.downloadBytes(url)
      {
        const aborted =
          owner === 'redownload'
            ? await this.abortRedownloadIfNeeded()
            : await this.abortDownloadIfNeeded(expectedCustomPath)
        if (aborted) return aborted
      }

      // 1. Write the downloaded bytes to a temp file next to the cache target.
      const writeSafety = await this.inspectCacheVersionDir(cachePath)
      if (!writeSafety.ok) {
        this.setError(this.cacheUnsafeError(writeSafety))
        this.emitChange('download-error')
        return this.getStatus()
      }
      {
        const aborted =
          owner === 'redownload'
            ? await this.abortRedownloadIfNeeded()
            : await this.abortDownloadIfNeeded(expectedCustomPath)
        if (aborted) return aborted
      }
      try {
        await writeFile(tempPath, buffer, { mode: 0o600 })
        tempCreated = true
      } catch (error) {
        this.setError(
          this.templateError(
            'cache_write_failed',
            {
              titleKey: 'helper.error.cacheTempWrite.title',
              messageKey: 'helper.error.cacheTempWrite.message',
              messageVars: { detail: describeError(error, this.getLanguage()) }
            },
            { detail: dir }
          )
        )
        this.emitChange('download-error')
        return this.getStatus()
      }
      {
        const aborted =
          owner === 'redownload'
            ? await this.abortRedownloadIfNeeded()
            : await this.abortDownloadIfNeeded(expectedCustomPath)
        if (aborted) return aborted
      }

      // 2. Compute SHA-256 from the file on disk and compare strictly.
      this.phase = 'verifying'
      this.emitChange('verifying')
      const onDisk = await readFile(tempPath)
      const actual = this.hashBytes(onDisk)
      if (actual.toLowerCase() !== digest) {
        await unlink(tempPath).catch(() => {})
        tempCreated = false
        this.setError(
          this.templateError(
            'checksum_mismatch',
            {
              titleKey: 'helper.error.downloadChecksum.title',
              messageKey: 'helper.error.downloadChecksum.message'
            },
            { detail: `expected ${digest}\nactual   ${actual}` }
          )
        )
        this.emitChange('checksum-mismatch')
        return this.getStatus()
      }
      {
        const aborted =
          owner === 'redownload'
            ? await this.abortRedownloadIfNeeded()
            : await this.abortDownloadIfNeeded(expectedCustomPath)
        if (aborted) return aborted
      }

      // 3. Move into the cache directory (replacing an older verified copy).
      const replaceSafety = await this.inspectCacheVersionDir(cachePath)
      if (!replaceSafety.ok) {
        await unlink(tempPath).catch(() => {})
        tempCreated = false
        this.setError(this.cacheUnsafeError(replaceSafety))
        this.emitChange('download-error')
        return this.getStatus()
      }
      {
        const aborted =
          owner === 'redownload'
            ? await this.abortRedownloadIfNeeded()
            : await this.abortDownloadIfNeeded(expectedCustomPath)
        if (aborted) return aborted
      }
      try {
        await this.atomicReplace(tempPath, cachePath)
        tempCreated = false
      } catch (error) {
        await unlink(tempPath).catch(() => {})
        tempCreated = false
        this.setError(
          this.templateError(
            'cache_write_failed',
            {
              titleKey: 'helper.error.cacheSave.title',
              messageKey: 'helper.error.cacheSave.message',
              messageVars: { detail: describeError(error, this.getLanguage()) }
            },
            { detail: cachePath }
          )
        )
        this.emitChange('download-error')
        return this.getStatus()
      }
      // 4. Make it executable on macOS. A custom-path change discovered after
      // the atomic replace finishes chmod before aborting.
      if (!isNodeWindows(this.nodePlatform)) {
        try {
          await chmod(cachePath, 0o755)
        } catch (error) {
          this.log(`chmod Helper 失败（继续）：${describeError(error)}`)
        }
      }
      {
        const aborted =
          owner === 'redownload'
            ? await this.abortRedownloadIfNeeded()
            : await this.abortDownloadIfNeeded(expectedCustomPath)
        if (aborted) return aborted
      }

      this.binaryPath = cachePath
      this.source = 'cache'
      this.cached = true
      this.lastError = null
      this.phase = 'ready'
      this.emitChange('verified')

      return this.startInternal()
    } catch (error) {
      if (tempCreated) await unlink(tempPath).catch(() => {})
      if ((this.phase as HelperPhase) !== 'error') {
        const isAbort = error instanceof Error && error.name === 'AbortError'
        if (error instanceof DownloadFailure) {
          this.setError(
            makeTemplateErrorInfo('download_failed', error.template, {
              at: this.now(),
              ...(error.detail ? { detail: error.detail } : {}),
              language: this.getLanguage()
            })
          )
        } else if (isAbort) {
          this.setError(
            this.templateError(
              'download_failed',
              {
                titleKey: 'helper.error.downloadTimeout.title',
                messageKey: 'helper.error.downloadTimeout.message',
                messageVars: { seconds: Math.round(this.fetchTimeoutMs / 1000) }
              },
              { detail: url }
            )
          )
        } else {
          this.setError(
            this.templateError(
              'download_failed',
              {
                titleKey: 'helper.error.downloadFailed.title',
                messageKey: 'helper.error.downloadFailed.message',
                messageVars: { detail: describeError(error, this.getLanguage()) }
              },
              { detail: url }
            )
          )
        }
        this.emitChange('download-error')
      }
      return this.getStatus()
    } finally {
      if (tempCreated) await unlink(tempPath).catch(() => {})
    }
  }

  private async atomicReplace(tempPath: string, destPath: string): Promise<void> {
    try {
      await rename(tempPath, destPath)
    } catch (error) {
      const code = errorCodeOf(error)
      if (code === 'EEXIST' || code === 'EPERM' || code === 'EACCES') {
        await unlink(destPath).catch(() => {})
        await rename(tempPath, destPath)
      } else {
        throw error
      }
    }
  }

  private async downloadBytes(initialUrl: string): Promise<Buffer> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.fetchTimeoutMs)
    try {
      return await this.downloadBytesWithSignal(initialUrl, controller.signal, controller)
    } catch (error) {
      if (error instanceof DownloadFailure) throw error
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw abortError()
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  private async downloadBytesWithSignal(
    initialUrl: string,
    signal: AbortSignal,
    controller: AbortController
  ): Promise<Buffer> {
    let current = initialUrl
    let response: FetchResponseLike | null = null
    for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop += 1) {
      if (!isAllowedDownloadUrl(current)) {
        throw new DownloadFailure(
          {
            titleKey: 'helper.error.downloadFailed.title',
            messageKey: 'helper.error.downloadUntrusted.message'
          },
          this.safeUrlDetail(current)
        )
      }
      let candidate: FetchResponseLike
      try {
        candidate = await abortable(
          this.fetchImpl(current, { signal, redirect: 'manual' }),
          signal
        )
      } catch (error) {
        if (signal.aborted) throw abortError()
        throw error
      }
      if (isRedirectStatus(candidate.status)) {
        const location = candidate.headers?.get('location')?.trim() ?? ''
        if (!location) {
          throw new DownloadFailure(
            {
              titleKey: 'helper.error.downloadFailed.title',
              messageKey: 'helper.error.redirectMissing.message',
              messageVars: { status: candidate.status }
            },
            this.safeUrlDetail(current)
          )
        }
        if (hop >= MAX_DOWNLOAD_REDIRECTS) {
          throw new DownloadFailure(
            {
              titleKey: 'helper.error.downloadFailed.title',
              messageKey: 'helper.error.redirectTooMany.message',
              messageVars: { max: MAX_DOWNLOAD_REDIRECTS }
            },
            this.safeUrlDetail(current)
          )
        }
        let next: URL
        try {
          next = new URL(location, current)
        } catch {
          throw new DownloadFailure(
            {
              titleKey: 'helper.error.downloadFailed.title',
              messageKey: 'helper.error.redirectInvalid.message'
            },
            this.safeUrlDetail(current)
          )
        }
        if (!isAllowedDownloadUrl(next)) {
          throw new DownloadFailure(
            {
              titleKey: 'helper.error.downloadFailed.title',
              messageKey: 'helper.error.redirectUntrusted.message',
              messageVars: { origin: redirectOrigin(next) }
            },
            this.safeUrlDetail(current)
          )
        }
        current = next.toString()
        continue
      }
      response = candidate
      break
    }
    if (!response) {
      throw new DownloadFailure(
        {
          titleKey: 'helper.error.downloadFailed.title',
          messageKey: 'helper.error.redirectTooMany.message',
          messageVars: { max: MAX_DOWNLOAD_REDIRECTS }
        },
        this.safeUrlDetail(current)
      )
    }
    if (!response.ok) {
      throw new DownloadFailure(
        {
          titleKey: 'helper.error.downloadFailed.title',
          messageKey: 'helper.error.downloadHttp.message',
          messageVars: {
            status: response.status,
            statusText: response.statusText ? ` ${response.statusText}` : ''
          }
        },
        this.safeUrlDetail(current)
      )
    }
    const declaredLength = Number(response.headers?.get('content-length') ?? '')
    if (Number.isFinite(declaredLength) && declaredLength > this.maxDownloadBytes) {
      throw new DownloadFailure(
        {
          titleKey: 'helper.error.downloadTooLarge.title',
          messageKey: 'helper.error.downloadTooLarge.message'
        },
        `content-length ${declaredLength} > ${this.maxDownloadBytes}`
      )
    }
    if (response.body && typeof response.body.getReader === 'function') {
      return await this.readStreamBody(response.body, signal, controller, current)
    }
    // Bounded fallback for mocks/environments without a readable stream.
    let raw: ArrayBuffer
    try {
      raw = await abortable(response.arrayBuffer(), signal)
    } catch (error) {
      if (signal.aborted) throw abortError()
      throw error
    }
    const buffer = Buffer.from(raw)
    if (buffer.byteLength === 0) {
      throw new DownloadFailure(
        {
          titleKey: 'helper.error.downloadEmpty.title',
          messageKey: 'helper.error.downloadEmpty.message'
        },
        this.safeUrlDetail(current)
      )
    }
    if (buffer.byteLength > this.maxDownloadBytes) {
      throw new DownloadFailure(
        {
          titleKey: 'helper.error.downloadTooLarge.title',
          messageKey: 'helper.error.downloadTooLarge.message'
        },
        `${buffer.byteLength} > ${this.maxDownloadBytes}`
      )
    }
    return buffer
  }

  private async readStreamBody(
    body: FetchBodyLike,
    signal: AbortSignal,
    controller: AbortController,
    url: string
  ): Promise<Buffer> {
    const reader = body.getReader()
    const chunks: Buffer[] = []
    let total = 0
    try {
      for (;;) {
        const step = await abortable(reader.read(), signal)
        if (step.done) break
        if (!step.value || step.value.byteLength === 0) continue
        total += step.value.byteLength
        if (total > this.maxDownloadBytes) {
          try {
            void Promise.resolve(reader.cancel()).catch(() => {})
          } catch {
            // Ignore stream cancellation errors.
          }
          controller.abort()
          throw new DownloadFailure(
            {
              titleKey: 'helper.error.downloadTooLarge.title',
              messageKey: 'helper.error.downloadTooLarge.message'
            },
            `${total} > ${this.maxDownloadBytes}`
          )
        }
        chunks.push(Buffer.from(step.value))
      }
    } catch (error) {
      try {
        void Promise.resolve(reader.cancel()).catch(() => {})
      } catch {
        // Ignore stream cancellation errors.
      }
      throw error
    }
    const buffer = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total)
    if (buffer.byteLength === 0) {
      throw new DownloadFailure(
        {
          titleKey: 'helper.error.downloadEmpty.title',
          messageKey: 'helper.error.downloadEmpty.message'
        },
        this.safeUrlDetail(url)
      )
    }
    return buffer
  }

  private safeUrlDetail(raw: string): string {
    try {
      const url = new URL(raw)
      return `${url.protocol}//${url.host}${url.pathname}`
    } catch {
      return raw.slice(0, 200)
    }
  }

  // -------------------------------------------------------------------------
  // Process lifecycle
  // -------------------------------------------------------------------------

  /** Spawns the resolved helper and waits for its `ready` handshake. */
  async start(): Promise<HelperStatusView> {
    if (this.maintenanceBusy()) return this.getStatus()
    return this.startInternal()
  }

  private async startInternal(): Promise<HelperStatusView> {
    if (this.running || this.starting || this.phase === 'starting' || this.active) {
      return this.getStatus()
    }
    const token = ++this.startToken
    const startCustomPath = this.customPath
    const previous = {
      phase: this.phase,
      binaryPath: this.binaryPath,
      source: this.source,
      cached: this.cached,
      lastError: this.lastError
    }
    const wasReady = this.isReadyStateValid()
    this.starting = true
    // Claim "starting" synchronously before any await (including the detect
    // branch) so two starts/detects cannot interleave.
    this.phase = 'starting'
    this.lastError = null
    this.running = false
    this.emitChange('starting')

    const cancelled = (): boolean => {
      if (this.startToken === token) return false
      if (this.phase === 'starting') {
        const customChanged = this.customPath !== startCustomPath
        if (customChanged) {
          // Do not restore the old ready state after a custom-path change.
          this.binaryPath = null
          this.source = 'none'
          this.cached = false
          this.lastError = null
          this.phase = 'idle'
        } else {
          this.phase = previous.phase
          this.binaryPath = previous.binaryPath
          this.source = previous.source
          this.cached = previous.cached
          this.lastError = previous.lastError
        }
        this.emitChange('start-cancelled')
      }
      return true
    }

    try {
      if (!wasReady) {
        await this.detectInternal({ startToken: token })
        if (cancelled()) return this.getStatus()
        if (
          (this.phase as HelperPhase) !== 'ready' ||
          !this.binaryPath ||
          this.active ||
          this.running
        ) {
          return this.getStatus()
        }
        if (!this.isReadyStateValid()) {
          // Detection resolved a path that no longer matches the current one.
          await this.detectInternal({ startToken: token })
          if (cancelled()) return this.getStatus()
          if (
            (this.phase as HelperPhase) !== 'ready' ||
            !this.binaryPath ||
            !this.isReadyStateValid() ||
            this.active ||
            this.running
          ) {
            return this.getStatus()
          }
        }
        // Re-claim "starting" after detection updated phase to ready.
        this.phase = 'starting'
        this.emitChange('starting')
      }
      const binaryPath = this.binaryPath!

      if (this.source === 'cache') {
        // Safety boundary: never read or delete through a symlink/junction.
        const safety = await this.inspectCacheVersionDir(binaryPath)
        if (cancelled()) return this.getStatus()
        if (!safety.ok) {
          this.binaryPath = null
          this.source = 'none'
          this.cached = false
          this.setError(this.cacheUnsafeError(safety))
          this.emitChange('launch-error')
          return this.getStatus()
        }
        const fileSafety = await this.inspectCacheFile(binaryPath)
        if (cancelled()) return this.getStatus()
        if (!fileSafety.ok) {
          this.binaryPath = null
          this.source = 'none'
          this.cached = false
          this.setError(this.cacheUnsafeError(fileSafety))
          this.emitChange('launch-error')
          return this.getStatus()
        }
        if (this.redownloading && this.customPath.trim() !== '') {
          this.readyAt = null
          await this.probeCachedBinaryStateReadOnly()
          this.setErrorInfo(this.customPathChangedError(), 'error')
          this.emitChange('redownload-error')
          return this.getStatus()
        }
        // Re-check the digest immediately before spawn so replacing the cache
        // file between detect() and start() cannot execute unverified bytes.
        const digest = this.manifestDigest
        let actual = ''
        try {
          actual = this.hashBytes(await readFile(binaryPath))
        } catch (error) {
          actual = ''
          this.log(`启动前读取缓存 Helper 失败：${describeError(error)}`)
        }
        if (cancelled()) return this.getStatus()
        if (this.redownloading && this.customPath.trim() !== '') {
          this.readyAt = null
          await this.probeCachedBinaryStateReadOnly()
          this.setErrorInfo(this.customPathChangedError(), 'error')
          this.emitChange('redownload-error')
          return this.getStatus()
        }
        if (!digest || actual.toLowerCase() !== digest.toLowerCase()) {
          const unlinkSafety = await this.inspectCacheVersionDir(binaryPath)
          if (cancelled()) return this.getStatus()
          if (unlinkSafety.ok) await unlink(binaryPath).catch(() => {})
          if (cancelled()) return this.getStatus()
          this.binaryPath = null
          this.source = 'none'
          this.cached = false
          this.setError(
            this.templateError(
              'checksum_mismatch',
              {
                titleKey: 'helper.error.cacheChecksum.title',
                messageKey: 'helper.error.preSpawnChecksum.message'
              },
              { detail: `expected ${digest ?? '(none)'}, got ${actual || '(read failed)'}` }
            )
          )
          this.emitChange('checksum-mismatch')
          return this.getStatus()
        }
      }

      // Final synchronous guard immediately before spawning: no other start,
      // tracked child or cancellation may be active.
      if (cancelled() || this.active || this.running || (this.phase as HelperPhase) !== 'starting') {
        return this.getStatus()
      }

      let child: SpawnedProcess
      try {
        child = this.spawnImpl(binaryPath, [], {
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          env: this.env as NodeJS.ProcessEnv
        })
      } catch (error) {
        const failure = classifyLaunchFailure({
          platform: this.platform ?? this.nodePlatform,
          spawnError: { code: errorCodeOf(error), message: describeError(error) },
          binaryPath,
          reason: this.source === 'custom' ? 'custom_path' : undefined,
          detail: this.source === 'custom' ? 'custom_path' : undefined
        })
        this.setError(failure)
        this.emitChange('launch-error')
        return this.getStatus()
      }

      const proc: ActiveProcess = {
        child,
        decoder: createHelperMessageDecoder({
          onMessage: (message) => this.handleHelperMessage(proc, message),
          onDrop: (drop) => this.log(`丢弃 Helper 输出：${drop.reason}${drop.detail ? ` (${drop.detail})` : ''}`)
        }),
        ready: false,
        stopping: false,
        exitedByEvent: false,
        stopError: null,
        exited: false,
        fatal: false,
        stderrTail: '',
        readyTimer: null,
        terminateTimer: null,
        exitWaiters: [],
        pendingError: null,
        onProcessExit: () => {
          try {
            child.kill()
          } catch {
            // Process already gone.
          }
        },
        settleReady: null
      }
      this.active = proc
      this.activeBinaryPath = binaryPath
      this.activeBinarySource = this.source
      this.activeBinaryCached = this.cached
      // A new helper process gets a fresh avatar replay lifecycle.
      this.sentAvatars.clear()
      this.pid = typeof child.pid === 'number' ? child.pid : null

      child.stdout?.on('data', (chunk: Buffer | string) => {
        proc.decoder.push(typeof chunk === 'string' ? chunk : new Uint8Array(chunk))
      })
      child.stdout?.on('error', () => {})
      child.stderr?.on('data', (chunk: Buffer | string) => {
        const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
        proc.stderrTail = clipTail(proc.stderrTail + text)
      })
      child.stderr?.on('error', () => {})
      try {
        child.stdin?.on('error', () => {})
      } catch {
        // Some fake streams have no error listener API.
      }
      child.on('error', (error: Error) => this.onChildError(proc, error))
      child.on('exit', (code: number | null, signal: NodeJS.Signals | null) =>
        this.onChildExit(proc, code, signal)
      )
      try {
        process.once('exit', proc.onProcessExit)
      } catch {
        // No process object (unlikely in tests).
      }

      proc.readyTimer = setTimeout(() => this.onReadyTimeout(proc), this.readyTimeoutMs)
      await new Promise<void>((resolve) => {
        if (proc.exited || proc.ready) {
          resolve()
        } else {
          proc.settleReady = resolve
        }
      })
      return this.getStatus()
    } finally {
      this.starting = false
      this.settleStartDone()
    }
  }

  private settleReady(proc: ActiveProcess): void {
    const settle = proc.settleReady
    proc.settleReady = null
    settle?.()
  }

  /** Stops the running helper cleanly: `shutdown` -> close stdin -> SIGTERM -> SIGKILL. */
  async stop(reason = 'stop'): Promise<HelperStatusView> {
    return (await this.stopWithConfirmation(reason)).status
  }

  /** Same as `stop`, but only reports exited=true after the child's real
   *  `exit` event. A kill error or child 'error' during stopping is treated as
   *  unconfirmed: the active record is kept for retry/exit tracking. */
  private async stopWithConfirmation(
    reason = 'stop'
  ): Promise<{ status: HelperStatusView; exited: boolean }> {
    const wasStarting = this.starting || this.phase === 'starting'
    this.startToken += 1
    // If a start is in progress before spawning, wait for it to abort/end.
    if (wasStarting && !this.active) {
      await this.waitForStartToSettle()
    }
    const proc = this.active
    this.stopRequested = true
    if (!proc) {
      this.running = false
      this.pid = null
      this.stopRequested = false
      if (wasStarting) await this.waitForStartToSettle()
      return { status: this.getStatus(), exited: true }
    }
    proc.stopping = true
    proc.stopError = null
    if (proc.ready) {
      this.writeMessage(proc, { type: 'shutdown', reason })
    }
    try {
      proc.child.stdin?.end()
    } catch {
      // Ignore a closed pipe.
    }
    if (!proc.exitedByEvent && !proc.stopError) {
      await this.waitForExit(proc, this.stopTimeoutMs)
    }
    if (!proc.exitedByEvent && !proc.stopError) {
      try {
        proc.child.kill('SIGTERM')
      } catch (error) {
        proc.stopError = describeError(error)
      }
      if (!proc.stopError) await this.waitForExit(proc, 500)
    }
    if (!proc.exitedByEvent && !proc.stopError) {
      try {
        proc.child.kill('SIGKILL')
      } catch (error) {
        proc.stopError = describeError(error)
      }
      if (!proc.stopError) await this.waitForExit(proc, 300)
    }
    // Wait for the in-progress start to settle before returning.
    if (wasStarting) await this.waitForStartToSettle()
    const confirmed = proc.exitedByEvent && !proc.stopError
    this.stopRequested = false
    if (confirmed) {
      if (this.active === null) {
        this.running = false
        this.pid = null
        if (this.phase !== 'error') this.phase = this.binaryPath ? 'ready' : 'idle'
        this.emitChange('stopped')
      }
      return { status: this.getStatus(), exited: true }
    }
    // Unconfirmed exit: keep `this.active` (and the child record) plus the
    // original source/path information, and mark the stop failure visibly.
    // setCustomPath may have cleared the ready state while the process was
    // running; restore the source/path captured when the child was spawned.
    if (this.activeBinaryPath) {
      this.binaryPath = this.activeBinaryPath
      this.source = this.activeBinarySource
      this.cached = this.activeBinaryCached
    }
    this.running = false
    this.setErrorInfo(
      this.stopFailedError(this.stopOperationForReason(reason)),
      'error'
    )
    this.emitChange('stop-failed')
    return { status: this.getStatus(), exited: false }
  }

  /** Stops, re-detects (custom path may have changed) and starts again if ready. */
  async restart(): Promise<HelperStatusView> {
    if (
      this.maintenanceBusy() ||
      this.phase === 'starting' ||
      this.phase === 'downloading' ||
      this.phase === 'verifying'
    ) {
      return this.getStatus()
    }
    this.restarting = true
    try {
      if (this.active) {
        const stopped = await this.stopWithConfirmation('restart')
        if (!stopped.exited) return this.getStatus()
      }
      await this.detectInternal()
      if (this.phase === 'ready') return this.startInternal()
      return this.getStatus()
    } finally {
      this.restarting = false
    }
  }

  /** Alias used on worker deactivation. */
  async dispose(): Promise<void> {
    await this.stop('deactivate')
  }

  private waitForExit(proc: ActiveProcess, ms: number): Promise<boolean> {
    if (proc.exited) return Promise.resolve(true)
    return new Promise((resolve) => {
      let settled = false
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          resolve(false)
        }
      }, Math.max(0, ms))
      proc.exitWaiters.push(() => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(true)
        }
      })
    })
  }

  private clearReadyTimer(proc: ActiveProcess): void {
    if (proc.readyTimer !== null) {
      clearTimeout(proc.readyTimer)
      proc.readyTimer = null
    }
  }

  private clearTerminateTimer(proc: ActiveProcess): void {
    if (proc.terminateTimer !== null) {
      clearTimeout(proc.terminateTimer)
      proc.terminateTimer = null
    }
  }

  private terminateFatalProcess(proc: ActiveProcess): void {
    if (this.active !== proc) return
    if (proc.ready) {
      this.writeMessage(proc, { type: 'shutdown', reason: 'fatal' })
    }
    this.clearReadyTimer(proc)
    proc.stopping = true
    proc.stopError = null
    try {
      proc.child.stdin?.end()
    } catch {
      // Ignore a closed pipe.
    }
    try {
      proc.child.kill('SIGTERM')
    } catch (error) {
      this.log(`终止 Helper 失败：${describeError(error)}`)
    }
    const graceMs = Math.max(200, Math.min(this.stopTimeoutMs, 500))
    proc.terminateTimer = setTimeout(() => {
      proc.terminateTimer = null
      if (this.active !== proc || proc.exitedByEvent) return
      try {
        proc.child.kill('SIGKILL')
      } catch {
        // Process already gone or cannot be signalled; keep tracking active.
      }
    }, graceMs)
    this.settleReady(proc)
  }

  private onReadyTimeout(proc: ActiveProcess): void {
    if (this.active !== proc || proc.exited || proc.exitedByEvent || proc.ready) return
    proc.readyTimer = null
    this.log('Helper 在限定时间内未发送 ready，终止进程。')
    proc.stopping = true
    proc.stopError = null
    try {
      proc.child.stdin?.end()
    } catch {
      // Ignore a closed pipe.
    }
    try {
      proc.child.kill('SIGTERM')
    } catch (error) {
      this.log(`就绪超时后终止 Helper 失败：${describeError(error)}`)
    }
    const graceMs = Math.max(200, Math.min(this.stopTimeoutMs, 500))
    proc.terminateTimer = setTimeout(() => {
      proc.terminateTimer = null
      if (this.active !== proc || proc.exitedByEvent) return
      try {
        proc.child.kill('SIGKILL')
      } catch (error) {
        this.log(`就绪超时后强制终止 Helper 失败：${describeError(error)}`)
      }
    }, graceMs)
    proc.pendingError = null
    this.setError(
      classifyLaunchFailure({
        platform: this.platform ?? this.nodePlatform,
        reason: 'timeout_ready',
        stderr: proc.stderrTail,
        binaryPath: this.binaryPath ?? undefined
      })
    )
    this.settleReady(proc)
    this.emitChange('ready-timeout')
  }

  private onChildError(proc: ActiveProcess, error: Error): void {
    if (proc.exited || this.active !== proc) return
    this.log(`Helper 进程错误：${describeError(error)}`)
    if (proc.stopping || this.stopRequested) {
      // Treat a child error during stop as an unconfirmed exit; keep the
      // active record for retry/real-exit tracking.
      proc.stopError = describeError(error)
      return
    }
    const code = errorCodeOf(error)
    const failure = classifyLaunchFailure({
      platform: this.platform ?? this.nodePlatform,
      spawnError: { code, message: error.message },
      binaryPath: this.binaryPath ?? undefined,
      reason: this.source === 'custom' ? 'custom_path' : undefined,
      detail: this.source === 'custom' && code === 'ENOENT' ? 'custom_path' : undefined
    })
    this.finalizeProcess(proc, true)
    this.setError(failure)
    this.settleReady(proc)
    this.emitChange('launch-error')
  }

  private onChildExit(proc: ActiveProcess, code: number | null, signal: NodeJS.Signals | null): void {
    if (proc.exited) return
    proc.exited = true
    proc.exitedByEvent = true
    this.clearReadyTimer(proc)
    this.clearTerminateTimer(proc)
    const wasReady = proc.ready
    const wasStopping = proc.stopping || this.stopRequested
    const pending = proc.pendingError
    const wasFatal = proc.fatal
    const stderr = proc.stderrTail
    this.finalizeProcess(proc, false)

    if (wasFatal) {
      // The fatal error was already reported; a later natural exit must be a
      // silent no-op.
      this.settleReady(proc)
      return
    }
    if (wasStopping) {
      if (this.phase !== 'error') this.phase = this.binaryPath ? 'ready' : 'idle'
      this.settleReady(proc)
      this.emitChange('stopped')
      return
    }
    if (pending) {
      this.setErrorInfo(pending, 'error')
      this.settleReady(proc)
      this.emitChange('helper-error')
      return
    }
    const failure = classifyLaunchFailure({
      platform: this.platform ?? this.nodePlatform,
      exitCode: code,
      signal,
      stderr,
      binaryPath: this.binaryPath ?? undefined,
      reason: this.source === 'custom' ? 'custom_path' : undefined
    })
    if (wasReady && !failure.unsignedGuidance && failure.code === 'helper_exited') {
      const exitVar =
        code !== null
          ? { i18nKey: 'helper.error.exitCode' as const, vars: { code } }
          : signal
            ? { i18nKey: 'helper.error.signal' as const, vars: { signal } }
            : { i18nKey: 'helper.error.exitNone' as const }
      this.setError(
        this.templateError(
          'helper_exited',
          {
            titleKey: 'helper.error.exitedAfterReady.title',
            messageKey: 'helper.error.exitedAfterReady.message',
            messageVars: { exit: exitVar }
          },
          failure.detail ? { detail: failure.detail } : {}
        )
      )
    } else {
      this.setError(failure)
    }
    this.settleReady(proc)
    this.emitChange('helper-exit')
  }

  private finalizeProcess(proc: ActiveProcess, resolveWaiters: boolean): void {
    proc.exited = true
    this.clearReadyTimer(proc)
    this.clearTerminateTimer(proc)
    try {
      process.removeListener('exit', proc.onProcessExit)
    } catch {
      // Ignore.
    }
    if (this.active === proc) {
      this.active = null
      this.activeBinaryPath = null
      this.activeBinarySource = 'none'
      this.activeBinaryCached = false
      this.running = false
      this.pid = null
      proc.decoder.reset()
    }
    if (resolveWaiters || proc.exited) {
      const waiters = proc.exitWaiters.splice(0)
      for (const waiter of waiters) waiter()
    }
  }

  private handleHelperMessage(proc: ActiveProcess, message: HelperToWorkerMessage): void {
    // Ignore late ready/business messages from a child that is stopping,
    // failed, errored or already exited.
    if (
      this.active !== proc ||
      proc.exited ||
      proc.exitedByEvent ||
      proc.stopping ||
      proc.fatal ||
      this.phase === 'error'
    ) {
      return
    }
    if (message.type === 'ready') {
      if (proc.ready) return
      proc.ready = true
      this.clearReadyTimer(proc)
      if (this.platform && message.platform !== this.platform) {
        this.log(`Helper 平台不匹配：期望 ${this.platform}，收到 ${message.platform}`)
      }
      this.helperVersion = message.helperVersion
      this.readyAt = this.now()
      this.running = true
      this.pid = typeof proc.child.pid === 'number' ? proc.child.pid : this.pid
      this.phase = 'running'
      this.lastError = null
      this.emitChange('ready')
      this.flushState(proc)
      this.settleReady(proc)
      this.onMessage?.(message)
      return
    }
    if (message.type === 'error') {
      const classified = classifyLaunchFailure({
        platform: this.platform ?? this.nodePlatform,
        detail: `${message.code}: ${message.message}`,
        binaryPath: this.binaryPath ?? undefined
      })
      const info: ManagedErrorInfo = classified.unsignedGuidance
        ? toErrorInfo(classified, this.now())
        : makeTemplateErrorInfo(
            `helper_${message.code}` as HelperErrorCode,
            {
              titleKey: 'helper.error.report.title',
              rawMessage: message.message || message.code
            },
            { at: this.now(), detail: message.code, language: this.getLanguage() }
          )
      if (message.fatal) {
        proc.pendingError = info
        proc.fatal = true
        this.setErrorInfo(info, 'error')
        this.running = false
        this.emitChange('helper-error')
        this.onMessage?.(message)
        this.terminateFatalProcess(proc)
        return
      }
      this.log(`Helper 错误（${message.code}）：${message.message}`)
      this.onMessage?.(message)
      return
    }
    this.onMessage?.(message)
  }

  // -------------------------------------------------------------------------
  // Outbound state
  // -------------------------------------------------------------------------

  setConfig(input: HelperConfigInput): void {
    const next: ConfigMessage = {
      type: 'config',
      revision: this.configRevision + 1,
      visible: input.visible,
      visibility: input.visibility,
      dockEdge: input.dockEdge,
      monitorBot: input.monitorBot,
      locale: 'zh-CN',
      language: isUiLanguage(input.language) ? input.language : 'zh-CN'
    }
    if (input.position !== undefined) next.position = input.position
    if (input.scale !== undefined) next.scale = input.scale
    const previous = this.config
    if (previous && configsEqual(previous, next)) {
      return
    }
    this.configRevision = next.revision
    this.config = next
    const proc = this.active
    if (proc?.ready) this.writeMessage(proc, next)
  }

  /** Updates the desired avatar set; each unique key/URI is sent once per helper process. */
  setAvatars(avatars: Record<string, string>): void {
    const next = new Map<string, string>()
    for (const [key, dataUri] of Object.entries(avatars)) {
      if (!isAvatarKey(key) || !isAvatarDataUri(dataUri)) continue
      next.set(key, dataUri)
    }
    this.avatars = next
    // Forget per-process delivery bookkeeping for keys no longer in the target
    // set, so a key evicted and later re-added (with the same URI) is sent
    // again instead of being mistaken for already delivered.
    for (const key of [...this.sentAvatars.keys()]) {
      if (!next.has(key)) this.sentAvatars.delete(key)
    }
    const proc = this.active
    if (proc?.ready) this.flushAvatars(proc)
  }

  setTheme(mode: 'light' | 'dark'): void {
    if (this.theme?.mode === mode) return
    const next: ThemeMessage = { type: 'theme', mode }
    this.theme = next
    const proc = this.active
    if (proc?.ready) this.writeMessage(proc, next)
  }

  setSnapshot(snapshot: SnapshotMessage): void {
    this.snapshot = snapshot
    const proc = this.active
    if (proc?.ready) this.writeMessage(proc, snapshot)
  }

  private flushState(proc: ActiveProcess): void {
    if (this.config) this.writeMessage(proc, this.config)
    if (this.theme) this.writeMessage(proc, this.theme)
    if (this.snapshot) this.writeMessage(proc, this.snapshot)
    this.flushAvatars(proc)
  }

  private flushAvatars(proc: ActiveProcess): void {
    for (const [key, dataUri] of this.avatars) {
      if (this.sentAvatars.get(key) === dataUri) continue
      const message: AvatarMessage = { type: 'avatar', key, dataUri }
      if (this.writeMessage(proc, message)) this.sentAvatars.set(key, dataUri)
    }
  }

  private writeMessage(proc: ActiveProcess, message: WorkerToHelperMessage): boolean {
    if (proc.exited || this.active !== proc) return false
    let line: string
    try {
      line = encodeWorkerMessage(message)
    } catch (error) {
      this.log(`无法编码发往 Helper 的消息：${describeError(error)}`)
      return false
    }
    if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
      this.log(`无法发往 Helper 的消息：编码后的行超过 ${MAX_LINE_BYTES} 字节`)
      return false
    }
    try {
      proc.child.stdin?.write(line)
      return true
    } catch (error) {
      this.log(`向 Helper 写入失败：${describeError(error)}`)
      return false
    }
  }

  /** Sends a raw protocol message (internal; exported for future diagnostics). */
  sendMessage(message: WorkerToHelperMessage): boolean {
    const proc = this.active
    if (!proc?.ready) return false
    return this.writeMessage(proc, message)
  }

  /** Protocol version the manager speaks (for docs/panel display). */
  get protocolVersion(): number {
    return PROTOCOL_VERSION
  }
}

function samePosition(
  a: IslandPosition | null | undefined,
  b: IslandPosition | null | undefined
): boolean {
  const ax = a?.x ?? null
  const ay = a?.y ?? null
  const bx = b?.x ?? null
  const by = b?.y ?? null
  return ax === bx && ay === by
}

function configsEqual(a: ConfigMessage, b: ConfigMessage): boolean {
  return (
    a.visible === b.visible &&
    a.visibility === b.visibility &&
    a.dockEdge === b.dockEdge &&
    a.monitorBot === b.monitorBot &&
    (a.locale ?? 'zh-CN') === (b.locale ?? 'zh-CN') &&
    (a.language ?? 'zh-CN') === (b.language ?? 'zh-CN') &&
    samePosition(a.position, b.position) &&
    a.scale === b.scale
  )
}
