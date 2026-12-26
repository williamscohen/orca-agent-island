// Thin, read-only wrapper around the local `orca` CLI.
//
// The Agent Island worker uses the CLI for two things only:
//   * polling Orca Bot state (`bot list`, `bot item list`, `bot chats`) — read-only;
//   * click-to-jump helpers (`window focus main`, `bot chats open ... --focus`).
// It never sends mail, never edits items and never types into a terminal.
//
// Safety properties (mirrors the verified approach in orca-feishu-plugin):
//   * Commands run with an args array and `shell: false`; values are never
//     interpolated into a shell string (except the documented `.cmd` path).
//   * Resolution order: ORCA_CLI_COMMAND, the CLI bundled beside the running
//     packaged app (Windows: Orca.exe -> <app>/resources/bin/orca.exe; macOS:
//     Electron resourcesPath -> <resources>/bin/orca, then
//     <Orca.app>/Contents/Resources/bin/orca derived from execPath),
//     `where`/`which`, then the Windows install directory or the standard
//     macOS app, Homebrew and user-local paths.
//   * A `.cmd`/`.bat` launcher runs through `cmd.exe /d /s /c`, so every
//     argument goes through `quoteCmdArgument` first because cmd.exe expands
//     `%VAR%` even inside double quotes.
//   * A timeout (default 15 s) and an output cap (default 8 MiB) bound each call.
//   * Failures are classified into stable codes for the panel and tests.
import { execFile, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { posix as posixPath, win32 as winPath } from 'node:path'
import { t, type MessageKey, type MessageVars } from './i18n'
import { DEFAULT_UI_LANGUAGE, type UiLanguage } from './types'

export interface BotServerInfo {
  name: string
  /** Selector accepted by `--environment` (usually the paired server name). */
  on: string
}

export interface BotInfo {
  id: string
  name: string
  agent: string
  paused: boolean
  /** True when the bot is paired to a remote Orca server (`server` object). */
  remote: boolean
  /** Paired remote server details, present only for remote bots. */
  server?: BotServerInfo
  /** Forward-compatible avatar spec (`mascot:<ID>` or a short emoji), when present and valid. */
  avatar?: string | null
  /** Forward-compatible mascot background colour (`#rrggbb`), when present and valid. */
  avatarColor?: string | null
}

export const MAX_BOT_AVATAR_LENGTH = 256
export const MAX_BOT_AVATAR_COLOR_LENGTH = 16

export type BotItemStatus = 'planned' | 'in_progress' | 'waiting' | 'needs_you' | 'done' | 'canceled'

export interface OrcaCliItem {
  uid: string
  number: number
  owner: { botId?: string; name: string } | null
  title: string
  description: string | null
  status: BotItemStatus | 'unknown'
  rawStatus: string
  chat: { id: string; title?: string } | null
  question: string | null
  createdAt: number | null
  updatedAt: number
}

export interface PluginListEntry {
  pluginKey: string
  name: string
  isDev: boolean
  repository: string
  sourceReference: string
}

export interface BotChat {
  id: string
  title: string | null
  lastActivityAt: number | null
  lastAsked: string | null
  lastSaid: string | null
  home: boolean
  closed: boolean
}

export interface OrcaEnvironmentEndpoint {
  id: string
  kind: string
  label: string
  endpoint: string
}

export interface OrcaEnvironment {
  id: string
  name: string
  hostPlatform: string
  runtimeId: string
  endpoints: OrcaEnvironmentEndpoint[]
}

export interface OrcaRemoteAgent {
  paneKey: string
  address: string
  state: string
  agentType: string
  displayName: string | null
  conversationName: string | null
  taskTitle: string | null
  orcaSessionId: string | null
  /** Agent-level `updatedAt` from `worktree ps`, when the host provides it. */
  updatedAt?: number | null
  /** Agent-level `stateStartedAt` from `worktree ps`, when provided. */
  stateStartedAt?: number | null
  /** Folded `mainAgent.state` (preferred over the child `state` when present). */
  mainAgentState?: string | null
  /** Folded `mainAgent.stateStartedAt`, when provided. */
  mainAgentStateStartedAt?: number | null
  /** `mainAgent.outcome` (e.g. `failure`); used to map failed completions. */
  outcome?: string | null
  /** `activity.title` from `worktree ps` (e.g. task/conversation activity title). */
  activityTitle?: string | null
}

export interface OrcaRemoteWorktree {
  worktreeId: string
  displayName: string
  repo: string
  path: string
  branch: string | null
  status: string
  workspaceStatus: string
  sidebarStatus: string
  unread: boolean
  lastActivityAt: number | null
  liveTerminalCount: number
  environment: { id: string; name: string }
  agents: OrcaRemoteAgent[]
  /** Host workspace kind (e.g. `bot-home`). */
  workspaceKind?: string
  /** Bot name when this workspace belongs to a remote Orca Bot home folder. */
  bot?: string | null
  /** True only when `worktree ps` explicitly marks the workspace as a Bot home. */
  botHome?: boolean
  /** Bot ownership metadata, when supplied by the host. */
  botOwner?: { botId?: string } | null
}

export interface OrcaWindowClaim {
  kind: string
  hostId: string
  botId?: string
  homeWorkspaceKey?: string
}

export interface OrcaWindowWorkspace {
  hostId: string
  workspaceKey: string
}

export interface OrcaWindowInfo {
  windowKey: string
  kind: string
  title: string
  focused: boolean
  live: boolean
  claims: OrcaWindowClaim[]
  view: { activeWorkspace: OrcaWindowWorkspace | null }
}

export type CliErrorCode =
  | 'cli_not_found'
  | 'cli_timeout'
  | 'cli_failed'
  | 'cli_bad_output'
  | 'cli_output_too_large'
  | 'invalid_bot'
  | 'invalid_chat'
  | 'invalid_item'
  | 'invalid_environment'
  | 'invalid_window'

export const MAX_BOT_NAME_LENGTH = 256
export const MAX_WINDOW_KEY_LENGTH = 128

const CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

/**
 * Strict allowlist for `window focus <windowKey>`:
 *   * 1..128 characters from `A-Za-z0-9._:-`;
 *   * the first character must not be `-`.
 */
export function isValidWindowKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length > MAX_WINDOW_KEY_LENGTH) return false
  if (value.startsWith('-')) return false
  return /^[A-Za-z0-9._:-]+$/.test(value)
}

