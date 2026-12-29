import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  HelperManager,
  MAX_DOWNLOAD_REDIRECTS,
  isAllowedDownloadUrl,
  normalizePathForComparison,
  normalizedPathIsInside,
  sha256Hex,
  type FetchBodyLike,
  type FetchResponseLike,
  type HelperManagerOptions
} from '../src/helper-manager'
import {
  HELPER_SHA256,
  HELPER_VERSION,
  helperAssetName,
  helperCachePath,
  helperDataRoot,
  helperDownloadUrl,
  type ChecksumManifest
} from '../src/helper-manifest'
import {
  MAX_LINE_BYTES,
  decodeWorkerLine,
  encodeWorkerMessage,
  fitSnapshotMessage,
  type HelperToWorkerMessage,
  type SnapshotMessage
} from '../src/protocol'
import type { IslandItemView } from '../src/types'
import { isHelperNotInstalled } from '../src/panel/render'
import { FakeChild, createFakeFetch, createFakeSpawn, makeResponse, waitFor } from './helpers/fakes'

const GOOD_BYTES = Buffer.from('ELF-fake-helper-binary-v0.2.4-\u0000\u0001\u0002-payload')
const GOOD_DIGEST = sha256Hex(GOOD_BYTES)

const EXPECTED_024_DIGESTS: Record<'win32-x64' | 'darwin-arm64' | 'darwin-x64', string> = {
  'win32-x64': '76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43',
  'darwin-arm64': 'd57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4',
  'darwin-x64': '143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3'
}

function hostDefaultDigest(): string | null {
  if (process.platform === 'win32' && process.arch === 'x64') return EXPECTED_024_DIGESTS['win32-x64']
  if (process.platform === 'darwin' && process.arch === 'arm64') return EXPECTED_024_DIGESTS['darwin-arm64']
  if (process.platform === 'darwin' && process.arch === 'x64') return EXPECTED_024_DIGESTS['darwin-x64']
  return null
}

let tempRoot = ''

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'agent-island-test-'))
})

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true })
  tempRoot = ''
})

function winEnv() {
  return { LOCALAPPDATA: tempRoot, HOME: tempRoot }
}

function cachePath(platform: 'win32-x64' | 'darwin-arm64' | 'darwin-x64' = 'win32-x64'): string {
  const result = helperCachePath(platform, HELPER_VERSION, { env: winEnv(), homeDir: tempRoot, platform: platform.startsWith('win32') ? 'win32' : 'darwin' })
  if (!result) throw new Error('cache path unavailable')
  return result
}

function readyManifest(digest = GOOD_DIGEST, platform: 'win32-x64' | 'darwin-arm64' | 'darwin-x64' = 'win32-x64'): ChecksumManifest {
  return { [HELPER_VERSION]: { [platform]: digest } }
}

function placeholderManifest(): ChecksumManifest {
  return { [HELPER_VERSION]: { 'win32-x64': '', 'darwin-arm64': '', 'darwin-x64': '' } }
}

function makeManager(options: Partial<HelperManagerOptions> = {}): {
  manager: HelperManager
  changes: string[]
  messages: HelperToWorkerMessage[]
  logs: string[]
} {
  const changes: string[] = []
  const messages: HelperToWorkerMessage[] = []
  const logs: string[] = []
  const manager = new HelperManager({
    platform: 'win32-x64',
    nodePlatform: 'win32',
    env: winEnv(),
    homeDir: tempRoot,
    now: () => 1_700_000_000_000,
    log: (m) => logs.push(m),
    onChange: (r) => changes.push(r),
    onMessage: (m) => messages.push(m),
    readyTimeoutMs: 500,
    stopTimeoutMs: 30,
    fetchTimeoutMs: 500,
    ...options
  })
  return { manager, changes, messages, logs }
}

async function createCustomBinary(contents = GOOD_BYTES, name = 'custom-helper.exe'): Promise<string> {
  const file = path.join(tempRoot, name)
  await writeFile(file, contents)
  // Simulated macOS/Linux launches require an executable file on POSIX hosts.
  if (process.platform !== 'win32') await chmod(file, 0o755)
  return file
}

async function preloadCache(bytes: Buffer = GOOD_BYTES, platform: 'win32-x64' | 'darwin-arm64' | 'darwin-x64' = 'win32-x64'): Promise<string> {
  const dest = cachePath(platform)
  await mkdir(path.dirname(dest), { recursive: true })
  await writeFile(dest, bytes)
  return dest
}

async function partFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir).catch(() => [])
  return entries.filter((name) => name.includes('.part-'))
}

function binRoot(platform: 'win32-x64' | 'darwin-arm64' | 'darwin-x64' = 'win32-x64'): string {
  const root = helperDataRoot({
    platform: platform.startsWith('win32') ? 'win32' : 'darwin',
    env: winEnv(),
    homeDir: tempRoot
  })
  if (!root) throw new Error('cache root unavailable')
  return root
}

async function writeCacheEntry(relativePath: string, contents: Buffer | string): Promise<string> {
  const full = path.join(binRoot(), relativePath)
  await mkdir(path.dirname(full), { recursive: true })
  await writeFile(full, contents)
  return full
}

async function linkDir(target: string, link: string): Promise<boolean> {
  try {
    await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch (error) {
    if (process.platform === 'win32') return false
    throw error
  }
}

describe('HelperManager detect', () => {
  it('reports unsupported platforms without touching the disk', async () => {
    const { manager } = makeManager({ platform: null })
    const status = await manager.detect()
    expect(status).toMatchObject({ supported: false, platform: null, phase: 'error', running: false })
    expect(status.lastError?.code).toBe('unsupported_platform')
    expect(status.lastError?.unsignedGuidance).toBe(false)
  })

  it('starts idle with a placeholder manifest and no cache', async () => {
    const { manager } = makeManager({ manifest: placeholderManifest() })
    const status = await manager.detect()
    expect(status).toMatchObject({
      phase: 'idle',
      supported: true,
      platform: 'win32-x64',
      version: HELPER_VERSION,
      binaryPath: null,
      source: 'none',
      cached: false,
      manifestReady: false,
      manifestDigest: null,
      running: false
    })
    expect(status.summary).toContain('校验清单')
  })

  it('accepts a verified cache file and reports ready', async () => {
    const dest = await preloadCache()
    const { manager } = makeManager({ manifest: readyManifest() })
    const status = await manager.detect()
    expect(status).toMatchObject({
      phase: 'ready',
      source: 'cache',
      cached: true,
      binaryPath: dest,
      manifestReady: true,
      manifestDigest: GOOD_DIGEST,
      running: false
    })
    expect(status.lastError).toBeNull()
  })

  it('re-hashes a cache file, deletes it and rejects on mismatch', async () => {
    const dest = await preloadCache(Buffer.from('tampered bytes'))
    const { manager } = makeManager({ manifest: readyManifest() })
    const status = await manager.detect()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('checksum_mismatch')
    expect(status.binaryPath).toBeNull()
    expect(status.source).toBe('none')
    expect(status.lastError?.detail).toContain(GOOD_DIGEST)
    await expect(stat(dest)).rejects.toThrow()
  })

  it('refuses to trust a cache file while the manifest is a placeholder', async () => {
    const dest = await preloadCache()
    const { manager } = makeManager({ manifest: placeholderManifest() })
    const status = await manager.detect()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('manifest_placeholder')
    expect(status.binaryPath).toBeNull()
    expect(status.source).toBe('none')
    // The file is not deleted, just never executed.
    await expect(stat(dest)).resolves.toBeTruthy()
  })

  it('reports a missing cache directory env as cache_unavailable', async () => {
    const { manager } = makeManager({ env: {}, homeDir: '', manifest: readyManifest() })
    const status = await manager.detect()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('cache_unavailable')
    expect(status.binaryPath).toBeNull()
  })

  it('handles a custom binary path without downloading or hashing', async () => {
    const custom = await createCustomBinary()
    let fetchCalled = false
    const { manager } = makeManager({
      manifest: placeholderManifest(),
      customBinaryPath: custom,
      fetch: async () => {
        fetchCalled = true
        throw new Error('fetch must not be called for a custom path')
      }
    })
    const status = await manager.detect()
    expect(status).toMatchObject({
      phase: 'ready',
      source: 'custom',
      cached: false,
      binaryPath: custom,
      customPath: custom,
      manifestReady: false
    })
    expect(status.lastError).toBeNull()
    expect(fetchCalled).toBe(false)
  })

  it('reports missing and non-executable custom paths clearly', async () => {
    const missing = path.join(tempRoot, 'does-not-exist.exe')
    const { manager: missingManager } = makeManager({ customBinaryPath: missing })
    const missingStatus = await missingManager.detect()
    expect(missingStatus.phase).toBe('error')
    expect(missingStatus.lastError?.code).toBe('custom_path_missing')
    expect(missingStatus.lastError?.message).toContain('does-not-exist.exe')

    const existing = await createCustomBinary(GOOD_BYTES, 'not-exec-helper')
    const { manager: nonExec } = makeManager({
      platform: 'darwin-arm64',
      nodePlatform: 'darwin',
      customBinaryPath: existing,
      checkExecutable: async () => false
    })
    const nonExecStatus = await nonExec.detect()
    expect(nonExecStatus.phase).toBe('error')
    expect(nonExecStatus.lastError?.code).toBe('custom_path_not_executable')
    expect(nonExecStatus.binaryPath).toBe(existing)
  })

  it('setCustomPath switches between custom and cache resolution', async () => {
    const { manager } = makeManager({ manifest: readyManifest() })
    const dest = await preloadCache()
    await manager.detect()
    expect(manager.getStatus().source).toBe('cache')
    const custom = await createCustomBinary(Buffer.from('different bytes'), 'other-helper.exe')
    manager.setCustomPath(custom)
    const customStatus = await manager.detect()
    expect(customStatus).toMatchObject({ source: 'custom', binaryPath: custom })
    expect(customStatus.binaryPath).not.toBe(dest)
    manager.setCustomPath('')
    const back = await manager.detect()
    expect(back).toMatchObject({ source: 'cache', binaryPath: dest })
  })
})

describe('HelperManager download, verify and cache', () => {
  it('refuses to download when the manifest is a placeholder, without any network access', async () => {
    const fetch = createFakeFetch(() => {
      throw new Error('network must not be touched while the manifest is a placeholder')
    })
    const spawn = createFakeSpawn()
    const { manager, changes } = makeManager({
      manifest: placeholderManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('manifest_placeholder')
    expect(status.lastError?.message).toContain('不会下载或执行未校验文件')
    expect(status.running).toBe(false)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toEqual([])
    expect(changes).toContain('download-refused')
  })

  it('ships the backfilled v0.2.4 default manifest without touching the network on detect', async () => {
    const fetch = createFakeFetch(() => {
      throw new Error('detect must not fetch')
    })
    const spawn = createFakeSpawn()
    const { manager } = makeManager({ fetch: fetch.fetch, spawn: spawn.spawn })
    const status = await manager.detect()
    expect(status).toMatchObject({
      phase: 'idle',
      version: '0.2.4',
      manifestReady: true,
      manifestDigest: EXPECTED_024_DIGESTS['win32-x64']
    })
    expect(status.lastError).toBeNull()
    expect(HELPER_SHA256['0.2.4']).toEqual(EXPECTED_024_DIGESTS)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toEqual([])

    for (const platform of ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const) {
      const perPlatform = makeManager({
        platform,
        nodePlatform: platform.startsWith('win32') ? 'win32' : 'darwin',
        fetch: fetch.fetch,
        spawn: spawn.spawn
      })
      const perStatus = await perPlatform.manager.detect()
      expect(perStatus.phase).toBe('idle')
      expect(perStatus.manifestReady).toBe(true)
      expect(perStatus.manifestDigest).toBe(EXPECTED_024_DIGESTS[platform])
    }

    const hostDigest = hostDefaultDigest()
    if (hostDigest) {
      const hostCase = makeManager({
        platform: undefined,
        nodePlatform: process.platform,
        arch: process.arch,
        fetch: fetch.fetch,
        spawn: spawn.spawn
      })
      const hostStatus = await hostCase.manager.detect()
      expect(hostStatus.manifestReady).toBe(true)
      expect(hostStatus.manifestDigest).toBe(hostDigest)
    }
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toEqual([])
  })

  it('starts the v0.2.4 download from the Release URL with the default manifest, rejects mismatched bytes, and refuses injected empty or malformed manifests', async () => {
    const fetch = createFakeFetch(() => makeResponse(Buffer.from('not-the-verified-helper')))
    const spawn = createFakeSpawn()
    const { manager } = makeManager({ fetch: fetch.fetch, spawn: spawn.spawn })
    const status = await manager.downloadAndEnable()
    expect(fetch.urls).toEqual([helperDownloadUrl('0.2.4', 'win32-x64')])
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('checksum_mismatch')
    expect(status.running).toBe(false)
    expect(status.manifestReady).toBe(true)
    expect(status.manifestDigest).toBe(EXPECTED_024_DIGESTS['win32-x64'])
    expect(spawn.records).toEqual([])
    expect(await partFiles(path.dirname(cachePath()))).toEqual([])

    const manifests: ChecksumManifest[] = [
      { '0.2.4': { 'win32-x64': '', 'darwin-arm64': '', 'darwin-x64': '' } },
      { '0.2.4': { 'win32-x64': 'not-hex', 'darwin-arm64': 'a'.repeat(63), 'darwin-x64': 'z'.repeat(64) } },
      { '0.2.4': { 'win32-x64': `sha256:${GOOD_DIGEST}`, 'darwin-arm64': `${GOOD_DIGEST}00`, 'darwin-x64': 'a'.repeat(65) } }
    ]
    for (const manifest of manifests) {
      const fetch = createFakeFetch(() => {
        throw new Error('must not fetch')
      })
      const spawn = createFakeSpawn()
      const { manager, changes } = makeManager({ manifest, fetch: fetch.fetch, spawn: spawn.spawn })
      const status = await manager.downloadAndEnable()
      expect(status.phase).toBe('error')
      expect(status.lastError?.code).toBe('manifest_placeholder')
      expect(status.running).toBe(false)
      expect(status.manifestReady).toBe(false)
      expect(status.version).toBe('0.2.4')
      expect(fetch.urls).toEqual([])
      expect(spawn.records).toEqual([])
      expect(changes).toContain('download-refused')
    }
  })

  it('downloads, verifies SHA-256 from disk, moves atomically to the cache and starts the helper', async () => {
    const dest = cachePath()
    const dir = path.dirname(dest)
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const stdinLines: string[] = []
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = true
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager, changes, messages } = makeManager({ manifest: readyManifest(), fetch: fetch.fetch, spawn: spawn.spawn })
    manager.setConfig({ visible: true, visibility: 'when-minimized', dockEdge: 'right', monitorBot: true })
    manager.setTheme('dark')
    manager.setSnapshot({
      type: 'snapshot',
      seq: 3,
      generatedAt: 123,
      counts: { working: 0, blocked: 0, waiting: 0, done: 0, failed: 0, unreadDone: 0, needsYou: 0, total: 0 },
      items: []
    })

    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('running')
    expect(status.running).toBe(true)
    expect(status.pid).toBe(4242)
    expect(status.binaryPath).toBe(dest)
    expect(status.source).toBe('cache')
    expect(status.cached).toBe(true)
    expect(status.helperVersion).toBe('0.2.4')
    expect(status.readyAt).toBe(1_700_000_000_000)
    expect(status.lastError).toBeNull()

    expect(fetch.urls).toEqual([helperDownloadUrl(HELPER_VERSION, 'win32-x64')])
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    expect(await partFiles(dir)).toEqual([])
    expect(changes).toEqual(expect.arrayContaining(['downloading', 'verifying', 'verified', 'ready']))
    expect(messages.map((m) => m.type)).toContain('ready')

    expect(spawn.records).toHaveLength(1)
    const record = spawn.records[0]
    expect(record.command).toBe(dest)
    expect(record.args).toEqual([])
    expect(record.options).toMatchObject({ shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })

    // On `ready` the manager flushes config, theme and snapshot over NDJSON.
    const written = record.child.stdinChunks.join('')
    const lines = written.split('\n').filter(Boolean)
    expect(lines.map((line) => JSON.parse(line).type)).toEqual(['config', 'theme', 'snapshot'])
    expect(JSON.parse(lines[0])).toMatchObject({ type: 'config', visible: true, visibility: 'when-minimized', dockEdge: 'right', monitorBot: true, locale: 'zh-CN' })
    expect(JSON.parse(lines[1])).toEqual({ type: 'theme', mode: 'dark' })
    expect(JSON.parse(lines[2])).toMatchObject({ type: 'snapshot', seq: 3, generatedAt: 123 })
    stdinLines.push(written)

    // Stopping sends shutdown and closes stdin; the fake helper exits on EOF.
    await manager.stop('test')
    expect(manager.getStatus()).toMatchObject({ running: false, pid: null, phase: 'ready' })
    expect(record.child.kills).toEqual([])
    const afterStop = record.child.stdinChunks.join('')
    expect(afterStop).toContain('"type":"shutdown"')
    expect(record.child.stdinEnded).toBe(true)

    await manager.dispose()
  })

  it('deletes the temp file and rejects on checksum mismatch, without executing anything', async () => {
    const dest = cachePath()
    const dir = path.dirname(dest)
    const tampered = Buffer.from(GOOD_BYTES)
    tampered[0] ^= 0xff
    const fetch = createFakeFetch(() => makeResponse(tampered))
    const spawn = createFakeSpawn()
    const { manager, changes } = makeManager({ manifest: readyManifest(), fetch: fetch.fetch, spawn: spawn.spawn })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('error')
    expect(status.running).toBe(false)
    expect(status.lastError?.code).toBe('checksum_mismatch')
    expect(status.lastError?.detail).toContain(`expected ${GOOD_DIGEST}`)
    expect(status.lastError?.detail).toContain(`actual   ${sha256Hex(tampered)}`)
    expect(status.binaryPath).toBeNull()
    expect(spawn.records).toEqual([])
    expect(changes).toContain('verifying')
    expect(changes).toContain('checksum-mismatch')
    await expect(stat(dest)).rejects.toThrow()
    expect(await partFiles(dir)).toEqual([])
  })

  it('deletes the temp file on a match too (moved atomically, no leftovers)', async () => {
    const dest = cachePath()
    const dir = path.dirname(dest)
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ manifest: readyManifest(), fetch: fetch.fetch, spawn: spawn.spawn })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('running')
    const entries = await readdir(dir)
    expect(entries).toEqual([helperAssetName('win32-x64')])
    await expect(readFile(path.join(dir, entries[0]))).resolves.toEqual(GOOD_BYTES)
    await manager.dispose()
  })

  it('replaces a stale cached copy after the download verifies', async () => {
    const dest = await preloadCache(Buffer.from('old copy'))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const { manager } = makeManager({ manifest: readyManifest(), fetch: fetch.fetch, spawn: spawn.spawn })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('running')
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    await manager.dispose()
  })

  it('rejects HTTP errors, empty bodies, oversized payloads and fetch exceptions', async () => {
    const cases: { name: string; fetch: ReturnType<typeof createFakeFetch>['fetch']; code: string; titleIncludes: string }[] = [
      {
        name: 'http 404',
        fetch: createFakeFetch(() => makeResponse(Buffer.from('not found'), { ok: false, status: 404, contentLength: '9' })).fetch,
        code: 'download_failed',
        titleIncludes: '下载 Helper 失败'
      },
      {
        name: 'empty body',
        fetch: createFakeFetch(() => makeResponse(new Uint8Array(0), { contentLength: '0' })).fetch,
        code: 'download_failed',
        titleIncludes: '为空'
      },
      {
        name: 'declared content-length too big',
        fetch: createFakeFetch(() => makeResponse(GOOD_BYTES, { contentLength: '999999' })).fetch,
        code: 'download_failed',
        titleIncludes: '过大'
      },
      {
        name: 'actual body too big',
        fetch: createFakeFetch(() => makeResponse(Buffer.alloc(64, 1), { contentLength: null })).fetch,
        code: 'download_failed',
        titleIncludes: '过大'
      },
      {
        name: 'aborted fetch',
        fetch: createFakeFetch(() => {
          const error = new Error('The operation was aborted')
          error.name = 'AbortError'
          throw error
        }).fetch,
        code: 'download_failed',
        titleIncludes: '超时'
      }
    ]
    for (const testCase of cases) {
      const spawn = createFakeSpawn()
      const { manager } = makeManager({ manifest: readyManifest(), fetch: testCase.fetch, spawn: spawn.spawn, maxDownloadBytes: 32 })
      const status = await manager.downloadAndEnable()
      expect(status.phase, testCase.name).toBe('error')
      expect(status.lastError?.code, testCase.name).toBe(testCase.code)
      expect(status.lastError?.title, testCase.name).toContain(testCase.titleIncludes)
      expect(spawn.records, testCase.name).toEqual([])
      expect(await partFiles(path.dirname(cachePath())), testCase.name).toEqual([])
    }
  })

  it('uses the custom path for downloadAndEnable without fetching', async () => {
    const custom = await createCustomBinary()
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch')
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, fetch: fetch.fetch, spawn: spawn.spawn })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('running')
    expect(fetch.urls).toEqual([])
    expect(spawn.records[0].command).toBe(custom)
    await manager.dispose()
  })

  it('downloads the platform-specific asset for darwin-arm64', async () => {
    const dest = cachePath('darwin-arm64')
    const fetch = createFakeFetch((url) => {
      expect(url).toBe('https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/orca-agent-island-helper-darwin-arm64')
      return makeResponse(GOOD_BYTES)
    })
    const spawn = createFakeSpawn((child) => child.sendReady('darwin-arm64', '0.2.4'))
    const { manager } = makeManager({
      platform: 'darwin-arm64',
      nodePlatform: 'darwin',
      manifest: readyManifest(GOOD_DIGEST, 'darwin-arm64'),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('running')
    expect(status.binaryPath).toBe(dest)
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    const info = await stat(dest)
    expect(info.size).toBe(GOOD_BYTES.length)
    await manager.dispose()
  })
})

