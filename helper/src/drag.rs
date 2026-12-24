//! Pure drag geometry shared by both drag implementations.
//!
//! The WebView side mirrors the pointer threshold in `ui/app.js`; the native
//! Windows backend uses the cursor-delta helper to move the window and the
//! existing layout helper to pick the dock edge on release.

use crate::layout::PixelRect;

/// Pointer travel (in CSS/DIP pixels) before a press becomes a drag.
pub const DRAG_START_THRESHOLD_PX: f64 = 4.0;

/// Maximum duration of a drag gesture before it is force-finished.
pub const DRAG_TIMEOUT_MS: u64 = 30_000;

/// Whether pointer travel from the press point exceeds the drag threshold.
pub fn drag_threshold_exceeded(dx: f64, dy: f64, threshold_px: f64) -> bool {
    if !dx.is_finite() || !dy.is_finite() || !threshold_px.is_finite() || threshold_px < 0.0 {
        return false;
    }
    dx * dx + dy * dy >= threshold_px * threshold_px
}

/// True when a nonblocking drag should end because the pointer was released or
/// the safety timeout elapsed. The event loop polls this instead of sleeping.
pub fn drag_should_finish(elapsed_ms: f64, pointer_down: bool) -> bool {
    !pointer_down || !elapsed_ms.is_finite() || elapsed_ms > DRAG_TIMEOUT_MS as f64
}

/// New free-floating origin (macOS points / NSWindow coordinates) from the
/// cursor delta since the press. Size is preserved by the caller.
pub fn drag_origin(
    start_origin: (f64, f64),
    start_cursor: (f64, f64),
    current_cursor: (f64, f64),
) -> (f64, f64) {
    let dx = current_cursor.0 - start_cursor.0;
    let dy = current_cursor.1 - start_cursor.1;
    let x = if dx.is_finite() {
        start_origin.0 + dx
    } else {
        start_origin.0
    };
    let y = if dy.is_finite() {
        start_origin.1 + dy
    } else {
        start_origin.1
    };
    (x, y)
}

/// New window rectangle while dragging: preserve the starting size and add the
/// cursor delta (physical pixels on Windows) to the starting origin.
pub fn drag_window_rect(
    start_rect: PixelRect,
    start_cursor: (i32, i32),
    current_cursor: (i32, i32),
) -> PixelRect {
    let dx = current_cursor.0.saturating_sub(start_cursor.0);
    let dy = current_cursor.1.saturating_sub(start_cursor.1);
    PixelRect {
        x: start_rect.x.saturating_add(dx),
        y: start_rect.y.saturating_add(dy),
        width: start_rect.width,
        height: start_rect.height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::{nearest_edge_for_rect, WorkArea};
    use crate::protocol::DockEdge;

    #[test]
    fn threshold_requires_pointer_travel() {
        assert!(!drag_threshold_exceeded(0.0, 0.0, DRAG_START_THRESHOLD_PX));
        assert!(!drag_threshold_exceeded(3.0, 0.0, DRAG_START_THRESHOLD_PX));
        assert!(!drag_threshold_exceeded(2.0, 2.5, DRAG_START_THRESHOLD_PX));
        assert!(drag_threshold_exceeded(4.0, 0.0, DRAG_START_THRESHOLD_PX));
        assert!(drag_threshold_exceeded(0.0, -4.0, DRAG_START_THRESHOLD_PX));
        assert!(drag_threshold_exceeded(3.0, 3.0, DRAG_START_THRESHOLD_PX));
        assert!(!drag_threshold_exceeded(
            f64::NAN,
            10.0,
            DRAG_START_THRESHOLD_PX
        ));
        assert!(!drag_threshold_exceeded(
            10.0,
            f64::INFINITY,
            DRAG_START_THRESHOLD_PX
        ));
        assert!(!drag_threshold_exceeded(50.0, 50.0, -1.0));
    }

    #[test]
    fn drag_rect_tracks_cursor_delta_and_preserves_size() {
        let start = PixelRect {
            x: 1800,
            y: 400,
            width: 72,
            height: 164,
        };
        let moved = drag_window_rect(start, (1900, 500), (1200, 300));
        assert_eq!(
            moved,
            PixelRect {
                x: 1100,
                y: 200,
                width: 72,
                height: 164
            }
        );
        // Negative monitor origins and fractional-free cursor deltas still work.
        let negative = PixelRect {
            x: -1900,
            y: -200,
            width: 72,
            height: 76,
        };
        let moved = drag_window_rect(negative, (-100, 50), (-50, 70));
        assert_eq!(moved.x, -1850);
        assert_eq!(moved.y, -180);
        assert_eq!((moved.width, moved.height), (72, 76));
        // No movement leaves the rectangle untouched.
        assert_eq!(drag_window_rect(start, (10, 20), (10, 20)), start);
    }

    #[test]
    fn nonblocking_drag_finishes_on_release_or_timeout() {
        assert!(!drag_should_finish(0.0, true));
        assert!(!drag_should_finish(DRAG_TIMEOUT_MS as f64, true));
        assert!(drag_should_finish(DRAG_TIMEOUT_MS as f64 + 0.001, true));
        assert!(drag_should_finish(10.0, false));
        assert!(drag_should_finish(f64::NAN, true));
        assert!(drag_should_finish(f64::INFINITY, true));
        // Well beyond the webview heartbeat timeout, a held drag stays active.
        assert!(!drag_should_finish(8_500.0, true));
    }

    #[test]
    fn drag_origin_tracks_fractional_pointer_delta() {
        assert_eq!(
            drag_origin((1800.0, 400.0), (100.0, 200.0), (50.5, 100.25)),
            (1750.5, 300.25)
        );
        assert_eq!(
            drag_origin((-50.0, -20.0), (0.0, 0.0), (10.0, 5.0)),
            (-40.0, -15.0)
        );
        assert_eq!(
            drag_origin((1.0, 2.0), (0.0, 0.0), (f64::NAN, 5.0)),
            (1.0, 7.0)
        );
    }

    #[test]
    fn drag_end_snaps_to_nearest_work_area_edge() {
        let work = WorkArea::new(0.0, 0.0, 1920.0, 1040.0);
        let near_right = PixelRect {
            x: 1750,
            y: 400,
            width: 72,
            height: 164,
        };
        assert_eq!(nearest_edge_for_rect(near_right, work), DockEdge::Right);
        let near_left = drag_window_rect(near_right, (1900, 500), (80, 500));
        assert_eq!(nearest_edge_for_rect(near_left, work), DockEdge::Left);
        let near_top = drag_window_rect(near_right, (1900, 500), (1000, 20));
        assert_eq!(nearest_edge_for_rect(near_top, work), DockEdge::Top);
    }
}
