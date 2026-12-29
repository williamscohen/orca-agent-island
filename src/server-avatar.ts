// Deterministic placeholder identity for remote Bot rows without an avatar.
//
// Remote Orca Servers cannot be read from local disk and `orca bot list --json`
// does not yet expose `avatar`/`avatarColor` for them. Until Orca ships that
// field, every remote Bot without a manual override or auto avatar displays a
// stable "server colour + Bot initial" placeholder. The colour depends only on
// the server selector / host label, so it survives refreshes and restarts and
// matches between the console panel and the floating-island helper
// (`helper/src/ui/app.js` mirrors the same hash and palette).

import type { IslandItemView } from './types'

/** Same palette order as the helper's `COLORS` array. */
export const SERVER_AVATAR_COLORS = [
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#f97316',
  '#10b981',
  '#06b6d4',
  '#ef4444',
  '#6366f1',
  '#d946ef',
  '#f59e0b'
] as const

function stripRemotePrefix(label: string): string {
  return label.replace(/^远程\s*/, '').trim()
}

/** First visible character of a Bot name (supports CJK and surrogate pairs). */
export function botInitialOf(name: string): string {
  const chars = Array.from(typeof name === 'string' ? name.trim() : '')
  return chars.length > 0 ? chars[0].toUpperCase() : '?'
}

/** Deterministic server colour for a selector / host label. */
export function serverAvatarColor(serverKey: string): string {
  let hash = 0
  const value = typeof serverKey === 'string' ? serverKey : ''
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  }
  return SERVER_AVATAR_COLORS[hash % SERVER_AVATAR_COLORS.length]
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
  const host = typeof item.hostLabel === 'string' ? stripRemotePrefix(item.hostLabel) : ''
  if (host) return host
  const target = item.target
  if (target && target.type === 'bot_chat') {
    const environment = typeof target.environment === 'string' ? target.environment.trim() : ''
    if (environment) return environment
  }
  const trimmedId = typeof item.id === 'string' ? item.id.trim() : ''
  if (trimmedId) {
    if (trimmedId.startsWith('remote:')) return selectorFromRemoteId(trimmedId) || trimmedId
    if (typeof item.hostLabel === 'string' && item.hostLabel.trim()) return item.hostLabel.trim()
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

/** Builds the stable placeholder avatar for one remote Bot row, or null. */
export function remoteBotPlaceholder(
  item: Pick<IslandItemView, 'kind' | 'id' | 'hostLabel' | 'target' | 'botName' | 'title' | 'agent'>
): RemotePlaceholderAvatar | null {
  const serverKey = remoteServerKeyForItem(item)
  if (!serverKey) return null
  const label = (item.botName || item.agent || item.title || 'Bot').trim() || 'Bot'
  return {
    text: botInitialOf(label),
    color: serverAvatarColor(serverKey),
    serverKey
  }
}
