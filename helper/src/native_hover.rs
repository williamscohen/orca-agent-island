//! Pure native pointer state machine shared by the macOS and Windows backends.
//!
//! Issue #47 removed hover-to-expand: moving the cursor over the collapsed
//! capsule must never open the card on either platform. Both backends sample
//! the global cursor/primary button periodically (20 ms while the island is
//! visible/expanded, backing off to 250 ms when hidden, collapsed or
//! dragging) and use this tracker to collapse an expanded card when the user
//! performs a fresh primary click outside the panel (a click that never
//! reaches the inert WebView).
//!
//! Platform differences: macOS additionally supports keyboard activation
//! (`tabindex` + `Enter`/`Space` expand, `Esc` collapse); Windows is
//! mouse-only because its window is non-activating (`WS_EX_NOACTIVATE`).
//!
//! Everything here is pure and clock-free so it can be unit tested on all CI
//! operating systems.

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

/// Click-outside collapse state machine driven by periodic cursor samples.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct NativeHoverTracker {
    previous_press: bool,
}

impl NativeHoverTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// Clears the previous button-down observation (panel hidden or drag starts).
    pub fn reset(&mut self) {
        self.previous_press = false;
    }

    /// Kept for call-site compatibility; hover no longer expands or collapses.
    pub fn note_manual_collapse(&mut self, _cursor_inside_frame: bool) {
        self.reset();
    }

    /// Kept for call-site compatibility; a finished drag never opens the card.
    pub fn note_drag_finished(&mut self, _cursor_inside_frame: bool) {
        self.reset();
    }

    /// Kept for call-site compatibility (click expand resets pending state).
    pub fn note_external_expand(&mut self) {
        self.reset();
    }

    /// Advances the pointer state machine with the current cursor sample.
    ///
    /// Hovering never returns `Some(true)`. Returns `Some(false)` only when the
    /// card is expanded and a fresh primary-button press happens outside the
    /// panel hit regions (click outside the card collapses it).
    pub fn poll(
        &mut self,
        now_ms: f64,
        expanded: bool,
        inside_frame: bool,
        _topmost_hit: bool,
        pointer_pressed: bool,
    ) -> Option<bool> {
        if !now_ms.is_finite() {
            return None;
        }
        let fresh_press = pointer_pressed && !self.previous_press;
        self.previous_press = pointer_pressed;
        if expanded && fresh_press && !inside_frame {
            return Some(false);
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
        assert!(point_inside_bounds(100.0, 300.0, bounds));
        assert!(point_inside_bounds(190.0, 300.0, bounds));
        assert!(point_inside_bounds(145.0, 200.0, bounds));
        assert!(point_inside_bounds(145.0, 477.0, bounds));
    }

    #[test]
    fn point_inside_bounds_rejects_outside_and_invalid_inputs() {
        let bounds = rect(100.0, 200.0, 90.0, 277.0);
        assert!(!point_inside_bounds(99.999, 300.0, bounds));
        assert!(!point_inside_bounds(190.001, 300.0, bounds));
        assert!(!point_inside_bounds(f64::NAN, 300.0, bounds));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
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
            rect(100.0, 200.0, -10.0, 277.0)
        ));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            rect(100.0, 200.0, 90.0, f64::INFINITY)
        ));
        assert!(!point_inside_bounds(f64::INFINITY, 300.0, bounds));
        assert!(!point_inside_bounds(145.0, f64::NEG_INFINITY, bounds));
        assert!(!point_inside_bounds(
            145.0,
            300.0,
            RectBounds {
                x: f64::NAN,
                y: 200.0,
                width: 90.0,
                height: 277.0,
            }
        ));
    }

    #[test]
    fn hover_never_expands_the_card() {
        let mut tracker = NativeHoverTracker::new();
        for (now, inside, hit) in [
            (0.0, true, true),
            (100.0, true, true),
            (1_000.0, true, true),
            (5_000.0, true, true),
        ] {
            assert_eq!(tracker.poll(now, false, inside, hit, false), None);
        }
        // Re-entering after leaving still does not expand.
        assert_eq!(tracker.poll(5_100.0, false, false, true, false), None);
        assert_eq!(tracker.poll(5_120.0, false, true, true, false), None);
        assert_eq!(tracker.poll(5_500.0, false, true, true, false), None);
    }

    #[test]
    fn fresh_click_outside_collapses_expanded_card_once() {
        let mut tracker = NativeHoverTracker::new();
        // Releasing/holding from before does not count as a fresh click.
        assert_eq!(tracker.poll(0.0, true, false, true, true), Some(false));
        assert_eq!(tracker.poll(20.0, true, false, true, true), None);
        // Button release then fresh press outside collapses again.
        assert_eq!(tracker.poll(30.0, true, false, true, false), None);
        assert_eq!(tracker.poll(40.0, true, false, true, true), Some(false));
    }

    #[test]
    fn clicks_inside_the_panel_never_collapse_from_native_poll() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(0.0, true, true, true, true), None);
        assert_eq!(tracker.poll(20.0, true, true, true, false), None);
        // Collapsed clicks are handled by the WebView click handler.
        assert_eq!(tracker.poll(40.0, false, true, true, true), None);
    }

    #[test]
    fn non_finite_now_and_reset_are_safe() {
        let mut tracker = NativeHoverTracker::new();
        assert_eq!(tracker.poll(f64::NAN, true, false, true, true), None);
        assert_eq!(tracker.poll(10.0, true, false, true, true), Some(false));
        tracker.reset();
        assert_eq!(tracker.poll(20.0, true, false, true, true), Some(false));
        tracker.note_manual_collapse(true);
        tracker.note_drag_finished(true);
        tracker.note_external_expand();
        assert_eq!(tracker.poll(30.0, true, false, true, true), Some(false));
    }

    #[test]
    fn default_matches_new() {
        assert_eq!(NativeHoverTracker::default(), NativeHoverTracker::new());
    }
}