/**
 * Validates a Bot name passed to `orca open --new-window --bot <bot>`:
 * trimmed value must be non-empty, at most 256 characters, must not start
 * with `-`, and the value must not contain control characters.
 */
export function isValidBotName(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_BOT_NAME_LENGTH) return false
  if (trimmed.startsWith('-')) return false
  return !CONTROL_CHARS_PATTERN.test(value)
}

export const MAX_ENVIRONMENT_SELECTOR_LENGTH = 128

/**
 * Strictly validates an `--environment <selector>` value using an allowlist:
 *   * 1..128 characters from `A-Za-z0-9._:@+-`;
 *   * the first character must not be `-` (would be parsed as a CLI flag).
 * This rejects commas, semicolons, `=`, `!`, parentheses, quotes, whitespace,
 * path separators and all control characters (defense in depth for Windows
 * `.cmd` shim command lines).
 */
export function isValidEnvironmentSelector(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length > MAX_ENVIRONMENT_SELECTOR_LENGTH) return false
  if (value.startsWith('-')) return false
  return !/[^A-Za-z0-9._:@+-]/.test(value)
}

function assertEnvironmentSelector(environment: unknown): string | undefined {
  if (environment === undefined) return undefined
  if (!isValidEnvironmentSelector(environment)) {
    throw localizedError('invalid_environment', 'cli.error.invalidEnvironmentSelector')
  }
  return environment
}

export class OrcaCliError extends Error {
  constructor(
    readonly code: CliErrorCode | string,
    message: string,
    /** Optional localization template so UI language switches re-localize. */
    readonly i18nKey?: MessageKey,
    readonly i18nVars?: MessageVars
  ) {
    super(message)
    this.name = 'OrcaCliError'
  }
}

function localizedError(
  code: CliErrorCode | string,
  key: MessageKey,
  vars?: MessageVars
): OrcaCliError {
  return new OrcaCliError(code, t('zh-CN', key, vars), key, vars)
}

/** Localizes a CLI/tracker error without losing raw diagnostics from arbitrary
 *  errors (e.g. OS stderr or test fakes). */
export function localizeCliError(
  error: unknown,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): { code: string; message: string } {
  if (error instanceof OrcaCliError) {
    return {
      code: error.code,
      message: error.i18nKey ? t(language, error.i18nKey, error.i18nVars) : error.message
    }
  }
  if (error && typeof error === 'object') {
    const record = error as { code?: unknown; message?: unknown }
    const code = typeof record.code === 'string' ? record.code : ''
    if (typeof record.message === 'string' && record.message) {
      return { code, message: record.message }
    }
  }
  return { code: '', message: String(error ?? t(language, 'panel.unknownError')) }
}

/** Formats a CLI/tracker error as `code: message` (or raw message when no code). */
export function formatCliError(
  error: unknown,
  language: UiLanguage = DEFAULT_UI_LANGUAGE
): string {
  const localized = localizeCliError(error, language)
  return localized.code ? `${localized.code}: ${localized.message}` : localized.message
}

export type CommandKind = 'exe' | 'cmd' | 'js'

export interface ResolvedCommand {
  command: string
  kind: CommandKind
}

export interface ResolveOptions {
  env?: Record<string, string | undefined>
  platform?: NodeJS.Platform
  which?: (name: string) => string | null
  exists?: (path: string) => boolean
  /** The executable running this process; defaults to process.execPath. */
  execPath?: string
  /** Electron's `process.resourcesPath` (injectable; `null` skips probing). */
  resourcesPath?: string | null
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase()
}

/** The CLI shipped beside a packaged Windows app: `<app>\resources\bin\orca.exe`. */
function bundledCliBesideApp(execPath: string, exists: (path: string) => boolean): string | null {
  if (winPath.basename(execPath).toLowerCase() !== 'orca.exe') return null
  const candidate = winPath.join(winPath.dirname(execPath), 'resources', 'bin', 'orca.exe')
  return exists(candidate) ? candidate : null
}