describe('HelperManager redownload (Issue #56)', () => {
  it('stops a running helper, replaces only the pinned cached binary and restarts', async () => {
    const dest = cachePath()
    const dir = path.dirname(dest)
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager, changes } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const first = await manager.downloadAndEnable()
    expect(first.phase).toBe('running')
    const oldVersionFile = await writeCacheEntry(path.join('0.1.0', 'old-helper.exe'), 'old')
    // Corrupt the cached binary while the helper keeps running.
    await writeFile(dest, Buffer.from('corrupted-cache'))

    const result = await manager.redownload()
    const status = result.status
    expect(result.ok).toBe(true)
    expect(status.phase).toBe('running')
    expect(status.running).toBe(true)
    expect(status.version).toBe(HELPER_VERSION)
    expect(status.manifestDigest).toBe(GOOD_DIGEST)
    expect(status.helperVersion).toBe('0.2.4')
    expect(status.lastError).toBeNull()
    expect(spawn.records).toHaveLength(2)
    expect(spawn.records[0].child.stdinEnded).toBe(true)
    expect(spawn.records[0].child.stdinChunks.join('')).toContain('"type":"shutdown"')
    expect(spawn.records[1].command).toBe(dest)
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    await expect(readFile(oldVersionFile, 'utf8')).resolves.toBe('old')
    expect(fetch.urls).toEqual([
      helperDownloadUrl(HELPER_VERSION, 'win32-x64'),
      helperDownloadUrl(HELPER_VERSION, 'win32-x64')
    ])
    expect(changes).toContain('cache-removed')
    expect(await partFiles(dir)).toEqual([])
    await manager.dispose()
  })

  it('recovers a corrupted cache file via redownload', async () => {
    const dest = await preloadCache(Buffer.from('tampered bytes'))
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const broken = await manager.detect()
    expect(broken.phase).toBe('error')
    expect(broken.lastError?.code).toBe('checksum_mismatch')
    await expect(stat(dest)).rejects.toThrow()

    const result = await manager.redownload()
    expect(result.ok).toBe(true)
    expect(result.status.phase).toBe('running')
    expect(result.status.running).toBe(true)
    expect(result.status.binaryPath).toBe(dest)
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    expect(spawn.records).toHaveLength(1)
    await manager.dispose()
  })

  it('leaves the panel not-installed with the readable download error when the download fails after deletion', async () => {
    const dest = await preloadCache()
    const fetch = createFakeFetch(() =>
      makeResponse(Buffer.from('not found'), { ok: false, status: 404, contentLength: '9' })
    )
    const spawn = createFakeSpawn()
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    expect((await manager.detect()).phase).toBe('ready')
    const result = await manager.redownload()
    const status = result.status
    expect(result.ok).toBe(false)
    expect(status.phase).toBe('error')
    expect(status.running).toBe(false)
    expect(status.binaryPath).toBeNull()
    expect(status.source).toBe('none')
    expect(status.cached).toBe(false)
    expect(status.lastError?.code).toBe('download_failed')
    expect(status.lastError?.title).toContain('下载 Helper 失败')
    expect(status.lastError?.message).toContain('404')
    await expect(stat(dest)).rejects.toThrow()
    expect(spawn.records).toEqual([])
  })

  it('refuses a placeholder manifest without deleting the cached binary or fetching', async () => {
    const dest = await preloadCache()
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch')
    })
    const { manager } = makeManager({ manifest: placeholderManifest(), fetch: fetch.fetch })
    const result = await manager.redownload()
    expect(result.ok).toBe(false)
    expect(result.status.phase).toBe('error')
    expect(result.status.lastError?.code).toBe('manifest_placeholder')
    expect(fetch.urls).toEqual([])
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
  })

  it('never deletes or downloads over a custom helper path', async () => {
    const custom = await createCustomBinary()
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch')
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      customBinaryPath: custom,
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    await manager.detect()
    const result = await manager.redownload()
    expect(result.ok).toBe(true)
    expect(result.status.phase).toBe('running')
    expect(result.status.source).toBe('custom')
    expect(fetch.urls).toEqual([])
    await expect(readFile(custom)).resolves.toEqual(GOOD_BYTES)
    await manager.dispose()
  })

  it('reports cache_delete_failed when unlinking the cached binary fails, keeps the cached state and clears readyAt', async () => {
    const dest = await preloadCache()
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn()
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      deleteFile: async (target) => {
        if (path.resolve(target) === path.resolve(dest)) {
          throw Object.assign(new Error('file is locked'), { code: 'EBUSY' })
        }
        await unlink(target)
      }
    })
    expect((await manager.detect()).phase).toBe('ready')
    const result = await manager.redownload()
    expect(result.ok).toBe(false)
    expect(result.status.phase).toBe('error')
    expect(result.status.lastError?.code).toBe('cache_delete_failed')
    expect(result.status.lastError?.title).toContain('当前版本')
    expect(result.status.lastError?.message).toContain('file is locked')
    expect(result.status.source).toBe('cache')
    expect(result.status.binaryPath).toBe(dest)
    expect(result.status.readyAt).toBeNull()
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toEqual([])
  })

  it('aborts without deleting or starting when the old process is not confirmed exited', async () => {
    const dest = cachePath()
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      child.autoExitOnKill = false
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    const first = await manager.downloadAndEnable()
    expect(first.phase).toBe('running')
    await writeFile(dest, Buffer.from('keep-me-until-confirmed-exit'))

    const result = await manager.redownload()
    expect(result.ok).toBe(false)
    expect(result.status.lastError?.code).toBe('stop_failed')
    expect(result.status.lastError?.title).toContain('无法停止')
    await expect(readFile(dest, 'utf8')).resolves.toBe('keep-me-until-confirmed-exit')
    expect(spawn.records).toHaveLength(1)
    expect(fetch.urls).toHaveLength(1)
  })

  it('does not interleave restart, detect, start or cleanup while redownloading', async () => {
    const dest = await preloadCache()
    const oldFile = await writeCacheEntry(path.join('0.1.0', 'old.bin'), Buffer.alloc(12, 1))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    let releaseFetch: (() => void) | null = null
    const fetch = createFakeFetch(
      () =>
        new Promise<FetchResponseLike>((resolve) => {
          releaseFetch = () => resolve(makeResponse(GOOD_BYTES))
        })
    )
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    await manager.detect()
    expect((await manager.start()).phase).toBe('running')
    expect(spawn.records).toHaveLength(1)

    const redownloadPromise = manager.redownload()
    await waitFor(() => releaseFetch !== null)
    expect(manager.getStatus().phase).toBe('downloading')

    const restartStatus = await manager.restart()
    expect(restartStatus.phase).toBe('downloading')
    const detectStatus = await manager.detect()
    expect(detectStatus.phase).toBe('downloading')
    const startStatus = await manager.start()
    expect(startStatus.phase).toBe('downloading')
    const cleanup = await manager.cleanOldVersions()
    expect(cleanup.error).toBeTruthy()
    expect(cleanup.removedVersions).toEqual([])
    await expect(stat(oldFile)).resolves.toBeTruthy()
    expect(spawn.records).toHaveLength(1)

    releaseFetch!()
    const result = await redownloadPromise
    expect(result.ok).toBe(true)
    expect(result.status.phase).toBe('running')
    expect(spawn.records).toHaveLength(2)
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    await manager.dispose()
  })

  it('refuses to delete when the pinned version folder is a symlink/junction and leaves external files intact', async () => {
    const outsideDir = path.join(tempRoot, 'outside-current-version')
    await mkdir(outsideDir, { recursive: true })
    const external = path.join(outsideDir, helperAssetName('win32-x64'))
    await writeFile(external, GOOD_BYTES)
    const versionDir = path.dirname(cachePath())
    await mkdir(path.dirname(versionDir), { recursive: true })
    expect(await linkDir(outsideDir, versionDir)).toBe(true)
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch when the cache folder is unsafe')
    })
    const spawn = createFakeSpawn()
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const result = await manager.redownload()
    expect(result.ok).toBe(false)
    expect(result.status.lastError?.code).toBe('cache_delete_failed')
    expect(result.status.lastError?.code).toBe('cache_delete_failed')
    expect(result.status.lastError?.message).toContain('不是真实目录')
    await expect(readFile(external)).resolves.toEqual(GOOD_BYTES)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toEqual([])

    const download = await manager.downloadAndEnable()
    expect(download.phase).toBe('error')
    expect(download.lastError?.code).toBe('cache_write_failed')
    await expect(readFile(external)).resolves.toEqual(GOOD_BYTES)
    expect(fetch.urls).toEqual([])
  })

  it('keeps cached status and clears readyAt when redownload is refused by the cache-folder safety check', async () => {
    const outsideDir = path.join(tempRoot, 'outside-current-version-status')
    await mkdir(outsideDir, { recursive: true })
    const external = path.join(outsideDir, helperAssetName('win32-x64'))
    await writeFile(external, GOOD_BYTES)
    const versionDir = path.dirname(cachePath())
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch when the cache folder is unsafe')
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    await preloadCache()
    await manager.detect()
    expect((await manager.start()).phase).toBe('running')
    expect(manager.getStatus().readyAt).not.toBeNull()
    // Swap the pinned version folder for a symlink/junction to an external
    // directory while the helper is running.
    await rm(versionDir, { recursive: true, force: true })
    expect(await linkDir(outsideDir, versionDir)).toBe(true)

    const result = await manager.redownload()
    const status = result.status
    expect(result.ok).toBe(false)
    expect(status.lastError?.code).toBe('cache_delete_failed')
    expect(status.phase).toBe('error')
    expect(status.running).toBe(false)
    expect(status.readyAt).toBeNull()
    expect(status.binaryPath).toBe(path.join(versionDir, helperAssetName('win32-x64')))
    expect(status.source).toBe('cache')
    expect(status.cached).toBe(true)
    expect(isHelperNotInstalled(status)).toBe(false)
    await expect(readFile(external)).resolves.toEqual(GOOD_BYTES)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toHaveLength(1)
    await manager.dispose()
  })
})

