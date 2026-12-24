//! Core library for the Agent Island native helper.
//!
//! Pure modules (`protocol`, `state`, `visibility`, `layout`, `ipc`, `engine`,
//! `ui`, `orca`, `drag`) are platform-independent and unit tested on every OS.
//! The `platform`
//! module provides the Windows/macOS window backends and a headless stub on
//! other targets.

pub mod drag;
pub mod engine;
pub mod ipc;
pub mod layout;
pub mod orca;
pub mod platform;
pub mod protocol;
pub mod state;
pub mod ui;
pub mod visibility;
