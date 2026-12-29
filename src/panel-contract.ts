// Panel <-> worker contract. Imported for side effects by both the worker
// (`main.ts`) and the panel (`panel/main.ts`) so declaration merging lands in
// both programs.

import type {
  IslandActionResult,
  IslandSettings,
  IslandStateView,
  JumpResponse,
  ThemeMode
} from './types'

export interface IslandSettingsUpdateInput {
  visibility?: IslandSettings['visibility']
  dockEdge?: IslandSettings['dockEdge']
  enableBotMonitor?: boolean
  enableRemoteMonitor?: boolean
  enableNotifications?: boolean
  helperBinaryPath?: string
  islandScale?: number
  language?: IslandSettings['language']
}

export interface IslandToggleInput {
  visible: boolean
}

export interface IslandDismissInput {
  id?: string
  all?: boolean
}

export interface IslandJumpInput {
  id: string
}

export interface IslandThemeSyncInput {
  mode: ThemeMode
}

export interface IslandRemoteBotAvatarInput {
  key: string
  /** `mascot:<ID>` to override, or `null` to restore automatic resolution. */
  avatar: string | null
  avatarColor?: string | null
}

/** Every request name the worker registers with `orca.panels.handle`. */
export const PANEL_REQUEST_NAMES = [
  'island.getState',
  'island.refresh',
  'island.toggle',
  'island.dismiss',
  'island.jump',
  'island.settings.update',
  'island.theme.sync',
  'island.helper.download',
  'island.helper.restart',
  'island.helper.redownload',
  'island.helper.cleanup',
  'island.position.reset',
  'island.remoteBotAvatar.set'
] as const

export type PanelRequestName = (typeof PANEL_REQUEST_NAMES)[number]

/** Event the worker pushes to open panels after every state change. */
export const PANEL_STATE_EVENT = 'island.state' as const

/** Max characters the panel lets a user type into the custom path input;
 *  the worker enforces `MAX_HELPER_PATH_LENGTH` too. */
export { MAX_HELPER_PATH_LENGTH } from './types'

declare module 'orca' {
  interface PluginRequests {
    'island.getState': { input: Record<string, never> | undefined; output: IslandStateView }
    'island.refresh': { input: Record<string, never> | undefined; output: IslandStateView }
    'island.toggle': { input: IslandToggleInput; output: IslandActionResult }
    'island.dismiss': { input: IslandDismissInput | undefined; output: IslandActionResult }
    'island.jump': { input: IslandJumpInput; output: JumpResponse }
    'island.settings.update': { input: IslandSettingsUpdateInput; output: IslandActionResult }
    'island.theme.sync': { input: IslandThemeSyncInput; output: IslandActionResult }
    'island.helper.download': {
      input: Record<string, never> | undefined
      output: IslandActionResult
    }
    'island.helper.restart': {
      input: Record<string, never> | undefined
      output: IslandActionResult
    }
    'island.helper.redownload': {
      input: Record<string, never> | undefined
      output: IslandActionResult
    }
    'island.helper.cleanup': {
      input: Record<string, never> | undefined
      output: IslandActionResult
    }
    'island.position.reset': {
      input: Record<string, never> | undefined
      output: IslandActionResult
    }
    'island.remoteBotAvatar.set': {
      input: IslandRemoteBotAvatarInput
      output: IslandActionResult
    }
  }

  interface PluginPanelEvents {
    'island.state': IslandStateView
  }
}
