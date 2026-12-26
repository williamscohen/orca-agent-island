import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  BotAvatarStore,
  DEFAULT_MASCOT_BG,
  MAX_BOT_FOLDERS,
  MAX_BOT_JSON_BYTES,
  MAX_AVAILABLE_MASCOTS,
  MAX_MASCOT_DIR_ENTRIES,
  MAX_MASCOT_BYTES,
  MAX_UPLOAD_BYTES,
  applyBotAvatarFields,
  hasPngMagic,
  hasWebpMagic,
  isWorkspaceInBotFolder,
  listAvailableMascots,
  resetAvailableMascotsCache,
  resolveAvatarSpec,
  resolveOrcaAssetsDirCandidates
} from '../src/bot-avatar'
import type { IslandItemView } from '../src/types'

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
function pngBytes(label = 'fixture'): Buffer {
  return Buffer.concat([PNG_HEAD, Buffer.from(label, 'utf8')])
}
function webpBytes(label = 'fixture'): Buffer {
  const head = Buffer.from('RIFF\x10\x00\x00\x00WEBP', 'latin1')
  return Buffer.concat([head, Buffer.from(label, 'utf8')])
}
function assetDir(resourcesDir: string): string {
  return path.join(resourcesDir, 'app.asar.unpacked', 'out', 'renderer', 'assets')
}
function baseItem(overrides: Partial<IslandItemView> = {}): IslandItemView {
  return {
    id: 'bot:item:1',
    kind: 'bot',
    source: 'bot_item',
    state: 'working',
    unread: false,
    title: 'Fictional task',
    botName: 'Fictional Bot',
    startedAt: 1,
    updatedAt: 2,
    elapsedMs: 1,
    ...overrides
  }
}

let root = ''
let botsRoot = ''
let logs: string[] = []

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'agent-island-avatar-'))
  botsRoot = path.join(root, '.orca', 'bots')
  await mkdir(botsRoot, { recursive: true })
  logs = []
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function writeJson(dir: string, json: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'bot.json'), json, 'utf8')
}

async function makeBot(
  folder: string,
  id: string,
  name: string,
  avatar: unknown,
  extra: Record<string, unknown> = {}
): Promise<string> {
  const dir = path.join(botsRoot, folder)
  await writeJson(
    dir,
    JSON.stringify({ id, name, avatar, ...extra })
  )
  return dir
}

function store(extra: Record<string, unknown> = {}): BotAvatarStore {
  return new BotAvatarStore({
    botsRoot,
    homeDir: root,
    env: {},
    cliCommand: null,
    execPath: '',
    defaultInstallDirs: false,
    log: (message) => logs.push(message),
    ...extra
  } as ConstructorParameters<typeof BotAvatarStore>[0])
}

async function writeAsset(resources: string, name: string, bytes: Buffer): Promise<string> {
  const dir = assetDir(resources)
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, name)
  await writeFile(file, bytes)
  return file
}

describe('bot-avatar resource lookup candidates', () => {
  it('orders resourcesPath -> CLI -> executable -> OS install defaults and deduplicates', () => {
    const home = path.join(root, 'home')
    const resources = path.join(root, 'res-one')
    const cliResources = path.join(root, 'res-two', 'resources')
    const execResources = path.join(root, 'Programs', 'Orca')
    const localAppData = path.join(root, 'local')
    const candidates = resolveOrcaAssetsDirCandidates({
      homeDir: home,
      platform: 'win32',
      env: { LOCALAPPDATA: localAppData },
      resourcesPath: resources,
      cliCommand: `"${path.join(cliResources, 'bin', 'orca.exe')}"`,
      execPath: path.join(execResources, 'orca.exe'),
      defaultInstallDirs: true
    })
    expect(candidates).toEqual([
      path.normalize(assetDir(resources)),
      path.normalize(assetDir(cliResources)),
      path.normalize(assetDir(path.join(execResources, 'resources'))),
      path.normalize(assetDir(path.join(localAppData, 'Programs', 'orca', 'resources')))
    ])
    // The CLI path pointing at the same resources dir as resourcesPath dedupes.
    const deduped = resolveOrcaAssetsDirCandidates({
      homeDir: home,
      platform: 'win32',
      env: {},
      resourcesPath: cliResources,
      cliCommand: path.join(cliResources, 'bin', 'orca.exe'),
      execPath: '',
      defaultInstallDirs: false
    })
    expect(deduped).toEqual([path.normalize(assetDir(cliResources))])
  })

  it('derives macOS bundle resources and explicit dirs override defaults', () => {
    const home = path.join(root, 'home')
    const cliResources = path.join(root, 'res-two', 'resources')
    const withCli = resolveOrcaAssetsDirCandidates({
      homeDir: home,
      platform: 'darwin',
      env: {},
      resourcesPath: null,
      cliCommand: path.join(cliResources, 'bin', 'orca'),
      execPath: '/Applications/Orca.app/Contents/MacOS/Orca',
      defaultInstallDirs: false
    })
    expect(withCli).toEqual([
      path.normalize(assetDir(cliResources)),
      path.normalize(assetDir('/Applications/Orca.app/Contents/Resources'))
    ])
    const explicit = resolveOrcaAssetsDirCandidates({
      orcaAssetsDir: [path.join(root, 'explicit-a'), path.join(root, 'explicit-b')],
      resourcesPath: path.join(root, 'ignored')
    })
    expect(explicit).toEqual([path.join(root, 'explicit-a'), path.join(root, 'explicit-b')])
  })
})