/**
 * The CLI shipped inside a packaged macOS Electron app:
 * `<resources>/bin/orca`. Electron exposes `<app>/Contents/Resources` as
 * `process.resourcesPath`; helper processes reach the main bundle only through
 * `execPath`, so both probes are tried in order. `resourcesPath` is trimmed and
 * must be absolute (inner spaces are preserved); blank or relative values are
 * ignored, matching the `HOME` guard for macOS fallbacks.
 */
function bundledCliBesideMacApp(
  resourcesPath: unknown,
  execPath: string,
  exists: (path: string) => boolean
): string | null {
  if (typeof resourcesPath === 'string') {
    const trimmedResourcesPath = resourcesPath.trim()
    if (trimmedResourcesPath.length > 0 && posixPath.isAbsolute(trimmedResourcesPath)) {
      const candidate = posixPath.join(trimmedResourcesPath, 'bin', 'orca')
      if (exists(candidate)) return candidate
    }
  }
  const match = execPath.match(/^(.+?\.app)\/Contents(?:\/|$)/)
  if (!match) return null
  const candidate = posixPath.join(match[1], 'Contents', 'Resources', 'bin', 'orca')
  return exists(candidate) ? candidate : null
}

/**
 * Maps the desktop app executable to the real CLI when they share an app root.
 * A worker inherits ELECTRON_RUN_AS_NODE=1, so `Orca.exe bot list` would make
 * Electron treat `bot` as a script path instead of running the CLI.
 */
function cliFromWindowsCandidate(candidate: string, exists: (path: string) => boolean): string {
  if (winPath.basename(candidate).toLowerCase() !== 'orca.exe') return candidate
  if (normalizePath(candidate).endsWith('/resources/bin/orca.exe')) return candidate
  const bundled = winPath.join(winPath.dirname(candidate), 'resources', 'bin', 'orca.exe')
  return exists(bundled) ? bundled : candidate
}

function defaultWhich(name: string): string | null {
  const finder = process.platform === 'win32' ? 'where' : 'which'
  const result = spawnSync(finder, [name], {
    encoding: 'utf8',
    timeout: 3000,
    windowsHide: true
  })
  if (result.status !== 0 || !result.stdout) return null
  const first = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  return first ?? null
}

function describeCommand(command: string, platform: NodeJS.Platform): ResolvedCommand {
  const lower = command.toLowerCase()
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return { command, kind: 'js' }
  }
  if (platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'))) {
    return { command, kind: 'cmd' }
  }
  return { command, kind: 'exe' }
}

export function resolveOrcaCommand(options: ResolveOptions = {}): ResolvedCommand {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const which = options.which ?? defaultWhich
  const exists = options.exists ?? existsSync
  const execPath = options.execPath ?? process.execPath
  const runtimeResourcesPath = (process as NodeJS.Process & { resourcesPath?: unknown })
    .resourcesPath
  const resourcesPath =
    options.resourcesPath !== undefined ? options.resourcesPath : runtimeResourcesPath

  const fromEnv = (env.ORCA_CLI_COMMAND ?? '').trim()
  if (fromEnv) return describeCommand(fromEnv, platform)

  if (platform === 'win32') {
    const bundled = bundledCliBesideApp(execPath, exists)
    if (bundled) return { command: bundled, kind: 'exe' }
  } else if (platform === 'darwin') {
    const bundled = bundledCliBesideMacApp(resourcesPath, execPath, exists)
    if (bundled) return { command: bundled, kind: 'exe' }
  }

  const names =
    platform === 'win32'
      ? ['orca.exe', 'orca.cmd', 'orca']
      : platform === 'linux'
        ? ['orca-ide', 'orca']
        : ['orca']
  for (const name of names) {
    const found = which(name)
    if (found) {
      const command = platform === 'win32' ? cliFromWindowsCandidate(found, exists) : found
      return describeCommand(command, platform)
    }
  }

  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA ?? ''
    const fallback = localAppData
      ? winPath.join(localAppData, 'Programs', 'orca', 'resources', 'bin', 'orca.exe')
      : ''
    if (fallback && exists(fallback)) return { command: fallback, kind: 'exe' }
  } else if (platform === 'darwin') {
    // GUI apps launched from Finder/Dock inherit a minimal PATH
    // (/usr/bin:/bin:/usr/sbin:/sbin), so probe the standard install spots.
    const home = (env.HOME ?? '').trim()
    const homeIsAbsolute = home.length > 0 && posixPath.isAbsolute(home)
    const fallbacks = [
      '/Applications/Orca.app/Contents/Resources/bin/orca',
      ...(homeIsAbsolute
        ? [posixPath.join(home, 'Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca')]
        : []),
      '/opt/homebrew/bin/orca',
      '/usr/local/bin/orca',
      ...(homeIsAbsolute ? [posixPath.join(home, '.local', 'bin', 'orca')] : [])
    ]
    for (const fallback of fallbacks) {
      if (exists(fallback)) return { command: fallback, kind: 'exe' }
    }
  }

  throw localizedError('cli_not_found', 'cli.error.notFound')
}

/**
 * Removes ANSI codes and control characters, collapses whitespace to one line,
 * and caps the length shown in the panel or the plugin log.
 */
