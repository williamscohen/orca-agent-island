import { describe, expect, it } from 'vitest'
import {
  classifyLaunchFailure,
  customPathMissing,
  customPathNotExecutable,
  localizeErrorInfo,
  makeErrorInfo,
  makeTemplateErrorInfo,
  toErrorInfo,
  unsignedGuidanceSteps
} from '../src/helper-errors'

describe('unsignedGuidanceSteps', () => {
  it('returns three macOS steps mentioning quarantine and System Settings', () => {
    const steps = unsignedGuidanceSteps('darwin-arm64', '/Users/me/Library/Application Support/orca-agent-island/bin/0.1.0/helper')
    expect(steps).toHaveLength(3)
    expect(steps[0]).toContain('系统设置')
    expect(steps[0]).toContain('隐私与安全性')
    expect(steps[1]).toContain('xattr -dr com.apple.quarantine')
    expect(steps[1]).toContain('/Users/me/')
    expect(steps[2]).toContain('重新检测 / 启动 Helper')
  })

  it('returns three Windows steps mentioning SmartScreen, Defender and PowerShell', () => {
    const steps = unsignedGuidanceSteps('win32-x64', 'C:\\Users\\me\\AppData\\Local\\orca-agent-island\\bin\\0.1.0\\helper.exe')
    expect(steps).toHaveLength(3)
    expect(steps[0]).toContain('Windows 安全中心')
    expect(steps[1]).toContain('SmartScreen')
    expect(steps[1]).toContain('Add-MpPreference -ExclusionPath')
    expect(steps[2]).toContain('重新检测 / 启动 Helper')
  })
})

