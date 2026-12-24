// Read-only local Bot avatar resolver.
//
// Sources (all local, never the network, never an SVG into the web UI):
//   * `~/.orca/bots/<folder>/bot.json` — the bot's identity and avatar spec;
//   * installed Orca mascot WebPs in
//     `<resources>/app.asar.unpacked/out/renderer/assets/<ID>-<hash>.webp`;
//   * an uploaded PNG next to bot.json (`avatar.png`).
//
// Everything is bounded and validated: single-level bot folder scan (<= 64
// folders), lstat symlink rejection, path containment, small file caps, raster
// magic checks and strict data-URI encoding. Failures degrade silently to the
// helper's initial/emoji fallback; only a short generic log line is emitted.

import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import * as path from 'node:path'
import {
  AVATAR_BG_PATTERN,
  isAvatarBg,
  isAvatarKey,
  type IslandItemView
} from './types'

export const MAX_BOT_FOLDERS = 64
export const MAX_BOT_JSON_BYTES = 64 * 1024
export const MAX_MASCOT_BYTES = 64 * 1024
export const MAX_UPLOAD_BYTES = 160 * 1024
export const DEFAULT_MASCOT_BG = '#b3dbf4'
export const MASCOT_ID_PATTERN = /^[A-Z][0-9]{1,2}$/
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g

export type BotAvatarFields = Pick<
  IslandItemView,
  'avatarKey' | 'avatarBg' | 'avatarEmoji'
>

export interface BotAvatarRecord extends BotAvatarFields {
  id: string
  name: string
  /** Base64 `data:image/webp|png` URI for raster avatars; absent for emoji. */
  dataUri?: string
  folder: string
}

export interface BotAvatarSnapshot {
  byId: ReadonlyMap<string, BotAvatarRecord>
  byName: ReadonlyMap<string, BotAvatarRecord>
  /** `avatarKey -> dataUri` for every raster avatar found in this scan. */
  dataUris: Readonly<Record<string, string>>
  /** Resolved bots root for this scan; used only for worker-side path matching. */
  botsRoot?: string
}

export interface BotAvatarOptions {
  /** Home directory used only to derive the default bots root / macOS paths. */
  homeDir?: string
  /** Explicit bots root (tests); defaults to `<homeDir>/.orca/bots`. */
  botsRoot?: string
  /** Explicit Orca assets dir(s) (tests). When set, default lookup is skipped. */
  orcaAssetsDir?: string | string[]
  /** Electron's `process.resourcesPath` (injectable for tests). */
  resourcesPath?: string | null
  /** Usually `process.execPath`; used to derive `<app>/resources`. */
  execPath?: string
  /** Usually `ORCA_CLI_COMMAND` or a resolved CLI executable path. */
  cliCommand?: string | null
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  /** Include known OS install locations after the executable-derived paths. */
  defaultInstallDirs?: boolean
  /** Short generic log sink; never receives bot names/ids/paths. */
  log?: (message: string) => void
}

interface CacheEntry {
  botSig: string
  record: BotAvatarRecord | null
  assetPath: string | null
  assetSig: string | null
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return ''
}

function isWithin(parent: string, child: string): boolean {
  const base = path.resolve(parent)
  const target = path.resolve(child)
  const rel = path.relative(base, target)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function bytesEndWith(bytes: Buffer, magic: Buffer): boolean {
  if (bytes.length < magic.length) return false
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic[i]) return false
  }
  return true
}

export function hasWebpMagic(bytes: Buffer): boolean {
  if (bytes.length < 12) return false
  return (
    bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  )
}

export function hasPngMagic(bytes: Buffer): boolean {
  return bytesEndWith(bytes, PNG_MAGIC)
}

function assetDirForResources(resourcesDir: string): string {
  return path.join(resourcesDir, 'app.asar.unpacked', 'out', 'renderer', 'assets')
}

