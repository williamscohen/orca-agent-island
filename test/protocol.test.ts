import { describe, expect, it } from 'vitest'
import {
  MAX_LINE_BYTES,
  MAX_SNAPSHOT_ITEMS,
  PROTOCOL_VERSION,
  ProtocolError,
  clipText,
  createHelperMessageDecoder,
  createWorkerMessageDecoder,
  decodeHelperLine,
  decodeWorkerLine,
  encodeHelperMessage,
  encodeWorkerMessage,
  fitSnapshotMessage,
  type ConfigMessage,
  type HelperToWorkerMessage,
  type SnapshotMessage,
  type WorkerToHelperMessage
} from '../src/protocol'
import type { IslandItemView, JumpTarget } from '../src/types'

function makeItem(index = 1): IslandItemView {
  return {
    id: `agent:ws-1:term-${index}`,
    kind: 'agent',
    source: 'terminal',
    state: 'working',
    unread: false,
    title: `任务 ${index}`,
    startedAt: 1_700_000_000_000,
    updatedAt: 1_700_000_010_000,
    elapsedMs: 10_000,
    workspaceId: 'ws-1',
    workspaceName: 'repo',
    terminalId: `term-${index}`,
    target: { type: 'terminal', workspaceId: 'ws-1', terminalId: `term-${index}` }
  }
}

const SNAPSHOT: SnapshotMessage = {
  type: 'snapshot',
  seq: 7,
  generatedAt: 1_700_000_000_000,
  counts: { working: 1, blocked: 0, waiting: 0, done: 0, failed: 0, unreadDone: 0, needsYou: 0, total: 1 },
  items: [makeItem(1)]
}

const CONFIG: ConfigMessage = {
  type: 'config',
  revision: 2,
  visible: true,
  visibility: 'when-minimized',
  dockEdge: 'right',
  monitorBot: true,
  locale: 'zh-CN'
}

function collectHelper(): { decoder: ReturnType<typeof createHelperMessageDecoder>; messages: HelperToWorkerMessage[]; drops: string[] } {
  const messages: HelperToWorkerMessage[] = []
  const drops: string[] = []
  const decoder = createHelperMessageDecoder({
    onMessage: (message) => messages.push(message),
    onDrop: (drop) => drops.push(drop.reason)
  })
  return { decoder, messages, drops }
}

function collectWorker(): { decoder: ReturnType<typeof createWorkerMessageDecoder>; messages: WorkerToHelperMessage[]; drops: string[] } {
  const messages: WorkerToHelperMessage[] = []
  const drops: string[] = []
  const decoder = createWorkerMessageDecoder({
    onMessage: (message) => messages.push(message),
    onDrop: (drop) => drops.push(drop.reason)
  })
  return { decoder, messages, drops }
}

describe('protocol constants', () => {
  it('exposes version and limits', () => {
    expect(PROTOCOL_VERSION).toBe(1)
    expect(MAX_LINE_BYTES).toBe(256 * 1024)
    expect(MAX_SNAPSHOT_ITEMS).toBe(200)
  })
})

describe('encode/decode valid messages', () => {
  it('encodes a worker snapshot as one JSON line ending in \\n', () => {
    const line = encodeWorkerMessage(SNAPSHOT)
    expect(line.endsWith('\n')).toBe(true)
    expect(line.indexOf('\n')).toBe(line.length - 1)
    expect(line.includes('\r')).toBe(false)
    const decoded = decodeWorkerLine(line)
    expect(decoded.ok).toBe(true)
    if (decoded.ok) {
      expect(decoded.message).toEqual(SNAPSHOT)
    }
  })

  it('round-trips every worker -> helper message type', () => {
    const messages: WorkerToHelperMessage[] = [
      SNAPSHOT,
      CONFIG,
      {
        type: 'avatar',
        key: 'mascot:A1',
        dataUri: `data:image/webp;base64,${Buffer.from('RIFF\x10\x00\x00\x00WEBP').toString('base64')}`
      },
      {
        type: 'avatar',
        key: 'upload:v1:abcdef0123456789',
        dataUri: `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')}`
      },
      { type: 'theme', mode: 'dark' },
      { type: 'shutdown', reason: 'deactivate' }
    ]
    for (const message of messages) {
      const line = encodeWorkerMessage(message)
      const decoded = decodeWorkerLine(line)
      expect(decoded.ok, message.type).toBe(true)
      if (decoded.ok) expect(decoded.message).toEqual(message)
    }
  })

  it('round-trips every helper -> worker message type', () => {
    const messages: HelperToWorkerMessage[] = [
      { type: 'focus_terminal', itemId: 'x', workspaceId: 'ws', terminalId: 't1' },
      { type: 'focus_workspace', workspaceId: 'ws' },
      { type: 'open_bot_chat', bot: 'helper', chatId: 'c1' },
      { type: 'dismiss_done', itemId: 'x' },
      { type: 'dismiss_done', all: true },
      { type: 'dock_moved', edge: 'left', x: 12, y: 34 },
      { type: 'orca_visibility_changed', orcaVisible: false, orcaFocused: false, islandVisible: true },
      { type: 'ready', protocol: 1, helperVersion: '0.1.0', platform: 'win32-x64', capabilities: ['hover-card'] },
      { type: 'error', code: 'draw_failed', message: '窗口创建失败', fatal: true }
    ]
    for (const message of messages) {
      const line = encodeHelperMessage(message)
      const decoded = decodeHelperLine(line)
      expect(decoded.ok, message.type).toBe(true)
      if (decoded.ok) expect(decoded.message).toEqual(message)
    }
  })

  it('accepts CRLF line endings and leading/trailing whitespace', () => {
    const line = `${encodeHelperMessage({ type: 'ready', protocol: 1, helperVersion: '0.1.0', platform: 'darwin-arm64' }).trim()}\r\n`
    const decoded = decodeHelperLine(line)
    expect(decoded.ok).toBe(true)
  })

  it('ignores unknown extra fields', () => {
    const line = JSON.stringify({ type: 'theme', mode: 'light', futureField: { nested: true } })
    const decoded = decodeWorkerLine(line)
    expect(decoded.ok).toBe(true)
    if (decoded.ok) expect(decoded.message).toEqual({ type: 'theme', mode: 'light' })
  })
})

