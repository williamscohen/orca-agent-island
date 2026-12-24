//! Wire protocol between the Orca plugin worker and the floating-island helper.
//!
//! The contract is documented in `docs/protocol.md` and validated on the
//! TypeScript side in `src/protocol.ts`. This module mirrors those limits
//! field by field so the helper never emits a message the worker would drop
//! and silently drops anything malformed coming from stdin.

use std::io::{self, BufRead};

use serde::Serialize;
use serde_json::{Map, Value};

pub const PROTOCOL_VERSION: u32 = 1;
pub const HELPER_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const MAX_LINE_BYTES: usize = 256 * 1024;
pub const MAX_SNAPSHOT_ITEMS: usize = 200;
pub const MAX_ITEMS_IN_CAPSULE: usize = 8;

const MAX_TITLE_CHARS: usize = 2000;
pub const MAX_ID_CHARS: usize = 512;
const MAX_NAME_CHARS: usize = 256;
const MAX_QUESTION_CHARS: usize = 4000;
const MAX_REASON_CHARS: usize = 500;
const MAX_ERROR_MESSAGE_CHARS: usize = 1000;
const MAX_ERROR_CODE_CHARS: usize = 128;
#[allow(dead_code)]
const MAX_VERSION_CHARS: usize = 64;
#[allow(dead_code)]
const MAX_CAPABILITIES: usize = 32;

/// JavaScript `String#length` counts UTF-16 code units; mirror that so the
/// helper and the worker agree on every length limit.
pub fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum VisibilityMode {
    WhenMinimized,
    WhenUnfocused,
    Always,
}

impl VisibilityMode {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "when-minimized" => Some(Self::WhenMinimized),
            "when-unfocused" => Some(Self::WhenUnfocused),
            "always" => Some(Self::Always),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::WhenMinimized => "when-minimized",
            Self::WhenUnfocused => "when-unfocused",
            Self::Always => "always",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DockEdge {
    Left,
    Right,
    Top,
}

impl DockEdge {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "left" => Some(Self::Left),
            "right" => Some(Self::Right),
            "top" => Some(Self::Top),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Right => "right",
            Self::Top => "top",
        }
    }

    pub fn is_vertical(self) -> bool {
        matches!(self, Self::Left | Self::Right)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    Light,
    Dark,
}