export function sanitizeCliText(input: unknown, maxLength = 300): string {
  const text = typeof input === 'string' ? input : input == null ? '' : String(input)
  const cleaned = text
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength)}…` : cleaned
}

/** Characters that force double quoting on a `cmd.exe /c` command line. */
const CMD_QUOTE_TRIGGER = /[\s"&|<>^,;=!()]/

/**
 * Neutralizes and quotes one dynamic value for a `cmd.exe /d /s /c` line.
 * NUL/CR/LF are dropped because cmd cannot carry them. A token needing no
 * quoting escapes every `%` as `^%` (cmd consumes the caret). Inside double
 * quotes `^` is not an escape and `%VAR%` still expands, so quoted tokens drop
 * `%` entirely; `"` is doubled and trailing backslashes are doubled so the
 * closing quote is not swallowed.
 */
export function quoteCmdArgument(value: string): string {
  const cleaned = value.replace(/[\u0000\r\n]/g, '')
  if (!CMD_QUOTE_TRIGGER.test(cleaned)) return cleaned.replace(/%/g, '^%')
  const escaped = cleaned.replace(/%/g, '').replace(/"/g, '""')
  const trailing = escaped.match(/\\+$/)?.[0].length ?? 0
  return `"${escaped}${'\\'.repeat(trailing)}"`
}

/** Builds the single line passed to `cmd.exe /d /s /c` for a `.cmd`/`.bat`
 *  launcher. Every token is quoted by `quoteCmdArgument`; the whole line is
 *  wrapped in the outer pair that `/s` strips. Pure, so it is unit-testable. */
export function buildCmdCommandLine(command: string, args: readonly string[]): string {
  const line = [command, ...args].map(quoteCmdArgument).join(' ')
  return `"${line}"`
}

interface Envelope {
  ok?: boolean
  result?: unknown
  error?: { code?: unknown; message?: unknown }
}

function parseEnvelope(stdout: string): Envelope | null {
  const text = stdout.replace(/^\uFEFF/, '').trim()
  if (!text) return null
  const candidates = [text]
  const brace = text.indexOf('{')
  if (brace > 0) candidates.push(text.slice(brace))
  for (const candidate of candidates) {
    if (!candidate.startsWith('{')) continue
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (parsed && typeof parsed === 'object' && typeof (parsed as Envelope).ok === 'boolean') {
        return parsed as Envelope
      }
    } catch {
      // Try the next candidate.
    }
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Cleans an optional forward-compatible `bot list` string field. Malformed
 *  values (non-string, empty, over-long, control characters) are ignored so a
 *  bad optional field never drops the whole Bot row. */
function optionalBotField(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLength) return undefined
  return trimmed
}

/** Normalizes one `orca bot list --json` entry. Returns null for unusable rows. */
export function toBot(raw: unknown): BotInfo | null {
  if (!isRecord(raw)) return null
  const name = asString(raw.name).trim()
  if (!name) return null
  const server = isRecord(raw.server)
    ? {
        name: textField(raw.server.name, 160) || textField(raw.server.on, 160),
        on: textField(raw.server.on, 160) || textField(raw.server.name, 160)
      }
    : null
  const avatar = optionalBotField(raw.avatar, MAX_BOT_AVATAR_LENGTH)
  const avatarColor = optionalBotField(raw.avatarColor, MAX_BOT_AVATAR_COLOR_LENGTH)
  return {
    id: asString(raw.id),
    name,
    agent: asString(raw.agent),
    paused: raw.paused === true,
    remote: isRecord(raw.server),
    ...(server && (server.name || server.on) ? { server } : {}),
    ...(avatar !== undefined ? { avatar } : {}),
    ...(avatarColor !== undefined ? { avatarColor } : {})
  }
}

export function normalizeItemStatus(raw: unknown): BotItemStatus | 'unknown' {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/-/g, '_') : ''
  switch (value) {
    case 'planned':
      return 'planned'
    case 'in_progress':
    case 'working':
      return 'in_progress'
    case 'waiting':
      return 'waiting'
    case 'needs_you':
      return 'needs_you'
    case 'done':
      return 'done'
    case 'canceled':
    case 'cancelled':
      return 'canceled'
    default:
      return 'unknown'
  }
}

export function isNeedsYou(item: Pick<OrcaCliItem, 'status' | 'rawStatus'>): boolean {
  return normalizeItemStatus(item.rawStatus || item.status) === 'needs_you'
}

function toItem(raw: unknown): OrcaCliItem | null {
  if (!isRecord(raw)) return null
  const number = asNullableNumber(raw.number)
  if (number === null || !Number.isInteger(number) || number <= 0) return null
  const owner = isRecord(raw.owner)
    ? {
        ...(typeof raw.owner.botId === 'string' && raw.owner.botId
          ? { botId: raw.owner.botId }
          : {}),
        name: asString(raw.owner.name)
      }
    : null
  const chat = isRecord(raw.chat) && typeof raw.chat.id === 'string' && raw.chat.id
    ? {
        id: raw.chat.id,
        ...(typeof raw.chat.title === 'string' && raw.chat.title ? { title: raw.chat.title } : {})
      }
    : null
  const rawStatus = asString(raw.status)
  return {
    uid: asString(raw.uid),
    number,
    owner,
    title: asString(raw.title),
    description: typeof raw.description === 'string' ? raw.description : null,
    status: normalizeItemStatus(rawStatus),
    rawStatus,
    chat,
    question: typeof raw.question === 'string' ? raw.question : null,
    createdAt: asNullableNumber(raw.createdAt),
    updatedAt: asNullableNumber(raw.updatedAt) ?? 0
  }
}

