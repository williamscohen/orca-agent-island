import { describe, expect, it } from 'vitest'
import {
  applyRemoteBotAvatarOutcome,
  buildColorSetInput,
  buildMascotSetInput,
  buildResetInput,
  createRemoteBotControlState,
  currentColorForBot,
  isRemoteBotPickerExpanded,
  pruneRemoteBotControlState,
  recordRemoteBotAvatarError,
  rememberRemoteBotSelection,
  remoteBotErrorsRecord,
  remoteBotExpandedSet,
  remoteBotSelectedMascotsRecord,
  resolveMascotForColorClick,
  toggleRemoteBotPicker
} from '../src/panel/remote-bot-control'
import { renderRemoteBotAvatars } from '../src/panel/render'
import type { AvailableMascot, IslandActionResult, IslandStateView, RemoteBotSummary } from '../src/types'

const PNG_URI = 'data:image/png;base64,iVBORw0KGgo='
const WEBP_URI = 'data:image/webp;base64,UklGRhAAAABXRUJQ'
const MASCOTS: AvailableMascot[] = [
  { id: 'A1', key: 'mascot:A1', dataUri: PNG_URI },
  { id: 'B2', key: 'mascot:B2', dataUri: WEBP_URI }
]

function bot(overrides: Partial<RemoteBotSummary> = {}): RemoteBotSummary {
  return {
    key: 'bot:remote-alpha',
    botId: 'remote-alpha',
    name: 'RemoteAlpha',
    serverName: 'server-a',
    selector: 'server-a',
    autoAvatar: 'mascot:A1',
    autoAvatarColor: '#aabbcc',
    effectiveAvatarKey: 'mascot:A1',
    effectiveAvatarBg: '#aabbcc',
    hasOverride: false,
    ...overrides
  }
}

function stateWithMascots(mascots: unknown = MASCOTS): IslandStateView {
  return { availableMascots: mascots } as unknown as IslandStateView
}

function okResult(): IslandActionResult {
  return { ok: true, state: {} as IslandStateView }
}

function errorResult(error: string): IslandActionResult {
  return { ok: false, error, state: {} as IslandStateView }
}

