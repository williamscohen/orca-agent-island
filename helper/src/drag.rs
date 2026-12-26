//! Pure drag geometry shared by both drag implementations.
//!
//! The WebView side mirrors the pointer threshold in `ui/app.js`; the native
//! Windows backend uses the cursor-delta helper to move the window and the
//! existing layout helper to pick the dock edge on release.

use std::time::{Duration, Instant};

use crate::layout::PixelRect;

/// Pointer travel (in CSS/DIP pixels) before a press becomes a drag.
pub const DRAG_START_THRESHOLD_PX: f64 = 4.0;

/// Maximum duration of a drag gesture before it is force-finished.
pub const DRAG_TIMEOUT_MS: u64 = 30_000;

/// Fixed cadence between nonblocking drag follow-up ticks (8 ms / ~120 Hz).
/// Fast enough for the island to feel attached to the pointer, slow enough to
/// avoid redundant window moves while pointer events arrive at a higher rate.
pub const DRAG_TICK_CADENCE: Duration = Duration::from_millis(8);

/// Fixed-cadence deadline scheduler for nonblocking drag ticks.
///
/// The event loop mirrors `next_deadline()` into `ControlFlow::WaitUntil`,
/// runs `drag_tick` only when `is_due(now)` is true, and calls
/// `advance_after_tick(now)` only after that tick actually ran. OS wakeups
/// (tao's `WaitCancelled`) never move the deadline, so a storm of pointer or
/// window events cannot starve the timer. `stop()` clears the schedule when no
/// drag is active.
///
/// Deadlines stay on the fixed grid anchored by `start`: `start + k * cadence`.
/// A slightly late tick keeps the next deadline on that grid (no drift), and a
/// long stall skips missed slots instead of bursting catch-up ticks.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DragTickScheduler {
    next_deadline: Option<Instant>,
}

impl DragTickScheduler {
    /// Creates an idle scheduler with no pending drag tick.
    pub const fn new() -> Self {
        Self {
            next_deadline: None,
        }
    }

    /// Arms the schedule when a drag starts at `now`; the first tick is due
    /// one cadence later.
    pub fn start(&mut self, now: Instant) {
        self.next_deadline = Some(now + DRAG_TICK_CADENCE);
    }

    /// Clears the schedule once the drag stops or is no longer active.
    pub fn stop(&mut self) {
        self.next_deadline = None;
    }

    /// Whether a drag tick deadline is currently armed.
    pub fn is_active(&self) -> bool {
        self.next_deadline.is_some()
    }

    /// Deadline the event loop should wait for, or `None` when no drag tick
    /// is pending.
    pub fn next_deadline(&self) -> Option<Instant> {
        self.next_deadline
    }

    /// Whether a drag tick is due at `now` (`now >= deadline`). Repeated
    /// checks never mutate the deadline; `now == deadline` counts as due.
    pub fn is_due(&self, now: Instant) -> bool {
        match self.next_deadline {
            Some(deadline) => now >= deadline,
            None => false,
        }
    }

    /// Advances the schedule after a drag tick actually executed at `now`.
    ///
    /// Calling this before the deadline (or while idle) is a no-op. Otherwise
    /// the next deadline is the first slot on the fixed cadence grid strictly
    /// after `now`, so late ticks neither drift nor flood missed ticks.
    pub fn advance_after_tick(&mut self, now: Instant) {
        let Some(deadline) = self.next_deadline else {
            return;
        };
        if now < deadline {
            return;
        }
        let behind = now.saturating_duration_since(deadline);
        let steps =
            (behind.as_nanos() / DRAG_TICK_CADENCE.as_nanos() + 1).min(u32::MAX as u128) as u32;
        let advance = DRAG_TICK_CADENCE.saturating_mul(steps);
        let next = deadline
            .checked_add(advance)
            .unwrap_or(now + DRAG_TICK_CADENCE);
        self.next_deadline = Some(next);
    }
}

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

/// Latch-aware drag finish check for macOS trackpads. Under macOS three-finger
/// drag, `NSEvent::pressedMouseButtons() & 1` stays 0 for the whole gesture, so
/// only treat `pointer_down == false` as a release once a physical button
/// press was actually observed during this drag; three-finger drags finish via
/// the WebView `drag_end` IPC or the safety timeout.
pub fn drag_should_finish_with_button_latch(
    elapsed_ms: f64,
    pointer_down: bool,
    saw_button_down: bool,
) -> bool {
    if !elapsed_ms.is_finite() || elapsed_ms > DRAG_TIMEOUT_MS as f64 {
        return true;
    }
    saw_button_down && !pointer_down
}