function toChat(raw: unknown): BotChat | null {
  if (!isRecord(raw)) return null
  const id = asString(raw.id)
  if (!id) return null
  return {
    id,
    title: typeof raw.title === 'string' ? raw.title : null,
    lastActivityAt: asNullableNumber(raw.lastActivityAt),
    lastAsked: typeof raw.lastAsked === 'string' ? raw.lastAsked : null,
    lastSaid: typeof raw.lastSaid === 'string' ? raw.lastSaid : null,
    home: raw.home === true,
    closed: raw.closed === true
  }
}

function optionalText(value: unknown, max = 512): string | null {
  if (typeof value !== 'string') return null
  const cleaned = sanitizeCliText(value, max)
  return cleaned ? cleaned : null
}

function textField(value: unknown, max = 512): string {
  return sanitizeCliText(value, max)
}

function toEnvironment(raw: unknown): OrcaEnvironment | null {
  if (!isRecord(raw)) return null
  const id = textField(raw.id, 200)
  const name = textField(raw.name, 200)
  if (!id && !name) return null
  const endpoints = Array.isArray(raw.endpoints)
    ? raw.endpoints.flatMap((entry) => {
        if (!isRecord(entry)) return []
        const endpoint = textField(entry.endpoint, 512)
        if (!endpoint) return []
        return [
          {
            id: textField(entry.id, 200),
            kind: textField(entry.kind, 64),
            label: textField(entry.label, 120),
            endpoint
          }
        ]
      })
    : []
  return {
    id,
    name: name || id,
    hostPlatform: textField(raw.hostPlatform, 64),
    runtimeId: textField(raw.runtimeId, 200),
    endpoints
  }
}

function toRemoteAgent(raw: unknown): OrcaRemoteAgent | null {
  if (!isRecord(raw)) return null
  const paneKey = textField(raw.paneKey, 512)
  const address = textField(raw.address, 512)
  if (!paneKey && !address) return null
  const mainAgent = isRecord(raw.mainAgent) ? raw.mainAgent : null
  const outcome = mainAgent ? optionalText(mainAgent.outcome, 64) : null
  const updatedAt = asNullableNumber(raw.updatedAt)
  const stateStartedAt = asNullableNumber(raw.stateStartedAt)
  const mainAgentState = mainAgent ? optionalText(mainAgent.state, 64) : null
  const mainAgentStateStartedAt = mainAgent ? asNullableNumber(mainAgent.stateStartedAt) : null
  const activityTitle = isRecord(raw.activity) ? optionalText(raw.activity.title, 300) : null
  return {
    paneKey,
    address,
    state: textField(raw.state, 64),
    agentType: textField(raw.agentType, 128),
    displayName: optionalText(raw.displayName, 300),
    conversationName: optionalText(raw.conversationName, 300),
    taskTitle: optionalText(raw.taskTitle, 300),
    orcaSessionId: optionalText(raw.orcaSessionId, 256),
    ...(updatedAt !== null ? { updatedAt } : {}),
    ...(stateStartedAt !== null ? { stateStartedAt } : {}),
    ...(mainAgentState ? { mainAgentState } : {}),
    ...(mainAgentStateStartedAt !== null ? { mainAgentStateStartedAt } : {}),
    ...(outcome ? { outcome } : {}),
    ...(activityTitle ? { activityTitle } : {})
  }
}

function toRemoteBotOwner(raw: unknown): { botId: string } | null {
  if (!isRecord(raw)) return null
  const botId = optionalText(raw.botId, 200)
  return botId ? { botId } : null
}

function toRemoteWorktree(raw: unknown): OrcaRemoteWorktree | null {
  if (!isRecord(raw)) return null
  const worktreeId = textField(raw.worktreeId, 512) || textField(raw.id, 512)
  if (!worktreeId) return null
  const rawEnvironment = isRecord(raw.environment) ? raw.environment : null
  const environmentId = rawEnvironment ? textField(rawEnvironment.id, 200) : ''
  const environmentName = rawEnvironment ? textField(rawEnvironment.name, 200) : ''
  const lastActivityAt = asNullableNumber(raw.lastActivityAt)
  const liveTerminalCountRaw = asNullableNumber(raw.liveTerminalCount)
  const liveTerminalCount =
    liveTerminalCountRaw !== null && liveTerminalCountRaw >= 0
      ? Math.trunc(liveTerminalCountRaw)
      : 0
  const displayName = textField(raw.displayName, 300)
  const repo = textField(raw.repo, 300)
  return {
    worktreeId,
    displayName: displayName || repo || worktreeId.slice(0, 300),
    repo,
    path: textField(raw.path, 1024),
    branch: optionalText(raw.branch, 300),
    status: textField(raw.status, 64),
    workspaceStatus: textField(raw.workspaceStatus, 64),
    sidebarStatus: textField(raw.sidebarStatus, 64),
    unread: raw.unread === true,
    lastActivityAt,
    liveTerminalCount,
    environment: { id: environmentId, name: environmentName },
    agents: Array.isArray(raw.agents)
      ? raw.agents.flatMap((entry) => {
          const agent = toRemoteAgent(entry)
          return agent ? [agent] : []
        })
      : [],
    workspaceKind: typeof raw.workspaceKind === 'string' ? textField(raw.workspaceKind, 64) : '',
    bot: optionalText(raw.bot, 300),
    botHome: raw.botHome === true,
    botOwner: toRemoteBotOwner(raw.botOwner)
  }
}

