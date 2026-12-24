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
import type { IslandItemView } from '../src/types'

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
      { type: 'config', revision: 1, visible: true, visibility: 'always', dockEdge: 'bottom', monitorBot: true, locale: 'zh-CN' },
      { type: 'config', revision: 1, visible: true, visibility: 'always', dockEdge: 'left', monitorBot: true, locale: 'en-US' },
      { type: 'ready', protocol: 2, helperVersion: '0.1.0', platform: 'win32-x64' },
      { type: 'ready', protocol: 1, helperVersion: '0.1.0', platform: 'linux-x64' },
      { type: 'dock_moved', edge: 'bottom' },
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