describe('decode fault tolerance', () => {
  it('rejects non-JSON lines', () => {
    const result = decodeHelperLine('not json at all')
    expect(result).toEqual({ ok: false, reason: 'invalid_json' })
  })

  it('rejects non-object JSON payloads', () => {
    for (const line of ['123', '"hello"', '[1,2,3]', 'null', 'true']) {
      const result = decodeHelperLine(line)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.reason).toBe('invalid_payload')
    }
  })

  it('rejects blank lines as empty', () => {
    for (const line of ['', '   ', '\t', '\r']) {
      const result = decodeHelperLine(line)
      expect(result).toEqual({ ok: false, reason: 'empty' })
    }
  })

  it('rejects unknown message types in each direction', () => {
    const unknownForHelper = decodeHelperLine(JSON.stringify({ type: 'nope' }))
    expect(unknownForHelper.ok).toBe(false)
    if (!unknownForHelper.ok) expect(unknownForHelper.reason).toBe('unknown_type')
    // A valid helper->worker type is unknown on the worker->helper channel.
    const crossDirection = decodeWorkerLine(JSON.stringify({ type: 'ready', protocol: 1, helperVersion: '1', platform: 'win32-x64' }))
    expect(crossDirection.ok).toBe(false)
    if (!crossDirection.ok) expect(crossDirection.reason).toBe('unknown_type')
  })

  it('validates payloads strictly', () => {
    const cases = [
      { type: 'theme', mode: 'sepia' },
      { type: 'config', revision: -1, visible: true, visibility: 'always', dockEdge: 'left', monitorBot: true, locale: 'zh-CN' },
      { type: 'config', revision: 1, visible: true, visibility: 'always', dockEdge: 'diagonal', monitorBot: true, locale: 'zh-CN' },
      { type: 'config', revision: 1, visible: true, visibility: 'always', dockEdge: 'left', monitorBot: true, locale: 'en-US' },
      { type: 'ready', protocol: 2, helperVersion: '0.1.0', platform: 'win32-x64' },
      { type: 'ready', protocol: 1, helperVersion: '0.1.0', platform: 'linux-x64' },
      { type: 'dock_moved', edge: 'diagonal' },
      { type: 'dock_moved', edge: 'left', x: 'nope' },
      { type: 'focus_terminal', workspaceId: 'ws' },
      { type: 'open_bot_chat', bot: '', chatId: 'c1' },
      { type: 'dismiss_done' },
      { type: 'orca_visibility_changed', orcaVisible: 'yes', orcaFocused: true },
      { type: 'error', code: '', message: 'x' },
      { type: 'snapshot', seq: 1, generatedAt: 1, counts: {}, items: [] }
    ]
    for (const payload of cases) {
      const result = decodeHelperLine(JSON.stringify(payload))
      // `config` and `snapshot` are worker->helper messages.
      const isWorkerType = payload.type === 'config' || payload.type === 'snapshot'
      const decoded = isWorkerType ? decodeWorkerLine(JSON.stringify(payload)) : result
      expect(decoded.ok, JSON.stringify(payload)).toBe(false)
    }
  })

  it('rejects oversized lines without parsing', () => {
    const huge = JSON.stringify({ type: 'error', code: 'x', message: 'a'.repeat(MAX_LINE_BYTES + 10) })
    const result = decodeHelperLine(huge)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('too_long')
  })

  it('rejects snapshots over the item cap', () => {
    const items = Array.from({ length: MAX_SNAPSHOT_ITEMS + 1 }, (_, i) => makeItem(i))
    const snapshot: SnapshotMessage = { ...SNAPSHOT, items }
    const result = decodeWorkerLine(JSON.stringify(snapshot))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('invalid_payload')
  })

  it('rejects invalid item fields inside a snapshot', () => {
    const bad = { ...SNAPSHOT, items: [{ ...makeItem(1), state: 'sleeping' }] }
    const result = decodeWorkerLine(JSON.stringify(bad))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('invalid_payload')
  })
})

describe('encode validation', () => {
  it('refuses to encode invalid messages', () => {
    expect(() =>
      encodeWorkerMessage({ type: 'config', revision: 1, visible: true, visibility: 'always', dockEdge: 'left', monitorBot: true, locale: 'zh-CN' } as ConfigMessage)
    ).not.toThrow()
    expect(() =>
      encodeWorkerMessage({ type: 'theme', mode: 'neon' } as unknown as WorkerToHelperMessage)
    ).toThrow(ProtocolError)
    expect(() => encodeHelperMessage({ type: 'dismiss_done' } as HelperToWorkerMessage)).toThrow(ProtocolError)
  })

  it('refuses oversized encoded messages', () => {
    const hugeItem = { ...makeItem(1), title: 'x'.repeat(MAX_LINE_BYTES) }
    expect(() => encodeWorkerMessage({ ...SNAPSHOT, items: [hugeItem] })).toThrow(ProtocolError)
  })
})

