//! Platform-independent orchestration between the worker protocol, UI IPC,
//! visibility/hover state and webview health. Each platform event loop feeds
//! events into `Engine` and applies the returned effects to its window/webview.

use std::collections::BTreeMap;

use crate::ipc::{parse_ipc, IpcCommand};
use crate::layout::CardSide;
use crate::protocol::{HelperMessage, WorkerMessage};
use crate::state::{
    dismiss_all_message, dismiss_message_for_item, jump_message_for_item, SessionState,
};
use crate::ui::{apply_state_script_with_card_side, set_avatar_script};

/// First retry delay after a webview failure.
pub const REBUILD_BACKOFF_FIRST_MS: f64 = 300.0;
/// Subsequent retry delay.
pub const REBUILD_BACKOFF_MS: f64 = 1000.0;
/// Maximum consecutive rebuild attempts before giving up.
pub const MAX_CONSECUTIVE_REBUILDS: u32 = 4;
/// A loaded page must send IPC at least this often (JS sends every 2s).
pub const HEARTBEAT_TIMEOUT_MS: f64 = 8000.0;
/// A freshly created webview should report `ready` within this window.
pub const PAGE_READY_TIMEOUT_MS: f64 = 10_000.0;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Effects {
    pub emit: Vec<HelperMessage>,
    pub ui: bool,
    pub layout: bool,
    pub exit: bool,
    pub drag_start: bool,
    pub page_ready: bool,
    pub rebuild: bool,
}

impl Effects {
    pub fn merge(&mut self, other: Effects) {
        self.emit.extend(other.emit);
        self.ui |= other.ui;
        self.layout |= other.layout;
        self.exit |= other.exit;
        self.drag_start |= other.drag_start;
        self.page_ready |= other.page_ready;
        self.rebuild |= other.rebuild;
    }

    pub fn push(&mut self, msg: HelperMessage) {
        self.emit.push(msg);
    }
}

#[derive(Debug)]
pub struct Engine {
    pub state: SessionState,
    pub webview_ready: bool,
    pub last_heartbeat_ms: Option<f64>,
    pub page_started_at_ms: Option<f64>,
    pub consecutive_failures: u32,
    pub next_rebuild_at_ms: Option<f64>,
    snapshot_received_at_ms: f64,
    last_ui_seq: Option<u64>,
    last_ui_script: Option<String>,
    /// Platform-provided card direction (depends on monitor work area for free
    /// positions); defaults to the dock edge's natural side when unset.
    card_side_override: Option<CardSide>,
    /// Avatars already injected into the current webview lifetime.
    sent_avatars: BTreeMap<String, String>,
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

impl Engine {
    pub fn new() -> Self {
        Self {
            state: SessionState::new(),
            webview_ready: false,
            last_heartbeat_ms: None,
            page_started_at_ms: None,
            consecutive_failures: 0,
            next_rebuild_at_ms: None,
            snapshot_received_at_ms: 0.0,
            last_ui_seq: None,
            last_ui_script: None,
            card_side_override: None,
            sent_avatars: BTreeMap::new(),
        }
    }

    /// Record the card direction chosen by platform layout for the current
    /// monitor; the payload changes next time `ui_script()` runs.
    pub fn set_card_side(&mut self, card_side: CardSide) {
        if self.card_side_override != Some(card_side) {
            self.card_side_override = Some(card_side);
            self.last_ui_script = None;
        }
    }

    /// Drain unsent avatar injections for this webview lifetime. Each unique
    /// key/data-URI pair is emitted once; ready/recreate clears the cache so
    /// the helper replays them after a page rebuild.
    pub fn take_avatar_scripts(&mut self) -> Vec<String> {
        let pending: Vec<(String, String)> = self
            .state
            .avatars
            .iter()
            .filter(|(key, uri)| self.sent_avatars.get(*key) != Some(*uri))
            .map(|(key, uri)| (key.clone(), uri.clone()))
            .collect();
        let mut scripts = Vec::with_capacity(pending.len());
        for (key, uri) in pending {
            scripts.push(set_avatar_script(&key, &uri));
            self.sent_avatars.insert(key, uri);
        }
        let current_keys: std::collections::BTreeSet<String> =
            self.state.avatars.keys().cloned().collect();
        self.sent_avatars
            .retain(|key, _| current_keys.contains(key));
        scripts
    }

