//! Pure Orca process/window classification shared by the native backends.
//!
//! Platform bindings gather raw observations (NSWorkspace/CoreGraphics on
//! macOS, Win32 on Windows); this module applies strict identity rules and
//! aggregates multiple windows and app instances. It has no platform imports,
//! so its tests run on every CI target.

/// Name/bundle identity of this helper, which must never be mistaken for Orca.
pub const HELPER_IDENTITY: &str = "orca-agent-island-helper";
/// Windows helper executable name (matched against the image basename).
pub const WIN_HELPER_IMAGE: &str = "orca-agent-island-helper.exe";

// ---------------------------------------------------------------------------
// macOS
// ---------------------------------------------------------------------------

/// Snapshot of an `NSRunningApplication`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MacRunningApp {
    pub pid: i32,
    pub bundle_id: Option<String>,
    pub localized_name: Option<String>,
}

/// One entry returned by `CGWindowListCopyWindowInfo(...OnScreenOnly...)`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MacWindow {
    pub owner_pid: i32,
    pub layer: i32,
    pub onscreen: bool,
}

pub fn mac_is_helper_identity(bundle_id: Option<&str>, localized_name: Option<&str>) -> bool {
    let matches = |value: &str| value.trim().eq_ignore_ascii_case(HELPER_IDENTITY);
    bundle_id.map(matches).unwrap_or(false) || localized_name.map(matches).unwrap_or(false)
}

pub fn mac_is_orca_bundle_id(bundle_id: Option<&str>) -> bool {
    let Some(id) = bundle_id else {
        return false;
    };
    let id = id.trim();
    id.eq_ignore_ascii_case("com.stablyai.orca")
        || id.eq_ignore_ascii_case("com.stablyai.orca.dev")
        || id.eq_ignore_ascii_case("com.stablyai.orca.local")
}

pub fn mac_is_orca_name(name: Option<&str>) -> bool {
    let Some(name) = name else {
        return false;
    };
    let name = name.trim();
    // Exact production name, or a development channel such as "Orca DEV".
    name == "Orca" || name.starts_with("Orca DEV")
}

pub fn mac_is_orca_app(app: &MacRunningApp, self_pid: i32) -> bool {
    if app.pid <= 0 || app.pid == self_pid {
        return false;
    }
    if mac_is_helper_identity(app.bundle_id.as_deref(), app.localized_name.as_deref()) {
        return false;
    }
    mac_is_orca_bundle_id(app.bundle_id.as_deref())
        || mac_is_orca_name(app.localized_name.as_deref())
}

/// Returns `(orca_visible, orca_focused)` for macOS.
///
/// `orca_visible` requires an onscreen, regular (`layer == 0`) window owned by
/// a matched Orca process. That covers both `Cmd+H` (application hidden) and
/// `Cmd+M` (windows minimized): neither leaves an on-screen window in the
/// CoreGraphics on-screen list. `orca_focused` is true only when the frontmost
/// application is Orca and is not this helper.
pub fn aggregate_macos_orca(
    running: &[MacRunningApp],
    windows: &[MacWindow],
    frontmost: Option<&MacRunningApp>,
    self_pid: i32,
) -> (bool, bool) {
    let orca_pids: Vec<i32> = running
        .iter()
        .filter(|app| mac_is_orca_app(app, self_pid))
        .map(|app| app.pid)
        .collect();
    let visible = windows.iter().any(|window| {
        window.onscreen && window.layer == 0 && orca_pids.contains(&window.owner_pid)
    });
    let focused = frontmost
        .map(|app| mac_is_orca_app(app, self_pid))
        .unwrap_or(false);
    (visible, focused)
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

/// One top-level window observed on Windows. `ownerless` mirrors
/// `GetWindow(hwnd, GW_OWNER) == NULL`; owned dialogs are not aggregated as
/// top-level Orca windows (focus still follows them through their process).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WinWindow {
    pub hwnd: usize,
    pub pid: u32,
    pub process_name: String,
    pub title: String,
    pub visible: bool,
    pub iconic: bool,
    pub ownerless: bool,
}