describe('NdjsonDecoder streaming', () => {
  it('handles blank lines and drops garbage while keeping good lines', () => {
    const { decoder, messages, drops } = collectHelper()
    decoder.push('\n\n   \n')
    decoder.push('garbage\n')
    decoder.push(`${JSON.stringify({ type: 'ready', protocol: 1, helperVersion: '0.1.0', platform: 'win32-x64' })}\n`)
    decoder.push(`${JSON.stringify({ type: 'unknown_cmd' })}\n`)
    decoder.push(`${JSON.stringify({ type: 'dismiss_done', all: true })}\n`)
    decoder.end()
    expect(messages.map((m) => m.type)).toEqual(['ready', 'dismiss_done'])
    expect(drops).toEqual(['invalid_json', 'unknown_type'])
  })

  it('reassembles lines split across arbitrary chunks', () => {
    const { decoder, messages, drops } = collectHelper()
    const payload = `${JSON.stringify({ type: 'focus_terminal', workspaceId: 'ws', terminalId: 't-1' })}\n${JSON.stringify({ type: 'dismiss_done', itemId: 'a' })}\n`
    for (let i = 0; i < payload.length; i += 3) {
      decoder.push(payload.slice(i, i + 3))
    }
    decoder.end()
    expect(messages).toHaveLength(2)
    expect(messages[0]).toMatchObject({ type: 'focus_terminal', terminalId: 't-1' })
    expect(messages[1]).toMatchObject({ type: 'dismiss_done', itemId: 'a' })
    expect(drops).toEqual([])
  })

  it('handles glued lines in one chunk', () => {
    const { decoder, messages } = collectHelper()
    decoder.push(
      `${JSON.stringify({ type: 'dock_moved', edge: 'top' })}\n${JSON.stringify({ type: 'orca_visibility_changed', orcaVisible: true, orcaFocused: false })}\n`
    )
    decoder.end()
    expect(messages.map((m) => m.type)).toEqual(['dock_moved', 'orca_visibility_changed'])
  })

  it('decodes UTF-8 byte chunks without splitting multi-byte characters', () => {
    const { decoder, messages } = collectHelper()
    const bytes = Buffer.from(`${JSON.stringify({ type: 'error', code: 'zh', message: '窗口绘制失败 — 中文测试 🚀' })}\n`, 'utf8')
    // Feed one byte at a time.
    for (const byte of bytes) decoder.push(new Uint8Array([byte]))
    decoder.end()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ type: 'error', message: '窗口绘制失败 — 中文测试 🚀' })
  })

  it('flushes a final line without a trailing newline on end()', () => {
    const { decoder, messages } = collectHelper()
    decoder.push(JSON.stringify({ type: 'dismiss_done', itemId: 'last' }))
    expect(messages).toHaveLength(0)
    decoder.end()
    expect(messages).toHaveLength(1)
  })

  it('drops an oversized line once and recovers on the next line', () => {
    const { decoder, messages, drops } = collectHelper()
    const big = 'x'.repeat(MAX_LINE_BYTES + 100)
    decoder.push(`${big}\n${JSON.stringify({ type: 'dismiss_done', all: true })}\n`)
    decoder.end()
    expect(drops).toEqual(['too_long'])
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ type: 'dismiss_done', all: true })
  })

  it('drops an oversized line split across chunks without buffering forever', () => {
    const { decoder, messages, drops } = collectHelper()
    const big = 'y'.repeat(MAX_LINE_BYTES + 50)
    decoder.push(big.slice(0, MAX_LINE_BYTES + 10))
    expect(drops).toEqual(['too_long'])
    decoder.push(`${big.slice(MAX_LINE_BYTES + 10)}\n${JSON.stringify({ type: 'dismiss_done', all: true })}\n`)
    decoder.end()
    expect(messages).toHaveLength(1)
    expect(drops).toEqual(['too_long'])
  })

  it('supports the worker-direction decoder too', () => {
    const { decoder, messages, drops } = collectWorker()
    decoder.push(encodeWorkerMessage(SNAPSHOT))
    decoder.push('{"type":"theme","mode":"bogus"}\n')
    decoder.push(encodeWorkerMessage({ type: 'theme', mode: 'light' }))
    decoder.end()
    expect(messages.map((m) => m.type)).toEqual(['snapshot', 'theme'])
    expect(drops).toEqual(['invalid_payload'])
  })

  it('reset() clears buffered partial data', () => {
    const { decoder, messages } = collectHelper()
    decoder.push('{"type":"dismiss')
    decoder.reset()
    decoder.push(`${JSON.stringify({ type: 'dismiss_done', all: true })}\n`)
    decoder.end()
    expect(messages).toHaveLength(1)
  })
})

describe('clipText', () => {
  it('collapses whitespace, caps length and keeps surrogate pairs intact', () => {
    expect(clipText('  hello   world \n next ', 50)).toBe('hello world next')
    expect(clipText('abcdefghij', 5)).toBe('abcd…')
    const emoji = clipText('1234🚀5678', 5)
    expect(emoji.length).toBeLessThanOrEqual(5)
    expect(emoji.endsWith('…')).toBe(true)
    expect(clipText(undefined, 10)).toBe('')
  })
})


