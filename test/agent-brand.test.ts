import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  AGENT_BRAND_ALIASES,
  AGENT_BRAND_PNG_FULL_BLEED,
  AGENT_BRAND_PNG_LIGHT_BACKDROP,
  SVG_BRAND_ICONS,
  isFullBleedBrandAvatarKey,
  normalizeAgentId,
  resolveAgentBrandKey,
  resolveAgentBrandToken
} from '../src/agent-brand'
import {
  AGENT_BRAND_PNG_BYTES,
  AGENT_BRAND_PNG_DATA_URIS,
  AGENT_BRAND_PNG_FULL_BLEED as GENERATED_FULL_BLEED,
  AGENT_BRAND_PNG_KEYS,
  AGENT_BRAND_SVG_KEYS,
  SVG_BRAND_PATHS,
  agentBrandIconFor,
  brandAvatarDataUri
} from '../src/agent-brand-icons.generated'

const ROOT = process.cwd()

const EXPECTED_SVG_KEYS = [
  'aider',
  'claude',
  'codex',
  'copilot',
  'droid',
  'grok',
  'kilo',
  'omp',
  'opencode',
  'pi'
]

const EXPECTED_PNG_KEYS = [
  'amp',
  'ante',
  'antigravity',
  'aug',
  'autohand',
  'cline',
  'codebuddy',
  'codebuff',
  'command-code',
  'continue',
  'crush',
  'cursor',
  'devin',
  'dsh',
  'freebuff',
  'gemini',
  'goose',
  'hermes',
  'jcode',
  'kimi',
  'kiro',
  'mimo-code',
  'minimax-code',
  'mistral-vibe',
  'muse',
  'openclaude',
  'openclaw',
  'prime-agent',
  'qoder',
  'qoder-cn',
  'qwen-code',
  'reasonix',
  'rovo',
  'trae',
  'zcode'
]

// Dark-ink / light-backdrop marks that stay crisp on a light circle in dark
// themes; bright brand marks keep the soft dark neutral circle.
const EXPECTED_LIGHT_BACKDROP = [
  'ante',
  'aug',
  'autohand',
  'cline',
  'codebuddy',
  'codebuff',
  'command-code',
  'continue',
  'devin',
  'freebuff',
  'goose',
  'hermes',
  'jcode',
  'kimi',
  'mimo-code',
  'prime-agent',
  'qoder',
  'qoder-cn',
  'trae',
  'zcode'
]

// Opaque / rounded-square app-icon PNGs rendered as full-bleed circles (100%
// `cover`, like real Bot avatars) instead of 68% contained on a neutral circle.
const EXPECTED_FULL_BLEED = [
  'ante',
  'aug',
  'autohand',
  'cline',
  'codebuddy',
  'codebuff',
  'command-code',
  'crush',
  'cursor',
  'devin',
  'freebuff',
  'hermes',
  'jcode',
  'kimi',
  'kiro',
  'mimo-code',
  'minimax-code',
  'prime-agent',
  'qoder',
  'qoder-cn',
  'trae',
  'zcode'
]

const TUI_AGENTS: Record<string, string> = {
  claude: 'claude',
  'claude-agent-teams': 'claude',
  codebuddy: 'codebuddy',
  openclaude: 'claude',
  codex: 'codex',
  autohand: 'autohand',
  opencode: 'opencode',
  opencode2: 'opencode',
  'mimo-code': 'mimo-code',
  'minimax-code': 'minimax-code',
  pi: 'pi',
  omp: 'omp',
  qoder: 'qoder',
  'qoder-cn': 'qoder-cn',
  gemini: 'gemini',
  antigravity: 'antigravity',
  aider: 'aider',
  goose: 'goose',
  amp: 'amp',
  kilo: 'kilo',
  kiro: 'kiro',
  crush: 'crush',
  aug: 'aug',
  cline: 'cline',
  codebuff: 'codebuff',
  freebuff: 'freebuff',
  'command-code': 'command-code',
  continue: 'continue',
  cursor: 'cursor',
  droid: 'droid',
  kimi: 'kimi',
  'mistral-vibe': 'mistral-vibe',
  'qwen-code': 'qwen-code',
  rovo: 'rovo',
  hermes: 'hermes',
  openclaw: 'openclaw',
  copilot: 'copilot',
  grok: 'grok',
  devin: 'devin',
  ante: 'ante',
  trae: 'trae',
  muse: 'muse',
  zcode: 'zcode',
  'prime-agent': 'prime-agent',
  dsh: 'dsh',
  reasonix: 'reasonix',
  jcode: 'jcode',
  dsb: 'dsh'
}