describe('classifyLaunchFailure', () => {
  it('classifies macOS Gatekeeper SIGKILL / exit 137 / killed: 9 with unsigned guidance', () => {
    const cases = [
      { signal: 'SIGKILL' },
      { signal: 'KILL' },
      { exitCode: 137 },
      { exitCode: -9 },
      { stderr: 'zsh: killed     /path/helper' },
      { stderr: 'The executable is not valid for use in process: code signature invalid' },
      { stderr: 'helper is damaged and can’t be opened; quarantine' }
    ]
    for (const extra of cases) {
      const failure = classifyLaunchFailure({
        platform: 'darwin-arm64',
        binaryPath: '/Users/me/Library/Application Support/orca-agent-island/bin/0.1.0/helper',
        ...extra
      })
      expect(failure.code, JSON.stringify(extra)).toBe('macos_gatekeeper_killed')
      expect(failure.unsignedGuidance).toBe(true)
      expect(failure.steps).toHaveLength(3)
      expect(failure.title).toContain('Gatekeeper')
    }
  })

  it('classifies Windows SmartScreen messages', () => {
    const failure = classifyLaunchFailure({
      platform: 'win32-x64',
      binaryPath: 'C:\\Users\\me\\AppData\\Local\\orca-agent-island\\bin\\0.1.0\\helper.exe',
      exitCode: 1,
      stderr: 'Windows protected your PC — SmartScreen blocked an unrecognized app'
    })
    expect(failure.code).toBe('windows_smart_screen_blocked')
    expect(failure.unsignedGuidance).toBe(true)
    expect(failure.steps).toHaveLength(3)
  })

  it('classifies Windows Defender / virus messages', () => {
    const failure = classifyLaunchFailure({
      platform: 'win32',
      stderr: 'Operation did not complete successfully because the file contains a virus or potentially unwanted software'
    })
    expect(failure.code).toBe('windows_defender_blocked')
    expect(failure.unsignedGuidance).toBe(true)
    // Negative NTSTATUS exit codes also map to Defender interception.
    const nt = classifyLaunchFailure({ platform: 'win32-x64', exitCode: -1073741515 })
    expect(nt.code).toBe('windows_defender_blocked')
    expect(nt.unsignedGuidance).toBe(true)
    expect(nt.detail).toContain('0xc0000135')
    // Node on Windows reports the crash exit code unsigned.
    const unsignedNt = classifyLaunchFailure({ platform: 'win32-x64', exitCode: 3221225477 })
    expect(unsignedNt.code).toBe('windows_defender_blocked')
    expect(unsignedNt.detail).toContain('0xc0000005')
  })

  it('classifies Windows access denied / EACCES / EPERM', () => {
    for (const input of [
      { stderr: 'Access is denied.' },
      { stderr: '系统找不到指定的文件。拒绝访问' },
      { spawnError: { code: 'EACCES', message: 'spawn EACCES' } },
      { spawnError: { code: 'EPERM', message: 'spawn EPERM' } }
    ]) {
      const failure = classifyLaunchFailure({ platform: 'win32-x64', ...input })
      expect(failure.code).toBe('windows_access_denied')
      expect(failure.unsignedGuidance).toBe(true)
    }
  })

  it('classifies ENOENT as binary_missing or custom_path_missing', () => {
    const missing = classifyLaunchFailure({ platform: 'win32-x64', spawnError: { code: 'ENOENT', message: 'spawn ENOENT' } })
    expect(missing.code).toBe('binary_missing')
    expect(missing.unsignedGuidance).toBe(false)

    const custom = classifyLaunchFailure({
      platform: 'win32-x64',
      spawnError: { code: 'ENOENT', message: 'spawn ENOENT' },
      reason: 'custom_path',
      binaryPath: 'C:\\tools\\helper.exe'
    })
    expect(custom.code).toBe('custom_path_missing')
    expect(custom.message).toContain('C:\\tools\\helper.exe')
  })

  it('classifies macOS EACCES as not executable (no unsigned guidance)', () => {
    const failure = classifyLaunchFailure({
      platform: 'darwin-x64',
      spawnError: { code: 'EACCES', message: 'spawn EACCES' },
      binaryPath: '/tmp/helper'
    })
    expect(failure.code).toBe('macos_not_executable')
    expect(failure.unsignedGuidance).toBe(false)
    expect(failure.steps?.[0]).toContain('chmod +x')
  })

  it('classifies ready timeout, binary missing and generic exits', () => {
    expect(classifyLaunchFailure({ platform: 'win32-x64', reason: 'timeout_ready' }).code).toBe('ready_timeout')
    expect(classifyLaunchFailure({ platform: 'win32-x64', reason: 'binary_missing' }).code).toBe('binary_missing')
    const exited = classifyLaunchFailure({ platform: 'win32-x64', exitCode: 2, stderr: 'boom' })
    expect(exited.code).toBe('helper_exited')
    expect(exited.unsignedGuidance).toBe(false)
    expect(exited.message).toContain('退出码 2')
    expect(exited.message).toContain('boom')
  })

  it('builds error info objects for custom path and helper messages', () => {
    const missing = customPathMissing('C:\\nope.exe')
    expect(missing.code).toBe('custom_path_missing')
    expect(missing.detail).toBe('C:\\nope.exe')
    expect(customPathNotExecutable('/tmp/x').code).toBe('custom_path_not_executable')

    const info = toErrorInfo(customPathMissing('C:\\nope.exe'), 1234)
    expect(info).toMatchObject({ code: 'custom_path_missing', at: 1234, unsignedGuidance: false })
    const made = makeErrorInfo('manifest_placeholder', '校验清单不可用', 'msg', {
      at: 99,
      detail: 'x',
      steps: ['a', 'b']
    })
    expect(made).toMatchObject({ code: 'manifest_placeholder', title: '校验清单不可用', at: 99, steps: ['a', 'b'] })
  })
})

