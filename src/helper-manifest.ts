// Release manifest for the native floating-island helper.
//
// The helper binary is NOT committed to the plugin repository. When the user
// clicks "下载并启用桌面悬浮岛", the worker downloads the asset for this
// platform from a GitHub Release of `williamscohen/orca-agent-island`, checks
// its SHA-256 against the digest embedded below, and only then moves it into
// the per-user cache directory outside the plugin folder.
//
// Phase 3's release workflow must publish exactly these asset names (plus
// SHA256SUMS.txt) under the tag `v<HELPER_VERSION>`:
//   orca-agent-island-helper-win32-x64.exe
//   orca-agent-island-helper-darwin-arm64
//   orca-agent-island-helper-darwin-x64
//   SHA256SUMS.txt
//
// TODO(release): v0.1.0 has no tagged Release yet, so every digest below is
// an empty placeholder. Fill all three with the 64-character lowercase hex
// SHA-256 of the matching asset (see docs/helper-release.md) in the commit
// that bakes the release, then bump the plugin version. While a digest is
// empty or not valid 64-hex, downloadAndEnable() refuses with
// `manifest_placeholder` before any network request and never executes an
// unverified binary.
import { posix, win32 } from 'node:path'
import type { HelperPlatform } from './types'

export const HELPER_VERSION = '0.1.0'
export const HELPER_REPO = 'williamscohen/orca-agent-island'
export const HELPER_CHECKSUM_ASSET = 'SHA256SUMS.txt'

/** Release asset file name per platform. Keep in sync with Phase 3 workflow. */
export const HELPER_ASSET_NAMES: Readonly<Record<HelperPlatform, string>> = {
  'win32-x64': 'orca-agent-island-helper-win32-x64.exe',
  'darwin-arm64': 'orca-agent-island-helper-darwin-arm64',
  'darwin-x64': 'orca-agent-island-helper-darwin-x64'
}

export const SHA256_PATTERN = /^[0-9a-f]{64}$/

export interface ChecksumManifest {
  readonly [version: string]: Readonly<Partial<Record<HelperPlatform, string>>>
}

/**
 * Embedded SHA-256 digests, keyed by helper version then platform.
 *
 * TODO(release): replace the three empty strings under `0.1.0` with the
 * digests that `sha256sum`/`shasum -a 256` prints for the release assets.
 */
export const HELPER_SHA256: ChecksumManifest = {
  '0.1.0': {
    'win32-x64': '',
    'darwin-arm64': '',
    'darwin-x64': ''
  }
}

export function helperAssetName(platform: HelperPlatform): string {
  return HELPER_ASSET_NAMES[platform]
}

/** `https://github.com/<repo>/releases/download/v<version>/<asset>` */
export function helperDownloadUrl(
  version: string,
  platform: HelperPlatform,
  repo: string = HELPER_REPO
): string {
  return `https://github.com/${repo}/releases/download/v${version}/${helperAssetName(platform)}`
}

/** URL of the `SHA256SUMS.txt` asset of the same Release (for docs/scripts). */
export function helperChecksumsUrl(version: string, repo: string = HELPER_REPO): string {
  return `https://github.com/${repo}/releases/download/v${version}/${HELPER_CHECKSUM_ASSET}`
}

/** Lowercase 64-hex digest, or null when the value is empty / placeholder / malformed. */
export function normalizeDigest(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const digest = value.trim().toLowerCase()
  return SHA256_PATTERN.test(digest) ? digest : null
}

/** The embedded digest for a version/platform, or null while it is a placeholder. */
export function digestFor(
  version: string,
  platform: HelperPlatform,
  manifest: ChecksumManifest = HELPER_SHA256
): string | null {
  return normalizeDigest(manifest[version]?.[platform])
}

/** True when the embedded manifest carries a usable digest for this release. */
export function isDigestReady(
  version: string,
  platform: HelperPlatform,
  manifest: ChecksumManifest = HELPER_SHA256
): boolean {
  return digestFor(version, platform, manifest) !== null
}

/** Maps Node's `process.platform`/`process.arch` to a supported helper platform. */
export function detectPlatform(
  platform: string = process.platform,
  arch: string = process.arch
): HelperPlatform | null {
  if (platform === 'win32' && arch === 'x64') return 'win32-x64'
  if (platform === 'darwin' && arch === 'arm64') return 'darwin-arm64'
  if (platform === 'darwin' && arch === 'x64') return 'darwin-x64'
  return null
}

export interface CacheRootOptions {
  platform?: NodeJS.Platform | string
  env?: Record<string, string | undefined>
  homeDir?: string
}

/** Parent of the per-version helper directory, outside the plugin folder:
 *  Windows `%LOCALAPPDATA%`, macOS `~/Library/Application Support`. */
export function helperDataRoot(options: CacheRootOptions = {}): string | null {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  if (platform === 'win32') {
    const localAppData = (env.LOCALAPPDATA ?? '').trim()
    if (!localAppData) return null
    // Normally `%LOCALAPPDATA%` is a Windows path (`C:\Users\...`). A POSIX-style
    // root (e.g. a temp dir passed by tests on Linux) keeps POSIX separators so
    // filesystem calls resolve under that directory.
    return localAppData.startsWith('/')
      ? posix.join(localAppData, 'orca-agent-island', 'bin')
      : win32.join(localAppData, 'orca-agent-island', 'bin')
  }
  if (platform === 'darwin') {
    const home = (options.homeDir ?? env.HOME ?? '').trim()
    if (!home) return null
    return posix.join(home, 'Library', 'Application Support', 'orca-agent-island', 'bin')
  }
  return null
}

/** Per-version cache directory: `<root>/<version>/`. */
export function helperCacheDir(
  platform: HelperPlatform,
  version: string = HELPER_VERSION,
  options: CacheRootOptions = {}
): string | null {
  const platformName = platform.startsWith('win32') ? 'win32' : 'darwin'
  const root = helperDataRoot({ ...options, platform: platformName })
  if (!root) return null
  const join = platformName === 'win32' && !root.startsWith('/') ? win32.join : posix.join
  return join(root, version)
}

/** Full cached binary path: `<root>/<version>/<asset>`. */
export function helperCachePath(
  platform: HelperPlatform,
  version: string = HELPER_VERSION,
  options: CacheRootOptions = {}
): string | null {
  const dir = helperCacheDir(platform, version, options)
  if (!dir) return null
  const join = platform.startsWith('win32') && !dir.startsWith('/') ? win32.join : posix.join
  return join(dir, helperAssetName(platform))
}

/**
 * Parses a `SHA256SUMS.txt` body (`<hex>  <name>` or `<hex> *<name>` per line)
 * into a map of file name -> lowercase digest. Invalid lines are skipped.
 */
export function parseSha256Sums(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line)
    if (!match) continue
    const digest = match[1].toLowerCase()
    const name = match[2].trim()
    if (name) out[name] = digest
  }
  return out
}
