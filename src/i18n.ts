// Offline, statically embedded UI dictionaries for the Agent Island panel,
// status bar, desktop notifications and floating-island helper.
//
// Zero network access, zero telemetry: every string lives in this module and
// is bundled into `dist/main.mjs` / `dist/panel.html`. Unknown or malformed
// language values fall back to Simplified Chinese (`zh-CN`), the historical
// default of the plugin.

import {
  UI_LANGUAGES,
  type BotMonitorView,
  type HelperStatusView,
  type IslandItemView,
  type UiLanguage
} from './types'

export const LANGUAGE_LABELS: Record<UiLanguage, string> = {
  en: 'English',
  'zh-CN': '简体中文',
  ko: '한국어',
  ja: '日本語'
}

const ZH_CN = {
  'lang.label': '界面语言',
  'lang.hint': '控制台、状态栏、桌面通知与悬浮岛 Helper 的显示语言；默认简体中文。',
  'topbar.running': '悬浮岛运行中',
  'topbar.degraded': '降级模式',
  'topbar.subtitle': 'v0.1.1 · 协议 v{version} · {platform}',
  'topbar.refresh': '刷新状态',
  'topbar.refreshing': '刷新中…',
  'notice.dismiss': '关闭提示',
  'banner.text': '桌面悬浮岛 Helper 未运行；状态栏计数、本控制台与系统通知仍然可用。',
  'banner.viewHelper': '查看 Helper',
  'kpi.working': '运行中',
  'kpi.workingSub': '正在执行任务',
  'kpi.workingSubIdle': '暂无运行中的 Agent',
  'kpi.needsYou': '待确认',
  'kpi.needsYouSub': '待确认 {blocked} · 等待 {waiting}',
  'kpi.done': '完工',
  'kpi.unreadSub': '其中 {count} 条未读',
  'kpi.allSeen': '均已查看',
  'kpi.failed': '失败',
  'kpi.failedHint': '请查看失败原因',
  'kpi.failedNone': '暂无失败',
  'item.untitled': '未命名任务',
  'item.unread': '未读',
  'item.jump': '跳转',
  'item.markRead': '标为已读',
  'group.attention': '需要你处理',
  'group.working': '运行中',
  'group.finished': '完工与失败',
  'items.empty': '岛上很安静：暂无正在运行、待确认或已完工的 Agent / Bot 条目。',
  'items.title': '实时概览',
  'items.subtitleBot': ' · 含 Orca Bot',
  'items.dismissAll': '全部标为已读（{count}）',
  'settings.title': '悬浮岛控制',
  'settings.on': '已开启',
  'settings.off': '已关闭',
  'settings.enableIsland': '启用悬浮岛',
  'settings.enableIslandHintOn': '总开关已开启；Helper 运行时按显示时机自动显隐。',
  'settings.enableIslandHintOff': '已关闭：不显示桌面悬浮窗，状态栏、控制台与系统通知仍可用。',
  'settings.visibility': '显示时机',
  'settings.visibilityHint.when-minimized': '仅当 Orca 窗口最小化或被遮挡时显示悬浮岛。',
  'settings.visibilityHint.when-unfocused': 'Orca 仍在屏幕上但失去焦点时显示悬浮岛。',
  'settings.visibilityHint.always': '无论 Orca 是否在前台都显示悬浮岛。',
  'settings.dock': '停靠位置',
  'settings.dockHint.left': '悬浮岛吸附在屏幕左边缘。',
  'settings.dockHint.right': '悬浮岛吸附在屏幕右边缘。',
  'settings.dockHint.top': '悬浮岛吸附在屏幕顶部居中位置。',
  'settings.dockHint.bottom': '悬浮岛吸附在屏幕底部居中位置。',
  'settings.dockHint.custom': '当前为自定义拖拽位置（{x}, {y}）；选择停靠边缘或将位置重置为居中会恢复吸附。',
  'settings.resetPosition': '重置居中',
  'settings.scale': '悬浮岛大小',
  'settings.scaleHint': '调整桌面悬浮岛的显示大小（60%–130%，默认 80%）；拖动即时生效。',
  'settings.reset': '重置',
  'settings.botMonitor': 'Orca Bot 监控',
  'settings.notifications': '系统通知',
  'settings.notificationsHintOn': 'Agent 完工、失败、需要确认以及 Bot 需要你确认时发送系统通知。',
  'settings.notificationsHintOff': '已关闭：不会发送任何系统通知。',
  'visibility.when-minimized': '仅 Orca 最小化时',
  'visibility.when-unfocused': 'Orca 失去焦点时',
  'visibility.always': '始终显示',
  'dock.left': '左侧',
  'dock.right': '右侧',
  'dock.top': '顶部',
  'dock.bottom': '底部',
  'state.working': '运行中',
  'state.blocked': '待确认',
  'state.waiting': '等待中',
  'state.done': '完工',
  'state.failed': '失败',
  'phase.idle': '未下载',
  'phase.downloading': '下载中',
  'phase.verifying': '校验中',
  'phase.ready': '已就绪',
  'phase.starting': '启动中',
  'phase.running': '运行中',
  'phase.stopped': '已停止',
  'phase.error': '错误',
  'helper.title': '桌面悬浮岛 Helper',
  'helper.running': '运行中',
  'helper.notRunning': '未运行',
  'helper.platform': '平台',
  'helper.version': '版本',
  'helper.source': '来源',
  'helper.processState': '进程状态',
  'helper.executable': '可执行文件',
  'helper.manifest': '内置 SHA-256 清单',
  'helper.unsupportedSuffix': '（不支持）',
  'helper.manifestUnavailable': '不可用 — 内置 SHA-256 清单为空或不合法',
  'helper.manifestWarningStrong': '内置 SHA-256 校验清单不可用：',
  'helper.manifestWarningText':
    '当前版本内置的 SHA-256 校验清单为空或不合法。点击“下载并启用悬浮岛”会明确提示并拒绝下载，绝不会下载或执行未经校验的文件。请检查发布清单，或在下方填写本地自编译的 Helper 路径进行调试。',
  'helper.downloadWithCustom': '启用桌面悬浮岛',
  'helper.download': '下载并启用桌面悬浮岛',
  'helper.downloading': '正在下载…',
  'helper.verifying': '正在校验 SHA-256…',
  'helper.starting': '正在启动…',
  'helper.processing': '处理中…',
  'helper.restart': '重启 Helper',
  'helper.redetect': '重新检测 / 启动 Helper',
  'helper.pathLabel': '自定义 Helper 路径（高级）',
  'helper.pathPlaceholder':
    '例如 C:\\Tools\\orca-agent-island-helper.exe 或 /usr/local/bin/orca-agent-island-helper',
  'helper.savePath': '保存路径',
  'helper.clear': '清除',
  'helper.pathHint':
    '非空时直接使用该可执行文件，跳过下载与 SHA-256 校验（仅用于本地自编译调试）；留空则恢复使用已校验的缓存版本。',
  'helper.pathDirty': ' 有未保存的修改。',
  'helper.degradedStrong': '降级模式说明：',
  'helper.degradedText':
    'Helper 负责绘制桌面悬浮窗；它未运行时 Agent Island 仍通过状态栏计数、本控制台与系统通知工作。点击列表条目可跳转到对应的终端、工作区或 Bot 会话。',
  'helper.unsignedStepsTitle': '未签名二进制的放行步骤',
  'platform.unsupported': '不支持的平台',
  'source.custom': '自定义路径',
  'source.cache': '缓存版本（已校验）',
  'source.none': '尚未就绪',
  'target.terminal': '跳转到终端',
  'target.workspace': '打开工作区',
  'target.botChat': '打开 Bot 会话',
  'bot.disabled': '已关闭：不会轮询 orca bot 列表。',
  'bot.pollError': '轮询异常：{error}',
  'bot.lastSuccess': '（上次成功 {time}）',
  'bot.throttled': '悬浮岛隐藏且 Orca 在前台：已自适应降频至 {seconds} 秒',
  'bot.lastPolled': '上次轮询 {time}',
  'bot.neverPolled': '尚未轮询',
  'elapsed.sec': '{n} 秒',
  'elapsed.minSec': '{m} 分 {s} 秒',
  'elapsed.min': '{m} 分钟',
  'elapsed.hourMin': '{h} 小时 {m} 分',
  'elapsed.hour': '{h} 小时',
  'elapsed.dayHour': '{d} 天 {h} 小时',
  'elapsed.day': '{d} 天',
  'rel.soon': '即将',
  'rel.inMin': '{n} 分钟后',
  'rel.inHour': '{n} 小时后',
  'rel.inDay': '{n} 天后',
  'rel.justNow': '刚刚',
  'rel.secAgo': '{n} 秒前',
  'rel.minAgo': '{n} 分钟前',
  'rel.hourAgo': '{n} 小时前',
  'rel.dayAgo': '{n} 天前',
  'footer.privacy':
    'Agent Island 不收集任何数据：零遥测、面板零外链、无网络监听端口；Worker 仅在本机通过 stdin/stdout NDJSON 与 Helper 通信。',
  'loading.connectTitle': '无法连接到 Agent Island worker',
  'loading.retry': '重试连接',
  'loading.emptyTitle': '暂无状态',
  'loading.emptyText': 'worker 尚未返回状态，请点击重试。',
  'loading.title': '正在加载 Agent Island…',
  'loading.text': '正在向插件 worker 获取当前状态。',
  'fatal.noOrcaTitle': '请在 Orca 中打开此控制台',
  'fatal.noOrcaText':
    'Agent Island 控制台是一个受沙箱保护的 Orca 面板，需要通过 Orca 的插件系统加载后才能读取状态。',
  'panel.unknownError': '未知错误',
  'panel.invalidState': 'worker 返回的状态格式无效。',
  'panel.requestFailed': '请求失败：{detail}',
  'panel.saveSettingsFailed': '保存设置失败。',
  'panel.islandOn': '悬浮岛已开启。',
  'panel.islandOff': '悬浮岛已关闭（状态栏与控制台仍可用）。',
  'panel.toggleIslandFailed': '切换悬浮岛失败。',
  'panel.scaleFailed': '调整悬浮岛大小失败。',
  'panel.scaleReset': '悬浮岛大小已重置为 {percent}%。',
  'panel.scaleSaveFailed': '保存悬浮岛大小失败。',
  'panel.positionReset': '已重置为停靠边缘居中。',
  'panel.positionResetFailed': '重置悬浮岛位置失败。',
  'panel.pathSaved': '已保存自定义 Helper 路径。',
  'panel.pathCleared': '已清除自定义 Helper 路径。',
  'panel.pathSaveFailed': '保存 Helper 路径失败。',
  'panel.pathClearedCache': '已清除自定义 Helper 路径，恢复使用缓存版本。',
  'panel.pathClearFailed': '清除 Helper 路径失败。',
  'panel.helperStarted': '桌面悬浮岛已启动。',
  'panel.helperStartFailed': 'Helper 未能启动，请查看 Helper 状态与错误指引。',
  'panel.helperRestarted': 'Helper 已启动。',
  'panel.helperRestartFailed': 'Helper 未启动，请查看 Helper 状态与错误指引。',
  'panel.refreshed': '已刷新 Agent 与 Bot 状态。',
  'panel.dismissFailed': '清除未读失败。',
  'panel.jumpPartial': '已跳转，但有步骤未完成：{detail}',
  'panel.jumped': '已跳转到目标位置。',
  'panel.jumpFailed': '跳转失败。',
  'panel.visibilitySet': '显示时机已设为“{label}”。',
  'panel.dockSet': '停靠位置已设为“{label}”。',
  'panel.languageSet': '界面语言已切换为“{label}”。',
  'panel.botMonitorOn': '已开启 Orca Bot 监控。',
  'panel.botMonitorOff': '已关闭 Orca Bot 监控。',
  'panel.notificationsOn': '已开启系统通知。',
  'panel.notificationsOff': '已关闭系统通知。',
  'statusBar.needsYou': '{count} 待确认',
  'statusBar.done': '{count} 完工',
  'statusBar.working': '{count} 运行中',
  'statusBar.text': 'Island · {parts}',
  'statusBar.running': '悬浮岛运行中',
  'statusBar.offSuffix': ' · 悬浮岛已关闭',
  'statusBar.tooltip': 'Agent Island · {helper}{off} · 点击切换悬浮岛显示',
  'summary.downloading': '正在下载 Helper…',
  'summary.verifying': '正在校验 SHA-256…',
  'summary.starting': '正在启动 Helper…',
  'summary.running': '运行中',
  'summary.ready': '已就绪（未运行）',
  'summary.stopped': '已停止',
  'summary.error': '错误',
  'summary.unsupported': '当前平台不支持',
  'summary.manifestUnavailable': '校验清单不可用',
  'summary.idleManifest': '未下载 · 校验清单不可用',
  'summary.idleNone': '未下载',
  'summary.idleNotRunning': '未运行',
  'notify.agentFailedTitle': 'Agent 失败：{title}',
  'notify.agentFailedBody': '任务未完成，点击 Agent Island 查看详情。',
  'notify.agentDoneTitle': 'Agent 完工：{title}',
  'notify.agentDoneBody': '任务已完成，点击 Agent Island 查看详情。',
  'notify.agentBlockedTitle': 'Agent 需要你确认：{title}',
  'notify.agentWaitingTitle': 'Agent 等待你输入：{title}',
  'notify.agentAttentionBody': '点击 Agent Island 跳转到对应终端。',
  'notify.botName': 'Orca Bot「{name}」',
  'notify.botFallback': 'Orca Bot',
  'notify.botNeedsYouTitle': '{bot}需要你确认{number}',
  'notify.botNeedsYouBody': '有待确认事项，点击 Agent Island 查看。',
  'command.toggleOff': 'Agent Island 悬浮岛已关闭（状态栏与控制台仍可用）。',
  'command.toggleOn': 'Agent Island 悬浮岛已开启。',
  'command.toggleOnDegraded': 'Agent Island 已开启，但桌面悬浮岛未运行：{summary}',
  'command.helperRestarted': '桌面悬浮岛 Helper 已重启。',
  'command.helperNotStarted': 'Helper 未启动：{detail}',
  'command.refreshed':
    'Agent Island 已刷新：{needsYou} 待确认，{working} 运行中，{unreadDone} 完工未读，{total} 条目。',
  'command.consoleNotFound':
    '未找到已加载的 Agent Island 插件 key，请点击右侧边栏的 Agent Island 图标打开控制台。',
  'command.consoleOpened': '已在右侧边栏打开 Agent Island 控制台。',
  'command.consoleOpenFailed': '无法自动打开控制台（{detail}）；请点击右侧边栏的 Agent Island 图标。',
  'error.actionFailed': '操作失败：{detail}',
  'error.jumpFailed': '跳转失败：{detail}',
  'error.itemNotFound': '条目不存在或已结束。',
  'error.noTarget': '该条目没有可跳转的目标。',
  'error.missingVisible': '缺少 visible 参数。',
  'error.invalidParams': '参数格式无效。',
  'error.idRequired': 'id 必须是非空字符串。',
  'error.allBoolean': 'all 必须是布尔值。',
  'error.missingItemId': '缺少条目 id。',
  'error.invalidThemeInput': 'invalid_input: 参数格式无效。',
  'error.invalidThemeMode': 'invalid_input: mode 必须是 light 或 dark。',
  'error.helperStartFailed': 'Helper 未能启动，请查看下方状态与错误指引。',
  'error.helperNotStarted': 'Helper 未启动，请查看下方状态与错误指引。',
  'error.degradedReason': '桌面悬浮岛 Helper 未运行（{summary}）；状态栏、控制台与系统通知仍可用。',
  'error.degradedWithError': '{title}：{message}',
  'settingsError.invalid': '设置参数格式无效。',
  'settingsError.unknown': '未知的设置项：{key}',
  'settingsError.visibility': '显示时机只能是 when-minimized、when-unfocused 或 always。',
  'settingsError.dockEdge': '停靠边缘只能是 left、right、top 或 bottom。',
  'settingsError.boolean': '{key} 必须是布尔值。',
  'settingsError.pathString': 'helperBinaryPath 必须是字符串。',
  'settingsError.pathTooLong': 'Helper 路径过长。',
  'settingsError.scale': '悬浮岛大小必须在 0.6 到 1.3 之间。',
  'settingsError.language': '界面语言只能是 en、zh-CN、ko 或 ja。',
  'settingsError.empty': '没有需要更新的设置项。',
  "jump.invalidTarget": "跳转目标无效，缺少终端、工作区或 Bot 会话信息。",
  "jump.windowFocusFailed": "无法还原 Orca 窗口。",
  "jump.openBotChatFailed": "打开 Bot 对话失败。",
  "jump.openBotChatError": "无法打开 Bot 对话：{message}",
  "jump.missingTerminalId": "终端目标缺少 terminalId。",
  "jump.noTerminalFocus": "当前 Orca 不提供 terminal.focus",
  "jump.terminalFocusUnsupported": "当前 Orca 版本不支持 terminal.focus，且目标没有可打开的工作区。",
  "jump.terminalFocusNotAppliedDetail": "terminal.focus 未生效（可能被更新的聚焦请求覆盖）",
  "jump.focusNotApplied": "Orca 没有聚焦目标终端，请重试或直接在 Orca 中打开。",
  "jump.focusTerminalError": "无法聚焦终端：{message}",
  "jump.noWorkspaceOpen": "当前 Orca 版本不提供 workspace.open，无法跳转到工作区。",
  "jump.fallbackWorkspaceDetail": "已回退到打开工作区",
  "jump.openWorkspaceError": "无法打开工作区：{message}",
  "jump.host.not_permitted": "Orca 不允许当前插件执行该跳转。",
  "jump.host.unknown_method": "当前 Orca 版本不支持该跳转方法。",
  "jump.host.capability_denied": "缺少 workspace:write 权限，无法跳转。",
  "jump.host.unavailable": "Orca 暂时不可用，请稍后重试。",
  "jump.host.timeout": "Orca 响应超时，请重试。",
  "jump.host.default": "Orca 跳转调用失败。",
  "cli.error.notFound": "找不到 orca 命令行。请把 orca 加入 PATH，或设置 ORCA_CLI_COMMAND。",
  "cli.error.notFoundLaunch": "无法启动 orca 命令行。",
  "cli.error.timeout": "orca 命令行执行超时。",
  "cli.error.outputTooLarge": "orca 命令行输出超过上限。",
  "cli.error.failed": "orca 命令行执行失败。",
  "cli.error.exitCode": "orca 退出码 {code}",
  "cli.error.badOutput.bots": "orca bot list 返回的机器人列表格式异常。",
  "cli.error.badOutput.items": "orca bot item list 返回的事项列表格式异常。",
  "cli.error.badOutput.chats": "orca bot chats 返回的会话列表格式异常。",
  "cli.error.badOutput.plugins": "orca plugin list 返回的插件列表格式异常。",
  "cli.error.badOutput.generic": "orca 返回了无法解析的输出。",
  "cli.error.invalidBot": "未指定 Orca Bot 名称。",
  "cli.error.invalidChat": "会话 id 为空。",
  "cli.error.invalidPlugin": "未指定插件 key。",
  "bot.errorSeparator": "；",
  "error.codeSuffix": "（{code}）",
  "tracker.terminalAgent": "终端 Agent",
  "tracker.unnamedBotChat": "未命名 Bot 会话",
  "tracker.botChatSubtitle": "Bot 会话 · {name}",
  "tracker.botItemFallbackTitle": "{name} 事项 #{number}",
  "helper.steps.targetFallback": "Helper 可执行文件",
  "helper.steps.mac.0": "打开「系统设置」→「隐私与安全性」，在「安全性」底部找到被阻止的 orca-agent-island-helper，点击「仍要打开」。",
  "helper.steps.mac.1": "若仍被拦截，打开「终端」执行：xattr -dr com.apple.quarantine {quoted}（清除下载隔离标记）。",
  "helper.steps.mac.2": "回到 Agent Island 控制台点击「重新检测 / 启动 Helper」，确认 {target} 可以启动。",
  "helper.steps.win.0": "打开「Windows 安全中心」→「病毒和威胁防护」→「保护历史记录」，找到被拦截的 orca-agent-island-helper，选择「允许在设备上」。",
  "helper.steps.win.1": "若出现「Windows 已保护你的电脑」(SmartScreen)，点击「更多信息」→「仍要运行」；信任本插件时也可在管理员 PowerShell 执行：Add-MpPreference -ExclusionPath \"{dir}\"。",
  "helper.steps.win.2": "回到 Agent Island 控制台点击「重新检测 / 启动 Helper」，确认 {target} 可以启动。",
  "helper.steps.macChmod.0": "打开「终端」执行：chmod +x \"{path}\"。",
  "helper.steps.macChmod.1": "回到 Agent Island 控制台点击「重新检测 / 启动 Helper」。",
  "helper.error.binaryMissing.title": "找不到 Helper 可执行文件",
  "helper.error.binaryMissing.message": "Helper 文件不存在，可能尚未下载或已被清理。请重新下载并启用悬浮岛。",
  "helper.error.pathPrefix": "路径：{path}",
  "helper.error.macNotExecutable.title": "Helper 没有执行权限",
  "helper.error.macNotExecutable.message": "当前用户无法执行该 Helper 文件，请检查文件权限后重试。",
  "helper.error.spawnFailed.title": "无法启动 Helper 进程",
  "helper.error.spawnFailed.message": "启动 Helper 时出错：{detail}",
  "helper.error.readyTimeout.title": "Helper 启动超时",
  "helper.error.readyTimeout.message": "Helper 已启动，但在限定时间内没有发送 ready 握手。请点击「重新检测 / 启动 Helper」。",
  "helper.error.gatekeeper.title": "macOS Gatekeeper 阻止了未签名的 Helper",
  "helper.error.gatekeeper.message": "Helper 未经过 Apple 公证，首次运行时会被 Gatekeeper 拦截并结束进程。请按下方三步放行后再重试。",
  "helper.error.smartScreen.title": "Windows SmartScreen 阻止了未签名的 Helper",
  "helper.error.defender.title": "Windows Defender / 杀毒软件拦截了未签名的 Helper",
  "helper.error.accessDenied.title": "Windows 拒绝访问未签名的 Helper",
  "helper.error.windowsBlocked.message": "Helper 没有商业代码签名，首次运行时可能被 SmartScreen、Defender 或权限策略拦截。请按下方三步放行后再重试。",
  "helper.error.helperExited.title": "Helper 异常退出",
  "helper.error.helperExited.message": "Helper 启动后未能就绪（{exit}）。",
  "helper.error.helperExited.detailSuffix": "详情：{detail}",
  "helper.error.exitCode": "退出码 {code}",
  "helper.error.signal": "信号 {signal}",
  "helper.error.exitedEarly": "进程提前退出",
  "helper.error.customPathMissing.title": "自定义 Helper 路径不存在",
  "helper.error.customPathMissing.messageWithPath": "自定义 Helper 路径不存在：{path}。请检查路径，或清空该设置改用下载版。",
  "helper.error.customPathMissing.message": "自定义 Helper 路径不存在，或清空该设置改用下载版。",
  "helper.error.customPathNotExecutable.title": "自定义 Helper 路径不可执行",
  "helper.error.customPathNotExecutable.messageWithPath": "该路径不是可执行文件，或当前用户没有执行权限：{path}。",
  "helper.error.customPathNotExecutable.message": "自定义 Helper 路径不可执行。",
  "helper.error.unsupported.title": "当前平台暂不支持桌面悬浮岛 Helper",
  "helper.error.unsupported.message": "v0.1 仅提供 Windows x64、macOS Apple Silicon (arm64) 与 macOS Intel (x64) 的 Helper。插件仍可通过状态栏、控制台与系统通知工作。",
  "helper.error.cacheDirUnknown.title": "无法确定 Helper 缓存目录",
  "helper.error.cacheDirUnknown.message": "缺少 LOCALAPPDATA 或 HOME 环境变量，无法定位用户缓存目录。",
  "helper.error.cacheDirUnknown.messageShort": "缺少 LOCALAPPDATA 或 HOME 环境变量。",
  "helper.error.manifestCache.title": "内置 SHA-256 校验清单不可用",
  "helper.error.manifestCache.message": "缓存的 Helper 无法通过内置 SHA-256 清单校验（摘要为空或不合法），不会执行。请检查版本发布清单，或设置自定义 helperBinaryPath。",
  "helper.error.cacheChecksum.title": "缓存 Helper 校验失败",
  "helper.error.cacheChecksum.message": "缓存的 Helper 与内置 SHA-256 清单不一致，文件已被删除并拒绝执行。请重新下载。",
  "helper.error.manifestDownload.message": "当前版本内置的 SHA-256 校验清单为空或不合法（占位），不会下载或执行未校验文件。可设置自定义 helperBinaryPath 指向本地构建，或检查版本发布清单。",
  "helper.error.cacheMkdir.title": "无法创建 Helper 缓存目录",
  "helper.error.cacheMkdir.message": "创建缓存目录失败：{detail}",
  "helper.error.cacheTempWrite.title": "无法写入临时文件",
  "helper.error.cacheTempWrite.message": "保存下载文件失败：{detail}",
  "helper.error.downloadChecksum.title": "Helper SHA-256 校验失败",
  "helper.error.downloadChecksum.message": "下载文件的 SHA-256 与内置清单不一致，已立即删除临时文件并拒绝执行。可能下载被篡改或 Release 资产与插件版本不匹配。",
  "helper.error.cacheSave.title": "无法保存 Helper",
  "helper.error.cacheSave.message": "移动校验后的文件失败：{detail}",
  "helper.error.downloadTimeout.title": "下载 Helper 超时",
  "helper.error.downloadTimeout.message": "下载超过 {seconds} 秒仍未完成，请检查网络后重试。",
  "helper.error.downloadFailed.title": "下载 Helper 失败",
  "helper.error.downloadFailed.message": "下载 Helper 时出错：{detail}",
  "helper.error.preSpawnChecksum.message": "缓存 Helper 在启动前复核时与内置 SHA-256 清单不一致，文件已被删除并拒绝执行。请重新下载。",
  "helper.error.downloadUntrusted.message": "下载地址不受信任，已拒绝请求。",
  "helper.error.redirectMissing.message": "GitHub Releases 返回 HTTP {status}，但缺少重定向地址。",
  "helper.error.redirectTooMany.message": "下载重定向次数过多（超过 {max} 次），已拒绝继续。",
  "helper.error.redirectInvalid.message": "下载重定向地址无效，已拒绝继续。",
  "helper.error.redirectUntrusted.message": "下载被重定向到不受信任的地址，已拒绝继续：{origin}",
  "helper.error.downloadHttp.message": "GitHub Releases 返回 HTTP {status}{statusText}。请检查网络连接，或稍后重试。",
  "helper.error.downloadTooLarge.title": "下载的 Helper 过大",
  "helper.error.downloadTooLarge.message": "下载内容超过大小上限，已拒绝保存与执行。",
  "helper.error.downloadEmpty.title": "下载的 Helper 为空",
  "helper.error.downloadEmpty.message": "下载得到 0 字节文件，已拒绝保存与执行。",
  "helper.error.report.title": "Helper 报告错误",
  "helper.error.exitedAfterReady.title": "Helper 已退出",
  "helper.error.exitedAfterReady.message": "Helper 进程意外退出（{exit}）。插件已降级为状态栏 + 控制台 + 系统通知；点击「重新检测 / 启动 Helper」可重试。",
  "item.tokens.one": "{count} tokens",
  "item.tokens.other": "{count} tokens",
  "item.messages.one": "{count} 条消息",
  "item.messages.other": "{count} 条消息",
  "items.subtitle.one": "{total} 个条目",
  "items.subtitle.other": "{total} 个条目",
  "bot.monitored.bots.one": "已监控 {bots} 个 Bot",
  "bot.monitored.bots.other": "已监控 {bots} 个 Bot",
  "bot.monitored.items.one": "{items} 条可见事项",
  "bot.monitored.items.other": "{items} 条可见事项",
  "helper.steps.pathFallback": "Helper 路径",
  "helper.error.exitNone": "无退出信息",
} as const