describe('HelperManager old-version cache cleanup (Issue #56)', () => {
  it('normalizes paths case-insensitively on Windows/macOS and case-sensitively elsewhere', () => {
    const winA = normalizePathForComparison('C:\\Temp\\Foo\\Helper.EXE', 'win32')
    const winB = normalizePathForComparison('c:/temp/foo/helper.exe', 'win32')
    expect(winA).toBe(winB)
    expect(normalizedPathIsInside(winA, normalizePathForComparison('C:\\Temp\\Foo', 'win32'))).toBe(true)
    const macA = normalizePathForComparison('/Library/Application Support/App', 'darwin')
    const macB = normalizePathForComparison('/library/application support/app', 'darwin')
    expect(macA).toBe(macB)
    const linuxA = normalizePathForComparison('/tmp/Foo/Helper', 'linux')
    const linuxB = normalizePathForComparison('/tmp/foo/helper', 'linux')
    expect(linuxA).not.toBe(linuxB)
  })

  it('lists and removes only old version folders, keeping the current version and running helper', async () => {
    const dest = await preloadCache()
    const currentDir = path.dirname(dest)
    const old1 = await writeCacheEntry(path.join('0.1.0', 'helper.exe'), Buffer.alloc(100, 1))
    const old2 = await writeCacheEntry(
      path.join('0.2.0', 'nested', 'helper.exe'),
      Buffer.alloc(200, 2)
    )
    const nonVersionDir = await writeCacheEntry(path.join('notes', 'readme.txt'), 'keep')
    const versionFile = await writeCacheEntry('9.9.9', 'file, not folder')
    const outside = path.join(tempRoot, 'outside.txt')
    await writeFile(outside, 'outside')
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    await manager.detect()
    expect(manager.getStatus().oldCacheVersions).toEqual([
      { version: '0.1.0', bytes: 100, status: 'removable' },
      { version: '0.2.0', bytes: 200, status: 'removable' }
    ])
    expect(manager.getStatus().oldCacheError).toBeNull()
    const started = await manager.start()
    expect(started.phase).toBe('running')

    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual(['0.1.0', '0.2.0'])
    expect(result.skippedVersions).toEqual([])
    expect(result.skippedFiles).toEqual([])
    expect(result.skippedReasons).toEqual([])
    expect(result.error).toBeUndefined()
    expect(result.freedBytes).toBe(300)
    expect(manager.getStatus().running).toBe(true)
    expect(spawn.records[0].child.stdinEnded).toBe(false)
    expect(spawn.records[0].child.kills).toEqual([])
    expect(manager.getStatus().oldCacheVersions).toEqual([])
    await expect(stat(old1)).rejects.toThrow()
    await expect(stat(old2)).rejects.toThrow()
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    await expect(stat(currentDir)).resolves.toBeTruthy()
    await expect(stat(nonVersionDir)).resolves.toBeTruthy()
    await expect(stat(versionFile)).resolves.toBeTruthy()
    await expect(readFile(outside, 'utf8')).resolves.toBe('outside')
    await manager.dispose()
  })

  it('skips a version containing a symlink/junction that escapes the cache root and never deletes outside files', async () => {
    const dest = await preloadCache()
    const outsideDir = path.join(tempRoot, 'outside-precious')
    await mkdir(outsideDir, { recursive: true })
    const precious = path.join(outsideDir, 'precious.txt')
    await writeFile(precious, 'precious')
    const oldDir = path.join(binRoot(), '0.1.0')
    await mkdir(oldDir, { recursive: true })
    const oldBin = path.join(oldDir, 'old.bin')
    await writeFile(oldBin, Buffer.alloc(50, 1))
    const innerLink = path.join(oldDir, 'link-to-outside')
    const binLink = path.join(binRoot(), '0.3.0')
    expect(await linkDir(outsideDir, innerLink)).toBe(true)
    expect(await linkDir(outsideDir, binLink)).toBe(true)
    const { manager } = makeManager({ manifest: readyManifest() })
    await manager.detect()
    const listed = manager.getStatus().oldCacheVersions ?? []
    expect(listed.map((entry) => entry.version)).toEqual(['0.1.0', '0.3.0'])
    expect(listed[0]).toMatchObject({ version: '0.1.0', bytes: 50, status: 'removable' })
    expect(listed[1]).toMatchObject({
      version: '0.3.0',
      bytes: 0,
      status: 'skipped',
      reasonCode: 'symbolic_link'
    })

    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual([])
    expect(result.skippedVersions).toEqual(['0.1.0', '0.3.0'])
    expect(result.freedBytes).toBe(0)
    expect(result.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.1.0', code: 'outside_cache_root' }),
        expect.objectContaining({ version: '0.3.0', code: 'symbolic_link' })
      ])
    )
    await expect(readFile(oldBin)).resolves.toEqual(Buffer.alloc(50, 1))
    await expect(stat(oldDir)).resolves.toBeTruthy()
    await expect(readFile(precious, 'utf8')).resolves.toBe('precious')
    await expect(stat(binLink)).resolves.toBeTruthy()
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
  })

  it('skips unremovable files, reports them and continues without throwing', async () => {
    const dest = await preloadCache()
    const locked = await writeCacheEntry(path.join('0.1.0', 'locked.bin'), Buffer.alloc(10, 1))
    const removable = await writeCacheEntry(path.join('0.1.0', 'removable.bin'), Buffer.alloc(20, 2))
    const other = await writeCacheEntry(path.join('0.1.1', 'ok.bin'), Buffer.alloc(30, 3))
    const { manager } = makeManager({
      manifest: readyManifest(),
      deleteFile: async (target) => {
        if (path.basename(target) === 'locked.bin') {
          throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
        }
        await unlink(target)
      }
    })
    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual(['0.1.1'])
    expect(result.skippedVersions).toEqual(['0.1.0'])
    expect(result.skippedFiles).toHaveLength(1)
    expect(result.skippedFiles[0]).toMatchObject({
      version: '0.1.0',
      file: 'locked.bin',
      code: 'remove_failed'
    })
    expect(result.skippedFiles[0].detail).toContain('permission denied')
    expect(result.freedBytes).toBe(50)
    await expect(stat(locked)).resolves.toBeTruthy()
    await expect(stat(removable)).rejects.toThrow()
    await expect(stat(other)).rejects.toThrow()
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
  })

  it('cleans cache old versions while leaving a custom helper path untouched', async () => {
    const customDir = path.join(tempRoot, 'custom')
    await mkdir(customDir, { recursive: true })
    const custom = path.join(customDir, 'my-helper.exe')
    await writeFile(custom, GOOD_BYTES)
    const oldFile = await writeCacheEntry(path.join('0.1.0', 'helper.exe'), Buffer.alloc(40, 1))
    const { manager } = makeManager({
      customBinaryPath: custom,
      manifest: readyManifest(),
      checkExecutable: async () => true
    })
    const detected = await manager.detect()
    expect(detected.source).toBe('custom')
    expect(detected.oldCacheVersions).toEqual([{ version: '0.1.0', bytes: 40, status: 'removable' }])
    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual(['0.1.0'])
    expect(result.skippedVersions).toEqual([])
    await expect(stat(oldFile)).rejects.toThrow()
    await expect(readFile(custom)).resolves.toEqual(GOOD_BYTES)

    // A custom path that happens to live inside an old version folder is protected too.
    const protectedCustom = await writeCacheEntry(
      path.join('0.2.0', 'custom-helper.exe'),
      GOOD_BYTES
    )
    const { manager: protectedManager } = makeManager({
      customBinaryPath: protectedCustom,
      manifest: readyManifest(),
      checkExecutable: async () => true
    })
    const protectedStatus = await protectedManager.detect()
    expect(protectedStatus.oldCacheVersions).toEqual([
      {
        version: '0.2.0',
        bytes: GOOD_BYTES.length,
        status: 'protected',
        reasonCode: 'protected_custom_path'
      }
    ])
    const protectedResult = await protectedManager.cleanOldVersions()
    expect(protectedResult.removedVersions).toEqual([])
    expect(protectedResult.skippedVersions).toEqual(['0.2.0'])
    expect(protectedResult.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.2.0', code: 'protected_custom_path' })
      ])
    )
    await expect(readFile(protectedCustom)).resolves.toEqual(GOOD_BYTES)
  })

  it('skips the old version when a custom path differs only by case', async () => {
    const customFile = await writeCacheEntry(path.join('0.1.0', 'Custom-Helper.EXE'), GOOD_BYTES)
    // Change the case of both the file name and the directory components.
    const upperCasePath = customFile.toUpperCase()
    expect(upperCasePath).not.toBe(customFile)
    const { manager } = makeManager({
      platform: 'win32-x64',
      nodePlatform: 'win32',
      customBinaryPath: upperCasePath,
      manifest: readyManifest(),
      checkExecutable: async () => true
    })
    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual([])
    expect(result.skippedVersions).toEqual(['0.1.0'])
    expect(result.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.1.0', code: 'protected_custom_path' })
      ])
    )
    await expect(readFile(customFile)).resolves.toEqual(GOOD_BYTES)
  })

  it('skips the old version when a custom path is reached through a directory link (symlink on POSIX, junction on Windows)', async () => {
    const customFile = await writeCacheEntry(path.join('0.1.0', 'custom-helper.exe'), GOOD_BYTES)
    const link = path.join(tempRoot, 'link-to-old-version')
    expect(await linkDir(path.dirname(customFile), link)).toBe(true)
    const linkedCustom = path.join(link, 'custom-helper.exe')
    const { manager } = makeManager({
      customBinaryPath: linkedCustom,
      manifest: readyManifest(),
      checkExecutable: async () => true
    })
    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual([])
    expect(result.skippedVersions).toEqual(['0.1.0'])
    expect(result.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.1.0', code: 'protected_custom_path' })
      ])
    )
    await expect(readFile(customFile)).resolves.toEqual(GOOD_BYTES)
  })

  it('skips the old version when a custom path reaches it through a junction/symlink to the version parent', async () => {
    const customFile = await writeCacheEntry(path.join('0.2.0', 'custom-helper.exe'), GOOD_BYTES)
    const link = path.join(tempRoot, 'junction-to-bin-root')
    expect(await linkDir(binRoot(), link)).toBe(true)
    const linkedCustom = path.join(link, '0.2.0', 'custom-helper.exe')
    const { manager } = makeManager({
      customBinaryPath: linkedCustom,
      manifest: readyManifest(),
      checkExecutable: async () => true
    })
    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual([])
    expect(result.skippedVersions).toEqual(['0.2.0'])
    expect(result.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.2.0', code: 'protected_custom_path' })
      ])
    )
    await expect(readFile(customFile)).resolves.toEqual(GOOD_BYTES)
  })

  it('re-reads the custom path before each version folder and skips a version protected mid-cleanup', async () => {
    const first = await writeCacheEntry(path.join('0.1.0', 'a.bin'), Buffer.alloc(10, 1))
    const protectedFile = await writeCacheEntry(path.join('0.2.0', 'b.bin'), Buffer.alloc(20, 2))
    let manager: HelperManager
    const { manager: created } = makeManager({
      manifest: readyManifest(),
      deleteFile: async (target) => {
        await unlink(target)
        if (path.basename(target) === 'a.bin') {
          manager.setCustomPath(protectedFile)
        }
      }
    })
    manager = created
    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual(['0.1.0'])
    expect(result.skippedVersions).toEqual(['0.2.0'])
    expect(result.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.2.0', code: 'protected_custom_path' })
      ])
    )
    await expect(stat(first)).rejects.toThrow()
    await expect(readFile(protectedFile)).resolves.toEqual(Buffer.alloc(20, 2))
  })

  it('reports a readable error when the cache root cannot be read instead of treating it as empty', async () => {
    const root = binRoot()
    await mkdir(path.dirname(root), { recursive: true })
    await writeFile(root, 'not a directory')
    const { manager } = makeManager({ manifest: readyManifest() })
    const status = await manager.detect()
    expect(status.oldCacheVersions).toEqual([])
    expect(status.oldCacheError).toBeTruthy()
    const result = await manager.cleanOldVersions()
    expect(result.error).toBeTruthy()
    expect(result.removedVersions).toEqual([])
    expect(result.skippedVersions).toEqual([])
  })

  it('uses the configurable platform for the Windows symlink-removal fallback', async () => {
    const setup = async () => {
      const shared = path.join(binRoot(), 'shared')
      await mkdir(shared, { recursive: true })
      const target = path.join(shared, 'keep.bin')
      await writeFile(target, Buffer.alloc(5, 1))
      const oldDir = path.join(binRoot(), '0.1.0')
      await mkdir(oldDir, { recursive: true })
      const link = path.join(oldDir, 'link')
      expect(await linkDir(shared, link)).toBe(true)
      return { target, link }
    }
    const { target: targetWin, link: linkWin } = await setup()
    const dirCallsWin: string[] = []
    const { manager: winManager } = makeManager({
      nodePlatform: 'win32',
      manifest: readyManifest(),
      deleteFile: async (target) => {
        if (path.basename(target) === 'link') {
          throw Object.assign(new Error('EISDIR'), { code: 'EISDIR' })
        }
        await unlink(target)
      },
      deleteDir: async (target) => {
        dirCallsWin.push(target)
        if (path.basename(target) === 'link') await unlink(target)
        else await rmdir(target)
      }
    })
    const winResult = await winManager.cleanOldVersions()
    expect(winResult.removedVersions).toEqual(['0.1.0'])
    expect(winResult.skippedFiles).toEqual([])
    expect(dirCallsWin.some((target) => path.basename(target) === 'link')).toBe(true)
    await expect(stat(targetWin)).resolves.toBeTruthy()
    await expect(stat(linkWin)).rejects.toThrow()

    await rm(binRoot(), { recursive: true, force: true })
    const { target: targetPosix, link: linkPosix } = await setup()
    const dirCallsPosix: string[] = []
    const { manager: posixManager } = makeManager({
      nodePlatform: 'darwin',
      manifest: readyManifest(),
      deleteFile: async (target) => {
        if (path.basename(target) === 'link') {
          throw Object.assign(new Error('EISDIR'), { code: 'EISDIR' })
        }
        await unlink(target)
      },
      deleteDir: async (target) => {
        dirCallsPosix.push(target)
        await rmdir(target)
      }
    })
    const posixResult = await posixManager.cleanOldVersions()
    expect(posixResult.removedVersions).toEqual([])
    expect(posixResult.skippedVersions).toEqual(['0.1.0'])
    expect(posixResult.skippedFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.1.0', file: 'link' })
      ])
    )
    expect(dirCallsPosix.some((target) => path.basename(target) === 'link')).toBe(false)
    await expect(readFile(targetPosix)).resolves.toEqual(Buffer.alloc(5, 1))
    await expect(stat(linkPosix)).resolves.toBeTruthy()
  })
})

