// Pure classification of helper launch/download failures and the unsigned
// binary guidance shown in the panel. No I/O, no timers, easy to unit test.
import { t, type MessageKey, type MessageVars } from './i18n'
import {
  DEFAULT_UI_LANGUAGE,
  type HelperErrorInfo,
  type HelperPlatform,
  type UiLanguage
} from './types'

export type HelperErrorCode =
  | 'unsupported_platform'
  | 'cache_unavailable'
  | 'custom_path_missing'
  | 'custom_path_not_executable'
  | 'manifest_placeholder'
  | 'checksum_invalid'
  | 'download_failed'
  | 'checksum_mismatch'
  | 'cache_write_failed'
  | 'cache_delete_failed'
  | 'stop_failed'
  | 'custom_path_changed'
  | 'helper_busy'
  | 'binary_missing'
  | 'macos_gatekeeper_killed'
  | 'macos_not_executable'
  | 'windows_smart_screen_blocked'
  | 'windows_defender_blocked'
  | 'windows_access_denied'
  | 'spawn_failed'
  | 'ready_timeout'
  | 'helper_exited'
  | 'protocol_error'
  | 'launch_failed'

export interface LaunchFailureInput {
  /** Platform the helper was built for, or Node's own platform string. */
  platform: HelperPlatform | NodeJS.Platform | string
  spawnError?: { code?: string; message?: string } | null
  exitCode?: number | null
  signal?: string | null
  stderr?: string
  stdout?: string
  reason?: 'spawn_error' | 'exited' | 'timeout_ready' | 'binary_missing' | 'custom_path'
  binaryPath?: string
  detail?: string
}

/** A localized placeholder value; nested templates are resolved in the target
 *  language so composed messages (e.g. exit codes) switch language cleanly. */
export type TemplateVar =
  | string
  | number
  | null
  | undefined
  | { i18nKey: MessageKey; vars?: Record<string, TemplateVar> }

export interface HelperErrorTemplate {
  titleKey: MessageKey
  titleVars?: Record<string, TemplateVar>
  messageKey?: MessageKey
  messageVars?: Record<string, TemplateVar>
  /** Verbatim helper-provided message (dynamic diagnostic, never translated). */
  rawMessage?: string
  messageSuffixKey?: MessageKey
  messageSuffixVars?: Record<string, TemplateVar>
  steps?:
    | { kind: 'unsigned'; platform: string; binaryPath?: string }
    | { kind: 'macChmod'; binaryPath?: string }
  detailKey?: MessageKey
  detailVars?: Record<string, TemplateVar>
}

export interface ClassifiedFailure {
  code: HelperErrorCode
  title: string
  message: string
  unsignedGuidance: boolean
  steps?: string[]
  detail?: string
  /** Machine-readable localization template retained for live language switches. */
  template?: HelperErrorTemplate
}

/** HelperErrorInfo plus the optional localization template kept worker-internal. */
export type ManagedErrorInfo = HelperErrorInfo & { template?: HelperErrorTemplate }

function isMac(platform: string): boolean {
  return platform === 'darwin' || platform.startsWith('darwin')
}

function isWindows(platform: string): boolean {
  return platform === 'win32' || platform.startsWith('win32')
}

function clip(text: string, max = 400): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine
}

function resolveTemplateVars(
  language: UiLanguage,
  vars: Record<string, TemplateVar> | undefined
): MessageVars | undefined {
  if (!vars) return undefined
  const resolved: MessageVars = {}
  for (const [name, value] of Object.entries(vars)) {
    if (value && typeof value === 'object' && 'i18nKey' in value) {
      resolved[name] = t(language, value.i18nKey, resolveTemplateVars(language, value.vars))
    } else {
      resolved[name] = value
    }
  }
  return resolved
}

/** Three-step instructions shown when an unsigned binary is blocked by macOS
 *  Gatekeeper or Windows SmartScreen/Defender. */