    /// Call whenever a webview is (re)created so a stuck page load is noticed.
    pub fn note_webview_created(&mut self, now_ms: f64) {
        self.webview_ready = false;
        self.last_heartbeat_ms = None;
        self.page_started_at_ms = Some(now_ms);
        self.last_ui_script = None;
        self.sent_avatars.clear();
    }

    /// Build the `applyState` script for the current state, or `None` when the
    /// rendered payload has not changed since the last push. `receivedAtLocal`
    /// is pinned to when the snapshot arrived so elapsed timers do not reset.
    pub fn ui_script(&mut self, now_ms: f64) -> Option<String> {
        let seq = self.state.snapshot.as_ref().map(|snapshot| snapshot.seq);
        if seq != self.last_ui_seq {
            self.last_ui_seq = seq;
            if seq.is_some() {
                self.snapshot_received_at_ms = now_ms;
            }
        }
        let card_side = self
            .card_side_override
            .unwrap_or_else(|| crate::layout::default_card_side(self.state.config.dock_edge));
        let script = apply_state_script_with_card_side(
            &self.state,
            self.state.should_show(),
            self.snapshot_received_at_ms,
            card_side,
        );
        if self.last_ui_script.as_deref() == Some(script.as_str()) {
            return None;
        }
        self.last_ui_script = Some(script.clone());
        Some(script)
    }

    pub fn apply_worker(&mut self, message: WorkerMessage, _now_ms: f64) -> Effects {
        let result = self.state.apply(message);
        if !result.accepted {
            return Effects::default();
        }
        let mut fx = Effects::default();
        if result.shutdown {
            fx.exit = true;
            return fx;
        }
        fx.ui = result.ui_dirty || result.avatar_dirty;
        fx.layout = result.layout_dirty;
        if !self.state.should_show() {
            self.state.expanded = false;
        }
        fx
    }

    pub fn handle_ipc(&mut self, raw: &str, now_ms: f64) -> Effects {
        let mut fx = Effects::default();
        match parse_ipc(raw) {
            IpcCommand::Ready => {
                self.webview_ready = true;
                self.last_heartbeat_ms = Some(now_ms);
                self.page_started_at_ms = None;
                self.consecutive_failures = 0;
                self.next_rebuild_at_ms = None;
                self.last_ui_script = None;
                self.sent_avatars.clear();
                fx.page_ready = true;
                fx.ui = true;
            }
            IpcCommand::Heartbeat => {
                self.last_heartbeat_ms = Some(now_ms);
            }
            IpcCommand::Hover(hovered) => {
                if self.state.set_expanded(hovered) {
                    fx.ui = true;
                    fx.layout = true;
                }
            }
            IpcCommand::DragStart => {
                if self.state.expanded {
                    self.state.expanded = false;
                    fx.ui = true;
                    fx.layout = true;
                }
                fx.drag_start = true;
            }
            IpcCommand::Jump(id) => {
                if let Some(item) = self.state.find_item(&id) {
                    if let Some(msg) = jump_message_for_item(item) {
                        fx.push(msg);
                    }
                }
            }
            IpcCommand::Dismiss(id) => {
                let valid = self
                    .state
                    .find_item(&id)
                    .map(|item| {
                        item.unread
                            && matches!(
                                item.state,
                                crate::protocol::AgentState::Done
                                    | crate::protocol::AgentState::Failed
                            )
                    })
                    .unwrap_or(false);
                if valid {
                    if let Some(msg) = dismiss_message_for_item(&id) {
                        fx.push(msg);
                    }
                }
            }
            IpcCommand::DismissAll => {
                let any_unread = self.state.items().iter().any(|item| {
                    item.unread
                        && matches!(
                            item.state,
                            crate::protocol::AgentState::Done | crate::protocol::AgentState::Failed
                        )
                });
                if any_unread {
                    fx.push(dismiss_all_message());
                }
            }
            IpcCommand::Ignore => {}
        }
        fx
    }

