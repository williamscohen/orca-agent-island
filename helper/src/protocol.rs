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
pub const MAX_AVATAR_KEY_CHARS: usize = 128;
pub const MAX_AVATAR_EMOJI_CHARS: usize = 16;
pub const MAX_AVATAR_DATA_URI_BYTES: usize = 220 * 1024;
pub const MIN_SCALE: f64 = 0.6;
pub const DEFAULT_SCALE: f64 = 0.8;
pub const MAX_SCALE: f64 = 1.3;
pub const MAX_POSITION_COORD: f64 = 100000.0;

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
    Bottom,
}

impl DockEdge {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "left" => Some(Self::Left),
            "right" => Some(Self::Right),
            "top" => Some(Self::Top),
            "bottom" => Some(Self::Bottom),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Right => "right",
            Self::Top => "top",
            Self::Bottom => "bottom",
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

/// UI language shared with the panel/status bar/notifications. Missing or
/// unknown values safely fall back to Simplified Chinese (`zh-CN`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UiLanguage {
    En,
    ZhCn,
    Ko,
    Ja,
}

impl UiLanguage {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "en" => Some(Self::En),
            "zh-CN" => Some(Self::ZhCn),
            "ko" => Some(Self::Ko),
            "ja" => Some(Self::Ja),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::En => "en",
            Self::ZhCn => "zh-CN",
            Self::Ko => "ko",
            Self::Ja => "ja",
        }
    }
}

