//! Pure island visibility rules shared by every platform.

use crate::protocol::VisibilityMode;

/// Decide whether the island should be visible.
///
/// - `visible = false` always hides.
/// - `always` shows regardless of Orca state.
/// - `when-minimized` shows while Orca is not visible (minimized/hidden).
/// - `when-unfocused` shows while Orca is not the foreground app.
pub fn should_show(
    visible: bool,
    mode: VisibilityMode,
    orca_visible: bool,
    orca_focused: bool,
) -> bool {
    if !visible {
        return false;
    }
    match mode {
        VisibilityMode::Always => true,
        VisibilityMode::WhenMinimized => !orca_visible,
        VisibilityMode::WhenUnfocused => !orca_focused,
    }
}

/// Derive a short reason for an `orca_visibility_changed` transition.
/// `poll` is used when the platform simply reports a fresh state with no
/// distinguishable minimize/restore/focus/blur event (periodic fallback).
pub fn transition_reason(
    prev_orca_visible: Option<bool>,
    prev_orca_focused: Option<bool>,
    next_orca_visible: bool,
    next_orca_focused: bool,
) -> &'static str {
    match (prev_orca_visible, prev_orca_focused) {
        (None, _) | (_, None) => "poll",
        (Some(pv), Some(pf)) => {
            if pv != next_orca_visible {
                if next_orca_visible {
                    "restore"
                } else {
                    "minimize"
                }
            } else if pf != next_orca_focused {
                if next_orca_focused {
                    "focus"
                } else {
                    "blur"
                }
            } else {
                "poll"
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_is_always_hidden() {
        for mode in [
            VisibilityMode::Always,
            VisibilityMode::WhenMinimized,
            VisibilityMode::WhenUnfocused,
        ] {
            for (ov, of) in [(true, true), (true, false), (false, true), (false, false)] {
                assert!(!should_show(false, mode, ov, of));
            }
        }
    }

    #[test]
    fn always_mode_shows_when_enabled() {
        for (ov, of) in [(true, true), (true, false), (false, true), (false, false)] {
            assert!(should_show(true, VisibilityMode::Always, ov, of));
        }
    }

    #[test]
    fn when_minimized_uses_orca_visible_only() {
        assert!(!should_show(
            true,
            VisibilityMode::WhenMinimized,
            true,
            true
        ));
        assert!(!should_show(
            true,
            VisibilityMode::WhenMinimized,
            true,
            false
        ));
        assert!(should_show(
            true,
            VisibilityMode::WhenMinimized,
            false,
            false
        ));
        assert!(should_show(
            true,
            VisibilityMode::WhenMinimized,
            false,
            true
        ));
    }

    #[test]
    fn when_unfocused_uses_orca_focused_only() {
        assert!(!should_show(
            true,
            VisibilityMode::WhenUnfocused,
            true,
            true
        ));
        assert!(should_show(
            true,
            VisibilityMode::WhenUnfocused,
            true,
            false
        ));
        assert!(should_show(
            true,
            VisibilityMode::WhenUnfocused,
            false,
            false
        ));
        assert!(!should_show(
            true,
            VisibilityMode::WhenUnfocused,
            false,
            true
        ));
    }

    #[test]
    fn missing_orca_hides_island_outside_always_mode() {
        // The worker treats "no Orca window" as orcaVisible=false, orcaFocused=false.
        assert!(should_show(
            true,
            VisibilityMode::WhenMinimized,
            false,
            false
        ));
        assert!(should_show(
            true,
            VisibilityMode::WhenUnfocused,
            false,
            false
        ));
        assert!(!should_show(
            false,
            VisibilityMode::WhenMinimized,
            false,
            false
        ));
    }

    #[test]
    fn reasons_follow_state_changes() {
        assert_eq!(transition_reason(None, None, true, true), "poll");
        assert_eq!(
            transition_reason(Some(true), Some(true), false, false),
            "minimize"
        );
        assert_eq!(
            transition_reason(Some(false), Some(false), true, false),
            "restore"
        );
        assert_eq!(
            transition_reason(Some(true), Some(false), true, true),
            "focus"
        );
        assert_eq!(
            transition_reason(Some(true), Some(true), true, false),
            "blur"
        );
        assert_eq!(
            transition_reason(Some(true), Some(true), true, true),
            "poll"
        );
    }
}