describe('HelperManager second-round gate hardening (Issue #56)', () => {
  it('refuses to list or clean when the cache root itself is a symlink/junction', async () => {
    const outsideRoot = path.join(tempRoot, 'outside-bin-root')
    const oldDir = path.join(outsideRoot, '0.1.0')
    await mkdir(oldDir, { recursive: true })
    const externalFile = path.join(oldDir, 'old.bin')
    await writeFile(externalFile, Buffer.alloc(32, 1))
    const root = binRoot()
    await mkdir(path.dirname(root), { recursive: true })
    expect(await linkDir(outsideRoot, root)).toBe(true)
    const { manager } = makeManager({ manifest: readyManifest() })
    const status = await manager.detect()
    expect(status.oldCacheError).toBe('cache_root_symlink')
    expect(status.oldCacheVersions).toEqual([])
    const result = await manager.cleanOldVersions()
    expect(result.error).toBe('cache_root_symlink')
    expect(result.removedVersions).toEqual([])
    expect(result.skippedVersions).toEqual([])
    await expect(readFile(externalFile)).resolves.toEqual(Buffer.alloc(32, 1))
    await expect(stat(oldDir)).resolves.toBeTruthy()
  })

  it('serializes two simultaneous downloadAndEnable calls', async () => {
    let releaseFetch: (() => void) | null = null
    const fetch = createFakeFetch(
      () =>
        new Promise<FetchResponseLike>((resolve) => {
          releaseFetch = () => resolve(makeResponse(GOOD_BYTES))
        })
    )
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const first = manager.downloadAndEnable()
    const second = manager.downloadAndEnable()
    await waitFor(() => releaseFetch !== null)
    expect(fetch.urls).toHaveLength(1)
    const secondStatus = await second
    expect(secondStatus.running).toBe(false)
    releaseFetch!()
    const firstStatus = await first
    expect(firstStatus.phase).toBe('running')
    expect(fetch.urls).toHaveLength(1)
    expect(spawn.records).toHaveLength(1)
    await manager.dispose()
  })

  it('serializes downloadAndEnable and redownload in either order', async () => {
    let releaseFetch: (() => void) | null = null
    const fetch = createFakeFetch(
      () =>
        new Promise<FetchResponseLike>((resolve) => {
          releaseFetch = () => resolve(makeResponse(GOOD_BYTES))
        })
    )
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    await preloadCache()
    const redownloadPromise = manager.redownload()
    const downloadStatus = await manager.downloadAndEnable()
    expect(downloadStatus.running).toBe(false)
    await waitFor(() => releaseFetch !== null)
    expect(fetch.urls).toHaveLength(1)
    releaseFetch!()
    const redownloadResult = await redownloadPromise
    expect(redownloadResult.ok).toBe(true)
    expect(fetch.urls).toHaveLength(1)
    expect(spawn.records).toHaveLength(1)
    await manager.dispose()

    await rm(binRoot(), { recursive: true, force: true })
    let releaseFetch2: (() => void) | null = null
    const fetch2 = createFakeFetch(
      () =>
        new Promise<FetchResponseLike>((resolve) => {
          releaseFetch2 = () => resolve(makeResponse(GOOD_BYTES))
        })
    )
    const spawn2 = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager: manager2 } = makeManager({
      manifest: readyManifest(),
      fetch: fetch2.fetch,
      spawn: spawn2.spawn
    })
    const downloadPromise = manager2.downloadAndEnable()
    const blockedRedownload = await manager2.redownload()
    expect(blockedRedownload.ok).toBe(false)
    await waitFor(() => releaseFetch2 !== null)
    expect(fetch2.urls).toHaveLength(1)
    releaseFetch2!()
    const downloadResult = await downloadPromise
    expect(downloadResult.phase).toBe('running')
    expect(fetch2.urls).toHaveLength(1)
    expect(spawn2.records).toHaveLength(1)
    await manager2.dispose()
  })

  it('rejects redownload while start is in progress', async () => {
    const dest = await preloadCache()
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn()
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      readyTimeoutMs: 1000
    })
    await manager.detect()
    const startPromise = manager.start()
    await waitFor(() => spawn.records.length === 1 && manager.getStatus().phase === 'starting')
    const result = await manager.redownload()
    expect(result.ok).toBe(false)
    expect(result.status.phase).toBe('starting')
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toHaveLength(1)
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    spawn.records[0].child.exit(0, null)
    await startPromise
    await manager.dispose()
  })

  it('treats a kill error as unconfirmed exit, keeps the record and allows retry after real exit', async () => {
    const dest = cachePath()
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    const first = await manager.downloadAndEnable()
    expect(first.phase).toBe('running')
    await writeFile(dest, Buffer.from('keep-on-stop-failure'))
    const firstChild = spawn.records[0].child
    firstChild.kill = () => {
      throw Object.assign(new Error('kill failed'), { code: 'EPERM' })
    }
    const result = await manager.redownload()
    expect(result.ok).toBe(false)
    expect(result.status.lastError?.code).toBe('stop_failed')
    await expect(readFile(dest, 'utf8')).resolves.toBe('keep-on-stop-failure')
    expect(spawn.records).toHaveLength(1)

    const blockedStart = await manager.start()
    expect(blockedStart.running).toBe(false)
    expect(spawn.records).toHaveLength(1)
    const blockedRestart = await manager.restart()
    expect(blockedRestart.lastError?.code).toBe('stop_failed')
    expect(spawn.records).toHaveLength(1)

    firstChild.kill = (signal?: NodeJS.Signals | number) => {
      firstChild.kills.push(signal)
      const sig = typeof signal === 'string' ? signal : 'SIGTERM'
      queueMicrotask(() => firstChild.exit(null, sig))
      return true
    }
    const retry = await manager.redownload()
    expect(retry.ok).toBe(true)
    expect(retry.status.phase).toBe('running')
    expect(spawn.records).toHaveLength(2)
    await manager.dispose()
  })

  it('treats a child error during stop as unconfirmed exit', async () => {
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    expect((await manager.downloadAndEnable()).phase).toBe('running')
    const firstChild = spawn.records[0].child
    firstChild.kill = () => {
      firstChild.emitProcessEvent('error', new Error('child error during stop'))
      return false
    }
    const result = await manager.redownload()
    expect(result.ok).toBe(false)
    expect(result.status.lastError?.code).toBe('stop_failed')
    expect(spawn.records).toHaveLength(1)
    const blocked = await manager.start()
    expect(blocked.running).toBe(false)
    firstChild.exit(null, 'SIGTERM')
    await waitFor(() => manager.getStatus().pid === null)
    await manager.dispose()
  })

  it('escalates ready timeout to SIGKILL and tracks the child until it exits before redownload', async () => {
    const dest = await preloadCache()
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child, index) => {
      if (index === 0) {
        child.autoExitOnStdinEnd = false
        child.autoExitOnKill = false
        child.kill = (signal?: NodeJS.Signals | number) => {
          child.kills.push(signal)
          if (signal === 'SIGKILL') {
            queueMicrotask(() => child.exit(null, 'SIGKILL'))
          }
          return true
        }
      } else {
        child.sendReady('win32-x64', '0.2.4')
      }
    })
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      readyTimeoutMs: 20,
      stopTimeoutMs: 20
    })
    const timedOut = await manager.start()
    expect(timedOut.phase).toBe('error')
    expect(timedOut.lastError?.code).toBe('ready_timeout')
    await waitFor(() => spawn.records[0].child.kills.includes('SIGKILL'))
    await waitFor(() => manager.getStatus().pid === null)
    const result = await manager.redownload()
    expect(result.ok).toBe(true)
    expect(result.status.phase).toBe('running')
    expect(spawn.records).toHaveLength(2)
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    await manager.dispose()
  })

  it('aborts redownload when a new custom path appears during download', async () => {
    const dest = await preloadCache()
    const customFile = path.join(tempRoot, 'new-custom-helper.exe')
    await writeFile(customFile, GOOD_BYTES)
    let releaseFetch: (() => void) | null = null
    const fetch = createFakeFetch(
      () =>
        new Promise<FetchResponseLike>((resolve) => {
          releaseFetch = () => resolve(makeResponse(GOOD_BYTES))
        })
    )
    const spawn = createFakeSpawn()
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const redownloadPromise = manager.redownload()
    await waitFor(() => releaseFetch !== null)
    manager.setCustomPath(customFile)
    releaseFetch!()
    const result = await redownloadPromise
    expect(result.ok).toBe(false)
    expect(result.status.lastError?.code).toBe('custom_path_changed')
    await expect(stat(dest)).rejects.toThrow()
    expect(fetch.urls).toHaveLength(1)
    expect(spawn.records).toEqual([])
  })

  it('uses a read-only probe after delete failure and never unlinks a corrupted cache file', async () => {
    const tampered = Buffer.from('corrupted-cache-file')
    const dest = await preloadCache(tampered)
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn()
    const deleteCalls: string[] = []
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      deleteFile: async (target) => {
        deleteCalls.push(target)
        throw Object.assign(new Error('file is locked'), { code: 'EBUSY' })
      }
    })
    const result = await manager.redownload()
    expect(result.ok).toBe(false)
    expect(result.status.lastError?.code).toBe('cache_delete_failed')
    expect(result.status.source).toBe('cache')
    expect(result.status.binaryPath).toBe(dest)
    expect(result.status.cached).toBe(true)
    expect(deleteCalls).toEqual([dest])
    await expect(readFile(dest)).resolves.toEqual(tampered)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toEqual([])
  })

  it('does not read or delete external files through a junction during detect/start', async () => {
    const outsideDir = path.join(tempRoot, 'outside-junction-checksum')
    await mkdir(outsideDir, { recursive: true })
    const external = path.join(outsideDir, helperAssetName('win32-x64'))
    const tampered = Buffer.from('tampered-external-binary')
    await writeFile(external, tampered)
    const versionDir = path.dirname(cachePath())
    await mkdir(path.dirname(versionDir), { recursive: true })
    expect(await linkDir(outsideDir, versionDir)).toBe(true)
    const spawn = createFakeSpawn()
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    const detected = await manager.detect()
    expect(detected.phase).toBe('error')
    expect(detected.lastError?.code).toBe('cache_write_failed')
    await expect(readFile(external)).resolves.toEqual(tampered)
    const started = await manager.start()
    expect(started.phase).toBe('error')
    expect(started.lastError?.code).toBe('cache_write_failed')
    expect(spawn.records).toEqual([])
    await expect(readFile(external)).resolves.toEqual(tampered)
  })

  it('refuses start without reading or deleting when the version folder becomes a junction after detect', async () => {
    const outsideDir = path.join(tempRoot, 'outside-junction-after-detect')
    await mkdir(outsideDir, { recursive: true })
    const external = path.join(outsideDir, helperAssetName('win32-x64'))
    const tampered = Buffer.from('tampered-external-after-detect')
    await writeFile(external, tampered)
    const versionDir = path.dirname(cachePath())
    await preloadCache()
    const spawn = createFakeSpawn()
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    expect((await manager.detect()).phase).toBe('ready')
    await rm(versionDir, { recursive: true, force: true })
    expect(await linkDir(outsideDir, versionDir)).toBe(true)
    const started = await manager.start()
    expect(started.phase).toBe('error')
    expect(started.lastError?.code).toBe('cache_write_failed')
    expect(spawn.records).toEqual([])
    await expect(readFile(external)).resolves.toEqual(tampered)
  })

  it('returns success when redownload is called with a running custom Helper', async () => {
    const custom = await createCustomBinary()
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch for a custom path')
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      customBinaryPath: custom,
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    await manager.detect()
    expect((await manager.start()).phase).toBe('running')
    const result = await manager.redownload()
    expect(result.ok).toBe(true)
    expect(result.status.phase).toBe('running')
    expect(result.status.running).toBe(true)
    expect(spawn.records).toHaveLength(1)
    expect(fetch.urls).toEqual([])
    await manager.dispose()
  })
})

