// Optimistic language-switch controller used by the panel's change handler.
// Kept DOM-free so the optimistic update, persistence request and rollback can
// be tested behaviourally without a browser frame.

import { normalizeLanguage, t } from '../i18n'
import {
  isUiLanguage,
  type IslandActionResult,
  type IslandStateView,
  type UiLanguage
} from '../types'

export interface LanguageSwitchInput {
  /** Language before the switch (optimistic state may already differ). */
  current: unknown
  /** Raw value from the selector; invalid or unchanged values are ignored. */
  next: string
  optimistic(language: UiLanguage): void
  rollback(language: UiLanguage): void
  request(language: UiLanguage): Promise<IslandActionResult | null | undefined>
  adoptState?(state: IslandStateView): void
  /** Error-message extractor override (tests). */
  describeError?: (error: unknown, language: UiLanguage) => string
}

export interface LanguageSwitchResult {
  status: 'ignored' | 'success' | 'failed'
  previous: UiLanguage
  language?: UiLanguage
  error?: string
}

function genericErrorText(error: unknown, language: UiLanguage): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; code?: unknown }
    if (typeof record.message === 'string' && record.message) return record.message
    if (typeof record.code === 'string' && record.code) return record.code
  }
  return String(error ?? t(language, 'panel.unknownError'))
}

/**
 * Applies the optimistic language, persists via `island.settings.update` and
 * rolls the optimistic state back when the request rejects or returns ok:false.
 * The returned error text is localized in the previous (rolled-back) language.
 */
export async function performLanguageSwitch(
  input: LanguageSwitchInput
): Promise<LanguageSwitchResult> {
  const previous = normalizeLanguage(input.current)
  if (!isUiLanguage(input.next) || input.current === input.next) {
    return { status: 'ignored', previous }
  }
  const next = input.next
  input.optimistic(next)

  let result: IslandActionResult | null | undefined
  try {
    result = await input.request(next)
  } catch (error) {
    input.rollback(previous)
    const detail = (input.describeError ?? genericErrorText)(error, previous)
    return {
      status: 'failed',
      previous,
      language: next,
      error: t(previous, 'panel.requestFailed', { detail })
    }
  }

  if (result && typeof result === 'object' && result.state) {
    input.adoptState?.(result.state)
  }
  if (!result || result.ok !== true) {
    input.rollback(previous)
    return {
      status: 'failed',
      previous,
      language: next,
      error: result?.error || t(previous, 'panel.saveSettingsFailed')
    }
  }
  return { status: 'success', previous, language: next }
}