impl ThemeMode {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "light" => Some(Self::Light),
            "dark" => Some(Self::Dark),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentState {
    Working,
    Blocked,
    Waiting,
    Done,
    Failed,
}

impl AgentState {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "working" => Some(Self::Working),
            "blocked" => Some(Self::Blocked),
            "waiting" => Some(Self::Waiting),
            "done" => Some(Self::Done),
            "failed" => Some(Self::Failed),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Working => "working",
            Self::Blocked => "blocked",
            Self::Waiting => "waiting",
            Self::Done => "done",
            Self::Failed => "failed",
        }
    }

    pub fn is_active(self) -> bool {
        matches!(self, Self::Working | Self::Blocked | Self::Waiting)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum JumpTarget {
    Terminal {
        #[serde(rename = "terminalId")]
        terminal_id: String,
        #[serde(rename = "workspaceId", skip_serializing_if = "Option::is_none")]
        workspace_id: Option<String>,
    },
    Workspace {
        #[serde(rename = "workspaceId")]
        workspace_id: String,
    },
    BotChat {
        bot: String,
        #[serde(rename = "chatId")]
        chat_id: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub kind: String,
    pub source: String,
    pub state: AgentState,
    pub unread: bool,
    pub title: String,
    pub started_at: f64,
    pub updated_at: f64,
    pub elapsed_ms: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terminal_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tokens: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_count: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<JumpTarget>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub question: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bot_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_number: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
pub struct Counts {
    pub working: u64,
    pub blocked: u64,
    pub waiting: u64,
    pub done: u64,
    pub failed: u64,
    #[serde(rename = "unreadDone")]
    pub unread_done: u64,
    #[serde(rename = "needsYou")]
    pub needs_you: u64,
    pub total: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub seq: u64,
    pub generated_at: f64,
    pub counts: Counts,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Config {
    pub visible: bool,
    pub visibility: VisibilityMode,
    pub dock_edge: DockEdge,
    pub monitor_bot: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            visible: false,
            visibility: VisibilityMode::WhenMinimized,
            dock_edge: DockEdge::Right,
            monitor_bot: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum WorkerMessage {
    Snapshot(Snapshot),
    Config { revision: u64, config: Config },
    Theme { mode: ThemeMode },
    Shutdown { reason: Option<String> },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DecodeError {
    Empty,
    TooLong,
    InvalidJson,
    NotObject,
    UnknownType,
    InvalidField(&'static str),
}

impl DecodeError {
    /// Short, bounded reason suitable for stderr diagnostics.
    pub fn reason(&self) -> &'static str {
        match self {
            Self::Empty => "empty",
            Self::TooLong => "too_long",
            Self::InvalidJson => "invalid_json",
            Self::NotObject => "not_object",
            Self::UnknownType => "unknown_type",
            Self::InvalidField(field) => field,
        }
    }
}

/// Helper → Worker messages. Field order in the serialized JSON matches
/// `docs/protocol.md` so smoke tests can compare against the TS validator.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum HelperMessage {
    FocusTerminal {
        #[serde(rename = "itemId", skip_serializing_if = "Option::is_none")]
        item_id: Option<String>,
        #[serde(rename = "workspaceId", skip_serializing_if = "Option::is_none")]
        workspace_id: Option<String>,
        #[serde(rename = "terminalId")]
        terminal_id: String,
    },
    FocusWorkspace {
        #[serde(rename = "itemId", skip_serializing_if = "Option::is_none")]
        item_id: Option<String>,
        #[serde(rename = "workspaceId")]
        workspace_id: String,
    },
    OpenBotChat {
        #[serde(rename = "itemId", skip_serializing_if = "Option::is_none")]
        item_id: Option<String>,
        bot: String,
        #[serde(rename = "chatId")]
        chat_id: String,
    },
    DismissDone {
        #[serde(rename = "itemId", skip_serializing_if = "Option::is_none")]
        item_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        all: Option<bool>,
    },
    DockMoved {
        edge: DockEdge,
        #[serde(skip_serializing_if = "Option::is_none")]
        x: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        y: Option<f64>,
    },
    OrcaVisibilityChanged {
        #[serde(rename = "orcaVisible")]
        orca_visible: bool,
        #[serde(rename = "orcaFocused")]
        orca_focused: bool,
        #[serde(rename = "islandVisible")]
        island_visible: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    Ready {
        protocol: u32,
        #[serde(rename = "helperVersion")]
        helper_version: String,
        platform: String,
        capabilities: Vec<String>,
    },
    Error {
        code: String,
        message: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        fatal: Option<bool>,
        #[serde(rename = "itemId", skip_serializing_if = "Option::is_none")]
        item_id: Option<String>,
    },
}

impl HelperMessage {
    pub fn ready(platform: &str) -> Self {
        Self::Ready {
            protocol: PROTOCOL_VERSION,
            helper_version: HELPER_VERSION.to_string(),
            platform: platform.to_string(),
            capabilities: vec![
                "dock".to_string(),
                "focus".to_string(),
                "dismiss".to_string(),
                "visibility".to_string(),
                "webview".to_string(),
            ],
        }
    }

    pub fn error(code: &str, message: &str, fatal: bool) -> Self {
        Self::Error {
            code: clip(code, MAX_ERROR_CODE_CHARS),
            message: clip(message, MAX_ERROR_MESSAGE_CHARS),
            fatal: Some(fatal),
            item_id: None,
        }
    }

    /// Serialize as a single compact JSON line ending in `\n`.
    pub fn to_line(&self) -> String {
        let mut line = serde_json::to_string(self).unwrap_or_else(|_| {
            r#"{"type":"error","code":"serialize_failed","message":"helper message","fatal":false}"#
                .to_string()
        });
        line.push('\n');
        line
    }
}

pub fn encode_helper_message(msg: &HelperMessage) -> String {
    msg.to_line()
}

fn clip(s: &str, max_units: usize) -> String {
    if js_len(s) <= max_units {
        return s.to_string();
    }
    let mut out = String::new();
    let mut used = 0;
    for ch in s.chars() {
        let units = ch.len_utf16();
        if used + units > max_units {
            break;
        }
        out.push(ch);
        used += units;
    }
    out
}

fn is_blank(s: &str) -> bool {
    s.trim().is_empty()
}

fn parse_text(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?;
    if js_len(s) > max {
        return None;
    }
    Some(s.to_string())
}

fn parse_optional_text(
    map: &Map<String, Value>,
    key: &str,
    max: usize,
) -> Result<Option<String>, DecodeError> {
    match map.get(key) {
        None => Ok(None),
        Some(v) => parse_text(v, max)
            .map(Some)
            .ok_or(DecodeError::InvalidField("invalid_optional_text")),
    }
}

fn parse_bool(map: &Map<String, Value>, key: &str) -> Result<bool, DecodeError> {
    map.get(key)
        .and_then(Value::as_bool)
        .ok_or(DecodeError::InvalidField("invalid_bool"))
}

fn parse_number(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite())
}

#[allow(dead_code)]
fn parse_optional_number(map: &Map<String, Value>, key: &str) -> Result<Option<f64>, DecodeError> {
    match map.get(key) {
        None => Ok(None),
        Some(v) => parse_number(v)
            .map(Some)
            .ok_or(DecodeError::InvalidField("invalid_number")),
    }
}

fn parse_required_number(map: &Map<String, Value>, key: &str) -> Result<f64, DecodeError> {
    map.get(key)
        .and_then(parse_number)
        .ok_or(DecodeError::InvalidField("invalid_number"))
}

/// Non-negative integer, accepting `1.0` the way JavaScript's `Number.isInteger`
/// does after `JSON.parse`.
fn parse_non_neg_int(v: &Value) -> Option<u64> {
    if let Some(u) = v.as_u64() {
        return Some(u);
    }
    let f = v.as_f64()?;
    if f.is_finite() && f >= 0.0 && f.fract() == 0.0 && f <= 9_007_199_254_740_991.0 {
        Some(f as u64)
    } else {
        None
    }
}

fn parse_required_non_neg_int(map: &Map<String, Value>, key: &str) -> Result<u64, DecodeError> {
    map.get(key)
        .and_then(parse_non_neg_int)
        .ok_or(DecodeError::InvalidField("invalid_integer"))
}

fn parse_counts(v: &Value) -> Option<Counts> {
    let map = v.as_object()?;
    let get = |key: &str| map.get(key).and_then(parse_non_neg_int);
    Some(Counts {
        working: get("working")?,
        blocked: get("blocked")?,
        waiting: get("waiting")?,
        done: get("done")?,
        failed: get("failed")?,
        unread_done: get("unreadDone")?,
        needs_you: get("needsYou")?,
        total: get("total")?,
    })
}

fn parse_target(v: &Value) -> Option<JumpTarget> {
    let map = v.as_object()?;
    let kind = map.get("type")?.as_str()?;
    match kind {
        "terminal" => {
            let terminal_id = parse_text(map.get("terminalId")?, MAX_ID_CHARS)?;
            if terminal_id.is_empty() {
                return None;
            }
            let workspace_id = match map.get("workspaceId") {
                None => None,
                Some(v) => {
                    let s = parse_text(v, MAX_ID_CHARS)?;
                    if s.is_empty() {
                        return None;
                    }
                    Some(s)
                }
            };
            Some(JumpTarget::Terminal {
                terminal_id,
                workspace_id,
            })
        }
        "workspace" => {
            let workspace_id = parse_text(map.get("workspaceId")?, MAX_ID_CHARS)?;
            if workspace_id.is_empty() {
                None
            } else {
                Some(JumpTarget::Workspace { workspace_id })
            }
        }
        "bot_chat" => {
            let bot = parse_text(map.get("bot")?, MAX_NAME_CHARS)?;
            let chat_id = parse_text(map.get("chatId")?, MAX_ID_CHARS)?;
            if bot.is_empty() || chat_id.is_empty() {
                None
            } else {
                Some(JumpTarget::BotChat { bot, chat_id })
            }
        }
        _ => None,
    }
}

fn parse_item(v: &Value) -> Option<Item> {
    let map = v.as_object()?;
    let id = parse_text(map.get("id")?, MAX_ID_CHARS)?;
    if id.is_empty() {
        return None;
    }
    let kind = map.get("kind")?.as_str()?;
    if !matches!(kind, "agent" | "bot") {
        return None;
    }
    let source = map.get("source")?.as_str()?;
    if !matches!(source, "terminal" | "bot_item" | "bot_chat") {
        return None;
    }
    let state = AgentState::parse(map.get("state")?.as_str()?)?;
    let unread = map.get("unread")?.as_bool()?;
    let title = parse_text(map.get("title")?, MAX_TITLE_CHARS)?;
    let started_at = parse_number(map.get("startedAt")?)?;
    let updated_at = parse_number(map.get("updatedAt")?)?;
    let elapsed_ms = parse_number(map.get("elapsedMs")?)?;

    let opt_text = |key: &str, max: usize| -> Option<Option<String>> {
        match map.get(key) {
            None => Some(None),
            Some(v) => parse_text(v, max).map(Some),
        }
    };

    let subtitle = opt_text("subtitle", MAX_TITLE_CHARS)?;
    let agent = opt_text("agent", MAX_NAME_CHARS)?;
    let workspace_id = opt_text("workspaceId", MAX_ID_CHARS)?;
    let workspace_name = opt_text("workspaceName", MAX_ID_CHARS)?;
    let terminal_id = opt_text("terminalId", MAX_ID_CHARS)?;
    let session_id = opt_text("sessionId", MAX_ID_CHARS)?;
    let tokens = match map.get("tokens") {
        None => None,
        Some(v) => Some(parse_number(v)?),
    };
    let message_count = match map.get("messageCount") {
        None => None,
        Some(v) => Some(parse_number(v)?),
    };
    let finished_at = match map.get("finishedAt") {
        None => None,
        Some(v) => Some(parse_number(v)?),
    };
    let target = match map.get("target") {
        None => None,
        Some(v) => Some(parse_target(v)?),
    };
    let question = opt_text("question", MAX_QUESTION_CHARS)?;
    let bot_name = opt_text("botName", MAX_NAME_CHARS)?;
    let item_number = match map.get("itemNumber") {
        None => None,
        Some(v) => Some(parse_number(v)?),
    };

    Some(Item {
        id,
        kind: kind.to_string(),
        source: source.to_string(),
        state,
        unread,
        title,
        started_at,
        updated_at,
        elapsed_ms,
        subtitle,
        agent,
        workspace_id,
        workspace_name,
        terminal_id,
        session_id,
        tokens,
        message_count,
        finished_at,
        target,
        question,
        bot_name,
        item_number,
    })
}

fn parse_snapshot(map: &Map<String, Value>) -> Result<Snapshot, DecodeError> {
    let seq = parse_required_non_neg_int(map, "seq")?;
    let generated_at = parse_required_number(map, "generatedAt")?;
    let counts = map
        .get("counts")
        .and_then(parse_counts)
        .ok_or(DecodeError::InvalidField("invalid_counts"))?;
    let items_value = map
        .get("items")
        .and_then(Value::as_array)
        .ok_or(DecodeError::InvalidField("invalid_items"))?;
    if items_value.len() > MAX_SNAPSHOT_ITEMS {
        return Err(DecodeError::InvalidField("too_many_items"));
    }
    let mut items = Vec::with_capacity(items_value.len());
    for value in items_value {
        items.push(parse_item(value).ok_or(DecodeError::InvalidField("invalid_item"))?);
    }
    Ok(Snapshot {
        seq,
        generated_at,
        counts,
        items,
    })
}

fn parse_config(map: &Map<String, Value>) -> Result<(u64, Config), DecodeError> {
    let revision = parse_required_non_neg_int(map, "revision")?;
    let visible = parse_bool(map, "visible")?;
    let visibility = map
        .get("visibility")
        .and_then(Value::as_str)
        .and_then(VisibilityMode::parse)
        .ok_or(DecodeError::InvalidField("invalid_visibility"))?;
    let dock_edge = map
        .get("dockEdge")
        .and_then(Value::as_str)
        .and_then(DockEdge::parse)
        .ok_or(DecodeError::InvalidField("invalid_dock_edge"))?;
    let monitor_bot = parse_bool(map, "monitorBot")?;
    let locale = map
        .get("locale")
        .and_then(Value::as_str)
        .ok_or(DecodeError::InvalidField("invalid_locale"))?;
    if locale != "zh-CN" {
        return Err(DecodeError::InvalidField("invalid_locale"));
    }
    Ok((
        revision,
        Config {
            visible,
            visibility,
            dock_edge,
            monitor_bot,
        },
    ))
}

/// Decode one worker line. Trailing `\r` is tolerated, blank lines and
/// malformed lines are reported as errors for logging and otherwise dropped.
pub fn decode_worker_line(line: &[u8]) -> Result<WorkerMessage, DecodeError> {
    let mut body = line;
    if let Some(stripped) = body.strip_suffix(b"\r") {
        body = stripped;
    }
    if body.len() > MAX_LINE_BYTES {
        return Err(DecodeError::TooLong);
    }
    let text = std::str::from_utf8(body).map_err(|_| DecodeError::InvalidJson)?;
    if is_blank(text) {
        return Err(DecodeError::Empty);
    }
    let value: Value = serde_json::from_str(text).map_err(|_| DecodeError::InvalidJson)?;
    let map = value.as_object().ok_or(DecodeError::NotObject)?;
    let kind = map
        .get("type")
        .and_then(Value::as_str)
        .ok_or(DecodeError::InvalidField("invalid_type"))?;
    match kind {
        "snapshot" => parse_snapshot(map).map(WorkerMessage::Snapshot),
        "config" => {
            parse_config(map).map(|(revision, config)| WorkerMessage::Config { revision, config })
        }
        "theme" => {
            let mode = map
                .get("mode")
                .and_then(Value::as_str)
                .and_then(ThemeMode::parse)
                .ok_or(DecodeError::InvalidField("invalid_theme"))?;
            Ok(WorkerMessage::Theme { mode })
        }
        "shutdown" => {
            let reason = parse_optional_text(map, "reason", MAX_REASON_CHARS)?;
            Ok(WorkerMessage::Shutdown { reason })
        }
        _ => Err(DecodeError::UnknownType),
    }
}

/// Read newline-delimited frames from any `BufRead`, capping a single line at
/// `max_bytes`. When a line exceeds the cap the *entire* line is discarded up
/// to and including its terminating newline, so a following valid frame is
/// still parsed. A final line without a trailing newline is emitted on EOF.
pub fn read_bounded_lines<R: BufRead, F: FnMut(&[u8])>(
    mut reader: R,
    max_bytes: usize,
    mut on_line: F,
) -> io::Result<()> {
    let mut line: Vec<u8> = Vec::new();
    let mut discarding = false;
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            break;
        }
        let (consume, found_newline) = match buf.iter().position(|&b| b == b'\n') {
            Some(pos) => (pos + 1, Some(pos)),
            None => (buf.len(), None),
        };
        let chunk = &buf[..found_newline.unwrap_or(consume)];
        if !discarding {
            if line.len() + chunk.len() > max_bytes {
                line.clear();
                discarding = true;
            } else {
                line.extend_from_slice(chunk);
            }
        }
        reader.consume(consume);
        if found_newline.is_some() {
            if !discarding && !line.is_empty() {
                on_line(&line);
            }
            line.clear();
            discarding = false;
        }
    }
    if !discarding && !line.is_empty() {
        on_line(&line);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Cursor;

    fn collect(input: &[u8], max: usize) -> Vec<Vec<u8>> {
        let mut out = Vec::new();
        read_bounded_lines(Cursor::new(input), max, |l| out.push(l.to_vec())).unwrap();
        out
    }

    #[test]
    fn line_reader_handles_crlf_blanks_and_missing_final_newline() {
        let lines = collect(b"a\r\n\r\nb\nc", 16);
        // The CRLF blank line reaches the decoder as a lone `\r`, which it
        // strips and ignores; the reader itself is byte-preserving.
        assert_eq!(
            lines,
            vec![
                b"a\r".to_vec(),
                b"\r".to_vec(),
                b"b".to_vec(),
                b"c".to_vec()
            ]
        );
        assert_eq!(decode_worker_line(b"\r"), Err(DecodeError::Empty));
        assert_eq!(decode_worker_line(b"  \t "), Err(DecodeError::Empty));
    }

    #[test]
    fn line_reader_discards_entire_oversized_line_and_keeps_next() {
        let mut input = Vec::new();
        input.extend_from_slice(b"ok\n");
        input.extend(std::iter::repeat(b'x').take(40));
        input.extend_from_slice(b"\nnext\n");
        let lines = collect(&input, 16);
        assert_eq!(lines, vec![b"ok".to_vec(), b"next".to_vec()]);
    }

    #[test]
    fn line_reader_handles_chunk_boundaries() {
        struct Chunked<'a>(&'a [u8], usize);
        impl io::Read for Chunked<'_> {
            fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
                if self.0.is_empty() {
                    return Ok(0);
                }
                let n = self.0.len().min(self.1).min(buf.len());
                buf[..n].copy_from_slice(&self.0[..n]);
                self.0 = &self.0[n..];
                Ok(n)
            }
        }
        let reader = io::BufReader::with_capacity(3, Chunked(b"hello\r\nworld\nlast", 2));
        let mut out = Vec::new();
        read_bounded_lines(reader, 64, |l| out.push(l.to_vec())).unwrap();
        assert_eq!(
            out,
            vec![b"hello\r".to_vec(), b"world".to_vec(), b"last".to_vec()]
        );
    }

    #[test]
    fn decode_config_accepts_valid_and_rejects_bad_locale() {
        let ok = json!({
            "type": "config", "revision": 2, "visible": true,
            "visibility": "when-unfocused", "dockEdge": "top",
            "monitorBot": false, "locale": "zh-CN", "extra": 1
        });
        match decode_worker_line(ok.to_string().as_bytes()).unwrap() {
            WorkerMessage::Config { revision, config } => {
                assert_eq!(revision, 2);
                assert!(config.visible);
                assert_eq!(config.visibility, VisibilityMode::WhenUnfocused);
                assert_eq!(config.dock_edge, DockEdge::Top);
                assert!(!config.monitor_bot);
            }
            other => panic!("unexpected {other:?}"),
        }
        let bad = json!({
            "type": "config", "revision": 1, "visible": true,
            "visibility": "always", "dockEdge": "left",
            "monitorBot": true, "locale": "en-US"
        });
        assert_eq!(
            decode_worker_line(bad.to_string().as_bytes()),
            Err(DecodeError::InvalidField("invalid_locale"))
        );
    }

    #[test]
    fn decode_theme_and_shutdown() {
        assert_eq!(
            decode_worker_line(br#"{"type":"theme","mode":"light"}"#).unwrap(),
            WorkerMessage::Theme {
                mode: ThemeMode::Light
            }
        );
        assert_eq!(
            decode_worker_line(br#"{"type":"shutdown"}"#).unwrap(),
            WorkerMessage::Shutdown { reason: None }
        );
        assert_eq!(
            decode_worker_line(br#"{"type":"shutdown","reason":"bye"}"#).unwrap(),
            WorkerMessage::Shutdown {
                reason: Some("bye".to_string())
            }
        );
        assert!(decode_worker_line(br#"{"type":"shutdown","reason":null}"#).is_err());
    }

    #[test]
    fn decode_snapshot_enforces_item_limits() {
        let item = json!({
            "id": "item-1", "kind": "agent", "source": "terminal",
            "state": "working", "unread": false, "title": "任务",
            "startedAt": 1.0, "updatedAt": 2.0, "elapsedMs": 1000.0,
            "subtitle": "sub", "agent": "claude", "workspaceId": "ws1",
            "workspaceName": "工作区", "terminalId": "t1", "tokens": 42,
            "target": {"type": "terminal", "terminalId": "t1", "workspaceId": "ws1"}
        });
        let snap = json!({
            "type": "snapshot", "seq": 3, "generatedAt": 1000.0,
            "counts": {"working":1,"blocked":0,"waiting":0,"done":0,"failed":0,"unreadDone":0,"needsYou":0,"total":1},
            "items": [item]
        });
        let msg = decode_worker_line(snap.to_string().as_bytes()).unwrap();
        let WorkerMessage::Snapshot(s) = msg else {
            panic!("expected snapshot");
        };
        assert_eq!(s.seq, 3);
        assert_eq!(s.items.len(), 1);
        assert_eq!(s.items[0].state, AgentState::Working);
        assert_eq!(
            s.items[0].target.as_ref().unwrap(),
            &JumpTarget::Terminal {
                terminal_id: "t1".into(),
                workspace_id: Some("ws1".into())
            }
        );

        let mut too_many = snap.clone();
        let arr = too_many["items"].as_array().unwrap().clone();
        let mut items = Vec::new();
        for _ in 0..=MAX_SNAPSHOT_ITEMS {
            items.push(arr[0].clone());
        }
        too_many["items"] = Value::Array(items);
        assert_eq!(
            decode_worker_line(too_many.to_string().as_bytes()),
            Err(DecodeError::InvalidField("too_many_items"))
        );
    }

    #[test]
    fn decode_rejects_malformed_input_without_panicking() {
        assert_eq!(decode_worker_line(b"   "), Err(DecodeError::Empty));
        assert_eq!(decode_worker_line(b"{oops"), Err(DecodeError::InvalidJson));
        assert_eq!(decode_worker_line(b"[]"), Err(DecodeError::NotObject));
        assert_eq!(
            decode_worker_line(br#"{"type":"nope"}"#),
            Err(DecodeError::UnknownType)
        );
        assert_eq!(
            decode_worker_line(br#"{"type":"theme","mode":"neon"}"#),
            Err(DecodeError::InvalidField("invalid_theme"))
        );
        assert!(decode_worker_line(br#"{"type":"snapshot","seq":-1}"#).is_err());
    }

    #[test]
    fn ready_message_shape_is_stable() {
        let line = HelperMessage::ready("win32-x64").to_line();
        assert!(line.ends_with('\n'));
        let value: Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(value["type"], "ready");
        assert_eq!(value["protocol"], 1);
        assert_eq!(value["helperVersion"], "0.1.0");
        assert_eq!(value["platform"], "win32-x64");
        assert!(value["capabilities"].as_array().unwrap().len() <= MAX_CAPABILITIES);
        // Field order matches docs/protocol.md (serde_json::Value sorts keys,
        // so assert against the raw serialized line).
        assert!(line.starts_with(
            r#"{"type":"ready","protocol":1,"helperVersion":"0.1.0","platform":"win32-x64","capabilities":["#
        ));
    }

    #[test]
    fn helper_message_shapes_match_protocol() {
        let cases = vec![
            (
                HelperMessage::FocusTerminal {
                    item_id: Some("i1".into()),
                    workspace_id: Some("w1".into()),
                    terminal_id: "t1".into(),
                },
                json!({"type":"focus_terminal","itemId":"i1","workspaceId":"w1","terminalId":"t1"}),
            ),
            (
                HelperMessage::FocusWorkspace {
                    item_id: None,
                    workspace_id: "w1".into(),
                },
                json!({"type":"focus_workspace","workspaceId":"w1"}),
            ),
            (
                HelperMessage::OpenBotChat {
                    item_id: Some("i2".into()),
                    bot: "bot".into(),
                    chat_id: "c1".into(),
                },
                json!({"type":"open_bot_chat","itemId":"i2","bot":"bot","chatId":"c1"}),
            ),
            (
                HelperMessage::DismissDone {
                    item_id: Some("i3".into()),
                    all: None,
                },
                json!({"type":"dismiss_done","itemId":"i3"}),
            ),
            (
                HelperMessage::DismissDone {
                    item_id: None,
                    all: Some(true),
                },
                json!({"type":"dismiss_done","all":true}),
            ),
            (
                HelperMessage::DockMoved {
                    edge: DockEdge::Top,
                    x: Some(10.0),
                    y: None,
                },
                json!({"type":"dock_moved","edge":"top","x":10.0}),
            ),
            (
                HelperMessage::OrcaVisibilityChanged {
                    orca_visible: false,
                    orca_focused: false,
                    island_visible: true,
                    reason: Some("minimize".into()),
                },
                json!({"type":"orca_visibility_changed","orcaVisible":false,"orcaFocused":false,"islandVisible":true,"reason":"minimize"}),
            ),
            (
                HelperMessage::error("webview_failed", "boom", false),
                json!({"type":"error","code":"webview_failed","message":"boom","fatal":false}),
            ),
        ];
        for (msg, expected) in cases {
            let line = msg.to_line();
            assert_eq!(line.matches('\n').count(), 1);
            let parsed: Value = serde_json::from_str(line.trim_end()).unwrap();
            assert_eq!(parsed, expected);
        }
        let vis = VisibilityMode::WhenMinimized.as_str();
        assert_eq!(vis, "when-minimized");
        let _ = MAX_VERSION_CHARS;
        let _ = parse_optional_number;
    }
}
