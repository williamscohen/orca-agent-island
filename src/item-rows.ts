// Shared classification for semantic Bot rows.
//
// `getState()` keeps both Bot rows and terminal Agent rows in `state.items` for
// the console panel. A structured Agent pane merged with a realtime Bot chat
// (`mergedAgentBotChat`) keeps `kind: 'agent'` / `source: 'terminal'` but
// carries `botName` plus a `bot_chat` target; every Bot-facing surface (the
// Helper snapshot, the panel's Bot grouping and `toSnapshotItem`'s kind
// normalization) must treat it as a Bot row rather than losing it to a raw
// `kind === 'bot'` filter.

import type { IslandItemView } from './types'

export type BotRowLike = Pick<IslandItemView, 'kind' | 'source' | 'target' | 'botName'>

/** True for rows that are semantically Orca Bots (local or remote), including
 *  merged structured-pane rows whose normalized kind is `bot`. */
export function isSemanticBotItem(item: BotRowLike): boolean {
  if (!item || typeof item !== 'object') return false
  return (
    item.kind === 'bot' ||
    item.source === 'bot_item' ||
    item.source === 'bot_chat' ||
    (item.target?.type === 'bot_chat' && Boolean(item.botName))
  )
}
