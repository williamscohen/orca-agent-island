import { describe, expect, it } from 'vitest'
import {
  SERVER_AVATAR_COLORS,
  botInitialOf,
  isRemoteBotRow,
  remoteBotPlaceholder,
  remoteServerKeyForItem,
  serverAvatarColor
} from '../src/server-avatar'
import type { IslandItemView } from '../src/types'

function bot(overrides: Partial<IslandItemView> = {}): IslandItemView {
  return {
    id: 'bot:item:server-a:RemoteAlpha:1',
    kind: 'bot',
    source: 'bot_item',
    state: 'working',
    unread: false,
    title: 'Task',
    botName: 'RemoteAlpha',
    hostLabel: 'server-a',
    startedAt: 1,
    updatedAt: 2,
    elapsedMs: 0,
    target: { type: 'bot_chat', bot: 'RemoteAlpha', chatId: 'c1', environment: 'server-a' },
    ...overrides
  }
}

describe('remote Bot placeholder identity', () => {
  it('takes the first visible character including CJK and emoji surrogate pairs', () => {
    expect(botInitialOf('远程助手')).toBe('远')
    expect(botInitialOf('  alpha bot')).toBe('A')
    expect(botInitialOf('🚀 Bot')).toBe('🚀')
    expect(botInitialOf('   ')).toBe('?')
  })

  it('derives a deterministic server colour: same server stable, different servers differ', () => {
    const a1 = serverAvatarColor('server-a')
    const a2 = serverAvatarColor('server-a')
    const b = serverAvatarColor('server-b')
    expect(a1).toBe(a2)
    expect(SERVER_AVATAR_COLORS).toContain(a1)
    expect(b).not.toBe(a1)
    expect(serverAvatarColor('')).toBe(SERVER_AVATAR_COLORS[0])
  })

  it('recognizes remote Bots via hostLabel, target.environment or remote: ids only', () => {
    expect(remoteServerKeyForItem(bot())).toBe('server-a')
    expect(remoteServerKeyForItem(bot({ hostLabel: '远程 server-b' }))).toBe('server-b')
    expect(
      remoteServerKeyForItem(bot({ id: 'remote:bot:server-c:RemoteC', hostLabel: undefined, target: undefined }))
    ).toBe('server-c')
    expect(
      remoteServerKeyForItem(
        bot({ id: 'local-id', hostLabel: undefined, target: { type: 'bot_chat', bot: 'B', chatId: 'c', environment: 'server-d' } })
      )
    ).toBe('server-d')
    // Local Bots and terminal Agents are never treated as remote rows.
    expect(remoteServerKeyForItem(bot({ id: 'bot:item:LocalBot:1', hostLabel: undefined, target: undefined }))).toBe('')
    expect(isRemoteBotRow(bot({ hostLabel: undefined, target: undefined }))).toBe(false)
    expect(isRemoteBotRow(bot({ kind: 'agent', source: 'terminal' }))).toBe(false)
  })

  it('builds placeholder text/colour and stays stable across repeated calls', () => {
    const first = remoteBotPlaceholder(bot())
    expect(first).toEqual({
      text: 'R',
      color: serverAvatarColor('server-a'),
      serverKey: 'server-a'
    })
    expect(remoteBotPlaceholder(bot())).toEqual(first)
    expect(remoteBotPlaceholder(bot({ hostLabel: undefined, target: undefined }))).toBeNull()
  })
})