/// Foreground window observation used for `orca_focused`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WinForeground {
    pub hwnd: usize,
    pub pid: u32,
    pub process_name: String,
    pub title: String,
    pub root_pid: Option<u32>,
}

pub fn win_image_basename(process_name: &str) -> &str {
    let trimmed = process_name.trim();
    trimmed.rsplit(['\\', '/']).next().unwrap_or(trimmed)
}

pub fn win_is_orca_process_name(process_name: &str) -> bool {
    win_image_basename(process_name).eq_ignore_ascii_case("Orca.exe")
}

pub fn win_is_electron_process_name(process_name: &str) -> bool {
    win_image_basename(process_name).eq_ignore_ascii_case("electron.exe")
}

pub fn win_is_helper_process_name(process_name: &str) -> bool {
    win_image_basename(process_name).eq_ignore_ascii_case(WIN_HELPER_IMAGE)
}

/// Development builds run as `electron.exe`; only strict Orca titles match:
/// exactly `"Orca"`, a `" — Orca"` / `" - Orca"` suffix, or an `"Orca DEV..."`
/// prefix. Arbitrary titles mentioning "orca" (browser tabs, IDEs, Explorer
/// folders) never match.
pub fn win_is_orca_dev_title(title: &str) -> bool {
    title == "Orca"
        || title.ends_with(" \u{2014} Orca")
        || title.ends_with(" - Orca")
        || title.starts_with("Orca DEV")
}

pub fn win_window_matches_orca(pid: u32, process_name: &str, title: &str, self_pid: u32) -> bool {
    if pid == 0 || pid == self_pid || win_is_helper_process_name(process_name) {
        return false;
    }
    if win_is_orca_process_name(process_name) {
        return true;
    }
    if win_is_electron_process_name(process_name) {
        return win_is_orca_dev_title(title);
    }
    false
}

