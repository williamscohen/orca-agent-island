import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  HelperManager,
  sha256Hex,
  type HelperManagerOptions
} from '../src/helper-manager'
import {
  HELPER_VERSION,
  helperAssetName,
  helperCachePath,
  helperDownloadUrl,
  type ChecksumManifest
} from '../src/helper-manifest'
import type { HelperToWorkerMessage } from '../src/protocol'
import { FakeChild, createFakeFetch, createFakeSpawn, makeResponse, waitFor } from './helpers/fakes'

const GOOD_BYTES = Buffer.from('ELF-fake-helper-binary-v0.1.0-\u0000\u0001\u0002-payload')
const GOOD_DIGEST = sha256Hex(GOOD_BYTES)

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

describe('HelperManager detect', () => {
  it('reports unsupported platforms without touching the disk', async () => {
    const { manager } = makeManager({ platform: null })
    const status = await manager.detect()
    expect(status).toMatchObject({ supported: false, platform: null, phase: 'error', running: false })
    expect(status.lastError?.code).toBe('unsupported_platform')
    expect(status.lastError?.unsignedGuidance).toBe(false)
  })

  it('starts idle with a placeholder manifest and no cache', async () => {
    const { manager } = makeManager()
    const status = await manager.detect()
    expect(status).toMatchObject({
      phase: 'idle',
      supported: true,
      platform: 'win32-x64',
      version: '0.1.0',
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
    const { manager } = makeManager() // default placeholder manifest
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
    const { manager, changes } = makeManager({ fetch: fetch.fetch, spawn: spawn.spawn })
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('error')
    expect(status.lastError?.code).toBe('manifest_placeholder')
    expect(status.lastError?.message).toContain('不会下载或执行未校验文件')
    expect(status.running).toBe(false)
    expect(fetch.urls).toEqual([])
    expect(spawn.records).toEqual([])
    expect(changes).toContain('download-refused')
  })

  it('downloads, verifies SHA-256 from disk, moves atomically to the cache and starts the helper', async () => {
    const dest = cachePath()
    const dir = path.dirname(dest)
    const fetch = createFakeFetch(() => makeResponse(GOOD_BYTES))
    const stdinLines: string[] = []
    const spawn = createFakeSpawn((child) => {
      child.autoExitOnStdinEnd = true
      child.sendReady('win32-x64', '0.1.0')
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
    expect(status.helperVersion).toBe('0.1.0')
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
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.1.0'))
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
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.1.0'))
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
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.1.0'))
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
      expect(url).toBe('https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.0/orca-agent-island-helper-darwin-arm64')
      return makeResponse(GOOD_BYTES)
    })
    const spawn = createFakeSpawn((child) => child.sendReady('darwin-arm64', '0.1.0'))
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

describe('HelperManager process lifecycle', () => {
  it('start() waits for ready, spawns without a shell and flushes state', async () => {
    const custom = await createCustomBinary()
    const spawn = createFakeSpawn((child) => {
      queueMicrotask(() => child.sendReady('win32-x64', '0.1.0'))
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
      queueMicrotask(() => child.sendReady('win32-x64', '0.1.0'))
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
      queueMicrotask(() => child.sendReady('win32-x64', '0.1.0'))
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
      queueMicrotask(() => child.sendReady('win32-x64', '0.1.0'))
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
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.1.0'))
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
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.1.0'))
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
    const spawn = createFakeSpawn((child) => child.sendReady('win32-x64', '0.1.0'))
    const { manager } = makeManager({ customBinaryPath: custom, spawn: spawn.spawn })
    await manager.start()
    const status = await manager.downloadAndEnable()
    expect(status.phase).toBe('running')
    expect(spawn.records).toHaveLength(1)
    await manager.dispose()
  })
})