describe('HelperManager third-round gate hardening (Issue #56)', () => {
  it('rejects list/cleanup/detect/redownload/download/start when the orca-agent-island ancestor is a link', async () => {
    const outside = path.join(tempRoot, 'outside-ancestor')
    const externalOld = path.join(outside, 'bin', '0.1.0', 'old.bin')
    await mkdir(path.dirname(externalOld), { recursive: true })
    await writeFile(externalOld, Buffer.alloc(24, 1))
    const mid = path.join(tempRoot, 'orca-agent-island')
    expect(await linkDir(outside, mid)).toBe(true)
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch when an ancestor is a link')
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const detected = await manager.detect()
    expect(detected.oldCacheError).toBe('cache_ancestor_symlink')
    expect(detected.oldCacheVersions).toEqual([])
    expect(detected.lastError?.code).toBe('cache_write_failed')
    expect(detected.lastError?.message).toContain('上级目录')
    const cleaned = await manager.cleanOldVersions()
    expect(cleaned.error).toBe('cache_ancestor_symlink')
    expect(cleaned.removedVersions).toEqual([])
    const redownload = await manager.redownload()
    expect(redownload.ok).toBe(false)
    expect(redownload.status.lastError?.code).toBe('cache_delete_failed')
    const downloaded = await manager.downloadAndEnable()
    expect(downloaded.lastError?.code).toBe('cache_write_failed')
    const started = await manager.start()
    expect(started.lastError?.code).toBe('cache_write_failed')
    expect(spawn.records).toEqual([])
    expect(fetch.urls).toEqual([])
    await expect(readFile(externalOld)).resolves.toEqual(Buffer.alloc(24, 1))
    await expect(stat(path.join(outside, 'bin', '0.1.0'))).resolves.toBeTruthy()
  })

  it('starts only one process when start is called twice concurrently', async () => {
    await preloadCache()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    const first = manager.start()
    const second = manager.start()
    const [firstStatus, secondStatus] = await Promise.all([first, second])
    expect(spawn.records).toHaveLength(1)
    expect(firstStatus.phase).toBe('running')
    expect(secondStatus.phase).toBe('starting')
    expect(manager.getStatus().running).toBe(true)
    await manager.dispose()
  })

  it('starts only one process when detect and start interleave', async () => {
    await preloadCache()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    const detectPromise = manager.detect()
    const startPromise = manager.start()
    const [, started] = await Promise.all([detectPromise, startPromise])
    expect(started.phase).toBe('running')
    expect(spawn.records).toHaveLength(1)
    expect(manager.getStatus()).toMatchObject({ running: true, lastError: null })
    await manager.dispose()
  })

  it('starts only one process when start and redownload race from idle or error state', async () => {
    const dest = await preloadCache()
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const startPromise = manager.start()
    const redownload = await manager.redownload()
    expect(redownload.ok).toBe(false)
    const started = await startPromise
    expect(started.phase).toBe('running')
    expect(spawn.records).toHaveLength(1)
    expect(fetch.urls).toEqual([])
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)
    await manager.dispose()

    await rm(binRoot(), { recursive: true, force: true })
    const dest2 = await preloadCache()
    const fetch2 = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn2 = createFakeSpawn((child, index) => {
      if (index === 0) {
        queueMicrotask(() => {
          const error = Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })
          child.emitProcessEvent('error', error)
        })
      } else {
        child.sendReady('win32-x64', '0.2.4')
      }
    })
    const { manager: manager2 } = makeManager({
      manifest: readyManifest(),
      fetch: fetch2.fetch,
      spawn: spawn2.spawn
    })
    const firstError = await manager2.start()
    expect(firstError.phase).toBe('error')
    expect(spawn2.records).toHaveLength(1)
    const start2 = manager2.start()
    const redownload2 = await manager2.redownload()
    expect(redownload2.ok).toBe(false)
    const started2 = await start2
    expect(started2.phase).toBe('running')
    expect(spawn2.records).toHaveLength(2)
    expect(fetch2.urls).toEqual([])
    await expect(readFile(dest2)).resolves.toEqual(GOOD_BYTES)
    await manager2.dispose()
  })

  it('re-checks the custom path before deleting in the same version folder async gap', async () => {
    const first = await writeCacheEntry(path.join('0.1.0', 'a.bin'), Buffer.alloc(10, 1))
    const second = await writeCacheEntry(path.join('0.1.0', 'b.bin'), Buffer.alloc(20, 2))
    let manager: HelperManager
    const { manager: created } = makeManager({
      manifest: readyManifest(),
      deleteFile: async (target) => {
        await unlink(target)
        if (path.basename(target) === 'a.bin') manager.setCustomPath(second)
      }
    })
    manager = created
    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual([])
    expect(result.skippedVersions).toEqual(['0.1.0'])
    expect(result.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.1.0', code: 'protected_custom_path' })
      ])
    )
    await expect(stat(first)).rejects.toThrow()
    await expect(readFile(second)).resolves.toEqual(Buffer.alloc(20, 2))
  })

  it('ignores late ready and business messages after a ready timeout', async () => {
    await preloadCache()
    const spawn = createFakeSpawn()
    const { manager, messages } = makeManager({
      manifest: readyManifest(),
      spawn: spawn.spawn,
      readyTimeoutMs: 20,
      stopTimeoutMs: 5
    })
    const status = await manager.start()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('ready_timeout')
    const child = spawn.records[0].child
    child.emitStdout(`${JSON.stringify({ type: 'ready', protocol: 1, helperVersion: '0.2.4', platform: 'win32-x64' })}\n`)
    child.emitStdout(`${JSON.stringify({ type: 'focus_terminal', workspaceId: 'w1', terminalId: 't1' })}\n`)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(manager.getStatus()).toMatchObject({ phase: 'error', running: false })
    expect(manager.getStatus().lastError?.code).toBe('ready_timeout')
    expect(messages.map((m) => m.type)).toEqual([])
  })

  it('refuses a symlink or non-regular cached file before detect/start reads or deletes it', async () => {
    const dest = cachePath()
    await mkdir(path.dirname(dest), { recursive: true })
    await mkdir(dest)
    const spawn = createFakeSpawn()
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    const detected = await manager.detect()
    expect(detected.phase).toBe('error')
    expect(detected.lastError?.code).toBe('cache_write_failed')
    expect(detected.lastError?.message).toContain('不是普通文件')
    const started = await manager.start()
    expect(started.phase).toBe('error')
    expect(spawn.records).toEqual([])
    await expect(stat(dest)).resolves.toBeTruthy()

    await rm(dest, { recursive: true, force: true })
    const outsideDir = path.join(tempRoot, 'outside-cache-file-link')
    await mkdir(outsideDir, { recursive: true })
    const external = path.join(outsideDir, 'external.bin')
    const externalBytes = Buffer.from('external-cache-target')
    await writeFile(external, externalBytes)
    expect(await linkDir(outsideDir, dest)).toBe(true)
    const spawn2 = createFakeSpawn()
    const { manager: manager2 } = makeManager({ manifest: readyManifest(), spawn: spawn2.spawn })
    const detected2 = await manager2.detect()
    expect(detected2.phase).toBe('error')
    expect(detected2.lastError?.code).toBe('cache_write_failed')
    expect(detected2.lastError?.message).toContain('符号链接')
    const started2 = await manager2.start()
    expect(started2.phase).toBe('error')
    expect(spawn2.records).toEqual([])
    await expect(readFile(external)).resolves.toEqual(externalBytes)
  })

  it('cancels an in-progress start when the custom path changes early', async () => {
    await preloadCache()
    const customFile = path.join(tempRoot, 'early-custom-helper.exe')
    await writeFile(customFile, GOOD_BYTES)
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    const startPromise = manager.start()
    manager.setCustomPath(customFile)
    const cancelled = await startPromise
    expect(cancelled.phase).not.toBe('running')
    expect(spawn.records).toHaveLength(0)
    const detected = await manager.detect()
    expect(detected).toMatchObject({ phase: 'ready', source: 'custom', binaryPath: customFile })
    const restarted = await manager.start()
    expect(restarted.phase).toBe('running')
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].command).toBe(customFile)
    await manager.dispose()
  })

  it('cancels an in-progress start when stop is requested', async () => {
    await preloadCache()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    const startPromise = manager.start()
    await manager.stop('stop')
    const status = await startPromise
    expect(status.running).toBe(false)
    expect(spawn.records).toHaveLength(0)
  })

  it('preserves source/path and uses operation-specific stop failure messages', async () => {
    const dest = await preloadCache()
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager } = makeManager({
      manifest: readyManifest(),
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    expect((await manager.start()).phase).toBe('running')
    const child = spawn.records[0].child
    child.kill = () => {
      throw Object.assign(new Error('kill failed'), { code: 'EPERM' })
    }
    const restarted = await manager.restart()
    expect(restarted.lastError?.code).toBe('stop_failed')
    expect(restarted.lastError?.message).toContain('重启')
    expect(restarted.source).toBe('cache')
    expect(restarted.binaryPath).toBe(dest)
    expect(spawn.records).toHaveLength(1)
    const redownload = await manager.redownload()
    expect(redownload.ok).toBe(false)
    expect(redownload.status.lastError?.code).toBe('stop_failed')
    expect(redownload.status.lastError?.message).toContain('重新下载')
    expect(redownload.status.source).toBe('cache')
    expect(redownload.status.binaryPath).toBe(dest)
    await expect(readFile(dest)).resolves.toEqual(GOOD_BYTES)

    child.exit(null, 'SIGTERM')
    await waitFor(() => manager.getStatus().pid === null)
    await manager.dispose()
  })

  it('uses download-specific stop failure copy and preserves source/path when a tracked fatal child blocks download', async () => {
    const dest = await preloadCache()
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      child.autoExitOnKill = false
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    expect((await manager.start()).phase).toBe('running')
    const child = spawn.records[0].child
    child.emitStdout(
      `${JSON.stringify({ type: 'error', code: 'draw_failed', message: '窗口创建失败', fatal: true })}\n`
    )
    await waitFor(() => manager.getStatus().phase === 'error')
    child.kill = () => {
      throw Object.assign(new Error('kill failed'), { code: 'EPERM' })
    }
    const downloaded = await manager.downloadAndEnable()
    expect(downloaded.lastError?.code).toBe('stop_failed')
    expect(downloaded.lastError?.message).toContain('下载并启用')
    expect(downloaded.source).toBe('cache')
    expect(downloaded.binaryPath).toBe(dest)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toHaveLength(1)
    child.exit(null, 'SIGTERM')
    await waitFor(() => manager.getStatus().pid === null)
  })

  it('detect treats a tracked failed child as busy and preserves its error until real exit', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      child.autoExitOnKill = false
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager } = makeManager({
      customBinaryPath: custom,
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    expect((await manager.start()).running).toBe(true)
    const child = spawn.records[0].child
    child.emitStdout(
      `${JSON.stringify({ type: 'error', code: 'draw_failed', message: '窗口创建失败', fatal: true })}\n`
    )
    await waitFor(() => manager.getStatus().phase === 'error')
    const detected = await manager.detect()
    expect(detected.phase).toBe('error')
    expect(detected.lastError?.code).toBe('helper_draw_failed')
    expect(detected.running).toBe(false)
    expect(manager.hasTrackedProcess).toBe(true)
    child.exit(null, 'SIGTERM')
    await waitFor(() => manager.getStatus().pid === null)
    const afterExit = await manager.detect()
    expect(afterExit.phase).toBe('ready')
    expect(manager.hasTrackedProcess).toBe(false)
    await manager.dispose()
  })
})

describe('HelperManager fourth-round gate hardening (Issue #56)', () => {
  it('invalidates a custom ready state when the custom path changes and starts the new path', async () => {
    const pathA = await createCustomBinary(GOOD_BYTES, 'path-a.exe')
    const pathB = await createCustomBinary(GOOD_BYTES, 'path-b.exe')
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      customBinaryPath: pathA,
      spawn: spawn.spawn,
      checkExecutable: async () => true
    })
    expect(await manager.detect()).toMatchObject({ phase: 'ready', binaryPath: pathA, source: 'custom' })
    manager.setCustomPath(pathB)
    expect(manager.getStatus()).toMatchObject({
      phase: 'idle',
      binaryPath: null,
      source: 'none',
      cached: false
    })
    const started = await manager.start()
    expect(started.phase).toBe('running')
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].command).toBe(pathB)
    await manager.dispose()
  })

  it('invalidates a cached ready state when a custom path is set and starts the custom path', async () => {
    await preloadCache()
    const pathB = await createCustomBinary(GOOD_BYTES, 'path-b-cache.exe')
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      manifest: readyManifest(),
      spawn: spawn.spawn,
      checkExecutable: async () => true
    })
    expect(await manager.detect()).toMatchObject({ phase: 'ready', source: 'cache' })
    manager.setCustomPath(pathB)
    expect(manager.getStatus()).toMatchObject({
      phase: 'idle',
      binaryPath: null,
      source: 'none'
    })
    const started = await manager.start()
    expect(started.phase).toBe('running')
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].command).toBe(pathB)
    await manager.dispose()
  })

  it('cancels a cache start on path change without spawning the old executable and does not restore old ready', async () => {
    const dest = await preloadCache()
    const pathB = await createCustomBinary(GOOD_BYTES, 'path-b-start.exe')
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      manifest: readyManifest(),
      spawn: spawn.spawn,
      checkExecutable: async () => true
    })
    expect(await manager.detect()).toMatchObject({ phase: 'ready', binaryPath: dest, source: 'cache' })
    const startPromise = manager.start()
    manager.setCustomPath(pathB)
    const cancelled = await startPromise
    expect(cancelled).toMatchObject({ phase: 'idle', binaryPath: null, source: 'none' })
    expect(spawn.records).toHaveLength(0)
    const detected = await manager.detect()
    expect(detected).toMatchObject({ phase: 'ready', source: 'custom', binaryPath: pathB })
    const restarted = await manager.start()
    expect(restarted.phase).toBe('running')
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].command).toBe(pathB)
    await manager.dispose()
  })

  it('restores the previous ready state when a cache start is cancelled by stop', async () => {
    const dest = await preloadCache()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    expect(await manager.detect()).toMatchObject({ phase: 'ready', binaryPath: dest, source: 'cache' })
    const startPromise = manager.start()
    const stopped = await manager.stop('stop')
    const startStatus = await startPromise
    expect(stopped.running).toBe(false)
    expect(startStatus).toMatchObject({ phase: 'ready', binaryPath: dest, source: 'cache' })
    expect(spawn.records).toHaveLength(0)
  })

  it('detect abandons its result when customPath changes during an await', async () => {
    const pathA = await createCustomBinary(GOOD_BYTES, 'detect-a.exe')
    const pathB = await createCustomBinary(GOOD_BYTES, 'detect-b.exe')
    let releaseA: (() => void) | null = null
    const { manager } = makeManager({
      customBinaryPath: pathA,
      checkExecutable: async (candidate) => {
        if (candidate === pathA) {
          await new Promise<void>((resolve) => {
            releaseA = resolve
          })
        }
        return true
      }
    })
    const detectPromise = manager.detect()
    await waitFor(() => releaseA !== null)
    manager.setCustomPath(pathB)
    releaseA!()
    const stale = await detectPromise
    expect(stale.phase).not.toBe('ready')
    expect(stale.binaryPath).not.toBe(pathA)
    const fresh = await manager.detect()
    expect(fresh).toMatchObject({ phase: 'ready', source: 'custom', binaryPath: pathB })
  })

  it('only marks error/stop_failed tracked children as blocked for waiting', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      child.autoExitOnKill = false
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager } = makeManager({
      customBinaryPath: custom,
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    expect((await manager.start()).phase).toBe('running')
    expect(manager.hasTrackedProcess).toBe(true)
    expect(manager.hasBlockedTrackedProcess).toBe(false)
    const child = spawn.records[0].child
    child.emitStdout(
      `${JSON.stringify({ type: 'error', code: 'draw_failed', message: '窗口创建失败', fatal: true })}\n`
    )
    await waitFor(() => manager.getStatus().phase === 'error')
    expect(manager.hasTrackedProcess).toBe(true)
    expect(manager.hasBlockedTrackedProcess).toBe(true)
    child.exit(null, 'SIGTERM')
    await waitFor(() => manager.getStatus().pid === null)
    await manager.dispose()
  })

  it('aborts a normal download when customPath changes after verification before replace', async () => {
    const dest = cachePath()
    const pathB = await createCustomBinary(GOOD_BYTES, 'download-path-b.exe')
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    let manager: HelperManager
    let mutated = false
    const { manager: created } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      hashBytes: (data) => {
        if (!mutated) {
          mutated = true
          manager.setCustomPath(pathB)
        }
        return sha256Hex(data)
      }
    })
    manager = created
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('custom_path_changed')
    await expect(stat(dest)).rejects.toThrow()
    expect(await partFiles(path.dirname(dest))).toEqual([])
    expect(spawn.records).toHaveLength(0)
    expect(fetch.urls).toHaveLength(1)
  })

  it('rejects a dangling cache ancestor link instead of treating the cache as missing', async () => {
    const target = path.join(tempRoot, 'dangling-target')
    await mkdir(target, { recursive: true })
    const mid = path.join(tempRoot, 'orca-agent-island')
    expect(await linkDir(target, mid)).toBe(true)
    await rm(target, { recursive: true, force: true })
    const fetch = createFakeFetch(() => {
      throw new Error('must not fetch')
    })
    const spawn = createFakeSpawn()
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn
    })
    const detected = await manager.detect()
    expect(detected.oldCacheError).toBe('cache_ancestor_symlink')
    expect(detected.lastError?.code).toBe('cache_write_failed')
    const cleaned = await manager.cleanOldVersions()
    expect(cleaned.error).toBe('cache_ancestor_symlink')
    const redownload = await manager.redownload()
    expect(redownload.ok).toBe(false)
    expect(spawn.records).toEqual([])
    expect(fetch.urls).toEqual([])
  })
})