function resourcesDirFromCommand(command: string): string | null {
  const cleaned = command.trim().replace(/^"|"$/g, '')
  if (!cleaned) return null
  const normalized = cleaned.replace(/\\/g, '/')
  const resourceBin = normalized.match(/^(.*?\/resources)\/bin\/[^/]+$/i)
  if (resourceBin) return resourceBin[1]
  const appContents = normalized.match(/^(.*?\.app\/Contents)\/MacOS\/[^/]+$/i)
  if (appContents) return `${appContents[1]}/Resources`
  const parent = path.dirname(cleaned)
  const base = path.basename(parent).toLowerCase()
  if (base === 'resources') return parent
  if (base === 'bin' && path.basename(path.dirname(parent)).toLowerCase() === 'resources') {
    return path.dirname(parent)
  }
  if (path.basename(cleaned).toLowerCase().replace(/\.exe$/, '') === 'orca') {
    return path.join(parent, 'resources')
  }
  return null
}

/** Ordered, deduplicated asset-directory candidates for mascot lookup. */
export function resolveOrcaAssetsDirCandidates(
  options: BotAvatarOptions = {}
): string[] {
  if (options.orcaAssetsDir !== undefined) {
    const explicit = Array.isArray(options.orcaAssetsDir)
      ? options.orcaAssetsDir
      : [options.orcaAssetsDir]
    return explicit.filter((entry) => typeof entry === 'string' && entry.length > 0)
  }
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const home =
    options.homeDir ??
    (platform === 'win32' ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) ??
    homedir()
  const candidates: string[] = []
  const seen = new Set<string>()
  const add = (resourcesDir: string | null | undefined): void => {
    if (!resourcesDir) return
    const dir = path.normalize(assetDirForResources(resourcesDir))
    const key = platform === 'win32' ? dir.toLowerCase() : dir
    if (seen.has(key)) return
    seen.add(key)
    candidates.push(dir)
  }

  const processResources = (process as NodeJS.Process & { resourcesPath?: unknown })
    .resourcesPath
  const resourcesPath =
    options.resourcesPath !== undefined ? options.resourcesPath : processResources
  if (typeof resourcesPath === 'string' && resourcesPath) add(resourcesPath)

  const cliCommand = options.cliCommand ?? env.ORCA_CLI_COMMAND ?? null
  if (typeof cliCommand === 'string' && cliCommand.trim()) {
    add(resourcesDirFromCommand(cliCommand))
  }
  const execPath = options.execPath ?? process.execPath
  if (typeof execPath === 'string' && execPath.trim()) {
    add(resourcesDirFromCommand(execPath))
  }

  if (options.defaultInstallDirs !== false) {
    if (platform === 'win32') {
      const localAppData = env.LOCALAPPDATA
      if (typeof localAppData === 'string' && localAppData) {
        add(path.join(localAppData, 'Programs', 'orca', 'resources'))
      }
    } else if (platform === 'darwin') {
      add('/Applications/Orca.app/Contents/Resources')
      add(path.join(home, 'Applications', 'Orca.app', 'Contents', 'Resources'))
    }
  }
  return candidates
}

function sanitizeEmoji(raw: string): string | undefined {
  const cleaned = raw.replace(CONTROL_CHARS, '').trim()
  if (!cleaned) return undefined
  if (cleaned.length <= 16) return cleaned
  let end = 16
  const code = cleaned.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return cleaned.slice(0, end) || undefined
}

function uploadKey(version: string, bytes: Buffer): string {
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
  const safeVersion = version.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'v'
  const raw = `upload:${safeVersion}:${digest}`
  if (isAvatarKey(raw)) return raw
  return `upload:${digest}`
}

function botJsonShape(value: unknown): { id: string; name: string; avatar: unknown; avatarColor: unknown } | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  if (!id || !name) return null
  if (id.length > 512 || name.length > 256) return null
  return { id, name, avatar: record.avatar, avatarColor: record.avatarColor }
}

export class BotAvatarStore {
  private readonly options: BotAvatarOptions
  private readonly botsRoot: string
  private readonly log: (message: string) => void
  private cache = new Map<string, CacheEntry>()
  private lastSnapshot: BotAvatarSnapshot