describe('panel remote Bot avatar controller behavior', () => {
  it('expands and collapses a picker and keeps expansion across state pushes', () => {
    const control = createRemoteBotControlState()
    expect(isRemoteBotPickerExpanded(control, 'bot:remote-alpha')).toBe(false)
    expect(toggleRemoteBotPicker(control, 'bot:remote-alpha')).toBe(true)
    expect(isRemoteBotPickerExpanded(control, 'bot:remote-alpha')).toBe(true)
    expect(toggleRemoteBotPicker(control, 'bot:remote-beta')).toBe(true)
    expect(remoteBotExpandedSet(control).size).toBe(2)

    // A silent island.state push rebuilds HTML from a fresh state object; the
    // controller's expanded key set stays intact and the picker remains open.
    const pushedState = {
      ...stateWithMascots(),
      remoteBots: [
        bot(),
        bot({ key: 'bot:remote-beta', name: 'RemoteBeta', effectiveAvatarKey: undefined, effectiveAvatarBg: undefined })
      ]
    } as unknown as IslandStateView
    const html = renderRemoteBotAvatars(pushedState, {
      expandedRemoteBots: remoteBotExpandedSet(control)
    })
    expect(html).toContain('data-remote-bot-key="bot:remote-alpha"')
    expect(html.match(/class="remote-bot-picker"/g)).toHaveLength(2)
    expect(html).toContain('aria-expanded="true"')

    expect(toggleRemoteBotPicker(control, 'bot:remote-alpha')).toBe(false)
    expect(isRemoteBotPickerExpanded(control, 'bot:remote-alpha')).toBe(false)
    expect(isRemoteBotPickerExpanded(control, 'bot:remote-beta')).toBe(true)
    expect(toggleRemoteBotPicker(control, '')).toBe(false)
  })

  it('prunes stale keys only when explicitly requested', () => {
    const control = createRemoteBotControlState()
    toggleRemoteBotPicker(control, 'bot:live')
    toggleRemoteBotPicker(control, 'bot:gone')
    recordRemoteBotAvatarError(control, 'bot:gone', 'old error')
    recordRemoteBotAvatarError(control, 'bot:live', 'live error')
    rememberRemoteBotSelection(control, { key: 'bot:live', avatar: 'mascot:A1' })
    rememberRemoteBotSelection(control, {
      key: 'bot:gone',
      avatar: 'mascot:B2',
      avatarColor: '#112233'
    })
    expect(control.expanded.size).toBe(2)
    pruneRemoteBotControlState(control, [{ key: 'bot:live' }])
    // Offline keys lose expanded/error/selection state; live keys keep theirs.
    expect([...control.expanded]).toEqual(['bot:live'])
    expect(control.errors.has('bot:gone')).toBe(false)
    expect(control.errors.get('bot:live')).toBe('live error')
    expect(remoteBotSelectedMascotsRecord(control)).toEqual({ 'bot:live': 'mascot:A1' })
    expect(control.selectedColors.has('bot:gone')).toBe(false)
    expect(isRemoteBotPickerExpanded(control, 'bot:live')).toBe(true)
    expect(isRemoteBotPickerExpanded(control, 'bot:gone')).toBe(false)

    // An empty live list (e.g. state without remoteBots) clears everything.
    pruneRemoteBotControlState(control, [])
    expect(control.expanded.size).toBe(0)
    expect(control.errors.size).toBe(0)
    expect(control.selectedMascots.size).toBe(0)
    expect(control.selectedColors.size).toBe(0)
  })

  it('builds mascot click payloads and preserves an existing colour', () => {
    const control = createRemoteBotControlState()
    expect(buildMascotSetInput(control, bot({ effectiveAvatarBg: undefined, hasOverride: false }), 'mascot:B2')).toEqual({
      key: 'bot:remote-alpha',
      avatar: 'mascot:B2'
    })
    expect(buildMascotSetInput(control, bot(), 'mascot:B2')).toEqual({
      key: 'bot:remote-alpha',
      avatar: 'mascot:B2',
      avatarColor: '#aabbcc'
    })
    expect(buildMascotSetInput(control, bot(), 'mascot:bad id')).toBeNull()
    expect(buildMascotSetInput(control, bot(), 'https://example.invalid/a.webp')).toBeNull()
    expect(buildMascotSetInput(control, bot({ key: '' }), 'mascot:B2')).toBeNull()

    // A locally remembered colour wins until a reset clears it.
    rememberRemoteBotSelection(control, {
      key: 'bot:remote-alpha',
      avatar: 'mascot:A1',
      avatarColor: '#f4c4cf'
    })
    rememberRemoteBotSelection(control, { key: 'bot:remote-alpha', avatar: 'mascot:B2' })
    expect(currentColorForBot(control, bot())).toBe('#f4c4cf')
    expect(buildMascotSetInput(control, bot(), 'mascot:B2')).toEqual({
      key: 'bot:remote-alpha',
      avatar: 'mascot:B2',
      avatarColor: '#f4c4cf'
    })
    expect(remoteBotSelectedMascotsRecord(control)).toEqual({ 'bot:remote-alpha': 'mascot:B2' })

    rememberRemoteBotSelection(control, { key: 'bot:remote-alpha', avatar: null })
    expect(control.selectedMascots.has('bot:remote-alpha')).toBe(false)
    expect(control.selectedColors.has('bot:remote-alpha')).toBe(false)
    expect(buildMascotSetInput(control, bot(), 'mascot:B2')).toEqual({
      key: 'bot:remote-alpha',
      avatar: 'mascot:B2',
      avatarColor: '#aabbcc'
    })
  })

  it('builds colour click payloads with the selected, effective or first available mascot', () => {
    const control = createRemoteBotControlState()
    expect(buildColorSetInput(control, bot(), stateWithMascots(), '#c9b8e8')).toEqual({
      key: 'bot:remote-alpha',
      avatar: 'mascot:A1',
      avatarColor: '#c9b8e8'
    })

    // A locally selected mascot wins over the effective mascot.
    rememberRemoteBotSelection(control, { key: 'bot:remote-alpha', avatar: 'mascot:B2' })
    expect(resolveMascotForColorClick(control, bot(), stateWithMascots())).toBe('mascot:B2')
    expect(buildColorSetInput(control, bot(), stateWithMascots(), '#bfe5c8')).toEqual({
      key: 'bot:remote-alpha',
      avatar: 'mascot:B2',
      avatarColor: '#bfe5c8'
    })

    // No selected mascot: the Bot's effective mascot is used even if the
    // available list is empty (it is still a valid local mascot key).
    const fresh = createRemoteBotControlState()
    expect(
      buildColorSetInput(fresh, bot({ effectiveAvatarKey: 'mascot:B2' }), stateWithMascots([]), '#f7dfb0')
    ).toEqual({ key: 'bot:remote-alpha', avatar: 'mascot:B2', avatarColor: '#f7dfb0' })

    // No effective mascot: the first safe available mascot is used.
    const emojiBot = bot({ effectiveAvatarKey: undefined, effectiveAvatarEmoji: '🦄', effectiveAvatarBg: undefined })
    expect(resolveMascotForColorClick(fresh, emojiBot, stateWithMascots())).toBe('mascot:A1')
    expect(buildColorSetInput(fresh, emojiBot, stateWithMascots(), '#b3dbf4')).toEqual({
      key: 'bot:remote-alpha',
      avatar: 'mascot:A1',
      avatarColor: '#b3dbf4'
    })

    // No mascot at all (empty or all-unsafe list): no request payload is built.
    expect(resolveMascotForColorClick(fresh, emojiBot, stateWithMascots([]))).toBeNull()
    expect(
      buildColorSetInput(fresh, emojiBot, stateWithMascots([
        { id: 'BAD', key: 'mascot:B3', dataUri: 'https://example.invalid/a.webp' },
        { id: 'SVG', key: 'mascot:B4', dataUri: 'data:image/svg+xml;base64,AAAA' },
        { id: 'BADKEY', key: 'brand:claude', dataUri: PNG_URI }
      ]), '#b3dbf4')
    ).toBeNull()
    expect(resolveMascotForColorClick(fresh, emojiBot, stateWithMascots([
      { id: 'BAD', key: 'mascot:B3', dataUri: 'javascript:alert(1)' }
    ]))).toBeNull()

    // Invalid colours or keys are rejected.
    expect(buildColorSetInput(fresh, bot(), stateWithMascots(), 'red')).toBeNull()
    expect(buildColorSetInput(fresh, bot(), stateWithMascots(), '#123')).toBeNull()
    expect(buildColorSetInput(fresh, bot({ key: '' }), stateWithMascots(), '#b3dbf4')).toBeNull()
  })

  it('builds reset payloads and reports readable per-Bot errors until success', () => {
    const control = createRemoteBotControlState()
    expect(buildResetInput('bot:remote-alpha')).toEqual({ key: 'bot:remote-alpha', avatar: null })
    expect(buildResetInput('')).toBeNull()

    applyRemoteBotAvatarOutcome(control, 'bot:remote-alpha', errorResult('invalid_avatar: 非法吉祥物'), 'fallback')
    expect(control.errors.get('bot:remote-alpha')).toBe('invalid_avatar: 非法吉祥物')
    expect(remoteBotErrorsRecord(control)).toEqual({
      'bot:remote-alpha': 'invalid_avatar: 非法吉祥物'
    })

    applyRemoteBotAvatarOutcome(control, 'bot:remote-alpha', null, '请求失败：网络错误')
    expect(control.errors.get('bot:remote-alpha')).toBe('请求失败：网络错误')
    applyRemoteBotAvatarOutcome(control, 'bot:remote-beta', { ok: false, state: {} as IslandStateView }, '更换失败')
    expect(control.errors.get('bot:remote-beta')).toBe('更换失败')

    applyRemoteBotAvatarOutcome(control, 'bot:remote-alpha', okResult(), 'fallback')
    expect(control.errors.has('bot:remote-alpha')).toBe(false)
    expect(remoteBotErrorsRecord(control)).toEqual({ 'bot:remote-beta': '更换失败' })

    recordRemoteBotAvatarError(control, 'bot:remote-gamma', '  自定义错误  ')
    expect(control.errors.get('bot:remote-gamma')).toBe('自定义错误')
    recordRemoteBotAvatarError(control, 'bot:remote-gamma', '   ')
    expect(control.errors.get('bot:remote-gamma')).toBe('更换远程 Bot 头像失败。')

    // Dangerous keys can never reach record outputs.
    control.errors.set('__proto__', 'polluted')
    control.selectedMascots.set('constructor', 'mascot:A1')
    expect(remoteBotErrorsRecord(control)).not.toHaveProperty('__proto__')
    expect(remoteBotSelectedMascotsRecord(control)).not.toHaveProperty('constructor')
  })
})
