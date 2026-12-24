//! Pure geometry for the island window.
//!
//! Platforms report a work area in their native coordinate space (physical
//! pixels on Windows, points on macOS) plus a scale factor, and we convert a
//! layout expressed in logical/CSS pixels into that space. All sizes and
//! positions are clamped inside the current monitor work area so the capsule
//! and hover card never bleed past an edge or onto a neighbouring display.

use crate::protocol::{DockEdge, MAX_ITEMS_IN_CAPSULE};

/// Transparent padding around the visual capsule (room for glow/shadow).
pub const SHADOW_PAD: f64 = 6.0;
/// Visible vertical capsule width / top capsule height.
pub const CAPSULE_THICKNESS: f64 = 60.0;
/// Inner padding at both ends of the capsule.
pub const CAPSULE_PAD: f64 = 10.0;
/// Per-item slot along the capsule's long axis.
pub const SLOT: f64 = 44.0;
/// Slot length when there are no items (idle pill).
pub const IDLE_SLOT: f64 = 36.0;
/// Hover details card.
pub const CARD_WIDTH: f64 = 336.0;
pub const CARD_HEIGHT: f64 = 336.0;
/// Gap between capsule and hover card.
pub const CARD_GAP: f64 = 6.0;
/// Minimum distance between the window and the work-area edges.
pub const EDGE_MARGIN: f64 = 10.0;

/// A rectangle in platform-native coordinates (may have negative origin on
/// multi-monitor setups).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WorkArea {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl WorkArea {
    pub fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Self {
            x,
            y,
            width: width.max(1.0),
            height: height.max(1.0),
        }
    }

    pub fn right(&self) -> f64 {
        self.x + self.width
    }

    pub fn bottom(&self) -> f64 {
        self.y + self.height
    }

    pub fn center(&self) -> (f64, f64) {
        (self.x + self.width / 2.0, self.y + self.height / 2.0)
    }
}

/// Pixel/integer rectangle in platform coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PixelRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl PixelRect {
    pub fn right(&self) -> f64 {
        self.x as f64 + self.width as f64
    }

    pub fn bottom(&self) -> f64 {
        self.y as f64 + self.height as f64
    }

    pub fn center(&self) -> (f64, f64) {
        (
            self.x as f64 + self.width as f64 / 2.0,
            self.y as f64 + self.height as f64 / 2.0,
        )
    }
}

/// Logical window size for a given edge, expansion state and item count.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LogicalSize {
    pub width: f64,
    pub height: f64,
}

/// Number of glyph slots drawn inside the capsule (items capped, plus a
/// single overflow "+N" slot when there are more than `MAX_ITEMS_IN_CAPSULE`).
pub fn capsule_slots(item_count: usize) -> usize {
    if item_count == 0 {
        0
    } else if item_count > MAX_ITEMS_IN_CAPSULE {
        MAX_ITEMS_IN_CAPSULE + 1
    } else {
        item_count
    }
}

/// Length of the capsule's long axis in logical px.
pub fn capsule_long_length(item_count: usize) -> f64 {
    let slots = capsule_slots(item_count);
    if slots == 0 {
        CAPSULE_PAD * 2.0 + IDLE_SLOT
    } else {
        CAPSULE_PAD * 2.0 + slots as f64 * SLOT
    }
}

pub fn logical_window_size(edge: DockEdge, expanded: bool, item_count: usize) -> LogicalSize {
    let long = capsule_long_length(item_count);
    let thickness = CAPSULE_THICKNESS;
    match (edge, expanded) {
        (DockEdge::Left | DockEdge::Right, false) => LogicalSize {
            width: SHADOW_PAD * 2.0 + thickness,
            height: SHADOW_PAD * 2.0 + long,
        },
        (DockEdge::Top, false) => LogicalSize {
            width: SHADOW_PAD * 2.0 + long,
            height: SHADOW_PAD * 2.0 + thickness,
        },
        (DockEdge::Left | DockEdge::Right, true) => LogicalSize {
            width: SHADOW_PAD * 2.0 + CARD_WIDTH + CARD_GAP + thickness,
            height: SHADOW_PAD * 2.0 + long.max(CARD_HEIGHT),
        },
        (DockEdge::Top, true) => LogicalSize {
            width: SHADOW_PAD * 2.0 + long.max(CARD_WIDTH),
            height: SHADOW_PAD * 2.0 + thickness + CARD_GAP + CARD_HEIGHT,
        },
    }
}