  constructor(options: BotAvatarOptions = {}) {
    this.options = options
    const env = options.env ?? process.env
    const platform = options.platform ?? process.platform
    const home =
      options.homeDir ??
      (platform === 'win32' ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) ??
      homedir()
    this.botsRoot = options.botsRoot ?? path.join(home, '.orca', 'bots')
    this.lastSnapshot = {
      byId: new Map(),
      byName: new Map(),
      dataUris: {},
      botsRoot: this.botsRoot
    }
    this.log = options.log ?? (() => {})
  }

  private logBrief(message: string): void {
    try {
      this.log(message)
    } catch {
      // Logging must never throw into polling.
    }
  }

  private async readBoundedRegular(
    filePath: string,
    maxBytes: number,
    parentDir: string
  ): Promise<Buffer | null> {
    if (!isWithin(parentDir, filePath)) return null
    try {
      const info = await lstat(filePath)
      if (!info.isFile() || info.isSymbolicLink()) return null
      if (info.size > maxBytes) return null
      const bytes = await readFile(filePath)
      if (bytes.length > maxBytes) return null
      return bytes
    } catch {
      return null
    }
  }

  private async findMascotFile(id: string): Promise<{ filePath: string; sig: string } | null> {
    const candidates = resolveOrcaAssetsDirCandidates(this.options)
    const pattern = new RegExp(`^${id}-[A-Za-z0-9_-]+\\.webp$`)
    for (const assetsDir of candidates) {
      let entries: string[]
      try {
        entries = (await readdir(assetsDir)).sort()
      } catch {
        continue
      }
      for (const name of entries) {
        if (!pattern.test(name)) continue
        if (name.includes('-rim-') || name.includes('-cut-')) continue
        const filePath = path.join(assetsDir, name)
        if (!isWithin(assetsDir, filePath)) continue
        try {
          const info = await lstat(filePath)
          if (!info.isFile() || info.isSymbolicLink()) continue
          if (info.size > MAX_MASCOT_BYTES) {
            this.logBrief('Bot 吉祥物头像文件过大，已忽略')
            continue
          }
          return { filePath, sig: `${info.mtimeMs}:${info.size}` }
        } catch {
          continue
        }
      }
    }
    return null
  }

  private async resolveRecord(
    folder: string,
    dir: string,
    id: string,
    name: string,
    avatar: unknown,
    avatarColor: unknown
  ): Promise<{ record: BotAvatarRecord | null; assetPath: string | null; assetSig: string | null }> {
    const avatarString = typeof avatar === 'string' ? avatar : ''
    if (avatarString.startsWith('mascot:')) {
      const mascotId = avatarString.slice('mascot:'.length)
      if (!MASCOT_ID_PATTERN.test(mascotId)) return { record: null, assetPath: null, assetSig: null }
      const found = await this.findMascotFile(mascotId)
      if (!found) return { record: null, assetPath: null, assetSig: null }
      const bytes = await this.readBoundedRegular(found.filePath, MAX_MASCOT_BYTES, path.dirname(found.filePath))
      if (!bytes) return { record: null, assetPath: null, assetSig: null }
      if (!hasWebpMagic(bytes)) {
        this.logBrief('Bot 吉祥物头像格式无效，已忽略')
        return { record: null, assetPath: found.filePath, assetSig: found.sig }
      }
      const bg = isAvatarBg(avatarColor) ? avatarColor : DEFAULT_MASCOT_BG
      const key = `mascot:${mascotId}`
      return {
        record: {
          id,
          name,
          folder,
          avatarKey: key,
          avatarBg: bg,
          dataUri: `data:image/webp;base64,${bytes.toString('base64')}`
        },
        assetPath: found.filePath,
        assetSig: found.sig
      }
    }
    if (avatarString.startsWith('upload:')) {
      const version = avatarString.slice('upload:'.length)
      const uploadPath = path.join(dir, 'avatar.png')
      if (!isWithin(dir, uploadPath)) return { record: null, assetPath: null, assetSig: null }
      let info
      try {
        info = await lstat(uploadPath)
      } catch {
        return { record: null, assetPath: null, assetSig: null }
      }
      if (!info.isFile() || info.isSymbolicLink()) {
        return { record: null, assetPath: null, assetSig: null }
      }
      if (info.size > MAX_UPLOAD_BYTES) {
        this.logBrief('Bot 上传头像文件过大，已忽略')
        return { record: null, assetPath: null, assetSig: null }
      }
      const bytes = await readFile(uploadPath)
      if (bytes.length > MAX_UPLOAD_BYTES) {
        this.logBrief('Bot 上传头像文件过大，已忽略')
        return { record: null, assetPath: null, assetSig: null }
      }
      if (!hasPngMagic(bytes)) {
        this.logBrief('Bot 上传头像格式无效，已忽略')
        return { record: null, assetPath: uploadPath, assetSig: `${info.mtimeMs}:${info.size}` }
      }
      const key = uploadKey(version, bytes)
      return {
        record: {
          id,
          name,
          folder,
          avatarKey: key,
          dataUri: `data:image/png;base64,${bytes.toString('base64')}`
        },
        assetPath: uploadPath,
        assetSig: `${info.mtimeMs}:${info.size}`
      }
    }
    const lower = avatarString.toLowerCase()
    if (
      lower.startsWith('http:') ||
      lower.startsWith('https:') ||
      lower.startsWith('data:')
    ) {
      return { record: null, assetPath: null, assetSig: null }
    }
    const emoji = sanitizeEmoji(avatarString)
    if (!emoji) return { record: null, assetPath: null, assetSig: null }
    return {
      record: { id, name, folder, avatarEmoji: emoji },
      assetPath: null,
      assetSig: null
    }
  }