describe('helper error localization (en / zh-CN / ko / ja)', () => {
  it('localizes unsigned guidance steps while keeping commands intact', () => {
    const en = unsignedGuidanceSteps('darwin-arm64', '/opt/helper', 'en')
    expect(en).toHaveLength(3)
    expect(en[0]).toContain('System Settings')
    expect(en[1]).toContain('xattr -dr com.apple.quarantine "/opt/helper"')
    expect(en[2]).toContain('Re-detect / start helper')
    const ko = unsignedGuidanceSteps('win32-x64', 'C:\\Tools\\helper.exe', 'ko')
    expect(ko[0]).toContain('Windows 보안')
    expect(ko[1]).toContain('Add-MpPreference -ExclusionPath')
    const ja = unsignedGuidanceSteps('darwin-arm64', undefined, 'ja')
    expect(ja[0]).toContain('システム設定')
    expect(ja[2]).toContain('再検出 / ヘルパーを起動')
  })

  it('classifies launch failures in the requested language and re-localizes stored templates', () => {
    const en = classifyLaunchFailure(
      { platform: 'darwin-arm64', exitCode: 137, binaryPath: '/opt/helper' },
      'en'
    )
    expect(en.code).toBe('macos_gatekeeper_killed')
    expect(en.title).toBe('macOS Gatekeeper blocked the unsigned Helper')
    expect(en.steps?.[0]).toContain('System Settings')
    // Raw process diagnostics stay verbatim.
    expect(en.detail).toBe('exit 137')

    const info = toErrorInfo(en, 42)
    const ko = localizeErrorInfo(info, 'ko')
    expect(ko.title).toContain('Gatekeeper')
    expect(ko.steps?.[0]).toContain('시스템 설정')
    expect(ko.detail).toBe('exit 137')
    const ja = localizeErrorInfo(info, 'ja')
    expect(ja.title).toContain('Gatekeeper')
    expect(ja.message).toContain('Gatekeeper')
    const zh = localizeErrorInfo(info, 'zh-CN')
    expect(zh.title).toBe('macOS Gatekeeper 阻止了未签名的 Helper')
    expect(zh.steps?.[0]).toContain('系统设置')
  })

  it('localizes composed exit messages and path details but preserves raw stderr', () => {
    const exited = classifyLaunchFailure(
      { platform: 'win32-x64', exitCode: 2, stderr: 'boom raw stderr' },
      'en'
    )
    expect(exited.title).toBe('Helper exited unexpectedly')
    expect(exited.message).toContain('exit code 2')
    expect(exited.message).toContain('boom raw stderr')
    expect(exited.detail).toBe('boom raw stderr')
    expect(classifyLaunchFailure({ platform: 'win32-x64', exitCode: 2 }, 'ja').message).toContain(
      '終了コード 2'
    )

    const missing = classifyLaunchFailure(
      {
        platform: 'win32-x64',
        spawnError: { code: 'ENOENT', message: 'spawn helper ENOENT' },
        binaryPath: 'C:\\Tools\\helper.exe'
      },
      'en'
    )
    expect(missing.title).toBe('Helper executable not found')
    expect(missing.detail).toBe('Path: C:\\Tools\\helper.exe')
    expect(classifyLaunchFailure({ platform: 'win32-x64', reason: 'binary_missing' }, 'ko').message).toContain(
      'Helper 파일이 없습니다'
    )

    const custom = customPathMissing('C:\\missing.exe', 'ja')
    expect(custom.title).toBe('カスタムヘルパーパスが存在しません')
    expect(custom.message).toContain('C:\\missing.exe')
    // Raw OS diagnostics are not translated or wrapped.
    expect(custom.detail).toBe('C:\\missing.exe')
  })

  it('builds re-localizable template info for download/config errors', () => {
    const info = makeTemplateErrorInfo(
      'download_failed',
      {
        titleKey: 'helper.error.downloadTooLarge.title',
        messageKey: 'helper.error.downloadTooLarge.message'
      },
      { language: 'zh-CN', detail: 'content-length 9 > 8' }
    )
    expect(info.title).toBe('下载的 Helper 过大')
    expect(localizeErrorInfo(info, 'en').title).toBe('Downloaded Helper is too large')
    expect(localizeErrorInfo(info, 'en').detail).toBe('content-length 9 > 8')
    expect(localizeErrorInfo(info, 'ja').message).toContain('サイズ上限')
    expect(localizeErrorInfo(info, 'ko').message).toContain('크기 한도')
  })
})