/// Whether a WebView `drag_end` IPC should finish the drag immediately. The
/// native side calls this only after confirming the physical button is no
/// longer held.
pub fn drag_end_should_finish(pointer_down: bool) -> bool {
    !pointer_down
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
    fn button_latch_preserves_macos_three_finger_drag() {
        // Three-finger drag never sets physical left-button bit 0, so it keeps
        // running until drag_end IPC or the safety timeout.
        assert!(!drag_should_finish_with_button_latch(0.0, false, false));
        assert!(!drag_should_finish_with_button_latch(16.0, false, false));
        assert!(!drag_should_finish_with_button_latch(5_000.0, false, false));
        assert!(!drag_should_finish_with_button_latch(
            DRAG_TIMEOUT_MS as f64,
            false,
            false
        ));
        // The 30s safety timeout still ends an orphaned three-finger drag.
        assert!(drag_should_finish_with_button_latch(
            DRAG_TIMEOUT_MS as f64 + 0.001,
            false,
            false
        ));
        // Non-finite elapsed values are treated as timed out.
        assert!(drag_should_finish_with_button_latch(f64::NAN, false, false));
        assert!(drag_should_finish_with_button_latch(
            f64::INFINITY,
            false,
            false
        ));
        // A physical click-drag latches button-down and finishes on release.
        assert!(!drag_should_finish_with_button_latch(16.0, true, true));
        assert!(drag_should_finish_with_button_latch(16.0, false, true));
        // A gesture that started with the button held but never saw it pressed
        // again still finishes once the button is released.
        assert!(drag_should_finish_with_button_latch(100.0, false, true));
    }

    #[test]
    fn drag_end_finishes_only_when_physical_button_is_up() {
        assert!(drag_end_should_finish(false));
        assert!(!drag_end_should_finish(true));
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

    #[test]
    fn drag_scheduler_starts_armed_and_stops_cleanly() {
        let t0 = Instant::now();
        let mut scheduler = DragTickScheduler::new();
        assert!(!scheduler.is_active());
        assert_eq!(scheduler.next_deadline(), None);
        assert!(!scheduler.is_due(t0));
        // Advancing/stopping while idle are no-ops.
        scheduler.advance_after_tick(t0);
        assert!(!scheduler.is_active());
        scheduler.stop();
        assert!(!scheduler.is_active());

        scheduler.start(t0);
        let deadline = t0 + DRAG_TICK_CADENCE;
        assert!(scheduler.is_active());
        assert_eq!(scheduler.next_deadline(), Some(deadline));
        assert!(!scheduler.is_due(t0));
        assert!(!scheduler.is_due(deadline - Duration::from_nanos(1)));
        assert!(scheduler.is_due(deadline));

        scheduler.stop();
        assert!(!scheduler.is_active());
        assert_eq!(scheduler.next_deadline(), None);
        assert!(!scheduler.is_due(deadline + Duration::from_secs(1)));
        scheduler.advance_after_tick(deadline + Duration::from_secs(1));
        assert!(!scheduler.is_active());

        // Restarting anchors a fresh grid rather than reusing the old one.
        let t1 = t0 + Duration::from_millis(50);
        scheduler.start(t1);
        assert_eq!(scheduler.next_deadline(), Some(t1 + DRAG_TICK_CADENCE));
    }

    #[test]
    fn wait_cancelled_storm_does_not_starve_drag_tick() {
        let start = Instant::now();
        let mut scheduler = DragTickScheduler::new();
        scheduler.start(start);
        let mut expected_deadline = start + DRAG_TICK_CADENCE;
        assert_eq!(scheduler.next_deadline(), Some(expected_deadline));

        // 1ms event-loop wakeups (e.g. tao WaitCancelled while the pointer
        // moves) for 100ms. Polling early must never move the deadline, and
        // the deadline must only move after a tick actually executed.
        let mut ticks = 0usize;
        let mut last_tick = None;
        for ms in 1..=100u64 {
            let now = start + Duration::from_millis(ms);
            if scheduler.is_due(now) {
                ticks += 1;
                last_tick = Some(now);
                assert_eq!(scheduler.next_deadline(), Some(expected_deadline));
                scheduler.advance_after_tick(now);
                expected_deadline += DRAG_TICK_CADENCE;
                assert_eq!(scheduler.next_deadline(), Some(expected_deadline));
            } else {
                // A non-due wakeup leaves the deadline untouched.
                assert_eq!(scheduler.next_deadline(), Some(expected_deadline));
            }
        }
        // Due at 8, 16, ..., 96ms => 12 ticks. A scheduler that reset its
        // deadline on every wakeup would never reach a tick at all.
        assert_eq!(ticks, 12);
        assert_eq!(last_tick, Some(start + Duration::from_millis(96)));
        assert_eq!(
            scheduler.next_deadline(),
            Some(start + Duration::from_millis(104))
        );
    }

    #[test]
    fn high_frequency_polls_before_deadline_never_push_it_out() {
        let start = Instant::now();
        let mut scheduler = DragTickScheduler::new();
        scheduler.start(start);
        let deadline = start + DRAG_TICK_CADENCE;

        // 5000 wakeups 1us apart (8000x the tick rate) plus 0.5ms steps: all
        // of these early polls keep the exact same deadline.
        for step in 1..=5000u64 {
            let now = start + Duration::from_micros(step);
            assert!(now < deadline);
            assert!(!scheduler.is_due(now));
            assert_eq!(scheduler.next_deadline(), Some(deadline));
        }
        for step in 1..16u64 {
            let now = start + Duration::from_micros(step * 500);
            assert!(now < deadline);
            assert!(!scheduler.is_due(now));
            assert_eq!(scheduler.next_deadline(), Some(deadline));
        }
        // Boundary: exactly at the deadline counts as due, even though the
        // event loop may not have received ResumeTimeReached yet.
        assert!(scheduler.is_due(deadline));
        assert_eq!(scheduler.next_deadline(), Some(deadline));
        assert!(!scheduler.is_due(deadline - Duration::from_nanos(1)));
    }

    #[test]
    fn deadline_advances_only_after_executed_tick() {
        let start = Instant::now();
        let mut scheduler = DragTickScheduler::new();
        scheduler.start(start);
        let deadline = start + DRAG_TICK_CADENCE;

        // Calling advance before the tick is due cannot move the deadline.
        scheduler.advance_after_tick(deadline - Duration::from_nanos(1));
        assert_eq!(scheduler.next_deadline(), Some(deadline));

        // Repeated due checks (e.g. MainEventsCleared polling) do not consume
        // the tick until drag_tick has actually run.
        assert!(scheduler.is_due(deadline));
        assert!(scheduler.is_due(deadline + Duration::from_millis(1)));
        assert_eq!(scheduler.next_deadline(), Some(deadline));

        // Only execution advances it, on the fixed grid.
        scheduler.advance_after_tick(deadline + Duration::from_millis(1));
        let next = deadline + DRAG_TICK_CADENCE;
        assert_eq!(scheduler.next_deadline(), Some(next));
        assert!(!scheduler.is_due(next - Duration::from_nanos(1)));
        assert!(scheduler.is_due(next));
    }

    #[test]
    fn late_ticks_keep_fixed_grid_without_drift() {
        let start = Instant::now();
        let mut scheduler = DragTickScheduler::new();
        scheduler.start(start);

        // Each tick runs a little late (jitter up to 2.4ms). Deadlines remain
        // on the 8ms grid rather than drifting by the accumulated lateness.
        for tick in 1..=50u64 {
            let grid = start + DRAG_TICK_CADENCE * tick as u32;
            let late = Duration::from_micros((tick % 7) * 400);
            let now = grid + late;
            assert!(scheduler.is_due(now));
            scheduler.advance_after_tick(now);
            assert_eq!(
                scheduler.next_deadline(),
                Some(start + DRAG_TICK_CADENCE * (tick as u32 + 1))
            );
        }
        assert_eq!(
            scheduler.next_deadline(),
            Some(start + DRAG_TICK_CADENCE * 51)
        );
    }

    #[test]
    fn long_continuous_drag_keeps_stable_cadence() {
        let start = Instant::now();
        let mut scheduler = DragTickScheduler::new();
        scheduler.start(start);
        let mut ticks = 0u64;
        let mut now = start + DRAG_TICK_CADENCE;
        // Exactly-on-cadence ticks for 1000 frames (~8s at 120Hz).
        while ticks < 1000 {
            assert_eq!(
                scheduler.next_deadline(),
                Some(start + DRAG_TICK_CADENCE * (ticks as u32 + 1))
            );
            assert!(scheduler.is_due(now));
            scheduler.advance_after_tick(now);
            ticks += 1;
            now += DRAG_TICK_CADENCE;
        }
        assert_eq!(ticks, 1000);
        assert_eq!(
            scheduler.next_deadline(),
            Some(start + DRAG_TICK_CADENCE * 1001)
        );
    }

    #[test]
    fn stalled_loop_skips_missed_slots_without_catch_up_burst() {
        let start = Instant::now();
        let mut scheduler = DragTickScheduler::new();
        scheduler.start(start);
        let deadline = start + DRAG_TICK_CADENCE;

        // Event loop stalls for 92ms past the first deadline: at +100ms the
        // pending tick runs once, and the next deadline jumps to the next grid
        // slot after now (+104ms) instead of firing missed slots back-to-back.
        let stalled_at = start + Duration::from_millis(100);
        assert!(scheduler.is_due(stalled_at));
        scheduler.advance_after_tick(stalled_at);
        assert_eq!(
            scheduler.next_deadline(),
            Some(start + Duration::from_millis(104))
        );
        assert!(!scheduler.is_due(stalled_at + Duration::from_millis(3)));
        assert!(scheduler.is_due(start + Duration::from_millis(104)));

        // Exact multiple of the cadence: when behind == cadence, skip the
        // already-missed slot and stay strictly ahead of now.
        let mut scheduler = DragTickScheduler::new();
        scheduler.start(start);
        let now = deadline + DRAG_TICK_CADENCE;
        scheduler.advance_after_tick(now);
        assert_eq!(
            scheduler.next_deadline(),
            Some(start + DRAG_TICK_CADENCE * 3)
        );
        assert!(scheduler.next_deadline().unwrap() > now);
    }
}