export type MessageKey = keyof typeof ZH_CN

const EN: Record<MessageKey, string> = {
  'lang.label': 'Interface language',
  'lang.hint':
    'Display language for the console, status bar, desktop notifications and floating-island helper. Defaults to Simplified Chinese.',
  'topbar.running': 'Island running',
  'topbar.degraded': 'Degraded mode',
  'topbar.subtitle': 'v0.1.1 · Protocol v{version} · {platform}',
  'topbar.refresh': 'Refresh',
  'topbar.refreshing': 'Refreshing…',
  'notice.dismiss': 'Dismiss notice',
  'banner.text':
    'The floating-island helper is not running; the status bar counts, this console and system notifications are still available.',
  'banner.viewHelper': 'View helper',
  'kpi.working': 'Working',
  'kpi.workingSub': 'Running tasks',
  'kpi.workingSubIdle': 'No working agents',
  'kpi.needsYou': 'Needs you',
  'kpi.needsYouSub': 'Blocked {blocked} · Waiting {waiting}',
  'kpi.done': 'Done',
  'kpi.unreadSub': '{count} unread',
  'kpi.allSeen': 'All seen',
  'kpi.failed': 'Failed',
  'kpi.failedHint': 'Check the failure reason',
  'kpi.failedNone': 'No failures',
  'item.untitled': 'Untitled task',
  'item.unread': 'Unread',
  'item.jump': 'Jump',
  'item.markRead': 'Mark read',
  'group.attention': 'Needs your attention',
  'group.working': 'Working',
  'group.finished': 'Done & failed',
  'items.empty': 'All quiet on the island: no working, blocked or finished Agent / Bot items yet.',
  'items.title': 'Live overview',
  'items.subtitleBot': ' · incl. Orca Bot',
  'items.dismissAll': 'Mark all read ({count})',
  'settings.title': 'Island controls',
  'settings.on': 'On',
  'settings.off': 'Off',
  'settings.enableIsland': 'Enable floating island',
  'settings.enableIslandHintOn':
    'Master switch is on; while the helper runs the island follows the visibility mode.',
  'settings.enableIslandHintOff':
    'Off: no floating window is shown; the status bar, console and system notifications still work.',
  'settings.visibility': 'Visibility mode',
  'settings.visibilityHint.when-minimized':
    'Show the floating island only while the Orca window is minimized or occluded.',
  'settings.visibilityHint.when-unfocused':
    'Show the floating island while Orca is still on screen but unfocused.',
  'settings.visibilityHint.always':
    'Always show the floating island, whether or not Orca is in the foreground.',
  'settings.dock': 'Dock position',
  'settings.dockHint.left': 'The floating island snaps to the left edge of the screen.',
  'settings.dockHint.right': 'The floating island snaps to the right edge of the screen.',
  'settings.dockHint.top': 'The floating island snaps to the top center of the screen.',
  'settings.dockHint.bottom': 'The floating island snaps to the bottom center of the screen.',
  'settings.dockHint.custom':
    'Currently at a custom dragged position ({x}, {y}); pick a dock edge or reset to centered to snap again.',
  'settings.resetPosition': 'Reset center',
  'settings.scale': 'Island size',
  'settings.scaleHint':
    'Adjust the floating island display size (60%–130%, default 80%); dragging applies immediately.',
  'settings.reset': 'Reset',
  'settings.botMonitor': 'Orca Bot monitor',
  'settings.notifications': 'System notifications',
  'settings.notificationsHintOn':
    'Send a system notification when an Agent finishes, fails or needs confirmation, or a Bot needs your decision.',
  'settings.notificationsHintOff': 'Off: no system notifications will be sent.',
  'visibility.when-minimized': 'Only when Orca is minimized',
  'visibility.when-unfocused': 'When Orca loses focus',
  'visibility.always': 'Always visible',
  'dock.left': 'Left',
  'dock.right': 'Right',
  'dock.top': 'Top',
  'dock.bottom': 'Bottom',
  'state.working': 'Working',
  'state.blocked': 'Blocked',
  'state.waiting': 'Waiting',
  'state.done': 'Done',
  'state.failed': 'Failed',
  'phase.idle': 'Not downloaded',
  'phase.downloading': 'Downloading',
  'phase.verifying': 'Verifying',
  'phase.ready': 'Ready',
  'phase.starting': 'Starting',
  'phase.running': 'Running',
  'phase.stopped': 'Stopped',
  'phase.error': 'Error',
  'helper.title': 'Desktop floating-island helper',
  'helper.running': 'Running',
  'helper.notRunning': 'Not running',
  'helper.platform': 'Platform',
  'helper.version': 'Version',
  'helper.source': 'Source',
  'helper.processState': 'Process state',
  'helper.executable': 'Executable',
  'helper.manifest': 'Built-in SHA-256 manifest',
  'helper.unsupportedSuffix': ' (unsupported)',
  'helper.manifestUnavailable': 'Unavailable — built-in SHA-256 manifest is empty or invalid',
  'helper.manifestWarningStrong': 'Built-in SHA-256 manifest unavailable: ',
  'helper.manifestWarningText':
    'The built-in SHA-256 manifest for this version is empty or invalid. Clicking “Download and enable island” will clearly warn and refuse to download; unverified files are never downloaded or executed. Check the release manifest, or enter a locally built helper path below for debugging.',
  'helper.downloadWithCustom': 'Enable floating island',
  'helper.download': 'Download and enable floating island',
  'helper.downloading': 'Downloading…',
  'helper.verifying': 'Verifying SHA-256…',
  'helper.starting': 'Starting…',
  'helper.processing': 'Working…',
  'helper.restart': 'Restart helper',
  'helper.redetect': 'Re-detect / start helper',
  'helper.pathLabel': 'Custom helper path (advanced)',
  'helper.pathPlaceholder':
    'e.g. C:\\Tools\\orca-agent-island-helper.exe or /usr/local/bin/orca-agent-island-helper',
  'helper.savePath': 'Save path',
  'helper.clear': 'Clear',
  'helper.pathHint':
    'When set, this executable is used directly and download plus SHA-256 verification are skipped (for local self-built debugging only); leave empty to use the verified cached build.',
  'helper.pathDirty': ' Unsaved changes.',
  'helper.degradedStrong': 'Degraded mode: ',
  'helper.degradedText':
    'The helper draws the floating window; while it is not running, Agent Island still works through the status bar counts, this console and system notifications. Click a list item to jump to its terminal, workspace or Bot chat.',
  'helper.unsignedStepsTitle': 'Allow steps for unsigned binaries',
  'platform.unsupported': 'Unsupported platform',
  'source.custom': 'Custom path',
  'source.cache': 'Cached build (verified)',
  'source.none': 'Not ready yet',
  'target.terminal': 'Open terminal',
  'target.workspace': 'Open workspace',
  'target.botChat': 'Open Bot chat',
  'bot.disabled': 'Disabled: the orca bot list is not polled.',
  'bot.pollError': 'Polling error: {error}',
  'bot.lastSuccess': ' (last success {time})',
  'bot.throttled': 'Island hidden and Orca in foreground: adaptively throttled to {seconds}s',
  'bot.lastPolled': 'Last polled {time}',
  'bot.neverPolled': 'Not polled yet',
  'elapsed.sec': '{n}s',
  'elapsed.minSec': '{m}m {s}s',
  'elapsed.min': '{m}m',
  'elapsed.hourMin': '{h}h {m}m',
  'elapsed.hour': '{h}h',
  'elapsed.dayHour': '{d}d {h}h',
  'elapsed.day': '{d}d',
  'rel.soon': 'soon',
  'rel.inMin': 'in {n}m',
  'rel.inHour': 'in {n}h',
  'rel.inDay': 'in {n}d',
  'rel.justNow': 'just now',
  'rel.secAgo': '{n}s ago',
  'rel.minAgo': '{n}m ago',
  'rel.hourAgo': '{n}h ago',
  'rel.dayAgo': '{n}d ago',
  'footer.privacy':
    'Agent Island collects no data: zero telemetry, no external links in the panel, no network listening ports; the worker only talks to the helper locally via stdin/stdout NDJSON.',
  'loading.connectTitle': 'Cannot connect to the Agent Island worker',
  'loading.retry': 'Retry connection',
  'loading.emptyTitle': 'No status yet',
  'loading.emptyText': 'The worker has not returned a state yet; click retry.',
  'loading.title': 'Loading Agent Island…',
  'loading.text': 'Fetching the current state from the plugin worker.',
  'fatal.noOrcaTitle': 'Open this console inside Orca',
  'fatal.noOrcaText':
    'The Agent Island console is a sandboxed Orca panel; it must be loaded through Orca’s plugin system before it can read state.',
  'panel.unknownError': 'Unknown error',
  'panel.invalidState': 'The worker returned an invalid state shape.',
  'panel.requestFailed': 'Request failed: {detail}',
  'panel.saveSettingsFailed': 'Failed to save settings.',
  'panel.islandOn': 'Floating island enabled.',
  'panel.islandOff': 'Floating island disabled (status bar and console remain available).',
  'panel.toggleIslandFailed': 'Failed to toggle the floating island.',
  'panel.scaleFailed': 'Failed to adjust the island size.',
  'panel.scaleReset': 'Island size reset to {percent}%.',
  'panel.scaleSaveFailed': 'Failed to save the island size.',
  'panel.positionReset': 'Reset to the centered dock edge.',
  'panel.positionResetFailed': 'Failed to reset the island position.',
  'panel.pathSaved': 'Custom helper path saved.',
  'panel.pathCleared': 'Custom helper path cleared.',
  'panel.pathSaveFailed': 'Failed to save the helper path.',
  'panel.pathClearedCache': 'Custom helper path cleared; using the cached build again.',
  'panel.pathClearFailed': 'Failed to clear the helper path.',
  'panel.helperStarted': 'Desktop floating island started.',
  'panel.helperStartFailed':
    'The helper could not start; check the helper status and error guidance.',
  'panel.helperRestarted': 'Helper started.',
  'panel.helperRestartFailed':
    'The helper did not start; check the helper status and error guidance.',
  'panel.refreshed': 'Agent and Bot status refreshed.',
  'panel.dismissFailed': 'Failed to clear unread items.',
  'panel.jumpPartial': 'Jumped, but some steps did not complete: {detail}',
  'panel.jumped': 'Jumped to the target.',
  'panel.jumpFailed': 'Jump failed.',
  'panel.visibilitySet': 'Visibility mode set to “{label}”.',
  'panel.dockSet': 'Dock position set to “{label}”.',
  'panel.languageSet': 'Interface language switched to “{label}”.',
  'panel.botMonitorOn': 'Orca Bot monitoring enabled.',
  'panel.botMonitorOff': 'Orca Bot monitoring disabled.',
  'panel.notificationsOn': 'System notifications enabled.',
  'panel.notificationsOff': 'System notifications disabled.',
  'statusBar.needsYou': "{count} needs you",
  'statusBar.done': '{count} done',
  'statusBar.working': '{count} working',
  'statusBar.text': 'Island · {parts}',
  'statusBar.running': 'Island running',
  'statusBar.offSuffix': ' · island off',
  'statusBar.tooltip': 'Agent Island · {helper}{off} · Click to toggle the floating island',
  'summary.downloading': 'Downloading helper…',
  'summary.verifying': 'Verifying SHA-256…',
  'summary.starting': 'Starting helper…',
  'summary.running': 'Running',
  'summary.ready': 'Ready (not running)',
  'summary.stopped': 'Stopped',
  'summary.error': 'Error',
  'summary.unsupported': 'Unsupported platform',
  'summary.manifestUnavailable': 'Manifest unavailable',
  'summary.idleManifest': 'Not downloaded · manifest unavailable',
  'summary.idleNone': 'Not downloaded',
  'summary.idleNotRunning': 'Not running',
  'notify.agentFailedTitle': 'Agent failed: {title}',
  'notify.agentFailedBody': 'The task did not finish; click Agent Island to see details.',
  'notify.agentDoneTitle': 'Agent finished: {title}',
  'notify.agentDoneBody': 'The task is complete; click Agent Island to see details.',
  'notify.agentBlockedTitle': 'Agent needs confirmation: {title}',
  'notify.agentWaitingTitle': 'Agent is waiting for input: {title}',
  'notify.agentAttentionBody': 'Click Agent Island to jump to the terminal.',
  'notify.botName': 'Orca Bot "{name}"',
  'notify.botFallback': 'Orca Bot',
  'notify.botNeedsYouTitle': '{bot} needs your confirmation{number}',
  'notify.botNeedsYouBody':
    'There is an item awaiting your decision; click Agent Island to review.',
  'command.toggleOff':
    'Agent Island floating island disabled (status bar and console remain available).',
  'command.toggleOn': 'Agent Island floating island enabled.',
  'command.toggleOnDegraded':
    'Agent Island is on, but the desktop floating island is not running: {summary}',
  'command.helperRestarted': 'Desktop floating-island helper restarted.',
  'command.helperNotStarted': 'Helper did not start: {detail}',
  'command.refreshed':
    'Agent Island refreshed: {needsYou} needs you, {working} working, {unreadDone} unread done, {total} items.',
  'command.consoleNotFound':
    'No loaded Agent Island plugin key was found; click the Agent Island icon in the right sidebar to open the console.',
  'command.consoleOpened': 'Agent Island console opened in the right sidebar.',
  'command.consoleOpenFailed':
    'Could not open the console automatically ({detail}); click the Agent Island icon in the right sidebar.',
  'error.actionFailed': 'Action failed: {detail}',
  'error.jumpFailed': 'Jump failed: {detail}',
  'error.itemNotFound': 'The item does not exist or has ended.',
  'error.noTarget': 'This item has no jump target.',
  'error.missingVisible': 'Missing visible parameter.',
  'error.invalidParams': 'Invalid parameter format.',
  'error.idRequired': 'id must be a non-empty string.',
  'error.allBoolean': 'all must be a boolean.',
  'error.missingItemId': 'Missing item id.',
  'error.invalidThemeInput': 'invalid_input: invalid parameter format.',
  'error.invalidThemeMode': 'invalid_input: mode must be light or dark.',
  'error.helperStartFailed': 'The helper could not start; check the status and error guidance below.',
  'error.helperNotStarted': 'The helper did not start; check the status and error guidance below.',
  'error.degradedReason':
    'Desktop floating-island helper is not running ({summary}); the status bar, console and system notifications still work.',
  'error.degradedWithError': '{title}: {message}',
  'settingsError.invalid': 'Invalid settings payload.',
  'settingsError.unknown': 'Unknown setting: {key}',
  'settingsError.visibility': 'Visibility must be when-minimized, when-unfocused or always.',
  'settingsError.dockEdge': 'Dock edge must be left, right, top or bottom.',
  'settingsError.boolean': '{key} must be a boolean.',
  'settingsError.pathString': 'helperBinaryPath must be a string.',
  'settingsError.pathTooLong': 'Helper path is too long.',
  'settingsError.scale': 'Island size must be between 0.6 and 1.3.',
  'settingsError.language': 'Language must be en, zh-CN, ko or ja.',
  'settingsError.empty': 'No settings to update.',
  "jump.invalidTarget": "Jump target is invalid: missing terminal, workspace or Bot chat information.",
  "jump.windowFocusFailed": "Could not restore the Orca window.",
  "jump.openBotChatFailed": "Failed to open the Bot chat.",
  "jump.openBotChatError": "Could not open the Bot chat: {message}",
  "jump.missingTerminalId": "The terminal target is missing terminalId.",
  "jump.noTerminalFocus": "This version of Orca does not provide terminal.focus",
  "jump.terminalFocusUnsupported": "This version of Orca does not support terminal.focus, and the target has no workspace to open.",
  "jump.terminalFocusNotAppliedDetail": "terminal.focus did not take effect (a newer focus request may have superseded it)",
  "jump.focusNotApplied": "Orca did not focus the target terminal; retry or open it directly in Orca.",
  "jump.focusTerminalError": "Could not focus the terminal: {message}",
  "jump.noWorkspaceOpen": "This version of Orca does not provide workspace.open, so the workspace cannot be opened.",
  "jump.fallbackWorkspaceDetail": "Fell back to opening the workspace",
  "jump.openWorkspaceError": "Could not open the workspace: {message}",
  "jump.host.not_permitted": "Orca does not allow this plugin to perform this jump.",
  "jump.host.unknown_method": "This version of Orca does not support this jump method.",
  "jump.host.capability_denied": "Missing workspace:write permission; cannot jump.",
  "jump.host.unavailable": "Orca is temporarily unavailable; please retry later.",
  "jump.host.timeout": "Orca timed out responding; please retry.",
  "jump.host.default": "Orca jump call failed.",
  "cli.error.notFound": "Could not find the orca CLI. Add orca to PATH or set ORCA_CLI_COMMAND.",
  "cli.error.notFoundLaunch": "Could not start the orca CLI.",
  "cli.error.timeout": "The orca CLI timed out.",
  "cli.error.outputTooLarge": "The orca CLI output exceeded the limit.",
  "cli.error.failed": "The orca CLI failed.",
  "cli.error.exitCode": "orca exited with code {code}",
  "cli.error.badOutput.bots": "orca bot list returned a malformed bot list.",
  "cli.error.badOutput.items": "orca bot item list returned a malformed item list.",
  "cli.error.badOutput.chats": "orca bot chats returned a malformed chat list.",
  "cli.error.badOutput.plugins": "orca plugin list returned a malformed plugin list.",
  "cli.error.badOutput.generic": "orca returned output that could not be parsed.",
  "cli.error.invalidBot": "No Orca Bot name was specified.",
  "cli.error.invalidChat": "The chat id is empty.",
  "cli.error.invalidPlugin": "No plugin key was specified.",
  "bot.errorSeparator": "; ",
  "error.codeSuffix": " ({code})",
  "tracker.terminalAgent": "Terminal Agent",
  "tracker.unnamedBotChat": "Untitled Bot chat",
  "tracker.botChatSubtitle": "Bot chat · {name}",
  "tracker.botItemFallbackTitle": "{name} item #{number}",
  "helper.steps.targetFallback": "the Helper executable",
  "helper.steps.mac.0": "Open System Settings → Privacy & Security, find the blocked orca-agent-island-helper at the bottom of Security, and click “Open Anyway”.",
  "helper.steps.mac.1": "If it is still blocked, open Terminal and run: xattr -dr com.apple.quarantine {quoted} (removes the download quarantine flag).",
  "helper.steps.mac.2": "Return to the Agent Island console and click “Re-detect / start helper” to confirm {target} can start.",
  "helper.steps.win.0": "Open Windows Security → Virus & threat protection → Protection history, find the blocked orca-agent-island-helper, and choose “Allow on device”.",
  "helper.steps.win.1": "If “Windows protected your PC” (SmartScreen) appears, click “More info” → “Run anyway”; if you trust this plugin you can also run in an elevated PowerShell: Add-MpPreference -ExclusionPath \"{dir}\".",
  "helper.steps.win.2": "Return to the Agent Island console and click “Re-detect / start helper” to confirm {target} can start.",
  "helper.steps.macChmod.0": "Open Terminal and run: chmod +x \"{path}\".",
  "helper.steps.macChmod.1": "Return to the Agent Island console and click “Re-detect / start helper”.",
  "helper.error.binaryMissing.title": "Helper executable not found",
  "helper.error.binaryMissing.message": "The Helper file does not exist; it may not be downloaded yet or was cleaned up. Download and enable the floating island again.",
  "helper.error.pathPrefix": "Path: {path}",
  "helper.error.macNotExecutable.title": "Helper is not executable",
  "helper.error.macNotExecutable.message": "The current user cannot execute this Helper file; check the file permissions and try again.",
  "helper.error.spawnFailed.title": "Could not start the Helper process",
  "helper.error.spawnFailed.message": "Error starting the Helper: {detail}",
  "helper.error.readyTimeout.title": "Helper startup timed out",
  "helper.error.readyTimeout.message": "The Helper started but did not send a ready handshake within the time limit. Click “Re-detect / start helper”.",
  "helper.error.gatekeeper.title": "macOS Gatekeeper blocked the unsigned Helper",
  "helper.error.gatekeeper.message": "The Helper is not notarized by Apple, so Gatekeeper blocks it and ends the process on first launch. Allow it using the three steps below, then retry.",
  "helper.error.smartScreen.title": "Windows SmartScreen blocked the unsigned Helper",
  "helper.error.defender.title": "Windows Defender / antivirus blocked the unsigned Helper",
  "helper.error.accessDenied.title": "Windows denied access to the unsigned Helper",
  "helper.error.windowsBlocked.message": "The Helper has no commercial code signature, so SmartScreen, Defender or a permission policy may block it on first launch. Allow it using the three steps below, then retry.",
  "helper.error.helperExited.title": "Helper exited unexpectedly",
  "helper.error.helperExited.message": "The Helper did not become ready after starting ({exit}).",
  "helper.error.helperExited.detailSuffix": " Details: {detail}",
  "helper.error.exitCode": "exit code {code}",
  "helper.error.signal": "signal {signal}",
  "helper.error.exitedEarly": "process exited early",
  "helper.error.customPathMissing.title": "Custom Helper path does not exist",
  "helper.error.customPathMissing.messageWithPath": "The custom Helper path does not exist: {path}. Check the path, or clear this setting to use the downloaded build.",
  "helper.error.customPathMissing.message": "The custom Helper path does not exist; check it or clear this setting to use the downloaded build.",
  "helper.error.customPathNotExecutable.title": "Custom Helper path is not executable",
  "helper.error.customPathNotExecutable.messageWithPath": "This path is not an executable file, or the current user has no permission to run it: {path}.",
  "helper.error.customPathNotExecutable.message": "The custom Helper path is not executable.",
  "helper.error.unsupported.title": "Desktop floating-island Helper is not supported on this platform yet",
  "helper.error.unsupported.message": "v0.1 only provides Helpers for Windows x64, macOS Apple Silicon (arm64) and macOS Intel (x64). The plugin still works through the status bar, console and system notifications.",
  "helper.error.cacheDirUnknown.title": "Could not determine the Helper cache directory",
  "helper.error.cacheDirUnknown.message": "LOCALAPPDATA or HOME is missing, so the user cache directory cannot be located.",
  "helper.error.cacheDirUnknown.messageShort": "LOCALAPPDATA or HOME is missing.",
  "helper.error.manifestCache.title": "Built-in SHA-256 manifest unavailable",
  "helper.error.manifestCache.message": "The cached Helper cannot be verified against the built-in SHA-256 manifest (digest is empty or invalid) and will not run. Check the release manifest or set a custom helperBinaryPath.",
  "helper.error.cacheChecksum.title": "Cached Helper verification failed",
  "helper.error.cacheChecksum.message": "The cached Helper does not match the built-in SHA-256 manifest; the file was deleted and will not run. Download it again.",
  "helper.error.manifestDownload.message": "The built-in SHA-256 manifest for this version is empty or invalid (placeholder); unverified files will not be downloaded or executed. Set a custom helperBinaryPath to a local build, or check the release manifest.",
  "helper.error.cacheMkdir.title": "Could not create the Helper cache directory",
  "helper.error.cacheMkdir.message": "Failed to create the cache directory: {detail}",
  "helper.error.cacheTempWrite.title": "Could not write the temporary file",
  "helper.error.cacheTempWrite.message": "Failed to save the downloaded file: {detail}",
  "helper.error.downloadChecksum.title": "Helper SHA-256 verification failed",
  "helper.error.downloadChecksum.message": "The downloaded file SHA-256 does not match the built-in manifest; the temporary file was deleted immediately and will not run. The download may have been tampered with, or the Release asset may not match the plugin version.",
  "helper.error.cacheSave.title": "Could not save the Helper",
  "helper.error.cacheSave.message": "Failed to move the verified file: {detail}",
  "helper.error.downloadTimeout.title": "Helper download timed out",
  "helper.error.downloadTimeout.message": "The download did not finish within {seconds} seconds; check the network and retry.",
  "helper.error.downloadFailed.title": "Failed to download the Helper",
  "helper.error.downloadFailed.message": "Error downloading the Helper: {detail}",
  "helper.error.preSpawnChecksum.message": "When re-checked before launch, the cached Helper did not match the built-in SHA-256 manifest; the file was deleted and will not run. Download it again.",
  "helper.error.downloadUntrusted.message": "The download URL is not trusted; the request was refused.",
  "helper.error.redirectMissing.message": "GitHub Releases returned HTTP {status} without a redirect location.",
  "helper.error.redirectTooMany.message": "Too many download redirects (more than {max}); refusing to continue.",
  "helper.error.redirectInvalid.message": "The download redirect location is invalid; refusing to continue.",
  "helper.error.redirectUntrusted.message": "The download was redirected to an untrusted address; refusing to continue: {origin}",
  "helper.error.downloadHttp.message": "GitHub Releases returned HTTP {status}{statusText}. Check the network connection or retry later.",
  "helper.error.downloadTooLarge.title": "Downloaded Helper is too large",
  "helper.error.downloadTooLarge.message": "The download exceeds the size limit; saving and execution were refused.",
  "helper.error.downloadEmpty.title": "Downloaded Helper is empty",
  "helper.error.downloadEmpty.message": "The download was a 0-byte file; saving and execution were refused.",
  "helper.error.report.title": "Helper reported an error",
  "helper.error.exitedAfterReady.title": "Helper exited",
  "helper.error.exitedAfterReady.message": "The Helper process exited unexpectedly ({exit}). The plugin fell back to the status bar + console + system notifications; click “Re-detect / start helper” to retry.",
  "item.tokens.one": "{count} token",
  "item.tokens.other": "{count} tokens",
  "item.messages.one": "{count} message",
  "item.messages.other": "{count} messages",
  "items.subtitle.one": "{total} item",
  "items.subtitle.other": "{total} items",
  "bot.monitored.bots.one": "Monitoring {bots} bot",
  "bot.monitored.bots.other": "Monitoring {bots} bots",
  "bot.monitored.items.one": "{items} visible item",
  "bot.monitored.items.other": "{items} visible items",
  "helper.steps.pathFallback": "Helper path",
  "helper.error.exitNone": "no exit information",
}