describe('HelperManager fifth-round gate hardening (Issue #56)', () => {
  it('keeps protecting the running custom binary directory after the custom path changes', async () => {
    const runningCustom = await writeCacheEntry(
      path.join('0.1.0', 'custom-helper.exe'),
      GOOD_BYTES
    )
    const otherCustom = await createCustomBinary(GOOD_BYTES, 'other-custom-r5.exe')
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({
      customBinaryPath: runningCustom,
      spawn: spawn.spawn,
      checkExecutable: async () => true
    })
    expect((await manager.detect()).phase).toBe('ready')
    expect((await manager.start()).phase).toBe('running')
    manager.setCustomPath(otherCustom)
    expect(manager.getStatus()).toMatchObject({ binaryPath: null, source: 'none' })

    const listed = await manager.detect()
    expect(listed.oldCacheVersions).toEqual([
      {
        version: '0.1.0',
        bytes: GOOD_BYTES.length,
        status: 'protected',
        reasonCode: 'protected_running_path'
      }
    ])
    const cleaned = await manager.cleanOldVersions()
    expect(cleaned.removedVersions).toEqual([])
    expect(cleaned.skippedVersions).toEqual(['0.1.0'])
    expect(cleaned.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.1.0', code: 'protected_running_path' })
      ])
    )
    await expect(readFile(runningCustom)).resolves.toEqual(GOOD_BYTES)

    // Protection ends only after the child's real exit is confirmed.
    await manager.dispose()
    const afterExit = await manager.cleanOldVersions()
    expect(afterExit.removedVersions).toEqual(['0.1.0'])
    await expect(stat(runningCustom)).rejects.toThrow()
  })

  it('keeps skipping the running directory when the custom path changes during cleanup', async () => {
    const oldFile = await writeCacheEntry(path.join('0.1.0', 'a.bin'), Buffer.alloc(10, 1))
    const runningCustom = await writeCacheEntry(
      path.join('0.2.0', 'custom-helper.exe'),
      GOOD_BYTES
    )
    const otherCustom = await createCustomBinary(GOOD_BYTES, 'other-during-cleanup-r5.exe')
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    let manager: HelperManager
    const { manager: created } = makeManager({
      customBinaryPath: runningCustom,
      spawn: spawn.spawn,
      checkExecutable: async () => true,
      deleteFile: async (target) => {
        await unlink(target)
        if (path.basename(target) === 'a.bin') manager.setCustomPath(otherCustom)
      }
    })
    manager = created
    expect((await manager.detect()).phase).toBe('ready')
    expect((await manager.start()).phase).toBe('running')

    const result = await manager.cleanOldVersions()
    expect(result.removedVersions).toEqual(['0.1.0'])
    expect(result.skippedVersions).toEqual(['0.2.0'])
    expect(result.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.2.0', code: 'protected_running_path' })
      ])
    )
    await expect(stat(oldFile)).rejects.toThrow()
    await expect(readFile(runningCustom)).resolves.toEqual(GOOD_BYTES)
    expect(manager.getStatus().running).toBe(true)
    await manager.dispose()
  })

  it('preserves source and binaryPath when stopping fails after a custom path change', async () => {
    const runningCustom = await writeCacheEntry(
      path.join('0.1.0', 'custom-helper.exe'),
      GOOD_BYTES
    )
    const otherCustom = await createCustomBinary(GOOD_BYTES, 'other-stop-failure-r5.exe')
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      child.sendReady('win32-x64', '0.2.4')
    })
    const { manager } = makeManager({
      customBinaryPath: runningCustom,
      spawn: spawn.spawn,
      checkExecutable: async () => true,
      stopTimeoutMs: 5
    })
    expect((await manager.detect()).phase).toBe('ready')
    expect((await manager.start()).phase).toBe('running')
    manager.setCustomPath(otherCustom)
    expect(manager.getStatus()).toMatchObject({ source: 'none', binaryPath: null })

    const child = spawn.records[0].child
    child.kill = () => {
      throw Object.assign(new Error('kill failed'), { code: 'EPERM' })
    }
    const stopped = await manager.stop('custom-path-changed')
    expect(stopped.lastError?.code).toBe('stop_failed')
    expect(stopped.lastError?.message).toContain('切换自定义 Helper 路径')
    expect(stopped.source).toBe('custom')
    expect(stopped.binaryPath).toBe(runningCustom)
    expect(manager.hasTrackedProcess).toBe(true)

    // Unconfirmed exit keeps activeBinaryPath protection as well.
    const cleaned = await manager.cleanOldVersions()
    expect(cleaned.removedVersions).toEqual([])
    expect(cleaned.skippedVersions).toEqual(['0.1.0'])
    expect(cleaned.skippedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ version: '0.1.0', code: 'protected_running_path' })
      ])
    )
    await expect(readFile(runningCustom)).resolves.toEqual(GOOD_BYTES)

    child.exit(null, 'SIGTERM')
    await waitFor(() => manager.getStatus().pid === null)
    await manager.dispose()
  })
})

describe('HelperManager process lifecycle', () => {
  it('start() waits for ready, spawns without a shell and flushes state', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => {
      queueMicrotask(() => child.sendReady('win32-x64', '0.2.4'))
    })
    const { manager, messages } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.detect()
    const status = await manager.start()
    expect(status.phase).toBe('running')
    expect(status.running).toBe(true)
    expect(messages.map((m) => m.type)).toEqual(['ready'])
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].options).toMatchObject({ shell: false, windowsHide: true })
    expect(spawn.records[0].args).toEqual([])
    await manager.dispose()
  })

  it('classifies a missing custom binary at spawn time', async () => {
    const missing = path.join(tempRoot, 'gone.exe')
    const { manager } = makeManager({
      customBinaryPath: missing,
      checkExecutable: async () => true, // pretend detect passed; spawn reports ENOENT
      spawn: createFakeSpawn((child) => {
        const error = Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })
        queueMicrotask(() => child.emitProcessEvent('error', error))
      }).spawn
    })
    const status = await manager.start()
    expect(status.phase).toBe('error')
    expect(status.running).toBe(false)
    expect(status.lastError?.code).toBe('custom_path_missing')
    expect(status.lastError?.message).toContain('gone.exe')
  })

  it('shows the three-step macOS Gatekeeper guidance when an unsigned helper is SIGKILLed', async () => {
    const custom = await createCustomBinary(GOOD_BYTES, 'helper-darwin')
    const spawn = createFakeSpawn((child) => {
      queueMicrotask(() => {
        child.emitStderr('zsh: killed     /tmp/helper-darwin\n')
        child.exit(null, 'SIGKILL')
      })
    })
    const { manager } = makeManager({
      platform: 'darwin-arm64',
      nodePlatform: 'darwin',
      customBinaryPath: custom,
      spawn: spawn.spawn
    })
    const status = await manager.start()
    expect(status.phase).toBe('error')
    expect(status.running).toBe(false)
    expect(status.lastError?.code).toBe('macos_gatekeeper_killed')
    expect(status.lastError?.unsignedGuidance).toBe(true)
    expect(status.lastError?.steps).toHaveLength(3)
    expect(status.lastError?.steps?.[0]).toContain('系统设置')
    expect(status.lastError?.steps?.[1]).toContain('xattr -dr com.apple.quarantine')
    expect(status.summary).toContain('Gatekeeper')
  })

  it('classifies Windows SmartScreen / access denied launches with guidance', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => {
      queueMicrotask(() => {
        child.emitStderr('Windows protected your PC: SmartScreen prevented an unrecognized app from starting.')
        child.exit(1, null)
      })
    })
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    const status = await manager.start()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('windows_smart_screen_blocked')
    expect(status.lastError?.unsignedGuidance).toBe(true)
    expect(status.lastError?.steps).toHaveLength(3)
    expect(status.lastError?.steps?.[0]).toContain('Windows 安全中心')
  })

  it('times out when the helper never sends ready', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn()
    const { manager, changes } = makeManager({
      customBinaryPath: custom,
      spawn: spawn.spawn,
      readyTimeoutMs: 25
    })
    const status = await manager.start()
    expect(status.phase).toBe('error')
    expect(status.running).toBe(false)
    expect(status.lastError?.code).toBe('ready_timeout')
    expect(spawn.records[0].child.kills).toContain('SIGTERM')
    expect(changes).toContain('ready-timeout')
    await manager.dispose()
  })

  it('reports a fatal helper error message and clears the failed process', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => {
      queueMicrotask(() => {
        child.emitStdout(`${JSON.stringify({ type: 'error', code: 'draw_failed', message: '无法创建悬浮窗', fatal: true })}\n`)
        child.exit(1, null)
      })
    })
    const { manager, messages } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    const status = await manager.start()
    expect(status.phase).toBe('error')
    expect(status.running).toBe(false)
    expect(status.lastError?.code).toBe('helper_draw_failed')
    expect(status.lastError?.title).toBe('Helper 报告错误')
    expect(status.lastError?.message).toBe('无法创建悬浮窗')
    expect(messages.map((m) => m.type)).toContain('error')
  })

  it('keeps running on a non-fatal helper error and forwards messages', async () => {
    const custom = await createCustomBinary()
    let readyChild: FakeChild | null = null
    const spawn = createFakeSpawn((child) => {
      readyChild = child
      queueMicrotask(() => child.sendReady('win32-x64', '0.2.4'))
    })
    const { manager, messages } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    const status = await manager.start()
    expect(status.phase).toBe('running')
    readyChild!.emitStdout(`${JSON.stringify({ type: 'error', code: 'ux_warning', message: 'hover 延迟', fatal: false })}\n`)
    readyChild!.emitStdout(`${JSON.stringify({ type: 'focus_terminal', workspaceId: 'ws-1', terminalId: 't-1' })}\n`)
    readyChild!.emitStdout('not-json\n')
    await waitFor(() => messages.some((m) => m.type === 'focus_terminal'))
    expect(manager.getStatus().phase).toBe('running')
    expect(messages.map((m) => m.type)).toEqual(['ready', 'error', 'focus_terminal'])
    await manager.dispose()
  })

  it('reports an unexpected exit after ready as helper_exited and stays degraded', async () => {
    const custom = await createCustomBinary()
    let readyChild: FakeChild | null = null
    const spawn = createFakeSpawn((child) => {
      readyChild = child
      queueMicrotask(() => child.sendReady('win32-x64', '0.2.4'))
    })
    const { manager, changes } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    expect((await manager.start()).phase).toBe('running')
    readyChild!.exit(3, null)
    await waitFor(() => manager.getStatus().phase === 'error')
    const status = manager.getStatus()
    expect(status.running).toBe(false)
    expect(status.pid).toBeNull()
    expect(status.lastError?.code).toBe('helper_exited')
    expect(status.lastError?.title).toBe('Helper 已退出')
    expect(status.lastError?.message).toContain('退出码 3')
    expect(changes).toContain('helper-exit')
  })

  it('escalates shutdown to SIGTERM when the helper ignores EOF', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = false
      queueMicrotask(() => child.sendReady('win32-x64', '0.2.4'))
    })
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn, stopTimeoutMs: 10 })
    expect((await manager.start()).phase).toBe('running')
    const child = spawn.records[0].child
    await manager.stop('test')
    expect(child.kills).toContain('SIGTERM')
    expect(manager.getStatus()).toMatchObject({ running: false, phase: 'ready' })
  })

  it('restart() stops the old process and starts a new one', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    expect((await manager.start()).phase).toBe('running')
    const status = await manager.restart()
    expect(status.phase).toBe('running')
    expect(status.running).toBe(true)
    expect(spawn.records).toHaveLength(2)
    expect(spawn.records[0].child.stdinEnded).toBe(true)
    await manager.dispose()
  })

  it('serializes outbound config/theme/snapshot with monotonic revisions and ignores duplicates', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const child = spawn.records[0].child
    const before = child.stdinChunks.length
    manager.setConfig({ visible: true, visibility: 'always', dockEdge: 'left', monitorBot: false })
    manager.setConfig({ visible: true, visibility: 'always', dockEdge: 'left', monitorBot: false })
    manager.setConfig({ visible: false, visibility: 'always', dockEdge: 'left', monitorBot: false })
    manager.setTheme('light')
    manager.setTheme('light')
    const configLines = child.stdinChunks
      .slice(before)
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((msg) => msg.type === 'config')
    expect(configLines).toHaveLength(2)
    expect(configLines[0].revision).toBe(1)
    expect(configLines[1].revision).toBe(2)
    expect(configLines[1].visible).toBe(false)
    expect(manager.sendMessage({ type: 'theme', mode: 'dark' })).toBe(true)
    expect(manager.protocolVersion).toBe(1)
    await manager.dispose()
  })

  it('returns running status immediately if downloadAndEnable is called while running', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('running')
    expect(spawn.records).toHaveLength(1)
    await manager.dispose()
  })
})


function makeStreamBody(
  chunks: Uint8Array[],
  options: { stallAfter?: number } = {}
): { body: FetchBodyLike; stats: { readCalls: number; bytesYielded: number; cancelCalled: boolean; cancelCount: number } } {
  let index = 0
  const stats = { readCalls: 0, bytesYielded: 0, cancelCalled: false, cancelCount: 0 }
  const reader = {
    async read(): Promise<{ done: boolean; value?: Uint8Array }> {
      stats.readCalls += 1
      if (options.stallAfter !== undefined && stats.readCalls > options.stallAfter) {
        return await new Promise<never>(() => {})
      }
      if (index >= chunks.length) return { done: true }
      const value = chunks[index++]
      stats.bytesYielded += value.byteLength
      return { done: false, value }
    },
    async cancel(): Promise<void> {
      stats.cancelCalled = true
      stats.cancelCount += 1
    }
  }
  return { body: { getReader: () => reader }, stats }
}

function longBotItem(index: number): IslandItemView {
  const text = `第${index}项 😀🚀👩‍💻 "q" \\ \u0001\u0007\nline\t `
  return {
    id: `bot:item:reviewer-${index}`,
    kind: 'bot',
    source: 'bot_item',
    state: 'blocked',
    unread: false,
    title: `${text}标题`.repeat(80).slice(0, 2000),
    subtitle: `${text}副标题`.repeat(60).slice(0, 1600),
    question: `${text}问题`.repeat(200).slice(0, 4000),
    botName: 'reviewer',
    itemNumber: index,
    startedAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000 + index,
    elapsedMs: index * 1_000,
    target: { type: 'bot_chat', bot: 'reviewer', chatId: `chat-${index}` }
  }
}