describe('bot-avatar mascot, upload, emoji resolution', () => {
  it('resolves a mascot WebP with background colour while skipping cut/rim variants', async () => {
    const resources = path.join(root, 'res')
    const goodBytes = webpBytes('mascot-body')
    await writeAsset(resources, 'A1-cut-aaaa.webp', webpBytes('cut'))
    await writeAsset(resources, 'A1-rim-bbbb.webp', webpBytes('rim'))
    const goodFile = await writeAsset(resources, 'A1-zzzz.webp', goodBytes)
    await makeBot('folder-a', 'bot-alpha', 'Alpha Fictional', 'mascot:A1', {
      avatarColor: '#AbCd12'
    })
    const snap = await store({ resourcesPath: resources }).refresh()
    const record = snap.byId.get('bot-alpha')
    expect(record).toMatchObject({
      id: 'bot-alpha',
      name: 'Alpha Fictional',
      avatarKey: 'mascot:A1',
      avatarBg: '#AbCd12'
    })
    expect(snap.byName.get('Alpha Fictional')).toBe(record)
    expect(record?.dataUri).toBe(`data:image/webp;base64,${goodBytes.toString('base64')}`)
    expect(snap.dataUris['mascot:A1']).toBe(record?.dataUri)
    expect(hasWebpMagic(await readFile(goodFile))).toBe(true)
    expect(logs).toEqual([])

    // Missing or invalid avatarColor falls back to the default mascot background.
    await makeBot('folder-b', 'bot-beta', 'Beta Fictional', 'mascot:A1', {
      avatarColor: 'red; background:url(x)'
    })
    const snap2 = await store({ resourcesPath: resources }).refresh()
    expect(snap2.byId.get('bot-beta')?.avatarBg).toBe(DEFAULT_MASCOT_BG)
    expect(DEFAULT_MASCOT_BG).toBe('#b3dbf4')
  })

  it('enforces resource search priority across injected candidate directories', async () => {
    const first = path.join(root, 'res-first')
    const second = path.join(root, 'res-second')
    await writeAsset(second, 'B2-second.webp', webpBytes('second'))
    await makeBot('f', 'prio-bot', 'Priority Bot', 'mascot:B2')
    const firstSnap = await store({ orcaAssetsDir: [assetDir(first), assetDir(second)] }).refresh()
    expect(firstSnap.byId.get('prio-bot')?.dataUri).toBe(
      `data:image/webp;base64,${webpBytes('second').toString('base64')}`
    )
    const firstBytes = webpBytes('first-priority')
    await writeAsset(first, 'B2-first.webp', firstBytes)
    const secondSnap = await store({ orcaAssetsDir: [assetDir(first), assetDir(second)] }).refresh()
    expect(secondSnap.byId.get('prio-bot')?.dataUri).toBe(
      `data:image/webp;base64,${firstBytes.toString('base64')}`
    )
  })

  it('uses resourcesPath before CLI/executable-derived directories in practice', async () => {
    const res = path.join(root, 'res-most')
    const cliResources = path.join(root, 'cli-install', 'resources')
    const execRoot = path.join(root, 'exec-install')
    await writeAsset(cliResources, 'C3-cli.webp', webpBytes('cli'))
    await writeAsset(execRoot, 'C3-exec.webp', webpBytes('exec'))
    await makeBot('p', 'prio-2', 'Priority Two', 'mascot:C3')
    const viaCli = await store({
      resourcesPath: path.join(root, 'missing-resources'),
      cliCommand: path.join(cliResources, 'bin', 'orca.exe'),
      execPath: path.join(execRoot, 'orca.exe')
    }).refresh()
    expect(viaCli.byId.get('prio-2')?.dataUri).toContain(webpBytes('cli').toString('base64'))
    await writeAsset(res, 'C3-res.webp', webpBytes('resources'))
    const viaResources = await store({
      resourcesPath: res,
      cliCommand: path.join(cliResources, 'bin', 'orca.exe'),
      execPath: path.join(execRoot, 'orca.exe')
    }).refresh()
    expect(viaResources.byId.get('prio-2')?.dataUri).toContain(webpBytes('resources').toString('base64'))
  })

  it('resolves uploaded PNG avatars with a deterministic versioned key', async () => {
    const dir = await makeBot('upload-bot', 'bot-up', 'Upload Fictional', 'upload:2026-01.v2')
    const bytes = pngBytes('upload-body')
    await writeFile(path.join(dir, 'avatar.png'), bytes)
    const snap = await store().refresh()
    const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
    const key = `upload:2026-01.v2:${digest}`
    const record = snap.byId.get('bot-up')
    expect(record?.avatarKey).toBe(key)
    expect(record?.avatarBg).toBeUndefined()
    expect(record?.dataUri).toBe(`data:image/png;base64,${bytes.toString('base64')}`)
    expect(snap.dataUris[key]).toBe(record?.dataUri)
    expect(hasPngMagic(bytes)).toBe(true)
    expect(hasPngMagic(Buffer.from('not a png'))).toBe(false)
    expect(hasWebpMagic(Buffer.from('not a webp'))).toBe(false)
  })

  it('sanitizes legacy emoji and ignores network/data avatar strings', async () => {
    await makeBot('emoji-1', 'e1', 'Emoji One', '🦄')
    await makeBot('emoji-2', 'e2', 'Emoji Two', ' \u0001A\u0007B ')
    await makeBot('emoji-3', 'e3', 'Emoji Long', '😀'.repeat(10))
    await makeBot('emoji-4', 'e4', 'Emoji Split', `${'a'.repeat(15)}😀`)
    await makeBot('http-1', 'h1', 'Http Bot', 'https://example.invalid/a.png')
    await makeBot('http-2', 'h2', 'Http Plain', 'http://example.invalid/a.png')
    await makeBot('data-1', 'd1', 'Data Bot', 'data:image/png;base64,AAAA')
    await makeBot('mascot-bad', 'm1', 'Bad Mascot', 'mascot:bad id!')
    const snap = await store().refresh()
    expect(snap.byId.get('e1')?.avatarEmoji).toBe('🦄')
    expect(snap.byId.get('e2')?.avatarEmoji).toBe('AB')
    expect(snap.byId.get('e3')?.avatarEmoji).toBe('😀'.repeat(8))
    expect(snap.byId.get('e4')?.avatarEmoji).toBe('a'.repeat(15))
    for (const id of ['h1', 'h2', 'd1', 'm1']) {
      expect(snap.byId.get(id), id).toBeUndefined()
    }
    expect(Object.keys(snap.dataUris)).toEqual([])
    expect(logs).toEqual([])
  })

  it('copies only validated avatar fields onto item views', () => {
    const item = baseItem()
    expect(
      applyBotAvatarFields(item, {
        id: 'b',
        name: 'Bot',
        folder: 'f',
        avatarKey: 'mascot:A1',
        avatarBg: '#112233'
      })
    ).toMatchObject({ avatarKey: 'mascot:A1', avatarBg: '#112233' })
    expect(
      applyBotAvatarFields(item, {
        id: 'b',
        name: 'Bot',
        folder: 'f',
        avatarKey: 'mascot:A1',
        avatarBg: 'bad'
      })
    ).toEqual({ ...item, avatarKey: 'mascot:A1' })
    expect(
      applyBotAvatarFields(item, {
        id: 'b',
        name: 'Bot',
        folder: 'f',
        avatarEmoji: '🤖\u0007'
      })
    ).toMatchObject({ avatarEmoji: '🤖' })
    expect(applyBotAvatarFields(item, undefined)).toBe(item)
    expect(
      applyBotAvatarFields(item, {
        id: 'b',
        name: 'Bot',
        folder: 'f',
        avatarKey: 'bad key',
        avatarEmoji: '12'.repeat(9)
      })
    ).toEqual(item)
  })
})