function toWindowClaim(raw: unknown): OrcaWindowClaim | null {
  if (!isRecord(raw)) return null
  const botId = optionalText(raw.botId, 200)
  const homeWorkspaceKey = optionalText(raw.homeWorkspaceKey, 500)
  return {
    kind: textField(raw.kind, 64),
    hostId: textField(raw.hostId, 200),
    ...(botId ? { botId } : {}),
    ...(homeWorkspaceKey ? { homeWorkspaceKey } : {})
  }
}

function toWindowActiveWorkspace(raw: unknown): OrcaWindowWorkspace | null {
  if (!isRecord(raw)) return null
  const hostId = textField(raw.hostId, 200)
  const workspaceKey = textField(raw.workspaceKey, 500)
  if (!hostId || !workspaceKey) return null
  return { hostId, workspaceKey }
}

function toWindow(raw: unknown): OrcaWindowInfo | null {
  if (!isRecord(raw)) return null
  const windowKey = typeof raw.windowKey === 'string' ? raw.windowKey : ''
  if (!isValidWindowKey(windowKey)) return null
  const view = isRecord(raw.view) ? raw.view : null
  const claims = Array.isArray(raw.claims)
    ? raw.claims.flatMap((entry) => {
        const claim = toWindowClaim(entry)
        return claim ? [claim] : []
      })
    : []
  return {
    windowKey,
    kind: textField(raw.kind, 64),
    title: textField(raw.title, 300),
    focused: raw.focused === true,
    live: raw.live !== false,
    claims,
    view: { activeWorkspace: view ? toWindowActiveWorkspace(view.activeWorkspace) : null }
  }
}

export interface ListItemsOptions {
  status?: string
  limit?: number
  all?: boolean
  /** Paired Remote Orca Server selector (`--environment`). */
  environment?: string
}

export interface ExecResult {
  stdout: string
  stderr: string
  code: number
}

export type ExecImpl = (file: string, args: string[], options: ExecFileOptions) => Promise<ExecResult>

export interface ExecFileOptions {
  encoding: 'utf8'
  timeout: number
  maxBuffer: number
  windowsHide: boolean
  shell: false
  windowsVerbatimArguments: boolean
  env: NodeJS.ProcessEnv
}

export interface OrcaCliOptions {
  command?: string | ResolvedCommand
  env?: Record<string, string | undefined>
  platform?: NodeJS.Platform
  timeoutMs?: number
  maxBuffer?: number
  /** Test seam; defaults to node:child_process.execFile. */
  exec?: ExecImpl
  /** Resolution overrides (tests). */
  which?: (name: string) => string | null
  exists?: (path: string) => boolean
  execPath?: string
  resourcesPath?: string | null
}

/** Maps any exec rejection (including from a test seam) to a classified CLI error. */
export function classifyExecError(error: unknown): OrcaCliError {
  if (error instanceof OrcaCliError) return error
  const failure = (error ?? {}) as {
    code?: unknown
    killed?: unknown
    signal?: unknown
    message?: unknown
    stderr?: unknown
  }
  if (failure.code === 'ENOENT') return localizedError('cli_not_found', 'cli.error.notFoundLaunch')
  if (failure.killed === true || failure.signal === 'SIGTERM') {
    return localizedError('cli_timeout', 'cli.error.timeout')
  }
  if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return localizedError('cli_output_too_large', 'cli.error.outputTooLarge')
  }
  const message =
    sanitizeCliText(failure.stderr) ||
    sanitizeCliText(failure.message) ||
    sanitizeCliText(error instanceof Error ? error.message : error)
  return message ? new OrcaCliError('cli_failed', message) : localizedError('cli_failed', 'cli.error.failed')
}

function defaultExec(file: string, args: string[], options: ExecFileOptions): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      if (error) {
        const failure = error as NodeJS.ErrnoException & {
          killed?: boolean
          signal?: string
          code?: number | string
        }
        if (failure.code === 'ENOENT') {
          reject(localizedError('cli_not_found', 'cli.error.notFoundLaunch'))
          return
        }
        if (failure.killed || failure.signal === 'SIGTERM') {
          reject(localizedError('cli_timeout', 'cli.error.timeout'))
          return
        }
        if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          reject(localizedError('cli_output_too_large', 'cli.error.outputTooLarge'))
          return
        }
        if (typeof failure.code === 'string') {
          const detail = sanitizeCliText(stderr) || sanitizeCliText(failure.message)
          reject(detail ? new OrcaCliError('cli_failed', detail) : localizedError('cli_failed', 'cli.error.failed'))
          return
        }
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          code: typeof failure.code === 'number' ? failure.code : 1
        })
        return
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code: 0 })
    })
  })
}

