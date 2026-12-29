// Deterministic placeholder identity for remote Bot rows without an avatar.
//
// Remote Orca Servers cannot be read from local disk and `orca bot list --json`
// does not yet expose `avatar`/`avatarColor` for them. Until Orca ships that
// field, every remote Bot without a manual override or auto avatar displays a
// stable "server colour + Bot initial" placeholder. The colour depends only on
// the server selector / host label, so it survives refreshes and restarts and
// matches between the console panel and the floating-island helper
// (`helper/src/ui/app.js` mirrors the same hash and HSL conversion; the shared
// fixture in `test/fixtures/remote-placeholder.json` pins golden values).

import type { IslandItemView } from './types'

/** Strips only a standalone `远程` / `Remote` prefix token followed by
 *  whitespace; names such as `远程办公` keep their full value. */
export function stripRemotePrefix(label: string): string {
  const trimmed = String(label ?? '').trim()
  const match = /^(?:远程|Remote)\s+(.+)$/.exec(trimmed)
  return match ? match[1].trim() : trimmed
}

function hashString(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  }
  return hash
}

/** Converts HSL (hue 0-359, saturation/lightness percent) to lowercase `#rrggbb`. */
function hslToHex(hue: number, saturation: number, lightness: number): string {
  const s = saturation / 100
  const l = lightness / 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  const hPrime = hue / 60
  const x = c * (1 - Math.abs((hPrime % 2) - 1))
  const m = l - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (hPrime < 1) {
    r = c
    g = x
  } else if (hPrime < 2) {
    r = x
    g = c
  } else if (hPrime < 3) {
    g = c
    b = x
  } else if (hPrime < 4) {
    g = x
    b = c
  } else if (hPrime < 5) {
    r = x
    b = c
  } else {
    r = c
    b = x
  }
  const channel = (value: number): string =>
    Math.round(Math.max(0, Math.min(1, value + m)) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${channel(r)}${channel(g)}${channel(b)}`
}

/** First visible character of a Bot name (supports CJK and surrogate pairs). */
export function botInitialOf(name: string): string {
  const chars = Array.from(typeof name === 'string' ? name.trim() : '')
  return chars.length > 0 ? chars[0].toUpperCase() : '?'
}

/** Avalanche mix so sequential keys (`server-a`, `server-b`, ...) spread
 *  across the full hue wheel instead of landing on adjacent hues. */
function mixHash(hash: number): number {
  let value = hash >>> 0
  value ^= value >>> 16
  value = Math.imul(value, 0x7feb352d) >>> 0
  value ^= value >>> 15
  value = Math.imul(value, 0x846ca68b) >>> 0
  value ^= value >>> 16
  return value >>> 0
}

/** Deterministic server colour for a selector / host label. A mixed 32-bit
 *  hash maps into a large HSL space (hue x saturation x lightness), so distinct
 *  servers do not collide in a small 10-colour palette and sequential names
 *  stay visibly far apart. */
export function serverAvatarColor(serverKey: string): string {
  const value = typeof serverKey === 'string' ? serverKey : ''
  const mixed = mixHash(hashString(value))
  const hue = mixed % 360
  const saturation = 55 + ((mixed >>> 9) % 12)
  const lightness = 38 + ((mixed >>> 17) % 9)
  return hslToHex(hue, saturation, lightness)
}

function selectorFromRemoteId(id: string): string {
  if (!id.startsWith('remote:')) return ''
  const parts = id.split(':')
  if (parts[1] === 'bot' && parts.length >= 4) return parts[2] ?? ''
  if (parts[1] === 'agent' && parts.length >= 4) return parts[2] ?? ''
  return ''
}

/** Stable server identity for one remote Bot row, or '' for local rows. */
export function remoteServerKeyForItem(
  item: Pick<IslandItemView, 'kind' | 'id' | 'hostLabel' | 'target'>
): string {
  if (item.kind !== 'bot') return ''
  const rawHostLabel = typeof item.hostLabel === 'string' ? item.hostLabel.trim() : ''
  const host = stripRemotePrefix(rawHostLabel)
  if (host) return host
  const target = item.target
  if (target && target.type === 'bot_chat') {
    const environment = typeof target.environment === 'string' ? target.environment.trim() : ''
    if (environment) return environment
  }
  const trimmedId = typeof item.id === 'string' ? item.id.trim() : ''
  if (trimmedId) {
    if (trimmedId.startsWith('remote:')) return selectorFromRemoteId(trimmedId) || trimmedId
    if (rawHostLabel) return rawHostLabel
  }
  return ''
}

/** True when an item is a remote Bot row that may use the placeholder identity. */
export function isRemoteBotRow(
  item: Pick<IslandItemView, 'kind' | 'id' | 'hostLabel' | 'target'>
): boolean {
  return remoteServerKeyForItem(item).length > 0
}

export interface RemotePlaceholderAvatar {
  text: string
  color: string
  serverKey: string
}

/** Display label used for the placeholder initial; mirrors Helper `placeholderLabel`. */
export function remotePlaceholderLabel(
  item: Pick<IslandItemView, 'botName' | 'agent' | 'title' | 'workspaceName'>
): string {
  for (const candidate of [item.botName, item.agent, item.title, item.workspaceName]) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : ''
    if (trimmed) return trimmed
  }
  return 'Bot'
}

/** Builds the stable placeholder avatar for one remote Bot row, or null. */
export function remoteBotPlaceholder(
  item: Pick<
    IslandItemView,
    'kind' | 'id' | 'hostLabel' | 'target' | 'botName' | 'title' | 'agent' | 'workspaceName'
  >
): RemotePlaceholderAvatar | null {
  const serverKey = remoteServerKeyForItem(item)
  if (!serverKey) return null
  return {
    text: botInitialOf(remotePlaceholderLabel(item)),
    color: serverAvatarColor(serverKey),
    serverKey
  }
}
