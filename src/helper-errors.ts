// Pure classification of helper launch/download failures and the unsigned
// binary guidance shown in the panel. No I/O, no timers, easy to unit test.
import type { HelperErrorInfo, HelperPlatform } from './types'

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

export interface ClassifiedFailure {
  code: HelperErrorCode
  title: string
  message: string
  unsignedGuidance: boolean
  steps?: string[]
  detail?: string
}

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

/** Three-step instructions shown when an unsigned binary is blocked by macOS
 *  Gatekeeper or Windows SmartScreen/Defender. */
export function unsignedGuidanceSteps(platform: string, binaryPath?: string): string[] {
  const target = binaryPath ? `“${binaryPath}”` : 'Helper 可执行文件'
  if (isMac(platform)) {
    const quoted = binaryPath ? `"${binaryPath}"` : '"~/Library/Application Support/orca-agent-island/bin/<ver>/orca-agent-island-helper-darwin-arm64"'
    return [
      '打开「系统设置」→「隐私与安全性」，在「安全性」底部找到被阻止的 orca-agent-island-helper，点击「仍要打开」。',
      `若仍被拦截，打开「终端」执行：xattr -dr com.apple.quarantine ${quoted}（清除下载隔离标记）。`,
      `回到 Agent Island 控制台点击「重新检测 / 启动 Helper」，确认 ${target} 可以启动。`
    ]
  }
  const dir = binaryPath ? binaryPath.replace(/[\\/][^\\/]+$/, '') : '%LOCALAPPDATA%\\orca-agent-island\\bin\\<ver>'
  return [
    '打开「Windows 安全中心」→「病毒和威胁防护」→「保护历史记录」，找到被拦截的 orca-agent-island-helper，选择「允许在设备上」。',
    `若出现「Windows 已保护你的电脑」(SmartScreen)，点击「更多信息」→「仍要运行」；信任本插件时也可在管理员 PowerShell 执行：Add-MpPreference -ExclusionPath "${dir}"。`,
    `回到 Agent Island 控制台点击「重新检测 / 启动 Helper」，确认 ${target} 可以启动。`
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

/**
 * Classifies why spawning or running the helper failed.
 *
 * Gatekeeper usually kills an unsigned macOS binary with SIGKILL (exit 137,
 * "killed: 9"); Windows shows SmartScreen/Defender/access-denied messages or
 * returns EACCES/EPERM. Recognized cases set `unsignedGuidance` so the panel
 * shows the three-step allow guide.
 */
export function classifyLaunchFailure(input: LaunchFailureInput): ClassifiedFailure {
  const platform = String(input.platform)
  const detail = input.detail ?? [input.stderr, input.stdout].filter(Boolean).join('\n')

  if (input.spawnError) {
    const code = typeof input.spawnError.code === 'string' ? input.spawnError.code : ''
    const message = input.spawnError.message ?? ''
    if (code === 'ENOENT') {
      if (input.reason === 'custom_path' || input.detail === 'custom_path') {
        return customPathMissing(input.binaryPath)
      }
      return {
        code: 'binary_missing',
        title: '找不到 Helper 可执行文件',
        message: 'Helper 文件不存在，可能尚未下载或已被清理。请重新下载并启用悬浮岛。',
        unsignedGuidance: false,
        ...(input.binaryPath ? { detail: `路径：${input.binaryPath}` } : {})
      }
    }
    if (code === 'EACCES' || code === 'EPERM') {
      if (isMac(platform)) {
        return {
          code: 'macos_not_executable',
          title: 'Helper 没有执行权限',
          message: '当前用户无法执行该 Helper 文件，请检查文件权限后重试。',
          unsignedGuidance: false,
          steps: [
            `打开「终端」执行：chmod +x "${input.binaryPath ?? 'Helper 路径'}"。`,
            '回到 Agent Island 控制台点击「重新检测 / 启动 Helper」。'
          ],
          detail: clip(message) || code
        }
      }
      return windowsBlocked('windows_access_denied', input.binaryPath, clip(message) || code)
    }
    return {
      code: 'spawn_failed',
      title: '无法启动 Helper 进程',
      message: `启动 Helper 时出错：${clip(message) || code || '未知错误'}`,
      unsignedGuidance: false,
      detail: clip(message) || code || undefined
    }
  }

  if (input.reason === 'timeout_ready') {
    return {
      code: 'ready_timeout',
      title: 'Helper 启动超时',
      message: 'Helper 已启动，但在限定时间内没有发送 ready 握手。请点击「重新检测 / 启动 Helper」。',
      unsignedGuidance: false,
      detail: detail ? clip(detail) : undefined
    }
  }

  if (input.reason === 'binary_missing') {
    return {
      code: 'binary_missing',
      title: '找不到 Helper 可执行文件',
      message: 'Helper 文件不存在，可能尚未下载或已被清理。请重新下载并启用悬浮岛。',
      unsignedGuidance: false,
      detail: input.binaryPath ? `路径：${input.binaryPath}` : undefined
    }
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
      return {
        code: 'macos_gatekeeper_killed',
        title: 'macOS Gatekeeper 阻止了未签名的 Helper',
        message:
          'Helper 未经过 Apple 公证，首次运行时会被 Gatekeeper 拦截并结束进程。请按下方三步放行后再重试。',
        unsignedGuidance: true,
        steps: unsignedGuidanceSteps(platform, input.binaryPath),
        detail: detail ? clip(detail) : signal ? `signal ${signal}` : `exit ${exitCode}`
      }
    }
  }

  if (isWindows(platform)) {
    if (WIN_SMARTSCREEN_MARKERS.some((m) => haystack.includes(m))) {
      return windowsBlocked('windows_smart_screen_blocked', input.binaryPath, detail)
    }
    if (WIN_DEFENDER_MARKERS.some((m) => haystack.includes(m))) {
      return windowsBlocked('windows_defender_blocked', input.binaryPath, detail)
    }
    if (WIN_ACCESS_MARKERS.some((m) => haystack.includes(m))) {
      return windowsBlocked('windows_access_denied', input.binaryPath, detail)
    }
    // A helper killed by Windows on launch often exits with an NTSTATUS code
    // (e.g. 0xC0000135 / 0xC0000005 / 0xC0000409) and no usable stderr.
    if (
      exitCode !== null &&
      ((exitCode >>> 16) & 0xffff) === 0xc000
    ) {
      return windowsBlocked('windows_defender_blocked', input.binaryPath, `exit 0x${(exitCode >>> 0).toString(16)}`)
    }
  }

  const exitText =
    exitCode !== null ? `退出码 ${exitCode}` : signal ? `信号 ${signal}` : '进程提前退出'
  return {
    code: 'helper_exited',
    title: 'Helper 异常退出',
    message: `Helper 启动后未能就绪（${exitText}）。${detail ? `详情：${clip(detail, 200)}` : ''}`.trim(),
    unsignedGuidance: false,
    detail: detail ? clip(detail) : exitText
  }
}

function windowsBlocked(
  code: 'windows_smart_screen_blocked' | 'windows_defender_blocked' | 'windows_access_denied',
  binaryPath: string | undefined,
  detail: string
): ClassifiedFailure {
  const title =
    code === 'windows_smart_screen_blocked'
      ? 'Windows SmartScreen 阻止了未签名的 Helper'
      : code === 'windows_defender_blocked'
        ? 'Windows Defender / 杀毒软件拦截了未签名的 Helper'
        : 'Windows 拒绝访问未签名的 Helper'
  return {
    code,
    title,
    message: 'Helper 没有商业代码签名，首次运行时可能被 SmartScreen、Defender 或权限策略拦截。请按下方三步放行后再重试。',
    unsignedGuidance: true,
    steps: unsignedGuidanceSteps('win32-x64', binaryPath),
    detail: detail ? clip(detail) : undefined
  }
}

export function customPathMissing(binaryPath?: string): ClassifiedFailure {
  return {
    code: 'custom_path_missing',
    title: '自定义 Helper 路径不存在',
    message: binaryPath
      ? `自定义 Helper 路径不存在：${binaryPath}。请检查路径，或清空该设置改用下载版。`
      : '自定义 Helper 路径不存在，或清空该设置改用下载版。',
    unsignedGuidance: false,
    detail: binaryPath
  }
}

export function customPathNotExecutable(binaryPath?: string): ClassifiedFailure {
  return {
    code: 'custom_path_not_executable',
    title: '自定义 Helper 路径不可执行',
    message: binaryPath
      ? `该路径不是可执行文件，或当前用户没有执行权限：${binaryPath}。`
      : '自定义 Helper 路径不可执行。',
    unsignedGuidance: false,
    detail: binaryPath
  }
}

export function toErrorInfo(
  failure: ClassifiedFailure,
  now: number = Date.now()
): HelperErrorInfo {
  const info: HelperErrorInfo = {
    code: failure.code,
    title: failure.title,
    message: failure.message,
    unsignedGuidance: failure.unsignedGuidance,
    at: now
  }
  if (failure.steps && failure.steps.length > 0) info.steps = failure.steps
  if (failure.detail) info.detail = failure.detail
  return info
}

/** Builds a non-launch error info (download, checksum, manifest, platform). */
export function makeErrorInfo(
  code: HelperErrorCode,
  title: string,
  message: string,
  options: { unsignedGuidance?: boolean; steps?: string[]; detail?: string; at?: number } = {}
): HelperErrorInfo {
  const info: HelperErrorInfo = {
    code,
    title,
    message,
    unsignedGuidance: options.unsignedGuidance === true,
    at: options.at ?? Date.now()
  }
  if (options.steps && options.steps.length > 0) info.steps = options.steps
  if (options.detail) info.detail = options.detail
  return info
}