impl Default for UiLanguage {
    fn default() -> Self {
        Self::ZhCn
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
        #[serde(rename = "chatId", skip_serializing_if = "Option::is_none")]
        chat_id: Option<String>,
        /// Remote server selector; forwarded to the WebView snapshot payload so
        /// the UI placeholder picks the same server key as the console panel.
        #[serde(rename = "environment", skip_serializing_if = "Option::is_none")]
        environment: Option<String>,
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
    #[serde(rename = "avatarKey", skip_serializing_if = "Option::is_none")]
    pub avatar_key: Option<String>,
    #[serde(rename = "avatarBg", skip_serializing_if = "Option::is_none")]
    pub avatar_bg: Option<String>,
    #[serde(rename = "avatarEmoji", skip_serializing_if = "Option::is_none")]
    pub avatar_emoji: Option<String>,
    /// Remote server display name for paired Remote Orca Server Bot rows
    /// (Issue #46: server-colour placeholder identity).
    #[serde(rename = "hostLabel", skip_serializing_if = "Option::is_none")]
    pub host_label: Option<String>,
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

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CustomPosition {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub visible: bool,
    pub visibility: VisibilityMode,
    pub dock_edge: DockEdge,
    pub monitor_bot: bool,
    pub position: Option<CustomPosition>,
    pub scale: f64,
    /// Optional UI language (`en` / `zh-CN` / `ko` / `ja`), validated at decode
    /// time; `None` keeps the historical zh-CN behaviour.
    pub language: Option<String>,
}

impl Config {
    /// Resolved UI language; missing or unknown values fall back to zh-CN.
    pub fn ui_language(&self) -> UiLanguage {
        self.language
            .as_deref()
            .and_then(UiLanguage::parse)
            .unwrap_or(UiLanguage::ZhCn)
    }
}

impl Default for Config {
    fn default() -> Self {
        Self {
            visible: false,
            visibility: VisibilityMode::WhenMinimized,
            dock_edge: DockEdge::Right,
            monitor_bot: true,
            position: None,
            scale: DEFAULT_SCALE,
            language: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum WorkerMessage {
    Snapshot(Snapshot),
    Config { revision: u64, config: Config },
    Avatar { key: String, data_uri: String },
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
        #[serde(rename = "chatId", skip_serializing_if = "Option::is_none")]
        chat_id: Option<String>,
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

pub fn is_avatar_key(s: &str) -> bool {
    let len = js_len(s);
    len >= 1
        && len <= MAX_AVATAR_KEY_CHARS
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'.' | b'_' | b'-'))
}

fn is_avatar_bg(s: &str) -> bool {
    let bytes = s.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

fn is_avatar_emoji(s: &str) -> bool {
    js_len(s) <= MAX_AVATAR_EMOJI_CHARS
        && !s.chars().any(|c| (c as u32) < 0x20 || (c as u32) == 0x7f)
}

pub fn is_avatar_data_uri(s: &str) -> bool {
    if s.len() > MAX_AVATAR_DATA_URI_BYTES {
        return false;
    }
    let Some(rest) = s
        .strip_prefix("data:image/png;base64,")
        .or_else(|| s.strip_prefix("data:image/webp;base64,"))
    else {
        return false;
    };
    !rest.is_empty()
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
}

fn parse_optional_avatar_text(
    map: &Map<String, Value>,
    key: &str,
    pred: fn(&str) -> bool,
) -> Option<Option<String>> {
    match map.get(key) {
        None => Some(None),
        Some(v) => {
            let s = v.as_str()?;
            if pred(s) {
                Some(Some(s.to_string()))
            } else {
                None
            }
        }
    }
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

/// Rejects ASCII/C0-C1 control characters (newlines, NUL, DEL, ...) in jump
/// target identifiers so they cannot smuggle extra fields into logs or CLI
/// arguments. Mirrors the TypeScript `hasControlChars` guard in `src/protocol.ts`.
fn has_control_chars(s: &str) -> bool {
    s.chars().any(char::is_control)
}

fn parse_target(v: &Value) -> Option<JumpTarget> {
    let map = v.as_object()?;
    let kind = map.get("type")?.as_str()?;
    match kind {
        "terminal" => {
            let terminal_id = parse_text(map.get("terminalId")?, MAX_ID_CHARS)?;
            if terminal_id.is_empty() || has_control_chars(&terminal_id) {
                return None;
            }
            let workspace_id = match map.get("workspaceId") {
                None => None,
                Some(v) => {
                    let s = parse_text(v, MAX_ID_CHARS)?;
                    if s.is_empty() || has_control_chars(&s) {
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
            if workspace_id.is_empty() || has_control_chars(&workspace_id) {
                None
            } else {
                Some(JumpTarget::Workspace { workspace_id })
            }
        }
        "bot_chat" => {
            let bot = parse_text(map.get("bot")?, MAX_NAME_CHARS)?;
            if bot.trim().is_empty() || has_control_chars(&bot) {
                return None;
            }
            let environment = match map.get("environment") {
                None => None,
                Some(v) => {
                    let s = parse_text(v, MAX_ID_CHARS)?;
                    if s.trim().is_empty() || s.trim().starts_with('-') || has_control_chars(&s) {
                        return None;
                    }
                    Some(s)
                }
            };
            let chat_id = match map.get("chatId") {
                None => None,
                Some(v) => {
                    let s = parse_text(v, MAX_ID_CHARS)?;
                    if s.trim().is_empty() || s.trim().starts_with('-') || has_control_chars(&s) {
                        return None;
                    }
                    Some(s)
                }
            };
            // Remote bot_chat targets may omit chatId; local ones must keep it.
            if chat_id.is_none() && environment.is_none() {
                return None;
            }
            Some(JumpTarget::BotChat {
                bot,
                chat_id,
                environment,
            })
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
    let avatar_key = parse_optional_avatar_text(map, "avatarKey", is_avatar_key)?;
    let avatar_bg = parse_optional_avatar_text(map, "avatarBg", is_avatar_bg)?;
    let avatar_emoji = parse_optional_avatar_text(map, "avatarEmoji", is_avatar_emoji)?;
    let host_label = opt_text("hostLabel", MAX_NAME_CHARS)?;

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
        avatar_key,
        avatar_bg,
        avatar_emoji,
        host_label,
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
    // `language` is optional for backward compatibility with older workers;
    // absent or invalid values become `None` and resolve to zh-CN.
    let language = match map.get("language") {
        Some(Value::String(s)) => UiLanguage::parse(s).map(|lang| lang.as_str().to_string()),
        _ => None,
    };
    let position = parse_config_position(map)?;
    let scale = parse_config_scale(map)?;
    Ok((
        revision,
        Config {
            visible,
            visibility,
            dock_edge,
            monitor_bot,
            position,
            scale,
            language,
        },
    ))
}

fn parse_config_position(map: &Map<String, Value>) -> Result<Option<CustomPosition>, DecodeError> {
    match map.get("position") {
        None => Ok(None),
        Some(Value::Null) => Ok(None),
        Some(v) => {
            let object = v
                .as_object()
                .ok_or(DecodeError::InvalidField("invalid_position"))?;
            let x = object
                .get("x")
                .and_then(parse_number)
                .filter(|n| *n >= -MAX_POSITION_COORD && *n <= MAX_POSITION_COORD)
                .ok_or(DecodeError::InvalidField("invalid_position"))?;
            let y = object
                .get("y")
                .and_then(parse_number)
                .filter(|n| *n >= -MAX_POSITION_COORD && *n <= MAX_POSITION_COORD)
                .ok_or(DecodeError::InvalidField("invalid_position"))?;
            Ok(Some(CustomPosition { x, y }))
        }
    }
}

fn parse_config_scale(map: &Map<String, Value>) -> Result<f64, DecodeError> {
    match map.get("scale") {
        None => Ok(DEFAULT_SCALE),
        Some(v) => parse_number(v)
            .filter(|n| *n >= MIN_SCALE && *n <= MAX_SCALE)
            .ok_or(DecodeError::InvalidField("invalid_scale")),
    }
}

fn parse_avatar(map: &Map<String, Value>) -> Result<WorkerMessage, DecodeError> {
    let key = map
        .get("key")
        .and_then(Value::as_str)
        .filter(|s| is_avatar_key(s))
        .ok_or(DecodeError::InvalidField("invalid_avatar_key"))?;
    let data_uri = map
        .get("dataUri")
        .and_then(Value::as_str)
        .filter(|s| is_avatar_data_uri(s))
        .ok_or(DecodeError::InvalidField("invalid_avatar_data_uri"))?;
    Ok(WorkerMessage::Avatar {
        key: key.to_string(),
        data_uri: data_uri.to_string(),
    })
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
        "avatar" => parse_avatar(map),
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
    fn decode_config_language_is_optional_and_falls_back_to_zh_cn() {
        let base = json!({
            "type": "config", "revision": 4, "visible": true,
            "visibility": "always", "dockEdge": "right",
            "monitorBot": true, "locale": "zh-CN"
        });
        // Missing language (old worker) keeps the historical zh-CN behaviour.
        match decode_worker_line(base.to_string().as_bytes()).unwrap() {
            WorkerMessage::Config { config, .. } => {
                assert_eq!(config.language, None);
                assert_eq!(config.ui_language(), UiLanguage::ZhCn);
            }
            other => panic!("unexpected {other:?}"),
        }
        for (raw, expected) in [
            ("en", UiLanguage::En),
            ("zh-CN", UiLanguage::ZhCn),
            ("ko", UiLanguage::Ko),
            ("ja", UiLanguage::Ja),
        ] {
            let mut msg = base.clone();
            msg["language"] = json!(raw);
            match decode_worker_line(msg.to_string().as_bytes()).unwrap() {
                WorkerMessage::Config { config, .. } => {
                    assert_eq!(config.language.as_deref(), Some(raw));
                    assert_eq!(config.ui_language(), expected);
                }
                other => panic!("unexpected {other:?}"),
            }
        }
        // Unknown, wrong-typed and null language values safely fall back.
        for bad in [
            json!("fr"),
            json!("en-US"),
            json!("ZH-CN"),
            json!(42),
            json!(null),
        ] {
            let mut msg = base.clone();
            msg["language"] = bad.clone();
            match decode_worker_line(msg.to_string().as_bytes()).unwrap() {
                WorkerMessage::Config { config, .. } => {
                    assert_eq!(config.language, None, "language {bad}");
                    assert_eq!(config.ui_language(), UiLanguage::ZhCn, "language {bad}");
                }
                other => panic!("unexpected {other:?}"),
            }
        }
        // The accepted `language` field must not weaken `locale` validation.
        let mut bad_locale = base.clone();
        bad_locale["locale"] = json!("en-US");
        bad_locale["language"] = json!("en");
        assert_eq!(
            decode_worker_line(bad_locale.to_string().as_bytes()),
            Err(DecodeError::InvalidField("invalid_locale"))
        );
    }

    #[test]
    fn dock_edge_bottom_round_trips_and_is_horizontal() {
        assert_eq!(DockEdge::parse("bottom"), Some(DockEdge::Bottom));
        assert_eq!(DockEdge::Bottom.as_str(), "bottom");
        assert!(!DockEdge::Bottom.is_vertical());
        for edge in [
            DockEdge::Left,
            DockEdge::Right,
            DockEdge::Top,
            DockEdge::Bottom,
        ] {
            assert_eq!(DockEdge::parse(edge.as_str()), Some(edge));
        }
        assert_eq!(DockEdge::parse("middle"), None);
        let bottom = json!({
            "type": "config", "revision": 3, "visible": true,
            "visibility": "when-minimized", "dockEdge": "bottom",
            "monitorBot": true, "locale": "zh-CN"
        });
        match decode_worker_line(bottom.to_string().as_bytes()).unwrap() {
            WorkerMessage::Config { revision, config } => {
                assert_eq!(revision, 3);
                assert_eq!(config.dock_edge, DockEdge::Bottom);
                assert!(!config.dock_edge.is_vertical());
            }
            other => panic!("unexpected {other:?}"),
        }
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
        assert_eq!(value["helperVersion"], "0.2.4");
        assert_eq!(value["platform"], "win32-x64");
        assert!(value["capabilities"].as_array().unwrap().len() <= MAX_CAPABILITIES);
        // Field order matches docs/protocol.md (serde_json::Value sorts keys,
        // so assert against the raw serialized line).
        assert!(line.starts_with(
            r#"{"type":"ready","protocol":1,"helperVersion":"0.2.4","platform":"win32-x64","capabilities":["#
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
                    chat_id: Some("c1".into()),
                },
                json!({"type":"open_bot_chat","itemId":"i2","bot":"bot","chatId":"c1"}),
            ),
            (
                HelperMessage::OpenBotChat {
                    item_id: Some("i2b".into()),
                    bot: "RemoteAlpha".into(),
                    chat_id: None,
                },
                json!({"type":"open_bot_chat","itemId":"i2b","bot":"RemoteAlpha"}),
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

    #[test]
    fn decode_config_position_and_scale_strictly() {
        let base = json!({
            "type": "config", "revision": 7, "visible": true,
            "visibility": "always", "dockEdge": "left", "monitorBot": true,
            "locale": "zh-CN", "position": {"x": -1200.5, "y": 340.25}, "scale": 1.15
        });
        match decode_worker_line(base.to_string().as_bytes()).unwrap() {
            WorkerMessage::Config { revision, config } => {
                assert_eq!(revision, 7);
                assert_eq!(
                    config.position,
                    Some(CustomPosition {
                        x: -1200.5,
                        y: 340.25
                    })
                );
                assert!((config.scale - 1.15).abs() < 1e-9);
            }
            other => panic!("unexpected {other:?}"),
        }
        // Absent or null position means edge-centered; absent scale is 0.8.
        let mut defaults = base.clone();
        defaults.as_object_mut().unwrap().remove("position");
        defaults.as_object_mut().unwrap().remove("scale");
        match decode_worker_line(defaults.to_string().as_bytes()).unwrap() {
            WorkerMessage::Config { config, .. } => {
                assert_eq!(config.position, None);
                assert!((config.scale - 0.8).abs() < 1e-9);
            }
            other => panic!("unexpected {other:?}"),
        }
        for pos in [
            json!(null),
            json!({"x": 1.0, "y": 2.0}),
            json!({"x": -100000.0, "y": 100000.0}),
        ] {
            let mut ok = base.clone();
            ok["position"] = pos.clone();
            let decoded = decode_worker_line(ok.to_string().as_bytes()).unwrap();
            match decoded {
                WorkerMessage::Config { config, .. } => {
                    assert_eq!(config.position.is_some(), !pos.is_null());
                }
                other => panic!("unexpected {other:?}"),
            }
        }
        for bad in [
            json!("400,300"),
            json!([400.0, 300.0]),
            json!({"x": 400.0}),
            json!({"x": "400", "y": 300.0}),
            json!({"x": null, "y": 300.0}),
            json!({"x": 100001.0, "y": 0.0}),
            json!({"x": 0.0, "y": -100001.0}),
        ] {
            let mut msg = base.clone();
            msg["position"] = bad.clone();
            assert_eq!(
                decode_worker_line(msg.to_string().as_bytes()),
                Err(DecodeError::InvalidField("invalid_position")),
                "position {bad}"
            );
        }
        for bad in [
            json!(null),
            json!("0.8"),
            json!(0.59),
            json!(1.31),
            json!(true),
            json!([0.8]),
        ] {
            let mut msg = base.clone();
            msg["scale"] = bad.clone();
            assert_eq!(
                decode_worker_line(msg.to_string().as_bytes()),
                Err(DecodeError::InvalidField("invalid_scale")),
                "scale {bad}"
            );
        }
        for edge in [0.6, 0.8, 1.0, 1.3] {
            let mut msg = base.clone();
            msg["scale"] = json!(edge);
            match decode_worker_line(msg.to_string().as_bytes()).unwrap() {
                WorkerMessage::Config { config, .. } => assert!((config.scale - edge).abs() < 1e-9),
                other => panic!("unexpected {other:?}"),
            }
        }
    }

    #[test]
    fn decode_avatar_accepts_png_and_webp_and_rejects_invalid_schema() {
        for uri in [
            "data:image/png;base64,iVBORw0KGgo=",
            "data:image/webp;base64,UklGRgAAAABXRUJQ",
        ] {
            let msg = json!({"type": "avatar", "key": "mascot:A1", "dataUri": uri});
            assert_eq!(
                decode_worker_line(msg.to_string().as_bytes()).unwrap(),
                WorkerMessage::Avatar {
                    key: "mascot:A1".into(),
                    data_uri: uri.into()
                }
            );
        }
        let good_uri = "data:image/png;base64,AAAA";
        let bad_keys = [
            String::new(),
            "bad key".into(),
            "mascot:A1\n".into(),
            "a".repeat(MAX_AVATAR_KEY_CHARS + 1),
            "mascot:A1/../x".into(),
        ];
        for key in bad_keys {
            let msg = json!({"type": "avatar", "key": key, "dataUri": good_uri});
            assert_eq!(
                decode_worker_line(msg.to_string().as_bytes()),
                Err(DecodeError::InvalidField("invalid_avatar_key")),
                "key {key:?}"
            );
        }
        let bad_uris = [
            String::new(),
            "https://example.com/a.png".into(),
            "data:image/svg+xml;base64,PHN2Zz4=".into(),
            "data:image/png;base64,".into(),
            "data:image/jpeg;base64,AAAA".into(),
            "data:image/png;base64,AAA A".into(),
            "data:image/png;base64,AAA\n".into(),
            "data:text/html;base64,AAAA".into(),
            format!(
                "data:image/png;base64,{}",
                "A".repeat(MAX_AVATAR_DATA_URI_BYTES)
            ),
        ];
        for uri in bad_uris {
            let msg = json!({"type": "avatar", "key": "mascot:A1", "dataUri": uri});
            let result = decode_worker_line(msg.to_string().as_bytes());
            assert_eq!(
                result,
                Err(DecodeError::InvalidField("invalid_avatar_data_uri")),
                "uri len {}",
                uri.len()
            );
        }
        assert_eq!(
            decode_worker_line(br#"{"type":"avatar","key":"mascot:A1"}"#),
            Err(DecodeError::InvalidField("invalid_avatar_data_uri"))
        );
    }

    #[test]
    fn decode_snapshot_item_avatar_fields_shape_and_validation() {
        let mut item = json!({
            "id": "item-1", "kind": "bot", "source": "bot_item",
            "state": "done", "unread": true, "title": "任务",
            "startedAt": 1.0, "updatedAt": 2.0, "elapsedMs": 1000.0,
            "avatarKey": "mascot:A1", "avatarBg": "#123abc", "avatarEmoji": "🤖"
        });
        let snap = json!({
            "type": "snapshot", "seq": 1, "generatedAt": 1000.0,
            "counts": {"working":0,"blocked":0,"waiting":0,"done":1,"failed":0,"unreadDone":1,"needsYou":0,"total":1},
            "items": [item]
        });
        match decode_worker_line(snap.to_string().as_bytes()).unwrap() {
            WorkerMessage::Snapshot(s) => {
                let parsed = &s.items[0];
                assert_eq!(parsed.avatar_key.as_deref(), Some("mascot:A1"));
                assert_eq!(parsed.avatar_bg.as_deref(), Some("#123abc"));
                assert_eq!(parsed.avatar_emoji.as_deref(), Some("🤖"));
                let encoded = serde_json::to_value(parsed).unwrap();
                assert_eq!(encoded["avatarKey"], "mascot:A1");
                assert_eq!(encoded["avatarBg"], "#123abc");
                assert_eq!(encoded["avatarEmoji"], "🤖");
            }
            other => panic!("unexpected {other:?}"),
        }
        for (field, bad) in [
            ("avatarKey", json!("bad key")),
            ("avatarBg", json!("red")),
            ("avatarBg", json!("#12345")),
            ("avatarEmoji", json!("12345678901234567")),
            ("avatarEmoji", json!("bad\nemoji")),
            ("avatarKey", json!(null)),
            ("avatarBg", json!(123)),
        ] {
            item[field] = bad;
            let bad_snap = json!({
                "type": "snapshot", "seq": 1, "generatedAt": 1000.0,
                "counts": {"working":0,"blocked":0,"waiting":0,"done":1,"failed":0,"unreadDone":1,"needsYou":0,"total":1},
                "items": [item]
            });
            assert!(
                decode_worker_line(bad_snap.to_string().as_bytes()).is_err(),
                "{field} should reject"
            );
            item[field] = match field {
                "avatarKey" => json!("mascot:A1"),
                "avatarBg" => json!("#123abc"),
                _ => json!("🤖"),
            };
        }
    }

    #[test]
    fn decode_snapshot_accepts_chatless_remote_bot_chat_target() {
        let counts = json!({"working":1,"blocked":0,"waiting":0,"done":0,"failed":0,"unreadDone":0,"needsYou":0,"total":1});
        let frame = |target: Value| {
            json!({
                "type": "snapshot", "seq": 4, "generatedAt": 1000.0,
                "counts": counts.clone(),
                "items": [{
                    "id": "remote:agent:remote-a:pane-bot",
                    "kind": "bot", "source": "terminal",
                    "state": "working", "unread": false,
                    "title": "RemoteAlpha",
                    "startedAt": 1.0, "updatedAt": 2.0, "elapsedMs": 0.0,
                    "botName": "RemoteAlpha",
                    "target": target
                }]
            })
        };
        let remote_no_chat = frame(json!({
            "type": "bot_chat",
            "bot": "RemoteAlpha",
            "environment": "remote-a",
            "botId": "bot-1",
            "environmentId": "env-a",
            "workspaceId": "wt-1"
        }));
        match decode_worker_line(remote_no_chat.to_string().as_bytes()).unwrap() {
            WorkerMessage::Snapshot(snapshot) => {
                assert_eq!(
                    snapshot.items[0].target,
                    Some(JumpTarget::BotChat {
                        bot: "RemoteAlpha".into(),
                        chat_id: None,
                        environment: Some("remote-a".into())
                    })
                );
            }
            other => panic!("unexpected {other:?}"),
        }

        let remote_with_chat = frame(json!({
            "type": "bot_chat", "bot": "RemoteAlpha",
            "chatId": "chat-1", "environment": "remote-a"
        }));
        match decode_worker_line(remote_with_chat.to_string().as_bytes()).unwrap() {
            WorkerMessage::Snapshot(snapshot) => {
                assert_eq!(
                    snapshot.items[0].target,
                    Some(JumpTarget::BotChat {
                        bot: "RemoteAlpha".into(),
                        chat_id: Some("chat-1".into()),
                        environment: Some("remote-a".into())
                    })
                );
            }
            other => panic!("unexpected {other:?}"),
        }

        let local_with_chat =
            frame(json!({"type": "bot_chat", "bot": "LocalBot", "chatId": "chat-1"}));
        assert!(decode_worker_line(local_with_chat.to_string().as_bytes()).is_ok());

        for bad in [
            json!({"type": "bot_chat", "bot": "LocalBot"}),
            json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": ""}),
            json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": "   "}),
            json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": 42}),
            json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": "-flag"}),
            json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": "remote-a", "chatId": ""}),
            json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": "remote-a", "chatId": "-flag"}),
            json!({"type": "bot_chat", "bot": "", "environment": "remote-a"}),
            json!({"type": "bot_chat", "bot": "   ", "environment": "remote-a"}),
            json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": "x".repeat(MAX_ID_CHARS + 1)}),
        ] {
            assert_eq!(
                decode_worker_line(frame(bad.clone()).to_string().as_bytes()),
                Err(DecodeError::InvalidField("invalid_item")),
                "target {bad}"
            );
        }
    }

    #[test]
    fn decode_snapshot_rejects_control_chars_in_target_ids() {
        let counts = json!({"working":1,"blocked":0,"waiting":0,"done":0,"failed":0,"unreadDone":0,"needsYou":0,"total":1});
        let frame = |target: Value| {
            json!({
                "type": "snapshot", "seq": 5, "generatedAt": 1000.0,
                "counts": counts.clone(),
                "items": [{
                    "id": "control-target",
                    "kind": "bot", "source": "terminal",
                    "state": "working", "unread": false,
                    "title": "ControlTarget",
                    "startedAt": 1.0, "updatedAt": 2.0, "elapsedMs": 0.0,
                    "botName": "ControlTarget",
                    "target": target
                }]
            })
        };
        // Normal targets with spaces, dots, dashes and digits still decode.
        for good in [
            json!({"type": "terminal", "terminalId": "t1", "workspaceId": "ws-1"}),
            json!({"type": "workspace", "workspaceId": "space.1"}),
            json!({"type": "bot_chat", "bot": "Remote Alpha", "environment": "remote-a", "chatId": "chat-1"}),
            json!({"type": "bot_chat", "bot": "LocalBot", "chatId": "chat:42"}),
        ] {
            assert!(
                decode_worker_line(frame(good.clone()).to_string().as_bytes()).is_ok(),
                "normal target should decode: {good}"
            );
        }
        let controls = [
            "\u{0000}", "\n", "\r", "\t", "\u{001f}", "\u{007f}", "\u{0085}",
        ];
        for control in controls {
            for bad in [
                json!({"type": "terminal", "terminalId": format!("t{control}1")}),
                json!({"type": "terminal", "terminalId": "t1", "workspaceId": format!("ws{control}1")}),
                json!({"type": "workspace", "workspaceId": format!("ws{control}1")}),
                json!({"type": "bot_chat", "bot": format!("Bot{control}Name"), "chatId": "chat-1"}),
                json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": format!("env{control}1")}),
                json!({"type": "bot_chat", "bot": "RemoteAlpha", "environment": "remote-a", "chatId": format!("chat{control}1")}),
            ] {
                assert_eq!(
                    decode_worker_line(frame(bad.clone()).to_string().as_bytes()),
                    Err(DecodeError::InvalidField("invalid_item")),
                    "target with control char must reject: {bad:?}"
                );
            }
        }
    }

    #[test]
    fn decode_snapshot_parses_optional_host_label_for_remote_bot_placeholders() {
        let line = r#"{"type":"snapshot","seq":1,"generatedAt":1.0,"counts":{"working":1,"blocked":0,"waiting":0,"done":0,"failed":0,"unreadDone":0,"needsYou":0,"total":1},"items":[{"id":"bot:item:server-a:RemoteAlpha:1","kind":"bot","source":"bot_item","state":"working","unread":false,"title":"Task","startedAt":1.0,"updatedAt":2.0,"elapsedMs":0.0,"hostLabel":"server-a"}]}"#;
        let decoded = decode_worker_line(line.as_bytes()).expect("valid snapshot");
        let WorkerMessage::Snapshot(snapshot) = decoded else {
            panic!("expected snapshot");
        };
        assert_eq!(snapshot.items[0].host_label.as_deref(), Some("server-a"));
        let encoded = serde_json::to_value(&snapshot.items[0]).unwrap();
        assert_eq!(encoded["hostLabel"], "server-a");
        // Malformed and overlong hostLabel are rejected as invalid optional text fields.
        let bad = line.replace(r#""hostLabel":"server-a""#, r#""hostLabel":42"#);
        assert!(decode_worker_line(bad.as_bytes()).is_err());
        let overlong = line.replace(
            r#""hostLabel":"server-a""#,
            &format!(r#""hostLabel":"{}""#, "x".repeat(MAX_NAME_CHARS + 1)),
        );
        assert_eq!(
            decode_worker_line(overlong.as_bytes()),
            Err(DecodeError::InvalidField("invalid_item"))
        );
    }
}