describe('HelperManager download hardening', () => {
  it('validates download URLs against exact GitHub hosts', () => {
    expect(isAllowedDownloadUrl(helperDownloadUrl(HELPER_VERSION, 'win32-x64'))).toBe(true)
    expect(isAllowedDownloadUrl('https://github.com/org/repo/releases/download/v1/a')).toBe(true)
    expect(isAllowedDownloadUrl('HTTPS://GITHUB.COM/Org/Repo')).toBe(true)
    expect(isAllowedDownloadUrl('https://release-assets.githubusercontent.com/x?sig=1')).toBe(true)
    expect(isAllowedDownloadUrl('https://objects.githubusercontent.com/x')).toBe(true)
    expect(isAllowedDownloadUrl('https://raw.githubusercontent.com/x')).toBe(true)
    for (const bad of [
      'http://github.com/org/repo',
      'ftp://github.com/org/repo',
      'https://github.com.evil.example/x',
      'https://evilgithubusercontent.com/x',
      'https://githubusercontent.com/x',
      'https://github.com./x',
      'https://user:toor@github.com/x',
      'https://github.com:443@evil.example/x',
      'https://github.com@evil.example/x',
      'https://evil.example/github.com',
      '//github.com/x',
      'not a url',
      ''
    ]) {
      expect(isAllowedDownloadUrl(bad), bad).toBe(false)
    }
  })

  it('times out a stalled streamed body and cancels the reader', async () => {
    const stream = makeStreamBody([], { stallAfter: 0 })
    const fetch = createFakeFetch(() =>
      makeResponse(new Uint8Array(0), { contentLength: null, body: stream.body })
    )
    const spawn = createFakeSpawn()
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      fetchTimeoutMs: 25
    })
    const started = Date.now()
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('download_failed')
    expect(status.lastError?.title).toContain('超时')
    expect(status.lastError?.message).toContain('下载超过')
    expect(stream.stats.readCalls).toBe(1)
    expect(stream.stats.cancelCalled).toBe(true)
    expect(fetch.inits[0].signal?.aborted).toBe(true)
    expect(fetch.inits[0].redirect).toBe('manual')
    expect(Date.now() - started).toBeLessThan(1500)
    expect(spawn.records).toEqual([])
    expect(await partFiles(path.dirname(cachePath()))).toEqual([])
  })

  it('times out a stalled arrayBuffer fallback body', async () => {
    const stalled = makeResponse(GOOD_BYTES, { contentLength: null })
    stalled.arrayBuffer = () => new Promise<ArrayBuffer>(() => {})
    const fetch = createFakeFetch(() => stalled)
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: createFakeSpawn().spawn,
      fetchTimeoutMs: 25
    })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('download_failed')
    expect(status.lastError?.title).toContain('超时')
    expect(fetch.inits[0].signal?.aborted).toBe(true)
  })

  it('cancels and aborts streaming as soon as a chunk crosses the limit', async () => {
    const first = new Uint8Array(16).fill(7)
    const huge = new Uint8Array(64 * 1024).fill(9)
    const trailing = Array.from({ length: 160 }, () => new Uint8Array(64 * 1024).fill(3))
    const stream = makeStreamBody([first, huge, ...trailing])
    const fetch = createFakeFetch(() =>
      makeResponse(new Uint8Array(0), { contentLength: null, body: stream.body })
    )
    const spawn = createFakeSpawn()
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: spawn.spawn,
      maxDownloadBytes: 1024
    })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('download_failed')
    expect(status.lastError?.title).toContain('过大')
    expect(status.lastError?.detail).toContain('> 1024')
    expect(stream.stats.readCalls).toBe(2)
    expect(stream.stats.bytesYielded).toBeLessThanOrEqual(16 + 64 * 1024)
    expect(stream.stats.cancelCalled).toBe(true)
    expect(fetch.inits[0].signal?.aborted).toBe(true)
    expect(spawn.records).toEqual([])
    expect(await partFiles(path.dirname(cachePath()))).toEqual([])
  })

  it('follows an allowed GitHub redirect to a release-assets host and verifies the streamed bytes', async () => {
    const initial = helperDownloadUrl(HELPER_VERSION, 'win32-x64')
    const assetUrl = 'https://release-assets.githubusercontent.com/github-production-release-asset/123?sig=abc'
    const split = [GOOD_BYTES.subarray(0, 5), GOOD_BYTES.subarray(5, 12), GOOD_BYTES.subarray(12)]
    const fetch = createFakeFetch((url) => {
      if (url === initial) {
        return makeResponse(new Uint8Array(0), { status: 302, location: assetUrl })
      }
      expect(url).toBe(assetUrl)
      const stream = makeStreamBody(split)
      return makeResponse(new Uint8Array(0), { contentLength: null, body: stream.body })
    })
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager, logs } = makeManager({ manifest: readyManifest(), fetch: fetch.fetch, spawn: spawn.spawn })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('running')
    expect(status.source).toBe('cache')
    expect(status.binaryPath).toBe(cachePath())
    expect(fetch.urls).toEqual([initial, assetUrl])
    expect(fetch.inits.every((init) => init.redirect === 'manual')).toBe(true)
    expect(fetch.inits.every((init) => init.signal instanceof AbortSignal)).toBe(true)
    await expect(readFile(cachePath())).resolves.toEqual(GOOD_BYTES)
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].command).toBe(cachePath())
    expect(logs.filter((line) => line.includes('line_too_long') || line.includes('丢弃'))).toEqual([])
    await manager.dispose()
  })

  it('rejects redirects to untrusted origins, non-HTTPS, forged suffixes and credentials', async () => {
    const badLocations = [
      'https://evil.example/helper',
      'http://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/x',
      'https://github.com.evil.example/x',
      'https://evilgithubusercontent.com/x',
      'https://githubusercontent.com/x',
      'https://github.com./x',
      'https://user:toor@github.com/x',
      'https://github.com@evil.example/x',
      '//evil.example/x',
      'file:///etc/passwd'
    ]
    for (const location of badLocations) {
      const fetch = createFakeFetch(() =>
        makeResponse(new Uint8Array(0), { status: 302, location })
      )
      const spawn = createFakeSpawn()
      const { manager } = makeManager({ manifest: readyManifest(), fetch: fetch.fetch, spawn: spawn.spawn })
      const status = await manager.downloadAndEnable()
      expect(status.phase, location).toBe('error')
      expect(status.lastError?.code, location).toBe('download_failed')
      expect(status.lastError?.title, location).toContain('下载 Helper 失败')
      expect(status.lastError?.message, location).toMatch(/不受信任|无效/)
      expect(fetch.urls, location).toHaveLength(1)
      expect(spawn.records, location).toEqual([])
      expect(await partFiles(path.dirname(cachePath())), location).toEqual([])
    }
  })

  it('stops redirect loops after the hop limit and rejects missing Location', async () => {
    const fetch = createFakeFetch((url) =>
      makeResponse(new Uint8Array(0), { status: 302, location: url })
    )
    const { manager } = makeManager({
      manifest: readyManifest(),
      fetch: fetch.fetch,
      spawn: createFakeSpawn().spawn
    })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('download_failed')
    expect(status.lastError?.message).toContain('重定向次数过多')
    expect(fetch.urls).toHaveLength(MAX_DOWNLOAD_REDIRECTS + 1)

    const missing = createFakeFetch(() => makeResponse(new Uint8Array(0), { status: 302 }))
    const { manager: manager2 } = makeManager({
      manifest: readyManifest(),
      fetch: missing.fetch,
      spawn: createFakeSpawn().spawn
    })
    const status2 = await manager2.downloadAndEnable()
    expect(status2.phase).toBe('error')
    expect(status2.lastError?.code).toBe('download_failed')
    expect(status2.lastError?.message).toContain('缺少重定向地址')
    expect(missing.urls).toHaveLength(1)
  })
})

describe('HelperManager spawn hardening', () => {
  it('re-verifies the cache digest immediately before spawn and refuses a replaced file', async () => {
    const dest = await preloadCache()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager, changes } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    expect((await manager.detect()).phase).toBe('ready')
    const tampered = Buffer.from(GOOD_BYTES)
    tampered[0] ^= 0xff
    await writeFile(dest, tampered)

    const status = await manager.start()
    expect(status.phase).toBe('error')
    expect(status.running).toBe(false)
    expect(status.pid).toBeNull()
    expect(status.binaryPath).toBeNull()
    expect(status.source).toBe('none')
    expect(status.cached).toBe(false)
    expect(status.lastError?.code).toBe('checksum_mismatch')
    expect(status.lastError?.message).toContain('启动前复核')
    expect(spawn.records).toEqual([])
    expect(changes).toContain('checksum-mismatch')
    await expect(stat(dest)).rejects.toThrow()
  })

  it('still starts a cache binary whose digest matches at spawn time', async () => {
    const dest = await preloadCache()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ manifest: readyManifest(), spawn: spawn.spawn })
    expect((await manager.detect()).phase).toBe('ready')
    const status = await manager.start()
    expect(status).toMatchObject({ phase: 'running', running: true, source: 'cache', binaryPath: dest })
    expect(spawn.records).toHaveLength(1)
    expect(spawn.records[0].command).toBe(dest)
    await manager.dispose()
  })

  it('keeps a non-exiting fatal child tracked and refuses start/restart until the real exit event', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child, index) => {
      if (index === 0) {
        child.autoExitOnStdinEnd = false
        child.autoExitOnKill = false
        child.sendReady('win32-x64', '0.2.4')
      } else {
        child.sendReady('win32-x64', '0.2.4')
      }
    })
    const { manager, changes, messages } = makeManager({
      customBinaryPath: custom,
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    expect((await manager.start()).running).toBe(true)
    const firstChild = spawn.records[0].child
    firstChild.emitStdout(
      `${JSON.stringify({ type: 'error', code: 'draw_failed', message: '窗口创建失败', fatal: true })}\n`
    )
    await waitFor(() => manager.getStatus().phase === 'error')
    const fatalStatus = manager.getStatus()
    expect(fatalStatus).toMatchObject({
      phase: 'error',
      running: false,
      pid: 4242,
      lastError: { code: 'helper_draw_failed', title: 'Helper 报告错误', message: '窗口创建失败' }
    })
    expect(firstChild.kills).toContain('SIGTERM')
    expect(firstChild.stdinEnded).toBe(true)
    expect(firstChild.stdinChunks.join('')).toContain('"type":"shutdown"')
    expect(changes.filter((reason) => reason === 'helper-error')).toHaveLength(1)
    expect(messages.filter((m) => m.type === 'error')).toHaveLength(1)

    // The old OS child has not exited yet: start/restart must not interleave.
    const blockedStart = await manager.start()
    expect(blockedStart.phase).toBe('error')
    expect(spawn.records).toHaveLength(1)
    const blockedRestart = await manager.restart()
    expect(blockedRestart.lastError?.code).toBe('stop_failed')
    expect(spawn.records).toHaveLength(1)

    // Only the real exit event releases the record; then a fresh start works.
    firstChild.exit(null, 'SIGTERM')
    await waitFor(() => manager.getStatus().pid === null)
    const second = await manager.start()
    expect(second).toMatchObject({ phase: 'running', running: true, pid: 4242 })
    expect(second.lastError).toBeNull()
    expect(spawn.records).toHaveLength(2)
    await new Promise((resolve) => setTimeout(resolve, 15))
    expect(manager.getStatus().phase).toBe('running')
    expect(changes.filter((reason) => reason === 'helper-error')).toHaveLength(1)
    expect(messages.filter((m) => m.type === 'error')).toHaveLength(1)

    const restarted = await manager.restart()
    expect(restarted).toMatchObject({ phase: 'running', running: true })
    expect(spawn.records).toHaveLength(3)
    await manager.dispose()
  })

  it('handles a fatal error before ready without starting until the old child exits', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child, index) => {
      if (index === 0) {
        child.autoExitOnStdinEnd = false
        child.autoExitOnKill = false
        child.emitStdout(
          `${JSON.stringify({ type: 'error', code: 'webview_failed', message: '初始化失败', fatal: true })}\n`
        )
      } else {
        child.sendReady('win32-x64', '0.2.4')
      }
    })
    const { manager, changes } = makeManager({
      customBinaryPath: custom,
      spawn: spawn.spawn,
      stopTimeoutMs: 5
    })
    const first = await manager.start()
    expect(first).toMatchObject({
      phase: 'error',
      running: false,
      lastError: { code: 'helper_webview_failed', message: '初始化失败' }
    })
    expect(spawn.records[0].child.kills).toContain('SIGTERM')
    expect(spawn.records[0].child.stdinChunks.join('')).not.toContain('"type":"shutdown"')
    const blocked = await manager.start()
    expect(blocked.phase).toBe('error')
    expect(spawn.records).toHaveLength(1)
    spawn.records[0].child.exit(1, null)
    await waitFor(() => manager.getStatus().pid === null)
    const second = await manager.start()
    expect(second).toMatchObject({ phase: 'running', running: true })
    expect(spawn.records).toHaveLength(2)
    await manager.dispose()
  })

  it('writes a fitted 200-item snapshot as one complete NDJSON line without drop logs', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager, logs } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const child = spawn.records[0].child
    const before = child.stdinChunks.length
    const source: SnapshotMessage = {
      type: 'snapshot',
      seq: 77,
      generatedAt: 1_700_000_000_000,
      counts: { working: 0, blocked: 200, waiting: 0, done: 0, failed: 0, unreadDone: 0, needsYou: 0, total: 200 },
      items: Array.from({ length: 200 }, (_, i) => longBotItem(i + 1))
    }
    const fitted = fitSnapshotMessage(source)
    manager.setSnapshot(fitted)
    expect(child.stdinChunks).toHaveLength(before + 1)
    const chunk = child.stdinChunks[before]
    expect(chunk.endsWith('\n')).toBe(true)
    expect(chunk.indexOf('\n')).toBe(chunk.length - 1)
    expect(Buffer.byteLength(chunk, 'utf8')).toBeLessThanOrEqual(MAX_LINE_BYTES)
    const decoded = decodeWorkerLine(chunk)
    expect(decoded.ok).toBe(true)
    if (decoded.ok && decoded.message.type === 'snapshot') {
      expect(decoded.message.seq).toBe(77)
      expect(decoded.message.items.length).toBeGreaterThan(0)
      expect(decoded.message.items.length).toBeLessThan(200)
    }
    expect(logs.filter((line) => /无法|丢弃|too_long|line_too_long/.test(line))).toEqual([])

    // Manually oversized snapshots are refused whole, never truncated.
    const raw = child.stdinChunks.length
    const oversize: SnapshotMessage = {
      ...source,
      seq: 78,
      items: Array.from({ length: 200 }, (_, i) => ({
        ...longBotItem(i + 1),
        question: '超'.repeat(4000)
      }))
    }
    expect(() => encodeWorkerMessage(oversize)).toThrow(/snapshot message exceeds/)
    expect(manager.sendMessage(oversize)).toBe(false)
    expect(child.stdinChunks).toHaveLength(raw)
    expect(logs.some((line) => line.includes('无法编码发往 Helper 的消息'))).toBe(true)
    await manager.dispose()
  })

  it('refuses an encoded line that is exactly at the limit before the trailing LF', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager, logs } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const child = spawn.records[0].child
    const counts = { working: 0, blocked: 1, waiting: 0, done: 0, failed: 0, unreadDone: 0, needsYou: 0, total: 1 }
    const bytesOf = (snapshot: SnapshotMessage): number => Buffer.byteLength(JSON.stringify(snapshot), 'utf8')
    const items: IslandItemView[] = []
    const baseSnapshot = (list: IslandItemView[]): SnapshotMessage => ({
      type: 'snapshot',
      seq: 5,
      generatedAt: 1_700_000_000_000,
      counts: { ...counts, blocked: list.length, total: list.length },
      items: list
    })
    const mkItem = (i: number, question: string, title = 'title'): IslandItemView => ({
      id: `bot:item:pad-${i}`,
      kind: 'bot',
      source: 'bot_item',
      state: 'blocked',
      unread: false,
      title,
      question,
      startedAt: 1,
      updatedAt: 2,
      elapsedMs: 3
    })
    // Fill full items while staying under the target JSON byte budget.
    for (let i = 0; items.length < 199; i++) {
      const candidate = [...items, mkItem(items.length + 1, 'q'.repeat(4000))]
      if (bytesOf(baseSnapshot(candidate)) > MAX_LINE_BYTES) {
        // Tune the last item's question length to consume as much as possible.
        let lo = 0
        let hi = 4000
        let best = -1
        while (lo <= hi) {
          const mid = (lo + hi) >> 1
          const probe = [...items, mkItem(items.length + 1, 'q'.repeat(mid))]
          if (bytesOf(baseSnapshot(probe)) <= MAX_LINE_BYTES) {
            best = mid
            lo = mid + 1
          } else {
            hi = mid - 1
          }
        }
        if (best >= 0) items.push(mkItem(items.length + 1, 'q'.repeat(best)))
        // Top up the residual with the last item's title (max 2000 chars).
        let gap = MAX_LINE_BYTES - bytesOf(baseSnapshot(items))
        const last = items[items.length - 1]
        const currentTitle = last ? last.title : ''
        if (last && gap > 0) {
          let tlo = currentTitle.length
          let thi = 2000
          let tbest = tlo
          while (tlo <= thi) {
            const mid = (tlo + thi) >> 1
            const probe = [...items.slice(0, -1), { ...last, title: 't'.repeat(mid) }]
            const diff = bytesOf(baseSnapshot(probe)) - bytesOf(baseSnapshot(items))
            if (diff <= gap) {
              tbest = mid
              tlo = mid + 1
            } else {
              thi = mid - 1
            }
          }
          items[items.length - 1] = { ...last, title: 't'.repeat(tbest) }
          gap = MAX_LINE_BYTES - bytesOf(baseSnapshot(items))
        }
        break
      }
      items.push(mkItem(items.length + 1, 'q'.repeat(4000)))
    }
    const exact = baseSnapshot(items)
    const exactJson = JSON.stringify(exact)
    expect(Buffer.byteLength(exactJson, 'utf8')).toBe(MAX_LINE_BYTES)
    const encoded = encodeWorkerMessage(exact)
    expect(Buffer.byteLength(encoded, 'utf8')).toBe(MAX_LINE_BYTES + 1)
    const before = child.stdinChunks.length
    expect(manager.sendMessage(exact)).toBe(false)
    expect(child.stdinChunks).toHaveLength(before)
    expect(logs.some((line) => line.includes(`编码后的行超过 ${MAX_LINE_BYTES} 字节`))).toBe(true)
    await manager.dispose()
  })
})


