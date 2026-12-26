//! Pure native hover state machine shared by platform backends.
//!
//! WebKit does not reliably deliver DOM pointer-enter events while the helper
//! runs as an inactive floating panel. The macOS backend therefore samples the
//! global cursor position on a light timer and feeds it to [`NativeHoverTracker`]:
//!
//! * entering the collapsed capsule expands the island after a short delay;
//! * leaving the expanded card collapses it after a longer grace period so
//!   brief overshoots do not flicker;
//! * a manual collapse (`▲`, or any `hover:false` sent while the cursor is
//!   still inside the frame) suppresses hover expansion until the cursor
//!   leaves the frame;
//! * being covered by another window (`topmost_hit == false`) never expands
//!   the island "through" the covering window.
//!
//! Everything here is pure and clock-injected so it can be unit tested on all
//! CI operating systems.

/// Delay before hovering the collapsed capsule expands it.
pub const NATIVE_HOVER_ENTER_DELAY_MS: f64 = 60.0;

/// Grace period after the cursor leaves an expanded card before collapsing.
pub const NATIVE_HOVER_LEAVE_DELAY_MS: f64 = 150.0;

/// Rectangle in the coordinate space used by the platform cursor sampler.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct RectBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Closed-interval point hit test. Non-finite inputs and empty/negative
/// rectangles never hit.
pub fn point_inside_bounds(px: f64, py: f64, rect: RectBounds) -> bool {
    if !px.is_finite()
        || !py.is_finite()
        || !rect.x.is_finite()
        || !rect.y.is_finite()
        || !rect.width.is_finite()
        || !rect.height.is_finite()
    {
        return false;
    }
    if rect.width <= 0.0 || rect.height <= 0.0 {
        return false;
    }
    px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height
}

/// Hover expand/collapse state machine driven by periodic cursor samples.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct NativeHoverTracker {
    enter_since_ms: Option<f64>,
    leave_since_ms: Option<f64>,
    suppressed_until_exit: bool,
}