describe('fitSnapshotMessage byte budget', () => {
  function longItem(index: number): IslandItemView {
    const text = `第${index}项 😀🚀👩‍💻 \"quoted\" \\ back\u0001\u0007\nline\t{json} `
    return {
      id: `bot:item:reviewer-${index}:${index}`,
      kind: 'bot',
      source: 'bot_item',
      state: index % 2 === 0 ? 'working' : 'blocked',
      unread: false,
      title: `${text}标题`.repeat(90).slice(0, 2000),
      subtitle: `${text}副标题`.repeat(70).slice(0, 1200),
      question: index % 2 === 0 ? null as unknown as string : `${text}问题`.repeat(200).slice(0, 4000),
      botName: 'reviewer',
      itemNumber: index,
      startedAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000 + index,
      elapsedMs: index * 1000,
      target: { type: 'bot_chat', bot: 'reviewer', chatId: `chat-${index}` }
    } as IslandItemView
  }

  it('fits 200 long Chinese/emoji/escaped items into one whole NDJSON line without splitting surrogates', () => {
    const source: SnapshotMessage = {
      ...SNAPSHOT,
      seq: 42,
      items: Array.from({ length: 200 }, (_, i) => longItem(i + 1))
    }
    const fitted = fitSnapshotMessage(source)
    const line = encodeWorkerMessage(fitted)
    expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(MAX_LINE_BYTES)
    expect(line.endsWith('\n')).toBe(true)
    expect(line.indexOf('\n')).toBe(line.length - 1)
    expect(line.includes('\r')).toBe(false)
    expect(fitted.seq).toBe(42)
    expect(fitted.generatedAt).toBe(SNAPSHOT.generatedAt)
    expect(fitted.counts).toEqual(SNAPSHOT.counts)
    expect(fitted.items.length).toBeGreaterThan(0)
    expect(fitted.items.length).toBeLessThan(200)
    expect(fitted.items.map((i) => i.itemNumber)).toEqual(
      Array.from({ length: fitted.items.length }, (_, i) => i + 1)
    )

    const decoded = decodeWorkerLine(line)
    expect(decoded.ok).toBe(true)
    if (decoded.ok) {
      expect(decoded.message.type).toBe('snapshot')
      const snapshot = decoded.message as SnapshotMessage
      expect(snapshot.seq).toBe(42)
      expect(snapshot.items).toHaveLength(fitted.items.length)
    }
    const parsed = JSON.parse(line) as { items: IslandItemView[] }
    expect(parsed.items).toHaveLength(fitted.items.length)

    // No lone surrogates in any trimmed string, and escaped/control text stays intact.
    for (const item of fitted.items) {
      for (const value of [item.id, item.title, item.subtitle ?? '', item.question ?? '']) {
        for (let i = 0; i < value.length; i++) {
          const code = value.charCodeAt(i)
          if (code >= 0xd800 && code <= 0xdbff) {
            const next = value.charCodeAt(i + 1)
            expect(next >= 0xdc00 && next <= 0xdfff, `lone high surrogate in ${value.slice(i, i + 4)}`).toBe(true)
            i += 1
          } else {
            expect(code >= 0xdc00 && code <= 0xdfff, 'lone low surrogate').toBe(false)
          }
        }
      }
    }
  })

  it('is deterministic and does not mutate its input', () => {
    const source: SnapshotMessage = {
      ...SNAPSHOT,
      seq: 9,
      items: Array.from({ length: 60 }, (_, i) => longItem(i + 1))
    }
    const before = JSON.stringify(source)
    const first = fitSnapshotMessage(source)
    const second = fitSnapshotMessage(source)
    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
    expect(JSON.stringify(source)).toBe(before)
  })

  it('trims an oversized optional question/subtitle instead of dropping the frame', () => {
    const item = longItem(1)
    item.question = `问 ${'😀"\\'.repeat(3000)}`
    const fitted = fitSnapshotMessage({ ...SNAPSHOT, seq: 11, items: [item] })
    expect(fitted.seq).toBe(11)
    expect(fitted.items).toHaveLength(1)
    expect(fitted.items[0].title).toBe(item.title)
    expect(fitted.items[0].question!.length).toBeLessThan(item.question!.length)
    expect(Buffer.byteLength(encodeWorkerMessage(fitted), 'utf8')).toBeLessThanOrEqual(MAX_LINE_BYTES)
    expect(decodeWorkerLine(encodeWorkerMessage(fitted)).ok).toBe(true)
  })

  it('trims question before subtitle before title within a fixed budget', () => {
    const item = makeItem(1)
    item.question = '问'.repeat(100)
    item.subtitle = '副'.repeat(60)
    item.title = '标'.repeat(40)
    const minimal: IslandItemView = { ...item, title: '' }
    delete minimal.question
    delete minimal.subtitle
    const minimalBytes = Buffer.byteLength(JSON.stringify({ ...SNAPSHOT, items: [minimal] }), 'utf8')
    const titleBytes = Buffer.byteLength(JSON.stringify(item.title), 'utf8') - 2
    const subtitleBytes = Buffer.byteLength(JSON.stringify(item.subtitle), 'utf8') - 2
    // Budget enough for the required fields and the full subtitle, plus a
    // little room for the question, but nowhere near the full question.
    const budget = minimalBytes + titleBytes + subtitleBytes + 40
    const fitted = fitSnapshotMessage({ ...SNAPSHOT, items: [item] }, { maxLineBytes: budget })
    expect(fitted.items).toHaveLength(1)
    const out = fitted.items[0]
    expect(typeof out.question).toBe('string')
    expect(out.question!.length).toBeGreaterThan(0)
    expect(out.question!.length).toBeLessThan(100)
    expect(item.question!.startsWith(out.question!)).toBe(true)
    expect(out.subtitle).toBe(item.subtitle)
    expect(out.title).toBe(item.title)
    expect(Buffer.byteLength(encodeWorkerMessage(fitted), 'utf8')).toBeLessThanOrEqual(budget)
  })

  it('safely degrades when required fields cannot fit, dropping tail items and staying valid', () => {
    const tinyMax = 280
    const items = Array.from({ length: 5 }, (_, i) => {
      const item = makeItem(i + 1)
      item.id = `agent:${'id'.repeat(200)}:${i}`
      item.title = `必填标题 ${'😀'.repeat(500)}`
      item.question = '可裁剪问题'.repeat(500)
      return item
    })
    const fitted = fitSnapshotMessage(
      { ...SNAPSHOT, seq: 13, counts: { ...SNAPSHOT.counts, total: 5, working: 5 }, items },
      { maxLineBytes: tinyMax }
    )
    expect(fitted.seq).toBe(13)
    expect(fitted.items.length).toBeLessThan(5)
    const line = encodeWorkerMessage(fitted)
    expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(tinyMax)
    expect(decodeWorkerLine(line).ok).toBe(true)
    // Even an extreme single oversized item never throws line_too_long.
    const single = fitSnapshotMessage(
      { ...SNAPSHOT, seq: 14, items: [items[0]] },
      { maxLineBytes: 240 }
    )
    expect(single.seq).toBe(14)
    expect(single.items).toEqual([])
    expect(Buffer.byteLength(encodeWorkerMessage(single), 'utf8')).toBeLessThanOrEqual(240)
  })
})