  private async cachedAssetUnchanged(entry: CacheEntry): Promise<boolean> {
    if (!entry.assetPath) return true
    try {
      const info = await lstat(entry.assetPath)
      if (!info.isFile() || info.isSymbolicLink()) return false
      return `${info.mtimeMs}:${info.size}` === entry.assetSig
    } catch {
      return false
    }
  }

  /** Rescans the bots root, reusing unchanged entries, and returns a lookup view. */
  async refresh(): Promise<BotAvatarSnapshot> {
    let names: string[]
    try {
      const info = await lstat(this.botsRoot)
      if (!info.isDirectory() || info.isSymbolicLink()) {
        this.lastSnapshot = {
          byId: new Map(),
          byName: new Map(),
          dataUris: {},
          botsRoot: this.botsRoot
        }
        this.cache.clear()
        return this.lastSnapshot
      }
      names = (await readdir(this.botsRoot)).sort().slice(0, MAX_BOT_FOLDERS)
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        this.logBrief('无法读取 Bot 头像目录，已忽略')
      }
      this.lastSnapshot = {
        byId: new Map(),
        byName: new Map(),
        dataUris: {},
        botsRoot: this.botsRoot
      }
      this.cache.clear()
      return this.lastSnapshot
    }

    const nextCache = new Map<string, CacheEntry>()
    const byId = new Map<string, BotAvatarRecord>()
    const byName = new Map<string, BotAvatarRecord>()
    const dataUris: Record<string, string> = {}

    for (const folder of names) {
      if (!folder || folder === '.' || folder === '..') continue
      const dir = path.join(this.botsRoot, folder)
      if (!isWithin(this.botsRoot, dir)) continue
      try {
        const dirInfo = await lstat(dir)
        if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) continue
      } catch {
        continue
      }
      const jsonPath = path.join(dir, 'bot.json')
      if (!isWithin(dir, jsonPath)) continue
      let jsonInfo
      try {
        jsonInfo = await lstat(jsonPath)
      } catch {
        continue
      }
      if (!jsonInfo.isFile() || jsonInfo.isSymbolicLink()) continue
      if (jsonInfo.size > MAX_BOT_JSON_BYTES) {
        this.logBrief('Bot 配置文件过大，已忽略')
        continue
      }
      const botSig = `${jsonInfo.mtimeMs}:${jsonInfo.size}`
      const prior = this.cache.get(folder)
      // Entries whose avatar asset was missing have no asset signature to
      // compare, so they are re-resolved on every poll until the asset appears.
      const hasResolvableAsset = prior !== undefined && (prior.record !== null || prior.assetPath !== null)
      if (prior && prior.botSig === botSig && hasResolvableAsset && (await this.cachedAssetUnchanged(prior))) {
        nextCache.set(folder, prior)
        if (prior.record) {
          if (!byId.has(prior.record.id)) byId.set(prior.record.id, prior.record)
          if (!byName.has(prior.record.name)) byName.set(prior.record.name, prior.record)
          if (prior.record.avatarKey && prior.record.dataUri) {
            dataUris[prior.record.avatarKey] = prior.record.dataUri
          }
        }
        continue
      }

