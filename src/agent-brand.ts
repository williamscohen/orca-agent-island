// Shared, dependency-free Coding Agent brand metadata.
//
// `agent-brand-data.json` is the static source of truth: the ten original SVG
// glyphs extracted from Orca's MIT-licensed icon components (no xmlns, no
// external references), the 35 PNG keys, and the normalized alias table used
// by the worker tracker, the console panel and (mirrored) the helper UI.
// `src/agent-brand-icons.generated.ts` pairs this metadata with the offline
// base64 PNG data URIs embedded at build time.

import brandData from './agent-brand-data.json'

export interface AgentBrandSvgSpec {
  /** SVG viewBox shared by the original brand glyph. */
  readonly viewBox: string
  /** Static SVG child markup with identical paths/colors across panel + helper. */
  readonly markup: string
}

interface AgentBrandData {
  readonly svg: Record<string, AgentBrandSvgSpec>
  readonly png: Record<string, { lightBackdrop: boolean; fullBleed?: boolean }>
  readonly aliases: Record<string, string>
}

const data = brandData as AgentBrandData

function nullProtoFrozen<T>(entries: Record<string, T>): Readonly<Record<string, T>> {
  const out = Object.create(null) as Record<string, T>
  for (const key of Object.keys(entries)) out[key] = entries[key]
  return Object.freeze(out)
}

/** Ten original SVG brand glyphs keyed by canonical brand key. */
export const SVG_BRAND_ICONS: Readonly<Record<string, AgentBrandSvgSpec>> = nullProtoFrozen(
  data.svg
)

/** Canonical brand keys rendered as inline SVG. */
export const AGENT_BRAND_SVG_KEYS: readonly string[] = Object.freeze(Object.keys(data.svg).sort())

/** Canonical brand keys rendered as embedded PNG avatars (`brand:<key>`). */
export const AGENT_BRAND_PNG_KEYS: readonly string[] = Object.freeze(Object.keys(data.png).sort())

/** Whether a PNG brand mark needs a light circular backdrop in dark themes. */
export const AGENT_BRAND_PNG_LIGHT_BACKDROP: Readonly<Record<string, boolean>> =
  nullProtoFrozen(
    Object.fromEntries(
      Object.keys(data.png).map((key) => [key, data.png[key]?.lightBackdrop === true])
    )
  )

/** PNG brand marks adapted to a full-bleed circular avatar (100% `cover`
 *  like real Bot avatars) instead of the default 68% contained mark on a
 *  neutral circle. Used for opaque / rounded-square app-icon PNGs whose
 *  square tile or baked-in frame would otherwise show inside the circle. */
export const AGENT_BRAND_PNG_FULL_BLEED: Readonly<Record<string, boolean>> =
  nullProtoFrozen(
    Object.fromEntries(
      Object.keys(data.png).map((key) => [key, data.png[key]?.fullBleed === true])
    )
  )

/** Normalized alias -> canonical brand key (null-prototype, frozen). */
export const AGENT_BRAND_ALIASES: Readonly<Record<string, string>> = nullProtoFrozen(
  data.aliases
)

/** Background colour assigned to dark-ink PNG brand icons on a light backdrop. */
export const BRAND_LIGHT_BACKDROP_BG = '#f8fafc'

/** Lowercases and strips every non `[a-z0-9]` character. */
export function normalizeAgentId(value: unknown): string {
  return typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]/g, '') : ''
}

/** Resolves one normalized token (exact alias, then versioned suffix `qwen3`). */
export function resolveAgentBrandToken(token: string): string | null {
  if (!token) return null
  const direct = AGENT_BRAND_ALIASES[token]
  if (direct) return direct
  // Linear guards before the version-suffix regex: versioned tokens end in a
  // digit and are short, so long or non-digit-ending tokens never reach the
  // backtracking pattern.
  if (token.length > 64 || !/\d$/.test(token)) return null
  const versioned = /^([a-z][a-z0-9]*?)(\d+)$/.exec(token)
  if (versioned) {
    const base = AGENT_BRAND_ALIASES[versioned[1]]
    if (base) return base
  }
  return null
}

/**
 * Maps an arbitrary agent id / label / title fragment to its canonical brand
 * key. Hyphenated and spaced ids (`claude-code`, `Claude Code`, `qwen-code`,
 * `mimo-code`) normalize to the same lookup key; prototype-chain names never
 * resolve because the alias table has a null prototype.
 */
export function resolveAgentBrandKey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = normalizeAgentId(value)
  if (!normalized) return null
  const direct = AGENT_BRAND_ALIASES[normalized]
  if (direct) return direct
  const tokens = value.toLowerCase().split(/[^a-z0-9]+/)
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!token) continue
    // Prefer hyphenated compound ids in prose (`Qoder CN`, `Prime Agent`).
    const next = tokens[index + 1]
    if (next) {
      const pair = resolveAgentBrandToken(token + next)
      if (pair) return pair
    }
    const resolved = resolveAgentBrandToken(token)
    if (resolved) return resolved
  }
  return null
}

/** Whether a `brand:<key>` avatar key is a full-bleed circular PNG mark. */
export function isFullBleedBrandAvatarKey(avatarKey: unknown): boolean {
  if (typeof avatarKey !== 'string' || !avatarKey.startsWith('brand:')) return false
  return AGENT_BRAND_PNG_FULL_BLEED[avatarKey.slice('brand:'.length)] === true
}

/** Builds the static inline `<svg>` for a canonical SVG brand key. */
export function buildAgentBrandSvgMarkup(key: string, className: string): string | null {
  const icon = SVG_BRAND_ICONS[key]
  if (!icon) return null
  return `<svg class="${className}" viewBox="${icon.viewBox}" aria-hidden="true">${icon.markup}</svg>`
}