describe('avatar, free position and scale protocol extensions', () => {
  const PNG_URI = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')}`
  const WEBP_URI = `data:image/webp;base64,${Buffer.from('RIFF\x10\x00\x00\x00WEBP').toString('base64')}`

  it('round-trips valid avatar messages and rejects invalid ones in both encode and decode', () => {
    for (const [key, dataUri] of [
      ['mascot:A1', WEBP_URI],
      ['mascot:T10', WEBP_URI],
      ['upload:2026-01.v2:abcdef0123456789', PNG_URI]
    ] as const) {
      const message = { type: 'avatar' as const, key, dataUri }
      const decoded = decodeWorkerLine(encodeWorkerMessage(message))
      expect(decoded.ok).toBe(true)
      if (decoded.ok) expect(decoded.message).toEqual(message)
    }

    const longKey = 'a'.repeat(129)
    const maxUri = `data:image/png;base64,${'A'.repeat(220 * 1024 - 'data:image/png;base64,'.length)}`
    expect(maxUri.length).toBe(220 * 1024)
    expect(decodeWorkerLine(JSON.stringify({ type: 'avatar', key: 'k1', dataUri: maxUri })).ok).toBe(true)
    const overUri = `data:image/png;base64,${'A'.repeat(220 * 1024 - 'data:image/png;base64,'.length + 1)}`
    const bad: Array<Record<string, unknown>> = [
      { key: '', dataUri: PNG_URI },
      { key: longKey, dataUri: PNG_URI },
      { key: 'bad key', dataUri: PNG_URI },
      { key: 'bad/key', dataUri: PNG_URI },
      { key: 123, dataUri: PNG_URI },
      { key: 'k1', dataUri: 'https://example.invalid/a.png' },
      { key: 'k1', dataUri: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { key: 'k1', dataUri: 'data:image/jpeg;base64,AAAA' },
      { key: 'k1', dataUri: 'javascript:alert(1)' },
      { key: 'k1', dataUri: 'data:image/png,raw' },
      { key: 'k1', dataUri: 'data:image/png;base64,' },
      { key: 'k1', dataUri: 'data:image/png;base64,AA AA' },
      { key: 'k1', dataUri: `${PNG_URI}\n` },
      { key: 'k1', dataUri: 'data:image/png;base64,AAAA\u0000' },
      { key: 'k1', dataUri: overUri },
      { key: 'k1', dataUri: 'data:image/webp;base64,***' },
      { key: 'k1', dataUri: 42 }
    ]
    for (const payload of bad) {
      const line = JSON.stringify({ type: 'avatar', ...payload })
      expect(decodeWorkerLine(line).ok, JSON.stringify(payload).slice(0, 120)).toBe(false)
      expect(() => encodeWorkerMessage({ type: 'avatar', ...payload } as unknown as WorkerToHelperMessage)).toThrow(ProtocolError)
    }
    // Avatar messages are unknown on the helper->worker channel.
    expect(decodeHelperLine(JSON.stringify({ type: 'avatar', key: 'k1', dataUri: PNG_URI })).ok).toBe(false)
  })

  it('accepts optional config position and scale, including null position and range endpoints', () => {
    const variants: ConfigMessage[] = [
      CONFIG,
      { ...CONFIG, position: null },
      { ...CONFIG, position: { x: 12, y: 34 } },
      { ...CONFIG, position: { x: -123.5, y: 456.25 }, scale: 0.8 },
      { ...CONFIG, position: { x: 0, y: 0 }, scale: 0.6 },
      { ...CONFIG, position: { x: 100000, y: -100000 }, scale: 1.3 }
    ]
    for (const message of variants) {
      const decoded = decodeWorkerLine(encodeWorkerMessage(message))
      expect(decoded.ok, JSON.stringify(message)).toBe(true)
      if (decoded.ok) expect(decoded.message).toEqual(message)
    }
    expect('position' in CONFIG).toBe(false)
    expect('scale' in CONFIG).toBe(false)
    const bad: Array<Record<string, unknown>> = [
      { position: { x: '1', y: 2 } },
      { position: { x: 1 } },
      { position: [1, 2] },
      { position: 'center' },
      { position: { x: null, y: 0 } },
      { scale: 0.59 },
      { scale: 1.31 },
      { scale: null },
      { scale: '0.8' },
      { scale: Number.NaN },
      { scale: Number.POSITIVE_INFINITY },
      { position: { x: Number.NaN, y: 0 } },
      { position: { x: 0, y: Number.POSITIVE_INFINITY } }
    ]
    for (const extra of bad) {
      const line = JSON.stringify({ ...CONFIG, ...extra })
      const result = decodeWorkerLine(line)
      expect(result.ok, JSON.stringify(extra)).toBe(false)
      // NaN/Infinity do not survive JSON.stringify as numbers; those cases serialize to null.
      if (!result.ok) expect(result.reason).toBe('invalid_payload')
    }
    for (const extra of [{ scale: 0.59 }, { scale: 1.31 }, { scale: '0.8' }, { scale: null }]) {
      expect(() => encodeWorkerMessage({ ...CONFIG, ...extra } as unknown as WorkerToHelperMessage)).toThrow(ProtocolError)
    }
  })

  it('preserves strict dock_moved x/y coordinates and rejects invalid coordinate shapes', () => {
    for (const message of [
      { type: 'dock_moved' as const, edge: 'left' as const, x: 10, y: 20 },
      { type: 'dock_moved' as const, edge: 'right' as const, x: -1.5, y: 0 },
      { type: 'dock_moved' as const, edge: 'top' as const }
    ]) {
      const decoded = decodeHelperLine(encodeHelperMessage(message))
      expect(decoded.ok).toBe(true)
      if (decoded.ok) expect(decoded.message).toEqual(message)
    }
    for (const extra of [
      { x: null },
      { y: '3' },
      { x: Number.NaN },
      { y: Number.POSITIVE_INFINITY }
    ]) {
      const decoded = decodeHelperLine(JSON.stringify({ type: 'dock_moved', edge: 'left', ...extra }))
      expect(decoded.ok, JSON.stringify(extra)).toBe(false)
    }
    expect(() => encodeHelperMessage({ type: 'dock_moved', edge: 'left', x: Number.NaN })).toThrow(ProtocolError)
  })

  it('validates snapshot avatar fields and preserves them through the byte-budget fit', () => {
    const valid = {
      ...makeItem(1),
      avatarKey: 'mascot:A1',
      avatarBg: '#a1B2c3',
      avatarEmoji: '🤖'
    }
    const snapshot: SnapshotMessage = { ...SNAPSHOT, items: [valid] }
    const decoded = decodeWorkerLine(encodeWorkerMessage(snapshot))
    expect(decoded.ok).toBe(true)
    if (decoded.ok && decoded.message.type === 'snapshot') {
      expect(decoded.message.items[0]).toMatchObject({
        avatarKey: 'mascot:A1',
        avatarBg: '#a1B2c3',
        avatarEmoji: '🤖'
      })
    }

    // `brand:<key>` PNG brand avatar keys are valid and survive the fitter.
    const brandSource: IslandItemView = {
      ...makeItem(2),
      agent: 'qwen-code',
      avatarKey: 'brand:qwen-code',
      avatarBg: '#f8fafc'
    }
    const brandFitted = fitSnapshotMessage({ ...SNAPSHOT, items: [brandSource] })
    expect(brandFitted.items[0]).toMatchObject({
      avatarKey: 'brand:qwen-code',
      avatarBg: '#f8fafc'
    })
    const brandLine = encodeWorkerMessage(brandFitted)
    expect(Buffer.byteLength(brandLine, 'utf8')).toBeLessThanOrEqual(MAX_LINE_BYTES)
    expect(decodeWorkerLine(brandLine).ok).toBe(true)

    const invalidFields: Array<Record<string, unknown>> = [
      { avatarKey: 'bad key' },
      { avatarKey: 'k'.repeat(129) },
      { avatarKey: 'https://example.invalid/a.png' },
      { avatarKey: 'data:image/png;base64,AAAA' },
      { avatarKey: 7 },
      { avatarBg: 'red' },
      { avatarBg: '#abcd' },
      { avatarBg: '#zzzzzz' },
      { avatarBg: '#11223344' },
      { avatarBg: 'url(javascript:alert(1))' },
      { avatarEmoji: '\u0000' },
      { avatarEmoji: 'a\nb' },
      { avatarEmoji: 'x'.repeat(17) },
      { avatarEmoji: 4 }
    ]
    for (const field of invalidFields) {
      const badSnapshot = { ...SNAPSHOT, items: [{ ...makeItem(1), ...field }] }
      const result = decodeWorkerLine(JSON.stringify(badSnapshot))
      expect(result.ok, JSON.stringify(field)).toBe(false)
    }

    // The budget fitter keeps valid avatar fields and strips invalid ones.
    const source: IslandItemView = {
      ...valid,
      title: '标'.repeat(2000),
      subtitle: '副'.repeat(2000),
      question: '问'.repeat(4000)
    }
    const fitted = fitSnapshotMessage({ ...SNAPSHOT, items: [source] })
    expect(fitted.items).toHaveLength(1)
    expect(fitted.items[0]).toMatchObject({
      avatarKey: 'mascot:A1',
      avatarBg: '#a1B2c3',
      avatarEmoji: '🤖'
    })
    const fittedLine = encodeWorkerMessage(fitted)
    expect(Buffer.byteLength(fittedLine, 'utf8')).toBeLessThanOrEqual(MAX_LINE_BYTES)
    expect(decodeWorkerLine(fittedLine).ok).toBe(true)

    const withInvalid = {
      ...source,
      avatarKey: 'bad key',
      avatarBg: '#xyzxyz',
      avatarEmoji: 'bad\nemoji'
    } as unknown as IslandItemView
    const sanitized = fitSnapshotMessage({ ...SNAPSHOT, items: [withInvalid] })
    expect(sanitized.items[0].avatarKey).toBeUndefined()
    expect(sanitized.items[0].avatarBg).toBeUndefined()
    expect(sanitized.items[0].avatarEmoji).toBeUndefined()
    expect(decodeWorkerLine(encodeWorkerMessage(sanitized)).ok).toBe(true)
  })
})

describe('bottom dock edge protocol round-trips', () => {
  it('encodes and decodes config with each dock edge including bottom', () => {
    for (const dockEdge of ['left', 'right', 'top', 'bottom'] as const) {
      const config: ConfigMessage = { ...CONFIG, dockEdge }
      const line = encodeWorkerMessage(config)
      const decoded = decodeWorkerLine(line)
      expect(decoded.ok, dockEdge).toBe(true)
      if (decoded.ok) expect(decoded.message).toEqual(config)
    }
    expect(decodeWorkerLine(JSON.stringify({ ...CONFIG, dockEdge: 'bottom' })).ok).toBe(true)
    expect(decodeWorkerLine(JSON.stringify({ ...CONFIG, dockEdge: 'diagonal' })).ok).toBe(false)
  })

  it('encodes and decodes dock_moved on the bottom edge with optional coordinates', () => {
    for (const message of [
      { type: 'dock_moved' as const, edge: 'bottom' as const, x: 42, y: 900.5 },
      { type: 'dock_moved' as const, edge: 'bottom' as const },
      { type: 'dock_moved' as const, edge: 'bottom' as const, x: -300, y: -450 }
    ]) {
      const decoded = decodeHelperLine(encodeHelperMessage(message))
      expect(decoded.ok, JSON.stringify(message)).toBe(true)
      if (decoded.ok) expect(decoded.message).toEqual(message)
    }
    expect(decodeHelperLine(JSON.stringify({ type: 'dock_moved', edge: 'bottom', x: 'nope' })).ok).toBe(false)
    expect(decodeHelperLine(JSON.stringify({ type: 'dock_moved', edge: 'diagonal' })).ok).toBe(false)
  })
})

describe('remote environment and hostLabel protocol support', () => {
  function remoteItem(overrides: Partial<IslandItemView> = {}): IslandItemView {
    return {
      ...makeItem(1),
      id: 'remote:agent:remote-a:pane-1',
      hostLabel: 'remote-a',
      subtitle: '远程 remote-a · app',
      target: {
        type: 'terminal',
        terminalId: 'term_1',
        workspaceId: 'wt-1',
        environment: 'remote-a'
      },
      ...overrides
    }
  }

  it('accepts optional environment and hostLabel and preserves them through snapshot sanitization', () => {
    const item = remoteItem()
    const snapshot: SnapshotMessage = { ...SNAPSHOT, seq: 9, items: [item] }
    const decoded = decodeWorkerLine(JSON.stringify(snapshot))
    expect(decoded.ok).toBe(true)
    if (decoded.ok && decoded.message.type === 'snapshot') {
      expect(decoded.message.items[0].hostLabel).toBe('remote-a')
      expect(decoded.message.items[0].target).toEqual({
        type: 'terminal',
        terminalId: 'term_1',
        workspaceId: 'wt-1',
        environment: 'remote-a'
      })
    }

    const fitted = fitSnapshotMessage({ ...SNAPSHOT, seq: 10, items: [item] })
    expect(fitted.items[0].hostLabel).toBe('remote-a')
    expect(fitted.items[0].target).toMatchObject({ environment: 'remote-a' })
  })

  it('clips over-long remote ids to 512 characters during snapshot fitting', () => {
    const item = remoteItem({ id: `remote:agent:remote-a:${'x'.repeat(700)}` })
    const fitted = fitSnapshotMessage({ ...SNAPSHOT, seq: 11, items: [item] })
    expect(fitted.items[0].id.length).toBeLessThanOrEqual(512)
    // The clipped id still matches the tracker-side clipped id so helper
    // clicks resolve through findAnyEntry.
    const decoded = decodeWorkerLine(encodeWorkerMessage(fitted))
    expect(decoded.ok).toBe(true)
  })

  it('rejects invalid environment selectors on targets and preserves valid bot_chat ones', () => {
    for (const environment of [
      '',
      'bad/path',
      'bad path',
      '-flag',
      'x,--all',
      'x;y',
      'x=y',
      'x!y',
      'x(y)',
      'x,y',
      'x"y',
      "x'y",
      'x%y',
      'a'.repeat(129),
      42
    ]) {
      const bad = {
        ...SNAPSHOT,
        items: [remoteItem({ target: { type: 'terminal', terminalId: 't1', environment: environment as string } })]
      }
      const result = decodeWorkerLine(JSON.stringify(bad))
      expect(result.ok, JSON.stringify(environment)).toBe(false)
    }
    const allowed = remoteItem({
      target: { type: 'terminal', terminalId: 't1', environment: 'remote+a@hub:6768' }
    })
    expect(decodeWorkerLine(JSON.stringify({ ...SNAPSHOT, items: [allowed] })).ok).toBe(true)
    const botItem = remoteItem({
      kind: 'bot',
      source: 'bot_item',
      target: { type: 'bot_chat', bot: 'RemoteBot', chatId: 'chat-1', environment: 'remote-a' }
    })
    const fitted = fitSnapshotMessage({ ...SNAPSHOT, seq: 12, items: [botItem] })
    expect(fitted.items[0].target).toEqual({
      type: 'bot_chat',
      bot: 'RemoteBot',
      chatId: 'chat-1',
      environment: 'remote-a'
    })
  })
})

describe('remote Bot home target protocol support (Issue #21)', () => {
  it('accepts and preserves remote bot_chat targets without chatId and with optional ids', () => {
    const item: IslandItemView = {
      ...makeItem(1),
      id: 'remote:agent:remote-a:pane-bot',
      kind: 'bot',
      source: 'terminal',
      botName: 'RemoteAlpha',
      hostLabel: 'remote-a',
      title: 'RemoteAlpha',
      target: {
        type: 'bot_chat',
        bot: 'RemoteAlpha',
        environment: 'remote-a',
        botId: 'bot-1',
        environmentId: 'env-a',
        workspaceId: 'wt-bot'
      }
    }
    const snapshot: SnapshotMessage = { ...SNAPSHOT, seq: 13, items: [item] }
    const decoded = decodeWorkerLine(JSON.stringify(snapshot))
    expect(decoded.ok).toBe(true)
    if (decoded.ok && decoded.message.type === 'snapshot') {
      expect(decoded.message.items[0].kind).toBe('bot')
      expect(decoded.message.items[0].target).toEqual(item.target)
    }
    const fitted = fitSnapshotMessage(snapshot)
    expect(fitted.items[0].target).toEqual(item.target)
  })

  it('still rejects local bot_chat targets without a chatId', () => {
    const item: IslandItemView = {
      ...makeItem(1),
      target: { type: 'bot_chat', bot: 'LocalBot' }
    }
    const fitted = fitSnapshotMessage({ ...SNAPSHOT, seq: 14, items: [item] })
    expect(fitted.items[0].target).toBeUndefined()
  })
})

describe('round 2 open_bot_chat and target hardening (Issue #21)', () => {
  it('accepts chat-less open_bot_chat with itemId and preserves optional chatId', () => {
    const chatless: HelperToWorkerMessage = {
      type: 'open_bot_chat',
      itemId: 'remote:agent:remote-a:pane-bot',
      bot: 'RemoteAlpha'
    }
    const decoded = decodeHelperLine(JSON.stringify(chatless))
    expect(decoded.ok).toBe(true)
    if (decoded.ok) expect(decoded.message).toEqual(chatless)
    const line = encodeHelperMessage(chatless)
    expect(line).toBe(
      '{"type":"open_bot_chat","itemId":"remote:agent:remote-a:pane-bot","bot":"RemoteAlpha"}\n'
    )
    expect(line).not.toContain('chatId')
    expect(decodeHelperLine(line).ok).toBe(true)

    const withChat: HelperToWorkerMessage = {
      type: 'open_bot_chat',
      bot: 'LocalBot',
      chatId: 'chat-1'
    }
    const decodedChat = decodeHelperLine(JSON.stringify(withChat))
    expect(decodedChat.ok).toBe(true)
    if (decodedChat.ok) expect(decodedChat.message).toEqual(withChat)
  })

  it('rejects local chat-less and malformed open_bot_chat payloads', () => {
    const bad: unknown[] = [
      { type: 'open_bot_chat', bot: 'LocalBot' },
      { type: 'open_bot_chat', bot: 'LocalBot', chatId: '' },
      { type: 'open_bot_chat', bot: 'LocalBot', chatId: '-flag' },
      { type: 'open_bot_chat', bot: 'LocalBot', chatId: 'chat\n1' },
      { type: 'open_bot_chat', bot: 'LocalBot', itemId: '', chatId: 'chat-1' },
      { type: 'open_bot_chat', bot: 'LocalBot', itemId: 'bad\nitem', chatId: 'chat-1' },
      { type: 'open_bot_chat', bot: '', itemId: 'i1' },
      { type: 'open_bot_chat', bot: '   ', itemId: 'i1' },
      { type: 'open_bot_chat', bot: 'bad\nbot', itemId: 'i1' },
      { type: 'open_bot_chat', bot: 'RemoteAlpha', itemId: 'i1', chatId: 42 }
    ]
    for (const payload of bad) {
      const result = decodeHelperLine(JSON.stringify(payload))
      expect(result.ok, JSON.stringify(payload)).toBe(false)
    }
  })

  it('rejects control characters and flag-like ids in bot_chat targets', () => {
    const baseItem = (target: JumpTarget): IslandItemView => ({
      ...makeItem(1),
      kind: 'bot',
      source: 'terminal',
      botName: 'RemoteAlpha',
      hostLabel: 'remote-a',
      title: 'RemoteAlpha',
      target
    })
    const validRemote: JumpTarget = {
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      environment: 'remote-a',
      botId: 'bot-1',
      environmentId: 'env-a',
      workspaceId: 'wt-bot'
    }
    const badTargets: JumpTarget[] = [
      { ...validRemote, bot: 'bad\u0000bot' },
      { ...validRemote, chatId: 'bad\nchat' },
      { ...validRemote, botId: 'bad\u0001id' },
      { ...validRemote, environmentId: 'bad\u007fid' },
      { ...validRemote, workspaceId: 'bad\u2028id' },
      { type: 'bot_chat', bot: 'LocalBot', chatId: '-flag' },
      { ...validRemote, chatId: '-flag' }
    ]
    for (const target of badTargets) {
      const snapshot: SnapshotMessage = { ...SNAPSHOT, seq: 20, items: [baseItem(target)] }
      expect(decodeWorkerLine(JSON.stringify(snapshot)).ok, JSON.stringify(target)).toBe(false)
    }

    const fitted = fitSnapshotMessage({
      ...SNAPSHOT,
      seq: 21,
      items: [
        baseItem({
          type: 'bot_chat',
          bot: 'RemoteAlpha',
          environment: 'remote-a',
          chatId: 'bad\u0000chat',
          botId: 'bad\u0001id',
          environmentId: 'bad\u0002id',
          workspaceId: 'wt-bot'
        })
      ]
    })
    expect(fitted.items[0].target).toEqual({
      type: 'bot_chat',
      bot: 'RemoteAlpha',
      environment: 'remote-a',
      workspaceId: 'wt-bot'
    })

    const badBot = fitSnapshotMessage({
      ...SNAPSHOT,
      seq: 22,
      items: [baseItem({ ...validRemote, bot: 'bad\u0000bot' })]
    })
    expect(badBot.items[0].target).toBeUndefined()
  })

  it('rejects control characters in terminal and workspace targets and keeps valid ids', () => {
    const baseItem = (target: JumpTarget): IslandItemView => ({ ...makeItem(1), target })
    const validTargets: JumpTarget[] = [
      {
        type: 'terminal',
        terminalId: '550e8400-e29b-41d4-a716-446655440000',
        workspaceId: '7c9e6679-7425-40de-944b-e07fc1f90ae7'
      },
      { type: 'terminal', terminalId: 't1' },
      { type: 'workspace', workspaceId: 'ws-1' }
    ]
    for (const target of validTargets) {
      const snapshot: SnapshotMessage = { ...SNAPSHOT, seq: 30, items: [baseItem(target)] }
      expect(decodeWorkerLine(JSON.stringify(snapshot)).ok, JSON.stringify(target)).toBe(true)
      const fitted = fitSnapshotMessage(snapshot)
      expect(fitted.items[0].target, JSON.stringify(target)).toEqual(target)
    }

    for (const control of ['\u0000', '\n', '\r', '\u2028', '\u2029', '\u001b', '\u007f', '\u0085']) {
      const badTargets: JumpTarget[] = [
        { type: 'terminal', terminalId: `t${control}1` },
        { type: 'terminal', terminalId: 't1', workspaceId: `ws${control}1` },
        { type: 'workspace', workspaceId: `ws${control}1` }
      ]
      for (const target of badTargets) {
        const snapshot: SnapshotMessage = { ...SNAPSHOT, seq: 31, items: [baseItem(target)] }
        expect(
          decodeWorkerLine(JSON.stringify(snapshot)).ok,
          `decoder must reject ${JSON.stringify(target)}`
        ).toBe(false)
        const fitted = fitSnapshotMessage(snapshot)
        const expected =
          target.type === 'terminal' && target.terminalId === 't1'
            ? { type: 'terminal', terminalId: 't1' }
            : undefined
        expect(
          fitted.items[0].target,
          `sanitizer must drop ${JSON.stringify(target)}`
        ).toEqual(expected)
      }
    }
  })
})

describe('config language protocol extension (backward compatible)', () => {
  it('round-trips optional language values while old messages without language stay valid', () => {
    const decodedLegacy = decodeWorkerLine(JSON.stringify(CONFIG))
    expect(decodedLegacy.ok).toBe(true)
    if (decodedLegacy.ok) {
      expect(decodedLegacy.message).toEqual(CONFIG)
      expect('language' in decodedLegacy.message).toBe(false)
    }
    for (const language of ['en', 'zh-CN', 'ko', 'ja'] as const) {
      const config: ConfigMessage = { ...CONFIG, language }
      const line = encodeWorkerMessage(config)
      expect(line).toContain(`"language":"${language}"`)
      const decoded = decodeWorkerLine(line)
      expect(decoded.ok, language).toBe(true)
      if (decoded.ok) expect(decoded.message).toEqual(config)
    }
  })

  it('falls back to zh-CN when decoding unknown or malformed language values', () => {
    for (const bad of ['fr', 'en-US', 'ZH-CN', '', 42, true, null, {}]) {
      const decoded = decodeWorkerLine(JSON.stringify({ ...CONFIG, language: bad }))
      expect(decoded.ok, JSON.stringify(bad)).toBe(true)
      if (decoded.ok && decoded.message.type === 'config') {
        expect(decoded.message.language, JSON.stringify(bad)).toBe('zh-CN')
      }
    }
  })

  it('refuses to encode an invalid language value', () => {
    expect(() =>
      encodeWorkerMessage({ ...CONFIG, language: 'fr' as unknown as ConfigMessage['language'] })
    ).toThrow(ProtocolError)
  })
})