const KO: Record<MessageKey, string> = {
  'lang.label': '인터페이스 언어',
  'lang.hint':
    '콘솔, 상태 표시줄, 데스크톱 알림 및 플로팅 아일랜드 Helper의 표시 언어입니다. 기본값은 중국어 간체입니다.',
  'topbar.running': '플로팅 아일랜드 실행 중',
  'topbar.degraded': '저하 모드',
  'topbar.subtitle': 'v0.1.1 · 프로토콜 v{version} · {platform}',
  'topbar.refresh': '상태 새로고침',
  'topbar.refreshing': '새로고침 중…',
  'notice.dismiss': '알림 닫기',
  'banner.text':
    '데스크톱 플로팅 아일랜드 Helper가 실행 중이 아닙니다. 상태 표시줄 카운트, 이 콘솔 및 시스템 알림은 계속 사용할 수 있습니다.',
  'banner.viewHelper': 'Helper 보기',
  'kpi.working': '실행 중',
  'kpi.workingSub': '작업 실행 중',
  'kpi.workingSubIdle': '실행 중인 Agent 없음',
  'kpi.needsYou': '확인 필요',
  'kpi.needsYouSub': '확인 필요 {blocked} · 대기 {waiting}',
  'kpi.done': '완료',
  'kpi.unreadSub': '읽지 않음 {count}개',
  'kpi.allSeen': '모두 확인함',
  'kpi.failed': '실패',
  'kpi.failedHint': '실패 원인을 확인하세요',
  'kpi.failedNone': '실패 없음',
  'item.untitled': '제목 없는 작업',
  'item.unread': '읽지 않음',
  'item.jump': '이동',
  'item.markRead': '읽음으로 표시',
  'group.attention': '처리 필요',
  'group.working': '실행 중',
  'group.finished': '완료 및 실패',
  'items.empty':
    '플로팅 아일랜드가 조용합니다. 현재 실행 중이거나 확인이 필요하거나 완료된 Agent / Bot 항목이 없습니다.',
  'items.title': '실시간 개요',
  'items.subtitleBot': ' · Orca Bot 포함',
  'items.dismissAll': '모두 읽음으로 표시({count})',
  'settings.title': '플로팅 아일랜드 제어',
  'settings.on': '켜짐',
  'settings.off': '꺼짐',
  'settings.enableIsland': '플로팅 아일랜드 사용',
  'settings.enableIslandHintOn':
    '마스터 스위치가 켜져 있습니다. Helper 실행 중에는 표시 시점에 따라 자동으로 표시/숨김됩니다.',
  'settings.enableIslandHintOff':
    '꺼짐: 데스크톱 플로팅 창을 표시하지 않습니다. 상태 표시줄, 콘솔 및 시스템 알림은 계속 사용할 수 있습니다.',
  'settings.visibility': '표시 시점',
  'settings.visibilityHint.when-minimized':
    'Orca 창이 최소화되거나 가려진 경우에만 플로팅 아일랜드를 표시합니다.',
  'settings.visibilityHint.when-unfocused':
    'Orca가 화면에 있지만 포커스를 잃었을 때 플로팅 아일랜드를 표시합니다.',
  'settings.visibilityHint.always':
    'Orca가 포그라운드에 있든 없든 항상 플로팅 아일랜드를 표시합니다.',
  'settings.dock': '도킹 위치',
  'settings.dockHint.left': '플로팅 아일랜드가 화면 왼쪽 가장자리에 붙습니다.',
  'settings.dockHint.right': '플로팅 아일랜드가 화면 오른쪽 가장자리에 붙습니다.',
  'settings.dockHint.top': '플로팅 아일랜드가 화면 상단 중앙에 붙습니다.',
  'settings.dockHint.bottom': '플로팅 아일랜드가 화면 하단 중앙에 붙습니다.',
  'settings.dockHint.custom':
    '현재 사용자 지정 드래그 위치({x}, {y})입니다. 도킹 가장자리를 선택하거나 중앙으로 재설정하면 다시 붙습니다.',
  'settings.resetPosition': '중앙으로 재설정',
  'settings.scale': '플로팅 아일랜드 크기',
  'settings.scaleHint':
    '데스크톱 플로팅 아일랜드의 표시 크기를 조정합니다(60%–130%, 기본 80%). 드래그하면 즉시 적용됩니다.',
  'settings.reset': '재설정',
  'settings.botMonitor': 'Orca Bot 모니터링',
  'settings.notifications': '시스템 알림',
  'settings.notificationsHintOn':
    'Agent가 완료, 실패 또는 확인이 필요하거나 Bot이 결정을 요청할 때 시스템 알림을 보냅니다.',
  'settings.notificationsHintOff': '꺼짐: 시스템 알림을 보내지 않습니다.',
  'visibility.when-minimized': 'Orca 최소화 시에만',
  'visibility.when-unfocused': 'Orca 포커스 상실 시',
  'visibility.always': '항상 표시',
  'dock.left': '왼쪽',
  'dock.right': '오른쪽',
  'dock.top': '상단',
  'dock.bottom': '하단',
  'state.working': '실행 중',
  'state.blocked': '확인 필요',
  'state.waiting': '대기 중',
  'state.done': '완료',
  'state.failed': '실패',
  'phase.idle': '다운로드 안 됨',
  'phase.downloading': '다운로드 중',
  'phase.verifying': '검증 중',
  'phase.ready': '준비됨',
  'phase.starting': '시작 중',
  'phase.running': '실행 중',
  'phase.stopped': '중지됨',
  'phase.error': '오류',
  'helper.title': '데스크톱 플로팅 아일랜드 Helper',
  'helper.running': '실행 중',
  'helper.notRunning': '실행 안 됨',
  'helper.platform': '플랫폼',
  'helper.version': '버전',
  'helper.source': '출처',
  'helper.processState': '프로세스 상태',
  'helper.executable': '실행 파일',
  'helper.manifest': '내장 SHA-256 목록',
  'helper.unsupportedSuffix': ' (지원되지 않음)',
  'helper.manifestUnavailable': '사용 불가 — 내장 SHA-256 목록이 비어 있거나 유효하지 않음',
  'helper.manifestWarningStrong': '내장 SHA-256 검증 목록을 사용할 수 없음: ',
  'helper.manifestWarningText':
    '현재 버전의 내장 SHA-256 검증 목록이 비어 있거나 유효하지 않습니다. “플로팅 아일랜드 다운로드 및 사용”을 클릭하면 명확히 안내하고 다운로드를 거부하며, 검증되지 않은 파일은 절대 다운로드하거나 실행하지 않습니다. 릴리스 목록을 확인하거나 아래에 로컬에서 빌드한 Helper 경로를 입력해 디버그하세요.',
  'helper.downloadWithCustom': '플로팅 아일랜드 사용',
  'helper.download': '플로팅 아일랜드 다운로드 및 사용',
  'helper.downloading': '다운로드 중…',
  'helper.verifying': 'SHA-256 검증 중…',
  'helper.starting': '시작 중…',
  'helper.processing': '처리 중…',
  'helper.restart': 'Helper 재시작',
  'helper.redetect': '다시 감지 / Helper 시작',
  'helper.pathLabel': '사용자 지정 Helper 경로(고급)',
  'helper.pathPlaceholder':
    '예: C:\\Tools\\orca-agent-island-helper.exe 또는 /usr/local/bin/orca-agent-island-helper',
  'helper.savePath': '경로 저장',
  'helper.clear': '지우기',
  'helper.pathHint':
    '값이 있으면 해당 실행 파일을 직접 사용하고 다운로드와 SHA-256 검증을 건너뜁니다(로컬 자체 빌드 디버그 전용). 비워 두면 검증된 캐시 버전을 사용합니다.',
  'helper.pathDirty': ' 저장하지 않은 변경 사항이 있습니다.',
  'helper.degradedStrong': '저하 모드 설명: ',
  'helper.degradedText':
    'Helper가 데스크톱 플로팅 창을 그립니다. Helper가 실행되지 않아도 Agent Island는 상태 표시줄 카운트, 이 콘솔 및 시스템 알림으로 계속 작동합니다. 목록 항목을 클릭하면 해당 터미널, 작업 공간 또는 Bot 대화로 이동합니다.',
  'helper.unsignedStepsTitle': '서명되지 않은 바이너리 허용 단계',
  'platform.unsupported': '지원되지 않는 플랫폼',
  'source.custom': '사용자 지정 경로',
  'source.cache': '캐시 버전(검증됨)',
  'source.none': '아직 준비되지 않음',
  'target.terminal': '터미널로 이동',
  'target.workspace': '작업 공간 열기',
  'target.botChat': 'Bot 대화 열기',
  'bot.disabled': '꺼짐: orca bot 목록을 폴링하지 않습니다.',
  'bot.pollError': '폴링 오류: {error}',
  'bot.lastSuccess': ' (마지막 성공 {time})',
  'bot.throttled': '플로팅 아일랜드가 숨겨지고 Orca가 포그라운드임: 적응형으로 {seconds}초로 주기 완화',
  'bot.lastPolled': '마지막 폴링 {time}',
  'bot.neverPolled': '아직 폴링하지 않음',
  'elapsed.sec': '{n}초',
  'elapsed.minSec': '{m}분 {s}초',
  'elapsed.min': '{m}분',
  'elapsed.hourMin': '{h}시간 {m}분',
  'elapsed.hour': '{h}시간',
  'elapsed.dayHour': '{d}일 {h}시간',
  'elapsed.day': '{d}일',
  'rel.soon': '곧',
  'rel.inMin': '{n}분 후',
  'rel.inHour': '{n}시간 후',
  'rel.inDay': '{n}일 후',
  'rel.justNow': '방금',
  'rel.secAgo': '{n}초 전',
  'rel.minAgo': '{n}분 전',
  'rel.hourAgo': '{n}시간 전',
  'rel.dayAgo': '{n}일 전',
  'footer.privacy':
    'Agent Island는 어떤 데이터도 수집하지 않습니다. 텔레메트리 없음, 패널 외부 링크 없음, 네트워크 수신 포트 없음. Worker는 로컬 stdin/stdout NDJSON으로만 Helper와 통신합니다.',
  'loading.connectTitle': 'Agent Island worker에 연결할 수 없습니다',
  'loading.retry': '연결 다시 시도',
  'loading.emptyTitle': '상태 없음',
  'loading.emptyText': 'worker가 아직 상태를 반환하지 않았습니다. 다시 시도를 클릭하세요.',
  'loading.title': 'Agent Island 로드 중…',
  'loading.text': '플러그인 worker에서 현재 상태를 가져오는 중입니다.',
  'fatal.noOrcaTitle': 'Orca 안에서 이 콘솔을 여세요',
  'fatal.noOrcaText':
    'Agent Island 콘솔은 샌드박스로 보호되는 Orca 패널이며, 상태를 읽으려면 Orca 플러그인 시스템을 통해 로드되어야 합니다.',
  'panel.unknownError': '알 수 없는 오류',
  'panel.invalidState': 'worker가 반환한 상태 형식이 유효하지 않습니다.',
  'panel.requestFailed': '요청 실패: {detail}',
  'panel.saveSettingsFailed': '설정 저장에 실패했습니다.',
  'panel.islandOn': '플로팅 아일랜드가 켜졌습니다.',
  'panel.islandOff': '플로팅 아일랜드가 꺼졌습니다(상태 표시줄과 콘솔은 계속 사용 가능).',
  'panel.toggleIslandFailed': '플로팅 아일랜드 전환에 실패했습니다.',
  'panel.scaleFailed': '플로팅 아일랜드 크기 조정에 실패했습니다.',
  'panel.scaleReset': '플로팅 아일랜드 크기가 {percent}%로 재설정되었습니다.',
  'panel.scaleSaveFailed': '플로팅 아일랜드 크기 저장에 실패했습니다.',
  'panel.positionReset': '도킹 가장자리 중앙으로 재설정되었습니다.',
  'panel.positionResetFailed': '플로팅 아일랜드 위치 재설정에 실패했습니다.',
  'panel.pathSaved': '사용자 지정 Helper 경로가 저장되었습니다.',
  'panel.pathCleared': '사용자 지정 Helper 경로가 지워졌습니다.',
  'panel.pathSaveFailed': 'Helper 경로 저장에 실패했습니다.',
  'panel.pathClearedCache': '사용자 지정 Helper 경로가 지워져 캐시 버전을 다시 사용합니다.',
  'panel.pathClearFailed': 'Helper 경로 지우기에 실패했습니다.',
  'panel.helperStarted': '데스크톱 플로팅 아일랜드가 시작되었습니다.',
  'panel.helperStartFailed': 'Helper가 시작되지 않았습니다. Helper 상태와 오류 안내를 확인하세요.',
  'panel.helperRestarted': 'Helper가 시작되었습니다.',
  'panel.helperRestartFailed': 'Helper가 시작되지 않았습니다. Helper 상태와 오류 안내를 확인하세요.',
  'panel.refreshed': 'Agent 및 Bot 상태를 새로고침했습니다.',
  'panel.dismissFailed': '읽지 않음 항목 지우기에 실패했습니다.',
  'panel.jumpPartial': '이동했지만 일부 단계가 완료되지 않았습니다: {detail}',
  'panel.jumped': '대상 위치로 이동했습니다.',
  'panel.jumpFailed': '이동에 실패했습니다.',
  'panel.visibilitySet': "표시 시점을 다음으로 설정했습니다: “{label}”",
  'panel.dockSet': "도킹 위치를 다음으로 설정했습니다: “{label}”",
  'panel.languageSet': "인터페이스 언어를 다음으로 전환했습니다: “{label}”",
  'panel.botMonitorOn': 'Orca Bot 모니터링이 켜졌습니다.',
  'panel.botMonitorOff': 'Orca Bot 모니터링이 꺼졌습니다.',
  'panel.notificationsOn': '시스템 알림이 켜졌습니다.',
  'panel.notificationsOff': '시스템 알림이 꺼졌습니다.',
  'statusBar.needsYou': '{count} 확인 필요',
  'statusBar.done': '{count} 완료',
  'statusBar.working': '{count} 실행 중',
  'statusBar.text': 'Island · {parts}',
  'statusBar.running': '플로팅 아일랜드 실행 중',
  'statusBar.offSuffix': ' · 플로팅 아일랜드 꺼짐',
  'statusBar.tooltip': 'Agent Island · {helper}{off} · 클릭하여 플로팅 아일랜드 표시 전환',
  'summary.downloading': 'Helper 다운로드 중…',
  'summary.verifying': 'SHA-256 검증 중…',
  'summary.starting': 'Helper 시작 중…',
  'summary.running': '실행 중',
  'summary.ready': '준비됨(실행 안 됨)',
  'summary.stopped': '중지됨',
  'summary.error': '오류',
  'summary.unsupported': '현재 플랫폼 미지원',
  'summary.manifestUnavailable': '검증 목록 사용 불가',
  'summary.idleManifest': '다운로드 안 됨 · 검증 목록 사용 불가',
  'summary.idleNone': '다운로드 안 됨',
  'summary.idleNotRunning': '실행 안 됨',
  'notify.agentFailedTitle': 'Agent 실패: {title}',
  'notify.agentFailedBody': '작업이 완료되지 않았습니다. Agent Island를 클릭해 자세히 보세요.',
  'notify.agentDoneTitle': 'Agent 완료: {title}',
  'notify.agentDoneBody': '작업이 완료되었습니다. Agent Island를 클릭해 자세히 보세요.',
  'notify.agentBlockedTitle': 'Agent 확인 필요: {title}',
  'notify.agentWaitingTitle': 'Agent 입력 대기 중: {title}',
  'notify.agentAttentionBody': 'Agent Island를 클릭해 해당 터미널로 이동하세요.',
  'notify.botName': 'Orca Bot "{name}"',
  'notify.botFallback': 'Orca Bot',
  'notify.botNeedsYouTitle': '{bot} 확인 필요{number}',
  'notify.botNeedsYouBody': '확인이 필요한 항목이 있습니다. Agent Island를 클릭해 확인하세요.',
  'command.toggleOff':
    'Agent Island 플로팅 아일랜드가 꺼졌습니다(상태 표시줄과 콘솔은 계속 사용 가능).',
  'command.toggleOn': 'Agent Island 플로팅 아일랜드가 켜졌습니다.',
  'command.toggleOnDegraded':
    'Agent Island가 켜졌지만 데스크톱 플로팅 아일랜드가 실행되지 않았습니다: {summary}',
  'command.helperRestarted': '데스크톱 플로팅 아일랜드 Helper가 재시작되었습니다.',
  'command.helperNotStarted': 'Helper가 시작되지 않았습니다: {detail}',
  'command.refreshed':
    'Agent Island 새로고침됨: 확인 필요 {needsYou}, 실행 중 {working}, 완료 미확인 {unreadDone}, 항목 {total}.',
  'command.consoleNotFound':
    '로드된 Agent Island 플러그인 key를 찾을 수 없습니다. 오른쪽 사이드바의 Agent Island 아이콘을 클릭해 콘솔을 여세요.',
  'command.consoleOpened': '오른쪽 사이드바에서 Agent Island 콘솔을 열었습니다.',
  'command.consoleOpenFailed':
    '콘솔을 자동으로 열 수 없습니다({detail}). 오른쪽 사이드바의 Agent Island 아이콘을 클릭하세요.',
  'error.actionFailed': '작업 실패: {detail}',
  'error.jumpFailed': '이동 실패: {detail}',
  'error.itemNotFound': '항목이 존재하지 않거나 이미 종료되었습니다.',
  'error.noTarget': '이 항목에는 이동할 대상이 없습니다.',
  'error.missingVisible': 'visible 매개변수가 없습니다.',
  'error.invalidParams': '매개변수 형식이 유효하지 않습니다.',
  'error.idRequired': 'id는 비어 있지 않은 문자열이어야 합니다.',
  'error.allBoolean': 'all은 불리언이어야 합니다.',
  'error.missingItemId': '항목 id가 없습니다.',
  'error.invalidThemeInput': 'invalid_input: 매개변수 형식이 유효하지 않습니다.',
  'error.invalidThemeMode': 'invalid_input: mode는 light 또는 dark여야 합니다.',
  'error.helperStartFailed': 'Helper가 시작되지 않았습니다. 아래 상태와 오류 안내를 확인하세요.',
  'error.helperNotStarted': 'Helper가 시작되지 않았습니다. 아래 상태와 오류 안내를 확인하세요.',
  'error.degradedReason':
    '데스크톱 플로팅 아일랜드 Helper가 실행 중이 아닙니다({summary}). 상태 표시줄, 콘솔 및 시스템 알림은 계속 작동합니다.',
  'error.degradedWithError': '{title}: {message}',
  'settingsError.invalid': '설정 매개변수 형식이 유효하지 않습니다.',
  'settingsError.unknown': '알 수 없는 설정 항목: {key}',
  'settingsError.visibility': '표시 시점은 when-minimized, when-unfocused 또는 always여야 합니다.',
  'settingsError.dockEdge': '도킹 가장자리는 left, right, top 또는 bottom이어야 합니다.',
  'settingsError.boolean': '{key}는 불리언이어야 합니다.',
  'settingsError.pathString': 'helperBinaryPath는 문자열이어야 합니다.',
  'settingsError.pathTooLong': 'Helper 경로가 너무 깁니다.',
  'settingsError.scale': '플로팅 아일랜드 크기는 0.6에서 1.3 사이여야 합니다.',
  'settingsError.language': '인터페이스 언어는 en, zh-CN, ko 또는 ja여야 합니다.',
  'settingsError.empty': '업데이트할 설정 항목이 없습니다.',
  "jump.invalidTarget": "점프 대상이 유효하지 않습니다. 터미널, 작업 공간 또는 Bot 대화 정보가 없습니다.",
  "jump.windowFocusFailed": "Orca 창을 복원할 수 없습니다.",
  "jump.openBotChatFailed": "Bot 대화를 열지 못했습니다.",
  "jump.openBotChatError": "Bot 대화를 열 수 없습니다: {message}",
  "jump.missingTerminalId": "터미널 대상에 terminalId가 없습니다.",
  "jump.noTerminalFocus": "현재 Orca는 terminal.focus를 제공하지 않습니다",
  "jump.terminalFocusUnsupported": "현재 Orca 버전은 terminal.focus를 지원하지 않으며 대상에 열 수 있는 작업 공간이 없습니다.",
  "jump.terminalFocusNotAppliedDetail": "terminal.focus가 적용되지 않았습니다(더 최신 포커스 요청이 덮어썼을 수 있음)",
  "jump.focusNotApplied": "Orca가 대상 터미널에 포커스를 맞추지 못했습니다. 다시 시도하거나 Orca에서 직접 여세요.",
  "jump.focusTerminalError": "터미널에 포커스를 맞출 수 없습니다: {message}",
  "jump.noWorkspaceOpen": "현재 Orca 버전은 workspace.open을 제공하지 않아 작업 공간으로 이동할 수 없습니다.",
  "jump.fallbackWorkspaceDetail": "작업 공간 열기로 대체했습니다",
  "jump.openWorkspaceError": "작업 공간을 열 수 없습니다: {message}",
  "jump.host.not_permitted": "Orca가 이 플러그인의 점프를 허용하지 않습니다.",
  "jump.host.unknown_method": "현재 Orca 버전은 이 점프 방식을 지원하지 않습니다.",
  "jump.host.capability_denied": "workspace:write 권한이 없어 점프할 수 없습니다.",
  "jump.host.unavailable": "Orca를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도하세요.",
  "jump.host.timeout": "Orca 응답 시간이 초과되었습니다. 다시 시도하세요.",
  "jump.host.default": "Orca 점프 호출에 실패했습니다.",
  "cli.error.notFound": "orca 명령줄을 찾을 수 없습니다. orca를 PATH에 추가하거나 ORCA_CLI_COMMAND를 설정하세요.",
  "cli.error.notFoundLaunch": "orca 명령줄을 시작할 수 없습니다.",
  "cli.error.timeout": "orca 명령줄 실행 시간이 초과되었습니다.",
  "cli.error.outputTooLarge": "orca 명령줄 출력이 한도를 초과했습니다.",
  "cli.error.failed": "orca 명령줄 실행에 실패했습니다.",
  "cli.error.exitCode": "orca 종료 코드 {code}",
  "cli.error.badOutput.bots": "orca bot list가 잘못된 Bot 목록을 반환했습니다.",
  "cli.error.badOutput.items": "orca bot item list가 잘못된 항목 목록을 반환했습니다.",
  "cli.error.badOutput.chats": "orca bot chats가 잘못된 대화 목록을 반환했습니다.",
  "cli.error.badOutput.plugins": "orca plugin list가 잘못된 플러그인 목록을 반환했습니다.",
  "cli.error.badOutput.generic": "orca가 해석할 수 없는 출력을 반환했습니다.",
  "cli.error.invalidBot": "Orca Bot 이름이 지정되지 않았습니다.",
  "cli.error.invalidChat": "대화 id가 비어 있습니다.",
  "cli.error.invalidPlugin": "플러그인 key가 지정되지 않았습니다.",
  "bot.errorSeparator": "; ",
  "error.codeSuffix": " ({code})",
  "tracker.terminalAgent": "터미널 Agent",
  "tracker.unnamedBotChat": "이름 없는 Bot 대화",
  "tracker.botChatSubtitle": "Bot 대화 · {name}",
  "tracker.botItemFallbackTitle": "{name} 항목 #{number}",
  "helper.steps.targetFallback": "Helper 실행 파일",
  "helper.steps.mac.0": "「시스템 설정」→「개인정보 보호 및 보안」을 열고 「보안」 하단에서 차단된 orca-agent-island-helper를 찾아 「그래도 열기」를 클릭하세요.",
  "helper.steps.mac.1": "여전히 차단되면 「터미널」을 열고 다음을 실행하세요: xattr -dr com.apple.quarantine {quoted}(다운로드 격리 표시 제거).",
  "helper.steps.mac.2": "Agent Island 콘솔로 돌아가 「다시 감지 / Helper 시작」을 클릭하고 {target} 실행 가능 여부를 확인하세요.",
  "helper.steps.win.0": "「Windows 보안」→「바이러스 및 위협 방지」→「보호 기록」을 열고 차단된 orca-agent-island-helper를 찾아 「기기에서 허용」을 선택하세요.",
  "helper.steps.win.1": "「Windows가 PC를 보호했습니다」(SmartScreen)가 나타나면 「추가 정보」→「그래도 실행」을 클릭하세요. 이 플러그인을 신뢰한다면 관리자 PowerShell에서 다음을 실행할 수도 있습니다: Add-MpPreference -ExclusionPath \"{dir}\".",
  "helper.steps.win.2": "Agent Island 콘솔로 돌아가 「다시 감지 / Helper 시작」을 클릭하고 {target} 실행 가능 여부를 확인하세요.",
  "helper.steps.macChmod.0": "「터미널」을 열고 다음을 실행하세요: chmod +x \"{path}\".",
  "helper.steps.macChmod.1": "Agent Island 콘솔로 돌아가 「다시 감지 / Helper 시작」을 클릭하세요.",
  "helper.error.binaryMissing.title": "Helper 실행 파일을 찾을 수 없음",
  "helper.error.binaryMissing.message": "Helper 파일이 없습니다. 아직 다운로드되지 않았거나 삭제되었을 수 있습니다. 플로팅 아일랜드를 다시 다운로드하여 사용하세요.",
  "helper.error.pathPrefix": "경로: {path}",
  "helper.error.macNotExecutable.title": "Helper 실행 권한 없음",
  "helper.error.macNotExecutable.message": "현재 사용자가 이 Helper 파일을 실행할 수 없습니다. 파일 권한을 확인한 후 다시 시도하세요.",
  "helper.error.spawnFailed.title": "Helper 프로세스를 시작할 수 없음",
  "helper.error.spawnFailed.message": "Helper 시작 중 오류: {detail}",
  "helper.error.readyTimeout.title": "Helper 시작 시간 초과",
  "helper.error.readyTimeout.message": "Helper가 시작되었지만 제한 시간 내에 ready 핸드셰이크를 보내지 않았습니다. 「다시 감지 / Helper 시작」을 클릭하세요.",
  "helper.error.gatekeeper.title": "macOS Gatekeeper가 서명되지 않은 Helper를 차단했습니다",
  "helper.error.gatekeeper.message": "Helper가 Apple 공증을 받지 않아 처음 실행할 때 Gatekeeper가 차단하고 프로세스를 종료합니다. 아래 세 단계로 허용한 후 다시 시도하세요.",
  "helper.error.smartScreen.title": "Windows SmartScreen이 서명되지 않은 Helper를 차단했습니다",
  "helper.error.defender.title": "Windows Defender / 백신이 서명되지 않은 Helper를 차단했습니다",
  "helper.error.accessDenied.title": "Windows가 서명되지 않은 Helper에 대한 접근을 거부했습니다",
  "helper.error.windowsBlocked.message": "Helper에 상용 코드 서명이 없어 처음 실행할 때 SmartScreen, Defender 또는 권한 정책이 차단할 수 있습니다. 아래 세 단계로 허용한 후 다시 시도하세요.",
  "helper.error.helperExited.title": "Helper가 비정상 종료됨",
  "helper.error.helperExited.message": "Helper가 시작 후 준비 상태에 도달하지 못했습니다({exit}).",
  "helper.error.helperExited.detailSuffix": " 세부 정보: {detail}",
  "helper.error.exitCode": "종료 코드 {code}",
  "helper.error.signal": "시그널 {signal}",
  "helper.error.exitedEarly": "프로세스 조기 종료",
  "helper.error.customPathMissing.title": "사용자 지정 Helper 경로가 존재하지 않음",
  "helper.error.customPathMissing.messageWithPath": "사용자 지정 Helper 경로가 존재하지 않습니다: {path}. 경로를 확인하거나 이 설정을 지우고 다운로드 버전을 사용하세요.",
  "helper.error.customPathMissing.message": "사용자 지정 Helper 경로가 존재하지 않습니다. 경로를 확인하거나 설정을 지우고 다운로드 버전을 사용하세요.",
  "helper.error.customPathNotExecutable.title": "사용자 지정 Helper 경로를 실행할 수 없음",
  "helper.error.customPathNotExecutable.messageWithPath": "이 경로는 실행 파일이 아니거나 현재 사용자에게 실행 권한이 없습니다: {path}.",
  "helper.error.customPathNotExecutable.message": "사용자 지정 Helper 경로를 실행할 수 없습니다.",
  "helper.error.unsupported.title": "현재 플랫폼은 데스크톱 플로팅 아일랜드 Helper를 아직 지원하지 않습니다",
  "helper.error.unsupported.message": "v0.1은 Windows x64, macOS Apple Silicon (arm64), macOS Intel (x64)용 Helper만 제공합니다. 플러그인은 상태 표시줄, 콘솔 및 시스템 알림으로 계속 작동합니다.",
  "helper.error.cacheDirUnknown.title": "Helper 캐시 디렉터리를 확인할 수 없음",
  "helper.error.cacheDirUnknown.message": "LOCALAPPDATA 또는 HOME 환경 변수가 없어 사용자 캐시 디렉터리를 찾을 수 없습니다.",
  "helper.error.cacheDirUnknown.messageShort": "LOCALAPPDATA 또는 HOME 환경 변수가 없습니다.",
  "helper.error.manifestCache.title": "내장 SHA-256 검증 목록을 사용할 수 없음",
  "helper.error.manifestCache.message": "캐시된 Helper가 내장 SHA-256 목록(요약이 비어 있거나 유효하지 않음)으로 검증되지 않아 실행되지 않습니다. 릴리스 목록을 확인하거나 사용자 지정 helperBinaryPath를 설정하세요.",
  "helper.error.cacheChecksum.title": "캐시된 Helper 검증 실패",
  "helper.error.cacheChecksum.message": "캐시된 Helper가 내장 SHA-256 목록과 일치하지 않아 파일이 삭제되었고 실행이 거부되었습니다. 다시 다운로드하세요.",
  "helper.error.manifestDownload.message": "현재 버전의 내장 SHA-256 검증 목록이 비어 있거나 유효하지 않습니다(자리 표시자). 검증되지 않은 파일은 다운로드하거나 실행하지 않습니다. 사용자 지정 helperBinaryPath를 로컬 빌드로 설정하거나 릴리스 목록을 확인하세요.",
  "helper.error.cacheMkdir.title": "Helper 캐시 디렉터리를 만들 수 없음",
  "helper.error.cacheMkdir.message": "캐시 디렉터리 생성 실패: {detail}",
  "helper.error.cacheTempWrite.title": "임시 파일을 쓸 수 없음",
  "helper.error.cacheTempWrite.message": "다운로드한 파일 저장 실패: {detail}",
  "helper.error.downloadChecksum.title": "Helper SHA-256 검증 실패",
  "helper.error.downloadChecksum.message": "다운로드한 파일의 SHA-256이 내장 목록과 일치하지 않아 임시 파일을 즉시 삭제하고 실행을 거부했습니다. 다운로드가 변조되었거나 Release 자산이 플러그인 버전과 맞지 않을 수 있습니다.",
  "helper.error.cacheSave.title": "Helper를 저장할 수 없음",
  "helper.error.cacheSave.message": "검증된 파일 이동 실패: {detail}",
  "helper.error.downloadTimeout.title": "Helper 다운로드 시간 초과",
  "helper.error.downloadTimeout.message": "{seconds}초 안에 다운로드가 완료되지 않았습니다. 네트워크를 확인한 후 다시 시도하세요.",
  "helper.error.downloadFailed.title": "Helper 다운로드 실패",
  "helper.error.downloadFailed.message": "Helper 다운로드 중 오류: {detail}",
  "helper.error.preSpawnChecksum.message": "실행 직전 재검증에서 캐시된 Helper가 내장 SHA-256 목록과 일치하지 않아 파일이 삭제되었고 실행이 거부되었습니다. 다시 다운로드하세요.",
  "helper.error.downloadUntrusted.message": "다운로드 주소를 신뢰할 수 없어 요청을 거부했습니다.",
  "helper.error.redirectMissing.message": "GitHub Releases가 HTTP {status}를 반환했지만 리디렉션 주소가 없습니다.",
  "helper.error.redirectTooMany.message": "다운로드 리디렉션이 너무 많습니다({max}회 초과). 계속하지 않습니다.",
  "helper.error.redirectInvalid.message": "다운로드 리디렉션 주소가 유효하지 않아 계속하지 않습니다.",
  "helper.error.redirectUntrusted.message": "다운로드가 신뢰할 수 없는 주소로 리디렉션되어 계속하지 않습니다: {origin}",
  "helper.error.downloadHttp.message": "GitHub Releases가 HTTP {status}{statusText}를 반환했습니다. 네트워크 연결을 확인하거나 잠시 후 다시 시도하세요.",
  "helper.error.downloadTooLarge.title": "다운로드한 Helper가 너무 큼",
  "helper.error.downloadTooLarge.message": "다운로드 내용이 크기 한도를 초과하여 저장과 실행을 거부했습니다.",
  "helper.error.downloadEmpty.title": "다운로드한 Helper가 비어 있음",
  "helper.error.downloadEmpty.message": "다운로드 결과가 0바이트 파일이어서 저장과 실행을 거부했습니다.",
  "helper.error.report.title": "Helper가 오류를 보고함",
  "helper.error.exitedAfterReady.title": "Helper가 종료됨",
  "helper.error.exitedAfterReady.message": "Helper 프로세스가 예기치 않게 종료되었습니다({exit}). 플러그인은 상태 표시줄 + 콘솔 + 시스템 알림으로 저하되었습니다. 「다시 감지 / Helper 시작」을 클릭하면 다시 시도할 수 있습니다.",
  "item.tokens.one": "{count} 토큰",
  "item.tokens.other": "{count} 토큰",
  "item.messages.one": "메시지 {count}개",
  "item.messages.other": "메시지 {count}개",
  "items.subtitle.one": "{total}개 항목",
  "items.subtitle.other": "{total}개 항목",
  "bot.monitored.bots.one": "Bot {bots}개 모니터링 중",
  "bot.monitored.bots.other": "Bot {bots}개 모니터링 중",
  "bot.monitored.items.one": "표시 항목 {items}개",
  "bot.monitored.items.other": "표시 항목 {items}개",
  "helper.steps.pathFallback": "Helper 경로",
  "helper.error.exitNone": "종료 정보 없음",
}

