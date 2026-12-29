import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  botInitialOf,
  isRemoteBotRow,
  remoteBotPlaceholder,
  remotePlaceholderLabel,
  remoteServerKeyForItem,
  serverAvatarColor
} from '../src/server-avatar'
import type { IslandItemView } from '../src/types'

interface PlaceholderFixture {
  cases: Array<{
    name: string
    item: Partial<IslandItemView>
    expected: { serverKey: string; text: string; color: string }
  }>
}

const fixture = JSON.parse(
  readFileSync(path.resolve(process.cwd(), 'test/fixtures/remote-placeholder.json'), 'utf8')
) as PlaceholderFixture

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

function fixtureItem(raw: Partial<IslandItemView>): IslandItemView {
  return {
    id: 'bot:item:test:1',
    kind: 'bot',
    source: 'bot_item',
    state: 'working',
    unread: false,
    title: '',
    startedAt: 1,
    updatedAt: 2,
    elapsedMs: 0,
    ...raw
  }
}

describe('remote Bot placeholder identity', () => {
  it('takes the first visible character including CJK and emoji surrogate pairs', () => {
    expect(botInitialOf('远程助手')).toBe('远')
    expect(botInitialOf('  alpha bot')).toBe('A')
    expect(botInitialOf('🚀 Bot')).toBe('🚀')
    expect(botInitialOf('   ')).toBe('?')
  })

  it('derives a wide deterministic server colour without 10-palette collisions', () => {
    const a1 = serverAvatarColor('server-a')
    const a2 = serverAvatarColor('server-a')
    const k = serverAvatarColor('server-k')
    expect(a1).toBe(a2)
    expect(a1).toMatch(/^#[0-9a-f]{6}$/)
    // Previously server-a and server-k mapped to the same 10-palette entry.
    expect(k).not.toBe(a1)
    const palette = new Set<string>()
    for (let i = 0; i < 26; i += 1) {
      palette.add(serverAvatarColor(`server-${String.fromCharCode(97 + i)}`))
    }
    expect(palette.size).toBe(26)
    expect(serverAvatarColor('')).toBe('#962c2c')
  })

  it('strips only a standalone 远程 / Remote prefix token', () => {
    expect(remoteServerKeyForItem(bot({ hostLabel: '远程 server-b' }))).toBe('server-b')
    expect(remoteServerKeyForItem(bot({ hostLabel: 'Remote server-b' }))).toBe('server-b')
    // 远程办公 is a name, not a prefix: it must not collapse to 办公.
    expect(remoteServerKeyForItem(bot({ hostLabel: '远程办公', target: undefined }))).toBe('远程办公')
    expect(remoteServerKeyForItem(bot({ hostLabel: '办公', target: undefined }))).toBe('办公')
    expect(
      serverAvatarColor(remoteServerKeyForItem(bot({ hostLabel: '远程办公', target: undefined })))
    ).not.toBe(
      serverAvatarColor(remoteServerKeyForItem(bot({ hostLabel: '办公', target: undefined })))
    )
    expect(remoteServerKeyForItem(bot({ hostLabel: '  remote-f  ', target: undefined }))).toBe(
      'remote-f'
    )
    expect(isRemoteBotRow(bot({ hostLabel: '远程办公', target: undefined }))).toBe(true)
  })

  it('recognizes remote Bots via hostLabel, target.environment or remote: ids only', () => {
    expect(remoteServerKeyForItem(bot())).toBe('server-a')
    expect(remoteServerKeyForItem(bot({ hostLabel: '远程 server-b' }))).toBe('server-b')
    expect(
      remoteServerKeyForItem(
        bot({ id: 'remote:bot:server-c:RemoteC', hostLabel: undefined, target: undefined })
      )
    ).toBe('server-c')
    expect(
      remoteServerKeyForItem(
        bot({
          id: 'local-id',
          hostLabel: undefined,
          target: { type: 'bot_chat', bot: 'B', chatId: 'c', environment: 'server-d' }
        })
      )
    ).toBe('server-d')
    expect(
      remoteServerKeyForItem(
        bot({
          id: 'local-id',
          hostLabel: '  office  ',
          target: { type: 'bot_chat', bot: 'B', chatId: 'c' }
        })
      )
    ).toBe('office')
    // Local Bots and terminal Agents are never treated as remote rows.
    expect(
      remoteServerKeyForItem(bot({ id: 'bot:item:LocalBot:1', hostLabel: undefined, target: undefined }))
    ).toBe('')
    expect(isRemoteBotRow(bot({ hostLabel: undefined, target: undefined }))).toBe(false)
    expect(isRemoteBotRow(bot({ kind: 'agent', source: 'terminal' }))).toBe(false)
  })

  it('matches the shared golden fixture (panel <-> Helper contract)', () => {
    for (const testCase of fixture.cases) {
      const item = fixtureItem(testCase.item)
      expect(remoteServerKeyForItem(item), testCase.name).toBe(testCase.expected.serverKey)
      expect(remoteBotPlaceholder(item), testCase.name).toEqual({
        text: testCase.expected.text,
        color: testCase.expected.color,
        serverKey: testCase.expected.serverKey
      })
    }
  })

  it('uses botName -> agent -> title -> workspaceName for the placeholder label', () => {
    expect(remotePlaceholderLabel(bot({ botName: '  ', agent: '', title: '', workspaceName: 'WS' }))).toBe(
      'WS'
    )
    expect(remotePlaceholderLabel(bot({ botName: '', agent: '', title: '  ', workspaceName: 'WS' }))).toBe(
      'WS'
    )
    expect(
      remotePlaceholderLabel(bot({ botName: '', agent: undefined, title: undefined, workspaceName: '' }))
    ).toBe('Bot')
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