describe('bot-avatar validation, safety and cache', () => {
  it('rejects wrong magic, oversize files and logs only generic messages', async () => {
    const resources = path.join(root, 'res-bad')
    await writeAsset(resources, 'D4-bad.webp', Buffer.from('RIFF\x10\x00\x00\x00XXXXnot-webp'))
    await makeBot('badmagic', 'secret-bot-id', 'Secret Fictional Name', 'mascot:D4')
    const uploadDir = await makeBot('badupload', 'secret-up-id', 'Secret Upload Name', 'upload:v1')
    await writeFile(path.join(uploadDir, 'avatar.png'), Buffer.from('not-a-png-at-all'))
    const bigMascot = Buffer.concat([webpBytes('huge'), Buffer.alloc(MAX_MASCOT_BYTES + 10)])
    await writeAsset(resources, 'D5-huge.webp', bigMascot)
    await makeBot('hugemascot', 'secret-huge-id', 'Secret Huge Name', 'mascot:D5')
    const bigUploadDir = await makeBot('bigupload', 'secret-bigup-id', 'Secret Big Name', 'upload:v2')
    await writeFile(
      path.join(bigUploadDir, 'avatar.png'),
      Buffer.concat([pngBytes('big'), Buffer.alloc(MAX_UPLOAD_BYTES + 10)])
    )
    const snap = await store({ resourcesPath: resources }).refresh()
    expect(snap.byId.size).toBe(0)
    expect(logs.length).toBeGreaterThanOrEqual(4)
    for (const message of logs) {
      expect(message.length).toBeLessThanOrEqual(120)
      expect(message).not.toContain('secret')
      expect(message).not.toContain(root)
      expect(message).not.toContain('fictional')
      expect(message).not.toContain('D4')
      expect(message).not.toContain('avatar.png')
    }
  })

  it('rejects symlinked bot folders and symlinked avatar assets', async () => {
    const external = path.join(root, 'external-bot')
    await writeJson(
      external,
      JSON.stringify({ id: 'linked-id', name: 'Linked Fictional', avatar: '🤖' })
    )
    await symlink(external, path.join(botsRoot, 'linked-folder'), process.platform === 'win32' ? 'junction' : 'dir')
    const snapFolder = await store().refresh()
    expect(snapFolder.byId.get('linked-id')).toBeUndefined()

    const resources = path.join(root, 'res-link')
    const assetLinkDir = path.join(root, 'external-assets')
    await mkdir(assetDir(resources), { recursive: true })
    await mkdir(assetLinkDir, { recursive: true })
    const assetLink = path.join(assetDir(resources), 'E1-linked.webp')
    await symlink(assetLinkDir, assetLink, process.platform === 'win32' ? 'junction' : 'dir')
    await makeBot('asset-link', 'linked-asset', 'Linked Asset', 'mascot:E1')
    const uploadDir = await makeBot('upload-link', 'linked-upload', 'Linked Upload', 'upload:v1')
    await symlink(assetLinkDir, path.join(uploadDir, 'avatar.png'), process.platform === 'win32' ? 'junction' : 'dir')
    const snap = await store({ resourcesPath: resources }).refresh()
    expect(snap.byId.get('linked-asset')).toBeUndefined()
    expect(snap.byId.get('linked-upload')).toBeUndefined()
  })

  it('refreshes when mascot asset bytes, bot.json colour or size change', async () => {
    const resources = path.join(root, 'res-cache')
    const assetFile = await writeAsset(resources, 'F1-cached.webp', webpBytes('one'))
    const dir = await makeBot('cache-bot', 'cache-id', 'Cache Fictional', 'mascot:F1', {
      avatarColor: '#111111'
    })
    const jsonPath = path.join(dir, 'bot.json')
    const bot = store({ resourcesPath: resources })
    const first = await bot.refresh()
    const uriOne = first.byId.get('cache-id')?.dataUri
    expect(uriOne).toContain(webpBytes('one').toString('base64'))

    // Asset change with identical bot.json invalidates via asset mtime/size.
    const bytesTwo = webpBytes('two-longer')
    await writeFile(assetFile, bytesTwo)
    await utimes(assetFile, new Date(), new Date(Date.now() + 5000))
    const second = await bot.refresh()
    expect(second.byId.get('cache-id')?.dataUri).toContain(bytesTwo.toString('base64'))
    expect(bot.getSnapshot()).toBe(second)

    // Same-size bot.json change with touched mtime refreshes the background.
    const original = await readFile(jsonPath, 'utf8')
    const recolored = original.replace('#111111', '#222222')
    expect(Buffer.byteLength(recolored)).toBe(Buffer.byteLength(original))
    await writeFile(jsonPath, recolored, 'utf8')
    await utimes(jsonPath, new Date(), new Date(Date.now() + 10000))
    const third = await bot.refresh()
    expect(third.byId.get('cache-id')?.avatarBg).toBe('#222222')

    // Removing the asset drops the avatar on the next poll.
    await rm(assetFile)
    const fourth = await bot.refresh()
    expect(fourth.byId.get('cache-id')).toBeUndefined()
    expect(Object.keys(fourth.dataUris)).toEqual([])
  })

  it('resolves a missing mascot or upload asset as soon as the file appears on a later poll', async () => {
    const resources = path.join(root, 'res-late')
    await mkdir(assetDir(resources), { recursive: true })
    await makeBot('late-mascot', 'late-mascot-id', 'Late Mascot', 'mascot:G1')
    const uploadDir = await makeBot('late-upload', 'late-upload-id', 'Late Upload', 'upload:v3')
    const bot = store({ resourcesPath: resources })
    const first = await bot.refresh()
    expect(first.byId.get('late-mascot-id')).toBeUndefined()
    expect(first.byId.get('late-upload-id')).toBeUndefined()

    const webp = webpBytes('appeared')
    await writeAsset(resources, 'G1-late.webp', webp)
    const png = pngBytes('appeared-upload')
    await writeFile(path.join(uploadDir, 'avatar.png'), png)
    const second = await bot.refresh()
    expect(second.byId.get('late-mascot-id')?.dataUri).toContain(webp.toString('base64'))
    expect(second.byId.get('late-upload-id')?.dataUri).toBe(
      `data:image/png;base64,${png.toString('base64')}`
    )
    expect(Object.keys(second.dataUris)).toHaveLength(2)
  })

  it('handles missing, invalid and oversized bot.json, BOM and folder cap', async () => {
    await mkdir(path.join(botsRoot, 'missing'), { recursive: true })
    await writeJson(path.join(botsRoot, 'invalid'), '{not json')
    await mkdir(path.join(botsRoot, 'not-object'), { recursive: true })
    await writeFile(path.join(botsRoot, 'not-object', 'bot.json'), '[1,2,3]', 'utf8')
    await mkdir(path.join(botsRoot, 'no-id'), { recursive: true })
    await writeFile(path.join(botsRoot, 'no-id', 'bot.json'), JSON.stringify({ name: 'No Id', avatar: '🤖' }), 'utf8')
    await mkdir(path.join(botsRoot, 'oversize'), { recursive: true })
    const bigJson = `{"id":"big","name":"Big","pad":"${'a'.repeat(MAX_BOT_JSON_BYTES)}"}`
    expect(Buffer.byteLength(bigJson)).toBeGreaterThan(MAX_BOT_JSON_BYTES)
    await writeFile(path.join(botsRoot, 'oversize', 'bot.json'), bigJson, 'utf8')
    const bomPath = path.join(botsRoot, 'bom', 'bot.json')
    await mkdir(path.dirname(bomPath), { recursive: true })
    await writeFile(
      bomPath,
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ id: 'bom-id', name: 'Bom Fictional', avatar: '🎈' }))]),
    )
    const snap = await store().refresh()
    expect([...snap.byId.keys()]).toEqual(['bom-id'])
    expect(snap.byId.get('bom-id')?.avatarEmoji).toBe('🎈')
    expect(logs.length).toBeGreaterThanOrEqual(3)
    for (const message of logs) {
      expect(message).not.toContain('Big')
      expect(message).not.toContain('oversize')
      expect(message).not.toContain(root)
    }
  })

  it('caps single-level scanning at 64 folders and indexes by id then name', async () => {
    for (let i = 0; i < MAX_BOT_FOLDERS + 4; i += 1) {
      const folder = `folder-${String(i).padStart(3, '0')}`
      await makeBot(folder, `id-${i}`, `Name ${i}`, '🙂')
    }
    const snap = await store().refresh()
    expect(snap.byId.size).toBe(MAX_BOT_FOLDERS)
    expect(snap.byId.has('id-0')).toBe(true)
    expect(snap.byId.has('id-63')).toBe(true)
    expect(snap.byId.has('id-64')).toBe(false)
    const dirs = await readdir(botsRoot)
    expect(dirs.length).toBe(MAX_BOT_FOLDERS + 4)

    const dupRoot = path.join(root, 'dup-bots')
    const dupStore = new BotAvatarStore({ botsRoot: dupRoot, log: () => {} })
    await writeJson(path.join(dupRoot, 'a'), JSON.stringify({ id: 'same', name: 'Alpha', avatar: '🙂' }))
    await writeJson(path.join(dupRoot, 'b'), JSON.stringify({ id: 'same', name: 'Beta', avatar: '🙂' }))
    await writeJson(path.join(dupRoot, 'c'), JSON.stringify({ id: 'other', name: 'Alpha', avatar: '🙂' }))
    const dup = await dupStore.refresh()
    expect(dup.byId.get('same')?.name).toBe('Alpha')
    expect(dup.byName.get('Beta')?.id).toBe('same')
    expect(dup.byName.get('Alpha')?.id).toBe('same')
    expect(dup.byId.get('other')?.name).toBe('Alpha')
  })

  it('does not touch the network and returns empty snapshots for missing roots', async () => {
    const missing = new BotAvatarStore({ botsRoot: path.join(root, 'does-not-exist'), log: (m) => logs.push(m) })
    const snap = await missing.refresh()
    expect(snap.byId.size).toBe(0)
    expect(snap.byName.size).toBe(0)
    expect(snap.dataUris).toEqual({})
    expect(await lstat(botsRoot)).toBeTruthy()
    const fileRoot = path.join(root, 'file-root')
    await writeFile(fileRoot, 'not a dir')
    const fileStore = new BotAvatarStore({ botsRoot: fileRoot, log: (m) => logs.push(m) })
    expect((await fileStore.refresh()).byId.size).toBe(0)
  })
})

