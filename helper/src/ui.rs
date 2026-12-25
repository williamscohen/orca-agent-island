//! Builds the embedded UI document and the `applyState` script pushed into the
//! webview. Assets are compiled into the binary with `include_str!`; the helper
//! never loads anything from the network or disk at runtime.

use serde_json::{json, Value};

use crate::layout::{capsule_rect_logical, default_card_side, CardSide, ScaledMetrics};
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

pub fn metrics_json(metrics: &ScaledMetrics) -> Value {
    json!({
        "capsuleThickness": metrics.capsule_thickness,
        "capsule_thickness": metrics.capsule_thickness,
        "capsulePad": metrics.capsule_pad,
        "capsule_pad": metrics.capsule_pad,
        "slot": metrics.slot,
        "slotSize": metrics.slot,
        "slot_size": metrics.slot,
        "avatar": metrics.avatar,
        "avatarSize": metrics.avatar,
        "avatar_size": metrics.avatar,
        "idleSlot": metrics.idle_slot,
        "idle_slot": metrics.idle_slot,
        "badge": metrics.badge,
        "badgeSize": metrics.badge,
        "badge_size": metrics.badge,
        "shadowPad": metrics.shadow_pad,
        "shadow_pad": metrics.shadow_pad,
        "cardGap": metrics.card_gap,
        "card_gap": metrics.card_gap,
        "edgeMargin": metrics.edge_margin,
        "edge_margin": metrics.edge_margin,
        "cardWidth": metrics.card_width,
        "card_width": metrics.card_width,
        "cardHeight": metrics.card_height,
        "card_height": metrics.card_height,
        "cardScale": metrics.card_scale,
        "card_scale": metrics.card_scale,
    })
}

pub fn build_state_payload(state: &SessionState, island_visible: bool, now_ms: f64) -> Value {
    let side = default_card_side(state.config.dock_edge);
    build_state_payload_with_card_side(state, island_visible, now_ms, side)
}

pub fn build_state_payload_with_card_side(
    state: &SessionState,
    island_visible: bool,
    now_ms: f64,
    card_side: CardSide,
) -> Value {
    let expanded = state.expanded && island_visible;
    let metrics = ScaledMetrics::for_scale(state.config.scale);
    let (cap_x, cap_y, cap_w, cap_h) = capsule_rect_logical(
        state.config.dock_edge,
        expanded,
        state.item_count(),
        &metrics,
        card_side,
    );
    let position = match state.config.position {
        Some(pos) => json!({ "x": pos.x, "y": pos.y }),
        None => Value::Null,
    };
    json!({
        "theme": state.theme.as_str(),
        "dockEdge": state.config.dock_edge.as_str(),
        "expanded": expanded,
        "cardSide": card_side.as_str(),
        "monitorBot": state.config.monitor_bot,
        "locale": "zh-CN",
        "language": state.config.ui_language().as_str(),
        "visible": island_visible,
        "receivedAtLocal": now_ms,
        "scale": state.config.scale,
        "metrics": metrics_json(&metrics),
        "position": position,
        "capsuleOffsetX": cap_x,
        "capsuleOffsetY": cap_y,
        "capsuleWidth": cap_w,
        "capsuleHeight": cap_h,
        "snapshot": state.snapshot,
    })
}

pub fn apply_state_script(state: &SessionState, island_visible: bool, now_ms: f64) -> String {
    let side = default_card_side(state.config.dock_edge);
    apply_state_script_with_card_side(state, island_visible, now_ms, side)
}

pub fn apply_state_script_with_card_side(
    state: &SessionState,
    island_visible: bool,
    now_ms: f64,
    card_side: CardSide,
) -> String {
    let payload = build_state_payload_with_card_side(state, island_visible, now_ms, card_side);
    let json = serde_json::to_string(&payload).unwrap_or_else(|_| "null".to_string());
    format!(
        "window.__agentIsland&&window.__agentIsland.applyState({});",
        escape_script_json(&json)
    )
}

