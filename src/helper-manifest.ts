// Release manifest for the native floating-island helper.
//
// The helper binary is NOT committed to the plugin repository. When the user
// clicks "下载并启用桌面悬浮岛", the worker downloads the asset for this
// platform from the GitHub Release of `williamscohen/orca-agent-island` tagged
// `v<HELPER_VERSION>`, checks its SHA-256 against the digest embedded below,
// and only then moves it into the per-user cache directory outside the plugin
// folder.
//
// The Release publishes exactly these asset names (plus SHA256SUMS.txt) under
// the tag `v<HELPER_VERSION>`:
//   orca-agent-island-helper-win32-x64.exe
//   orca-agent-island-helper-darwin-arm64
//   orca-agent-island-helper-darwin-x64
//   SHA256SUMS.txt
//
// v0.1.0 digests are historical: they come from the published v0.1.0 release
// SHA256SUMS.txt and remain embedded unchanged. The v0.1.1 digests come from
// the SHA256SUMS.txt produced by the `helper-v0.1.1` Release workflow run
// 51750096278 and were checked locally against the downloaded assets before
// backfill. The v0.2.0 digests come from the SHA256SUMS.txt produced by the
// `helper-v0.2.0` Release workflow run 51885953197 and were checked locally
// against the downloaded Draft Release v0.2.0 assets before backfill. The
// v0.2.1 digests come from the SHA256SUMS.txt produced by the `helper-v0.2.1`
// Release workflow run 51964063303 and were checked locally against the
// downloaded Draft Release v0.2.1 assets before backfill. The v0.2.3 digests
// come from the SHA256SUMS.txt produced by the `helper-v0.2.3` Release
// workflow run 52285177376 on M1 and were checked locally against the
// downloaded Draft Release v0.2.3 assets (and their GitHub asset digests)
// before backfill. The v0.2.4 digests come from the SHA256SUMS.txt produced by
// the `helper-v0.2.4` Release workflow run 52459497647 on M1 and were checked
// locally against the downloaded Draft Release v0.2.4 assets (and their GitHub
// asset digests) before backfill. The v0.2.7 digests come from the
// SHA256SUMS.txt produced by the `helper-v0.2.7` Release workflow run
// 52687160913 on M1 and were checked locally against the downloaded Draft
// Release v0.2.7 assets (and their GitHub asset digests) before backfill.
// An empty or malformed digest is always treated as a placeholder:
// downloadAndEnable() refuses with `manifest_placeholder` before any network
// request and never executes an unverified binary.
import { posix, win32 } from 'node:path'
import type { HelperPlatform } from './types'

export const HELPER_VERSION = '0.2.7'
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
 * The v0.1.0 entries preserve the published v0.1.0 Release SHA256SUMS.txt
 * (64-character lowercase hex, checked against the downloaded assets). The
 * v0.1.1 entries mirror the SHA256SUMS.txt from Release workflow run
 * 51750096278 (also verified locally). The v0.2.0 entries mirror the
 * SHA256SUMS.txt from Release workflow run 51885953197, verified locally
 * against the downloaded Draft Release v0.2.0 assets before backfill. The
 * v0.2.1 entries mirror the SHA256SUMS.txt from Release workflow run
 * 51964063303, verified locally against the downloaded Draft Release v0.2.1
 * assets before backfill. The v0.2.3 entries mirror the SHA256SUMS.txt from
 * Release workflow run 52285177376 on M1, verified locally against the
 * downloaded Draft Release v0.2.3 assets (and their GitHub asset digests)
 * before backfill. The v0.2.4 entries mirror the SHA256SUMS.txt from Release
 * workflow run 52459497647 on M1, verified locally against the downloaded
 * Draft Release v0.2.4 assets (and their GitHub asset digests) before
 * backfill; all published versions stay embedded. The v0.2.7 entries mirror
 * the SHA256SUMS.txt from Release workflow run 52687160913 on M1, verified
 * locally against the downloaded Draft Release v0.2.7 assets (and their
 * GitHub asset digests) before backfill. Empty or malformed values remain
 * placeholders and are refused by `normalizeDigest()` /
 * `downloadAndEnable()`.
 */
export const HELPER_SHA256: ChecksumManifest = {
  '0.1.0': {
    'win32-x64': 'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019',
    'darwin-arm64': 'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb',
    'darwin-x64': '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6'
  },
  '0.1.1': {
    'win32-x64': 'a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0',
    'darwin-arm64': 'e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a',
    'darwin-x64': '54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be'
  },
  '0.2.0': {
    'win32-x64': 'e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858',
    'darwin-arm64': 'cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04',
    'darwin-x64': '8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3'
  },
  '0.2.1': {
    'win32-x64': '7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964',
    'darwin-arm64': '025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085',
    'darwin-x64': '486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e'
  },
  '0.2.3': {
    'win32-x64': '01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907',
    'darwin-arm64': '1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f',
    'darwin-x64': '1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b'
  },
  '0.2.4': {
    'win32-x64': '76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43',
    'darwin-arm64': 'd57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4',
    'darwin-x64': '143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3'
  },
  '0.2.7': {
    'win32-x64': '2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72',
    'darwin-arm64': 'e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9',
    'darwin-x64': '120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5'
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
