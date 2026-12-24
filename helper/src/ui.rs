//! Builds the embedded UI document and the `applyState` script pushed into the
//! webview. Assets are compiled into the binary with `include_str!`; the helper
//! never loads anything from the network or disk at runtime.

use serde_json::{json, Value};

use crate::state::SessionState;

pub const INDEX_HTML: &str = include_str!("ui/index.html");
pub const STYLES_CSS: &str = include_str!("ui/styles.css");
pub const APP_JS: &str = include_str!("ui/app.js");

pub fn build_page_html() -> String {
    INDEX_HTML
        .replace("/*__STYLES__*/", STYLES_CSS)
        .replace("/*__APP_JS__*/", APP_JS)
}

/// Escape a JSON document so it can be embedded in JavaScript source without
/// breaking out of the `<script>` context or tripping over line separators.
pub fn escape_script_json(json: &str) -> String {
    let mut out = String::with_capacity(json.len() + 16);
    for ch in json.chars() {
        match ch {
            '<' => out.push_str("\\u003c"),
            '>' => out.push_str("\\u003e"),
            '&' => out.push_str("\\u0026"),
            '\u{2028}' => out.push_str("\\u2028"),
            '\u{2029}' => out.push_str("\\u2029"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn build_state_payload(state: &SessionState, island_visible: bool, now_ms: f64) -> Value {
    json!({
        "theme": state.theme.as_str(),
        "dockEdge": state.config.dock_edge.as_str(),
        "expanded": state.expanded && island_visible,
        "monitorBot": state.config.monitor_bot,
        "locale": "zh-CN",
        "visible": island_visible,
        "receivedAtLocal": now_ms,
        "snapshot": state.snapshot,
    })
}

pub fn apply_state_script(state: &SessionState, island_visible: bool, now_ms: f64) -> String {
    let payload = build_state_payload(state, island_visible, now_ms);
    let json = serde_json::to_string(&payload).unwrap_or_else(|_| "null".to_string());
    format!(
        "window.__agentIsland&&window.__agentIsland.applyState({});",
        escape_script_json(&json)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{AgentState, Counts, Item, Snapshot, ThemeMode};

    fn state_with_item() -> SessionState {
        let mut state = SessionState::new();
        let item = Item {
            id: "i1".into(),
            kind: "agent".into(),
            source: "terminal".into(),
            state: AgentState::Done,
            unread: true,
            title: "整理文档 </script> \u{2028}\u{2029} &".into(),
            started_at: 1.0,
            updated_at: 2.0,
            elapsed_ms: 1000.0,
            subtitle: None,
            agent: Some("Claude".into()),
            workspace_id: None,
            workspace_name: None,
            terminal_id: None,
            session_id: None,
            tokens: None,
            message_count: None,
            finished_at: None,
            target: None,
            question: None,
            bot_name: None,
            item_number: None,
        };
        state.apply(crate::protocol::WorkerMessage::Snapshot(Snapshot {
            seq: 1,
            generated_at: 1000.0,
            counts: Counts::default(),
            items: vec![item],
        }));
        state.theme = ThemeMode::Light;
        state
    }

    #[test]
    fn page_embeds_assets_without_placeholders() {
        let html = build_page_html();
        assert!(!html.contains("/*__STYLES__*/"));
        assert!(!html.contains("/*__APP_JS__*/"));
        assert!(html.contains("id=\"capsule\""));
        assert!(html.contains("Agent Island"));
        assert!(html.contains(".capsule"));
        assert!(html.contains("__agentIsland"));
    }

    #[test]
    fn embedded_assets_have_no_network_primitives_or_urls() {
        for (name, content) in [("html", INDEX_HTML), ("css", STYLES_CSS), ("js", APP_JS)] {
            let lower = content.to_ascii_lowercase();
            assert!(!content.contains("http://"), "{name} contains http://");
            assert!(!content.contains("https://"), "{name} contains https://");
            for banned in [
                "fetch(",
                "websocket",
                "eventsource",
                "xmlhttprequest",
                "sendbeacon",
            ] {
                assert!(!lower.contains(banned), "{name} contains {banned}");
            }
        }
    }

    #[test]
    fn drag_ui_uses_threshold_and_pointer_lifecycle_without_race_timer() {
        assert!(APP_JS.contains("var DRAG_START_THRESHOLD_PX = 4;"));
        assert!(APP_JS.contains("addEventListener('pointermove', continueDrag)"));
        assert!(APP_JS.contains("addEventListener('pointerup', endDrag)"));
        assert!(APP_JS.contains("addEventListener('pointercancel', endDrag)"));
        assert!(APP_JS.contains("clearDragState();"));
        // The old 1200 ms auto-clear raced with the native drag; it is gone.
        assert!(!APP_JS.contains("1200"));
        assert!(!APP_JS.contains("send({ type: 'drag_start' });\n    setTimeout"));
        // drag_start is emitted once, only after the pointer crosses 4px.
        assert_eq!(APP_JS.matches("send({ type: 'drag_start' })").count(), 1);
        assert!(APP_JS
            .contains("dx * dx + dy * dy >= DRAG_START_THRESHOLD_PX * DRAG_START_THRESHOLD_PX"));
        // Elapsed refresh compares exact row ids instead of building selectors.
        assert!(APP_JS.contains("card.querySelectorAll('.row')"));
        assert!(APP_JS.contains("rows[j].getAttribute('data-id') !== items[i].id"));
        assert!(!APP_JS.contains("card.querySelector('.row[data-id=\""));
        assert!(!APP_JS.contains("cssEscape"));
        // Drag state survives state pushes until release or a completed edge move.
        assert!(APP_JS.contains("dragStartEdge"));
        assert!(APP_JS.contains("payload.dockEdge !== dragStartEdge"));
    }

    #[test]
    fn script_json_escaping_neutralizes_breakout_and_separators() {
        let raw = r#"{"title":"a</script><b>&\u2028\u2029"}"#;
        let escaped = escape_script_json(raw);
        assert!(!escaped.contains('<'));
        assert!(!escaped.contains('>'));
        assert!(!escaped.contains('&'));
        assert!(!escaped.contains('\u{2028}'));
        assert!(!escaped.contains('\u{2029}'));
        assert!(escaped.contains("\\u003c/script\\u003e"));
        assert!(escaped.contains("\\u2028"));
        // The escaped text is still valid JSON once parsed back by JS.
        let reparsed: Value = serde_json::from_str(&escaped).unwrap();
        assert_eq!(reparsed["title"], "a</script><b>&\u{2028}\u{2029}");
    }

    #[test]
    fn apply_state_script_contains_snapshot_and_flags() {
        let mut state = state_with_item();
        state.set_dock_edge(crate::protocol::DockEdge::Top);
        state.expanded = false;
        let script = apply_state_script(&state, true, 1234.0);
        assert!(script.starts_with("window.__agentIsland&&window.__agentIsland.applyState("));
        assert!(script.ends_with(");"));
        assert!(!script.contains('\n'));
        let start = script.find('(').unwrap() + 1;
        let end = script.rfind(')').unwrap();
        let payload: Value = serde_json::from_str(&script[start..end]).unwrap();
        assert_eq!(payload["theme"], "light");
        assert_eq!(payload["dockEdge"], "top");
        assert_eq!(payload["expanded"], false);
        assert_eq!(payload["monitorBot"], true);
        assert_eq!(payload["locale"], "zh-CN");
        assert_eq!(payload["visible"], true);
        assert_eq!(payload["receivedAtLocal"], 1234.0);
        assert_eq!(payload["snapshot"]["items"][0]["id"], "i1");
        // Raw angle brackets never reach the JS source.
        assert!(!script.contains("</script>"));
    }

    #[test]
    fn expanded_is_suppressed_when_hidden() {
        let mut state = state_with_item();
        state.expanded = true;
        let payload = build_state_payload(&state, false, 0.0);
        assert_eq!(payload["expanded"], false);
        let payload = build_state_payload(&state, true, 0.0);
        assert_eq!(payload["expanded"], true);
    }
}