    pub fn update_orca(&mut self, orca_visible: bool, orca_focused: bool) -> Effects {
        let mut fx = Effects::default();
        if let Some(change) = self.state.update_orca(orca_visible, orca_focused) {
            fx.push(change.to_message());
            fx.ui = true;
            fx.layout = true;
        }
        fx
    }

    /// Emit a local error message through the protocol (e.g. webview failure).
    pub fn emit_error(&self, code: &str, message: &str, fatal: bool) -> Effects {
        let mut fx = Effects::default();
        fx.push(HelperMessage::error(code, message, fatal));
        fx
    }

    /// Record a webview process failure or renderer crash, emit an error and
    /// schedule a rebuild with backoff.
    pub fn webview_failed(&mut self, now_ms: f64, message: &str) -> Effects {
        self.webview_ready = false;
        self.last_heartbeat_ms = None;
        self.page_started_at_ms = None;
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        let mut fx = Effects::default();
        let fatal = self.consecutive_failures > MAX_CONSECUTIVE_REBUILDS;
        fx.push(HelperMessage::error("webview_failed", message, fatal));
        if fatal {
            self.next_rebuild_at_ms = None;
        } else {
            let delay = if self.consecutive_failures == 1 {
                REBUILD_BACKOFF_FIRST_MS
            } else {
                REBUILD_BACKOFF_MS
            };
            self.next_rebuild_at_ms = Some(now_ms + delay);
        }
        fx
    }