const JA: Record<MessageKey, string> = {
  'lang.label': '表示言語',
  'lang.hint':
    'コンソール、ステータスバー、デスクトップ通知、フローティングアイランドヘルパーの表示言語です。デフォルトは簡体中国語です。',
  'topbar.running': 'アイランド実行中',
  'topbar.degraded': '縮退モード',
  'topbar.subtitle': 'v0.1.1 · プロトコル v{version} · {platform}',
  'topbar.refresh': '状態を更新',
  'topbar.refreshing': '更新中…',
  'notice.dismiss': '通知を閉じる',
  'banner.text':
    'デスクトップフローティングアイランドヘルパーは実行されていません。ステータスバーのカウント、このコンソール、システム通知は引き続き利用できます。',
  'banner.viewHelper': 'ヘルパーを表示',
  'kpi.working': '実行中',
  'kpi.workingSub': 'タスクを実行中',
  'kpi.workingSubIdle': '実行中の Agent はありません',
  'kpi.needsYou': '要確認',
  'kpi.needsYouSub': '要確認 {blocked} · 待機 {waiting}',
  'kpi.done': '完了',
  'kpi.unreadSub': 'うち未読 {count} 件',
  'kpi.allSeen': 'すべて確認済み',
  'kpi.failed': '失敗',
  'kpi.failedHint': '失敗の原因を確認してください',
  'kpi.failedNone': '失敗はありません',
  'item.untitled': '無題のタスク',
  'item.unread': '未読',
  'item.jump': '移動',
  'item.markRead': '既読にする',
  'group.attention': '対応が必要',
  'group.working': '実行中',
  'group.finished': '完了と失敗',
  'items.empty': 'アイランドは静かです：実行中・要確認・完了済みの Agent / Bot 項目はありません。',
  'items.title': 'リアルタイム概要',
  'items.subtitleBot': ' · Orca Bot 含む',
  'items.dismissAll': 'すべて既読にする（{count}）',
  'settings.title': 'フローティングアイランドの制御',
  'settings.on': 'オン',
  'settings.off': 'オフ',
  'settings.enableIsland': 'フローティングアイランドを有効化',
  'settings.enableIslandHintOn':
    'マスタースイッチはオンです。ヘルパー実行中は表示タイミングに従って自動で表示・非表示になります。',
  'settings.enableIslandHintOff':
    'オフ：デスクトップのフローティングウィンドウを表示しません。ステータスバー、コンソール、システム通知は引き続き利用できます。',
  'settings.visibility': '表示タイミング',
  'settings.visibilityHint.when-minimized':
    'Orca ウィンドウが最小化または隠れているときのみフローティングアイランドを表示します。',
  'settings.visibilityHint.when-unfocused':
    'Orca が画面上にあるがフォーカスを失ったときにフローティングアイランドを表示します。',
  'settings.visibilityHint.always':
    'Orca が前面かどうかに関係なく常にフローティングアイランドを表示します。',
  'settings.dock': 'ドッキング位置',
  'settings.dockHint.left': 'フローティングアイランドは画面の左端に吸着します。',
  'settings.dockHint.right': 'フローティングアイランドは画面の右端に吸着します。',
  'settings.dockHint.top': 'フローティングアイランドは画面上部中央に吸着します。',
  'settings.dockHint.bottom': 'フローティングアイランドは画面下部中央に吸着します。',
  'settings.dockHint.custom':
    '現在はカスタムドラッグ位置（{x}, {y}）です。ドッキング端を選ぶか中央にリセットすると再び吸着します。',
  'settings.resetPosition': '中央にリセット',
  'settings.scale': 'フローティングアイランドのサイズ',
  'settings.scaleHint':
    'デスクトップフローティングアイランドの表示サイズを調整します（60%–130%、デフォルト 80%）。ドラッグで即時反映されます。',
  'settings.reset': 'リセット',
  'settings.botMonitor': 'Orca Bot モニタリング',
  'settings.notifications': 'システム通知',
  'settings.notificationsHintOn':
    'Agent の完了・失敗・要確認、または Bot の確認待ちのときにシステム通知を送ります。',
  'settings.notificationsHintOff': 'オフ：システム通知は送信されません。',
  'visibility.when-minimized': 'Orca 最小化時のみ',
  'visibility.when-unfocused': 'Orca のフォーカス喪失時',
  'visibility.always': '常に表示',
  'dock.left': '左',
  'dock.right': '右',
  'dock.top': '上',
  'dock.bottom': '下',
  'state.working': '実行中',
  'state.blocked': '要確認',
  'state.waiting': '待機中',
  'state.done': '完了',
  'state.failed': '失敗',
  'phase.idle': '未ダウンロード',
  'phase.downloading': 'ダウンロード中',
  'phase.verifying': '検証中',
  'phase.ready': '準備完了',
  'phase.starting': '起動中',
  'phase.running': '実行中',
  'phase.stopped': '停止',
  'phase.error': 'エラー',
  'helper.title': 'デスクトップフローティングアイランドヘルパー',
  'helper.running': '実行中',
  'helper.notRunning': "未起動",
  'helper.platform': 'プラットフォーム',
  'helper.version': 'バージョン',
  'helper.source': 'ソース',
  'helper.processState': 'プロセス状態',
  'helper.executable': '実行ファイル',
  'helper.manifest': '内蔵 SHA-256 マニフェスト',
  'helper.unsupportedSuffix': '（未対応）',
  'helper.manifestUnavailable': '利用不可 — 内蔵 SHA-256 マニフェストが空または不正です',
  'helper.manifestWarningStrong': '内蔵 SHA-256 検証マニフェストを利用できません：',
  'helper.manifestWarningText':
    'このバージョンに内蔵された SHA-256 検証マニフェストは空または不正です。「フローティングアイランドをダウンロードして有効化」をクリックすると明確に警告してダウンロードを拒否し、未検証のファイルをダウンロード・実行することは決してありません。リリースマニフェストを確認するか、下にローカルでビルドしたヘルパーのパスを入力してデバッグしてください。',
  'helper.downloadWithCustom': 'フローティングアイランドを有効化',
  'helper.download': 'フローティングアイランドをダウンロードして有効化',
  'helper.downloading': 'ダウンロード中…',
  'helper.verifying': 'SHA-256 を検証中…',
  'helper.starting': '起動中…',
  'helper.processing': '処理中…',
  'helper.restart': 'ヘルパーを再起動',
  'helper.redetect': '再検出 / ヘルパーを起動',
  'helper.pathLabel': 'カスタムヘルパーパス（詳細設定）',
  'helper.pathPlaceholder':
    '例：C:\\Tools\\orca-agent-island-helper.exe または /usr/local/bin/orca-agent-island-helper',
  'helper.savePath': 'パスを保存',
  'helper.clear': 'クリア',
  'helper.pathHint':
    '値がある場合はその実行ファイルを直接使用し、ダウンロードと SHA-256 検証をスキップします（ローカルで自作ビルドしたデバッグ専用）。空欄にすると検証済みのキャッシュ版を使用します。',
  'helper.pathDirty': ' 未保存の変更があります。',
  'helper.degradedStrong': '縮退モードの説明：',
  'helper.degradedText':
    'ヘルパーはデスクトップのフローティングウィンドウを描画します。実行されていなくても Agent Island はステータスバーのカウント、このコンソール、システム通知で動作します。リストの項目をクリックすると対応するターミナル、ワークスペース、Bot チャットへ移動します。',
  'helper.unsignedStepsTitle': '未署名バイナリの許可手順',
  'platform.unsupported': '未対応のプラットフォーム',
  'source.custom': 'カスタムパス',
  'source.cache': 'キャッシュ版（検証済み）',
  'source.none': 'まだ準備されていません',
  'target.terminal': 'ターミナルへ移動',
  'target.workspace': 'ワークスペースを開く',
  'target.botChat': 'Bot チャットを開く',
  'bot.disabled': 'オフ：orca bot リストはポーリングされません。',
  'bot.pollError': 'ポーリングエラー：{error}',
  'bot.lastSuccess': '（前回成功 {time}）',
  'bot.throttled': 'アイランドが非表示で Orca が前面のため、{seconds} 秒に適応的に間引いています',
  'bot.lastPolled': '前回ポーリング {time}',
  'bot.neverPolled': 'まだポーリングしていません',
  'elapsed.sec': '{n}秒',
  'elapsed.minSec': '{m}分{s}秒',
  'elapsed.min': '{m}分',
  'elapsed.hourMin': '{h}時間{m}分',
  'elapsed.hour': '{h}時間',
  'elapsed.dayHour': '{d}日{h}時間',
  'elapsed.day': '{d}日',
  'rel.soon': 'まもなく',
  'rel.inMin': '{n}分後',
  'rel.inHour': '{n}時間後',
  'rel.inDay': '{n}日後',
  'rel.justNow': 'たった今',
  'rel.secAgo': '{n}秒前',
  'rel.minAgo': '{n}分前',
  'rel.hourAgo': '{n}時間前',
  'rel.dayAgo': '{n}日前',
  'footer.privacy':
    'Agent Island はデータを収集しません：テレメトリなし、パネルの外部リンクなし、ネットワーク待受ポートなし。Worker はローカルの stdin/stdout NDJSON でのみ ヘルパーと通信します。',
  'loading.connectTitle': 'Agent Island worker に接続できません',
  'loading.retry': '接続を再試行',
  'loading.emptyTitle': '状態がありません',
  'loading.emptyText': 'worker はまだ状態を返していません。再試行をクリックしてください。',
  'loading.title': 'Agent Island を読み込み中…',
  'loading.text': 'プラグイン worker から現在の状態を取得しています。',
  'fatal.noOrcaTitle': 'Orca 内でこのコンソールを開いてください',
  'fatal.noOrcaText':
    'Agent Island コンソールはサンドボックス保護された Orca パネルで、状態を読み取るには Orca のプラグインシステム経由で読み込む必要があります。',
  'panel.unknownError': '不明なエラー',
  'panel.invalidState': 'worker が返した状態の形式が不正です。',
  'panel.requestFailed': 'リクエスト失敗：{detail}',
  'panel.saveSettingsFailed': '設定の保存に失敗しました。',
  'panel.islandOn': 'フローティングアイランドをオンにしました。',
  'panel.islandOff':
    'フローティングアイランドをオフにしました（ステータスバーとコンソールは引き続き利用可能）。',
  'panel.toggleIslandFailed': 'フローティングアイランドの切り替えに失敗しました。',
  'panel.scaleFailed': 'フローティングアイランドのサイズ調整に失敗しました。',
  'panel.scaleReset': 'フローティングアイランドのサイズを {percent}% にリセットしました。',
  'panel.scaleSaveFailed': 'フローティングアイランドのサイズ保存に失敗しました。',
  'panel.positionReset': 'ドッキング端の中央にリセットしました。',
  'panel.positionResetFailed': 'フローティングアイランドの位置リセットに失敗しました。',
  'panel.pathSaved': 'カスタムヘルパーパスを保存しました。',
  'panel.pathCleared': 'カスタムヘルパーパスをクリアしました。',
  'panel.pathSaveFailed': 'ヘルパーパスの保存に失敗しました。',
  'panel.pathClearedCache': 'カスタムヘルパーパスをクリアし、キャッシュ版に戻しました。',
  'panel.pathClearFailed': 'ヘルパーパスのクリアに失敗しました。',
  'panel.helperStarted': 'デスクトップフローティングアイランドを起動しました。',
  'panel.helperStartFailed':
    'ヘルパーを起動できませんでした。ヘルパーの状態とエラー案内を確認してください。',
  'panel.helperRestarted': 'ヘルパーを起動しました。',
  'panel.helperRestartFailed':
    'ヘルパーが起動しませんでした。ヘルパーの状態とエラー案内を確認してください。',
  'panel.refreshed': 'Agent と Bot の状態を更新しました。',
  'panel.dismissFailed': '未読のクリアに失敗しました。',
  'panel.jumpPartial': '移動しましたが、一部の手順が完了しませんでした：{detail}',
  'panel.jumped': '対象の位置へ移動しました。',
  'panel.jumpFailed': '移動に失敗しました。',
  'panel.visibilitySet': '表示タイミングを「{label}」に設定しました。',
  'panel.dockSet': 'ドッキング位置を「{label}」に設定しました。',
  'panel.languageSet': '表示言語を「{label}」に切り替えました。',
  'panel.botMonitorOn': 'Orca Bot モニタリングをオンにしました。',
  'panel.botMonitorOff': 'Orca Bot モニタリングをオフにしました。',
  'panel.notificationsOn': 'システム通知をオンにしました。',
  'panel.notificationsOff': 'システム通知をオフにしました。',
  'statusBar.needsYou': '{count} 要確認',
  'statusBar.done': '{count} 完了',
  'statusBar.working': '{count} 実行中',
  'statusBar.text': 'Island · {parts}',
  'statusBar.running': 'アイランド実行中',
  'statusBar.offSuffix': ' · アイランドはオフ',
  'statusBar.tooltip': 'Agent Island · {helper}{off} · クリックでフローティングアイランドの表示を切り替え',
  'summary.downloading': 'ヘルパーをダウンロード中…',
  'summary.verifying': 'SHA-256 を検証中…',
  'summary.starting': 'ヘルパーを起動中…',
  'summary.running': '実行中',
  'summary.ready': '準備完了（未起動）',
  'summary.stopped': '停止',
  'summary.error': 'エラー',
  'summary.unsupported': 'このプラットフォームは未対応',
  'summary.manifestUnavailable': '検証マニフェスト利用不可',
  'summary.idleManifest': '未ダウンロード · 検証マニフェスト利用不可',
  'summary.idleNone': '未ダウンロード',
  'summary.idleNotRunning': '未起動',
  'notify.agentFailedTitle': 'Agent 失敗：{title}',
  'notify.agentFailedBody':
    'タスクは完了しませんでした。Agent Island をクリックして詳細を確認してください。',
  'notify.agentDoneTitle': 'Agent 完了：{title}',
  'notify.agentDoneBody':
    'タスクが完了しました。Agent Island をクリックして詳細を確認してください。',
  'notify.agentBlockedTitle': 'Agent の確認が必要：{title}',
  'notify.agentWaitingTitle': 'Agent の入力待ち：{title}',
  'notify.agentAttentionBody': 'Agent Island をクリックして対応するターミナルへ移動してください。',
  'notify.botName': 'Orca Bot「{name}」',
  'notify.botFallback': 'Orca Bot',
  'notify.botNeedsYouTitle': '{bot}の確認が必要{number}',
  'notify.botNeedsYouBody':
    '確認が必要な項目があります。Agent Island をクリックして確認してください。',
  'command.toggleOff':
    'Agent Island のフローティングアイランドをオフにしました（ステータスバーとコンソールは引き続き利用可能）。',
  'command.toggleOn': 'Agent Island のフローティングアイランドをオンにしました。',
  'command.toggleOnDegraded':
    'Agent Island はオンですが、デスクトップフローティングアイランドが実行されていません：{summary}',
  'command.helperRestarted': 'デスクトップフローティングアイランド ヘルパーを再起動しました。',
  'command.helperNotStarted': 'ヘルパーが起動しませんでした：{detail}',
  'command.refreshed':
    'Agent Island を更新しました：要確認 {needsYou}、実行中 {working}、完了未読 {unreadDone}、{total} 件。',
  'command.consoleNotFound':
    '読み込まれた Agent Island プラグイン key が見つかりません。右サイドバーの Agent Island アイコンをクリックしてコンソールを開いてください。',
  'command.consoleOpened': '右サイドバーで Agent Island コンソールを開きました。',
  'command.consoleOpenFailed':
    'コンソールを自動で開けません（{detail}）。右サイドバーの Agent Island アイコンをクリックしてください。',
  'error.actionFailed': '操作に失敗しました：{detail}',
  'error.jumpFailed': '移動に失敗しました：{detail}',
  'error.itemNotFound': '項目が存在しないか、すでに終了しています。',
  'error.noTarget': 'この項目には移動先がありません。',
  'error.missingVisible': 'visible パラメータがありません。',
  'error.invalidParams': 'パラメータの形式が不正です。',
  'error.idRequired': 'id は空でない文字列である必要があります。',
  'error.allBoolean': 'all は真偽値である必要があります。',
  'error.missingItemId': '項目 id がありません。',
  'error.invalidThemeInput': 'invalid_input: パラメータの形式が不正です。',
  'error.invalidThemeMode': 'invalid_input: mode は light または dark である必要があります。',
  'error.helperStartFailed': 'ヘルパーを起動できませんでした。下の状態とエラー案内を確認してください。',
  'error.helperNotStarted': 'ヘルパーが起動しませんでした。下の状態とエラー案内を確認してください。',
  'error.degradedReason':
    'デスクトップフローティングアイランド ヘルパーが実行されていません（{summary}）。ステータスバー、コンソール、システム通知は引き続き動作します。',
  'error.degradedWithError': '{title}：{message}',
  'settingsError.invalid': '設定パラメータの形式が不正です。',
  'settingsError.unknown': '不明な設定項目：{key}',
  'settingsError.visibility':
    '表示タイミングは when-minimized、when-unfocused、always のいずれかである必要があります。',
  'settingsError.dockEdge': 'ドッキング端は left、right、top、bottom のいずれかである必要があります。',
  'settingsError.boolean': '{key} は真偽値である必要があります。',
  'settingsError.pathString': 'helperBinaryPath は文字列である必要があります。',
  'settingsError.pathTooLong': 'ヘルパーパスが長すぎます。',
  'settingsError.scale': 'フローティングアイランドのサイズは 0.6 から 1.3 の間である必要があります。',
  'settingsError.language': '表示言語は en、zh-CN、ko、ja のいずれかである必要があります。',
  'settingsError.empty': '更新する設定項目がありません。',
  "jump.invalidTarget": "ジャンプ先が無効です：ターミナル、ワークスペース、Bot チャットの情報がありません。",
  "jump.windowFocusFailed": "Orca ウィンドウを復元できませんでした。",
  "jump.openBotChatFailed": "Bot チャットを開けませんでした。",
  "jump.openBotChatError": "Bot チャットを開けません：{message}",
  "jump.missingTerminalId": "ターミナル対象に terminalId がありません。",
  "jump.noTerminalFocus": "このバージョンの Orca は terminal.focus を提供していません",
  "jump.terminalFocusUnsupported": "このバージョンの Orca は terminal.focus に対応しておらず、対象に開けるワークスペースもありません。",
  "jump.terminalFocusNotAppliedDetail": "terminal.focus が反映されませんでした（新しいフォーカス要求に上書きされた可能性があります）",
  "jump.focusNotApplied": "Orca が対象ターミナルにフォーカスしませんでした。再試行するか、Orca で直接開いてください。",
  "jump.focusTerminalError": "ターミナルにフォーカスできません：{message}",
  "jump.noWorkspaceOpen": "このバージョンの Orca は workspace.open を提供していないため、ワークスペースへ移動できません。",
  "jump.fallbackWorkspaceDetail": "ワークスペースを開く処理にフォールバックしました",
  "jump.openWorkspaceError": "ワークスペースを開けません：{message}",
  "jump.host.not_permitted": "Orca はこのプラグインのジャンプを許可していません。",
  "jump.host.unknown_method": "このバージョンの Orca はこのジャンプ方法に対応していません。",
  "jump.host.capability_denied": "workspace:write 権限がないためジャンプできません。",
  "jump.host.unavailable": "Orca は一時的に利用できません。しばらくしてから再試行してください。",
  "jump.host.timeout": "Orca の応答がタイムアウトしました。再試行してください。",
  "jump.host.default": "Orca のジャンプ呼び出しに失敗しました。",
  "cli.error.notFound": "orca コマンドラインが見つかりません。orca を PATH に追加するか、ORCA_CLI_COMMAND を設定してください。",
  "cli.error.notFoundLaunch": "orca コマンドラインを起動できません。",
  "cli.error.timeout": "orca コマンドラインがタイムアウトしました。",
  "cli.error.outputTooLarge": "orca コマンドラインの出力が上限を超えました。",
  "cli.error.failed": "orca コマンドラインの実行に失敗しました。",
  "cli.error.exitCode": "orca 終了コード {code}",
  "cli.error.badOutput.bots": "orca bot list が不正な Bot リストを返しました。",
  "cli.error.badOutput.items": "orca bot item list が不正な項目リストを返しました。",
  "cli.error.badOutput.chats": "orca bot chats が不正なチャットリストを返しました。",
  "cli.error.badOutput.plugins": "orca plugin list が不正なプラグインリストを返しました。",
  "cli.error.badOutput.generic": "orca が解析できない出力を返しました。",
  "cli.error.invalidBot": "Orca Bot 名が指定されていません。",
  "cli.error.invalidChat": "チャット id が空です。",
  "cli.error.invalidPlugin": "プラグイン key が指定されていません。",
  "bot.errorSeparator": "; ",
  "error.codeSuffix": "（{code}）",
  "tracker.terminalAgent": "ターミナル Agent",
  "tracker.unnamedBotChat": "無題の Bot チャット",
  "tracker.botChatSubtitle": "Bot チャット · {name}",
  "tracker.botItemFallbackTitle": "{name} の項目 #{number}",
  "helper.steps.targetFallback": "ヘルパー実行ファイル",
  "helper.steps.mac.0": "「システム設定」→「プライバシーとセキュリティ」を開き、「セキュリティ」下部でブロックされた orca-agent-island-helper を見つけて「このまま開く」をクリックします。",
  "helper.steps.mac.1": "ブロックが続く場合は「ターミナル」を開き、次を実行します：xattr -dr com.apple.quarantine {quoted}（ダウンロードの隔離属性を解除）。",
  "helper.steps.mac.2": "Agent Island コンソールに戻り「再検出 / ヘルパーを起動」をクリックして、{target} が起動できることを確認します。",
  "helper.steps.win.0": "「Windows セキュリティ」→「ウイルスと脅威の防止」→「保護の履歴」を開き、ブロックされた orca-agent-island-helper を見つけて「デバイス上で許可」を選択します。",
  "helper.steps.win.1": "「Windows によって PC が保護されました」(SmartScreen) が表示されたら「詳細情報」→「とにかく実行」をクリックします。このプラグインを信頼する場合は管理者 PowerShell で次を実行することもできます：Add-MpPreference -ExclusionPath \"{dir}\"。",
  "helper.steps.win.2": "Agent Island コンソールに戻り「再検出 / ヘルパーを起動」をクリックして、{target} が起動できることを確認します。",
  "helper.steps.macChmod.0": "「ターミナル」を開き、次を実行します：chmod +x \"{path}\"。",
  "helper.steps.macChmod.1": "Agent Island コンソールに戻り「再検出 / ヘルパーを起動」をクリックします。",
  "helper.error.binaryMissing.title": "ヘルパー実行ファイルが見つかりません",
  "helper.error.binaryMissing.message": "ヘルパーファイルが存在しません。まだダウンロードされていないか、削除された可能性があります。フローティングアイランドを再度ダウンロードして有効化してください。",
  "helper.error.pathPrefix": "パス：{path}",
  "helper.error.macNotExecutable.title": "ヘルパーに実行権限がありません",
  "helper.error.macNotExecutable.message": "現在のユーザーはこのヘルパーファイルを実行できません。ファイル権限を確認して再試行してください。",
  "helper.error.spawnFailed.title": "ヘルパープロセスを起動できません",
  "helper.error.spawnFailed.message": "ヘルパーの起動中にエラー：{detail}",
  "helper.error.readyTimeout.title": "ヘルパーの起動がタイムアウトしました",
  "helper.error.readyTimeout.message": "ヘルパーは起動しましたが、制限時間内に ready ハンドシェイクを送信しませんでした。「再検出 / ヘルパーを起動」をクリックしてください。",
  "helper.error.gatekeeper.title": "macOS Gatekeeper が未署名のヘルパーをブロックしました",
  "helper.error.gatekeeper.message": "ヘルパーは Apple の公証を受けていないため、初回起動時に Gatekeeper がブロックしてプロセスを終了します。下の 3 ステップで許可してから再試行してください。",
  "helper.error.smartScreen.title": "Windows SmartScreen が未署名のヘルパーをブロックしました",
  "helper.error.defender.title": "Windows Defender / ウイルス対策ソフトが未署名のヘルパーをブロックしました",
  "helper.error.accessDenied.title": "Windows が未署名のヘルパーへのアクセスを拒否しました",
  "helper.error.windowsBlocked.message": "ヘルパーには商用コード署名がないため、初回起動時に SmartScreen、Defender、または権限ポリシーによりブロックされる場合があります。下の 3 ステップで許可してから再試行してください。",
  "helper.error.helperExited.title": "ヘルパーが異常終了しました",
  "helper.error.helperExited.message": "ヘルパーは起動後に準備完了になりませんでした（{exit}）。",
  "helper.error.helperExited.detailSuffix": "詳細：{detail}",
  "helper.error.exitCode": "終了コード {code}",
  "helper.error.signal": "シグナル {signal}",
  "helper.error.exitedEarly": "プロセスが早期終了",
  "helper.error.customPathMissing.title": "カスタムヘルパーパスが存在しません",
  "helper.error.customPathMissing.messageWithPath": "カスタムヘルパーパスが存在しません：{path}。パスを確認するか、この設定を空にしてダウンロード版を使用してください。",
  "helper.error.customPathMissing.message": "カスタムヘルパーパスが存在しません。パスを確認するか、この設定を空にしてダウンロード版を使用してください。",
  "helper.error.customPathNotExecutable.title": "カスタムヘルパーパスを実行できません",
  "helper.error.customPathNotExecutable.messageWithPath": "このパスは実行ファイルではないか、現在のユーザーに実行権限がありません：{path}。",
  "helper.error.customPathNotExecutable.message": "カスタムヘルパーパスを実行できません。",
  "helper.error.unsupported.title": "このプラットフォームはデスクトップフローティングアイランドヘルパーにまだ対応していません",
  "helper.error.unsupported.message": "v0.1 は Windows x64、macOS Apple Silicon (arm64)、macOS Intel (x64) 用のヘルパーのみ提供します。プラグインはステータスバー、コンソール、システム通知で引き続き動作します。",
  "helper.error.cacheDirUnknown.title": "ヘルパーのキャッシュディレクトリを特定できません",
  "helper.error.cacheDirUnknown.message": "LOCALAPPDATA または HOME 環境変数がないため、ユーザーキャッシュディレクトリを特定できません。",
  "helper.error.cacheDirUnknown.messageShort": "LOCALAPPDATA または HOME 環境変数がありません。",
  "helper.error.manifestCache.title": "内蔵 SHA-256 検証マニフェストを利用できません",
  "helper.error.manifestCache.message": "キャッシュされたヘルパーは内蔵 SHA-256 マニフェスト（ダイジェストが空または不正）で検証できないため実行されません。リリースマニフェストを確認するか、カスタム helperBinaryPath を設定してください。",
  "helper.error.cacheChecksum.title": "キャッシュされたヘルパーの検証に失敗しました",
  "helper.error.cacheChecksum.message": "キャッシュされたヘルパーが内蔵 SHA-256 マニフェストと一致しないため、ファイルを削除して実行を拒否しました。再度ダウンロードしてください。",
  "helper.error.manifestDownload.message": "このバージョンの内蔵 SHA-256 マニフェストが空または不正（プレースホルダー）のため、未検証のファイルはダウンロードも実行もされません。カスタム helperBinaryPath をローカルビルドに向けるか、リリースマニフェストを確認してください。",
  "helper.error.cacheMkdir.title": "ヘルパーのキャッシュディレクトリを作成できません",
  "helper.error.cacheMkdir.message": "キャッシュディレクトリの作成に失敗しました：{detail}",
  "helper.error.cacheTempWrite.title": "一時ファイルを書き込めません",
  "helper.error.cacheTempWrite.message": "ダウンロードしたファイルの保存に失敗しました：{detail}",
  "helper.error.downloadChecksum.title": "ヘルパーの SHA-256 検証に失敗しました",
  "helper.error.downloadChecksum.message": "ダウンロードしたファイルの SHA-256 が内蔵マニフェストと一致しないため、一時ファイルを直ちに削除して実行を拒否しました。ダウンロードが改ざんされたか、Release アセットがプラグインバージョンと一致しない可能性があります。",
  "helper.error.cacheSave.title": "ヘルパーを保存できません",
  "helper.error.cacheSave.message": "検証済みファイルの移動に失敗しました：{detail}",
  "helper.error.downloadTimeout.title": "ヘルパーのダウンロードがタイムアウトしました",
  "helper.error.downloadTimeout.message": "ダウンロードが {seconds} 秒以内に完了しませんでした。ネットワークを確認して再試行してください。",
  "helper.error.downloadFailed.title": "ヘルパーのダウンロードに失敗しました",
  "helper.error.downloadFailed.message": "ヘルパーのダウンロード中にエラー：{detail}",
  "helper.error.preSpawnChecksum.message": "起動前の再検証でキャッシュされたヘルパーが内蔵 SHA-256 マニフェストと一致しないため、ファイルを削除して実行を拒否しました。再度ダウンロードしてください。",
  "helper.error.downloadUntrusted.message": "ダウンロード URL が信頼できないため、リクエストを拒否しました。",
  "helper.error.redirectMissing.message": "GitHub Releases が HTTP {status} を返しましたが、リダイレクト先がありません。",
  "helper.error.redirectTooMany.message": "ダウンロードのリダイレクトが多すぎます（{max} 回超）。続行を拒否しました。",
  "helper.error.redirectInvalid.message": "ダウンロードのリダイレクト先が無効なため、続行を拒否しました。",
  "helper.error.redirectUntrusted.message": "ダウンロードが信頼できないアドレスへリダイレクトされたため、続行を拒否しました：{origin}",
  "helper.error.downloadHttp.message": "GitHub Releases が HTTP {status}{statusText} を返しました。ネットワーク接続を確認するか、しばらくしてから再試行してください。",
  "helper.error.downloadTooLarge.title": "ダウンロードしたヘルパーが大きすぎます",
  "helper.error.downloadTooLarge.message": "ダウンロード内容がサイズ上限を超えたため、保存と実行を拒否しました。",
  "helper.error.downloadEmpty.title": "ダウンロードしたヘルパーが空です",
  "helper.error.downloadEmpty.message": "ダウンロード結果が 0 バイトのファイルだったため、保存と実行を拒否しました。",
  "helper.error.report.title": "ヘルパーがエラーを報告しました",
  "helper.error.exitedAfterReady.title": "ヘルパーが終了しました",
  "helper.error.exitedAfterReady.message": "ヘルパープロセスが予期せず終了しました（{exit}）。プラグインはステータスバー + コンソール + システム通知に縮退しました。「再検出 / ヘルパーを起動」をクリックすると再試行できます。",
  "item.tokens.one": "{count} トークン",
  "item.tokens.other": "{count} トークン",
  "item.messages.one": "{count} 件のメッセージ",
  "item.messages.other": "{count} 件のメッセージ",
  "items.subtitle.one": "{total} 件",
  "items.subtitle.other": "{total} 件",
  "bot.monitored.bots.one": "Bot {bots} 件を監視中",
  "bot.monitored.bots.other": "Bot {bots} 件を監視中",
  "bot.monitored.items.one": "表示項目 {items} 件",
  "bot.monitored.items.other": "表示項目 {items} 件",
  "helper.steps.pathFallback": "ヘルパーパス",
  "helper.error.exitNone": "終了情報なし",
}