describe('HelperManager avatar and free-position protocol state', () => {
  const PNG_URI = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x66]).toString('base64')}`
  const WEBP_URI = `data:image/webp;base64,${Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ').toString('base64')}`

  function parseLines(child: FakeChild): Array<Record<string, unknown>> {
    return child.stdinChunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
  }

  it('serializes config position and scale changes with monotonic revisions and deduplicates equal state', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const child = spawn.records[0].child
    const base = { visible: true, visibility: 'always' as const, dockEdge: 'right' as const, monitorBot: true }
    manager.setConfig(base)
    manager.setConfig(base)
    manager.setConfig({ ...base, position: { x: 10, y: 20 }, scale: 0.8 })
    manager.setConfig({ ...base, position: { x: 10, y: 20 }, scale: 0.8 })
    manager.setConfig({ ...base, position: { x: 11, y: 20 }, scale: 0.8 })
    manager.setConfig({ ...base, position: null, scale: 0.8 })
    manager.setConfig({ ...base, position: null, scale: 1.3 })
    manager.setConfig({ ...base, position: null, scale: 1.3 })
    const configs = parseLines(child).filter((msg) => msg.type === 'config')
    expect(configs).toHaveLength(5)
    expect(configs.map((msg) => msg.revision)).toEqual([1, 2, 3, 4, 5])
    expect(configs[0].position).toBeUndefined()
    expect(configs[0].scale).toBeUndefined()
    expect(configs[1]).toMatchObject({ position: { x: 10, y: 20 }, scale: 0.8 })
    expect(configs[2]).toMatchObject({ position: { x: 11, y: 20 }, scale: 0.8 })
    expect(configs[3].position).toBeNull()
    expect(configs[4]).toMatchObject({ position: null, scale: 1.3 })
    for (const msg of configs) {
      // Every config line decodes under the strict protocol parser.
      expect(decodeWorkerLine(JSON.stringify(msg)).ok).toBe(true)
    }
    await manager.dispose()
  })

  it('sends each validated avatar once per process, ignores invalid entries and resends only changed URIs', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const child = spawn.records[0].child
    const oversized = `data:image/png;base64,${'A'.repeat(220 * 1024)}`
    manager.setAvatars({
      'mascot:A1': WEBP_URI,
      'upload:v1:abcdef0123456789': PNG_URI,
      'bad key': PNG_URI,
      'mascot:A2': 'https://example.invalid/a.webp',
      'mascot:A3': 'data:image/svg+xml;base64,PHN2Zz4=',
      'mascot:A4': oversized,
      'mascot:A5': 'data:image/png;base64,'
    })
    let avatars = parseLines(child).filter((msg) => msg.type === 'avatar')
    expect(avatars).toEqual([
      { type: 'avatar', key: 'mascot:A1', dataUri: WEBP_URI },
      { type: 'avatar', key: 'upload:v1:abcdef0123456789', dataUri: PNG_URI }
    ])
    // Repeated updates with unchanged URIs write nothing.
    const before = child.stdinChunks.length
    manager.setAvatars({ 'mascot:A1': WEBP_URI, 'upload:v1:abcdef0123456789': PNG_URI })
    manager.setAvatars({ 'mascot:A1': WEBP_URI, 'upload:v1:abcdef0123456789': PNG_URI })
    expect(child.stdinChunks).toHaveLength(before)

    const otherPng = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x67]).toString('base64')}`
    manager.setAvatars({ 'mascot:A1': WEBP_URI, 'upload:v1:abcdef0123456789': otherPng, 'mascot:B2': PNG_URI })
    avatars = parseLines(child).filter((msg) => msg.type === 'avatar').slice(2)
    expect(avatars).toEqual([
      { type: 'avatar', key: 'upload:v1:abcdef0123456789', dataUri: otherPng },
      { type: 'avatar', key: 'mascot:B2', dataUri: PNG_URI }
    ])
    for (const msg of parseLines(child).filter((m) => m.type === 'avatar')) {
      expect(decodeWorkerLine(JSON.stringify(msg)).ok).toBe(true)
    }
    // Removing an avatar does not send a message; the map only stops including it.
    manager.setAvatars({ 'mascot:A1': WEBP_URI })
    expect(parseLines(child).filter((msg) => msg.type === 'avatar')).toHaveLength(4)
    await manager.dispose()
  })

  it('forgets per-process bookkeeping for dropped avatar keys so evicted keys resend when re-added', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const child = spawn.records[0].child
    const avatarLines = (): Array<Record<string, unknown>> =>
      parseLines(child).filter((msg) => msg.type === 'avatar')

    manager.setAvatars({ 'mascot:A1': WEBP_URI, 'upload:v1:abcdef0123456789': PNG_URI })
    expect(avatarLines()).toEqual([
      { type: 'avatar', key: 'mascot:A1', dataUri: WEBP_URI },
      { type: 'avatar', key: 'upload:v1:abcdef0123456789', dataUri: PNG_URI }
    ])

    // Evict B while A stays active: no new wire message, but B must be forgotten.
    manager.setAvatars({ 'mascot:A1': WEBP_URI })
    expect(avatarLines()).toHaveLength(2)

    // Re-adding B with the exact same URI must resend it.
    manager.setAvatars({ 'mascot:A1': WEBP_URI, 'upload:v1:abcdef0123456789': PNG_URI })
    expect(avatarLines().slice(2)).toEqual([
      { type: 'avatar', key: 'upload:v1:abcdef0123456789', dataUri: PNG_URI }
    ])

    // Evicting everything and re-adding both resends both in target order.
    manager.setAvatars({})
    expect(avatarLines()).toHaveLength(3)
    manager.setAvatars({ 'upload:v1:abcdef0123456789': PNG_URI, 'mascot:B2': WEBP_URI })
    expect(avatarLines().slice(3)).toEqual([
      { type: 'avatar', key: 'upload:v1:abcdef0123456789', dataUri: PNG_URI },
      { type: 'avatar', key: 'mascot:B2', dataUri: WEBP_URI }
    ])
    // Invalid-only entries also clear stale bookkeeping and send nothing.
    manager.setAvatars({ 'bad key': PNG_URI })
    expect(avatarLines()).toHaveLength(5)
    manager.setAvatars({ 'mascot:A1': WEBP_URI })
    expect(avatarLines().slice(5)).toEqual([
      { type: 'avatar', key: 'mascot:A1', dataUri: WEBP_URI }
    ])
    for (const msg of avatarLines()) {
      expect(decodeWorkerLine(JSON.stringify(msg)).ok).toBe(true)
    }
    await manager.dispose()
  })

  it('flushes saved config and avatars when the helper becomes ready, then replays all after restart', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    manager.setConfig({ visible: true, visibility: 'always', dockEdge: 'left', monitorBot: false, position: { x: -42, y: 99 }, scale: 1.1 })
    manager.setAvatars({ 'mascot:A1': WEBP_URI, 'upload:v1:0123abcdef456789': PNG_URI })
    await manager.start()
    const first = parseLines(spawn.records[0].child)
    expect(first.filter((m) => m.type === 'config')).toHaveLength(1)
    expect(first.filter((m) => m.type === 'config')[0]).toMatchObject({ position: { x: -42, y: 99 }, scale: 1.1 })
    expect(first.filter((m) => m.type === 'avatar')).toHaveLength(2)

    const status = await manager.restart()
    expect(status.phase).toBe('running')
    expect(spawn.records).toHaveLength(2)
    const second = parseLines(spawn.records[1].child)
    expect(second.filter((m) => m.type === 'config')).toHaveLength(1)
    expect(second.filter((m) => m.type === 'avatar')).toEqual([
      { type: 'avatar', key: 'mascot:A1', dataUri: WEBP_URI },
      { type: 'avatar', key: 'upload:v1:0123abcdef456789', dataUri: PNG_URI }
    ])
    await manager.dispose()
  })
})

describe('config language forwarding', () => {
  it('defaults missing language to zh-CN and emits language changes with new revisions', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.2.4'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const child = spawn.records[0].child
    const parseLines = (): Array<Record<string, unknown>> =>
      child.stdinChunks
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
    const base = { visible: true, visibility: 'always' as const, dockEdge: 'right' as const, monitorBot: true }
    manager.setConfig(base)
    manager.setConfig({ ...base, language: 'en' })
    manager.setConfig({ ...base, language: 'en' })
    manager.setConfig({ ...base, language: 'ja' })
    const configs = parseLines().filter((msg) => msg.type === 'config')
    expect(configs).toHaveLength(3)
    expect(configs[0]).toMatchObject({ revision: 1, language: 'zh-CN', locale: 'zh-CN' })
    expect(configs[1]).toMatchObject({ revision: 2, language: 'en' })
    expect(configs[2]).toMatchObject({ revision: 3, language: 'ja' })
    for (const msg of configs) {
      expect(decodeWorkerLine(JSON.stringify(msg)).ok).toBe(true)
    }
    await manager.dispose()
  })
})

describe('HelperManager localization (en / zh-CN / ko / ja)', () => {
  it('localizes custom path, manifest and summary errors live when the language changes', async () => {
    const lang = { value: 'zh-CN' as 'zh-CN' | 'en' | 'ko' | 'ja' }
    const missing = makeManager({
      customBinaryPath: path.join(tempRoot, 'definitely-missing.exe'),
      getLanguage: () => lang.value
    })
    const zh = await missing.manager.detect()
    expect(zh.lastError?.title).toBe('自定义 Helper 路径不存在')
    expect(zh.summary).toContain('自定义 Helper 路径不存在')
    lang.value = 'en'
    const en = missing.manager.getStatus()
    expect(en.lastError?.title).toBe('Custom Helper path does not exist')
    expect(en.lastError?.message).toContain('definitely-missing.exe')
    expect(en.summary).toBe('Custom Helper path does not exist')
    lang.value = 'ja'
    expect(missing.manager.getStatus().lastError?.title).toBe(
      'カスタムヘルパーパスが存在しません'
    )
    lang.value = 'ko'
    expect(missing.manager.getStatus().lastError?.message).toContain('사용자 지정 Helper 경로')

    const manifestLang = { value: 'en' as 'zh-CN' | 'en' | 'ko' | 'ja' }
    const manifest = makeManager({
      manifest: placeholderManifest(),
      getLanguage: () => manifestLang.value
    })
    const refused = await manifest.manager.downloadAndEnable()
    expect(refused.lastError?.code).toBe('manifest_placeholder')
    expect(refused.lastError?.title).toBe('Built-in SHA-256 manifest unavailable')
    expect(refused.lastError?.message).toContain('unverified files will not be')
    manifestLang.value = 'ja'
    expect(manifest.manager.getStatus().lastError?.title).toBe(
      '内蔵 SHA-256 検証マニフェストを利用できません'
    )
    manifestLang.value = 'ko'
    expect(manifest.manager.getStatus().lastError?.message).toContain('검증되지 않은 파일')
  })

  it('localizes fatal helper reports and post-ready exits while preserving raw diagnostics', async () => {
    const lang = { value: 'en' as 'zh-CN' | 'en' | 'ko' | 'ja' }
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => {
      queueMicrotask(() => {
        child.emitStdout(
          `${JSON.stringify({ type: 'error', code: 'draw_failed', message: '无法创建悬浮窗', fatal: true })}\n`
        )
        child.exit(1, null)
      })
    })
    const { manager } = makeManager({
      customBinaryPath: custom,
      spawn: spawn.spawn,
      getLanguage: () => lang.value
    })
    const reported = await manager.start()
    expect(reported.lastError?.title).toBe('Helper reported an error')
    // Helper-provided diagnostic text stays verbatim.
    expect(reported.lastError?.message).toBe('无法创建悬浮窗')
    lang.value = 'ja'
    expect(manager.getStatus().lastError?.title).toBe('ヘルパーがエラーを報告しました')
    expect(manager.getStatus().lastError?.message).toBe('无法创建悬浮窗')
    await manager.dispose()

    const exitLang = { value: 'en' as 'zh-CN' | 'en' | 'ko' | 'ja' }
    let readyChild: FakeChild | null = null
    const exitSpawn = createFakeSpawn((child) => {
      readyChild = child
      queueMicrotask(() => child.sendReady('win32-x64', '0.2.4'))
    })
    const second = makeManager({
      customBinaryPath: await createCustomBinary(GOOD_BYTES, 'exit-helper.exe'),
      spawn: exitSpawn.spawn,
      getLanguage: () => exitLang.value
    })
    expect((await second.manager.start()).phase).toBe('running')
    readyChild!.exit(3, null)
    await waitFor(() => second.manager.getStatus().phase === 'error')
    expect(second.manager.getStatus().lastError?.title).toBe('Helper exited')
    expect(second.manager.getStatus().lastError?.message).toContain('exit code 3')
    exitLang.value = 'ko'
    expect(second.manager.getStatus().lastError?.title).toBe('Helper가 종료됨')
    expect(second.manager.getStatus().lastError?.message).toContain('종료 코드 3')
    await second.manager.dispose()
  })
})