/// Independent incremental avatar injection script (never embedded in the
/// per-state payload, so large base64 data is not resent on every state push).
pub fn set_avatar_script(key: &str, data_uri: &str) -> String {
    let key_json =
        escape_script_json(&serde_json::to_string(key).unwrap_or_else(|_| "\"\"".to_string()));
    let uri_json =
        escape_script_json(&serde_json::to_string(data_uri).unwrap_or_else(|_| "\"\"".to_string()));
    format!(
        "window.__agentIsland&&window.__agentIsland.setAvatar({}, {});",
        key_json, uri_json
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
            avatar_key: None,
            avatar_bg: None,
            avatar_emoji: None,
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
        // Static shell text carries no hardcoded Chinese; app.js sets the
        // localized aria-label / <html lang> dynamically.
        assert!(INDEX_HTML.contains("aria-label=\"Agent Island\""));
        assert!(!INDEX_HTML.contains("悬浮岛"));
        assert!(!INDEX_HTML.contains("已完成"));
        assert!(APP_JS.contains("capsuleAriaLabel"));
        assert!(APP_JS.contains("document.documentElement.lang"));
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
    fn shadow_pad_covers_shadow_and_overflow_aligns_to_slot_box() {
        assert!(crate::layout::SHADOW_PAD >= 16.0);
        assert!(STYLES_CSS.contains("padding: var(--shadow-pad, 16px);"));
        assert!(STYLES_CSS
            .contains("margin: calc((var(--slot-size, 36px) - var(--avatar-size, 28px)) / 2);"));
        // No translucent backdrop blur: the webview surface must be opaque
        // enough that the transparent window edge never shows a clipped strip.
        assert!(!STYLES_CSS.contains("backdrop-filter"));
        assert!(!STYLES_CSS.contains("-webkit-backdrop-filter"));

        // Every --shadow layer's max(offset + blur) stays strictly inside
        // SHADOW_PAD so the native window never clips the CSS shadow.
        let mut shadow_extents = Vec::new();
        for line in STYLES_CSS.lines() {
            let trimmed = line.trim();
            let Some(value) = trimmed
                .strip_prefix("--shadow:")
                .and_then(|rest| rest.strip_suffix(';'))
            else {
                continue;
            };
            // Split top-level comma-separated layers; commas inside rgba(...)
            // must stay together.
            let mut layers = Vec::new();
            let mut depth = 0i32;
            let mut start = 0usize;
            for (index, ch) in value.char_indices() {
                match ch {
                    '(' => depth += 1,
                    ')' => depth -= 1,
                    ',' if depth == 0 => {
                        layers.push(&value[start..index]);
                        start = index + 1;
                    }
                    _ => {}
                }
            }
            layers.push(&value[start..]);
            for layer in layers {
                // The first three whitespace tokens are offset-x, offset-y and
                // blur; rgb/rgba trailing tokens are ignored.
                let lengths: Vec<f64> = layer
                    .split_whitespace()
                    .take(3)
                    .filter_map(|token| token.trim_end_matches("px").parse::<f64>().ok())
                    .collect();
                assert_eq!(lengths.len(), 3, "parse shadow layer {layer:?}");
                let extent = (lengths[0].abs() + lengths[2]).max(lengths[1].abs() + lengths[2]);
                shadow_extents.push(extent);
            }
        }
        assert!(shadow_extents.len() >= 4, "dark and light shadows expected");
        for extent in shadow_extents {
            assert!(
                extent < crate::layout::SHADOW_PAD,
                "shadow extent {extent} must stay below SHADOW_PAD"
            );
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
        // (The literal "1200" still appears inside the original Droid SVG path.)
        assert!(!APP_JS.contains(", 1200)"));
        assert!(!APP_JS.contains("setTimeout(clearDragState"));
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
        assert_eq!(payload["language"], "zh-CN");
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

    #[test]
    fn state_payload_includes_scale_metrics_card_side_and_position() {
        let mut state = state_with_item();
        state.config.scale = 1.3;
        state.config.position = Some(crate::protocol::CustomPosition {
            x: -1200.0,
            y: 400.0,
        });
        state.expanded = true;
        let payload = build_state_payload_with_card_side(&state, true, 7.0, CardSide::Top);
        assert_eq!(payload["scale"], 1.3);
        assert_eq!(payload["cardSide"], "top");
        assert_eq!(payload["position"]["x"], -1200.0);
        assert_eq!(payload["position"]["y"], 400.0);
        assert_eq!(payload["metrics"]["capsuleThickness"], 78);
        assert_eq!(payload["metrics"]["capsulePad"], 13);
        assert_eq!(payload["metrics"]["slot"], 59);
        assert_eq!(payload["metrics"]["avatar"], 46);
        assert_eq!(payload["metrics"]["idleSlot"], 49);
        assert_eq!(payload["metrics"]["badge"], 21);
        assert_eq!(payload["metrics"]["shadowPad"], 16);
        assert_eq!(payload["metrics"]["cardGap"], 6);
        assert_eq!(payload["metrics"]["cardWidth"], 386);
        assert_eq!(payload["metrics"]["cardHeight"], 386);
        // snake_case aliases mirror the same values for CSS plumbing.
        assert_eq!(payload["metrics"]["slot_size"], 59);
        assert_eq!(payload["metrics"]["card_scale"], 1.15);
        assert!(payload["capsuleOffsetX"].is_number());
        assert!(payload["capsuleOffsetY"].is_number());
        // Raster avatar data never enters the per-state payload.
        state.apply(crate::protocol::WorkerMessage::Avatar {
            key: "mascot:A1".into(),
            data_uri: "data:image/png;base64,AAAA".into(),
        });
        let script = apply_state_script_with_card_side(&state, true, 7.0, CardSide::Top);
        assert!(!script.contains("data:image/"));
        assert!(!script.contains("mascot:A1"));
        // Default position is serialized as JSON null.
        state.config.position = None;
        let payload = build_state_payload(&state, true, 7.0);
        assert!(payload["position"].is_null());
        assert_eq!(payload["cardSide"], "left");

        // UI language is forwarded to the embedded webview payload.
        for (raw, expected) in [
            (Some("en"), "en"),
            (Some("zh-CN"), "zh-CN"),
            (Some("ko"), "ko"),
            (Some("ja"), "ja"),
            (Some("fr"), "zh-CN"),
            (None, "zh-CN"),
        ] {
            state.config.language = raw.map(str::to_string);
            let payload = build_state_payload(&state, true, 7.0);
            assert_eq!(payload["language"], expected, "language {raw:?}");
        }
    }

    #[test]
    fn avatar_script_is_independent_and_safely_escaped() {
        let script = set_avatar_script("mascot:A1", "data:image/png;base64,AAAA");
        assert_eq!(
            script,
            "window.__agentIsland&&window.__agentIsland.setAvatar(\"mascot:A1\", \"data:image/png;base64,AAAA\");"
        );
        let hostile = set_avatar_script("</script>", "a</script>\u{2028}");
        assert!(!hostile.contains("</script>"));
        assert!(!hostile.contains('\u{2028}'));
    }

    #[test]
    fn app_js_has_avatar_brand_and_free_drag_contracts() {
        assert!(APP_JS.contains("setAvatar: setAvatar"));
        assert!(APP_JS.contains("function setAvatar(key, dataUri)"));
        assert!(APP_JS.contains("item.kind === 'bot'"));
        assert!(APP_JS.contains("BRAND_ICONS"));
        assert!(APP_JS.contains("avatar-img"));
        assert!(APP_JS.contains("data-card-side"));
        assert!(APP_JS.contains("--slot-size"));
        assert!(APP_JS.contains("--card-width"));
        assert!(APP_JS.contains("capsule.addEventListener('pointerdown', beginDrag)"));
        assert!(APP_JS.contains("capsule.addEventListener('pointerenter', requestExpand)"));
        assert!(APP_JS.contains("capsule.addEventListener('wheel'"));
        assert!(APP_JS.contains("suppressNextClick"));
        assert!(APP_JS.contains("payload.position"));
        // Original Orca brand glyphs: `dsh`/`deepseek` alias to the same PNG
        // brand avatar delivered through `brand:<key>` + setAvatar; SVG brands
        // share the exact markup in src/agent-brand-data.json.
        assert!(APP_JS.contains("BRAND_ALIASES"));
        assert!(APP_JS.contains("dsh: \"dsh\""));
        assert!(APP_JS.contains("deepseek: \"dsh\""));
        assert!(APP_JS.contains("resolveBrandKey"));
        assert!(APP_JS.contains("isBrandAvatarKey"));
        assert!(APP_JS.contains("avatar-brand-pending"));
        assert!(APP_JS.contains("avatar-brand-img"));
        assert!(APP_JS.contains("brandSvgFor(item.agent)"));
        assert!(APP_JS.contains("#D97757"));
        assert!(APP_JS.contains("#FAF74F"));
        assert!(APP_JS.contains("currentColor"));
        assert!(STYLES_CSS.contains(".avatar-brand"));
        assert!(STYLES_CSS.contains("--brand-bg: #222733;"));
        assert!(STYLES_CSS.contains("--brand-bg: #ffffff;"));
        assert!(STYLES_CSS.contains("--brand-ink: #18181b;"));
        assert!(STYLES_CSS.contains(".avatar-brand-img .avatar-img"));
        assert!(STYLES_CSS.contains("object-fit: contain;"));
        assert!(STYLES_CSS.contains("width: 68%;"));
        assert!(STYLES_CSS.contains("object-fit: cover;"));
        assert!(!STYLES_CSS.contains("#D97757"));
        assert!(APP_JS.contains("preferBotName"));
        assert!(APP_JS.contains("hasCachedAvatar(item)"));
        // Issue 2: overflow is a real button with click toggle, dynamic label
        // and capsule wheel scrolling, clamped at both ends.
        assert!(APP_JS.contains("el('button', 'overflow'"));
        assert!(APP_JS.contains("send({ type: 'hover', hovered: !state.expanded })"));
        assert!(APP_JS.contains("scrollCapsule(event.deltaY, event.deltaX)"));
        assert!(APP_JS.contains("capsuleScrollOffset"));
        assert!(APP_JS.contains("capsuleMaxOffset"));
        assert!(APP_JS.contains("atBottom ? '▲' : '+' + remaining"));
        // Issue 4: bottom dock edge accepted and opens the card upward.
        assert!(APP_JS.contains("payload.dockEdge === 'bottom'"));
        assert!(APP_JS.contains("if (edge === 'bottom')"));
        assert!(STYLES_CSS.contains(".shell[data-edge=\"bottom\"] .capsule"));
        assert!(STYLES_CSS.contains("cursor: pointer"));
    }
}