export const MESSAGES: Record<UiLanguage, Record<MessageKey, string>> = {
  en: EN,
  'zh-CN': ZH_CN,
  ko: KO,
  ja: JA
}

/** Safely normalizes any persisted or wire value to a supported language. */
export function normalizeLanguage(value: unknown): UiLanguage {
  return typeof value === 'string' && (UI_LANGUAGES as readonly string[]).includes(value)
    ? (value as UiLanguage)
    : 'zh-CN'
}

/** Returns the human-readable endonym label shown in language selectors. */
export function languageLabel(language: unknown): string {
  return LANGUAGE_LABELS[normalizeLanguage(language)]
}

export function languageOptions(): { value: UiLanguage; label: string }[] {
  return UI_LANGUAGES.map((value) => ({ value, label: LANGUAGE_LABELS[value] }))
}

export type MessageVars = Record<string, string | number | null | undefined>

/** Looks up a UI string, interpolating `{name}` placeholders and falling back
 *  to Simplified Chinese for unknown languages or keys. Never throws. */
export function t(
  language: unknown,
  key: MessageKey,
  vars?: MessageVars
): string {
  const lang = normalizeLanguage(language)
  const template = MESSAGES[lang]?.[key] ?? ZH_CN[key] ?? key
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) return match
    const value = vars[name]
    return value === null || value === undefined ? '' : String(value)
  })
}