describe('bot-avatar workspace folder matching', () => {
  it('exposes botsRoot on refresh snapshots including empty/error results', async () => {
    const snap = await store().refresh()
    expect(snap.botsRoot).toBe(path.resolve(botsRoot))
    const missing = new BotAvatarStore({ botsRoot: path.join(root, 'nope'), log: () => {} })
    expect((await missing.refresh()).botsRoot).toBe(path.resolve(root, 'nope'))
  })

  it('matches only workspaces inside the exact bot folder boundary', () => {
    const folderDir = path.resolve(botsRoot, 'alpha')
    expect(isWorkspaceInBotFolder(folderDir, botsRoot, 'alpha')).toBe(true)
    expect(isWorkspaceInBotFolder(path.join(folderDir, 'sub', 'nested'), botsRoot, 'alpha')).toBe(true)
    // Sibling prefixes must never be treated as descendants.
    expect(isWorkspaceInBotFolder(path.join(botsRoot, 'alpha-extra'), botsRoot, 'alpha')).toBe(false)
    expect(isWorkspaceInBotFolder(path.join(botsRoot, 'alpha2'), botsRoot, 'alpha')).toBe(false)
    expect(isWorkspaceInBotFolder(path.join(botsRoot, 'alphabet', 'sub'), botsRoot, 'alpha')).toBe(false)
    // Other folders and paths outside botsRoot do not match.
    expect(isWorkspaceInBotFolder(path.join(botsRoot, 'beta'), botsRoot, 'alpha')).toBe(false)
    expect(isWorkspaceInBotFolder(path.resolve(root, 'work', 'alpha'), botsRoot, 'alpha')).toBe(false)
    expect(isWorkspaceInBotFolder(path.join(botsRoot, 'alpha', '..', 'beta'), botsRoot, 'alpha')).toBe(false)
    // Relative/textual traversal in the folder name is rejected.
    expect(isWorkspaceInBotFolder(folderDir, botsRoot, '..')).toBe(false)
    expect(isWorkspaceInBotFolder(folderDir, botsRoot, '../alpha')).toBe(false)
    expect(isWorkspaceInBotFolder(folderDir, botsRoot, 'sub/alpha')).toBe(false)
    expect(isWorkspaceInBotFolder(folderDir, botsRoot, '')).toBe(false)
    expect(isWorkspaceInBotFolder('', botsRoot, 'alpha')).toBe(false)
    expect(isWorkspaceInBotFolder(folderDir, '', 'alpha')).toBe(false)
    // Windows case-insensitive drive/path comparison.
    if (process.platform === 'win32') {
      expect(isWorkspaceInBotFolder(folderDir.toUpperCase(), botsRoot, 'alpha')).toBe(true)
      expect(isWorkspaceInBotFolder(path.join(folderDir, 'SUB'), botsRoot, 'ALPHA')).toBe(true)
    }
  })
})

