//! Platform entry points. Windows and macOS get native transparent windows
//! with embedded WebViews; other targets compile a headless stdin/stdout stub
//! so the protocol core can be tested on Linux CI without GTK/WebKit.

use crate::protocol::WorkerMessage;

#[cfg(target_os = "windows")]
pub mod win;

#[cfg(target_os = "macos")]
pub mod mac;

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod stub;

/// Events delivered to the main-thread event loop from worker/IPC/poller
/// threads or native hooks.
#[derive(Debug, Clone)]
pub enum UserEvent {
    Worker(WorkerMessage),
    StdinEof,
    Ipc(String),
    PollOrca,
    Tick,
    HoverPoll,
    ScreenChanged,
    WebViewFailed(String),
}

pub fn platform_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "win32-x64"
    } else if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "darwin-arm64"
        } else {
            "darwin-x64"
        }
    } else {
        // Headless stub used only on unsupported targets (CI tests).
        "win32-x64"
    }
}

pub fn run() -> ! {
    #[cfg(target_os = "windows")]
    {
        win::run()
    }
    #[cfg(target_os = "macos")]
    {
        mac::run()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        stub::run()
    }
}