fn clamp_axis(raw: f64, work_start: f64, work_len: f64, margin: f64, size: f64) -> f64 {
    let min = work_start + margin;
    let max = work_start + work_len - margin - size;
    if max >= min {
        raw.max(min).min(max)
    } else if size >= work_len {
        // Larger than the whole work area: anchor at its start so the top-left
        // corner stays visible instead of drifting off-screen.
        work_start
    } else {
        // Fits, but not with the full margin on both sides: centre inside.
        (work_start + (work_len - size) / 2.0)
            .max(work_start)
            .min(work_start + work_len - size)
    }
}

fn to_pixel_size(logical: f64, scale: f64) -> u32 {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    (logical * scale).round().max(1.0) as u32
}

/// Place the window for the requested edge/state inside `work`.
///
/// - `left` / `right`: vertically centred in the work area, hugging that edge.
/// - `top`: horizontally centred, hugging the top edge.
/// - Expanded windows grow *away* from the edge (card toward screen centre)
///   while the capsule keeps hugging its docked edge.
pub fn place(
    edge: DockEdge,
    expanded: bool,
    item_count: usize,
    work: WorkArea,
    scale: f64,
) -> PixelRect {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let logical = logical_window_size(edge, expanded, item_count);
    let width = to_pixel_size(logical.width, scale);
    let height = to_pixel_size(logical.height, scale);
    let margin = (EDGE_MARGIN * scale).round().max(0.0);
    let w = width as f64;
    let h = height as f64;

    let min_x = work.x + margin;
    let max_x = work.right() - margin - w;
    let min_y = work.y + margin;

    let centered_x = work.x + (work.width - w) / 2.0;
    let centered_y = work.y + (work.height - h) / 2.0;

    let (raw_x, raw_y) = match edge {
        DockEdge::Left => (min_x, centered_y),
        DockEdge::Right => (max_x, centered_y),
        DockEdge::Top => (centered_x, min_y),
    };

    let x = clamp_axis(raw_x, work.x, work.width, margin, w).round();
    let y = clamp_axis(raw_y, work.y, work.height, margin, h).round();
    PixelRect {
        x: x as i32,
        y: y as i32,
        width: width.max(1),
        height: height.max(1),
    }
}

/// Pick the nearest allowed dock edge (left, right or top) for a dragged
/// window whose centre is at `(cx, cy)` in the same space as `work`.
pub fn nearest_edge(cx: f64, cy: f64, work: WorkArea) -> DockEdge {
    let dl = (cx - work.x).abs();
    let dr = (cx - work.right()).abs();
    let dt = (cy - work.y).abs();
    // Prefer top when its distance ties or is smallest; then left, then right.
    if dt <= dl && dt <= dr {
        DockEdge::Top
    } else if dl <= dr {
        DockEdge::Left
    } else {
        DockEdge::Right
    }
}