describe('resolveAvatarSpec offline resolution', () => {
  let assetsDir = ''

  beforeEach(async () => {
    resetAvailableMascotsCache()
    assetsDir = path.join(root, 'spec-assets')
    await mkdir(assetsDir, { recursive: true })
  })

  afterEach(() => {
    resetAvailableMascotsCache()
  })

  async function writeSpecAsset(name: string, bytes: Buffer): Promise<string> {
    const file = path.join(assetsDir, name)
    await writeFile(file, bytes)
    return file
  }

  it('resolves mascot specs to bounded local WebP data with validated background', async () => {
    const good = webpBytes('mascot-good')
    await writeSpecAsset('A1-zzzz.webp', good)
    await writeSpecAsset('B2-cut-aaaa.webp', webpBytes('cut'))
    await writeSpecAsset('C3-rim-bbbb.webp', webpBytes('rim'))
    await writeSpecAsset('D4-bad.webp', Buffer.from('RIFF\x10\x00\x00\x00XXXXnot-webp'))
    const options = { orcaAssetsDir: assetsDir }

    expect(resolveAvatarSpec('mascot:A1', '#AbCd12', options)).toEqual({
      avatarKey: 'mascot:A1',
      avatarBg: '#AbCd12',
      dataUri: `data:image/webp;base64,${good.toString('base64')}`
    })
    // Missing or malformed colour falls back to the default mascot background.
    expect(resolveAvatarSpec('mascot:A1', undefined, options)).toMatchObject({
      avatarKey: 'mascot:A1',
      avatarBg: DEFAULT_MASCOT_BG
    })
    expect(resolveAvatarSpec('mascot:A1', 'red;background:url(x)', options)).toMatchObject({
      avatarKey: 'mascot:A1',
      avatarBg: DEFAULT_MASCOT_BG
    })
    // Missing local files, variants and bad magic never resolve.
    for (const spec of ['mascot:Z9', 'mascot:B2', 'mascot:C3', 'mascot:D4', 'mascot:bad id!', 'mascot:']) {
      expect(resolveAvatarSpec(spec, '#112233', options), spec).toBeNull()
    }
  })

  it('sanitizes emoji and rejects URL-like or upload specs without local files', async () => {
    const options = { orcaAssetsDir: assetsDir }
    expect(resolveAvatarSpec('🦄', '#112233', options)).toEqual({ avatarEmoji: '🦄' })
    expect(resolveAvatarSpec(' \u0001A\u0007B ', undefined, options)).toEqual({ avatarEmoji: 'AB' })
    expect(resolveAvatarSpec('😀'.repeat(10), undefined, options)).toEqual({ avatarEmoji: '😀'.repeat(8) })
    expect(resolveAvatarSpec('a'.repeat(15) + '😀', undefined, options)).toEqual({
      avatarEmoji: 'a'.repeat(15)
    })
    expect(resolveAvatarSpec('\u0007\u0000', undefined, options)).toBeNull()
    expect(resolveAvatarSpec('a'.repeat(300), undefined, options)).toBeNull()
    for (const spec of [
      'https://example.invalid/a.png',
      'http://example.invalid/a.png',
      'data:image/png;base64,AAAA',
      'upload:v1',
      'javascript:alert(1)',
      'file:///etc/passwd',
      '//example.invalid/a.png',
      '  HTTPS://example.invalid/a.png  ',
      '',
      '   '
    ]) {
      expect(resolveAvatarSpec(spec, undefined, options), spec).toBeNull()
    }
    expect(resolveAvatarSpec(null, undefined, options)).toBeNull()
    expect(resolveAvatarSpec(42, undefined, options)).toBeNull()

    // `upload:` only resolves when a local avatar.png is present and valid PNG.
    const uploadDir = path.join(root, 'spec-upload')
    await mkdir(uploadDir, { recursive: true })
    expect(resolveAvatarSpec('upload:v1', undefined, { ...options, uploadDir })).toBeNull()
    const png = pngBytes('spec-upload')
    await writeFile(path.join(uploadDir, 'avatar.png'), png)
    const resolved = resolveAvatarSpec('upload:v1', undefined, { ...options, uploadDir })
    expect(resolved?.avatarKey).toMatch(/^upload:v1:/)
    expect(resolved?.dataUri).toBe(`data:image/png;base64,${png.toString('base64')}`)
    expect(resolved?.avatarBg).toBeUndefined()
  })
})