describe('original Coding Agent brand icons', () => {
  it('ships ten original SVG glyphs identical between the panel and helper UI', () => {
    expect(AGENT_BRAND_SVG_KEYS).toEqual(EXPECTED_SVG_KEYS)
    expect(Object.keys(SVG_BRAND_PATHS).sort()).toEqual(EXPECTED_SVG_KEYS)
    const helperApp = readFileSync(path.join(ROOT, 'helper', 'src', 'ui', 'app.js'), 'utf8')
    const helperCss = readFileSync(path.join(ROOT, 'helper', 'src', 'ui', 'styles.css'), 'utf8')
    const helperHtml = readFileSync(path.join(ROOT, 'helper', 'src', 'ui', 'index.html'), 'utf8')
    for (const file of [helperApp, helperCss, helperHtml]) {
      expect(file).not.toContain('http://')
      expect(file).not.toContain('https://')
    }
    expect(helperApp).not.toContain('xmlns')
    for (const key of EXPECTED_SVG_KEYS) {
      const spec = SVG_BRAND_ICONS[key]
      expect(spec, key).toBeDefined()
      expect(spec.viewBox, key).toMatch(/^0 0 \d+ \d+$/)
      expect(spec.markup, key).not.toContain('xmlns')
      expect(spec.markup, key).not.toContain('http://')
      expect(spec.markup, key).not.toContain('https://')
      expect(spec.markup, key).not.toContain('<script')
      expect(spec.markup, key).not.toContain('gradient')
      expect(SVG_BRAND_PATHS[key]).toBe(spec.markup)
      // Helper constants carry the exact same viewBox + markup strings.
      expect(helperApp, key).toContain(JSON.stringify(spec.markup))
      expect(helperApp, key).toContain(`viewBox: '${spec.viewBox}'`)
    }
    // Original colour semantics: Claude keeps #D97757, ink glyphs use currentColor,
    // OMP uses a single brand fill (no gradient id collisions), Kilo/Droid keep
    // their black tiles, and the rest sit on the neutral circle via currentColor.
    expect(SVG_BRAND_PATHS.claude).toContain('fill="#D97757"')
    for (const key of ['codex', 'copilot', 'opencode', 'grok', 'aider', 'pi']) {
      expect(SVG_BRAND_PATHS[key], key).toContain('fill="currentColor"')
      expect(SVG_BRAND_PATHS[key], key).not.toContain('#D97757')
    }
    expect(SVG_BRAND_PATHS.omp).toContain('fill="#9362f4"')
    expect(SVG_BRAND_PATHS.kilo).toContain('#FAF74F')
    expect(SVG_BRAND_PATHS.droid).toContain('fill="#000"')
    expect(SVG_BRAND_PATHS.droid).toContain('fill="#fff"')
    expect(helperApp).toContain('var BRAND_ALIASES')
    for (const [alias, target] of Object.entries(AGENT_BRAND_ALIASES)) {
      expect(helperApp, alias).toContain(`    ${alias}: ${JSON.stringify(target)}`)
    }
  })

  it('embeds 35 original PNG assets with valid magic, size cap and matching data URIs', () => {
    expect(AGENT_BRAND_PNG_KEYS).toEqual(EXPECTED_PNG_KEYS)
    expect(Object.keys(AGENT_BRAND_PNG_DATA_URIS).sort()).toEqual(EXPECTED_PNG_KEYS)
    expect(Object.keys(AGENT_BRAND_PNG_BYTES).sort()).toEqual(EXPECTED_PNG_KEYS)
    const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    for (const key of EXPECTED_PNG_KEYS) {
      const file = path.join(ROOT, 'assets', 'agent-icons', `${key}.png`)
      const bytes = readFileSync(file)
      expect(bytes.subarray(0, 8).equals(magic), key).toBe(true)
      expect(bytes.length, key).toBeLessThanOrEqual(16 * 1024)
      expect(statSync(file).size, key).toBe(AGENT_BRAND_PNG_BYTES[key])
      const dataUri = AGENT_BRAND_PNG_DATA_URIS[key]
      expect(dataUri, key).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
      expect(dataUri, key).toBe(`data:image/png;base64,${bytes.toString('base64')}`)
    }
    // The five favicons already covered by SVG marks are not copied.
    for (const omitted of ['copilot', 'droid', 'grok', 'kilo', 'opencode']) {
      expect(EXPECTED_PNG_KEYS, omitted).not.toContain(omitted)
    }
    // hermes.png is cropped by 1px per edge (64×64 → 62×62) to drop its
    // baked-in dark outer frame before the full-bleed circular treatment.
    const hermes = readFileSync(path.join(ROOT, 'assets', 'agent-icons', 'hermes.png'))
    expect(hermes.readUInt32BE(16), 'hermes width').toBe(62)
    expect(hermes.readUInt32BE(20), 'hermes height').toBe(62)
  })

  it('locks the per-icon dark-theme lightBackdrop table', () => {
    const truthy = EXPECTED_PNG_KEYS.filter((key) => AGENT_BRAND_PNG_LIGHT_BACKDROP[key] === true)
    expect(truthy).toEqual(EXPECTED_LIGHT_BACKDROP)
    expect(truthy).toHaveLength(20)
  })

  it('marks opaque/square PNG brand marks as full-bleed circles and mirrors the table in the helper', () => {
    const truthy = EXPECTED_PNG_KEYS.filter((key) => AGENT_BRAND_PNG_FULL_BLEED[key] === true)
    expect(truthy).toEqual(EXPECTED_FULL_BLEED)
    expect(truthy).toHaveLength(22)
    expect(GENERATED_FULL_BLEED).toEqual(AGENT_BRAND_PNG_FULL_BLEED)
    const generatedJson = JSON.parse(
      readFileSync(path.join(ROOT, 'src', 'agent-brand-icons.generated.json'), 'utf8')
    ) as { png: Record<string, { fullBleed?: boolean }> }
    for (const key of EXPECTED_PNG_KEYS) {
      const expected = EXPECTED_FULL_BLEED.includes(key)
      expect(AGENT_BRAND_PNG_FULL_BLEED[key], key).toBe(expected)
      expect(isFullBleedBrandAvatarKey(`brand:${key}`), key).toBe(expected)
      expect(generatedJson.png[key]?.fullBleed, key).toBe(expected)
      if (key === 'openclaude') continue // alias intentionally resolves to the Claude SVG
      const icon = agentBrandIconFor(key)
      expect(icon, key).toMatchObject({ kind: 'png', key })
      expect((icon as { fullBleed?: boolean } | null)?.fullBleed, key).toBe(expected ? true : undefined)
    }
    expect(isFullBleedBrandAvatarKey('brand:unknown')).toBe(false)
    expect(isFullBleedBrandAvatarKey('mascot:A1')).toBe(false)
    expect(isFullBleedBrandAvatarKey('brand:')).toBe(false)
    expect(isFullBleedBrandAvatarKey(null)).toBe(false)

    const helperApp = readFileSync(path.join(ROOT, 'helper', 'src', 'ui', 'app.js'), 'utf8')
    expect(helperApp).toContain('var BRAND_FULL_BLEED')
    for (const key of EXPECTED_FULL_BLEED) {
      const literal = /^[a-z]+$/.test(key) ? `${key}: true` : `'${key}': true`
      expect(helperApp, key).toContain(`    ${literal}`)
    }
    const helperCss = readFileSync(path.join(ROOT, 'helper', 'src', 'ui', 'styles.css'), 'utf8')
    expect(helperCss).toContain('.avatar-brand-img.avatar-brand-fullbleed .avatar-img')
    expect(helperCss).toContain('.row-avatar.avatar-brand-img.avatar-brand-fullbleed .avatar-img')
    expect(helperCss).toContain('object-fit: cover;')
  })

  it('resolves every Orca Coding Agent id and alias to the right SVG or PNG brand', () => {
    expect(Object.keys(TUI_AGENTS)).toHaveLength(48)
    for (const [input, canonical] of Object.entries(TUI_AGENTS)) {
      expect(resolveAgentBrandKey(input), input).toBe(canonical)
      const icon = agentBrandIconFor(input)
      expect(icon, input).not.toBeNull()
      expect(icon!.key, input).toBe(canonical)
      if (EXPECTED_SVG_KEYS.includes(canonical)) {
        expect(icon, input).toEqual({ kind: 'svg', key: canonical })
      } else {
        expect(icon, input).toMatchObject({
          kind: 'png',
          key: canonical,
          avatarKey: `brand:${canonical}`,
          dataUri: AGENT_BRAND_PNG_DATA_URIS[canonical]
        })
      }
      // Spaced / mixed-case prose labels resolve through the same normalizer.
      expect(resolveAgentBrandKey(`  ${input.replace(/-/g, ' ')}  `), input).toBe(canonical)
    }
    // Explicit alias priorities and normalized keys.
    expect(agentBrandIconFor('openclaude')).toEqual({ kind: 'svg', key: 'claude' })
    expect(agentBrandIconFor('claude-agent-teams')).toEqual({ kind: 'svg', key: 'claude' })
    expect(agentBrandIconFor('claudecode')).toEqual({ kind: 'svg', key: 'claude' })
    expect(agentBrandIconFor('openai')).toEqual({ kind: 'svg', key: 'codex' })
    expect(agentBrandIconFor('opencode2')).toEqual({ kind: 'svg', key: 'opencode' })
    expect(agentBrandIconFor('deepseek')).toMatchObject({ kind: 'png', key: 'dsh', avatarKey: 'brand:dsh' })
    expect(agentBrandIconFor('dsb')).toMatchObject({ kind: 'png', key: 'dsh', avatarKey: 'brand:dsh' })
    expect(agentBrandIconFor('qwen')).toMatchObject({
      kind: 'png',
      key: 'qwen-code',
      avatarKey: 'brand:qwen-code'
    })
    expect(agentBrandIconFor('reasonix')).toMatchObject({ kind: 'png', key: 'reasonix' })
    expect(agentBrandIconFor('agy')).toMatchObject({ kind: 'png', key: 'antigravity' })
    expect(agentBrandIconFor('mcode')).toMatchObject({ kind: 'png', key: 'minimax-code' })
    expect(agentBrandIconFor('dst')).toMatchObject({ kind: 'png', key: 'dsh' })
    expect(agentBrandIconFor('oh-my-pi')).toEqual({ kind: 'svg', key: 'omp' })
    expect(agentBrandIconFor('hermes')).toMatchObject({ kind: 'png', key: 'hermes', fullBleed: true })
    expect(agentBrandIconFor('antigravity')).not.toHaveProperty('fullBleed')
    expect(agentBrandIconFor('Qoder CN')).toMatchObject({ kind: 'png', key: 'qoder-cn' })
    expect(agentBrandIconFor('Prime Agent')).toMatchObject({ kind: 'png', key: 'prime-agent' })
    expect(agentBrandIconFor('qwen3')).toMatchObject({ kind: 'png', key: 'qwen-code' })
    // Every PNG key is a valid avatar key and exposes its embedded data URI.
    for (const key of EXPECTED_PNG_KEYS) {
      expect(brandAvatarDataUri(`brand:${key}`), key).toBe(AGENT_BRAND_PNG_DATA_URIS[key])
    }
    expect(brandAvatarDataUri('brand:claude')).toBeNull()
    expect(brandAvatarDataUri('mascot:A1')).toBeNull()
    expect(brandAvatarDataUri('brand:unknown')).toBeNull()
    expect(brandAvatarDataUri(null)).toBeNull()
  })

  it('guards version-suffix resolution against long and non-digit-ending tokens', () => {
    const longNonDigit = 'a'.repeat(100_000)
    const started = performance.now()
    expect(resolveAgentBrandToken(longNonDigit)).toBeNull()
    expect(resolveAgentBrandKey(longNonDigit)).toBeNull()
    expect(performance.now() - started).toBeLessThan(500)
    // Length guard applies before the regex even when the token ends in a digit.
    const longDigit = 'a'.repeat(100_000) + '3'
    expect(resolveAgentBrandToken(longDigit)).toBeNull()
    expect(resolveAgentBrandKey(longDigit)).toBeNull()
    expect(resolveAgentBrandToken('a'.repeat(64) + '3')).toBeNull()
    expect(resolveAgentBrandToken('a'.repeat(63) + '3')).toBeNull()
    // Normal aliases and versioned shortcuts keep resolving.
    expect(resolveAgentBrandToken('claude')).toBe('claude')
    expect(resolveAgentBrandToken('qwen')).toBe('qwen-code')
    expect(resolveAgentBrandToken('qwen3')).toBe('qwen-code')
    expect(resolveAgentBrandToken('kimi2')).toBe('kimi')
    expect(resolveAgentBrandToken('mystery')).toBeNull()
    expect(resolveAgentBrandToken('mystery2')).toBeNull()
    // Oversized prose still resolves an unambiguous token when present.
    expect(resolveAgentBrandKey(`${'x'.repeat(5_000)} claude`)).toBe('claude')
  })

  it('never resolves prototype names or non-string inputs', () => {
    for (const value of [
      '__proto__',
      'constructor',
      'constructor.ts',
      'toString',
      'hasOwnProperty',
      'valueOf',
      'MysteryAgent',
      '',
      '   ',
      null,
      undefined,
      42,
      {}
    ]) {
      expect(agentBrandIconFor(value as unknown), String(value)).toBeNull()
      expect(resolveAgentBrandKey(value as unknown), String(value)).toBeNull()
    }
    expect(normalizeAgentId('  Mimo-Code 2  ')).toBe('mimocode2')
    expect(normalizeAgentId(undefined)).toBe('')
  })
})