export function unsignedGuidanceSteps(
  platform: string,
  binaryPath?: string,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string[] {
  const target = binaryPath
    ? `“${binaryPath}”`
    : t(language, 'helper.steps.targetFallback')
  if (isMac(platform)) {
    const quoted = binaryPath
      ? `"${binaryPath}"`
      : '"~/Library/Application Support/orca-agent-island/bin/<ver>/orca-agent-island-helper-darwin-arm64"'
    return [
      t(language, 'helper.steps.mac.0'),
      t(language, 'helper.steps.mac.1', { quoted }),
      t(language, 'helper.steps.mac.2', { target })
    ]
  }
  const dir = binaryPath
    ? binaryPath.replace(/[\\/][^\\/]+$/, '')
    : '%LOCALAPPDATA%\\orca-agent-island\\bin\\<ver>'
  return [
    t(language, 'helper.steps.win.0'),
    t(language, 'helper.steps.win.1', { dir }),
    t(language, 'helper.steps.win.2', { target })
  ]
}

const MAC_GATEKEEPER_MARKERS = [
  'killed: 9',
  'code signature',
  'not valid for use in process',
  'quarantine',
  'gatekeeper',
  'developer cannot be verified',
  'is damaged and can’t be opened',
  "is damaged and can't be opened",
  'bad cpu type'
]

const WIN_SMARTSCREEN_MARKERS = [
  'smartscreen',
  'windows protected your pc',
  'windows 已保护你的电脑',
  'more info',
  '仍要运行'
]

const WIN_DEFENDER_MARKERS = [
  'virus',
  'defender',
  'potentially unwanted',
  'threat',
  '0x800700e1',
  'operation did not complete successfully because the file contains a virus',
  '威胁',
  '病毒'
]

const WIN_ACCESS_MARKERS = [
  'access is denied',
  'access denied',
  'eacces',
  'eperm',
  '拒绝访问',
  '权限不足',
  'blocked by policy',
  '被策略阻止'
]

function renderSteps(
  steps: HelperErrorTemplate['steps'],
  language: UiLanguage
): string[] | undefined {
  if (!steps) return undefined
  if (steps.kind === 'unsigned') {
    return unsignedGuidanceSteps(steps.platform, steps.binaryPath, language)
  }
  const path = steps.binaryPath ?? t(language, 'helper.steps.pathFallback')
  return [t(language, 'helper.steps.macChmod.0', { path }), t(language, 'helper.steps.macChmod.1')]
}

function renderTemplate(
  template: HelperErrorTemplate,
  language: UiLanguage
): { title: string; message: string; steps?: string[]; detail?: string } {
  const title = t(language, template.titleKey, resolveTemplateVars(language, template.titleVars))
  let message = template.messageKey
    ? t(language, template.messageKey, resolveTemplateVars(language, template.messageVars))
    : template.rawMessage ?? ''
  if (template.messageSuffixKey) {
    message += t(
      language,
      template.messageSuffixKey,
      resolveTemplateVars(language, template.messageSuffixVars)
    )
  }
  const steps = renderSteps(template.steps, language)
  const detail = template.detailKey
    ? t(language, template.detailKey, resolveTemplateVars(language, template.detailVars))
    : undefined
  return {
    title,
    message,
    ...(steps ? { steps } : {}),
    ...(detail !== undefined ? { detail } : {})
  }
}

function buildFailure(
  code: HelperErrorCode,
  unsignedGuidance: boolean,
  template: HelperErrorTemplate,
  rawDetail?: string,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): ClassifiedFailure {
  const rendered = renderTemplate(template, language)
  return {
    code,
    title: rendered.title,
    message: rendered.message,
    unsignedGuidance,
    ...(rendered.steps ? { steps: rendered.steps } : {}),
    ...(rendered.detail !== undefined
      ? { detail: rendered.detail }
      : rawDetail !== undefined
        ? { detail: rawDetail }
        : {}),
    template
  }
}

/** Localizes any helper error info that carries a template; raw OS/process
 *  diagnostics in `detail` are preserved verbatim unless the template defines a
 *  localized detail prefix/path. The returned object never exposes templates. */
export function localizeErrorInfo(
  info: ManagedErrorInfo,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): HelperErrorInfo {
  const template = info.template
  const out: HelperErrorInfo = {
    code: info.code,
    title: info.title,
    message: info.message,
    unsignedGuidance: info.unsignedGuidance,
    at: info.at
  }
  if (template) {
    const rendered = renderTemplate(template, language)
    out.title = rendered.title
    out.message = rendered.message
    if (rendered.steps && rendered.steps.length > 0) out.steps = rendered.steps
    if (rendered.detail !== undefined) out.detail = rendered.detail
    else if (info.detail !== undefined) out.detail = info.detail
  } else {
    if (info.steps && info.steps.length > 0) out.steps = info.steps
    if (info.detail !== undefined) out.detail = info.detail
  }
  return out
}

/**
 * Classifies why spawning or running the helper failed.
 *
 * Gatekeeper usually kills an unsigned macOS binary with SIGKILL (exit 137,
 * "killed: 9"); Windows shows SmartScreen/Defender/access-denied messages or
 * returns EACCES/EPERM. Recognized cases set `unsignedGuidance` so the panel
 * shows the three-step allow guide.
 */
export function classifyLaunchFailure(
  input: LaunchFailureInput,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): ClassifiedFailure {
  const platform = String(input.platform)
  const detail = input.detail ?? [input.stderr, input.stdout].filter(Boolean).join('\n')

  if (input.spawnError) {
    const code = typeof input.spawnError.code === 'string' ? input.spawnError.code : ''
    const message = input.spawnError.message ?? ''
    if (code === 'ENOENT') {
      if (input.reason === 'custom_path' || input.detail === 'custom_path') {
        return customPathMissing(input.binaryPath, language)
      }
      const template: HelperErrorTemplate = {
        titleKey: 'helper.error.binaryMissing.title',
        messageKey: 'helper.error.binaryMissing.message',
        ...(input.binaryPath
          ? { detailKey: 'helper.error.pathPrefix', detailVars: { path: input.binaryPath } }
          : {})
      }
      return buildFailure('binary_missing', false, template, undefined, language)
    }
    if (code === 'EACCES' || code === 'EPERM') {
      if (isMac(platform)) {
        const template: HelperErrorTemplate = {
          titleKey: 'helper.error.macNotExecutable.title',
          messageKey: 'helper.error.macNotExecutable.message',
          steps: { kind: 'macChmod', binaryPath: input.binaryPath }
        }
        return buildFailure(
          'macos_not_executable',
          false,
          template,
          clip(message) || code,
          language
        )
      }
      return windowsBlocked(
        'windows_access_denied',
        input.binaryPath,
        clip(message) || code,
        language
      )
    }
    const errorDetail = clip(message) || code
    const template: HelperErrorTemplate = {
      titleKey: 'helper.error.spawnFailed.title',
      messageKey: 'helper.error.spawnFailed.message',
      messageVars: {
        detail: errorDetail || { i18nKey: 'panel.unknownError' }
      }
    }
    return buildFailure('spawn_failed', false, template, errorDetail || undefined, language)
  }

  if (input.reason === 'timeout_ready') {
    const template: HelperErrorTemplate = {
      titleKey: 'helper.error.readyTimeout.title',
      messageKey: 'helper.error.readyTimeout.message'
    }
    return buildFailure(
      'ready_timeout',
      false,
      template,
      detail ? clip(detail) : undefined,
      language
    )
  }

  if (input.reason === 'binary_missing') {
    const template: HelperErrorTemplate = {
      titleKey: 'helper.error.binaryMissing.title',
      messageKey: 'helper.error.binaryMissing.message',
      ...(input.binaryPath
        ? { detailKey: 'helper.error.pathPrefix', detailVars: { path: input.binaryPath } }
        : {})
    }
    return buildFailure('binary_missing', false, template, undefined, language)
  }

  const signal = (input.signal ?? '').toUpperCase()
  const exitCode = typeof input.exitCode === 'number' ? input.exitCode : null
  const haystack = `${detail}\n${input.binaryPath ?? ''}`.toLowerCase()

  if (isMac(platform)) {
    const killedBySignal =
      signal === 'SIGKILL' || signal === 'KILL' || signal === '9' || exitCode === 137 || exitCode === -9
    const mentionsKill = /\bkilled\b/.test(haystack) || /signal\s*9\b/.test(haystack)
    const marker = MAC_GATEKEEPER_MARKERS.some((m) => haystack.includes(m))
    if (killedBySignal || mentionsKill || marker) {
      const template: HelperErrorTemplate = {
        titleKey: 'helper.error.gatekeeper.title',
        messageKey: 'helper.error.gatekeeper.message',
        steps: { kind: 'unsigned', platform, binaryPath: input.binaryPath }
      }
      const rawDetail = detail
        ? clip(detail)
        : signal
          ? `signal ${signal}`
          : exitCode !== null
            ? `exit ${exitCode}`
            : undefined
      return buildFailure('macos_gatekeeper_killed', true, template, rawDetail, language)
    }
  }

  if (isWindows(platform)) {
    if (WIN_SMARTSCREEN_MARKERS.some((m) => haystack.includes(m))) {
      return windowsBlocked('windows_smart_screen_blocked', input.binaryPath, detail, language)
    }
    if (WIN_DEFENDER_MARKERS.some((m) => haystack.includes(m))) {
      return windowsBlocked('windows_defender_blocked', input.binaryPath, detail, language)
    }
    if (WIN_ACCESS_MARKERS.some((m) => haystack.includes(m))) {
      return windowsBlocked('windows_access_denied', input.binaryPath, detail, language)
    }
    // A helper killed by Windows on launch often exits with an NTSTATUS code
    // (e.g. 0xC0000135 / 0xC0000005 / 0xC0000409) and no usable stderr.
    if (exitCode !== null && ((exitCode >>> 16) & 0xffff) === 0xc000) {
      return windowsBlocked(
        'windows_defender_blocked',
        input.binaryPath,
        `exit 0x${(exitCode >>> 0).toString(16)}`,
        language
      )
    }
  }

  const exitVar: TemplateVar =
    exitCode !== null
      ? { i18nKey: 'helper.error.exitCode', vars: { code: exitCode } }
      : signal
        ? { i18nKey: 'helper.error.signal', vars: { signal } }
        : { i18nKey: 'helper.error.exitedEarly' }
  const template: HelperErrorTemplate = {
    titleKey: 'helper.error.helperExited.title',
    messageKey: 'helper.error.helperExited.message',
    messageVars: { exit: exitVar },
    ...(detail
      ? {
          messageSuffixKey: 'helper.error.helperExited.detailSuffix',
          messageSuffixVars: { detail: clip(detail, 200) }
        }
      : {})
  }
  const rawDetail = detail
    ? clip(detail)
    : signal
      ? `signal ${signal}`
      : exitCode !== null
        ? `exit ${exitCode}`
        : undefined
  return buildFailure('helper_exited', false, template, rawDetail, language)
}

function windowsBlocked(
  code: 'windows_smart_screen_blocked' | 'windows_defender_blocked' | 'windows_access_denied',
  binaryPath: string | undefined,
  detail: string,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): ClassifiedFailure {
  const titleKey: MessageKey =
    code === 'windows_smart_screen_blocked'
      ? 'helper.error.smartScreen.title'
      : code === 'windows_defender_blocked'
        ? 'helper.error.defender.title'
        : 'helper.error.accessDenied.title'
  const template: HelperErrorTemplate = {
    titleKey,
    messageKey: 'helper.error.windowsBlocked.message',
    steps: { kind: 'unsigned', platform: 'win32-x64', binaryPath }
  }
  return buildFailure(code, true, template, detail ? clip(detail) : undefined, language)
}

export function customPathMissing(
  binaryPath?: string,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): ClassifiedFailure {
  const template: HelperErrorTemplate = binaryPath
    ? {
        titleKey: 'helper.error.customPathMissing.title',
        messageKey: 'helper.error.customPathMissing.messageWithPath',
        messageVars: { path: binaryPath }
      }
    : {
        titleKey: 'helper.error.customPathMissing.title',
        messageKey: 'helper.error.customPathMissing.message'
      }
  return buildFailure('custom_path_missing', false, template, binaryPath, language)
}

export function customPathNotExecutable(
  binaryPath?: string,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): ClassifiedFailure {
  const template: HelperErrorTemplate = binaryPath
    ? {
        titleKey: 'helper.error.customPathNotExecutable.title',
        messageKey: 'helper.error.customPathNotExecutable.messageWithPath',
        messageVars: { path: binaryPath }
      }
    : {
        titleKey: 'helper.error.customPathNotExecutable.title',
        messageKey: 'helper.error.customPathNotExecutable.message'
      }
  return buildFailure('custom_path_not_executable', false, template, binaryPath, language)
}

export function toErrorInfo(
  failure: ClassifiedFailure,
  now: number = Date.now()
): ManagedErrorInfo {
  const info: ManagedErrorInfo = {
    code: failure.code,
    title: failure.title,
    message: failure.message,
    unsignedGuidance: failure.unsignedGuidance,
    at: now
  }
  if (failure.steps && failure.steps.length > 0) info.steps = failure.steps
  if (failure.detail) info.detail = failure.detail
  if (failure.template) info.template = failure.template
  return info
}

/** Builds a non-launch error info (download, checksum, manifest, platform). */
export function makeErrorInfo(
  code: HelperErrorCode,
  title: string,
  message: string,
  options: {
    unsignedGuidance?: boolean
    steps?: string[]
    detail?: string
    at?: number
    template?: HelperErrorTemplate
  } = {}
): ManagedErrorInfo {
  const info: ManagedErrorInfo = {
    code,
    title,
    message,
    unsignedGuidance: options.unsignedGuidance === true,
    at: options.at ?? Date.now()
  }
  if (options.steps && options.steps.length > 0) info.steps = options.steps
  if (options.detail) info.detail = options.detail
  if (options.template) info.template = options.template
  return info
}

/** Builds a localized, re-localizable error info from a template. */
export function makeTemplateErrorInfo(
  code: HelperErrorCode,
  template: HelperErrorTemplate,
  options: {
    unsignedGuidance?: boolean
    detail?: string
    at?: number
    language?: UiLanguage
  } = {}
): ManagedErrorInfo {
  const language = options.language ?? DEFAULT_UI_LANGUAGE
  const rendered = renderTemplate(template, language)
  const info: ManagedErrorInfo = {
    code,
    title: rendered.title,
    message: rendered.message,
    unsignedGuidance: options.unsignedGuidance ?? rendered.steps !== undefined,
    at: options.at ?? Date.now(),
    template
  }
  if (rendered.steps && rendered.steps.length > 0) info.steps = rendered.steps
  if (rendered.detail !== undefined) info.detail = rendered.detail
  else if (options.detail !== undefined) info.detail = options.detail
  return info
}