      let parsed: unknown
      try {
        const bytes = await this.readBoundedRegular(jsonPath, MAX_BOT_JSON_BYTES, dir)
        if (!bytes) {
          this.logBrief('Bot 配置文件无法读取，已忽略')
          continue
        }
        parsed = JSON.parse(bytes.toString('utf8').replace(/^\ufeff/, ''))
      } catch {
        this.logBrief('Bot 配置文件格式无效，已忽略')
        continue
      }
      const shape = botJsonShape(parsed)
      if (!shape) {
        this.logBrief('Bot 配置文件字段无效，已忽略')
        continue
      }
      const resolved = await this.resolveRecord(
        folder,
        dir,
        shape.id,
        shape.name,
        shape.avatar,
        shape.avatarColor
      )
      const entry: CacheEntry = {
        botSig,
        record: resolved.record,
        assetPath: resolved.assetPath,
        assetSig: resolved.assetSig
      }
      nextCache.set(folder, entry)
      if (entry.record) {
        if (!byId.has(entry.record.id)) byId.set(entry.record.id, entry.record)
        if (!byName.has(entry.record.name)) byName.set(entry.record.name, entry.record)
        if (entry.record.avatarKey && entry.record.dataUri) {
          dataUris[entry.record.avatarKey] = entry.record.dataUri
        }
      }
    }

    this.cache = nextCache
    this.lastSnapshot = { byId, byName, dataUris, botsRoot: this.botsRoot }
    return this.lastSnapshot
  }

  /** Returns the last snapshot without touching the filesystem. */
  getSnapshot(): BotAvatarSnapshot {
    return this.lastSnapshot
  }
}

/**
 * True when `workspacePath` resolves to the Bot folder itself or to a path
 * strictly inside `<botsRoot>/<record.folder>` with a real separator boundary
 * (so `/bots/alpha-two` never matches `/bots/alpha`). Both sides are resolved
 * and, on Windows, compared case-insensitively like the filesystem does.
 */
export function isWorkspaceInBotFolder(
  workspacePath: string,
  botsRoot: string,
  folder: string
): boolean {
  if (!workspacePath || !botsRoot || !folder) return false
  if (folder === '.' || folder === '..' || /[\\/]/.test(folder)) return false
  let base = path.resolve(botsRoot, folder)
  let target = path.resolve(workspacePath)
  if (process.platform === 'win32') {
    base = base.toLowerCase()
    target = target.toLowerCase()
  }
  const rel = path.relative(base, target)
  if (rel === '') return true
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

/** Copies only validated avatar fields from a record onto an item view. */
export function applyBotAvatarFields(
  item: IslandItemView,
  record: BotAvatarRecord | undefined
): IslandItemView {
  if (!record) return item
  const next: IslandItemView = { ...item }
  if (isAvatarKey(record.avatarKey)) {
    next.avatarKey = record.avatarKey
    if (
      typeof record.avatarBg === 'string' &&
      AVATAR_BG_PATTERN.test(record.avatarBg) &&
      record.avatarKey.startsWith('mascot:')
    ) {
      next.avatarBg = record.avatarBg
    }
  }
  if (typeof record.avatarEmoji === 'string' && record.avatarEmoji.length <= 16) {
    next.avatarEmoji = record.avatarEmoji.replace(CONTROL_CHARS, '')
  }
  return next
}