export class OrcaCli {
  private readonly resolved: ResolvedCommand
  private readonly env: Record<string, string | undefined>
  private readonly platform: NodeJS.Platform
  private readonly timeoutMs: number
  private readonly maxBuffer: number
  private readonly execImpl: ExecImpl

  constructor(options: OrcaCliOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.resolved =
      typeof options.command === 'object'
        ? options.command
        : options.command
          ? describeCommand(options.command, this.platform)
          : resolveOrcaCommand({
              env: options.env,
              platform: this.platform,
              which: options.which,
              exists: options.exists,
              execPath: options.execPath,
              resourcesPath: options.resourcesPath
            })
    this.env = options.env ?? process.env
    this.timeoutMs = options.timeoutMs ?? 15_000
    this.maxBuffer = options.maxBuffer ?? 8 * 1024 * 1024
    this.execImpl = options.exec ?? defaultExec
  }

  get command(): ResolvedCommand {
    return this.resolved
  }

  /** Lists the bots this Orca exposes (`orca bot list --json`). */
  async listBots(): Promise<BotInfo[]> {
    const result = await this.call(['bot', 'list', '--json'])
    if (!isRecord(result) || !Array.isArray(result.bots)) {
      throw localizedError('cli_bad_output', 'cli.error.badOutput.bots')
    }
    return result.bots.flatMap((raw) => {
      const bot = toBot(raw)
      return bot ? [bot] : []
    })
  }

  /** Lists one bot's open items (`orca bot item list --bot <name> --json`). */
  async listItems(bot: string, options: ListItemsOptions = {}): Promise<OrcaCliItem[]> {
    if (!bot.trim()) throw localizedError('invalid_bot', 'cli.error.invalidBot')
    const environment = assertEnvironmentSelector(options.environment)
    const args = ['bot', 'item', 'list']
    if (environment) args.push('--environment', environment)
    args.push('--bot', bot.trim())
    const status = typeof options.status === 'string' ? options.status.trim() : ''
    if (status) args.push('--status', status)
    if (options.all === true) args.push('--all')
    const limit =
      typeof options.limit === 'number' && Number.isFinite(options.limit)
        ? Math.min(100, Math.max(1, Math.trunc(options.limit)))
        : 50
    args.push('--limit', String(limit), '--json')
    const result = await this.call(args)
    if (!isRecord(result) || !Array.isArray(result.items)) {
      throw localizedError('cli_bad_output', 'cli.error.badOutput.items')
    }
    return result.items.flatMap((raw) => {
      const item = toItem(raw)
      return item ? [item] : []
    })
  }

  /** Lists a bot's chats (`orca bot chats [--environment <selector>] --bot <name> --json`). */
  async listChats(bot: string, options: { all?: boolean; environment?: string } = {}): Promise<BotChat[]> {
    if (!bot.trim()) throw localizedError('invalid_bot', 'cli.error.invalidBot')
    const environment = assertEnvironmentSelector(options.environment)
    const args = ['bot', 'chats']
    if (environment) args.push('--environment', environment)
    args.push('--bot', bot.trim())
    if (options.all === true) args.push('--all')
    args.push('--json')
    const result = await this.call(args)
    if (!isRecord(result) || !Array.isArray(result.chats)) {
      throw localizedError('cli_bad_output', 'cli.error.badOutput.chats')
    }
    return result.chats.flatMap((raw) => {
      const chat = toChat(raw)
      return chat ? [chat] : []
    })
  }

  /** Lists installed/dev plugins so the worker can find its own key (`orca plugin list --json`). */
  async listPlugins(): Promise<PluginListEntry[]> {
    const result = await this.call(['plugin', 'list', '--json'])
    if (!isRecord(result) || !Array.isArray(result.plugins)) {
      throw localizedError('cli_bad_output', 'cli.error.badOutput.plugins')
    }
    return result.plugins.flatMap((raw) => {
      if (!isRecord(raw)) return []
      const pluginKey = asString(raw.pluginKey).trim()
      if (!pluginKey) return []
      return [
        {
          pluginKey,
          name: asString(raw.name),
          isDev: raw.isDev === true,
          repository: asString(raw.repository),
          sourceReference:
            isRecord(raw.source) && typeof raw.source.reference === 'string'
              ? raw.source.reference
              : ''
        }
      ]
    })
  }

  /** Shows a plugin's panel in Orca's right sidebar (`orca plugin open <key> --panel <id>`). */
  async openPanel(pluginKey: string, panelId?: string): Promise<void> {
    const key = pluginKey.trim()
    if (!key) throw localizedError('invalid_plugin', 'cli.error.invalidPlugin')
    const args = ['plugin', 'open', key]
    if (panelId && panelId.trim()) args.push('--panel', panelId.trim())
    args.push('--json')
    await this.call(args)
  }

  /** Restores or raises Orca's main window. */
  async focusMainWindow(): Promise<void> {
    return this.focusWindow('main')
  }

  /** Lists live desktop windows, their claims and active workspaces. */
  async listWindows(): Promise<OrcaWindowInfo[]> {
    const result = await this.call(['window', 'list', '--json'])
    if (!isRecord(result) || !Array.isArray(result.windows)) {
      throw localizedError('cli_bad_output', 'cli.error.badOutput.windows')
    }
    return result.windows.flatMap((raw) => {
      const window = toWindow(raw)
      return window ? [window] : []
    })
  }