/** Picks the singular/plural key for `count`; zh/ko/ja dictionary pairs use the
 *  same wording while English distinguishes `1 item` from `2 items`. */
export function tPlural(
  language: unknown,
  count: number,
  oneKey: MessageKey,
  otherKey: MessageKey,
  vars?: MessageVars
): string {
  return t(language, Math.abs(count) === 1 ? oneKey : otherKey, vars)
}

/** Localized helper-summary text for the status bar and non-Chinese phases.
 *  `zh-CN` keeps the worker-provided summary verbatim for compatibility. */
export function helperSummary(status: HelperStatusView, language: unknown): string {
  const lang = normalizeLanguage(language)
  if (lang === 'zh-CN') return status.summary
  switch (status.phase) {
    case 'downloading':
      return t(lang, 'summary.downloading')
    case 'verifying':
      return t(lang, 'summary.verifying')
    case 'starting':
      return t(lang, 'summary.starting')
    case 'running':
      return t(lang, 'summary.running')
    case 'ready':
      return t(lang, 'summary.ready')
    case 'stopped':
      return t(lang, 'summary.stopped')
    case 'error':
      if (!status.supported) return t(lang, 'summary.unsupported')
      if (status.lastError?.code === 'manifest_placeholder') {
        return t(lang, 'summary.manifestUnavailable')
      }
      if (status.lastError?.title) return status.lastError.title
      return t(lang, 'summary.error')
    case 'idle':
    default:
      if (!status.manifestReady && !status.customPath.trim()) {
        return t(lang, 'summary.idleManifest')
      }
      return status.source === 'none' ? t(lang, 'summary.idleNone') : t(lang, 'summary.idleNotRunning')
  }
}

