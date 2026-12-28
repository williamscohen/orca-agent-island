//! Parsing and validation for UI → Rust messages delivered through wry's IPC
//! bridge (`window.ipc.postMessage(JSON.stringify({...}))`).
//!
//! Nothing coming from the webview is trusted: malformed JSON, unknown types
//! and out-of-range ids are ignored without panicking.

use serde_json::Value;

use crate::protocol::{js_len, MAX_ID_CHARS};

const MAX_IPC_MESSAGE_BYTES: usize = 8 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IpcCommand {
    Ready,
    ReducedMotion { reduced: bool },
    FrameApplied { token: u64 },
    Heartbeat,
    Hover { hovered: bool, manual: bool },
    PointerPress(bool),
    DragStart,
    DragEnd,
    Jump(String),
    Dismiss(String),
    DismissAll,
    Ignore,
}

fn valid_id(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?;
    if s.is_empty() || js_len(s) > MAX_ID_CHARS {
        return None;
    }
    Some(s.to_string())
}

pub fn parse_ipc(raw: &str) -> IpcCommand {
    if raw.len() > MAX_IPC_MESSAGE_BYTES {
        return IpcCommand::Ignore;
    }
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return IpcCommand::Ignore;
    };
    let Some(map) = value.as_object() else {
        return IpcCommand::Ignore;
    };
    let kind = match map.get("type").and_then(Value::as_str) {
        Some(kind) => kind,
        None => return IpcCommand::Ignore,
    };
    match kind {
        "ready" => IpcCommand::Ready,
        "reduced_motion" => match map.get("reduced").and_then(Value::as_bool) {
            Some(reduced) => IpcCommand::ReducedMotion { reduced },
            None => IpcCommand::Ignore,
        },
        "frame_applied" => match map.get("token").and_then(Value::as_u64) {
            Some(token) => IpcCommand::FrameApplied { token },
            None => IpcCommand::Ignore,
        },
        "heartbeat" => IpcCommand::Heartbeat,
        "hover" => match map.get("hovered").and_then(Value::as_bool) {
            Some(hovered) => IpcCommand::Hover {
                hovered,
                manual: map.get("manual").and_then(Value::as_bool).unwrap_or(false),
            },
            None => IpcCommand::Ignore,
        },
        "pointer_press" => match map.get("pressed").and_then(Value::as_bool) {
            Some(pressed) => IpcCommand::PointerPress(pressed),
            None => IpcCommand::Ignore,
        },
        "drag_start" => IpcCommand::DragStart,
        "drag_end" => IpcCommand::DragEnd,
        "jump" => match valid_id(map.get("id")) {
            Some(id) => IpcCommand::Jump(id),
            None => IpcCommand::Ignore,
        },
        "dismiss" => match valid_id(map.get("id")) {
            Some(id) => IpcCommand::Dismiss(id),
            None => IpcCommand::Ignore,
        },
        "dismiss_all" => IpcCommand::DismissAll,
        _ => IpcCommand::Ignore,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_known_commands() {
        assert_eq!(parse_ipc(r#"{"type":"ready"}"#), IpcCommand::Ready);
        assert_eq!(
            parse_ipc(r#"{"type":"reduced_motion","reduced":true}"#),
            IpcCommand::ReducedMotion { reduced: true }
        );
        assert_eq!(
            parse_ipc(r#"{"type":"reduced_motion","reduced":false}"#),
            IpcCommand::ReducedMotion { reduced: false }
        );
        assert_eq!(
            parse_ipc(r#"{"type":"frame_applied","token":42}"#),
            IpcCommand::FrameApplied { token: 42 }
        );
        assert_eq!(
            parse_ipc(r#"{"type":"heartbeat","ts":1}"#),
            IpcCommand::Heartbeat
        );
        assert_eq!(
            parse_ipc(r#"{"type":"hover","hovered":true}"#),
            IpcCommand::Hover {
                hovered: true,
                manual: false
            }
        );
        assert_eq!(
            parse_ipc(r#"{"type":"hover","hovered":false}"#),
            IpcCommand::Hover {
                hovered: false,
                manual: false
            }
        );
        assert_eq!(
            parse_ipc(r#"{"type":"hover","hovered":false,"manual":true}"#),
            IpcCommand::Hover {
                hovered: false,
                manual: true
            }
        );
        assert_eq!(
            parse_ipc(r#"{"type":"hover","hovered":true,"manual":true}"#),
            IpcCommand::Hover {
                hovered: true,
                manual: true
            }
        );
        assert_eq!(
            parse_ipc(r#"{"type":"hover","hovered":false,"manual":"yes"}"#),
            IpcCommand::Hover {
                hovered: false,
                manual: false
            }
        );
        assert_eq!(
            parse_ipc(r#"{"type":"pointer_press","pressed":true}"#),
            IpcCommand::PointerPress(true)
        );
        assert_eq!(
            parse_ipc(r#"{"type":"pointer_press","pressed":false}"#),
            IpcCommand::PointerPress(false)
        );
        assert_eq!(parse_ipc(r#"{"type":"drag_start"}"#), IpcCommand::DragStart);
        assert_eq!(parse_ipc(r#"{"type":"drag_end"}"#), IpcCommand::DragEnd);
        assert_eq!(
            parse_ipc(r#"{"type":"jump","id":"item-1"}"#),
            IpcCommand::Jump("item-1".into())
        );
        assert_eq!(
            parse_ipc(r#"{"type":"dismiss","id":"item-2"}"#),
            IpcCommand::Dismiss("item-2".into())
        );
        assert_eq!(
            parse_ipc(r#"{"type":"dismiss_all"}"#),
            IpcCommand::DismissAll
        );
    }

    #[test]
    fn ignores_malformed_and_out_of_range() {
        assert_eq!(parse_ipc("not json"), IpcCommand::Ignore);
        assert_eq!(parse_ipc("[]"), IpcCommand::Ignore);
        assert_eq!(parse_ipc("{}"), IpcCommand::Ignore);
        assert_eq!(parse_ipc(r#"{"type":"unknown"}"#), IpcCommand::Ignore);
        assert_eq!(parse_ipc(r#"{"type":"hover"}"#), IpcCommand::Ignore);
        assert_eq!(
            parse_ipc(r#"{"type":"reduced_motion","reduced":"yes"}"#),
            IpcCommand::Ignore
        );
        assert_eq!(parse_ipc(r#"{"type":"frame_applied"}"#), IpcCommand::Ignore);
        assert_eq!(
            parse_ipc(r#"{"type":"frame_applied","token":-1}"#),
            IpcCommand::Ignore
        );
        assert_eq!(
            parse_ipc(r#"{"type":"frame_applied","token":1.5}"#),
            IpcCommand::Ignore
        );
        assert_eq!(
            parse_ipc(r#"{"type":"frame_applied","token":"42"}"#),
            IpcCommand::Ignore
        );
        assert_eq!(
            parse_ipc(r#"{"type":"hover","hovered":"yes"}"#),
            IpcCommand::Ignore
        );
        assert_eq!(parse_ipc(r#"{"type":"pointer_press"}"#), IpcCommand::Ignore);
        assert_eq!(
            parse_ipc(r#"{"type":"pointer_press","pressed":"yes"}"#),
            IpcCommand::Ignore
        );
        assert_eq!(
            parse_ipc(r#"{"type":"pointer_press","pressed":1}"#),
            IpcCommand::Ignore
        );
        assert_eq!(parse_ipc(r#"{"type":"jump"}"#), IpcCommand::Ignore);
        assert_eq!(parse_ipc(r#"{"type":"jump","id":""}"#), IpcCommand::Ignore);
        assert_eq!(parse_ipc(r#"{"type":"jump","id":42}"#), IpcCommand::Ignore);
        let long_id = "x".repeat(MAX_ID_CHARS + 1);
        let raw = format!(r#"{{"type":"jump","id":"{long_id}"}}"#);
        assert_eq!(parse_ipc(&raw), IpcCommand::Ignore);
        let huge = format!(
            r#"{{"type":"jump","id":"{}"}}"#,
            "y".repeat(MAX_IPC_MESSAGE_BYTES)
        );
        assert_eq!(parse_ipc(&huge), IpcCommand::Ignore);
    }

    #[test]
    fn accepts_max_length_id() {
        let id = "z".repeat(MAX_ID_CHARS);
        let raw = format!(r#"{{"type":"dismiss","id":"{id}"}}"#);
        assert_eq!(parse_ipc(&raw), IpcCommand::Dismiss(id));
    }
}