describe('listAvailableMascots bounded scanning and cache', () => {
  let dirA = ''
  let dirB = ''

  beforeEach(async () => {
    resetAvailableMascotsCache()
    dirA = path.join(root, 'assets-a')
    dirB = path.join(root, 'assets-b')
    await mkdir(dirA, { recursive: true })
    await mkdir(dirB, { recursive: true })
  })

  afterEach(() => {
    resetAvailableMascotsCache()
  })

  async function writeMascot(dir: string, name: string, bytes: Buffer): Promise<string> {
    const file = path.join(dir, name)
    await writeFile(file, bytes)
    return file
  }

  it('resolves valid WebPs, skips variants/bad magic/oversize, dedupes and sorts naturally', async () => {
    const a1 = webpBytes('a1')
    const a2 = webpBytes('a2')
    const a10 = webpBytes('a10')
    const b1 = webpBytes('b1')
    await writeMascot(dirA, 'A2-first.webp', a2)
    await writeMascot(dirA, 'A10-ten.webp', a10)
    await writeMascot(dirA, 'A1-one.webp', a1)
    await writeMascot(dirA, 'A3-cut-aaaa.webp', webpBytes('cut'))
    await writeMascot(dirA, 'A4-rim-bbbb.webp', webpBytes('rim'))
    await writeMascot(dirA, 'A5-bad.webp', Buffer.from('RIFF\x10\x00\x00\x00XXXX'))
    await writeMascot(
      dirA,
      'A6-huge.webp',
      Buffer.concat([webpBytes('huge'), Buffer.alloc(MAX_MASCOT_BYTES + 4)])
    )
    await writeMascot(dirA, 'A7-wrong.png', webpBytes('png-name'))
    await writeMascot(dirB, 'B1-second.webp', b1)
    // Duplicate id in a later directory loses to the first candidate directory.
    await writeMascot(dirB, 'A1-duplicate.webp', webpBytes('a1-duplicate'))

    const mascots = listAvailableMascots({
      orcaAssetsDir: [dirA, dirB],
      cacheTtlMs: 0,
      now: () => 1000
    })
    expect(mascots.map((mascot) => mascot.id)).toEqual(['A1', 'A2', 'A10', 'B1'])
    expect(mascots.map((mascot) => mascot.key)).toEqual([
      'mascot:A1',
      'mascot:A2',
      'mascot:A10',
      'mascot:B1'
    ])
    expect(mascots[0].dataUri).toBe(`data:image/webp;base64,${a1.toString('base64')}`)
    expect(mascots[1].dataUri).toBe(`data:image/webp;base64,${a2.toString('base64')}`)
    expect(mascots[2].dataUri).toBe(`data:image/webp;base64,${a10.toString('base64')}`)
    expect(mascots[3].dataUri).toBe(`data:image/webp;base64,${b1.toString('base64')}`)
  })

  it('caps the list at 32 and rejects symlinked mascot files and links', async () => {
    for (let i = 1; i <= 40; i += 1) {
      await writeMascot(dirA, `A${i}-h.webp`, webpBytes(`m${i}`))
    }
    const external = path.join(root, 'external-mascot')
    await mkdir(external, { recursive: true })
    await writeMascot(external, 'Z9-real.webp', webpBytes('linked'))
    const linkDir = path.join(dirA, 'Z1-linked.webp')
    await symlink(external, linkDir, process.platform === 'win32' ? 'junction' : 'dir')
    const mascots = listAvailableMascots({ orcaAssetsDir: dirA, cacheTtlMs: 0 })
    expect(mascots.length).toBe(MAX_AVAILABLE_MASCOTS)
    expect(new Set(mascots.map((mascot) => mascot.id)).size).toBe(MAX_AVAILABLE_MASCOTS)
    expect(mascots.some((mascot) => mascot.id === 'Z1' || mascot.id === 'Z9')).toBe(false)
    for (const mascot of mascots) {
      expect(mascot.key).toMatch(/^mascot:[A-Z][0-9]{1,2}$/)
      expect(mascot.dataUri).toMatch(/^data:image\/webp;base64,[A-Za-z0-9+/=]+$/)
    }
  })

  it('caches results per candidate directory list and resets explicitly', async () => {
    await writeMascot(dirA, 'A1-one.webp', webpBytes('one'))
    let now = 10_000
    const options = { orcaAssetsDir: dirA, cacheTtlMs: 60_000, now: () => now }
    const first = listAvailableMascots(options)
    expect(first.map((mascot) => mascot.id)).toEqual(['A1'])

    // External mutation does not leak into the cached copy.
    first[0].id = 'MUTATED'
    await writeMascot(dirA, 'B2-new.webp', webpBytes('two'))
    const cached = listAvailableMascots(options)
    expect(cached.map((mascot) => mascot.id)).toEqual(['A1'])
    expect(cached[0].id).toBe('A1')

    // A different candidate directory list never reuses the cache entry.
    const other = listAvailableMascots({
      orcaAssetsDir: [dirA, dirB],
      cacheTtlMs: 60_000,
      now: () => now
    })
    expect(other.map((mascot) => mascot.id)).toEqual(['A1', 'B2'])

    resetAvailableMascotsCache()
    expect(listAvailableMascots(options).map((mascot) => mascot.id)).toEqual(['A1', 'B2'])
    now += 60_001
    expect(listAvailableMascots(options).map((mascot) => mascot.id)).toEqual(['A1', 'B2'])
  })
})

