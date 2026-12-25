// Optimistic language-switch controller used by the panel's change handler.
// Kept DOM-free so routing, pending guards, optimistic state writes, the
// persistence request and rollback can be tested behaviourally.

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
  let result: IslandActionResult | null | undefined
  try {
    input.optimistic(next)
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

export interface PanelLanguageChangeDeps {
  /** Panel pending-action set shared with other panel requests. */
  pending: Set<string>
  /** Reads the language currently held in panel state. */
  getCurrentLanguage(): unknown
  /** Reads the locally cached language used before the first state arrives. */
  getCachedLanguage(): UiLanguage
  /** Writes the language into panel state (`current.settings.language`). */
  setCurrentLanguage(language: UiLanguage): void
  /** Writes the localStorage language cache. */
  setCachedLanguage(language: UiLanguage): void
  /** Writes `document.documentElement.lang`. */
  setDocumentLanguage(language: UiLanguage): void
  /** Re-renders the panel (used while pending and after state changes). */
  render(): void
  /** Persists the language through the panel request bridge. */
  request(language: UiLanguage): Promise<IslandActionResult | null | undefined>
  adoptState?(state: IslandStateView): void
  describeError?(error: unknown, language: UiLanguage): string
}

/**
 * Full panel language-selector change handler:
 *   - routes only `data-setting="language"`;
 *   - guards re-entry with `pending.has('language')` and clears it afterwards;
 *   - writes the optimistic language to panel state, cache, `<html lang>` and
 *     re-renders;
 *   - on ok:false or rejection restores the previous language through the same
 *     state/cache/document hooks and re-renders.
 */
export async function handlePanelLanguageChange(
  setting: string | undefined,
  value: string,
  deps: PanelLanguageChangeDeps
): Promise<LanguageSwitchResult | null> {
  if (setting !== 'language') return null
  if (deps.pending.has('language')) return null
  deps.pending.add('language')
  deps.render()
  let result: LanguageSwitchResult
  try {
    const applyLanguage = (language: UiLanguage): void => {
      deps.setCurrentLanguage(language)
      deps.setCachedLanguage(language)
      deps.setDocumentLanguage(language)
      deps.render()
    }
    result = await performLanguageSwitch({
      current: deps.getCurrentLanguage() ?? deps.getCachedLanguage(),
      next: value,
      optimistic: applyLanguage,
      rollback: applyLanguage,
      request: deps.request,
      adoptState: deps.adoptState,
      describeError: deps.describeError
    })
  } finally {
    deps.pending.delete('language')
  }
  return result
}