impl NativeHoverTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// Clears all pending timers and suppression (panel hidden or drag starts).
    pub fn reset(&mut self) {
        self.enter_since_ms = None;
        self.leave_since_ms = None;
        self.suppressed_until_exit = false;
    }

    /// Notes a `hover:false` message from the WebView. When the cursor is
    /// still inside the frame (e.g. the user clicked `▲` to collapse), hover
    /// expansion is suppressed until the cursor leaves the frame; a plain
    /// `mouseleave` collapse (`cursor_inside_frame == false`) also clears any
    /// stale suppression.
    pub fn note_manual_collapse(&mut self, cursor_inside_frame: bool) {
        self.enter_since_ms = None;
        self.leave_since_ms = None;
        self.suppressed_until_exit = cursor_inside_frame;
    }

    /// Notes a finished drag. If the cursor is still over the collapsed
    /// capsule frame when the drag settles, hover expansion stays suppressed
    /// until the cursor exits and re-enters; otherwise normal hover applies.
    pub fn note_drag_finished(&mut self, cursor_inside_frame: bool) {
        self.enter_since_ms = None;
        self.leave_since_ms = None;
        self.suppressed_until_exit = cursor_inside_frame;
    }

    /// Notes an explicit `hover:true` expansion; any manual-collapse
    /// suppression is lifted and pending timers are cleared.
    pub fn note_external_expand(&mut self) {
        self.suppressed_until_exit = false;
        self.leave_since_ms = None;
        self.enter_since_ms = None;
    }

    /// Advances the state machine with the current cursor sample.
    ///
    /// While `pointer_pressed` is true (a pending drag or slow click), timers
    /// are cleared and `suppressed_until_exit` is left untouched so the island
    /// neither expands with a rebuilding capsule DOM nor collapses early.
    ///
    /// Returns `Some(true)` when the collapsed island should expand,
    /// `Some(false)` when the expanded card should collapse, or `None` when
    /// nothing changes.
    pub fn poll(
        &mut self,
        now_ms: f64,
        expanded: bool,
        inside_frame: bool,
        topmost_hit: bool,
        pointer_pressed: bool,
    ) -> Option<bool> {
        if pointer_pressed {
            self.enter_since_ms = None;
            self.leave_since_ms = None;
            return None;
        }
        if !now_ms.is_finite() {
            return None;
        }

        if !inside_frame {
            self.suppressed_until_exit = false;
            self.enter_since_ms = None;
            if !expanded {
                self.leave_since_ms = None;
                return None;
            }
            let since = match self.leave_since_ms {
                Some(since) if now_ms < since => {
                    self.leave_since_ms = Some(now_ms);
                    return None;
                }
                Some(since) => since,
                None => {
                    self.leave_since_ms = Some(now_ms);
                    return None;
                }
            };
            if now_ms - since >= NATIVE_HOVER_LEAVE_DELAY_MS {
                self.leave_since_ms = None;
                return Some(false);
            }
            return None;
        }

        self.leave_since_ms = None;
        if expanded {
            self.enter_since_ms = None;
            return None;
        }
        if self.suppressed_until_exit || !topmost_hit {
            self.enter_since_ms = None;
            return None;
        }
        let since = match self.enter_since_ms {
            Some(since) if now_ms < since => {
                self.enter_since_ms = Some(now_ms);
                return None;
            }
            Some(since) => since,
            None => {
                self.enter_since_ms = Some(now_ms);
                return None;
            }
        };
        if now_ms - since >= NATIVE_HOVER_ENTER_DELAY_MS {
            self.enter_since_ms = None;
            return Some(true);
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> RectBounds {
        RectBounds {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn point_inside_bounds_accepts_interior_and_edges() {
        let bounds = rect(100.0, 200.0, 90.0, 277.0);
        assert!(point_inside_bounds(145.0, 338.0, bounds));
        // Four edge midpoints and every corner count as inside.
        assert!(point_inside_bounds(100.0, 300.0, bounds));
        assert!(point_inside_bounds(190.0, 300.0, bounds));
        assert!(point_inside_bounds(145.0, 200.0, bounds));
        assert!(point_inside_bounds(145.0, 477.0, bounds));
        assert!(point_inside_bounds(100.0, 200.0, bounds));
        assert!(point_inside_bounds(190.0, 477.0, bounds));
    }

    #[test]
    fn point_inside_bounds_rejects_outside_and_invalid_inputs() {
        let bounds = rect(100.0, 200.0, 90.0, 277.0);
        assert!(!point_inside_bounds(99.999, 300.0, bounds));
        assert!(!point_inside_bounds(190.001, 300.0, bounds));
        assert!(!point_inside_bounds(145.0, 199.999, bounds));
        assert!(!point_inside_bounds(145.0, 477.001, bounds));

        // Non-finite point or rectangle values never hit.
        assert!(!point_inside_bounds(f64::NAN, 300.0, bounds));
        assert!(!point_inside_bounds(145.0, f64::NAN, bounds));
        assert!(!point_inside_bounds(f64::INFINITY, 300.0, bounds));
        assert!(!point_inside_bounds(145.0, f64::NEG_INFINITY, bounds));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            rect(f64::NAN, 200.0, 90.0, 277.0)
        ));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            rect(100.0, f64::INFINITY, 90.0, 277.0)
        ));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            rect(100.0, 200.0, f64::NAN, 277.0)
        ));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            rect(100.0, 200.0, 90.0, f64::NEG_INFINITY)
        ));

        // Zero or negative sizes are empty rectangles.
        assert!(!point_inside_bounds(
            100.0,
            200.0,
            rect(100.0, 200.0, 0.0, 277.0)
        ));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            rect(100.0, 200.0, 90.0, 0.0)
        ));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            rect(100.0, 200.0, -90.0, 277.0)
        ));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            rect(100.0, 200.0, 90.0, -277.0)
        ));
    }

    #[test]
    fn enter_delay_expands_only_after_threshold() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(1_000.0, false, true, true, false), None);
        assert_eq!(tracker.poll(1_059.999, false, true, true, false), None);
        assert_eq!(tracker.poll(1_060.0, false, true, true, false), Some(true));
        // After expanding, polling inside the expanded card is quiet.
        assert_eq!(tracker.poll(1_070.0, true, true, true, false), None);
    }

    #[test]
    fn quick_pass_through_does_not_expand() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(30.0, false, true, true, false), None);
        // Leaving before the delay cancels the pending expansion.
        assert_eq!(tracker.poll(40.0, false, false, true, false), None);
        // Re-entering restarts the delay from the new entry time.
        assert_eq!(tracker.poll(45.0, false, true, true, false), None);
        assert_eq!(tracker.poll(60.0, false, true, true, false), None);
        assert_eq!(tracker.poll(104.999, false, true, true, false), None);
        assert_eq!(tracker.poll(105.0, false, true, true, false), Some(true));
    }

    #[test]
    fn leave_grace_collapses_after_delay_and_reentry_cancels() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(60.0, false, true, true, false), Some(true));

        // First leave starts the 150ms grace timer.
        assert_eq!(tracker.poll(100.0, true, false, true, false), None);
        assert_eq!(tracker.poll(249.999, true, false, true, false), None);
        assert_eq!(tracker.poll(250.0, true, false, true, false), Some(false));

        // Re-entering during the grace period cancels the pending collapse.
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(60.0, false, true, true, false), Some(true));
        assert_eq!(tracker.poll(100.0, true, false, true, false), None);
        assert_eq!(tracker.poll(200.0, true, true, true, false), None);
        assert_eq!(tracker.poll(210.0, true, false, true, false), None);
        assert_eq!(tracker.poll(300.0, true, false, true, false), None);
        assert_eq!(tracker.poll(359.999, true, false, true, false), None);
        assert_eq!(tracker.poll(360.0, true, true, true, false), None);

        // Collapsing while already collapsed only clears the timer.
        assert_eq!(tracker.poll(400.0, false, false, true, false), None);
        assert_eq!(tracker.poll(600.0, false, false, true, false), None);
    }

    #[test]
    fn manual_collapse_suppresses_reopen_until_exit() {
        let mut tracker = NativeHoverTracker::new();
        tracker.note_manual_collapse(true);
        assert_eq!(tracker.poll(100.0, false, true, true, false), None);
        assert_eq!(tracker.poll(200.0, false, true, true, false), None);
        assert_eq!(tracker.poll(500.0, false, true, true, false), None);

        // Leaving the frame clears the suppression.
        assert_eq!(tracker.poll(510.0, false, false, true, false), None);
        // Re-entering starts a fresh 60ms timer.
        assert_eq!(tracker.poll(520.0, false, true, true, false), None);
        assert_eq!(tracker.poll(579.999, false, true, true, false), None);
        assert_eq!(tracker.poll(580.0, false, true, true, false), Some(true));
    }

    #[test]
    fn manual_collapse_outside_frame_clears_timers_without_suppressing() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(40.0, false, true, true, false), None);
        tracker.note_manual_collapse(false);
        // The old enter timer is gone; a new one starts on the next poll.
        assert_eq!(tracker.poll(50.0, false, true, true, false), None);
        assert_eq!(tracker.poll(109.999, false, true, true, false), None);
        assert_eq!(tracker.poll(110.0, false, true, true, false), Some(true));
    }

    #[test]
    fn note_external_expand_clears_suppression_and_timers() {
        let mut tracker = NativeHoverTracker::new();
        tracker.note_manual_collapse(true);
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        tracker.note_external_expand();
        // Not suppressed anymore: a fresh entry can expand after 60ms.
        assert_eq!(tracker.poll(10.0, false, true, true, false), None);
        assert_eq!(tracker.poll(69.999, false, true, true, false), None);
        assert_eq!(tracker.poll(70.0, false, true, true, false), Some(true));

        // It also clears a pending leave timer.
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, true, false, true, false), None);
        tracker.note_external_expand();
        assert_eq!(tracker.poll(10.0, true, false, true, false), None);
        assert_eq!(tracker.poll(159.999, true, false, true, false), None);
        assert_eq!(tracker.poll(160.0, true, false, true, false), Some(false));
    }

    #[test]
    fn covered_window_clears_timer_and_never_expands_through_it() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, false, false), None);
        assert_eq!(tracker.poll(70.0, false, true, false, false), None);
        // When the cover disappears the entry timer starts fresh.
        assert_eq!(tracker.poll(80.0, false, true, true, false), None);
        assert_eq!(tracker.poll(139.999, false, true, true, false), None);
        assert_eq!(tracker.poll(140.0, false, true, true, false), Some(true));

        // A transient cover clears an in-progress entry timer.
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(30.0, false, true, false, false), None);
        assert_eq!(tracker.poll(40.0, false, true, true, false), None);
        assert_eq!(tracker.poll(99.999, false, true, true, false), None);
        assert_eq!(tracker.poll(100.0, false, true, true, false), Some(true));
    }

    #[test]
    fn reset_clears_pending_timers_and_suppression() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        tracker.reset();
        assert_eq!(tracker.poll(30.0, false, true, true, false), None);
        assert_eq!(tracker.poll(89.999, false, true, true, false), None);
        assert_eq!(tracker.poll(90.0, false, true, true, false), Some(true));

        let mut tracker = NativeHoverTracker::new();
        tracker.note_manual_collapse(true);
        tracker.reset();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(60.0, false, true, true, false), Some(true));

        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, true, false, true, false), None);
        tracker.reset();
        assert_eq!(tracker.poll(1_000.0, true, false, true, false), None);
        assert_eq!(tracker.poll(1_149.999, true, false, true, false), None);
        assert_eq!(tracker.poll(1_150.0, true, false, true, false), Some(false));
    }

    #[test]
    fn clock_rollback_restarts_timers_without_panicking() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(1_000.0, false, true, true, false), None);
        assert_eq!(tracker.poll(500.0, false, true, true, false), None);
        assert_eq!(tracker.poll(559.999, false, true, true, false), None);
        assert_eq!(tracker.poll(560.0, false, true, true, false), Some(true));

        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(1_000.0, true, false, true, false), None);
        assert_eq!(tracker.poll(500.0, true, false, true, false), None);
        assert_eq!(tracker.poll(649.999, true, false, true, false), None);
        assert_eq!(tracker.poll(650.0, true, false, true, false), Some(false));
    }

    #[test]
    fn non_finite_now_is_ignored() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(f64::NAN, false, true, true, false), None);
        assert_eq!(tracker.poll(f64::INFINITY, false, true, true, false), None);
        assert_eq!(
            tracker.poll(f64::NEG_INFINITY, true, false, true, false),
            None
        );
        // Invalid samples do not arm timers.
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(60.0, false, true, true, false), Some(true));
    }

    #[test]
    fn pointer_press_cancels_pending_enter_timer_and_restarts_after_release() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(30.0, false, true, true, false), None);
        // Pressing cancels the pending expansion timer.
        assert_eq!(tracker.poll(45.0, false, true, true, true), None);
        // Releasing restarts the full 60ms delay from the next sample.
        assert_eq!(tracker.poll(60.0, false, true, true, false), None);
        assert_eq!(tracker.poll(119.999, false, true, true, false), None);
        assert_eq!(tracker.poll(120.0, false, true, true, false), Some(true));
    }

    #[test]
    fn pointer_press_cancels_pending_leave_timer_and_restarts_after_release() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(60.0, false, true, true, false), Some(true));
        assert_eq!(tracker.poll(100.0, true, false, true, false), None);
        // Pressing clears the leave grace timer so a slow press never folds.
        assert_eq!(tracker.poll(150.0, true, false, true, true), None);
        assert_eq!(tracker.poll(160.0, true, false, true, false), None);
        assert_eq!(tracker.poll(309.999, true, false, true, false), None);
        assert_eq!(tracker.poll(310.0, true, false, true, false), Some(false));
    }

    #[test]
    fn pointer_press_preserves_manual_collapse_suppression() {
        let mut tracker = NativeHoverTracker::new();
        tracker.note_manual_collapse(true);
        assert_eq!(tracker.poll(0.0, false, true, true, true), None);
        assert_eq!(tracker.poll(100.0, false, true, true, true), None);
        // After release the manual-collapse suppression is still in effect.
        assert_eq!(tracker.poll(200.0, false, true, true, false), None);
        assert_eq!(tracker.poll(1_000.0, false, true, true, false), None);
        // Leaving clears suppression; re-entry expands after the full delay.
        assert_eq!(tracker.poll(1_010.0, false, false, true, false), None);
        assert_eq!(tracker.poll(1_020.0, false, true, true, false), None);
        assert_eq!(tracker.poll(1_079.999, false, true, true, false), None);
        assert_eq!(tracker.poll(1_080.0, false, true, true, false), Some(true));
    }

    #[test]
    fn manual_collapse_false_clears_previous_suppression() {
        let mut tracker = NativeHoverTracker::new();
        tracker.note_manual_collapse(true);
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        tracker.note_manual_collapse(false);
        assert_eq!(tracker.poll(10.0, false, true, true, false), None);
        assert_eq!(tracker.poll(69.999, false, true, true, false), None);
        assert_eq!(tracker.poll(70.0, false, true, true, false), Some(true));
    }

    #[test]
    fn drag_finished_inside_suppresses_until_exit_then_reentry_expands() {
        let mut tracker = NativeHoverTracker::new();
        tracker.note_drag_finished(true);
        assert_eq!(tracker.poll(0.0, false, true, true, false), None);
        assert_eq!(tracker.poll(100.0, false, true, true, false), None);
        assert_eq!(tracker.poll(250.0, false, true, true, false), None);
        // Exiting clears the post-drag suppression.
        assert_eq!(tracker.poll(260.0, false, false, true, false), None);
        assert_eq!(tracker.poll(270.0, false, true, true, false), None);
        assert_eq!(tracker.poll(329.999, false, true, true, false), None);
        assert_eq!(tracker.poll(330.0, false, true, true, false), Some(true));
    }

    #[test]
    fn drag_finished_outside_allows_next_entry_to_expand_normally() {
        let mut tracker = NativeHoverTracker::new();
        tracker.note_manual_collapse(true);
        tracker.note_drag_finished(false);
        assert_eq!(tracker.poll(0.0, false, false, true, false), None);
        assert_eq!(tracker.poll(10.0, false, true, true, false), None);
        assert_eq!(tracker.poll(69.999, false, true, true, false), None);
        assert_eq!(tracker.poll(70.0, false, true, true, false), Some(true));
    }

    #[test]
    fn default_matches_new() {
        assert_eq!(NativeHoverTracker::default(), NativeHoverTracker::new());
    }
}