/// Aggregates every matched top-level ownerless window.
///
/// `orca_visible` is true when any matched window is visible and not
/// minimized/iconic. `orca_focused` is true when the foreground window belongs
/// to a matched Orca window/process (directly, via its PID, or via its root
/// ancestor PID for owned popups).
pub fn aggregate_windows_orca(
    windows: &[WinWindow],
    foreground: Option<&WinForeground>,
    self_pid: u32,
) -> (bool, bool) {
    let matched: Vec<&WinWindow> = windows
        .iter()
        .filter(|window| {
            window.ownerless
                && win_window_matches_orca(
                    window.pid,
                    &window.process_name,
                    &window.title,
                    self_pid,
                )
        })
        .collect();
    let visible = matched
        .iter()
        .any(|window| window.visible && !window.iconic);
    let matched_hwnds: Vec<usize> = matched.iter().map(|window| window.hwnd).collect();
    let matched_pids: Vec<u32> = matched.iter().map(|window| window.pid).collect();
    let focused = foreground
        .map(|fg| {
            matched_hwnds.contains(&fg.hwnd)
                || matched_pids.contains(&fg.pid)
                || fg
                    .root_pid
                    .map(|pid| matched_pids.contains(&pid))
                    .unwrap_or(false)
                || win_window_matches_orca(fg.pid, &fg.process_name, &fg.title, self_pid)
        })
        .unwrap_or(false);
    (visible, focused)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(pid: i32, bundle_id: Option<&str>, name: Option<&str>) -> MacRunningApp {
        MacRunningApp {
            pid,
            bundle_id: bundle_id.map(str::to_string),
            localized_name: name.map(str::to_string),
        }
    }

    fn mac_window(pid: i32, layer: i32, onscreen: bool) -> MacWindow {
        MacWindow {
            owner_pid: pid,
            layer,
            onscreen,
        }
    }

    #[test]
    fn mac_excludes_self_and_helper_identity() {
        let self_pid = 501;
        let apps = vec![
            // Same PID as the helper, even with Orca's bundle id.
            app(self_pid, Some("com.stablyai.orca"), Some("Orca")),
            app(502, Some("orca-agent-island-helper"), Some("Orca")),
            app(503, None, Some("orca-agent-island-helper")),
            app(504, Some("orca-agent-island-helper"), None),
        ];
        for entry in &apps {
            assert!(!mac_is_orca_app(entry, self_pid), "matched {entry:?}");
        }
        let windows = vec![
            mac_window(self_pid, 0, true),
            mac_window(502, 0, true),
            mac_window(503, 0, true),
        ];
        assert_eq!(
            aggregate_macos_orca(&apps, &windows, Some(&apps[0]), self_pid),
            (false, false)
        );
    }

    #[test]
    fn mac_bundle_and_name_rules_are_strict() {
        assert!(mac_is_orca_bundle_id(Some("com.stablyai.orca")));
        assert!(mac_is_orca_bundle_id(Some("com.stablyai.orca.dev")));
        assert!(mac_is_orca_bundle_id(Some("com.stablyai.orca.local")));
        assert!(mac_is_orca_bundle_id(Some("  COM.STABLYAI.ORCA  ")));
        assert!(!mac_is_orca_bundle_id(Some("com.stablyai.orca.helper")));
        assert!(!mac_is_orca_bundle_id(Some("com.example.orca")));
        assert!(!mac_is_orca_bundle_id(Some("com.stablyai.orcahelper")));
        assert!(!mac_is_orca_bundle_id(None));

        assert!(mac_is_orca_name(Some("Orca")));
        assert!(mac_is_orca_name(Some(" Orca ")));
        assert!(mac_is_orca_name(Some("Orca DEV")));
        assert!(mac_is_orca_name(Some("Orca DEV 1.2.3")));
        assert!(!mac_is_orca_name(Some("OrcaSlicer")));
        assert!(!mac_is_orca_name(Some("My Orca")));
        assert!(!mac_is_orca_name(Some("orca")));
        assert!(!mac_is_orca_name(Some("Orca Helper")));
        assert!(!mac_is_orca_name(Some("orca-agent-island-helper")));
        assert!(!mac_is_orca_name(None));
    }

    #[test]
    fn mac_aggregates_multiple_windows_and_hidden_states() {
        let self_pid = 900;
        let apps = vec![
            app(100, Some("com.stablyai.orca"), Some("Orca")),
            app(200, Some("com.stablyai.orca.dev"), Some("Orca DEV")),
            app(300, Some("com.example.browser"), Some("Browser")),
            app(self_pid, None, Some("orca-agent-island-helper")),
        ];

        // First Orca instance hidden/minimized (no onscreen layer-0 window), the
        // dev instance has a regular onscreen window.
        let windows = vec![
            mac_window(100, 0, false),
            mac_window(100, 25, true),
            mac_window(200, 0, true),
            mac_window(300, 0, true),
            mac_window(self_pid, 0, true),
        ];
        assert_eq!(
            aggregate_macos_orca(&apps, &windows, None, self_pid),
            (true, false)
        );

        // Only non-regular layers or unrelated apps on screen → hidden.
        let overlay_only = vec![
            mac_window(100, 25, true),
            mac_window(200, 1, true),
            mac_window(300, 0, true),
            mac_window(self_pid, 0, true),
        ];
        assert_eq!(
            aggregate_macos_orca(&apps, &overlay_only, Some(&apps[2]), self_pid),
            (false, false)
        );

        // Cmd+H / Cmd+M leave no onscreen window for either Orca instance.
        let minimized = vec![mac_window(100, 0, false), mac_window(200, 0, false)];
        assert_eq!(
            aggregate_macos_orca(&apps, &minimized, Some(&apps[2]), self_pid),
            (false, false)
        );
    }

    #[test]
    fn mac_focus_requires_frontmost_orca_and_not_helper() {
        let self_pid = 777;
        let orca = app(10, Some("com.stablyai.orca"), Some("Orca"));
        let dev = app(11, Some("com.stablyai.orca.dev"), Some("Orca DEV"));
        let browser = app(12, Some("com.example.browser"), Some("Browser"));
        let helper = app(self_pid, None, Some("orca-agent-island-helper"));
        let helper_named = app(
            13,
            Some("orca-agent-island-helper"),
            Some("orca-agent-island-helper"),
        );

        assert_eq!(
            aggregate_macos_orca(&[orca.clone()], &[], Some(&orca), self_pid),
            (false, true)
        );
        assert_eq!(
            aggregate_macos_orca(&[dev.clone()], &[], Some(&dev), self_pid),
            (false, true)
        );
        assert_eq!(
            aggregate_macos_orca(&[orca.clone()], &[], Some(&browser), self_pid),
            (false, false)
        );
        assert_eq!(
            aggregate_macos_orca(
                &[orca.clone(), helper.clone()],
                &[],
                Some(&helper),
                self_pid
            ),
            (false, false)
        );
        assert_eq!(
            aggregate_macos_orca(
                &[orca, helper_named.clone()],
                &[],
                Some(&helper_named),
                self_pid
            ),
            (false, false)
        );
    }

    fn win_window(
        hwnd: usize,
        pid: u32,
        process: &str,
        title: &str,
        visible: bool,
        iconic: bool,
    ) -> WinWindow {
        WinWindow {
            hwnd,
            pid,
            process_name: process.to_string(),
            title: title.to_string(),
            visible,
            iconic,
            ownerless: true,
        }
    }

    #[test]
    fn win_matching_uses_process_and_strict_dev_title_rules() {
        let self_pid = 42;
        assert!(win_window_matches_orca(10, "Orca.exe", "", self_pid));
        assert!(win_window_matches_orca(
            10,
            "C:\\Program Files\\Orca\\Orca.exe",
            "anything",
            self_pid
        ));
        assert!(win_window_matches_orca(
            10, "orca.exe", "anything", self_pid
        ));
        assert!(!win_window_matches_orca(
            self_pid, "Orca.exe", "Orca", self_pid
        ));
        assert!(!win_window_matches_orca(0, "Orca.exe", "Orca", self_pid));
        assert!(!win_window_matches_orca(
            11,
            "orca-agent-island-helper.exe",
            "Orca",
            self_pid
        ));
        assert!(!win_window_matches_orca(
            12,
            "NotOrca.exe",
            "Orca",
            self_pid
        ));

        // Development builds (electron.exe) only match strict titles.
        assert!(win_window_matches_orca(
            20,
            "electron.exe",
            "Orca",
            self_pid
        ));
        assert!(win_window_matches_orca(
            20,
            "electron.exe",
            "Project X \u{2014} Orca",
            self_pid
        ));
        assert!(win_window_matches_orca(
            20,
            "electron.exe",
            "Project X - Orca",
            self_pid
        ));
        assert!(win_window_matches_orca(
            20,
            "electron.exe",
            "Orca DEV",
            self_pid
        ));
        assert!(win_window_matches_orca(
            20,
            "electron.exe",
            "Orca DEV 1.2",
            self_pid
        ));
        assert!(!win_window_matches_orca(
            20,
            "electron.exe",
            "Orca docs - Google Chrome",
            self_pid
        ));
        assert!(!win_window_matches_orca(
            20,
            "electron.exe",
            "OrcaSlicer",
            self_pid
        ));
        assert!(!win_window_matches_orca(
            20,
            "electron.exe",
            "Orca — Project",
            self_pid
        ));
        assert!(!win_window_matches_orca(
            20,
            "electron.exe",
            "Project - Orca - Chrome",
            self_pid
        ));
        assert!(!win_window_matches_orca(
            20,
            "electron.exe",
            "My Orca",
            self_pid
        ));

        // Arbitrary processes never match by title, even with an Orca-like title.
        assert!(!win_window_matches_orca(30, "chrome.exe", "Orca", self_pid));
        assert!(!win_window_matches_orca(
            30,
            "explorer.exe",
            "Project - Orca",
            self_pid
        ));
        assert!(!win_window_matches_orca(30, "Code.exe", "Orca", self_pid));
    }

    #[test]
    fn win_aggregates_all_matching_top_level_windows() {
        let self_pid = 99;
        let windows = vec![
            win_window(1, 10, "Orca.exe", "Orca", true, false),
            win_window(2, 10, "Orca.exe", "Orca", true, true), // minimized sibling
            win_window(3, 20, "Orca.exe", "", false, false),   // hidden instance
            win_window(4, 30, "electron.exe", "Project \u{2014} Orca", true, false),
            win_window(5, 40, "chrome.exe", "Orca - Google Chrome", true, false),
            win_window(6, 10, "Orca.exe", "owned", true, false), // owned, filtered below
            win_window(7, self_pid, "Orca.exe", "Orca", true, false),
            win_window(8, 50, "orca-agent-island-helper.exe", "Orca", true, false),
        ];
        let mut windows = windows;
        windows[5].ownerless = false;

        let fg = WinForeground {
            hwnd: 3,
            pid: 20,
            process_name: "Orca.exe".to_string(),
            title: String::new(),
            root_pid: None,
        };
        assert_eq!(
            aggregate_windows_orca(&windows, Some(&fg), self_pid),
            (true, true)
        );

        // Focus directly on a matched window handle.
        let fg = WinForeground {
            hwnd: 2,
            pid: 10,
            process_name: "Orca.exe".to_string(),
            title: "Orca".to_string(),
            root_pid: None,
        };
        assert_eq!(
            aggregate_windows_orca(&windows, Some(&fg), self_pid),
            (true, true)
        );

        // Focus on an owned popup whose root ancestor is a matched Orca process.
        let fg = WinForeground {
            hwnd: 500,
            pid: 70,
            process_name: "unknown-child.exe".to_string(),
            title: "Dialog".to_string(),
            root_pid: Some(30),
        };
        assert_eq!(
            aggregate_windows_orca(&windows, Some(&fg), self_pid),
            (true, true)
        );

        // Unrelated foreground apps (even with "Orca" titles) and the helper are not focused.
        let other = WinForeground {
            hwnd: 5,
            pid: 40,
            process_name: "chrome.exe".to_string(),
            title: "Orca - Google Chrome".to_string(),
            root_pid: None,
        };
        assert_eq!(
            aggregate_windows_orca(&windows, Some(&other), self_pid),
            (true, false)
        );
        let helper = WinForeground {
            hwnd: 8,
            pid: self_pid,
            process_name: "Orca.exe".to_string(),
            title: "Orca".to_string(),
            root_pid: None,
        };
        assert_eq!(
            aggregate_windows_orca(&windows, Some(&helper), self_pid),
            (true, false)
        );

        // With every Orca window minimized/invisible, only unrelated windows remain:
        // no visibility and no focus.
        let minimized: Vec<WinWindow> = vec![
            win_window(2, 10, "Orca.exe", "Orca", true, true),
            win_window(3, 20, "Orca.exe", "", false, false),
            win_window(5, 40, "chrome.exe", "Orca - Google Chrome", true, false),
        ];
        assert_eq!(
            aggregate_windows_orca(&minimized, Some(&other), self_pid),
            (false, false)
        );

        // Owned windows never make Orca visible on their own.
        let mut owned_only = vec![win_window(6, 10, "Orca.exe", "owned", true, false)];
        owned_only[0].ownerless = false;
        assert_eq!(
            aggregate_windows_orca(&owned_only, None, self_pid),
            (false, false)
        );
    }
}