// ---------------------------------------------------------------------------
// Localized formatters (pure; shared by the panel, worker and tests)
// ---------------------------------------------------------------------------

/** Compact elapsed time, e.g. "42 秒", "3m 12s", "3분 12초". */
export function formatElapsedIn(ms: number, language: unknown): string {
  const lang = normalizeLanguage(language)
  const total = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0
  if (total < 60) return t(lang, 'elapsed.sec', { n: total })
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) {
    return seconds > 0
      ? t(lang, 'elapsed.minSec', { m: minutes, s: seconds })
      : t(lang, 'elapsed.min', { m: minutes })
  }
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  if (hours < 24) {
    return remMinutes > 0
      ? t(lang, 'elapsed.hourMin', { h: hours, m: remMinutes })
      : t(lang, 'elapsed.hour', { h: hours })
  }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0
    ? t(lang, 'elapsed.dayHour', { d: days, h: remHours })
    : t(lang, 'elapsed.day', { d: days })
}

/** Relative time in the selected language. */
export function formatRelativeTimeIn(
  ts: number | null | undefined,
  now: number,
  fallback = '—',
  language: unknown = 'zh-CN'
): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return fallback
  if (typeof now !== 'number' || !Number.isFinite(now)) return fallback
  const lang = normalizeLanguage(language)
  const diff = now - ts
  if (diff < 0) {
    const future = Math.abs(diff)
    if (future < 60_000) return t(lang, 'rel.soon')
    if (future < 3_600_000) return t(lang, 'rel.inMin', { n: Math.floor(future / 60_000) })
    if (future < 86_400_000) return t(lang, 'rel.inHour', { n: Math.floor(future / 3_600_000) })
    return t(lang, 'rel.inDay', { n: Math.floor(future / 86_400_000) })
  }
  if (diff < 10_000) return t(lang, 'rel.justNow')
  if (diff < 60_000) return t(lang, 'rel.secAgo', { n: Math.floor(diff / 1000) })
  if (diff < 3_600_000) return t(lang, 'rel.minAgo', { n: Math.floor(diff / 60_000) })
  if (diff < 86_400_000) return t(lang, 'rel.hourAgo', { n: Math.floor(diff / 3_600_000) })
  return t(lang, 'rel.dayAgo', { n: Math.floor(diff / 86_400_000) })
}