    /// Periodic health check: rebuild when due, detect a hung page or missing
    /// heartbeat while the island should be visible.
    pub fn health_tick(&mut self, now_ms: f64) -> Effects {
        let mut fx = Effects::default();
        if let Some(at) = self.next_rebuild_at_ms {
            if now_ms >= at {
                self.next_rebuild_at_ms = None;
                fx.rebuild = true;
                return fx;
            }
        }
        if !self.state.should_show() {
            return fx;
        }
        if self.webview_ready {
            if let Some(last) = self.last_heartbeat_ms {
                if now_ms - last > HEARTBEAT_TIMEOUT_MS {
                    let failure = self.webview_failed(now_ms, "heartbeat timeout");
                    fx.merge(failure);
                }
            }
        } else if let Some(started) = self.page_started_at_ms {
            if now_ms - started > PAGE_READY_TIMEOUT_MS {
                let failure = self.webview_failed(now_ms, "page ready timeout");
                fx.merge(failure);
            }
        }
        fx
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{
        AgentState, Config, Counts, DockEdge, Item, Snapshot, ThemeMode, VisibilityMode,
    };

    fn item(id: &str, state: AgentState, unread: bool) -> Item {
        Item {
            id: id.into(),
            kind: "agent".into(),
            source: "terminal".into(),
            state,
            unread,
            title: "任务".into(),
            started_at: 1.0,
            updated_at: 2.0,
            elapsed_ms: 0.0,
            subtitle: None,
            agent: Some("Claude".into()),
            workspace_id: Some("ws".into()),
            workspace_name: None,
            terminal_id: Some("term".into()),
            session_id: None,
            tokens: None,
            message_count: None,
            finished_at: None,
            target: None,
            question: None,
            bot_name: None,
            item_number: None,
            avatar_key: None,
            avatar_bg: None,
            avatar_emoji: None,
        }
    }

    fn snapshot(seq: u64, items: Vec<Item>) -> Snapshot {
        Snapshot {
            seq,
            generated_at: 1000.0,
            counts: Counts::default(),
            items,
        }
    }

    fn config(rev: u64, visible: bool, mode: VisibilityMode) -> WorkerMessage {
        WorkerMessage::Config {
            revision: rev,
            config: Config {
                visible,
                visibility: mode,
                dock_edge: DockEdge::Right,
                monitor_bot: true,
                ..Config::default()
            },
        }
    }

    #[test]
    fn worker_messages_dirty_ui_and_layout() {
        let mut engine = Engine::new();
        let fx = engine.apply_worker(config(1, true, VisibilityMode::Always), 0.0);
        assert!(fx.ui && fx.layout && !fx.exit);
        let fx = engine.apply_worker(
            WorkerMessage::Snapshot(snapshot(1, vec![item("a", AgentState::Working, false)])),
            0.0,
        );
        assert!(fx.ui && fx.layout);
        let fx = engine.apply_worker(
            WorkerMessage::Theme {
                mode: ThemeMode::Light,
            },
            0.0,
        );
        assert!(fx.ui && !fx.layout);
        let fx = engine.apply_worker(WorkerMessage::Shutdown { reason: None }, 0.0);
        assert!(fx.exit);
    }

    #[test]
    fn stale_messages_return_empty_effects() {
        let mut engine = Engine::new();
        engine.apply_worker(
            WorkerMessage::Snapshot(snapshot(5, vec![item("a", AgentState::Working, false)])),
            0.0,
        );
        let fx = engine.apply_worker(
            WorkerMessage::Snapshot(snapshot(5, vec![item("b", AgentState::Working, false)])),
            0.0,
        );
        assert_eq!(fx, Effects::default());
        assert_eq!(engine.state.items()[0].id, "a");
    }

    #[test]
    fn ipc_ready_heartbeat_and_hover() {
        let mut engine = Engine::new();
        engine.apply_worker(config(1, true, VisibilityMode::Always), 0.0);
        engine.update_orca(false, false);
        let fx = engine.handle_ipc(r#"{"type":"hover","hovered":true}"#, 100.0);
        assert!(fx.ui && fx.layout);
        assert!(engine.state.expanded);
        let fx = engine.handle_ipc(r#"{"type":"ready"}"#, 100.0);
        assert!(fx.page_ready && fx.ui);
        assert!(engine.webview_ready);
        let fx = engine.handle_ipc(r#"{"type":"heartbeat"}"#, 2000.0);
        assert_eq!(fx, Effects::default());
        assert_eq!(engine.last_heartbeat_ms, Some(2000.0));
        let fx = engine.handle_ipc(r#"{"type":"hover","hovered":false}"#, 2100.0);
        assert!(fx.ui && fx.layout);
        assert!(!engine.state.expanded);
    }

    #[test]
    fn drag_start_collapses_card() {
        let mut engine = Engine::new();
        engine.apply_worker(config(1, true, VisibilityMode::Always), 0.0);
        engine.update_orca(false, false);
        engine.handle_ipc(r#"{"type":"hover","hovered":true}"#, 0.0);
        assert!(engine.state.expanded);
        let fx = engine.handle_ipc(r#"{"type":"drag_start"}"#, 0.0);
        assert!(fx.drag_start && fx.ui && fx.layout);
        assert!(!engine.state.expanded);
    }

    #[test]
    fn jump_dismiss_and_dismiss_all_emit_valid_messages() {
        let mut engine = Engine::new();
        engine.apply_worker(
            WorkerMessage::Snapshot(snapshot(
                1,
                vec![
                    item("a", AgentState::Done, true),
                    item("b", AgentState::Done, false),
                    item("c", AgentState::Working, false),
                ],
            )),
            0.0,
        );
        let fx = engine.handle_ipc(r#"{"type":"jump","id":"c"}"#, 0.0);
        assert_eq!(fx.emit.len(), 1);
        match &fx.emit[0] {
            HelperMessage::FocusTerminal {
                item_id,
                workspace_id,
                terminal_id,
            } => {
                assert_eq!(item_id.as_deref(), Some("c"));
                assert_eq!(workspace_id.as_deref(), Some("ws"));
                assert_eq!(terminal_id, "term");
            }
            other => panic!("unexpected {other:?}"),
        }
        // Unknown item does nothing.
        assert_eq!(
            engine.handle_ipc(r#"{"type":"jump","id":"nope"}"#, 0.0),
            Effects::default()
        );
        // Dismiss only valid for unread done/failed.
        let fx = engine.handle_ipc(r#"{"type":"dismiss","id":"b"}"#, 0.0);
        assert!(fx.emit.is_empty());
        let fx = engine.handle_ipc(r#"{"type":"dismiss","id":"a"}"#, 0.0);
        assert_eq!(
            fx.emit,
            vec![HelperMessage::DismissDone {
                item_id: Some("a".into()),
                all: None
            }]
        );
        let fx = engine.handle_ipc(r#"{"type":"dismiss_all"}"#, 0.0);
        assert_eq!(
            fx.emit,
            vec![HelperMessage::DismissDone {
                item_id: None,
                all: Some(true)
            }]
        );
    }

    #[test]
    fn orca_updates_emit_visibility_and_ui() {
        let mut engine = Engine::new();
        engine.apply_worker(config(1, true, VisibilityMode::WhenMinimized), 0.0);
        let fx = engine.update_orca(true, true);
        assert!(fx.ui && fx.layout);
        assert_eq!(fx.emit.len(), 1);
        match &fx.emit[0] {
            HelperMessage::OrcaVisibilityChanged {
                orca_visible,
                orca_focused,
                island_visible,
                reason,
            } => {
                assert!(*orca_visible && *orca_focused);
                assert!(!*island_visible);
                assert_eq!(reason.as_deref(), Some("poll"));
            }
            other => panic!("unexpected {other:?}"),
        }
        let fx = engine.update_orca(false, false);
        match &fx.emit[0] {
            HelperMessage::OrcaVisibilityChanged {
                island_visible,
                reason,
                ..
            } => {
                assert!(*island_visible);
                assert_eq!(reason.as_deref(), Some("minimize"));
            }
            other => panic!("unexpected {other:?}"),
        }
        // Same state again: no duplicate event.
        assert_eq!(engine.update_orca(false, false), Effects::default());
    }

    #[test]
    fn hidden_island_suppresses_hover_expansion() {
        let mut engine = Engine::new();
        engine.apply_worker(config(1, false, VisibilityMode::Always), 0.0);
        engine.update_orca(false, false);
        let fx = engine.handle_ipc(r#"{"type":"hover","hovered":true}"#, 0.0);
        assert_eq!(fx, Effects::default());
        assert!(!engine.state.expanded);
    }

    #[test]
    fn heartbeat_timeout_schedules_rebuild_with_backoff() {
        let mut engine = Engine::new();
        engine.apply_worker(config(1, true, VisibilityMode::Always), 0.0);
        engine.update_orca(false, false);
        engine.handle_ipc(r#"{"type":"ready"}"#, 1000.0);
        assert!(engine.webview_ready);
        // Not yet timed out at 9s.
        assert_eq!(engine.health_tick(9000.0), Effects::default());
        let fx = engine.health_tick(9100.0);
        assert!(!engine.webview_ready);
        assert_eq!(fx.emit.len(), 1);
        match &fx.emit[0] {
            HelperMessage::Error { code, fatal, .. } => {
                assert_eq!(code, "webview_failed");
                assert_eq!(*fatal, Some(false));
            }
            other => panic!("unexpected {other:?}"),
        }
        assert_eq!(engine.next_rebuild_at_ms, Some(9400.0));
        // Before due: nothing; at due: rebuild flag.
        assert!(!engine.health_tick(9300.0).rebuild);
        assert!(engine.health_tick(9400.0).rebuild);
        assert_eq!(engine.next_rebuild_at_ms, None);
    }

    #[test]
    fn nonblocking_drag_beyond_heartbeat_timeout_does_not_trigger_rebuild() {
        use crate::drag::{drag_origin, drag_should_finish, DRAG_TIMEOUT_MS};

        let mut engine = Engine::new();
        engine.apply_worker(config(1, true, VisibilityMode::Always), 0.0);
        engine.update_orca(false, false);
        engine.handle_ipc(r#"{"type":"ready"}"#, 1000.0);

        let drag_started = 1000.0_f64;
        let start_origin = (0.0_f64, 500.0_f64);
        let start_cursor = (100.0_f64, 100.0_f64);
        let mut current_origin = start_origin;
        let mut ticks = 0;
        for ms in (1000..=10_800).step_by(16) {
            let now = ms as f64;
            // The JS webview keeps sending heartbeats while the native drag is
            // active because the event loop is no longer blocked in a sleep loop.
            let elapsed = now - drag_started;
            // Heartbeat every 2s of simulated drag time.
            if (elapsed as u64) % 2000 == 0 {
                let fx = engine.handle_ipc(r#"{"type":"heartbeat"}"#, now);
                assert_eq!(fx, Effects::default());
            }
            assert!(!drag_should_finish(elapsed, true));
            let cursor = (
                start_cursor.0 + elapsed / 16.0,
                start_cursor.1 + elapsed / 32.0,
            );
            current_origin = drag_origin(start_origin, start_cursor, cursor);
            // Native Tick keeps running health checks during the drag.
            if (elapsed as u64) % 400 == 0 {
                let fx = engine.health_tick(now);
                assert_eq!(fx, Effects::default());
            }
            ticks += 1;
        }
        let held_ms = 10_800.0 - drag_started;
        assert!(held_ms > HEARTBEAT_TIMEOUT_MS);
        assert!(ticks > 600);
        assert!(engine.webview_ready);
        assert_eq!(engine.consecutive_failures, 0);
        assert_eq!(engine.next_rebuild_at_ms, None);
        assert!(current_origin.0 > start_origin.0 && current_origin.1 > start_origin.1);
        assert!(drag_should_finish(held_ms, false));
        assert!(drag_should_finish(DRAG_TIMEOUT_MS as f64 + 1.0, true));
    }

    #[test]
    fn page_ready_timeout_only_while_should_show() {
        let mut engine = Engine::new();
        engine.apply_worker(config(1, true, VisibilityMode::WhenMinimized), 0.0);
        engine.update_orca(true, true);
        engine.note_webview_created(0.0);
        // Hidden: never times out.
        assert_eq!(engine.health_tick(20000.0), Effects::default());
        engine.update_orca(false, false);
        let fx = engine.health_tick(20000.0);
        assert_eq!(fx.emit.len(), 1);
        assert!(engine.next_rebuild_at_ms.is_some());
    }

    #[test]
    fn webview_failure_gives_up_after_max_attempts() {
        let mut engine = Engine::new();
        let mut fatal_seen = false;
        let mut last_delay = 0.0;
        for i in 0..=MAX_CONSECUTIVE_REBUILDS {
            let fx = engine.webview_failed(1000.0 + i as f64 * 100.0, "boom");
            let fatal = matches!(
                &fx.emit[0],
                HelperMessage::Error {
                    fatal: Some(true),
                    ..
                }
            );
            if fatal {
                fatal_seen = true;
                assert_eq!(engine.next_rebuild_at_ms, None);
            } else {
                last_delay = engine.next_rebuild_at_ms.unwrap() - (1000.0 + i as f64 * 100.0);
            }
        }
        assert!(fatal_seen);
        assert_eq!(last_delay, REBUILD_BACKOFF_MS);
    }

    #[test]
    fn ready_resets_failure_counters() {
        let mut engine = Engine::new();
        engine.webview_failed(0.0, "boom");
        engine.webview_failed(100.0, "boom");
        assert_eq!(engine.consecutive_failures, 2);
        engine.handle_ipc(r#"{"type":"ready"}"#, 500.0);
        assert_eq!(engine.consecutive_failures, 0);
        assert_eq!(engine.next_rebuild_at_ms, None);
    }

    #[test]
    fn avatars_inject_incrementally_once_and_replay_after_ready_or_rebuild() {
        let mut engine = Engine::new();
        engine.apply_worker(config(1, true, VisibilityMode::Always), 0.0);
        engine.update_orca(false, false);
        let uri_png = "data:image/png;base64,AAAA";
        let fx = engine.apply_worker(
            WorkerMessage::Avatar {
                key: "mascot:A1".into(),
                data_uri: uri_png.into(),
            },
            0.0,
        );
        assert!(fx.ui && !fx.layout && !fx.exit);
        let scripts = engine.take_avatar_scripts();
        assert_eq!(scripts.len(), 1);
        assert!(scripts[0].starts_with("window.__agentIsland&&window.__agentIsland.setAvatar("));
        assert!(scripts[0].contains("\"mascot:A1\""));
        assert!(scripts[0].contains(uri_png));
        // The same key/URI is never injected twice in one webview lifetime.
        assert!(engine.take_avatar_scripts().is_empty());
        // A real change for the same key is injected as a fresh script.
        let fx = engine.apply_worker(
            WorkerMessage::Avatar {
                key: "mascot:A1".into(),
                data_uri: "data:image/webp;base64,BBBB".into(),
            },
            0.0,
        );
        assert!(fx.ui);
        let scripts = engine.take_avatar_scripts();
        assert_eq!(scripts.len(), 1);
        assert!(scripts[0].contains("data:image/webp;base64,BBBB"));
        assert!(engine.take_avatar_scripts().is_empty());
        // Replaying the state payload never embeds base64 avatar data.
        let script = engine.ui_script(1.0).unwrap();
        assert!(!script.contains("data:image/"));
        // A webview rebuild clears the sent cache so avatars replay.
        engine.note_webview_created(2.0);
        let scripts = engine.take_avatar_scripts();
        assert_eq!(scripts.len(), 1);
        assert!(scripts[0].contains("data:image/webp;base64,BBBB"));
        assert!(engine.take_avatar_scripts().is_empty());
        // The page's ready IPC also clears it (e.g. reloaded page).
        engine.handle_ipc(r#"{"type":"ready"}"#, 3.0);
        let scripts = engine.take_avatar_scripts();
        assert_eq!(scripts.len(), 1);
        assert!(scripts[0].contains("\"mascot:A1\""));
    }

    #[test]
    fn card_side_override_is_reflected_in_state_script() {
        let mut engine = Engine::new();
        engine.apply_worker(config(1, true, VisibilityMode::Always), 0.0);
        engine.update_orca(false, false);
        engine.note_webview_created(0.0);
        engine.handle_ipc(r#"{"type":"ready"}"#, 10.0);
        let first = engine.ui_script(10.0).unwrap();
        assert!(first.contains("\"cardSide\":\"left\""));
        engine.set_card_side(CardSide::Right);
        let second = engine.ui_script(10.0).unwrap();
        assert!(second.contains("\"cardSide\":\"right\""));
        // Same side again keeps the cached script.
        assert!(engine.ui_script(20.0).is_none());
        // Invalid avatar lines are rejected without dirtying state.
        let before = engine.state.avatars.len();
        let fx = engine.apply_worker(
            WorkerMessage::Avatar {
                key: "mascot:A1".into(),
                data_uri: "data:image/svg+xml;base64,AAAA".into(),
            },
            0.0,
        );
        assert_eq!(fx, Effects::default());
        assert_eq!(engine.state.avatars.len(), before);
    }
}
