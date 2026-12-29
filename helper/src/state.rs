//! Session state: the single source of truth the helper keeps about what the
//! worker has told it. Pure and platform-independent so it can be unit tested
//! on Linux as well as Windows/macOS.

use std::collections::BTreeMap;

use crate::protocol::{
    is_avatar_data_uri, is_avatar_key, Config, CustomPosition, DockEdge, HelperMessage, Item,
    JumpTarget, Snapshot, ThemeMode, WorkerMessage,
};
use crate::visibility::{should_show, transition_reason};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OrcaVisibility {
    pub orca_visible: bool,
    pub orca_focused: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VisibilityChange {
    pub orca_visible: bool,
    pub orca_focused: bool,
    pub island_visible: bool,
    pub reason: &'static str,
}

impl VisibilityChange {
    pub fn to_message(&self) -> HelperMessage {
        HelperMessage::OrcaVisibilityChanged {
            orca_visible: self.orca_visible,
            orca_focused: self.orca_focused,
            island_visible: self.island_visible,
            reason: Some(self.reason.to_string()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ApplyResult {
    /// The message was newer than what we had (or not revision/seq gated).
    pub accepted: bool,
    /// The UI needs a state push.
    pub ui_dirty: bool,
    /// Window size/position may need recomputation.
    pub layout_dirty: bool,
    /// Worker requested shutdown.
    pub shutdown: bool,
    /// A raster avatar was added/changed and needs an incremental injection.
    pub avatar_dirty: bool,
}

/// Hard cap mirrored by the webview cache and the panel state map. Holds Bot
/// avatars (mascot/upload/cartoon) and `brand:<key>` PNG brand icons together.
pub const MAX_AVATARS: usize = 128;

#[derive(Debug, Clone)]
pub struct SessionState {
    pub config: Config,
    last_config_revision: Option<u64>,
    pub theme: ThemeMode,
    pub snapshot: Option<Snapshot>,
    last_snapshot_seq: Option<u64>,
    pub orca: Option<OrcaVisibility>,
    pub expanded: bool,
    /// Bounded `avatarKey -> dataUri` table for incremental webview injection.
    pub avatars: BTreeMap<String, String>,
}

impl Default for SessionState {
    fn default() -> Self {
        Self {
            config: Config::default(),
            last_config_revision: None,
            theme: ThemeMode::Dark,
            snapshot: None,
            last_snapshot_seq: None,
            orca: None,
            expanded: false,
            avatars: BTreeMap::new(),
        }
    }
}

impl SessionState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn apply(&mut self, message: WorkerMessage) -> ApplyResult {
        match message {
            WorkerMessage::Snapshot(snapshot) => {
                if let Some(last) = self.last_snapshot_seq {
                    if snapshot.seq <= last {
                        return ApplyResult::default();
                    }
                }
                self.last_snapshot_seq = Some(snapshot.seq);
                self.snapshot = Some(snapshot);
                ApplyResult {
                    accepted: true,
                    ui_dirty: true,
                    layout_dirty: true,
                    shutdown: false,
                    avatar_dirty: false,
                }
            }
            WorkerMessage::Config { revision, config } => {
                if let Some(last) = self.last_config_revision {
                    if revision <= last {
                        return ApplyResult::default();
                    }
                }
                self.last_config_revision = Some(revision);
                let changed = self.config != config;
                self.config = config;
                if changed && !self.config.dock_edge.is_vertical() {
                    // Switching to top while expanded keeps expansion; layout
                    // recomputes. Nothing else to reset here.
                }
                ApplyResult {
                    accepted: true,
                    ui_dirty: changed,
                    layout_dirty: changed,
                    shutdown: false,
                    avatar_dirty: false,
                }
            }
            WorkerMessage::Theme { mode } => {
                let changed = self.theme != mode;
                self.theme = mode;
                ApplyResult {
                    accepted: true,
                    ui_dirty: changed,
                    layout_dirty: false,
                    shutdown: false,
                    avatar_dirty: false,
                }
            }
            WorkerMessage::Avatar { key, data_uri } => {
                if !is_avatar_key(&key) || !is_avatar_data_uri(&data_uri) {
                    return ApplyResult::default();
                }
                let changed = self.avatars.get(&key).map(String::as_str) != Some(data_uri.as_str());
                if changed {
                    if !self.avatars.contains_key(&key) && self.avatars.len() >= MAX_AVATARS {
                        // Evict keys no longer referenced by the current snapshot
                        // first, so avatars for currently visible items survive a
                        // long-lived history of old keys; fall back to the oldest
                        // key only when every cached entry is referenced.
                        let referenced: Vec<String> = self
                            .snapshot
                            .as_ref()
                            .map(|snapshot| {
                                snapshot
                                    .items
                                    .iter()
                                    .filter_map(|item| item.avatar_key.clone())
                                    .collect()
                            })
                            .unwrap_or_default();
                        let victim = self
                            .avatars
                            .keys()
                            .find(|candidate| !referenced.iter().any(|r| r == *candidate))
                            .cloned()
                            .or_else(|| self.avatars.keys().next().cloned());
                        if let Some(victim) = victim {
                            self.avatars.remove(&victim);
                        }
                    }
                    self.avatars.insert(key, data_uri);
                }
                ApplyResult {
                    accepted: true,
                    ui_dirty: false,
                    layout_dirty: false,
                    shutdown: false,
                    avatar_dirty: changed,
                }
            }
            WorkerMessage::Shutdown { reason: _ } => ApplyResult {
                accepted: true,
                ui_dirty: false,
                layout_dirty: false,
                shutdown: true,
                avatar_dirty: false,
            },
        }
    }

    /// Count of Bot rows actually rendered by the floating island. The
    /// snapshot may contain terminal Agent rows (kept for protocol symmetry),
    /// but native window geometry only lays out Bot rows.
    pub fn item_count(&self) -> usize {
        self.items()
            .iter()
            .filter(|item| item.kind == "bot")
            .count()
    }

    pub fn items(&self) -> &[Item] {
        self.snapshot
            .as_ref()
            .map(|s| s.items.as_slice())
            .unwrap_or(&[])
    }

    pub fn find_item(&self, id: &str) -> Option<&Item> {
        self.items().iter().find(|item| item.id == id)
    }

    pub fn should_show(&self) -> bool {
        match self.orca {
            Some(orca) => should_show(
                self.config.visible,
                self.config.visibility,
                orca.orca_visible,
                orca.orca_focused,
            ),
            // Until the platform reports something we stay hidden so there is
            // no startup flash.
            None => false,
        }
    }

    /// Record a new Orca visibility observation. Returns a transition only if
    /// the observation differs from the previous one, so callers can emit
    /// `orca_visibility_changed` exactly when state actually changes.
    pub fn update_orca(
        &mut self,
        orca_visible: bool,
        orca_focused: bool,
    ) -> Option<VisibilityChange> {
        let next = OrcaVisibility {
            orca_visible,
            orca_focused,
        };
        if self.orca == Some(next) {
            return None;
        }
        let prev = self.orca;
        let was_shown = self.should_show();
        self.orca = Some(next);
        let now_shown = self.should_show();
        if !self.should_show() {
            self.expanded = false;
        } else if !was_shown {
            // Freshly shown windows start collapsed.
            self.expanded = false;
        }
        let reason = transition_reason(
            prev.map(|p| p.orca_visible),
            prev.map(|p| p.orca_focused),
            orca_visible,
            orca_focused,
        );
        Some(VisibilityChange {
            orca_visible,
            orca_focused,
            island_visible: now_shown,
            reason,
        })
    }

    /// Local edge change after a drag snap; the worker confirms it through a
    /// config message later. Does not touch revision tracking.
    pub fn set_dock_edge(&mut self, edge: DockEdge) -> bool {
        if self.config.dock_edge == edge {
            return false;
        }
        self.config.dock_edge = edge;
        true
    }

    /// Local free-drag position update; `None` resets to edge-centered.
    pub fn set_position(&mut self, position: Option<CustomPosition>) -> bool {
        if self.config.position == position {
            return false;
        }
        self.config.position = position;
        true
    }

    pub fn set_expanded(&mut self, expanded: bool) -> bool {
        let next = expanded && self.should_show();
        if self.expanded == next {
            return false;
        }
        self.expanded = next;
        true
    }
}

/// Build the jump command for an item, following its explicit target or
/// falling back to ids present on the item itself.
pub fn jump_message_for_item(item: &Item) -> Option<HelperMessage> {
    let non_empty = |s: &Option<String>| -> Option<String> {
        s.as_ref().filter(|value| !value.is_empty()).cloned()
    };
    match &item.target {
        Some(JumpTarget::Terminal {
            terminal_id,
            workspace_id,
        }) => Some(HelperMessage::FocusTerminal {
            item_id: Some(item.id.clone()),
            workspace_id: workspace_id.clone(),
            terminal_id: terminal_id.clone(),
        }),
        Some(JumpTarget::Workspace { workspace_id }) => Some(HelperMessage::FocusWorkspace {
            item_id: Some(item.id.clone()),
            workspace_id: workspace_id.clone(),
        }),
        Some(JumpTarget::BotChat {
            bot,
            chat_id,
            environment: _,
        }) => Some(HelperMessage::OpenBotChat {
            item_id: Some(item.id.clone()),
            bot: bot.clone(),
            chat_id: chat_id.clone(),
        }),
        None => {
            if let Some(terminal_id) = non_empty(&item.terminal_id) {
                Some(HelperMessage::FocusTerminal {
                    item_id: Some(item.id.clone()),
                    workspace_id: non_empty(&item.workspace_id),
                    terminal_id,
                })
            } else if let Some(workspace_id) = non_empty(&item.workspace_id) {
                Some(HelperMessage::FocusWorkspace {
                    item_id: Some(item.id.clone()),
                    workspace_id,
                })
            } else if item.kind == "bot" {
                // A bot item without a chat target cannot be opened; the
                // worker never receives an invalid message.
                None
            } else {
                None
            }
        }
    }
}

pub fn dismiss_message_for_item(item_id: &str) -> Option<HelperMessage> {
    if item_id.is_empty() || crate::protocol::js_len(item_id) > 512 {
        return None;
    }
    Some(HelperMessage::DismissDone {
        item_id: Some(item_id.to_string()),
        all: None,
    })
}

pub fn dismiss_all_message() -> HelperMessage {
    HelperMessage::DismissDone {
        item_id: None,
        all: Some(true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{AgentState, Counts};

    fn item(id: &str) -> Item {
        Item {
            id: id.to_string(),
            kind: "agent".into(),
            source: "terminal".into(),
            state: AgentState::Working,
            unread: false,
            title: "t".into(),
            started_at: 1.0,
            updated_at: 2.0,
            elapsed_ms: 10.0,
            subtitle: None,
            agent: None,
            workspace_id: Some("ws1".into()),
            workspace_name: None,
            terminal_id: Some("term1".into()),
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
            host_label: None,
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

    #[test]
    fn defaults_are_hidden() {
        let state = SessionState::new();
        assert!(!state.config.visible);
        assert_eq!(state.config.dock_edge, DockEdge::Right);
        assert_eq!(state.theme, ThemeMode::Dark);
        assert!(!state.should_show());
    }

    #[test]
    fn config_revision_is_monotonic() {
        let mut state = SessionState::new();
        let cfg = |rev, visible| WorkerMessage::Config {
            revision: rev,
            config: Config {
                visible,
                ..Config::default()
            },
        };
        let first = state.apply(cfg(0, true));
        assert!(first.accepted && first.ui_dirty);
        assert!(state.config.visible);
        let same = state.apply(cfg(0, false));
        assert!(!same.accepted);
        assert!(state.config.visible);
        let older = state.apply(cfg(1, true));
        assert!(older.accepted);
        let stale = state.apply(cfg(1, false));
        assert!(!stale.accepted);
        assert!(state.config.visible);
    }

    #[test]
    fn snapshot_seq_is_monotonic() {
        let mut state = SessionState::new();
        let a = state.apply(WorkerMessage::Snapshot(snapshot(2, vec![item("a")])));
        assert!(a.accepted && a.ui_dirty && a.layout_dirty);
        let b = state.apply(WorkerMessage::Snapshot(snapshot(1, vec![item("b")])));
        assert!(!b.accepted);
        assert_eq!(state.items()[0].id, "a");
        let c = state.apply(WorkerMessage::Snapshot(snapshot(2, vec![item("b")])));
        assert!(!c.accepted);
        assert_eq!(state.items()[0].id, "a");
        let d = state.apply(WorkerMessage::Snapshot(snapshot(3, vec![item("b")])));
        assert!(d.accepted);
        assert_eq!(state.items()[0].id, "b");
        let e = state.apply(WorkerMessage::Snapshot(snapshot(3, vec![])));
        assert!(!e.accepted);
        assert_eq!(state.items().len(), 1);
    }

    #[test]
    fn theme_updates_dirty_only_on_change() {
        let mut state = SessionState::new();
        let a = state.apply(WorkerMessage::Theme {
            mode: ThemeMode::Dark,
        });
        assert!(a.accepted && !a.ui_dirty);
        let b = state.apply(WorkerMessage::Theme {
            mode: ThemeMode::Light,
        });
        assert!(b.accepted && b.ui_dirty);
        assert_eq!(state.theme, ThemeMode::Light);
    }

    #[test]
    fn shutdown_is_flagged() {
        let mut state = SessionState::new();
        let r = state.apply(WorkerMessage::Shutdown { reason: None });
        assert!(r.shutdown && r.accepted);
    }

    #[test]
    fn visibility_transitions_emit_once_and_reset_expanded() {
        let mut state = SessionState::new();
        // Hidden until told otherwise.
        assert!(!state.should_show());
        assert!(state.update_orca(true, true).is_some());
        assert!(!state.should_show());
        // Duplicate observation emits nothing.
        assert!(state.update_orca(true, true).is_none());
        state.apply(WorkerMessage::Config {
            revision: 1,
            config: Config {
                visible: true,
                ..Config::default()
            },
        });
        state.expanded = true;
        let minimize = state.update_orca(false, false).unwrap();
        assert_eq!(minimize.reason, "minimize");
        assert!(minimize.island_visible);
        assert!(!state.expanded);
        let restore = state.update_orca(true, false).unwrap();
        assert_eq!(restore.reason, "restore");
        assert!(!restore.island_visible);
        let focus = state.update_orca(true, true).unwrap();
        assert_eq!(focus.reason, "focus");
        let blur = state.update_orca(true, false).unwrap();
        assert_eq!(blur.reason, "blur");
        // when-minimized depends only on Orca's visibility, which is still true.
        assert!(!blur.island_visible);
    }

    #[test]
    fn always_mode_ignores_orca_state_but_still_emits_changes() {
        let mut state = SessionState::new();
        state.apply(WorkerMessage::Config {
            revision: 1,
            config: Config {
                visible: true,
                visibility: crate::protocol::VisibilityMode::Always,
                ..Config::default()
            },
        });
        let change = state.update_orca(true, true).unwrap();
        // First observation is a transition (prev None) but island is visible.
        assert!(change.island_visible);
        let change = state.update_orca(false, false).unwrap();
        assert!(change.island_visible);
        assert_eq!(change.reason, "minimize");
    }

    #[test]
    fn when_unfocused_tracks_focus_only() {
        let mut state = SessionState::new();
        state.apply(WorkerMessage::Config {
            revision: 1,
            config: Config {
                visible: true,
                visibility: crate::protocol::VisibilityMode::WhenUnfocused,
                ..Config::default()
            },
        });
        state.update_orca(true, true);
        assert!(!state.should_show());
        let c = state.update_orca(true, false).unwrap();
        assert!(c.island_visible);
        assert_eq!(c.reason, "blur");
        assert!(state.should_show());
    }

    #[test]
    fn expanded_requires_shown_state() {
        let mut state = SessionState::new();
        state.apply(WorkerMessage::Config {
            revision: 1,
            config: Config {
                visible: true,
                ..Config::default()
            },
        });
        state.update_orca(false, false);
        assert!(state.set_expanded(true));
        assert!(state.expanded);
        state.update_orca(true, true);
        assert!(!state.expanded);
        assert!(!state.set_expanded(true));
    }

    #[test]
    fn local_dock_edge_change_does_not_block_worker_config() {
        let mut state = SessionState::new();
        state.apply(WorkerMessage::Config {
            revision: 1,
            config: Config::default(),
        });
        assert!(state.set_dock_edge(DockEdge::Top));
        assert!(!state.set_dock_edge(DockEdge::Top));
        // Worker config at a newer revision wins again.
        let r = state.apply(WorkerMessage::Config {
            revision: 2,
            config: Config {
                dock_edge: DockEdge::Right,
                ..Config::default()
            },
        });
        assert!(r.accepted);
        assert_eq!(state.config.dock_edge, DockEdge::Right);
    }

    #[test]
    fn jump_uses_target_or_falls_back_to_ids() {
        let mut it = item("i1");
        let msg = jump_message_for_item(&it).unwrap();
        assert_eq!(
            msg,
            HelperMessage::FocusTerminal {
                item_id: Some("i1".into()),
                workspace_id: Some("ws1".into()),
                terminal_id: "term1".into()
            }
        );

        it.target = Some(JumpTarget::Workspace {
            workspace_id: "ws9".into(),
        });
        assert_eq!(
            jump_message_for_item(&it).unwrap(),
            HelperMessage::FocusWorkspace {
                item_id: Some("i1".into()),
                workspace_id: "ws9".into()
            }
        );

        it.target = Some(JumpTarget::BotChat {
            bot: "bot".into(),
            chat_id: Some("chat-1".into()),
            environment: None,
        });
        assert_eq!(
            jump_message_for_item(&it).unwrap(),
            HelperMessage::OpenBotChat {
                item_id: Some("i1".into()),
                bot: "bot".into(),
                chat_id: Some("chat-1".into())
            }
        );

        // No terminal id -> workspace fallback.
        let mut ws_only = item("i2");
        ws_only.terminal_id = None;
        ws_only.workspace_id = Some("ws2".into());
        assert_eq!(
            jump_message_for_item(&ws_only).unwrap(),
            HelperMessage::FocusWorkspace {
                item_id: Some("i2".into()),
                workspace_id: "ws2".into()
            }
        );

        // Empty ids are treated as absent.
        let mut empty = item("i3");
        empty.terminal_id = Some(String::new());
        empty.workspace_id = Some(String::new());
        assert_eq!(jump_message_for_item(&empty), None);

        // Bot item with no target and no ids cannot be opened.
        let mut bot = item("i4");
        bot.kind = "bot".into();
        bot.source = "bot_chat".into();
        bot.terminal_id = None;
        bot.workspace_id = None;
        assert_eq!(jump_message_for_item(&bot), None);
    }

    #[test]
    fn dismiss_messages_are_valid() {
        assert!(dismiss_message_for_item("").is_none());
        assert!(dismiss_message_for_item(&"x".repeat(513)).is_none());
        assert_eq!(
            dismiss_message_for_item("i1").unwrap(),
            HelperMessage::DismissDone {
                item_id: Some("i1".into()),
                all: None
            }
        );
        assert_eq!(
            dismiss_all_message(),
            HelperMessage::DismissDone {
                item_id: None,
                all: Some(true)
            }
        );
    }

    #[test]
    fn find_item_locates_by_id() {
        let mut state = SessionState::new();
        state.apply(WorkerMessage::Snapshot(snapshot(
            1,
            vec![item("a"), item("b")],
        )));
        assert_eq!(state.find_item("b").unwrap().id, "b");
        assert!(state.find_item("zzz").is_none());
    }

    #[test]
    fn avatar_messages_update_bounded_table_by_change() {
        let mut state = SessionState::new();
        let uri = "data:image/png;base64,AAAA";
        let first = state.apply(WorkerMessage::Avatar {
            key: "mascot:A1".into(),
            data_uri: uri.into(),
        });
        assert!(first.accepted && first.avatar_dirty && !first.ui_dirty && !first.layout_dirty);
        assert_eq!(state.avatars.get("mascot:A1").unwrap(), uri);
        let same = state.apply(WorkerMessage::Avatar {
            key: "mascot:A1".into(),
            data_uri: uri.into(),
        });
        assert!(same.accepted && !same.avatar_dirty);
        let changed = state.apply(WorkerMessage::Avatar {
            key: "mascot:A1".into(),
            data_uri: "data:image/webp;base64,BBBB".into(),
        });
        assert!(changed.avatar_dirty);
        assert_eq!(
            state.avatars.get("mascot:A1").unwrap(),
            "data:image/webp;base64,BBBB"
        );
        for bad in [
            ("bad key".to_string(), uri.to_string()),
            (
                "mascot:A1".to_string(),
                "data:image/svg+xml;base64,AAAA".to_string(),
            ),
            (
                "mascot:A1".to_string(),
                "https://example.com/a.png".to_string(),
            ),
        ] {
            let result = state.apply(WorkerMessage::Avatar {
                key: bad.0,
                data_uri: bad.1,
            });
            assert_eq!(result, ApplyResult::default());
        }
        // Updating an existing key does not evict even at the cap.
        for i in 0..MAX_AVATARS {
            state.apply(WorkerMessage::Avatar {
                key: format!("mascot:B{i}"),
                data_uri: uri.into(),
            });
        }
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        let oldest_before: String = state.avatars.keys().next().unwrap().clone();
        let new_key = "upload:v1:ffffffff";
        let inserted = state.apply(WorkerMessage::Avatar {
            key: new_key.into(),
            data_uri: uri.into(),
        });
        assert!(inserted.avatar_dirty);
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        assert!(!state.avatars.contains_key(&oldest_before));
        assert!(state.avatars.contains_key(new_key));
        let replaced = state.apply(WorkerMessage::Avatar {
            key: "mascot:B1".into(),
            data_uri: "data:image/webp;base64,CCCC".into(),
        });
        assert!(replaced.avatar_dirty);
        assert_eq!(state.avatars.len(), MAX_AVATARS);
    }

    #[test]
    fn avatar_cap_is_128_and_holds_bot_and_brand_keys_together() {
        assert_eq!(MAX_AVATARS, 128);
        let mut state = SessionState::new();
        let uri = "data:image/png;base64,AAAA";
        let mut brand_row = item("brand-row");
        brand_row.avatar_key = Some("brand:qwen-code".into());
        let mut bot_row = item("bot-row");
        bot_row.avatar_key = Some("upload:v1:active".into());
        state.apply(WorkerMessage::Snapshot(snapshot(
            1,
            vec![brand_row, bot_row],
        )));
        for key in ["brand:qwen-code", "upload:v1:active"] {
            assert!(
                state
                    .apply(WorkerMessage::Avatar {
                        key: key.into(),
                        data_uri: uri.into(),
                    })
                    .avatar_dirty
            );
        }
        // Fill the rest of the cache with brand keys; bot + brand keys coexist.
        for i in 0..MAX_AVATARS - 2 {
            assert!(
                state
                    .apply(WorkerMessage::Avatar {
                        key: format!("brand:extra-{i:03}"),
                        data_uri: uri.into(),
                    })
                    .avatar_dirty
            );
        }
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        assert!(state.avatars.contains_key("brand:qwen-code"));
        assert!(state.avatars.contains_key("upload:v1:active"));
        let inserted = state.apply(WorkerMessage::Avatar {
            key: "brand:overflow".into(),
            data_uri: uri.into(),
        });
        assert!(inserted.avatar_dirty);
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        assert!(state.avatars.contains_key("brand:qwen-code"));
        assert!(state.avatars.contains_key("upload:v1:active"));
        assert!(state.avatars.contains_key("brand:overflow"));
        assert!(!state.avatars.contains_key("brand:extra-000"));
    }

    #[test]
    fn avatar_eviction_prefers_unreferenced_historical_keys() {
        let mut state = SessionState::new();
        let uri = "data:image/png;base64,AAAA";
        let mut active_a = item("active-a");
        active_a.avatar_key = Some("upload:v1:aaaaaaaa".into());
        let mut active_b = item("active-b");
        active_b.avatar_key = Some("upload:v1:bbbbbbbb".into());
        state.apply(WorkerMessage::Snapshot(snapshot(
            1,
            vec![active_a, active_b],
        )));
        // Fill the cache with old historical keys first (the alphabetically
        // smallest keys are unreferenced), then the two active avatars last.
        for i in 0..MAX_AVATARS - 2 {
            assert!(
                state
                    .apply(WorkerMessage::Avatar {
                        key: format!("upload:v1:{i:08x}"),
                        data_uri: uri.into(),
                    })
                    .accepted
            );
        }
        for key in ["upload:v1:bbbbbbbb", "upload:v1:aaaaaaaa"] {
            assert!(
                state
                    .apply(WorkerMessage::Avatar {
                        key: key.into(),
                        data_uri: uri.into(),
                    })
                    .avatar_dirty
            );
        }
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        // A new key evicts an unreferenced historical entry, never active ones.
        let inserted = state.apply(WorkerMessage::Avatar {
            key: "upload:v1:ffffffff".into(),
            data_uri: "data:image/webp;base64,BBBB".into(),
        });
        assert!(inserted.avatar_dirty);
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        assert!(state.avatars.contains_key("upload:v1:aaaaaaaa"));
        assert!(state.avatars.contains_key("upload:v1:bbbbbbbb"));
        assert!(state.avatars.contains_key("upload:v1:ffffffff"));
        assert!(!state.avatars.contains_key("upload:v1:00000000"));
        // Evicted keys can be re-sent later and become dirty again.
        let resent = state.apply(WorkerMessage::Avatar {
            key: "upload:v1:00000000".into(),
            data_uri: uri.into(),
        });
        assert!(resent.avatar_dirty);
        assert!(state.avatars.contains_key("upload:v1:00000000"));
    }

    #[test]
    fn avatar_eviction_keeps_active_keys_after_more_than_cache_capacity_history() {
        let mut state = SessionState::new();
        let uri = "data:image/png;base64,AAAA";
        let mut active_a = item("active-a");
        active_a.avatar_key = Some("upload:v1:active-a".into());
        let mut active_b = item("active-b");
        active_b.avatar_key = Some("upload:v1:active-b".into());
        state.apply(WorkerMessage::Snapshot(snapshot(
            1,
            vec![active_a, active_b],
        )));
        // Push MAX_AVATARS + 8 unreferenced historical keys through the cache;
        // repeated eviction churns out the oldest ones instead of the active keys.
        let history = MAX_AVATARS + 8;
        for i in 0..history {
            assert!(
                state
                    .apply(WorkerMessage::Avatar {
                        key: format!("upload:v1:hist-{i:03}"),
                        data_uri: uri.into(),
                    })
                    .avatar_dirty
            );
        }
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        assert!(!state.avatars.contains_key("upload:v1:hist-000"));
        for key in ["upload:v1:active-a", "upload:v1:active-b"] {
            assert!(
                state
                    .apply(WorkerMessage::Avatar {
                        key: key.into(),
                        data_uri: uri.into(),
                    })
                    .avatar_dirty
            );
        }
        assert!(state.avatars.contains_key("upload:v1:active-a"));
        assert!(state.avatars.contains_key("upload:v1:active-b"));
        // A fresh key evicts the oldest remaining historical key, not actives.
        let next = state.apply(WorkerMessage::Avatar {
            key: "upload:v1:new-key".into(),
            data_uri: uri.into(),
        });
        assert!(next.avatar_dirty);
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        assert!(state.avatars.contains_key("upload:v1:active-a"));
        assert!(state.avatars.contains_key("upload:v1:active-b"));
        assert!(state.avatars.contains_key("upload:v1:new-key"));
        // The evicted historical key can be re-sent and is recorded as dirty.
        let mut evicted = None;
        for i in 0..history {
            let key = format!("upload:v1:hist-{i:03}");
            if !state.avatars.contains_key(&key) {
                evicted = Some(key);
                break;
            }
        }
        let evicted = evicted.expect("an old historical key was evicted");
        let resent = state.apply(WorkerMessage::Avatar {
            key: evicted.clone(),
            data_uri: uri.into(),
        });
        assert!(resent.avatar_dirty);
        assert!(state.avatars.contains_key(&evicted));
        assert!(state.avatars.contains_key("upload:v1:active-a"));
        assert!(state.avatars.contains_key("upload:v1:active-b"));
    }

    #[test]
    fn avatar_eviction_falls_back_to_oldest_when_all_keys_are_referenced() {
        let mut state = SessionState::new();
        let uri = "data:image/png;base64,AAAA";
        let mut items = Vec::new();
        for i in 0..MAX_AVATARS {
            let key = format!("upload:v1:{i:08x}");
            let mut row = item(&format!("row-{i}"));
            row.avatar_key = Some(key.clone());
            items.push(row);
            state.apply(WorkerMessage::Avatar {
                key,
                data_uri: uri.into(),
            });
        }
        state.apply(WorkerMessage::Snapshot(snapshot(1, items)));
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        let inserted = state.apply(WorkerMessage::Avatar {
            key: "upload:v1:ffffffff".into(),
            data_uri: uri.into(),
        });
        assert!(inserted.avatar_dirty);
        assert_eq!(state.avatars.len(), MAX_AVATARS);
        // Every previous key was referenced, so the oldest is replaced.
        assert!(!state.avatars.contains_key("upload:v1:00000000"));
        assert!(state.avatars.contains_key("upload:v1:ffffffff"));
    }

    #[test]
    fn config_position_scale_and_local_set_position() {
        let mut state = SessionState::new();
        assert_eq!(state.config.position, None);
        assert!((state.config.scale - 0.8).abs() < 1e-9);
        // set_position is local state and does not wait for a config revision.
        assert!(state.set_position(Some(CustomPosition { x: 10.0, y: 20.0 })));
        assert!(!state.set_position(Some(CustomPosition { x: 10.0, y: 20.0 })));
        assert_eq!(
            state.config.position,
            Some(CustomPosition { x: 10.0, y: 20.0 })
        );
        let msg = WorkerMessage::Config {
            revision: 5,
            config: Config {
                visible: true,
                position: Some(CustomPosition { x: -50.0, y: 70.0 }),
                scale: 1.3,
                ..Config::default()
            },
        };
        let result = state.apply(msg);
        assert!(result.accepted && result.ui_dirty && result.layout_dirty);
        assert_eq!(
            state.config.position,
            Some(CustomPosition { x: -50.0, y: 70.0 })
        );
        assert!((state.config.scale - 1.3).abs() < 1e-9);
        let reset = WorkerMessage::Config {
            revision: 6,
            config: Config {
                visible: true,
                position: None,
                scale: 0.8,
                ..Config::default()
            },
        };
        assert!(state.apply(reset).layout_dirty);
        assert_eq!(state.config.position, None);
        assert!(state.set_position(None) == false);
    }

    #[test]
    fn chatless_remote_bot_jump_omits_chat_id() {
        let mut it = item("i5");
        it.kind = "bot".into();
        it.source = "terminal".into();
        it.target = Some(JumpTarget::BotChat {
            bot: "RemoteAlpha".into(),
            chat_id: None,
            environment: Some("remote-a".into()),
        });
        let msg = jump_message_for_item(&it).unwrap();
        assert_eq!(
            msg,
            HelperMessage::OpenBotChat {
                item_id: Some("i5".into()),
                bot: "RemoteAlpha".into(),
                chat_id: None
            }
        );
        let line = msg.to_line();
        assert_eq!(
            line,
            "{\"type\":\"open_bot_chat\",\"itemId\":\"i5\",\"bot\":\"RemoteAlpha\"}\n"
        );
        assert!(!line.contains("chatId"));

        let with_chat = HelperMessage::OpenBotChat {
            item_id: None,
            bot: "LocalBot".into(),
            chat_id: Some("chat-1".into()),
        }
        .to_line();
        assert_eq!(
            with_chat,
            "{\"type\":\"open_bot_chat\",\"bot\":\"LocalBot\",\"chatId\":\"chat-1\"}\n"
        );
    }

    #[test]
    fn config_language_defaults_to_zh_cn_and_config_changes_dirty_ui() {
        use crate::protocol::UiLanguage;
        let mut state = SessionState::new();
        assert_eq!(state.config.language, None);
        assert_eq!(state.config.ui_language(), UiLanguage::ZhCn);
        let apply = |rev: u64, language: Option<&str>| WorkerMessage::Config {
            revision: rev,
            config: Config {
                visible: true,
                language: language.map(str::to_string),
                ..Config::default()
            },
        };
        let first = state.apply(apply(1, None));
        assert!(first.accepted && first.ui_dirty);
        assert_eq!(state.config.ui_language(), UiLanguage::ZhCn);
        // Same language at a newer revision: accepted, no UI rebuild.
        let same = state.apply(apply(2, None));
        assert!(same.accepted && !same.ui_dirty);
        // Switching language dirties the UI so the webview re-renders labels.
        for (rev, raw, expected) in [
            (3, "en", UiLanguage::En),
            (4, "ko", UiLanguage::Ko),
            (5, "ja", UiLanguage::Ja),
            (6, "zh-CN", UiLanguage::ZhCn),
        ] {
            let result = state.apply(apply(rev, Some(raw)));
            assert!(result.accepted && result.ui_dirty, "{raw}");
            assert_eq!(state.config.language.as_deref(), Some(raw));
            assert_eq!(state.config.ui_language(), expected);
        }
    }
    #[test]
    fn item_count_counts_only_bot_rows() {
        let mut state = SessionState::new();
        let mut bot = item("bot1");
        bot.kind = "bot".into();
        bot.source = "bot_item".into();
        let mut agent = item("agent1");
        agent.kind = "agent".into();
        let mut second_bot = item("bot2");
        second_bot.kind = "bot".into();
        second_bot.source = "bot_chat".into();
        state.apply(WorkerMessage::Snapshot(snapshot(
            1,
            vec![bot, agent, second_bot],
        )));
        assert_eq!(state.items().len(), 3);
        assert_eq!(state.item_count(), 2);
    }

    #[test]
    fn decoded_bot_chat_environment_is_preserved_in_jump_target() {
        let line = r#"{"type":"snapshot","seq":1,"generatedAt":1.0,"counts":{"working":1,"blocked":0,"waiting":0,"done":0,"failed":0,"unreadDone":0,"needsYou":0,"total":1},"items":[{"id":"bot:item:remote-a:B:1","kind":"bot","source":"bot_item","state":"working","unread":false,"title":"T","startedAt":1.0,"updatedAt":2.0,"elapsedMs":0.0,"botName":"B","target":{"type":"bot_chat","bot":"B","environment":"remote-a"}}]}"#;
        let decoded = crate::protocol::decode_worker_line(line.as_bytes()).expect("valid");
        let mut state = SessionState::new();
        state.apply(decoded);
        let item = &state.items()[0];
        assert_eq!(
            item.target,
            Some(JumpTarget::BotChat {
                bot: "B".into(),
                chat_id: None,
                environment: Some("remote-a".into()),
            })
        );
        let payload = crate::ui::build_state_payload(&state, true, 0.0);
        assert_eq!(
            payload["snapshot"]["items"][0]["target"]["environment"],
            "remote-a"
        );
    }
}
