**English** | [简体中文](README.zh-CN.md)

# Agent Island (`agent-island`)

[![CI](https://github.com/williamscohen/orca-agent-island/actions/workflows/ci.yml/badge.svg)](https://github.com/williamscohen/orca-agent-island/actions/workflows/ci.yml)

<p align="center">
  <img src="assets/icon.png" width="104" height="104" alt="Agent Island icon">
</p>

<p align="center">
  <img src="docs/screenshots/cover.png" alt="Agent Island v0.2.4 store cover (reused unchanged by v0.2.5–v0.2.7): Bot-only dark right-docked island with click-expanded grouped card, light bottom-docked island, and console with Helper section on top">
</p>

Agent Island is a floating-island plugin for **Orca** on **Windows** and **macOS**. When Orca is minimized or unfocused, a borderless capsule at your desktop edge shows live progress for **Orca Bots** only (local and paired remote Bots), completion and `Needs you` alerts, and one-click jump back to the matching Bot chat; terminal Coding Agents stay available in the console panel's collapsed Agent reference group.

- Zero telemetry, zero analytics, zero usage reporting
- Zero listening ports: the plugin and the desktop Helper communicate only over parent/child `stdin/stdout` NDJSON
- Zero external resources in the console: all styles, scripts, and built-in icons are inlined into `dist/panel.html`
- No bundled Chromium: the Helper uses the system WebView (Windows WebView2 / macOS WKWebView)
- Graceful degraded mode without the Helper: status-bar counts, console panel, and system notifications keep working
- MIT License

> **Status: v0.2.7 (plugin `0.2.7` and Helper `0.2.7`).** Issue #58 fixes macOS drag-to-top edge snapping: the fixed-canvas `NSPanel` subclass returns the proposed frame during edge drags so the transparent canvas can extend past the visible screen, while the settled capsule still lands flush inside the work area. Issue #60 keeps every remote Bot-home folder id from each successful `worktree ps` poll in a jump-only index, so an inactive hidden home still supplies `workspaceId` and clicking a remote Bot avatar or entry opens its home in the current main window through `workspace.open` instead of falling back to a separate window. Plugin markers are `0.2.7` (`package.json`, `package-lock.json`, `orca-plugin.json`, the four-language topbar subtitle and worker banner); `HELPER_VERSION = '0.2.7'` and `HELPER_SHA256['0.2.7']` contains the three verified digests from Release workflow run `52687160913`, while published `0.1.0`–`0.2.4` entries remain unchanged. Capabilities stay at 7, with no telemetry or external URLs; network access remains limited to explicit user-triggered GitHub Release downloads. Test scale: 24 test files / 929 Vitest cases; 176 Rust unit tests locally on Windows.
>
> **Previous release: v0.2.6 (plugin-only feature release).** Issue #56 added **Re-download helper** and **Clean up old versions**, bumped plugin markers to `0.2.6`, and reused Helper `0.2.4`. Historical release test scale: 24 test files / 919 Vitest cases at the original v0.2.6 release; 176 Rust unit tests.
>
> **Previous release: v0.2.5 (plugin-only fix release).** Issue #51 — clicking a paired remote Bot on the island now first focuses the existing main window and calls host `workspace.open` on the Bot's folder workspace (`folder:<id>`) so the Bot home opens in the existing main window without spawning a new one; when the host lacks `workspace.open` or the call fails it falls back to the existing new-window logic. Known limitation: this can only switch to the remote Bot home, not one specific chat; a workspace owned by a separate Bot window may route there or fail and fall back. Local Bot jumps are unchanged.
>
> **Previous release: v0.2.4 (plugin and Helper `0.2.4`).** Bot-only island and Helper rows (terminal Agents stay in the console's collapsed Agent reference group), stable server-colour + Bot-initial placeholders for remote Bots without an override or auto avatar, a click-expanded grouped card (Needs you → Waiting → Working → Done & failed) with per-row inline details, Waiting no longer counted as Needs you, and the console's Helper section moved to the top, collapsed by default with a "Helper not installed" badge. `HELPER_SHA256['0.2.4']` holds the three backfilled digests, and historical `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` / `0.2.3` digests remain byte-for-byte unchanged.

## Screenshots

All screenshots below are rendered from the real `dist/panel.html` and the real `helper/src/ui/` assets with 100% **fictional demo data** (for example `Example Project Alpha`, `Example Project Beta`, `Example Studio Gamma`, and `Example Bot`); they contain no real workspace names, user names, local paths, private sessions, or account data. The legacy `docs/screenshots/console-narrow-520.png` narrow preview is kept for history but is not part of the store screenshot list.

| Dark desktop · right dock | Light desktop · bottom dock |
| --- | --- |
| ![Dark desktop with right-side vertical capsule and click-expanded grouped card](docs/screenshots/island-dark.png) | ![Light desktop with bottom horizontal capsule and click-expanded grouped card](docs/screenshots/island-light.png) |
| Bot-only right-side vertical capsule + click-expanded grouped card (Needs you / Waiting / In progress / collapsed Done & failed), with remote Bot server-colour placeholders and demo Bot avatars. | Bot-only bottom-docked horizontal capsule + click-expanded grouped card, showing the 16 px uncut soft shadow and the complete horizontal layout. |

| Dark console | Light console |
| --- | --- |
| ![Dark console panel with the collapsed Helper section first, Bot status groups including Waiting, collapsed terminal Agent reference group, and remote Bot placeholder avatars](docs/screenshots/console-dark.png) | ![Light console panel with the collapsed Helper section first, Bot status groups including Waiting, collapsed terminal Agent reference group, and remote Bot placeholder avatars](docs/screenshots/console-light.png) |
| Real control panel with the Helper section first (collapsed), Bot status groups, collapsed Agent reference group, remote Bot placeholders, island size slider, and running Helper status. | Light theme of the same real control panel with the Helper section first and neutral light placeholders. |

v0.2.4 regenerated the store screenshots with `node scripts/capture-panel-demo.mjs` using 100% fictional demo data only (Bot-only island, click-expanded grouped card, Helper section on top, remote Bot placeholders); no real workspace/Bot names, local paths, IPs or private data are used. The legacy `console-narrow-520.png` is left untouched. v0.2.5 through v0.2.7 reuse the v0.2.4 store screenshots unchanged (the cover image still displays the v0.2.4 version badge); no screenshots were regenerated for these releases.

## Features

- **Bot-only island (v0.2.4, Issue #45)**: the floating capsule and Helper snapshot render only Bot rows (local Bots plus paired remote Bots); a structured Agent pane merged with a realtime Bot chat (`bot_chat` target + `botName`) is normalized to `kind: 'bot'` before filtering, so active Bot sessions never disappear. Terminal Agent rows stay in the console panel's default-collapsed Agent reference group. Hover only highlights; a plain click on the island opens the grouped card (mouse on Windows; mouse and keyboard `Enter`/`Space` on macOS; `Esc` / outside click / window blur collapse). Card groups are Needs you → Waiting → Working → Done & failed (collapsed by default with count), with full wrapping project names, single-line task titles and per-row inline details below the hovered row.
- **Remote Bot placeholder avatars (v0.2.4, Issue #46)**: remote Bots without a manual override or valid `bot list` `avatar` show a stable server-colour + Bot-initial placeholder. Colour derives from a mixed 32-bit hash into an HSL colour space (no 10-colour palette collisions), and the `远程` / `Remote` prefix is stripped only as a standalone token (`远程办公` stays distinct from `办公`); the `bot_chat.environment` selector is forwarded from the helper protocol so the panel and floating island compute the same server key, initial and colour (shared golden fixture).
- **Helper-first console and separate Waiting group (v0.2.4, Issues #48/#49)**: the console places the Helper section first and collapsed by default, showing a warning “Helper not installed” header badge plus an inline disabled-aware Download & enable shortcut; Waiting is counted, grouped and toned separately from Needs you (neutral colour, no warning badge, no Needs-you notification).
- **Agent state machine**: normalizes Orca’s `working / blocked / waiting / done` (+ `outcome=failure`) into five states `working / blocked / waiting / done / failed`, and tracks:
  - Initial snapshot (`workspace.list({ includeStatus: true })`, `agents.list({ workspaceId })`, `agent.listSessions({ limit: 50 })`)
  - Four live events: `agent.status.changed`, `workspace.created`, `workspace.removed`, `workspace.changed`
  - **Unread marks** for finished/failed items: cleared when jumping from the panel, explicitly dismissing one/all items, or switching back to the target workspace (`workspace.changed`); bringing Orca to the foreground does not clear unread marks
- **Original Coding Agent brand icons**: 10 original SVG glyphs extracted from Orca's MIT-licensed icon components (Claude, Codex, Copilot, OpenCode, Grok, Droid, Aider, Pi, OMP, Kilo) and 35 original PNG favicons from Orca's `src/shared/agent-icons` (Antigravity, Hermes, DeepSeek `dsh`, Cursor, Gemini, Kimi, Qwen Code, Trae, Cline, Devin, Kiro, Goose, Amp, Crush, Aug, CodeBuddy, Qoder, Qoder CN, OpenClaw, OpenClaude bundle, MiMo Code, MiniMax Code, Continue, Mistral Vibe, Rovo, Muse, ZCode, JCode, Ante, Autohand, Codebuff, Freebuff, Command Code, Prime Agent, Reasonix) cover all 47 Orca `TuiAgent` ids + `dsb` and common aliases (`claude-agent-teams`/`claudecode`/`openclaude`→Claude, `openai`→Codex, `opencode2`→OpenCode, `dsb`/`deepseek`→DeepSeek `dsh`, `qwen`→Qwen Code, etc.). 100% offline: `build.mjs` validates each PNG magic and ≤16 KiB cap and embeds base64 data URIs into the committed static module `src/agent-brand-icons.generated.{ts,json}`; runtime never scans disk and never fetches a URL. SVG marks render inline on a clean neutral circle (white + subtle border in light theme, soft dark `#222733` + border in dark theme) with original colour semantics (Claude `#D97757`, inked marks via `currentColor`, OMP solid brand purple to avoid gradient-id collisions, Kilo/Droid black tiles). PNG marks travel through the existing avatar channel as `brand:<key>` keys (only referenced keys in `state.avatars`; dark-ink/light-backdrop marks such as Hermes get `avatarBg: #f8fafc`) and render contained at 68% inside the neutral circle so artwork is never clipped. Bot avatars (`mascot:`/`upload:`/`cartoon:`) keep full-bleed `object-fit: cover`. v0.2.0 backfills missed brand icons and adapts Hermes and square PNG artwork (light backdrop and contained rendering) for consistent neutral circles. Attribution and trademark notices live in `assets/agent-icons/NOTICE.md`.
- **Bot monitoring and real avatars**: read-only calls to the local `orca` CLI (`bot list`, `bot item list`, `bot chats`) surface `Needs you` (mapped to needs-attention), in-progress items, and active Bot chats (not closed, `lastAsked` non-empty and not yet answered by `lastSaid`, valid `lastActivityAt` within the default 5-minute active window tolerating a 60-second clock skew, including running Home chats); remote paired Bots (`server` field) are not polled locally; polling backs off adaptively when the island is hidden and Orca is in the foreground. Bot avatars are resolved locally and read-only (`src/bot-avatar.ts`): `~/.orca/bots/<folder>/bot.json`, the transparent mascot WebP in Orca’s installation resources (`mascot:<ID>`), or `avatar.png` in the Bot folder (`upload:<version>:<digest>`), plus legacy emoji; only PNG/WebP validated by magic bytes, size, symlink and path-containment checks, and strict `#rrggbb` backgrounds are accepted — zero network, zero SVG. The island and console prefer circular real avatars, falling back to emoji, original Agent **brand icons** (10 original SVG + 35 embedded PNG covering 40+ Coding Agents, see above) or initials, and Bot items fall back the same way — BotTracker rows without a local avatar/emoji get their PNG brand mark (`brand:<key>`) while SVG brands keep rendering inline. Bot display names prefer `botName` over `agent`. Before presentation, `getState()` merges duplicate Agent and Bot entries sharing a canonical Bot chatId: a `bot_item` suppresses non-failed Agents and duplicate Bot chats; a `bot_chat` keeps the live/unread/newest Agent and fills in the real title and Bot name; historical read `done` rows for the same Bot collapse to the newest one (hidden while that Bot has an active/unread/failed row); failed Agents are always preserved. `jumpToItem` enriches by the same chatId and merged item IDs still jump and dismiss unread correctly. `AgentTracker` entries are enriched against the same local `BotAvatarStore` index in the worker: workspace paths must be strictly inside `<botsRoot>/<record.folder>` (rejecting prefix-substring false matches), otherwise matching is exact by `workspaceName` (or `agent:pane:` title); matches fill Bot avatar fields, `botName`, and the `bot_chat` jump target (chatId extracted from `structured-agent-session-<uuid>:`), and a matched Bot item whose `paneKey`/`terminalId` carries a structured chat id upgrades any non-`bot_chat` target (including a `terminal` target created or refreshed when AgentTracker later receives `terminalId`) to the `bot_chat` target; ordinary non-structured terminal Agents keep their `terminal` target and stay excluded from the Bot-only island. Agent names come from event or session metadata first; when missing, a safe word-boundary inference checks title/paneKey/terminalId while skipping path-like strings so ordinary project directory names are not misclassified; a newly created non-Bot entry that still lacks an agent triggers a debounced, non-blocking, read-only `agents.list({ workspaceId })` backfill per workspace. If another backfill need arrives while a request is in flight, a `dirty` flag runs one coalesced follow-up round instead of dropping newer entries (at most one request per workspace at a time), logging errors quietly. Full workspace paths remain internal and never enter UI, snapshots, or logs. Panel state and click-to-jump (`island.jump`) share the same enrichment so an item displayed as “Open Bot chat” really calls `openBotChat`. The avatar index is refreshed once on activation so the first frame already shows local Bot avatars; `island.state.avatars` only sends keys actually referenced by current items.
- **v0.2.0 Helper and panel behaviors**:
  - **Flush edge snapping and zero-displacement expansion**: docked and edge-snapped capsules collapse their edge-side shadow padding to sit flush against the work-area edge; expanding the grouped card (by click since v0.2.4) keeps the capsule’s screen coordinates fixed (zero displacement); the card list keeps its `.card-list` nodes and scroll offset across state pushes instead of jumping back to the top, and unchanged state pushes are deduplicated before re-render.
  - **macOS Dock behavior**: the Helper runs as an accessory app (`NSApplicationActivationPolicyAccessory`) with the Dock icon hidden (`set_dock_visibility(false)`) and re-asserts the accessory policy after tao’s delegate runs, so no generic `exec` icon appears in the Dock; the drag loop and timers cooperate so dragging stays smooth.
  - **Remote Orca Server monitoring**: read-only `orca worktree ps --environment <selector> --json` surfaces paired Remote Orca Server workspaces, remote Agents and remote Bot home workspaces as regular island rows labelled with their server; remote Bot rows can focus or open their local desktop Bot window; `enableRemoteMonitor` (default `true`) controls remote polling and failures degrade quietly. Remote Bots can be given a manually picked offline mascot avatar and optional `#rrggbb` background (persisted per Bot in `storage:own` as `remoteBotAvatars`); remote Bots without a usable avatar fall back to the stable server-colour + Bot-initial placeholder (v0.2.4, Issue #46) instead of an Agent brand icon.
  - **Unified ordering and capsule history window**: Worker and Helper share one deterministic order driven by real activity timestamps; `sortMode` defaults to `status-recent` (also `unread-first`, `recent`), and `capsuleHistoryWindow` controls how far back read finished entries stay in the floating capsule (`24h` default, plus `7d` and `all`).
  - **Offline four-language UI**: the console panel, status bar, desktop notifications and the floating-island Helper switch offline between `en`, `zh-CN`, `ko` and `ja` (`language` setting, default `zh-CN`); the Worker forwards `config.language` to the Helper, the panel caches the choice locally and `island.settings.update` persists it.
  - **Console topbar brand mark**: the console topbar renders a custom inline Agent Island SVG mark (no external asset, no `xmlns`, no legacy island glyph).
  - **Panel push budget and state cache**: `orca.panels.post` pushes use the host’s 256 KiB cap while `buildPanelPushState` targets a 200 KiB budget (omits `availableMascots`, trims catalog-resolvable mascot avatars, and drops remaining avatars if still over budget); `island.getState` / `island.refresh` return full state through the 1 MiB request channel. The panel caches the mascot catalog and referenced avatars, restores them for trimmed pushes, and triggers at most one gated background `island.getState` refetch per missing-avatar signature (up to 64 attempted signatures, no concurrent or repeated requests), including unresolved `mascot:*` keys before the catalog has been initialized.
  - **Target validation**: `bot_chat` targets may omit `chatId` for remote Bots to focus/open the local desktop Bot window; the Worker validates `terminal` (`terminalId` / `workspaceId`), `workspace` (`workspaceId`) and `bot_chat` (`bot` / `chatId` / `botId` / `environmentId` / `workspaceId`) ids with `CONTROL_CHARS_PATTERN` (C0, DEL, C1, `U+2028`, `U+2029`), while Rust `parse_target` validates `terminalId` / `workspaceId` for `terminal`, `workspaceId` for `workspace`, and only `bot` / `environment` / `chatId` for `bot_chat` with Unicode `Cc` control characters.
- **v0.2.3 panel and macOS Helper behaviors**:
  - **Collapsible console panel**: the Overview, Settings and Helper sections plus the Done & failed group can be collapsed and expanded from their header toggles, with preferences persisted locally; each header shows a live localized summary (`{total} items · Needs you {needsYou}`, `On · {percent}%` / `Off · {percent}%`, `{summary} · v{version}`, `{count} unread`) and localized collapse/expand aria labels. The Helper section auto-expands once and shows its attention badge only for genuine failures (`error` phase, unsupported platform, or a fatal `lastError` outside busy phases); downloading/verifying/starting/stopped/idle/ready phases and a healthy → stopped → starting → running restart stay neutral and never trigger a false degraded warning. Newly unread finished items still auto-expand the finished group once.
  - **macOS fixed-canvas smooth island**: the visible macOS panel keeps the expanded canvas size for its whole visible lifetime; native phases (`hidden / showing / collapsed-stable / expanding / expanded-stable / collapsing / hiding`) and slot CSS variables are applied through `window.__agentIsland.setPhase` / `setSlots`, so expand/collapse only flips composited opacity/transform phases without `SetFrame`. Transitions (show 120 ms, expand 160 ms, collapse 140 ms, hide 120 ms, with a 24 ms show delay) collapse to 0 ms under `prefers-reduced-motion: reduce`. Transparent areas are click-through (`ignoresMouseEvents` plus native hit regions); deferred frame commits wait for a double-rAF `frame_applied` token acknowledgement or a 150 ms fallback, commit only the current token while its target rect still matches the desired layout, drop stale frames, and stage CSS slots, hit regions and engine metrics atomically with the frame so drag release and orientation/card-side flips stay consistent. The card question bubble clamps to 3 lines with the full text exposed as a title tooltip.
- **Click to jump**: `orca window focus main` restores the window, then host `terminal.focus` / `workspace.open`, or `orca bot chats open <chat-id> --bot <name> --focus`; failures return stable error codes and fall back safely. For a remote Bot it best-effort opens the remote chat, focuses a matching live local Bot/main-window view if present, then focuses the main window and calls host `workspace.open { workspaceId: 'folder:<id>' }` to open the paired Bot home in the existing main window (v0.2.5, Issue #51) before falling back to `orca open --new-window --bot <bot> --host runtime:<environmentId>`.
- **Helper re-download and old-version cleanup (v0.2.6, Issue #56)**: the console Helper section adds **Re-download helper** and **Clean up old versions**. Re-download stops a running helper, deletes only the pinned `HELPER_VERSION` cached binary, re-downloads that exact version from its official GitHub Release, verifies SHA-256 and restarts; it never downloads another version or skips verification, shows progress/disabled buttons while busy, reuses existing download errors, and falls back to the "Helper not installed" state with the Download & enable entry if the old file was removed before a failed download. Cleanup lists cached version folders other than `HELPER_VERSION` with their sizes, deletes only version-named, non-symlink folders under the `bin` cache root (re-checking that the pinned version is not in the list), skips and reports unremovable entries, leaves the running helper untouched, and never touches a custom `helperBinaryPath` (cache cleanup still works while a custom path is set).
- **Desktop Helper management**: platform-specific download from GitHub Releases (HTTPS only, host `github.com` or `*.githubusercontent.com`, up to 5 manual redirects, streaming read aborted as soon as the size limit is exceeded) → SHA-256 verification (on-disk temporary file; timeout covers the whole response body) → atomic move into the per-user cache directory → spawn without a shell; cached files are re-hashed before launch to prevent swap-after-detect, and verification failures are never executed; a Helper `fatal` error terminates and reaps the process without blocking later starts/restarts. Supports a custom `helperBinaryPath` for local development; when macOS Gatekeeper or Windows SmartScreen blocks the binary, the console shows three-step unsigned-binary guidance.
- **Rust floating-island Helper**: borderless, transparent, always-on-top, non-activating native window with an embedded WebView capsule and click-expanded grouped card:
  - Shown only when Orca is minimized/unfocused/always according to `visibility` and the master switch is enabled; Orca minimize/restore/focus changes are driven by OS hooks (Windows `SetWinEventHook` + fallback polling; macOS `NSWorkspace` notifications + polling), hidden by default and never shown when there is no Orca window; both platforms use strict identity (`Orca.exe` / macOS `com.stablyai.orca*` or exact `Orca`/`Orca DEV` names) and exclude the Helper itself, aggregating all top-level windows for visibility and focus (macOS uses CoreGraphics on-screen window `layer == 0`, covering `Cmd+H`/`Cmd+M`).
  - Docks to `left` / `right` (vertically centered) or `top` / `bottom` (horizontally centered; default `right`, `bottom` docks to the bottom edge and expands the card upward), and can be freely dragged from anywhere on the capsule/slots (4 px start threshold; on release or 30 s timeout clamps into the monitor work area and reports `dock_moved { edge, x, y }`). Free-drag settle (`settle_free_drag`): a drop within 96 px (times DPI scale) of the top/bottom edge and closer to top/bottom than left/right switches to horizontal `top`/`bottom`; otherwise it stays vertical `left`/`right` by screen half; direction changes preserve the drop’s horizontal or vertical center (keeping the side position near an edge, aligning to the original bottom edge when switching to bottom) and **never force-snap to screen center**. Free position persists in `storage:own` as `islandPosition`, clamps to the nearest/primary monitor after restart or display removal, and can be reset by the panel’s reset-to-center action or a user-changed `dockEdge` (the `dock_moved` settings write-back never clears the free position). Expanding the grouped card keeps the capsule’s screen coordinates fixed and picks left/right/top/bottom relative to the capsule center and work-area center (bottom dock opens upward). Both platforms use cursor tracking and a non-blocking event loop (16 ms `WaitUntil`, never blocking the UI thread) rather than racy native window dragging; multi-monitor and mixed-DPI setups use the work area containing the cursor/target point (excluding taskbar/Dock), and Windows WebView2 re-applies bounds explicitly in physical pixels.
  - Display scale: setting `islandScale` (0.6–1.3, 0.01 precision, default 0.8, console slider `step=1`, live, never silently rounded); one shared `ScaledMetrics` drives window geometry and embedded CSS variables/card size. At the 0.8 reference: capsule thickness 48, slot 36, avatar 28, badge 13, card 370×482; 0.6/0.8/1.0/1.3 scale monotonically without clipping. The window’s transparent shadow margin `SHADOW_PAD` is fixed at 16 logical pixels (does not shrink with UI scale); inline CSS shadow spread is strictly below that value, `backdrop-filter` is removed with more opaque surfaces, and the overflow button box aligns to the slot size, so card shadows and controls are never clipped at the window edge.
  - Strictly mirrors `docs/protocol.md` field by field (256 KiB line limit, CRLF stripping, blank-line skip, unknown fields ignored, invalid messages dropped without exiting); the first stdout message is `ready`.
  - WebView heartbeat (2 s), page-ready timeout (10 s), and process-failure watchdog: rebuilds with backoff and reports `error { fatal: true }` after repeated failures.
  - No listening ports, no external resources, no telemetry, no bundled Chromium.
- **Console panel**: KPI cards (working / needs attention / done / failed), item list (24×24 circular real avatars, original Agent/Bot brand icons — 10 original inline SVGs on a 24 px neutral circle with a 16 px glyph (≈67%) and 35 embedded PNG brand marks via `brand:<key>` data URIs contained at 68% so they are never clipped — or emoji/initials, elapsed time, tokens, message count, question, jump, dismiss unread), island switch and settings (island-size slider + reset, custom-position hint + reset-to-center), Helper status card and error guidance; follows Orca `--orca-*` theme tokens for light/dark (`island.theme.sync` persists the latest theme and sends it to the Helper), with no horizontal overflow from 520 px to 1440 px; uses a fixed partition skeleton `#slot-*` (real flex/block boxes, no `display: contents`) with debounced incremental updates: only sections with changed stable signatures are recomputed, the panel state signature ignores the Bot poll timestamp `lastPolledAt`, `slot-settings` normalizes both `data-relative-ts` attributes and text, `#slot-items` coordinates DOM by `data-item-id` (reusing/moving/updating `.item` nodes, preserving loaded avatar nodes on content updates, reusing nodes across group/order changes, using an advancing-cursor child-order reconciler so nodes are never misordered by a fixed anchor), header counts and group visibility update in place, already-focused elements skip redundant `focus()`, and elapsed/relative times update in place via `tick()`; settings are protected while dragging the slider; avatar inline data URIs decode synchronously with no lazy loading; all dynamic text (including Bot errors and relative times) is HTML-escaped, and only strictly validated PNG/WebP base64 data URIs can become `<img src>`.
- **Commands**: `Agent Island: Toggle island visibility`, `Open console`, `Re-detect and restart Helper`, `Refresh status`.
- **Settings**: `visibility` (default `when-minimized`), `dockEdge` (`left` / `right` / `top` / `bottom`, default `right`), `enableBotMonitor` (default `true`), `enableRemoteMonitor` (default `true`), `enableNotifications` (default `false`; opt-in to avoid duplicating Orca's built-in system notifications and exposing the current host `publisher.id` prefix in notification titles; when enabled it covers Agent failure / completion / needs-attention and Bot decision alerts), `helperBinaryPath` (default empty), `islandScale` (number, 0.6–1.3, 0.01 precision, default 0.8), `sortMode` (`status-recent` / `unread-first` / `recent`, default `status-recent`), `capsuleHistoryWindow` (`24h` / `7d` / `all`, default `24h`), and `language` (`en` / `zh-CN` / `ko` / `ja`, default `zh-CN`). Also persists `islandVisible`, `helperEnabled`, `islandTheme`, `islandPosition` (`{x,y} | null`), and `remoteBotAvatars` in `storage:own`.

## Architecture

```text
┌────────────────────────── Orca Host ──────────────────────────┐
│  host APIs: workspace.list / agents.list / agent.listSessions │
│             terminal.focus / workspace.open / notifications   │
│  events: agent.status.changed, workspace.*                    │
│  settings / storage / panels                                  │
└───────────────┬──────────────────────────────┬────────────────┘
                │ OrcaWorkerApi                │ window.orca (frame)
        ┌───────▼────────┐            ┌────────▼─────────┐
        │ Worker process │            │ panel.html panel │
        │ dist/main.mjs  │◄─plugin────┤ (sandboxed HTML) │
        │  AgentTracker  │  .request  │ inline assets    │
        │  BotTracker    │  /on state └──────────────────┘
        │  HelperManager │
        │  jump / CLI    │      stdin/stdout NDJSON (no ports)
        └───┬────────┬───┘───────────────────────────────┐
            │        │                                   │
     ┌──────▼───┐ ┌──▼──────────────┐          ┌─────────▼────────┐
     │ orca CLI │ │ Helper process   │          │ user cache dir   │
     │ (read)   │ │ Rust native UI   │◄─download─┤ %LOCALAPPDATA% / │
     └──────────┘ │ (tao + wry)     │  SHA-256 │ Application      │
                  └─────────────────┘          │ Support          │
                                               └──────────────────┘
```

- **Worker** (`src/main.ts`) is the only component touching Orca host APIs, the local `orca` CLI, and the Helper process; every host method is guarded by `host.has(...)`, failures are logged and downgraded, and no unhandled rejection is produced.
- **Panel** (`src/panel/`) is an HTML frame inside Orca’s sandbox; it talks to the Worker only through `orca.plugin.request` (`island.getState / refresh / toggle / dismiss / jump / settings.update / theme.sync / helper.download / helper.restart / position.reset`) and receives state pushes via the `island.state` event.
- **Helper** (`helper/`, Rust 2021): a standalone executable started by the Worker as a child process (`shell: false`). `stdin` accepts `snapshot / config / avatar / theme / shutdown`; `stdout` emits `ready / error / orca_visibility_changed / dock_moved / focus_* / open_bot_chat / dismiss_done`; `stderr` is diagnostics only. Platform layer: Windows `tao` + `wry` (WebView2) + `windows-sys`; macOS `tao` + `wry` (WKWebView) + `objc2` custom non-activating `NSPanel`; other platforms compile a windowless stub for CI/Linux unit tests.
- **Helper protocol**: strictly typed single-line JSON (NDJSON) protocol v1; the field-level contract lives in `src/protocol.ts` / `docs/protocol.md`, mirrored field by field in `helper/src/protocol.rs`, with real-binary interoperability smoke-tested by `scripts/helper-smoke.mjs`.
- **Helper distribution**: asset names, download URLs, cache paths, and SHA-256 backfill are documented in [`docs/helper-release.md`](docs/helper-release.md).

### Directory structure

```text
orca-plugin.json          Orca plugin manifest (format 2, trusted-worker, 7 capabilities, store icon/cover/screenshots)
build.mjs                 esbuild build: Worker + single-file inline console panel
assets/
  icon.png                512x512 plugin/store icon (generated by capture-panel-demo.mjs)
  agent-icons/            35 original Orca PNG brand icons (unmodified) + NOTICE.md attribution
src/
  main.ts                 Worker activate/deactivate, state aggregation, events/commands/panel requests
  agent-tracker.ts        terminal Agent snapshots, five-state machine, unread marks, safe agent inference/backfill
  agent-brand.ts          static brand data access, null-prototype alias resolver, inline SVG builder
  agent-brand-data.json   source of truth: 10 original SVG glyphs, 35 PNG keys, normalized alias table
  agent-brand-icons.generated.ts/.json  generated by build.mjs: offline PNG data URIs + agentBrandIconFor
  bot-tracker.ts          read-only Orca Bot polling and adaptive throttling
  bot-avatar.ts           local read-only Bot avatar resolver (bot.json / mascot WebP / avatar.png / emoji)
  remote-tracker.ts       read-only paired Remote Orca Server workspace/Agent/Bot polling and row projection
  i18n.ts                 offline four-language dictionary (en / zh-CN / ko / ja) and formatters
  cli.ts                  safe local orca CLI wrapper (arg arrays, no shell, timeouts, output limits)
  jump.ts                 click-to-jump orchestration and error classification
  protocol.ts             Worker ⇄ Helper NDJSON protocol (validation, codec, streaming decoder, snapshot budget)
  helper-manager.ts       Helper detection, download, SHA-256 verification, cache, process lifecycle, degradation
  helper-manifest.ts      asset names, download URLs, cache paths, historical v0.1.0/v0.1.1/v0.2.0/v0.2.1/v0.2.3/v0.2.4 digests + backfilled v0.2.7 digests
  helper-errors.ts        launch failure classes and three-step unsigned binary guidance
  settings.ts             setting defaults, validation, patch merge
  panel-contract.ts       panel request/event names and types
  types.ts                shared types
  panel/                  console panel (index.html / styles.css / main.ts / format.ts / render.ts / reconcile.ts / state-cache.ts / state-adopt.ts / remote-bot-control.ts / language.ts)
helper/                   Rust Helper crate (orca-agent-island-helper 0.2.7; binaries are not committed)
  Cargo.toml / Cargo.lock
  src/main.rs             entry (platform::run)
  src/protocol.rs         protocol field validation, codec, bounded line reader (mirrors src/protocol.ts)
  src/visibility.rs       pure visibility decisions and reason classification
  src/layout.rs           capsule/card scale, dock edges, free-position layout, card side, work-area clamp, smart settle
  src/state.rs            revision/seq monotonicity, config/theme/snapshot/Orca visibility state machine
  src/engine.rs           UI updates, IPC commands, heartbeat/rebuild watchdog (platform-independent, unit-tested)
  src/ipc.rs              WebView → Rust IPC command parser
  src/ui.rs               embedded asset packing, escaping, state payload builder
  src/ui/                 index.html / styles.css / app.js (embedded via include_str!)
  src/platform/mod.rs     event loop events and platform dispatch
  src/platform/win.rs     Windows window/WebView2/Orca detection/global hooks
  src/platform/mac.rs     macOS NSPanel/WKWebView/NSWorkspace monitoring
  src/platform/stub.rs    windowless stub for non-Windows/macOS (Linux unit tests)
scripts/
  validate-plugin.mjs     CI offline validation: bundled official schema + packaging/LF/capability/UI network scan
  orca-plugin.v2.schema.json  offline copy of the official orca-plugin v2 schema
  helper-smoke.mjs        Helper executable NDJSON smoke test (does not pop a window)
  capture-panel-demo.mjs  reproducible fictional demo assets (static brand JSON, staged atomic output): icon, cover, 1440x900 screenshots
test/                     Vitest unit/integration tests (no real Orca or network access)
docs/
  protocol.md             field-level protocol contract (Worker and Rust Helper)
  helper-release.md       Helper release, SHA-256 backfill, unsigned guidance, store asset notes
  screenshots/            cover + 4 latest 1440x900 store screenshots (+ legacy console-narrow-520.png)
dist/                     committed build output: main.mjs, panel.html
README.md                 English documentation (this file)
README.zh-CN.md           Simplified Chinese documentation
.github/workflows/
  ci.yml                  plugin checks + Helper Linux/Windows/macOS tests + three-platform Release builds
  release.yml             on helper-v* tag: build assets, generate SHA256SUMS.txt, create draft Release vX.Y.Z
```

## Development and build

Requirements:

- Node.js ≥ 20 (developed and verified on Node 26 here), npm
- Orca desktop ≥ 1.4.260 (manifest `engines.orca`; highest host API used is 1.10 `agents.list({ workspaceId })`; see the `Since` annotations in the Orca-generated `.orca/types`)
- Local `orca` CLI (`orca plugin validate / dev load / shot / types`, etc., installed with Orca desktop)
- Rust ≥ 1.92 (`rustup` stable; verified locally with 1.100.0); Windows requires the WebView2 Runtime (included in Windows 11)

```bash
# Install dependencies (dev dependencies only: typescript, esbuild, vitest, @types/node; no runtime dependencies)
npm ci

# Generate Orca host plugin types (output under .orca/types, git-ignored)
npm run types

# Type check (source + tests; requires .orca/types)
npm run typecheck

# Build: dist/main.mjs (Worker) and dist/panel.html (inline panel)
npm run build

# Full unit suite (929 tests in 24 test files; no real Orca or network access)
npm run test

# Manifest validation (official CLI installed with Orca)
npm run validate          # equivalent to: orca plugin validate .

# Offline validation (same as CI, no orca CLI needed)
node scripts/validate-plugin.mjs

# One-shot: typecheck + build + tests + validation
npm run verify
```

### Helper build, tests, and preview

```bash
cd helper

# Rust unit tests (protocol/state/layout/engine/Orca detection/drag/UI asset scan plus platform tests; 176 tests locally on Windows; macOS/Linux run in CI)
cargo test --locked

# Format check
cargo fmt --all -- --check

# Build the current platform Release binary
cargo build --release --locked
# Windows output: helper/target/release/orca-agent-island-helper.exe
# macOS output:   helper/target/release/orca-agent-island-helper

# Cross-target type checks (no Apple toolchain needed; CI compiles and links on real macOS runners)
DOCS_RS=1 cargo check --target aarch64-apple-darwin
cargo check --target x86_64-unknown-linux-gnu
```

- **Preview the island**: setting `AGENT_ISLAND_PREVIEW=1` starts the Helper in idle state so the island is visible even without an Orca window; normal startup stays hidden until Orca window state and `config` arrive.
- **Protocol smoke test**: from the repo root run `node scripts/helper-smoke.mjs` (uses `helper/target/release/orca-agent-island-helper.exe` / the extensionless macOS binary by default). It starts the real Helper, asserts the first line is `ready`, sends `config/theme/snapshot` and malformed lines, validates JSON output and exit codes, and checks for residual processes. Pass a positional binary path to test another build, e.g. `node scripts/helper-smoke.mjs helper/target/release/orca-agent-island-helper.exe`.
- **Connect to real Orca**: for local end-to-end testing, set `helperBinaryPath` to `helper/target/release/orca-agent-island-helper(.exe)` in settings (see the manual checklist below). `HELPER_VERSION` is `0.2.7`, and `HELPER_SHA256['0.2.7']` is backfilled with the three verified Release `v0.2.7` digests (Release workflow run `52687160913`): default `detect()` reports `manifestReady: true` with the platform digest offline, and the default Download & enable flow targets the `v0.2.7` Release URL and verifies the embedded digest (mismatched bytes are rejected with `checksum_mismatch`); injected empty or malformed manifests are still refused with `manifest_placeholder` before any network request or process spawn. The assets are staged in Draft Release `v0.2.7` until that Release is published. Historical `HELPER_SHA256['0.2.4']` (Release run `52459497647`) plus `0.2.3` (run `52285177376`), `0.2.1` (run `51964063303`), `0.2.0`, `0.1.1` and `0.1.0` remain embedded and ready, byte-for-byte unchanged.
- **Regenerate screenshots and store assets**: from the repo root run `node scripts/capture-panel-demo.mjs [outDir]` (default `outDir` is `docs/screenshots`; it also writes `assets/icon.png`). It uses a local headless Chromium (`CHROME_PATH` / `EDGE_PATH` overrides; Chrome/Edge are auto-detected), reads brand data statically from `src/agent-brand-data.json` + `src/agent-brand-icons.generated.json` (no dynamic code evaluation), renders the real `dist/panel.html` and the real `helper/src/ui/` page with mock data, checks browser exit status/signal and image dimensions/byte limits, writes each image to a staged temp file and atomically renames it into place, and prints dimensions/bytes for every image. It never starts the Helper or touches Orca settings/storage; the legacy `console-narrow-520.png` is left untouched.

### Load in real Orca for debugging

```bash
# Load the development plugin (first time: approve the fingerprint as prompted)
orca plugin dev load .

# View Worker logs
orca plugin logs local.agent-island

# Capture console screenshots (light / dark; minimize Orca first if needed for theme)
orca plugin shot local.agent-island --panel console --theme light --out .orca/shots/console-light.png --json
orca plugin shot local.agent-island --panel console --theme dark  --out .orca/shots/console-dark.png  --json

# Unload the development plugin
orca plugin dev unload .
```

Notes:

- First activation never downloads or starts the Helper automatically; only after clicking **Download & enable desktop island** in the console and a successful start is the enabled state remembered. The normal download verifies the embedded digest for `HELPER_VERSION` (`0.2.7`); the `0.2.7` entries are backfilled with the verified Release workflow run `52687160913` digests, so default `detect()` reports `manifestReady: true`, and Download & enable targets the `v0.2.7` Release URL. The assets stay in Draft Release `v0.2.7` until the maintainer publishes it. Historical published digests for `0.2.4`, `0.2.3`, `0.2.1`, `0.2.0`, `0.1.1` and `0.1.0` remain embedded and ready; empty or malformed manifests (for example an injected manifest) are always refused with `manifest_placeholder` before any network request, and a custom `helperBinaryPath` still takes precedence for local builds.
- Development verification does not fire real notifications: `enableNotifications` defaults to `false`; when explicitly enabled, notifications only fire on genuine transitions into `blocked/done/failed` (Waiting is no longer a Needs-you alert since v0.2.4) or the first new Bot `Needs you`, and initial snapshots/first polls stay quiet.
- `dist/` is built and committed; `.orca/`, `node_modules/`, and `helper/target/` are git-ignored and never committed.
- All images under `docs/screenshots/` referenced by the manifest (`cover.png`, `island-dark.png`, `island-light.png`, `console-dark.png`, `console-light.png`) are generated by `scripts/capture-panel-demo.mjs` from **fictional demo data** (examples such as `Example Project Alpha`, `Example Project Beta`, `Example Studio Gamma`, `Example Bot`); no real workspace names, paths, PIDs, or account data are present. The legacy `console-narrow-520.png` is retained unchanged and excluded from the store manifest.

## CI / CD

`.github/workflows/ci.yml` (pull requests to `main`, pushes to `main`, manual dispatch):

- **Plugin job** (`ubuntu-latest`, Node 24): `npm ci` → `node build.mjs` → `git diff --exit-code -- dist/` (reproducibility) → `npx vitest run` → `node --check helper/src/ui/app.js` → `node scripts/validate-plugin.mjs` (bundled official JSON Schema + packaging/LF/capabilities/panel zero-network scan) → LF line-ending check → reject committed Helper binaries / `target/`.
- **Helper tests** (matrix `ubuntu-latest / windows-latest / macos-15-intel`): `cargo fmt --check` (Linux) and `cargo test --locked` (all three platforms compile and run platform code).
- **Helper builds** (matrix Windows x64, macOS arm64, macOS x64): `cargo build --release --locked --target ...`; the Windows job also runs `node scripts/helper-smoke.mjs` with `HELPER_BIN=<matrix binary>`, macOS binaries run ad-hoc `codesign --force --sign -` and `codesign --verify`, then artifacts are uploaded.

**Honest coverage note**: CI has no official `orca` CLI (it ships with Orca desktop and is not on npm). `npm run typecheck` (needs `.orca/types` generated by `orca plugin types`) and `orca plugin validate .` run locally; CI uses `scripts/validate-plugin.mjs` against the bundled schema copy and runs all Vitest tests plus the dist reproducibility check. macOS binaries are really compiled and linked in CI, but macOS runtime behavior cannot run on the Windows dev machine; only cross-target type checking (`DOCS_RS=1 cargo check --target aarch64-apple-darwin`) is done locally.

### v0.2.7 release

- **Stage 1 (merged):** PR #62 squash-merged into `main` as **`M1_v027 = 6c2b5baed41035e5d7ff2017fc6c9979d615bf83`**, and `main` push CI run [`52686869191`](https://github.com/williamscohen/orca-agent-island/actions/runs/52686869191) passed 7/7 jobs on attempt 1. Stage 1 synchronized plugin and Helper version markers to `0.2.7`, added empty `HELPER_SHA256['0.2.7']` placeholders, updated the version-bound Rust protocol test, and rebuilt `dist/`; historical digests and entries stayed unchanged.
- **Helper build and Draft Release:** annotated tag `helper-v0.2.7` (tag object `7b8492399d9040262f5dc97ad61cb4fb21a3de5d`, message `Release Agent Island helper v0.2.7`, dereferences to `M1_v027`; pushed once) triggered Release workflow run [`52687160913`](https://github.com/williamscohen/orca-agent-island/actions/runs/52687160913) (4/4 jobs success on attempt 1). It created Draft Release `v0.2.7` (id `503474779`, name `Agent Island v0.2.7`, `tag_name: v0.2.7`, `draft: true`, `prerelease: false`, `target_commitish: main`, 4 uploaded assets: the three platform Helpers and a 311-byte `SHA256SUMS.txt`).
- **Four-way verification:** all four assets were downloaded outside the repository and checked byte-for-byte against local SHA-256 recomputation, `SHA256SUMS.txt`, and the GitHub API `assets[].digest`. Verified results: `win32-x64` `2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72` (704,000 bytes), `darwin-arm64` `e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9` (942,384 bytes), `darwin-x64` `120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5` (978,768 bytes), and `SHA256SUMS.txt` `c35fd83e8aca03f880afb929cf53ea7c84af5c15ec815202d9bb14616ff86ee7` (311 bytes). The temporary download directory was removed after local and PR validation.
- **Stage 2 (open for review; stopped before merge):** branch `release/v0.2.7-stage2-checksums`, based on `M1_v027`, backfills `HELPER_SHA256['0.2.7']`, restores the default manifest tests to ready, synchronizes the release documentation, and rebuilds `dist/`. `helper/` and `.github/workflows/` have zero diff relative to `M1_v027`, and all 7 capabilities remain unchanged.
- **STOP state:** the Stage 2 PR is not merged, no `v0.2.7` tag exists, Draft Release `v0.2.7` is not published, and the published historical tags/Releases and Owner live plugin environments are untouched.
- Test scale: 24 test files / 929 Vitest cases; 176 Rust unit tests locally on Windows.

### v0.2.6 release

- **Plugin-only feature release (Issue #56):** adds **Re-download helper** (`island.helper.redownload` → `HelperManager.redownload()`): if running, stops the helper first; deletes only `<cache root>/<HELPER_VERSION>/<asset>` (where the cache root is `%LOCALAPPDATA%\orca-agent-island\bin` on Windows or `~/Library/Application Support/orca-agent-island/bin` on macOS); re-downloads the same pinned version from its official Release; verifies SHA-256; writes the cache and starts the helper again. A missing/placeholder manifest is refused before any deletion or network request; download failures reuse the existing download error copy while cache deletion or process-stop failures report their own readable errors; if the old binary was already deleted and the download fails, the state falls back to "Helper not installed" with the Download & enable entry. Deletion/write operations verify the pinned version folder is a real directory inside the cache root, compare the custom/running helper path via realpath (case-insensitively on Windows/macOS) before every version folder, skip a version when it cannot be confirmed unrelated, and abort without deleting or starting when the old process is not confirmed exited. Adds **Clean up old versions** (`island.helper.cleanup` → `HelperManager.cleanOldVersions()`): lists version-named, non-symlink folders under the `bin` cache root other than `HELPER_VERSION` with recursive regular-file sizes (`state.helper.oldCacheVersions`), deletes only those folders (re-confirming the pinned version is never included, skipping symlinks, reporting unremovable entries without aborting), reports removed versions/skipped versions/skipped files/freed bytes, keeps the running helper alive, and works while a custom `helperBinaryPath` is set without touching the custom file. UI adds progress/disabled states, four-language copy (`en` / `zh-CN` / `ko` / `ja`) and keeps the 7 capabilities unchanged.
- **Reuses the v0.2.4 Helper:** plugin version markers are `0.2.6` (`package.json`, `package-lock.json` root entries, `orca-plugin.json` `version`, the four-language console topbar subtitle, and the worker banner; `orca-plugin.json` `cover.alt` is a reuse note for the v0.2.4 store screenshot, not a 0.2.6 version marker); `HELPER_VERSION` remains `'0.2.4'`, `HELPER_SHA256` keeps its backfilled `0.2.4` digests and historical entries, and `helper/` plus `src/helper-manifest.ts` are untouched (no new Helper release).
- Test scale: 24 test files / 919 Vitest cases; 176 Rust unit tests locally on Windows (`helper/` unchanged).

### v0.2.5 release

- **Plugin-only fix release (Issue #51):** `jumpRemoteBotChat` keeps the best-effort remote chat open and the live-window / main-workspace focus steps, then (before `openBotWindow`) focuses the main window and calls host `workspace.open { workspaceId: target.workspaceId }` when the target has a remote folder workspace and the host supports `workspace.open`; success records `workspace-open` and never spawns a new window, while failure or an unsupported host falls back to the existing new-window path. BotTracker remote `bot_item` / `bot_chat` rows (the usual remote task rows) inherit the folder `workspaceId` from the matching RemoteTracker Bot-home row in both panel state and `findAnyEntry` (candidates whose `botId` or Bot name conflicts with the target are excluded first, though equal `botId` always counts as the same Bot; `environmentId` is preferred when both rows carry one and environment names are compared case-sensitively; remaining candidates score by `chatId` → `botId` → Bot name), so panel jumps and Helper `open_bot_chat` open the main window for them too. Local Bot jumps are unchanged.
- **Known limitation:** `workspace.open` can only switch the main window to the remote Bot home, not one specific chat (a per-chat remote focus API is not available yet); a workspace owned by a separate Bot window may route there or fail and fall back.
- **Reuses the v0.2.4 Helper:** plugin version markers are `0.2.5` (`package.json`, `package-lock.json` root entries, `orca-plugin.json` `version`, the four-language console topbar subtitle, and the worker banner; `orca-plugin.json` `cover.alt` is a reuse note for the v0.2.4 store screenshot, not a 0.2.5 version marker); `HELPER_VERSION` remains `'0.2.4'`, `HELPER_SHA256` keeps its backfilled `0.2.4` digests and historical entries, and `helper/` is untouched (no new Helper release).
- Test scale: 24 test files / 840 Vitest cases; 176 Rust unit tests locally on Windows (`helper/` unchanged).

### v0.2.4 release

- **Stage 1 (merged):** PR #50 squash-merged into `main` as **`M1_v024 = 1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83`** (merged 2026-12-29T05:47:43Z; `Fixes #45, #46, #47, #48, #49`; Issues #45–#49 closed), and the `main` push CI run [`52459198699`](https://github.com/williamscohen/orca-agent-island/actions/runs/52459198699) passed 7/7 jobs. v0.2.4 ships Bot-only floating island rows (Issue #45), stable server-colour + Bot-initial placeholder avatars for remote Bots (Issue #46), click-to-expand grouped card on the island (Issue #47), Waiting as its own neutral group separate from Needs you (Issue #48), and the console's Helper section moved first and collapsed by default with a "Helper not installed" warning badge (Issue #49). No new capabilities (7 unchanged); `.github/workflows/` untouched.
- **Plugin and Helper version markers:** plugin markers are `0.2.4` (`package.json`, `package-lock.json` top-level and root-package entries, `orca-plugin.json` `version` and `cover.alt`, the four-language console topbar subtitle, and the worker banner in `build.mjs`); Helper markers are `0.2.4` (`helper/Cargo.toml`, the `orca-agent-island-helper` entry in `helper/Cargo.lock`, `HELPER_VERSION = '0.2.4'` in `src/helper-manifest.ts`, and `helper/README.md` crate version). `docs/screenshots/` was regenerated with fictional demo data in Stage 1.
- **Helper build and Draft Release:** annotated tag `helper-v0.2.4` (tag object `059d9157b88cafabf85d94afa27a1d2e041b064d`, message `Release Agent Island helper v0.2.4`, dereferences to `M1_v024`; pushed once) triggered Release workflow run [`52459497647`](https://github.com/williamscohen/orca-agent-island/actions/runs/52459497647) (4/4 jobs success), which created Draft Release `v0.2.4` (id `501934080`, name `Agent Island v0.2.4`, `tag_name: v0.2.4`, `draft: true`, `prerelease: false`, `target_commitish: main`, `published_at: null`, 4 uploaded assets: the three platform Helpers and a 311-byte `SHA256SUMS.txt`). All four assets were downloaded outside the repo and verified byte-for-byte against local SHA-256 recomputation, `SHA256SUMS.txt` and the GitHub API `assets[].digest`. Historical snapshot: that draft was later published as `v0.2.4` after PR #53 merged; `refs/tags/v0.2.4` now exists.
- **Stage 2 (merged via PR #53 as `M2_v024 = d731a7dcd3cff41c9d7a7796a83f082e364c251b`):** backfilled `HELPER_SHA256['0.2.4']` with the three verified digests (`win32-x64` `76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43` for 704,000 bytes, `darwin-arm64` `d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4` for 942,320 bytes, `darwin-x64` `143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3` for 978,704 bytes; `SHA256SUMS.txt` is 311 bytes with SHA-256 `de0777a25fa57c38eee0e3015d9fc3f6f24ff56775e30de335851e78a0804cd0`). `HELPER_VERSION` remains `'0.2.4'`, the version stays `0.2.4`, and historical `0.1.0`, `0.1.1`, `0.2.0`, `0.2.1` and `0.2.3` digests remain unchanged and ready. `test/helper-manifest.test.ts` and `test/helper-manager.test.ts` now assert the default manifest is ready with the real platform digests (default `detect()` reports `manifestReady: true` without network access or process spawn, and the default download targets the `v0.2.4` Release URL and rejects mismatched bytes with `checksum_mismatch`), while keeping the injected empty/malformed manifest refusal regression (`manifest_placeholder`, no fetch, no spawn) and the `readyManifest()` download/verify/cache/launch chain. `helper/`, `package.json`, `package-lock.json`, `orca-plugin.json` and `.github/workflows/` have zero diff relative to `M1_v024`. `dist/` was rebuilt and embeds the three real `0.2.4` digests.
- **Release state:** Release `Agent Island v0.2.4` is published with its three verified Helper assets and `SHA256SUMS.txt`; `v0.2.4` tag and historical `v0.1.0`, `v0.1.1`, `v0.2.0`, `v0.2.1`, `v0.2.2` and `v0.2.3` tags/Releases and `helper-v0.1.1`, `helper-v0.2.0`, `helper-v0.2.1`, `helper-v0.2.3` tags remain immutable (`helper-v0.2.4` is also immutable). v0.2.5 reuses the published v0.2.4 Helper assets and adds no new Helper binary.
- Test scale: 24 test files / 821 Vitest cases; 176 Rust unit tests (Windows local; Linux/macOS run in CI).

### v0.2.3 release

- **Stage 1 (merged):** PR #43 squash-merged into `main` as **`M1 = 311f3f7b6051079d15d448dbccd6d43bd2034309`** (merged 2026-12-28T11:26:02Z), and the `main` push CI run [`52285132647`](https://github.com/williamscohen/orca-agent-island/actions/runs/52285132647) passed 7/7 jobs. Prior history remains unchanged: PR #40 was merged at `e36b33153fa0ed8eb743f04f3d03855ac4ff936e` (Issues #38 and #39 closed; community PRs #36 and #37 consolidated with original authorship preserved); PR #41 and PR #42 reconciled merge ancestry with `merge -s ours` (zero tree change) so community PRs #36 and #37 show as MERGED on GitHub; the trees of `7d0fd288…` and `e36b3315…` are byte-for-byte identical, and `main` push CI run [`52280551822`](https://github.com/williamscohen/orca-agent-island/actions/runs/52280551822) passed 7/7 jobs.
- **Highlights from PR #40:** collapsible console panel Overview / Settings / Helper sections and Done & failed group with live localized summaries; Helper lifecycle and clean restart statuses no longer misreported as degraded/danger and only genuine failures auto-expand the Helper section; macOS fixed-canvas composited smooth transitions with zero flicker, transparent-area click-through, drag-release frame / CSS slots / native hit regions kept consistent across orientation and card-side changes, and 3-line question bubble clamp with full-text tooltip.
- **Plugin and Helper version markers:** plugin markers are `0.2.3` (`package.json`, `package-lock.json` top-level and root-package entries, `orca-plugin.json` `version` and `cover.alt`, the four-language console topbar subtitle, and the worker banner in `build.mjs` — a single banner line only); Helper markers are `0.2.3` (`helper/Cargo.toml`, the `orca-agent-island-helper` entry in `helper/Cargo.lock`, `HELPER_VERSION = '0.2.3'` in `src/helper-manifest.ts`, and `helper/README.md` crate version). No dependencies were added or upgraded; `.github/workflows/`, `orca-plugin.json` `capabilities`, `docs/screenshots/` and Helper runtime logic are unchanged relative to `M1` (only the version literal in the `ready_message_shape_is_stable` Rust test assertion was adapted in Stage 1).
- **Helper build and Draft Release:** annotated tag `helper-v0.2.3` (tag object `88bc49b4bcbfe6d92bfc5fcbeb4dc105ff5382f8`, message `Build Agent Island Helper v0.2.3`, dereferences to `M1`) triggered Release workflow run [`52285177376`](https://github.com/williamscohen/orca-agent-island/actions/runs/52285177376) (4/4 jobs success), which created Draft Release `v0.2.3` (id `500786141`, name `Agent Island v0.2.3`, `tag_name: v0.2.3`, `draft: true`, `prerelease: false`, `target_commitish: main`, 4 uploaded assets: the three platform Helpers and a 311-byte `SHA256SUMS.txt`). Historical snapshot: the Release was later published as `v0.2.3` after PR #44 merged the Stage 2 checksum backfill, and `refs/tags/v0.2.3` now exists. All four assets were downloaded outside the repo and verified byte-for-byte against local SHA-256 recomputation, `SHA256SUMS.txt` and the GitHub API `assets[].digest`.
- **Stage 2 (historical snapshot — prepared on branch `release/v0.2.3-stage2-checksums`, based on `M1`; later merged via PR #44 and Release `v0.2.3` published):** backfilled `HELPER_SHA256['0.2.3']` with the three real digests (`win32-x64` `01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907` for 679,424 bytes, `darwin-arm64` `1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f` for 925,808 bytes, `darwin-x64` `1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b` for 953,936 bytes; `SHA256SUMS.txt` is 311 bytes with SHA-256 `e0c61635f5f8c7570ad3fab85120b81e2f3a3b02253c6a3eba5fc8f3cacdfa7c`). `HELPER_VERSION` remains `'0.2.3'`, the version stays `0.2.3`, and historical `0.1.0`, `0.1.1`, `0.2.0` and `0.2.1` digests remain unchanged and ready. `test/helper-manifest.test.ts` and `test/helper-manager.test.ts` now assert the default manifest is ready with the real platform digests (default `detect()` reports `manifestReady: true` without network access or process spawn, and the default download targets the `v0.2.3` Release URL and rejects mismatched bytes with `checksum_mismatch`), while keeping the injected empty/malformed manifest refusal regression (`manifest_placeholder`, no fetch, no spawn) and the `readyManifest()` download/verify/cache/launch chain. `helper/`, `package.json`, `package-lock.json`, `orca-plugin.json` and `.github/workflows/` have zero diff relative to `M1`. `dist/` was rebuilt and embeds the three real `0.2.3` digests.
- **Stage 2 boundaries and next steps (historical snapshot before PR #44 merged):** the Stage 2 PR stayed open for the tripartite review gate; it does not merge itself or enable auto-merge, does not create or push `v0.2.3` or any other tag, does not publish Draft Release `v0.2.3` or touch any Release asset, and does not comment on or modify existing PRs/Issues. After review: merge Stage 2 into `main` to get `M2` and wait for `main` push CI 7/7, place annotated tag `v0.2.3` on `M2` (`release.yml` only triggers on `helper-v*`, so this does not rebuild or overwrite the verified assets), then manually Publish Draft Release `v0.2.3` and verify the public download URLs and clean-cache end-to-end download/verify/launch. Historical `v0.1.0`, `v0.1.1`, `v0.2.0`, `v0.2.1` and `v0.2.2` tags/Releases and `helper-v0.1.0`, `helper-v0.1.1`, `helper-v0.2.0`, `helper-v0.2.1`, `helper-v0.2.3` tags remain immutable.
- **Documentation:** `README.md`, `README.zh-CN.md`, `docs/helper-release.md` and `docs/protocol.md` are synced; `docs/protocol.md` fixes the WebView IPC extra-field description (extra fields on known messages are ignored while known fields keep parsing; only messages over 8 KiB, non-JSON, non-object, unknown `type` or known-field type mismatches return `IpcCommand::Ignore`), while `protocolVersion` remains `1` and the `reduced_motion` / `frame_applied` commands and `window.__agentIsland.setPhase` / `setSlots` bridge stay unchanged. `docs/screenshots/` keeps the v0.1.1 store captures (the capture script still pins the v0.1.1 digest).
- Test scale: 23 test files / 768 Vitest cases; 179 Rust unit tests on Windows/Linux and 182 on macOS.

### v0.2.2 release

- **Lightweight plugin-side fix release:** based on `M_PR34 = cc3947f0bdb83f2835f4108fe4b4c159ca99771f` (PR #34 squash-merged into `main`, `Fixes #33`; Issue #33 closed; `main` push CI run [`51981968345`](https://github.com/williamscohen/orca-agent-island/actions/runs/51981968345) passed 7/7 jobs). It fixes system notification behavior: `enableNotifications` defaults to `false` while explicitly saved values are preserved; real task titles are backfilled from task/session/terminal titles with upgradeable workspace/agent fallbacks; duplicate title/body text and short-window burst alerts are eliminated; title matching (`isDirectoryLikeTitle`), async notification guards, disposal/stale-entry checks and dedupe edge cases are hardened.
- **Reuses the published v0.2.1 Helper:** plugin version markers are `0.2.2` (`package.json`, `package-lock.json` root entries, `orca-plugin.json` `version` and `cover.alt`, the four-language console topbar subtitle, and the worker banner); `HELPER_VERSION` remains `'0.2.1'` and `helper/`, `src/helper-manifest.ts`, `.github/workflows/` and `docs/screenshots/` have zero diff relative to `M_PR34`. Users upgrading from v0.2.1 keep their cached Helper without re-downloading; new users download the verified v0.2.1 Helper from the published `v0.2.1` Release (`HELPER_SHA256['0.2.1']` holds the backfilled digests from run `51964063303`). No `helper-v0.2.2` tag is created.
- **Published:** PR #35 (branch `release/v0.2.2-bump`, based on `M_PR34`) squash-merged into `main` as `4bf638105f13580f7155b586825ceb67f0ff885f`; annotated tag `v0.2.2` (tag object `0ac94550794c178d6a684a365d6854215772d024`, dereferences to `4bf63810…`) was placed on that release commit, and Release `Agent Island v0.2.2` (id `498708779`, 0 uploaded assets) was published at 2026-12-26T18:07:34Z (`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.2`); historical `v0.1.0`, `v0.1.1`, `v0.2.0` and `v0.2.1` tags and Releases remain untouched.
- Test scale: 22 test files / 725 Vitest cases; 159 Rust unit tests (`helper/` unchanged).

### v0.2.1 release

- **Consolidation PR #30 (merged):** PR #30 squash-merged into `main` as `c4de020e6a0d93fd4fc29859ecbdb12cdd5ab0e3` (`Fixes #29`, `Refs #24, #25`, preserving attribution to @Pr1p and @YuLinXi in the commit trailers). PR #24 and PR #25 were closed with links to the merge. The `main` push CI run [`51961174684`](https://github.com/williamscohen/orca-agent-island/actions/runs/51961174684) passed 7/7 jobs.
- **Stage 1 (merged):** PR #31 squash-merged into `main` as `M1_v021 = c8f73ccb9b27ec452aadb9c76b48f8d281ee5ca0` (parent `c4de020e6a0d93fd4fc29859ecbdb12cdd5ab0e3`); the `main` push CI run [`51963794662`](https://github.com/williamscohen/orca-agent-island/actions/runs/51963794662) passed 7/7 jobs. All version markers are `0.2.1` (`package.json`, `package-lock.json`, `orca-plugin.json`, `helper/Cargo.toml`, `helper/Cargo.lock`, `HELPER_VERSION`), with the empty Stage 1 placeholders in `HELPER_SHA256['0.2.1']`, updated tests and documentation (22 test files / 695 Vitest cases at Stage 1; 159 Rust unit tests), and `helper/README.md` aligned (crate version and Windows drag timer `8 ms`).
- **Helper build and Release:** annotated tag `helper-v0.2.1` (tag object `1ed79d911b96da62ccd284364f4b88866d8bbc64`, dereferences to `c8f73ccb…`) triggered Release workflow run [`51964063303`](https://github.com/williamscohen/orca-agent-island/actions/runs/51964063303) (4/4 jobs success), which created Draft Release `v0.2.1` (id `RE_kwDOWfmf284dtv5P`, 4 assets). Its 311-byte `SHA256SUMS.txt` (SHA-256 `5f9bdd205b7e1f7ba150af60129ec3e280fa2e8129bfbed2d7633761cf15d84c`) and all four assets were downloaded outside the repo and verified byte-for-byte against local SHA-256 calculations and the GitHub API `assets[].digest`.
- **Stage 2 (merged):** PR #32 squash-merged into `main` as `M2_v021 = a97f6844ed7163b2c46ed9b9d7534826551959b5`; it backfilled `HELPER_SHA256['0.2.1']` with the verified digests (see the table below), updated manifest/manager tests, and synced documentation; `helper/` is unchanged relative to `M1_v021`.
- **Published:** annotated tag `v0.2.1` (tag object `a969265e205528eaf492ffe4f5d3ab3e93ce4d3c`, dereferences to `M2_v021`) was placed on `M2_v021`, and Release `Agent Island v0.2.1` was published at 2026-12-26T15:49:17Z (`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.1`) with the three Helper assets and `SHA256SUMS.txt`; the tag, Release and assets remain immutable.
- Historical `HELPER_SHA256['0.2.0']`, `HELPER_SHA256['0.1.1']` and `HELPER_SHA256['0.1.0']` digests remain unchanged and ready.

### v0.2.0 release

- **Stage 1 (merged):** PR #27 squash-merged into `main` as `M1_v020 = 1ebeae0df864622f1224e143b772a31f68b47c65` (parent `983239fa042aca57221d63d2e7e860ae7ed74988`; `M1_v020:helper` tree `677e26f68b2bbdacd632b1702f5c17bdbf2df8f5`). All version markers are `0.2.0` (`package.json`, `package-lock.json`, `orca-plugin.json`, `helper/Cargo.toml`, `helper/Cargo.lock`, `HELPER_VERSION`), with the three Stage 1 follow-ups (Rust `parse_target` control-character rejection, panel mascot-avatar refetch before catalog initialization, `adoptPanelState` wiring with distinct-URI avatar tests).
- **Helper build and Draft Release:** annotated tag `helper-v0.2.0` (tag object `27d4df11ed5858d7d297dd9d2d0e4871bdc1741d`, dereferences to `1ebeae0d…`) triggered Release workflow run [`51885953197`](https://github.com/williamscohen/orca-agent-island/actions/runs/51885953197) (4/4 jobs success), which created Draft Release `v0.2.0` (id `RE_kwDOWfmf284drn1Z`, 4 assets). Its 311-byte `SHA256SUMS.txt` (SHA-256 `1c181a2732e655545ac46fb311770ae5c51c166137e19df1f9d2324224f43585`) and all four assets were downloaded outside the repo and verified byte-for-byte.
- **Stage 2 (merged):** PR #28 backfilled `HELPER_SHA256['0.2.0']` with the verified digests, updated manifest/manager/runtime tests, closed review P2-1/P3-1 (Worker-side control-character rejection for `terminal` / `workspace` target ids plus accurate Worker-vs-Rust validation boundary docs) and synced documentation; `helper/` is unchanged relative to `M1_v020`.
- **Published:** annotated tag `v0.2.0` (tag object `0447ed7e8132d866978b124ebee4a5307e25db5f`) is on `200fbdff8dd00fc745f7bfaa54bb1c7d12f24450`, and Release `Agent Island v0.2.0` was published at `https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.0`; its tag and assets remain immutable.
- Historical `HELPER_SHA256['0.1.0']` and `HELPER_SHA256['0.1.1']` digests remain unchanged and ready.

### v0.1.0 release

- Release workflow run [`51713068677`](https://github.com/williamscohen/orca-agent-island/actions/runs/51713068677) built and verified the three platform Helper assets plus `SHA256SUMS.txt` on M1 (`b8eba5034106b1c5ba754564bbab649dc8b2f312`); the three SHA-256 values are backfilled in `src/helper-manifest.ts` (`HELPER_SHA256['0.1.0']`), and the four release assets were downloaded and verified locally against `SHA256SUMS.txt`.
- The official GitHub Release `Agent Island v0.1.0` (tag `v0.1.0`) publishes the three Helper assets and `SHA256SUMS.txt`. The release tag `v0.1.0` is placed on the release commit `M2` (the PR #2 merge into `main` that contains the backfilled digests and store resources).
- `.github/workflows/release.yml` is triggered only by `helper-v*` tags, so placing `v0.1.0` on `M2` does not rebuild or overwrite the assets verified by run `51713068677`. Never move, delete, or re-push a published release tag, because rebuild timestamps would change the binary hashes and invalidate the embedded digests.

### v0.1.1 release

- Release workflow run [`51750096278`](https://github.com/williamscohen/orca-agent-island/actions/runs/51750096278) (`helper-v0.1.1`) built and verified the three platform Helper assets plus the 311-byte `SHA256SUMS.txt` on M1 `96cb511ca6b445483a547be44504df11af96b599`; the three SHA-256 values are backfilled in `src/helper-manifest.ts` (`HELPER_SHA256['0.1.1']`), and the four release assets were downloaded and verified locally against `SHA256SUMS.txt`.
- PR #4 backfills `HELPER_SHA256['0.1.1']` and carries the v0.1.1 P2 follow-ups: BotTracker rows without local avatars/emoji fall back to their PNG brand mark, brand-token resolution guards long/non-digit tokens before the version regex, `inferAgentKind` only maps common-word agent aliases (`continue`, `factory`, `augment`, `aug`, `muse`, `pi`, `amp`, `kilo`, `goose`, `crush`, `ante`, `droid`) on exact whole titles, and the console screenshots/store assets plus docs show the real v0.1.1 Helper and 0.1.1 manifest digest. `HELPER_SHA256['0.1.0']` keeps the published v0.1.0 digests unchanged.
- The official GitHub Release `Agent Island v0.1.1` (tag `v0.1.1`) publishes the three Helper assets and `SHA256SUMS.txt`. The release tag `v0.1.1` is placed on the release commit `M2` (the PR #4 merge into `main` that contains the backfilled digests and store resources).
- `.github/workflows/release.yml` is triggered only by `helper-v*` tags, so placing `v0.1.1` on `M2` does not rebuild or overwrite the assets verified by run `51750096278`. The published `v0.1.0` tag/Release stays untouched; never move, delete, or re-push a published release tag, because rebuild timestamps would change the binary hashes and invalidate the embedded digests.

`.github/workflows/release.yml` runs only for `helper-v*` tag pushes (never for PR/CI or plain plugin release tags):

Permissions are least-privilege: top-level `permissions: contents: read`, with only the `release` job raised to `contents: write`; build/upload jobs stay read-only.

Staged release flow:

1. Push `helper-vX.Y.Z`: the three-platform matrix builds the Helper binaries, the `release` job downloads all artifacts and writes `SHA256SUMS.txt` in fixed order, then creates draft Release `vX.Y.Z`.
2. Open a PR to backfill the SHA-256 digests and store resources, and merge it into `main` (`M2`).
3. Place annotated tag `vX.Y.Z` on `M2` (since the workflow only triggers on `helper-v*`, this does not rebuild or overwrite assets) and publish Release `vX.Y.Z`.
4. Add the plugin to the Orca community directory from `M2`; `releases.lock.json` locks the complete release commit containing the real digests and store images.

The `release` step guards tag safety: it requires the `helper-` prefix, strips it into `RELEASE_TAG`, and validates strict SemVer 2.0.0 (`^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-((0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?([+]([0-9a-zA-Z-]+(\.[0-9a-zA-Z-]+)*))?$`), rejecting forms like `v1.2.3.4`, `v01.2.3`, `v1.2.3-`, `v1.2.3-.`, `v1.2.3+`, and `v1.2.3-01` while accepting `v1.2.3-rc.1` and `v1.2.3+build.5`. It queries an existing Release with `gh release view "$RELEASE_TAG" --json isDraft -q .isDraft`, capturing stderr and the exit code: on success it uploads with `--clobber` only when `isDraft` is `true` and refuses (non-zero exit) if already published; on failure it creates a new draft Release only when stderr matches `release not found` or `HTTP 404`, and for any other error (auth, network, API, empty output) it prints the error and exits 1 without creating or overwriting anything. New Releases use `gh release create "$RELEASE_TAG" ... --draft --target main --title "Agent Island ${RELEASE_TAG}" --generate-notes`.

The generated `SHA256SUMS.txt` contains, in fixed order:

   ```text
   orca-agent-island-helper-win32-x64.exe
   orca-agent-island-helper-darwin-arm64
   orca-agent-island-helper-darwin-x64
   ```

## Download and SHA-256 verification (v0.2.7 backfilled digests; v0.2.4 / v0.2.3 / v0.2.1 / v0.2.0 / v0.1.1 / v0.1.0 history kept)

Supported platforms: `win32-x64`, `darwin-arm64`, `darwin-x64`. The current plugin and Helper versions are both `0.2.7`: `HELPER_SHA256['0.2.7']` holds the three verified digests from Release workflow run `52687160913` on `M1_v027`, so `digestFor('0.2.7', platform)` / `isDigestReady('0.2.7', platform)` are ready and default `detect()` reports `manifestReady: true`. Download & enable verifies incoming bytes against the embedded digest; empty or malformed injected manifests are still refused with `manifest_placeholder`. Draft Release `v0.2.7` (id `503474779`) contains the three assets and `SHA256SUMS.txt`; it is not published yet and no `v0.2.7` tag exists. All four assets were downloaded outside the repository and verified byte-for-byte against local SHA-256 recomputation, `SHA256SUMS.txt`, and the GitHub API `assets[].digest`:

| Platform | Release asset | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 704,000 | `2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 942,384 | `e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 978,768 | `120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5` |

`SHA256SUMS.txt` for v0.2.7 (311 bytes, SHA-256 `c35fd83e8aca03f880afb929cf53ea7c84af5c15ec815202d9bb14616ff86ee7`, from Release workflow run `52687160913`) contains:

```text
2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72  orca-agent-island-helper-win32-x64.exe
e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9  orca-agent-island-helper-darwin-arm64
120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5  orca-agent-island-helper-darwin-x64
```

The v0.2.7 download URL (the assets remain Draft until the Stage 2 PR is merged and the Release is published):

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.7/<asset>
```

**v0.2.4 historical Helper (published and unchanged; v0.2.5 and v0.2.6 reuse these assets):** `HELPER_SHA256['0.2.4']` holds the three verified digests from Release `v0.2.4` (Release workflow run `52459497647` on `M1_v024`). The v0.2.4 assets and historical `v0.1.0` / `v0.1.1` / `v0.2.0` / `v0.2.1` / `v0.2.3` digests remain byte-for-byte unchanged. The v0.2.4 assets are:

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/<asset>
```

| Platform | Release asset | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 704,000 | `76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 942,320 | `d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 978,704 | `143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3` |

`SHA256SUMS.txt` for v0.2.4 (311 bytes, SHA-256 `de0777a25fa57c38eee0e3015d9fc3f6f24ff56775e30de335851e78a0804cd0`, from Release workflow run `52459497647`) contains:

```text
76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43  orca-agent-island-helper-win32-x64.exe
d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4  orca-agent-island-helper-darwin-arm64
143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3  orca-agent-island-helper-darwin-x64
```

`HELPER_SHA256['0.2.4']` is backfilled with these three digests. The following v0.2.3 section is retained as **historical** reference: the v0.2.3 Helper was built by Release workflow run `52285177376` into Draft Release `v0.2.3` (id `500786141`) and its three backfilled digests remain embedded and ready in `HELPER_SHA256['0.2.3']`. The historical v0.2.3 assets are:

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.3/<asset>
```

| Platform | Release asset | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 679,424 | `01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 925,808 | `1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 953,936 | `1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b` |

`SHA256SUMS.txt` for v0.2.3 (311 bytes, SHA-256 `e0c61635f5f8c7570ad3fab85120b81e2f3a3b02253c6a3eba5fc8f3cacdfa7c`, from Release workflow run `52285177376`) contains:

```text
01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907  orca-agent-island-helper-win32-x64.exe
1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f  orca-agent-island-helper-darwin-arm64
1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b  orca-agent-island-helper-darwin-x64
```

`HELPER_SHA256['0.2.3']` is backfilled with these three historical digests and remains embedded unchanged. `HELPER_SHA256['0.2.4']` is backfilled in Stage 2 with the verified v0.2.4 digests listed above.

The published v0.2.1 Release assets (reused unchanged by the historical v0.2.2 plugin-only release) remain available from:

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.1/<asset>
```

| Platform | Release asset | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 673,280 | `7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 908,960 | `025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 933,008 | `486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e` |

`SHA256SUMS.txt` for v0.2.1 (311 bytes, SHA-256 `5f9bdd205b7e1f7ba150af60129ec3e280fa2e8129bfbed2d7633761cf15d84c`, from Release workflow run `51964063303`) contains:

```text
7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964  orca-agent-island-helper-win32-x64.exe
025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085  orca-agent-island-helper-darwin-arm64
486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e  orca-agent-island-helper-darwin-x64
```

`HELPER_SHA256['0.2.1']` is backfilled with these three digests, so `digestFor('0.2.1', platform)` and `isDigestReady('0.2.1', platform)` report ready; the normal download verifies incoming bytes against them. The historical v0.2.2 plugin-only release kept `HELPER_VERSION = '0.2.1'` and reused these same published assets and digests; v0.2.3 bumps `HELPER_VERSION` to `'0.2.3'`, whose entry is backfilled with the real Release `v0.2.3` digests listed above (Release `v0.2.3` is published).

The published v0.2.0 Release assets (kept as history) are available from:

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.0/<asset>
```

| Platform | Release asset | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 671,232 | `e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 908,688 | `cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 928,624 | `8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3` |

`SHA256SUMS.txt` for v0.2.0 (311 bytes, SHA-256 `1c181a2732e655545ac46fb311770ae5c51c166137e19df1f9d2324224f43585`, from Release workflow run `51885953197`) contains:

```text
e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858  orca-agent-island-helper-win32-x64.exe
cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04  orca-agent-island-helper-darwin-arm64
8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3  orca-agent-island-helper-darwin-x64
```

`HELPER_SHA256['0.2.0']` holds these three historical digests, so `digestFor('0.2.0', platform)` and `isDigestReady('0.2.0', platform)` report ready; the published download verifies incoming bytes against them.

The published v0.1.1 Release assets (kept as history) are available from:

```text
https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.1/<asset>
```

| Platform | Release asset | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 637,440 | `a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 875,584 | `e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 895,552 | `54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be` |

`SHA256SUMS.txt` (311 bytes, SHA-256 `0823074152f3d4e51af5336a83eb0f5fa6e24727530363e658a89ca8ca5ffe65`) contains:

```text
a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0  orca-agent-island-helper-win32-x64.exe
e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a  orca-agent-island-helper-darwin-arm64
54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be  orca-agent-island-helper-darwin-x64
```

The published v0.1.0 Release remains available at `https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.0/<asset>`; its historical digests stay embedded in `HELPER_SHA256['0.1.0']` and are documented in [`docs/helper-release.md`](docs/helper-release.md).

Verify locally after download (all three files in one directory, or verify one platform):

```bash
# Linux / WSL / Git Bash: verify all downloaded assets against SHA256SUMS.txt
sha256sum -c SHA256SUMS.txt

# Verify one asset only
grep orca-agent-island-helper-win32-x64.exe SHA256SUMS.txt | sha256sum -c -

# macOS
shasum -a 256 -c SHA256SUMS.txt

# Windows PowerShell
Get-FileHash .\orca-agent-island-helper-win32-x64.exe -Algorithm SHA256
```

The plugin resolves the current `0.2.4` entry through `digestFor('0.2.4', platform)` / `isDigestReady('0.2.4', platform)`, which report the backfilled real digests (ready); any empty or malformed digest (for example an injected manifest) is refused with `manifest_placeholder` before any network request or process execution. Historical `0.2.3` (backfilled), `0.2.1` (backfilled), `0.2.0`, `0.1.1` and `0.1.0` digests remain readable and ready through `digestFor(...)`; v0.2.2 reused the v0.2.1 Helper.

Cache locations after a verified download:

- Windows: `%LOCALAPPDATA%\orca-agent-island\bin\<version>\<asset>`
- macOS: `~/Library/Application Support/orca-agent-island/bin/<version>/<asset>`

Details of the release workflow, rollback/what-not-to-do rules, and future-version backfill steps live in [`docs/helper-release.md`](docs/helper-release.md).

## Unsigned binary guidance

v0.1.0, v0.1.1, v0.2.0, v0.2.1 and v0.2.3 Helper binaries are **not** Windows code-signed and are **not** Apple-notarized (macOS CI only applies an ad-hoc signature); v0.2.1 follows the same unsigned workflow, the historical v0.2.2 plugin-only release reused that v0.2.1 Helper without building a new binary, and the v0.2.3 Helper was built from source by the Release workflow when `helper-v0.2.3` was tagged on `M1` (run `52285177376`, placed in Draft Release `v0.2.3`, following the same unsigned workflow). First launch may be blocked by Gatekeeper or SmartScreen/Defender; the console detects these failures and shows three-step guidance (also summarized here):

**macOS Gatekeeper** (`macos_gatekeeper_killed`): the process is killed (stderr often `zsh: killed ...` / `killed: 9`, or exit code 137 / signal 9):

1. Open **System Settings → Privacy & Security**, find the blocked `orca-agent-island-helper` under **Security**, and click **Open Anyway**.
2. If still blocked, open Terminal and run `xattr -dr com.apple.quarantine "<Helper path>"` to clear the quarantine flag.
3. Return to the Agent Island console and click **Re-detect / Start Helper**.

**Windows SmartScreen / Defender / access denied** (`windows_smart_screen_blocked`, `windows_defender_blocked`, `windows_access_denied`): stderr matches the messages below, or `EACCES`/`EPERM`, or an `0xC000xxxx` NTSTATUS exit code:

1. Open **Windows Security → Virus & threat protection → Protection history**, find blocked `orca-agent-island-helper`, and choose **Allow on device**.
2. If **Windows protected your PC** appears, click **More info → Run anyway** (when trusting this plugin, an elevated PowerShell can also run `Add-MpPreference -ExclusionPath "<Helper directory>"`).
3. Return to the Agent Island console and click **Re-detect / Start Helper**.

Other failure classes (`lastError.code`): `manifest_placeholder`, `unsupported_platform`, `cache_unavailable`, `download_failed`, `checksum_mismatch`, `cache_delete_failed`, `custom_path_missing`, `custom_path_not_executable`, `binary_missing`, `macos_not_executable`, `helper_exited`, `ready_timeout`, `spawn_failed`, etc. Whatever the failure, the Worker enters degraded mode (status-bar counts + console + notifications remain available). See [`docs/helper-release.md`](docs/helper-release.md) and [`docs/protocol.md`](docs/protocol.md).

## Manual verification checklist

1. On Windows run `cd helper && cargo build --release --locked`, confirm `helper/target/release/orca-agent-island-helper.exe` is produced (do not commit it).
2. Run `node scripts/helper-smoke.mjs`; it passes with no residual `orca-agent-island-helper.exe` process.
3. Run `AGENT_ISLAND_PREVIEW=1 helper/target/release/orca-agent-island-helper.exe`: the island appears in the idle state at the right screen edge, transparent/borderless/non-activating, draggable anywhere (no snap-back to center), and dockable to any edge including `bottom`.
4. Load the development plugin in real Orca and point `helperBinaryPath` at the local Helper; verify `when-minimized` (appears on minimize, disappears on restore), `when-unfocused` (appears when switching away, disappears when Orca gains focus), and `always`; verify free drag remembers position across restart, reset-to-center, and clearing the free position by changing dock edge.
5. Verify in order: clicking a running item jumps to its terminal/workspace; Bot `Needs you` shows and opens the Bot chat; real Bot avatars (mascot/upload/emoji/Agent/Bot brand icons) and Bot names display; duplicate Bot entries are merged and historical read `done` Bot rows collapse; original Claude, Codex, DeepSeek, Antigravity, Hermes, Gemini, Cursor, OpenCode, Copilot, Kilo, Pi and other brand icons render on clean neutral circles, are recognizable, and are never clipped; the console island-size slider scales live and resets to 80%; finished items show the completion toast and unread dot; jumping clears unread; **clicking the island opens the grouped card without moving the capsule** (on Windows this is mouse-only: the non-activating window does not receive keyboard activation; on macOS the capsule also accepts `Enter`/`Space` to expand and `Esc` to collapse); clicking outside the card or switching focus away collapses it; hover on a row only reveals inline details; the `visible` master switch hides immediately; the Helper card shows running status and the manifest digest.
6. Confirm system notifications appear only on real transitions (initial load stays quiet), and no real data is written to logs/repo.
7. Read-only check `orca plugin logs local.agent-island` for no errors, then `orca plugin dev unload .` and confirm the Helper process exits with the Worker.
8. Confirm the `0.2.7` manifest state (`HELPER_VERSION = '0.2.7'`): `HELPER_SHA256['0.2.7']` holds the three verified digests from Release workflow run `52687160913`, so default `detect()` reports `manifestReady: true` with the platform digest and Download & enable verifies the embedded digest (mismatched bytes are rejected with `checksum_mismatch` without spawning; injected empty or malformed manifests still refuse with `manifest_placeholder`). Confirm historical `0.2.4`, `0.2.3`, `0.2.1`, `0.2.0`, `0.1.1` and `0.1.0` digests remain readable, ready and byte-for-byte unchanged. At this stop point Release `v0.2.7` remains a Draft with no `v0.2.7` tag; after Stage 2 is merged and the maintainer publishes the Release, verify the three public URLs, `SHA256SUMS.txt` hashes, and a clean-cache download/cache/launch.
9. On macOS hardware (when available): download `darwin-arm64` / `darwin-x64`, follow the Gatekeeper three-step guidance, and verify island visibility, click-to-jump, dragging, and Orca window layering.
10. Verify the v0.2.0 behaviors: docked/snapped capsules sit flush against the work-area edge; card expansion (hover in v0.2.0–v0.2.3, click since v0.2.4) does not move the capsule and the card list keeps its scroll position across state pushes; macOS shows no Dock icon for the Helper; remote Orca Server workspaces and remote Bots appear, remote Bot avatars can be picked from offline mascots and jump to their local desktop window; unified sorting (`status-recent` default) and the 24 h capsule history window apply; switching `en` / `zh-CN` / `ko` / `ja` updates console, status bar, notifications and Helper; the panel stays within the 256 KiB push budget while restoring mascot/avatars.
11. Verify the v0.2.1 macOS behaviors: Orca launched from Finder/Dock resolves the bundled `orca` CLI; three-finger drag moves the island smoothly until pointer-up or the 30 s safety timeout; switching Spaces re-checks Orca visibility and changing displays/monitor scaling relayouts the island immediately. (The v0.2.1 60 ms hover-expand / 150 ms auto-collapse behavior was removed in v0.2.4 and must not be re-verified.)
12. Verify the v0.2.2 notification behaviors: `enableNotifications` defaults to off while explicitly saved values are preserved; with notifications enabled, Agent failure/completion/needs-attention and Bot decision alerts show real task titles instead of workspace/agent fallbacks when available; notification titles and bodies never repeat the same text; identical `(workspaceId, state, title)` burst alerts across panes are suppressed while legitimate re-completions still notify; slash-containing real titles such as `Fix CI/CD pipeline` and `Update src/main.ts` are not treated as directory fallbacks.
13. Verify the v0.2.3 behaviors: the console Overview / Settings / Helper sections and the Done & failed group collapse and expand with persistent preferences and live localized summaries; only genuine Helper errors (error phase, unsupported platform, fatal `lastError`) auto-expand the Helper section, while busy/stopped/idle/ready phases and a healthy → stopped → starting → running restart stay neutral; on macOS, expand/collapse uses the fixed composited canvas without flicker or `SetFrame`, respects `prefers-reduced-motion`, clicks pass through transparent regions, drag release stays consistent across orientation and card-side changes, and long Bot questions clamp to 3 lines with the full text available as a tooltip.
14. Verify the v0.2.4 behaviors (Windows real-machine smoke covers mouse-only interactions): the island shows only Bot rows (a structured Agent pane merged with a live Bot chat remains visible even with Bot monitoring off); clicking the island opens/collapses the grouped card and clicking outside or switching to another application collapses it (Windows uses the global cursor/button sampler plus window blur); remote Bots without an avatar show distinct per-server colours and initials (same server stable, `远程办公` not conflated with `办公`); the console Helper section is first and collapsed by default with a warning “not installed” badge and a matching disabled-aware shortcut; Waiting has its own neutral group and never shows a warning badge or sends a Needs-you notification; on macOS, keyboard `Enter`/`Space`/`Esc` works while the capsule/toggle has focus, whereas Windows intentionally stays mouse-only.
15. Verify the v0.2.5 behaviors: clicking a remote Bot row that carries a task item (or a RemoteTracker Bot-home row) opens the Bot home in the existing main window without spawning a new window (focus main + host `workspace.open` on the Bot folder workspace); when the remote server is offline or `workspace.open` fails, it falls back to opening a new Bot window with a readable error; local Bot jumps are unchanged; if `orca window focus main` fails the subsequent `workspace.open` is still attempted.
16. Verify the v0.2.6 behaviors on Windows and macOS (with real cached versions such as `0.1.0`, `0.2.1`, `0.2.3`, `0.2.4`): clicking **Re-download helper** stops a running helper, replaces only the `0.2.4` cached binary, verifies SHA-256, restarts it, and the panel still shows Helper `0.2.4` and the same manifest digest; manually corrupting the cached binary and clicking Re-download recovers it; a failed re-download after deletion shows a readable error and the "Helper not installed" warning with the Download & enable entry; **Clean up old versions** lists old version folders and sizes, removes only those folders, keeps `0.2.4` and the running helper, and reports deleted versions plus freed space; a custom `helperBinaryPath` remains untouched while cache old versions are still cleaned; undeletable files are skipped and reported without aborting.
17. Verify the v0.2.7 behaviors: on macOS, dragging the free island to the top edge lets the fixed transparent canvas follow the pointer and persists top snapping while the settled capsule remains flush below the menu bar; clicking a remote Bot task row whose Bot home is hidden from the visible remote list opens the existing main window through `workspace.open` instead of creating a separate window; default `detect()` reports Helper `0.2.7` ready and downloads from the exact `v0.2.7` asset URL with the embedded SHA-256.

## Capabilities

The manifest declares only these 7 least-privilege capabilities, all in object form:

| Capability | Purpose |
| --- | --- |
| `agent:read` | Read Agent status and events for the state machine and notifications |
| `workspace:read` | `workspace.list` for workspace name/branch/status |
| `workspace:write` | `workspace.open` / `terminal.focus` for click-to-jump |
| `history:read` | `agent.listSessions` for historical token counts and message counts |
| `notifications:show` | Completion / needs-attention / Bot `Needs you` system notifications |
| `settings:own` | Read/write this plugin’s own 10 settings |
| `storage:own` | Persist island visibility, Helper enabled state, latest theme, free position, and remote Bot avatar overrides |

**Not requested**: `terminal:send` (never types into terminals) and `secrets:own` (never touches credentials). CLI calls use only read-only subcommands plus jump/open commands; they never send messages or modify Bot items.

## Privacy and security

- **Zero telemetry**: no usage, crash, machine identifier, or analytics data is collected or uploaded; no third-party SDK. The Helper makes no network requests at runtime.
- **Zero ports**: no TCP/UDP listener and no local HTTP server; Worker and Helper exchange NDJSON only over child-process pipes. The Helper WebView loads an inline HTML string through `wry`’s `with_html` and uses custom IPC (`window.ipc.postMessage`), never remote URLs.
- **Zero external resources in panel and Helper UI**: `dist/panel.html` and `helper/src/ui/` contain no external resource references, `fetch`/XHR/WebSocket, or navigation links; brand icons are inline SVG glyphs plus offline base64 PNG data URIs embedded at build time from local `assets/agent-icons/*.png`. Rust unit tests and `validate-plugin.mjs` scan the assets and UI scripts.
- **Only network access**: when the user explicitly clicks **Download & enable desktop island** or **Re-download helper**, the Worker downloads Helper assets from `github.com/williamscohen/orca-agent-island` Releases and executes only after SHA-256 verification. The Helper binary itself is produced at build/release time and never talks to the network.
- **CLI safety**: `orca` CLI calls use argument arrays and `shell: false`; Windows `.cmd` launchers are passed through `cmd.exe /d /s /c` with arguments escaped by rule; every call has a timeout and output limit.
- **Least privilege**: no `terminal:send` or `secrets:own`; no reading/writing other plugins’ data or settings.
- **Untrusted input**: Worker and Helper validate protocol fields both ways (including rejecting control characters in jump-target IDs), enforce the 256 KiB line limit, and drop invalid messages without crashing; `orca.panels.post` state pushes stay inside the host’s 256 KiB cap via the 200 KiB Worker budget while the panel state cache restores trimmed mascots/avatars; Helper page scripts render via `textContent`/DOM APIs, state is injected only through escaped inline script, avatar data URIs are strictly validated PNG/WebP base64 and injected separately via `setAvatar` with fallback to emoji / static inline brand SVG / initials on `<img>` error; all dynamic fields and Bot guidance interpolated into the console panel `innerHTML` are `escapeHtml`-escaped; incremental panel updates compare escaped stable signatures per section, `slot-items` uses keyed DOM coordination with an advancing-cursor order reconciler, and `data-elapsed-id`/`data-relative-ts` attributes/text update in place; brand SVG glyphs are compile-time constants and PNG brand marks are embedded at build time from local originals (no external resources and no `xmlns`), delivered only through validated `brand:<key>` `setAvatar` / `state.avatars` data URIs; attribution is recorded in `assets/agent-icons/NOTICE.md`.
- **Local read-only avatars**: `src/bot-avatar.ts` reads only local Bot config, uploaded PNGs, and mascot WebPs from Orca installation resources; it never reads SVG, never touches the network, never writes Bot files, and never logs Bot names, IDs, or local paths; the full workspace path on `AgentEntry` is used only for strict in-process directory-boundary matching and never appears in snapshots/views/logs; `island.state.avatars` contains only keys referenced by current items.

## Known limitations and risks

- **Helper cache maintenance edge cases (v0.2.6)**: among the following, the path replacement race requires another process of the same user to modify the cache directory concurrently; the other three are state and waiting-policy limitations: a path replacement race between checks and deletion (`lstat` vs `unlink`/`rename`); running-state refresh does not rescan the old-version list; the read-only probe does not recompute the checksum and the panel shows the cached build as verified; plugin deactivation does not wait for an in-flight download or cleanup to finish.
- **v0.1.0 / v0.1.1 / v0.2.0 / v0.2.1 / v0.2.3 / v0.2.4 / v0.2.7 Helper binaries**: not Windows code-signed and not Apple-notarized (macOS uses ad-hoc signing only), so first launch may be blocked by Gatekeeper or SmartScreen; the console shows three-step guidance, and the user must trust the executable. The historical v0.2.2 release shipped no new Helper binary and reused the v0.2.1 Helper; the v0.2.3 Helper was built from source by Release workflow run `52285177376` when `helper-v0.2.3` was tagged on `M1` into Draft Release `v0.2.3` (historical snapshot: subsequently published as `v0.2.3` after PR #44 merged the Stage 2 backfill); the v0.2.4 Helper was built from source by Release workflow run `52459497647` when `helper-v0.2.4` was tagged on `M1_v024` into Draft Release `v0.2.4`, which was published as Release `v0.2.4` after PR #53 merged the Stage 2 backfill; the v0.2.7 Helper was built by Release workflow run `52687160913` into Draft Release `v0.2.7`, which remains unpublished at this stop point.
- **macOS runtime verification**: the development machine is Windows, so local runtime checks are limited to Windows and cross-target `DOCS_RS=1 cargo check --target aarch64-apple-darwin`. The consolidated macOS fixes in PR #30 include behavior verified by contributors on macOS 26.3.1 arm64 (native hover expansion, three-finger drag, Space/display notifications and Dock-hiding), and CI compiles and tests the macOS targets, but the published v0.2.1 binary still needs real-Mac verification after release. PR #40's macOS fixed-canvas compositing, click-through and drag-release consistency fixes are covered by Rust unit tests and macOS CI compilation; real-Mac runtime verification (including keyboard `Enter`/`Space`/`Esc` and click-outside collapse) is still recommended on the published v0.2.4 Helper.
- **macOS drag implementation**: the island is a custom non-activating `NSPanel`; dragging polls global `NSEvent` mouse state instead of `performWindowDragWithEvent`, so extreme multi-monitor switching may have slight latency on real hardware.
- **Windows island click activation**: `WS_EX_NOACTIVATE`, `WS_EX_TOOLWINDOW`, `WM_MOUSEACTIVATE` subclassing, and `ShowWindow(SW_SHOWNOACTIVATE)` are used to prevent focus stealing; WebView2 child windows may still briefly gain focus on some systems — report if observed.
- **Bot monitoring depends on the local `orca` CLI**: if the CLI is missing, not logged in, or a command fails, `botMonitor.lastError` shows the reason while other features keep working.
- **Historical session fields**: `agent.listSessions` requires host API 1.9; older Orca shows `—` for tokens/messages.
- **Bot avatar fallback**: if `~/.orca/bots`, the installation resource directory, or avatar files are missing/invalid/oversized, the island and panel fall back to emoji, built-in Agent brand icons, or initials without affecting Agent/Bot rows; remote Bots use their manual mascot override when set and otherwise fall back to the stable server-colour + Bot-initial placeholder.
- **Remote monitoring depends on the local `orca` CLI and paired Remote Orca Server connections**: `orca worktree ps --environment <selector>` failures leave local Agent/Bot monitoring working and degrade quietly; remote Bot desktop windows are matched through `orca window list` and may fall back to opening a new local Bot window. Since v0.2.5 (Issue #51), clicking a remote Bot first tries host `workspace.open` on its folder workspace so the existing main window switches to the Bot home; this cannot target a specific chat, and a separate window owning that workspace may still win or fail and fall back to a new window. RemoteTracker keeps the Bot-home folder IDs from each successful poll independently of the visible-row filter, so an inactive or already-read home row does not discard the id needed for the main-window jump; a failed or removed server drops that cached index until the next successful poll.
- **Original brand icons and trademarks**: the 10 SVG glyphs and 35 PNG files are originals from the MIT-licensed `stablyai/orca` icon set (see [`assets/agent-icons/NOTICE.md`](assets/agent-icons/NOTICE.md)); third-party names, trademarks, and icons remain with their owners and are used only to identify the matching Coding Agent. `openclaude` resolves to the Claude SVG (matching Orca while its PNG bundle is still shipped), OMP uses a solid brand-purple fill instead of a gradient id to stay safe across multi-instance DOM, and all 35 PNGs are embedded offline at build time (≤16 KiB each; no runtime disk scanning).
- **Fixed 16 px shadow margin**: the transparent window margin is fixed at 16 logical pixels and does not shrink with UI scale; layout/CSS tests verify shadow spread stays inside it, and real desktop appearance should be checked manually.
- **Three platforms only**: other platforms (Linux, Windows arm64, etc.) report `unsupported_platform`, while status bar, console, and notifications still work; on Linux the Rust crate compiles as a windowless stub for unit tests and is not released.
- **CI coverage boundary**: CI has no official Orca CLI, so `orca plugin validate` and `.orca/types`-dependent `tsc` typechecking run locally; offline schema/packaging validation is covered by `scripts/validate-plugin.mjs`.

## License

[MIT](LICENSE) © 2026 williamscohen. Bundled brand icons are attributed in [`assets/agent-icons/NOTICE.md`](assets/agent-icons/NOTICE.md).