/** Bot monitor hint (HTML-safe: every dynamic value is escaped). */
export function botHintIn(bot: BotMonitorView, now: number, language: unknown): string {
  const lang = normalizeLanguage(language)
  const escape = (value: unknown): string =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  if (!bot.enabled) return t(lang, 'bot.disabled')
  if (bot.lastError) {
    const relative = bot.lastPolledAt
      ? t(lang, 'bot.lastSuccess', {
          time: `<span data-relative-ts="${escape(bot.lastPolledAt)}">${escape(
            formatRelativeTimeIn(bot.lastPolledAt, now, '—', lang)
          )}</span>`
        })
      : ''
    return t(lang, 'bot.pollError', { error: escape(bot.lastError) }) + relative
  }
  const parts: string[] = []
  parts.push(
    `${tPlural(lang, bot.bots, 'bot.monitored.bots.one', 'bot.monitored.bots.other', {
      bots: escape(bot.bots)
    })} · ${tPlural(lang, bot.items, 'bot.monitored.items.one', 'bot.monitored.items.other', {
      items: escape(bot.items)
    })}`
  )
  if (bot.throttled) {
    const seconds = Math.max(1, Math.round(bot.pollIntervalMs / 1000))
    parts.push(t(lang, 'bot.throttled', { seconds }))
  }
  if (bot.lastPolledAt !== null) {
    parts.push(
      t(lang, 'bot.lastPolled', {
        time: `<span data-relative-ts="${escape(bot.lastPolledAt)}">${escape(
          formatRelativeTimeIn(bot.lastPolledAt, now, '—', lang)
        )}</span>`
      })
    )
  } else {
    parts.push(t(lang, 'bot.neverPolled'))
  }
  return parts.join(' · ')
}

/** Localized state label for an Agent/Bot row. */
export function stateLabelIn(state: string, language: unknown): string {
  const lang = normalizeLanguage(language)
  switch (state) {
    case 'working':
      return t(lang, 'state.working')
    case 'blocked':
      return t(lang, 'state.blocked')
    case 'waiting':
      return t(lang, 'state.waiting')
    case 'done':
      return t(lang, 'state.done')
    case 'failed':
      return t(lang, 'state.failed')
    default:
      return state
  }
}

/** Localized helper lifecycle phase label. */
export function phaseLabelIn(phase: string, language: unknown): string {
  const lang = normalizeLanguage(language)
  switch (phase) {
    case 'idle':
      return t(lang, 'phase.idle')
    case 'downloading':
      return t(lang, 'phase.downloading')
    case 'verifying':
      return t(lang, 'phase.verifying')
    case 'ready':
      return t(lang, 'phase.ready')
    case 'starting':
      return t(lang, 'phase.starting')
    case 'running':
      return t(lang, 'phase.running')
    case 'stopped':
      return t(lang, 'phase.stopped')
    case 'error':
      return t(lang, 'phase.error')
    default:
      return phase
  }
}

export function visibilityLabelIn(mode: string, language: unknown): string {
  const lang = normalizeLanguage(language)
  switch (mode) {
    case 'when-minimized':
      return t(lang, 'visibility.when-minimized')
    case 'when-unfocused':
      return t(lang, 'visibility.when-unfocused')
    case 'always':
      return t(lang, 'visibility.always')
    default:
      return mode
  }
}

export function dockLabelIn(edge: string, language: unknown): string {
  const lang = normalizeLanguage(language)
  switch (edge) {
    case 'left':
      return t(lang, 'dock.left')
    case 'right':
      return t(lang, 'dock.right')
    case 'top':
      return t(lang, 'dock.top')
    case 'bottom':
      return t(lang, 'dock.bottom')
    default:
      return edge
  }
}

export function platformLabelIn(platform: string | null, language: unknown): string {
  switch (platform) {
    case 'win32-x64':
      return 'Windows x64'
    case 'darwin-arm64':
      return 'macOS Apple Silicon (arm64)'
    case 'darwin-x64':
      return 'macOS Intel (x64)'
    default:
      return t(language, 'platform.unsupported')
  }
}

export function sourceLabelIn(source: string, language: unknown): string {
  const lang = normalizeLanguage(language)
  switch (source) {
    case 'custom':
      return t(lang, 'source.custom')
    case 'cache':
      return t(lang, 'source.cache')
    default:
      return t(lang, 'source.none')
  }
}

export function targetLabelIn(item: Pick<IslandItemView, 'target'>, language: unknown): string {
  const target = item.target
  if (!target) return ''
  if (target.type === 'terminal') return t(language, 'target.terminal')
  if (target.type === 'workspace') return t(language, 'target.workspace')
  return t(language, 'target.botChat')
}
