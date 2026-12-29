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
import { constants as fsConstants, type Dirent } from 'node:fs'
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
import { t } from './i18n'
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

interface ActiveProcess {
  child: SpawnedProcess
  decoder: NdjsonDecoder<HelperToWorkerMessage>
  ready: boolean
  stopping: boolean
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
  private redownloading = false
  private cleaning = false

  private active: ActiveProcess | null = null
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
      oldCacheError: this.oldCacheError
    }
  }

  get isRunning(): boolean {
    return this.running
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
    if (this.redownloading || this.cleaning) return this.getStatus()
    return this.detectInternal()
  }

  private async detectInternal(): Promise<HelperStatusView> {
    await this.refreshCacheScan()
    if (this.running || this.phase === 'starting' || this.phase === 'downloading' || this.phase === 'verifying') {
      return this.getStatus()
    }
    this.lastError = null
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
      const ok = await this.checkCustomExecutable(this.customPath)
      this.binaryPath = this.customPath
      this.source = 'custom'
      this.cached = false
      if (!ok) {
        const exists = await this.pathIsFile(this.customPath)
        this.setError(exists ? customPathNotExecutable(this.customPath) : customPathMissing(this.customPath))
      } else {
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

    if (!(await this.pathIsFile(cachePath))) {
      this.binaryPath = null
      this.source = 'none'
      this.cached = false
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
    if (actual !== this.manifestDigest) {
      await unlink(cachePath).catch(() => {})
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
    this.phase = 'ready'
    this.emitChange('detect')
    return this.getStatus()
  }

  /** Updates the custom binary path (empty clears it) without starting. */
  setCustomPath(path: string): void {
    this.customPath = (path ?? '').trim()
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

  private async protectionReasonForVersionDir(versionDir: string): Promise<{
    protected: boolean
    reason: string | null
  }> {
    const versionDirCanonical = await this.canonicalizePath(versionDir)
    if (!versionDirCanonical) {
      return { protected: true, reason: 'version folder could not be resolved' }
    }
    const candidates: { label: string; raw: string }[] = []
    const customRaw = this.customPath.trim()
    if (customRaw) candidates.push({ label: 'custom helper path', raw: customRaw })
    if (this.binaryPath) candidates.push({ label: 'running helper path', raw: this.binaryPath })
    for (const { label, raw } of candidates) {
      const canonical = await this.canonicalizePath(raw)
      if (!canonical) return { protected: true, reason: `${label} could not be resolved` }
      if (
        normalizedPathIsInside(canonical, versionDirCanonical) ||
        normalizedPathIsInside(versionDirCanonical, canonical)
      ) {
        return { protected: true, reason: `protected ${label}` }
      }
    }
    return { protected: false, reason: null }
  }

  /** Verifies the pinned version cache folder is a real directory (not a
   *  symlink/junction) whose realpath stays inside the cache root. */
  private async inspectCacheVersionDir(
    cachePath: string
  ): Promise<{ ok: true; dir: string; dirExists: boolean } | { ok: false; reason: string }> {
    const root = this.cacheRoot()
    if (!root) return { ok: false, reason: 'cache root unavailable' }
    const rootCanonical = await this.canonicalizePath(root)
    if (!rootCanonical) return { ok: false, reason: 'cache root could not be resolved' }
    let rootInfo
    try {
      rootInfo = await lstat(root)
    } catch (error) {
      if (errorCodeOf(error) !== 'ENOENT') {
        return {
          ok: false,
          reason: `cache root could not be inspected: ${this.cleanupErrorReason(error)}`
        }
      }
      rootInfo = null
    }
    if (rootInfo && (rootInfo.isSymbolicLink() || !rootInfo.isDirectory())) {
      return { ok: false, reason: 'cache root is not a real directory' }
    }
    const dir = dirname(cachePath)
    let dirInfo
    try {
      dirInfo = await lstat(dir)
    } catch (error) {
      if (errorCodeOf(error) === 'ENOENT') return { ok: true, dir, dirExists: false }
      return {
        ok: false,
        reason: `version cache directory could not be inspected: ${this.cleanupErrorReason(error)}`
      }
    }
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      return { ok: false, reason: 'version cache path is not a real directory' }
    }
    const dirCanonical = await this.canonicalizePath(dir)
    if (!dirCanonical) {
      return { ok: false, reason: 'version cache directory could not be resolved' }
    }
    if (!normalizedPathIsStrictlyInside(dirCanonical, rootCanonical)) {
      return { ok: false, reason: 'version cache directory is outside the cache root' }
    }
    return { ok: true, dir, dirExists: true }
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

  private async refreshCacheScan(): Promise<void> {
    const scan = await this.listOldCacheVersions()
    this.oldCacheVersions = scan.versions
    this.oldCacheError = scan.error
  }

  /** Lists version-named, non-symlink folders under the cache root other than
   *  the pinned version, with their recursive regular-file byte size. */
  private async listOldCacheVersions(): Promise<{
    versions: HelperCacheVersionInfo[]
    error: string | null
  }> {
    const root = this.cacheRoot()
    if (!root) return { versions: [], error: null }
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch (error) {
      if (errorCodeOf(error) === 'ENOENT') return { versions: [], error: null }
      return { versions: [], error: this.cleanupErrorReason(error) }
    }
    const out: HelperCacheVersionInfo[] = []
    for (const entry of entries) {
      const name = entry.name
      if (name === this.version) continue
      if (!isHelperVersionDirName(name)) continue
      const full = join(root, name)
      let info
      try {
        info = await lstat(full)
      } catch {
        continue
      }
      if (info.isSymbolicLink() || !info.isDirectory()) continue
      const protection = await this.protectionReasonForVersionDir(full)
      if (protection.protected) continue
      out.push({ version: name, bytes: await this.directoryBytes(full) })
    }
    out.sort((a, b) => a.version.localeCompare(b.version))
    return { versions: out, error: null }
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

  private cleanupErrorReason(error: unknown): string {
    const message = describeError(error, this.getLanguage())
    const code = errorCodeOf(error)
    const text = code && !message.includes(code) ? `${code}: ${message}` : message
    return clipTail(text, 200)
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
      skippedFiles.push({ version, file, reason: this.cleanupErrorReason(error) })
      return false
    }
  }

  private busyCleanupResult(reason = 'helper operation in progress'): HelperCleanupResult {
    return {
      removedVersions: [],
      skippedVersions: [],
      freedBytes: 0,
      skippedFiles: [],
      skippedReasons: [],
      error: reason
    }
  }

  /** Removes one old version folder without following symlinks and without
   *  touching anything outside `rootCanonical`. Re-lstats/re-resolves entries
   *  before every removal and re-reads the current custom/running helper path;
   *  encountering a symlink escaping the root or an out-of-root path aborts
   *  this version (skipped with a reason). Unremovable entries are skipped and
   *  reported instead of aborting the whole cleanup. */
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

    const abortVersion = (reason: string): void => {
      aborted = true
      skippedReasons.push({ version, reason })
    }

    const verifyRealDirectory = async (target: string): Promise<string | null> => {
      let info
      try {
        info = await lstat(target)
      } catch (error) {
        return `lstat failed: ${this.cleanupErrorReason(error)}`
      }
      if (info.isSymbolicLink() || !info.isDirectory()) return 'not a real directory'
      const canonical = await this.canonicalizePath(target)
      if (!canonical) return 'could not resolve real path'
      if (!normalizedPathIsStrictlyInside(canonical, rootCanonical)) {
        return 'outside cache root'
      }
      return null
    }

    // Pre-validate the whole version tree before deleting anything so a
    // symlink escaping the cache root (or a protected custom path) skips the
    // version cleanly instead of leaving it partially deleted.
    const validateTree = async (current: string): Promise<string | null> => {
      const dirIssue = await verifyRealDirectory(current)
      if (dirIssue) return dirIssue
      const protection = await this.protectionReasonForVersionDir(dir)
      if (protection.protected) return protection.reason ?? 'protected path'
      let entries
      try {
        entries = await readdir(current, { withFileTypes: true })
      } catch (error) {
        return `readdir failed: ${this.cleanupErrorReason(error)}`
      }
      for (const entry of entries) {
        const full = join(current, entry.name)
        let info
        try {
          info = await lstat(full)
        } catch (error) {
          if (errorCodeOf(error) === 'ENOENT') continue
          return `lstat failed: ${this.cleanupErrorReason(error)}`
        }
        const canonical = await this.canonicalizePath(full)
        if (!canonical) return 'entry could not be resolved'
        if (!normalizedPathIsStrictlyInside(canonical, rootCanonical)) {
          return 'entry is outside cache root'
        }
        if (info.isSymbolicLink()) continue
        if (info.isDirectory()) {
          const issue = await validateTree(full)
          if (issue) return issue
        } else if (!info.isFile()) {
          return 'entry is not a regular file'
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
        abortVersion(protection.reason ?? 'protected path')
        return false
      }
      let entries
      try {
        entries = await readdir(current, { withFileTypes: true })
      } catch (error) {
        skippedFiles.push({
          version,
          file: this.relativeToVersion(dir, current),
          reason: this.cleanupErrorReason(error)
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
          abortVersion(entryProtection.reason ?? 'protected path')
          allRemoved = false
          break
        }
        let info
        try {
          info = await lstat(full)
        } catch (error) {
          if (errorCodeOf(error) === 'ENOENT') continue
          allRemoved = false
          skippedFiles.push({ version, file: rel, reason: this.cleanupErrorReason(error) })
          continue
        }
        const canonical = await this.canonicalizePath(full)
        if (!canonical) {
          abortVersion('entry could not be resolved')
          allRemoved = false
          break
        }
        if (!normalizedPathIsStrictlyInside(canonical, rootCanonical)) {
          abortVersion('entry is outside cache root')
          allRemoved = false
          break
        }
        if (info.isSymbolicLink()) {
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
          skippedFiles.push({ version, file: rel, reason: this.cleanupErrorReason(error) })
          continue
        }
        if (latest.isSymbolicLink()) {
          abortVersion('entry changed to a symbolic link')
          allRemoved = false
          break
        }
        if (!latest.isFile()) {
          abortVersion('entry is not a regular file')
          allRemoved = false
          break
        }
        const latestCanonical = await this.canonicalizePath(full)
        if (!latestCanonical || !normalizedPathIsStrictlyInside(latestCanonical, rootCanonical)) {
          abortVersion('entry is outside cache root')
          allRemoved = false
          break
        }
        try {
          await this.deleteFileImpl(full)
          freedBytes += latest.size
        } catch (error) {
          allRemoved = false
          skippedFiles.push({ version, file: rel, reason: this.cleanupErrorReason(error) })
        }
      }
      if (aborted) return false
      if (allRemoved) {
        const finalDirIssue = await verifyRealDirectory(current)
        if (finalDirIssue) {
          abortVersion(finalDirIssue)
          return false
        }
        try {
          await this.deleteDirImpl(current)
        } catch (error) {
          allRemoved = false
          skippedFiles.push({
            version,
            file: this.relativeToVersion(dir, current),
            reason: this.cleanupErrorReason(error)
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
    if (this.redownloading || this.cleaning) return this.busyCleanupResult()
    if (this.phase === 'downloading' || this.phase === 'verifying' || this.phase === 'starting') {
      return this.busyCleanupResult('helper busy')
    }
    const result: HelperCleanupResult = {
      removedVersions: [],
      skippedVersions: [],
      freedBytes: 0,
      skippedFiles: [],
      skippedReasons: []
    }
    const root = this.cacheRoot()
    if (!root) {
      await this.refreshCacheScan()
      result.error = 'cache root unavailable'
      return result
    }
    this.cleaning = true
    try {
      let entries: Dirent[]
      try {
        entries = await readdir(root, { withFileTypes: true })
      } catch (error) {
        if (errorCodeOf(error) !== 'ENOENT') {
          const reason = this.cleanupErrorReason(error)
          await this.refreshCacheScan()
          result.error = reason
          return result
        }
        entries = []
      }
      const rootCanonical = await this.canonicalizePath(root)
      if (!rootCanonical) {
        await this.refreshCacheScan()
        result.error = 'cache root could not be resolved'
        return result
      }
      const names = entries
        .map((entry) => entry.name)
        .filter((name) => name !== this.version && isHelperVersionDirName(name))
        .sort()
      for (const name of names) {
        // Re-confirm the pinned version is never part of the deletion list.
        if (name === this.version || !isHelperVersionDirName(name)) continue
        const full = join(root, name)
        let info
        try {
          info = await lstat(full)
        } catch (error) {
          if (errorCodeOf(error) === 'ENOENT') continue
          result.skippedVersions.push(name)
          result.skippedReasons.push({ version: name, reason: this.cleanupErrorReason(error) })
          continue
        }
        if (info.isSymbolicLink()) {
          result.skippedVersions.push(name)
          result.skippedReasons.push({ version: name, reason: 'symbolic link (not followed)' })
          continue
        }
        if (!info.isDirectory()) continue
        // Re-read the current custom/running path before every version folder.
        const protection = await this.protectionReasonForVersionDir(full)
        if (protection.protected) {
          result.skippedVersions.push(name)
          result.skippedReasons.push({ version: name, reason: protection.reason ?? 'protected path' })
          continue
        }
        const outcome = await this.removeVersionDir(rootCanonical, name, full)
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

  /**
   * User-triggered "重新下载 Helper": stops a running helper, deletes only the
   * pinned version's cached binary, then re-downloads from that version's
   * official Release, verifies SHA-256 and starts it. Never throws; failures
   * land in `status.lastError` and leave the panel in the not-installed state
   * when the old file was already removed.
   */
  async redownload(): Promise<HelperRedownloadResult> {
    if (
      this.redownloading ||
      this.cleaning ||
      this.phase === 'downloading' ||
      this.phase === 'verifying' ||
      this.phase === 'starting'
    ) {
      return { ok: false, status: this.getStatus() }
    }
    if (!this.platform || !this.supported) {
      await this.detect()
      return { ok: false, status: this.getStatus() }
    }
    if (this.customPath) {
      // A custom path is never deleted or replaced by the cache download.
      await this.detect()
      if (this.phase === 'ready') {
        const status = await this.start()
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
    this.redownloading = true
    try {
      if (this.running || this.active) {
        const stopped = await this.stopWithConfirmation('redownload')
        this.readyAt = null
        if (!stopped.exited) {
          this.setError(
            this.templateError('stop_failed', {
              titleKey: 'helper.error.stopFailed.title',
              messageKey: 'helper.error.stopFailed.message'
            })
          )
          this.emitChange('redownload-error')
          return { ok: false, status: this.getStatus() }
        }
      }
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
              messageVars: { detail: safety.reason }
            },
            { detail: cachePath }
          )
        )
        this.emitChange('redownload-error')
        return { ok: false, status: this.getStatus() }
      }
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
                messageVars: { detail: describeError(error, this.getLanguage()) }
              },
              { detail: cachePath }
            )
            // The old file is still on disk: re-detect so the panel shows the
            // cached state instead of "not installed", and clear readyAt.
            await this.detectInternal()
            this.readyAt = null
            this.setErrorInfo(failureInfo, 'error')
            this.emitChange('redownload-error')
            return { ok: false, status: this.getStatus() }
          }
        }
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
      const status = await this.downloadAndEnableInternal()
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
    if (this.redownloading || this.cleaning) return this.getStatus()
    return this.downloadAndEnableInternal()
  }

  private async downloadAndEnableInternal(): Promise<HelperStatusView> {
    if (this.running) {
      this.phase = 'running'
      return this.getStatus()
    }
    if (this.phase === 'downloading' || this.phase === 'verifying' || this.phase === 'starting') {
      return this.getStatus()
    }
    if (!this.platform || !this.supported) {
      await this.detect()
      return this.getStatus()
    }

    if (this.customPath) {
      await this.detect()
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
      this.setError(
        this.templateError(
          'cache_write_failed',
          {
            titleKey: 'helper.error.cacheUnsafe.title',
            messageKey: 'helper.error.cacheUnsafe.message',
            messageVars: { detail: safety.reason }
          },
          { detail: cachePath }
        )
      )
      this.emitChange('download-error')
      return this.getStatus()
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

    try {
      const buffer = await this.downloadBytes(url)

      // 1. Write the downloaded bytes to a temp file next to the cache target.
      const writeSafety = await this.inspectCacheVersionDir(cachePath)
      if (!writeSafety.ok) {
        this.setError(
          this.templateError(
            'cache_write_failed',
            {
              titleKey: 'helper.error.cacheUnsafe.title',
              messageKey: 'helper.error.cacheUnsafe.message',
              messageVars: { detail: writeSafety.reason }
            },
            { detail: cachePath }
          )
        )
        this.emitChange('download-error')
        return this.getStatus()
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

      // 3. Move into the cache directory (replacing an older verified copy).
      const replaceSafety = await this.inspectCacheVersionDir(cachePath)
      if (!replaceSafety.ok) {
        await unlink(tempPath).catch(() => {})
        tempCreated = false
        this.setError(
          this.templateError(
            'cache_write_failed',
            {
              titleKey: 'helper.error.cacheUnsafe.title',
              messageKey: 'helper.error.cacheUnsafe.message',
              messageVars: { detail: replaceSafety.reason }
            },
            { detail: cachePath }
          )
        )
        this.emitChange('download-error')
        return this.getStatus()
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

      // 4. Make it executable on macOS.
      if (!isNodeWindows(this.nodePlatform)) {
        try {
          await chmod(cachePath, 0o755)
        } catch (error) {
          this.log(`chmod Helper 失败（继续）：${describeError(error)}`)
        }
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
    if (this.redownloading || this.cleaning) return this.getStatus()
    return this.startInternal()
  }

  private async startInternal(): Promise<HelperStatusView> {
    if (this.running || this.phase === 'starting' || this.active) return this.getStatus()
    if (this.phase !== 'ready' || !this.binaryPath) {
      await this.detect()
      if (this.phase !== 'ready' || !this.binaryPath) return this.getStatus()
    }
    const binaryPath = this.binaryPath!
    if (this.source === 'cache') {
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
      if (!digest || actual.toLowerCase() !== digest.toLowerCase()) {
        await unlink(binaryPath).catch(() => {})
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
    this.phase = 'starting'
    this.lastError = null
    this.running = false
    this.emitChange('starting')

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

  /** Same as `stop`, but also reports whether the OS child was confirmed
   *  exited (false when the handle had to be forgotten before reaping). */
  private async stopWithConfirmation(
    reason = 'stop'
  ): Promise<{ status: HelperStatusView; exited: boolean }> {
    const proc = this.active
    this.stopRequested = true
    if (!proc) {
      this.running = false
      this.pid = null
      this.stopRequested = false
      return { status: this.getStatus(), exited: true }
    }
    proc.stopping = true
    if (proc.ready) {
      this.writeMessage(proc, { type: 'shutdown', reason })
    }
    try {
      proc.child.stdin?.end()
    } catch {
      // Ignore a closed pipe.
    }
    let exited = proc.exited
    if (!proc.exited) await this.waitForExit(proc, this.stopTimeoutMs)
    if (proc.exited) exited = true
    if (!proc.exited) {
      try {
        proc.child.kill('SIGTERM')
      } catch {
        this.finalizeProcess(proc, true)
      }
      await this.waitForExit(proc, 500)
      if (proc.exited) exited = true
    }
    if (!proc.exited) {
      try {
        proc.child.kill('SIGKILL')
      } catch {
        this.finalizeProcess(proc, true)
      }
      await this.waitForExit(proc, 300)
      if (proc.exited) exited = true
    }
    if (!proc.exited) {
      // The OS did not reap it in time; forget the handle so start() can retry.
      this.finalizeProcess(proc, true)
    }
    this.stopRequested = false
    if (this.active === null) {
      this.running = false
      this.pid = null
      if (this.phase !== 'error') this.phase = this.binaryPath ? 'ready' : 'idle'
      this.emitChange('stopped')
    }
    return { status: this.getStatus(), exited }
  }

  /** Stops, re-detects (custom path may have changed) and starts again if ready. */
  async restart(): Promise<HelperStatusView> {
    if (this.redownloading || this.cleaning) return this.getStatus()
    await this.stop('restart')
    await this.detect()
    if (this.phase === 'ready') return this.start()
    return this.getStatus()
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

  /** Releases the manager's handle and process-exit hook without pretending
   *  the OS process has already exited (a later real exit still cleans up). */
  private detachActiveProcess(proc: ActiveProcess): void {
    this.clearReadyTimer(proc)
    try {
      process.removeListener('exit', proc.onProcessExit)
    } catch {
      // Ignore.
    }
    if (this.active === proc) {
      this.active = null
      this.running = false
      this.pid = null
      proc.decoder.reset()
    }
    const waiters = proc.exitWaiters.splice(0)
    for (const waiter of waiters) waiter()
  }

  private terminateFatalProcess(proc: ActiveProcess): void {
    if (this.active !== proc) return
    if (proc.ready) {
      this.writeMessage(proc, { type: 'shutdown', reason: 'fatal' })
    }
    this.clearReadyTimer(proc)
    try {
      proc.child.stdin?.end()
    } catch {
      // Ignore a closed pipe.
    }
    try {
      proc.child.kill('SIGTERM')
    } catch {
      // Ignore; detaching below still releases the handle.
    }
    const graceMs = Math.max(200, Math.min(this.stopTimeoutMs, 500))
    proc.terminateTimer = setTimeout(() => {
      proc.terminateTimer = null
      if (proc.exited) return
      try {
        proc.child.kill('SIGKILL')
      } catch {
        // Process already gone.
      }
    }, graceMs)
    this.detachActiveProcess(proc)
    this.settleReady(proc)
  }

  private onReadyTimeout(proc: ActiveProcess): void {
    if (this.active !== proc || proc.exited || proc.ready) return
    proc.readyTimer = null
    this.log('Helper 在限定时间内未发送 ready，终止进程。')
    try {
      proc.child.kill('SIGTERM')
    } catch {
      // Ignore.
    }
    proc.pendingError = null
    this.setError(
      classifyLaunchFailure({
        platform: this.platform ?? this.nodePlatform,
        reason: 'timeout_ready',
        stderr: proc.stderrTail,
        binaryPath: this.binaryPath ?? undefined
      })
    )
    this.finalizeProcess(proc, true)
    this.settleReady(proc)
    this.emitChange('ready-timeout')
  }

  private onChildError(proc: ActiveProcess, error: Error): void {
    if (proc.exited || this.active !== proc) return
    this.log(`Helper 进程错误：${describeError(error)}`)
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
    this.clearReadyTimer(proc)
    this.clearTerminateTimer(proc)
    const wasReady = proc.ready
    const wasStopping = proc.stopping || this.stopRequested
    const pending = proc.pendingError
    const wasFatal = proc.fatal
    const stderr = proc.stderrTail
    this.finalizeProcess(proc, false)

    if (wasFatal) {
      // The fatal error was already reported and the handle was released when
      // the message arrived; a later natural exit must be a silent no-op.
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
    if (this.active !== proc) return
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