describe('mascot directory scan beyond the old 512-entry raw window', () => {
  beforeEach(() => {
    resetAvailableMascotsCache()
  })

  afterEach(() => {
    resetAvailableMascotsCache()
  })

  it('lists and resolves 20 mascots including T1 after 600 non-mascot renderer assets', async () => {
    expect(MAX_MASCOT_DIR_ENTRIES).toBe(8192)
    const dir = path.join(root, 'assets-many')
    await mkdir(dir, { recursive: true })
    for (let i = 0; i < 600; i += 1) {
      await writeFile(
        path.join(dir, `0000-${String(i).padStart(4, '0')}-zzz.png`),
        Buffer.from('not-a-mascot')
      )
    }
    const letters = 'ABCDEFGHIJKLMNOPQRST'.split('')
    for (const letter of letters) {
      await writeFile(path.join(dir, `${letter}1-hash.webp`), webpBytes(`mascot-${letter}1`))
    }
    const mascots = listAvailableMascots({ orcaAssetsDir: dir, cacheTtlMs: 0 })
    expect(mascots).toHaveLength(20)
    expect(mascots.map((mascot) => mascot.id)).toEqual(letters.map((letter) => `${letter}1`))
    expect(mascots.some((mascot) => mascot.id === 'T1')).toBe(true)
    expect(mascots[mascots.length - 1].id).toBe('T1')
    const t1 = resolveAvatarSpec('mascot:T1', '#112233', { orcaAssetsDir: dir })
    expect(t1).toEqual({
      avatarKey: 'mascot:T1',
      avatarBg: '#112233',
      dataUri: `data:image/webp;base64,${webpBytes('mascot-T1').toString('base64')}`
    })
  })
})