  /** Focuses one desktop window after strict allowlist validation. */
  async focusWindow(windowKey: string): Promise<void> {
    if (!isValidWindowKey(windowKey)) {
      throw localizedError('invalid_window', 'cli.error.invalidWindowKey')
    }
    await this.call(['window', 'focus', windowKey, '--json'])
  }

  /** Opens a local desktop window for a Bot (`orca open --new-window --bot`). */
  async openBotWindow(bot: string, host?: string): Promise<void> {
    if (!isValidBotName(bot)) {
      throw localizedError('invalid_bot', 'cli.error.invalidBotName')
    }
    let hostArg: string | undefined
    if (host !== undefined && host !== '') {
      if (!isValidEnvironmentSelector(host)) {
        throw localizedError('invalid_environment', 'cli.error.invalidEnvironmentSelector')
      }
      hostArg = host
    }
    const args = ['open', '--new-window', '--bot', bot.trim()]
    if (hostArg) args.push('--host', hostArg)
    args.push('--json')
    await this.call(args)
  }

  /** Opens a bot chat tab and focuses it (local or paired remote server). */
  async openBotChat(chatId: string, bot: string, environment?: string): Promise<void> {
    const normalizedChatId = chatId.trim()
    if (!normalizedChatId) throw localizedError('invalid_chat', 'cli.error.invalidChat')
    if (normalizedChatId.startsWith('-')) {
      throw localizedError('invalid_chat', 'cli.error.invalidChatLeadingDash')
    }
    if (!bot.trim()) throw localizedError('invalid_bot', 'cli.error.invalidBot')
    const selector = assertEnvironmentSelector(environment)
    const args = ['bot', 'chats', 'open', normalizedChatId, '--bot', bot.trim()]
    if (selector) args.push('--environment', selector)
    args.push('--focus', '--json')
    await this.call(args)
  }

  /** Lists paired Remote Orca Servers (`orca environment list --json`). */
  async listEnvironments(): Promise<OrcaEnvironment[]> {
    const result = await this.call(['environment', 'list', '--json'])
    if (!isRecord(result) || !Array.isArray(result.environments)) {
      throw localizedError('cli_bad_output', 'cli.error.badOutput.environments')
    }
    return result.environments.flatMap((raw) => {
      const environment = toEnvironment(raw)
      return environment ? [environment] : []
    })
  }

  /** Lists a remote server's worktrees and agents (`orca worktree ps --environment <selector> --json`). */
  async listWorktreePs(environment: string): Promise<OrcaRemoteWorktree[]> {
    const selector = assertEnvironmentSelector(environment)
    if (!selector) throw localizedError('invalid_environment', 'cli.error.invalidEnvironment')
    const result = await this.call(['worktree', 'ps', '--environment', selector, '--json'])
    if (!isRecord(result) || !Array.isArray(result.worktrees)) {
      throw localizedError('cli_bad_output', 'cli.error.badOutput.worktrees')
    }
    return result.worktrees.flatMap((raw) => {
      const worktree = toRemoteWorktree(raw)
      return worktree ? [worktree] : []
    })
  }

  private async call(args: string[]): Promise<unknown> {
    let result: ExecResult
    try {
      result = await this.exec(args)
    } catch (error) {
      throw classifyExecError(error)
    }
    const envelope = parseEnvelope(result.stdout)
    if (envelope?.ok === true) return envelope.result ?? null
    if (envelope?.ok === false) {
      const code = sanitizeCliText(envelope.error?.code, 128) || 'cli_error'
      const raw = sanitizeCliText(envelope.error?.message)
      if (raw) throw new OrcaCliError(code, raw)
      throw localizedError(code, 'cli.error.exitCode', { code: result.code })
    }
    if (result.code !== 0) {
      const detail = sanitizeCliText(result.stderr) || sanitizeCliText(result.stdout)
      if (detail) throw new OrcaCliError('cli_failed', detail)
      throw localizedError('cli_failed', 'cli.error.exitCode', { code: result.code })
    }
    throw localizedError('cli_bad_output', 'cli.error.badOutput.generic')
  }

  private exec(args: string[]): Promise<ExecResult> {
    let file: string
    let finalArgs: string[]
    let windowsVerbatimArguments = false

    if (this.resolved.kind === 'js') {
      file = process.execPath
      finalArgs = [this.resolved.command, ...args]
    } else if (this.resolved.kind === 'cmd' && this.platform === 'win32') {
      file = this.env.ComSpec || process.env.ComSpec || 'cmd.exe'
      finalArgs = ['/d', '/s', '/c', buildCmdCommandLine(this.resolved.command, args)]
      windowsVerbatimArguments = true
    } else {
      file = this.resolved.command
      finalArgs = args
    }

    const options: ExecFileOptions = {
      encoding: 'utf8',
      timeout: this.timeoutMs,
      maxBuffer: this.maxBuffer,
      windowsHide: true,
      shell: false,
      windowsVerbatimArguments,
      env: this.env as NodeJS.ProcessEnv
    }
    return this.execImpl(file, finalArgs, options)
  }
}

export function createOrcaCli(options: OrcaCliOptions = {}): OrcaCli {
  return new OrcaCli(options)
}