/// Convert window centre (in platform coordinates) to a dock edge.
pub fn nearest_edge_for_rect(rect: PixelRect, work: WorkArea) -> DockEdge {
    let (cx, cy) = rect.center();
    nearest_edge(cx, cy, work)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(x: f64, y: f64, w: f64, h: f64) -> WorkArea {
        WorkArea::new(x, y, w, h)
    }

    #[test]
    fn slot_count_caps_and_overflows() {
        assert_eq!(capsule_slots(0), 0);
        assert_eq!(capsule_slots(1), 1);
        assert_eq!(capsule_slots(8), 8);
        assert_eq!(capsule_slots(9), 9);
        assert_eq!(capsule_slots(50), 9);
        assert_eq!(capsule_long_length(0), 56.0);
        assert_eq!(capsule_long_length(1), 64.0);
        assert_eq!(capsule_long_length(8), 372.0);
        assert_eq!(capsule_long_length(50), 416.0);
    }

    #[test]
    fn collapsed_sizes_follow_edge() {
        let right = logical_window_size(DockEdge::Right, false, 3);
        assert_eq!(
            right,
            LogicalSize {
                width: 72.0,
                height: 164.0
            }
        );
        let top = logical_window_size(DockEdge::Top, false, 3);
        assert_eq!(
            top,
            LogicalSize {
                width: 164.0,
                height: 72.0
            }
        );
    }

    #[test]
    fn expanded_sizes_include_card() {
        let right = logical_window_size(DockEdge::Right, true, 1);
        assert_eq!(
            right,
            LogicalSize {
                width: 414.0,
                height: 348.0
            }
        );
        let top = logical_window_size(DockEdge::Top, true, 1);
        assert_eq!(
            top,
            LogicalSize {
                width: 348.0,
                height: 414.0
            }
        );
        // Long capsules win over the card height.
        let tall = logical_window_size(DockEdge::Right, true, 12);
        assert_eq!(tall.height, 416.0 + 12.0);
    }

    #[test]
    fn right_dock_is_centered_vertically_and_hugs_right_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Right, false, 3, w, 1.0);
        assert_eq!(r.width, 72);
        assert_eq!(r.height, 164);
        assert_eq!(r.x, 1920 - 10 - 72);
        assert_eq!(r.y, ((1040.0_f64 - 164.0) / 2.0).round() as i32);
    }

    #[test]
    fn left_dock_hugs_left_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Left, false, 1, w, 1.0);
        assert_eq!(r.x, 10);
        assert_eq!(r.width, 72);
        assert_eq!(r.height, 76);
    }

    #[test]
    fn top_dock_is_centered_horizontally() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Top, false, 3, w, 1.0);
        assert_eq!(r.y, 10);
        assert_eq!(r.height, 72);
        assert_eq!(r.x, ((1920.0_f64 - 164.0) / 2.0).round() as i32);
    }

    #[test]
    fn expanded_right_keeps_right_edge_and_grows_left() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let collapsed = place(DockEdge::Right, false, 1, w, 1.0);
        let expanded = place(DockEdge::Right, true, 1, w, 1.0);
        assert_eq!(
            expanded.x + expanded.width as i32,
            collapsed.x + collapsed.width as i32
        );
        assert_eq!(expanded.width, 414);
        assert_eq!(expanded.height, 348);
        assert!(expanded.x < collapsed.x);
    }

    #[test]
    fn expanded_left_keeps_left_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let expanded = place(DockEdge::Left, true, 2, w, 1.0);
        assert_eq!(expanded.x, 10);
    }

    #[test]
    fn expanded_top_keeps_top_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let expanded = place(DockEdge::Top, true, 2, w, 1.0);
        assert_eq!(expanded.y, 10);
        assert_eq!(expanded.height, 414);
    }

    #[test]
    fn mixed_dpi_scales_sizes_and_margins() {
        let w = work(0.0, 0.0, 2560.0, 1400.0);
        let r125 = place(DockEdge::Right, false, 3, w, 1.25);
        // 72*1.25=90, 164*1.25=205, margin 12.5 -> 13
        assert_eq!(r125.width, 90);
        assert_eq!(r125.height, 205);
        assert_eq!(r125.x, 2560 - 13 - 90);
        let r150 = place(DockEdge::Top, false, 3, w, 1.5);
        assert_eq!(r150.height, 108);
        assert_eq!(r150.width, 246);
        assert_eq!(r150.y, 15);
    }

    #[test]
    fn negative_origin_monitor_is_supported() {
        let w = work(-1920.0, -200.0, 1920.0, 1080.0);
        let left = place(DockEdge::Left, false, 1, w, 1.0);
        assert_eq!(left.x, -1910);
        let right = place(DockEdge::Right, false, 1, w, 1.0);
        assert_eq!(right.x, -10 - 72);
        let top = place(DockEdge::Top, false, 1, w, 1.0);
        assert_eq!(top.y, -190);
        assert!(left.y >= -190);
        assert!(right.y >= -190);
    }

    #[test]
    fn tiny_work_area_is_clamped_without_overflowing() {
        let w = work(0.0, 0.0, 200.0, 120.0);
        let r = place(DockEdge::Right, true, 4, w, 1.0);
        // Larger than the work area: centered and kept inside.
        assert!(r.x >= 0);
        assert!(r.y >= 0);
        assert!(r.x <= 200);
        assert!(r.y <= 120);
    }

    #[test]
    fn nearest_edge_picks_closest_side() {
        let w = work(0.0, 0.0, 1000.0, 800.0);
        assert_eq!(nearest_edge(20.0, 400.0, w), DockEdge::Left);
        assert_eq!(nearest_edge(980.0, 400.0, w), DockEdge::Right);
        assert_eq!(nearest_edge(500.0, 20.0, w), DockEdge::Top);
        // Dragged below the work area: left and right tie as closest edges.
        assert_eq!(nearest_edge(500.0, 900.0, w), DockEdge::Left);
    }

    #[test]
    fn nearest_edge_handles_negative_origin() {
        let w = work(-1920.0, 0.0, 1920.0, 1080.0);
        assert_eq!(nearest_edge(-1900.0, 500.0, w), DockEdge::Left);
        assert_eq!(nearest_edge(-50.0, 500.0, w), DockEdge::Right);
        assert_eq!(nearest_edge(-960.0, 10.0, w), DockEdge::Top);
    }
}
