//! Pure geometry for the island window.
//!
//! Platforms report a work area in their native coordinate space (physical
//! pixels on Windows, points on macOS) plus a scale factor, and we convert a
//! layout expressed in logical/CSS pixels into that space. All sizes and
//! positions are clamped inside the current monitor work area so the capsule
//! and hover card never bleed past an edge or onto a neighbouring display.

use crate::protocol::{CustomPosition, DockEdge, MAX_ITEMS_IN_CAPSULE};

/// Base dimensions at the default 0.8 display scale (logical/CSS px).
pub const DEFAULT_UI_SCALE: f64 = 0.8;
pub const SHADOW_PAD: f64 = 6.0;
pub const CAPSULE_THICKNESS_AT_DEFAULT: f64 = 48.0;
pub const CAPSULE_PAD_AT_DEFAULT: f64 = 8.0;
pub const SLOT_AT_DEFAULT: f64 = 36.0;
pub const AVATAR_AT_DEFAULT: f64 = 28.0;
pub const IDLE_SLOT_AT_DEFAULT: f64 = 30.0;
pub const BADGE_AT_DEFAULT: f64 = 13.0;
pub const CARD_SIZE_AT_SCALE_ONE: f64 = 336.0;
pub const CARD_GAP: f64 = 6.0;
pub const EDGE_MARGIN_AT_SCALE_ONE: f64 = 10.0;

/// Integer logical-pixel dimensions derived from the display scale (0.6..1.3).
///
/// The 0.8 reference values match the Owner-approved smaller default:
/// thickness 48, padding 8, slot 36, avatar 28, idle slot 30, badge 13.
/// Other scales use the same ratio `scale / 0.8` with nearest-integer
/// rounding so 0.6 / 0.8 / 1.0 / 1.3 grow monotonically and stay consistent
/// with the window geometry (layout and injected CSS share these numbers).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScaledMetrics {
    pub capsule_thickness: i32,
    pub capsule_pad: i32,
    pub slot: i32,
    pub avatar: i32,
    pub idle_slot: i32,
    pub badge: i32,
    pub shadow_pad: i32,
    pub card_gap: i32,
    pub edge_margin: i32,
    pub card_width: i32,
    pub card_height: i32,
    pub card_scale: f64,
}

impl ScaledMetrics {
    pub fn for_scale(ui_scale: f64) -> Self {
        let scale = if ui_scale.is_finite() && ui_scale > 0.0 {
            ui_scale.clamp(0.6, 1.3)
        } else {
            DEFAULT_UI_SCALE
        };
        let ratio = scale / DEFAULT_UI_SCALE;
        let scaled = |base: f64| -> i32 { (base * ratio).round().max(1.0) as i32 };
        // Card dimensions grow monotonically with the island scale while
        // staying within comfortable bounds (0.73x at 0.6 .. 1.15x at 1.3).
        let card_scale = 0.85 + (scale - DEFAULT_UI_SCALE) * 0.6;
        let card_dim = (CARD_SIZE_AT_SCALE_ONE * card_scale).round().max(1.0) as i32;
        Self {
            capsule_thickness: scaled(CAPSULE_THICKNESS_AT_DEFAULT),
            capsule_pad: scaled(CAPSULE_PAD_AT_DEFAULT),
            slot: scaled(SLOT_AT_DEFAULT),
            avatar: scaled(AVATAR_AT_DEFAULT),
            idle_slot: scaled(IDLE_SLOT_AT_DEFAULT),
            badge: scaled(BADGE_AT_DEFAULT),
            shadow_pad: SHADOW_PAD as i32,
            card_gap: CARD_GAP as i32,
            edge_margin: (EDGE_MARGIN_AT_SCALE_ONE * scale).round().max(1.0) as i32,
            card_width: card_dim,
            card_height: card_dim,
            card_scale,
        }
    }

    pub fn default() -> Self {
        Self::for_scale(DEFAULT_UI_SCALE)
    }

    /// Logical length of the capsule's long axis for `item_count` items.
    pub fn capsule_long_length(&self, item_count: usize) -> f64 {
        let slots = capsule_slots(item_count);
        let pad = self.capsule_pad as f64;
        if slots == 0 {
            pad * 2.0 + self.idle_slot as f64
        } else {
            pad * 2.0 + slots as f64 * self.slot as f64
        }
    }

    pub fn logical_window_size(
        &self,
        edge: DockEdge,
        expanded: bool,
        item_count: usize,
    ) -> LogicalSize {
        let shadow = self.shadow_pad as f64;
        let thickness = self.capsule_thickness as f64;
        let long = self.capsule_long_length(item_count);
        let card_w = self.card_width as f64;
        let card_h = self.card_height as f64;
        let gap = self.card_gap as f64;
        match (edge, expanded) {
            (DockEdge::Left | DockEdge::Right, false) => LogicalSize {
                width: shadow * 2.0 + thickness,
                height: shadow * 2.0 + long,
            },
            (DockEdge::Top, false) => LogicalSize {
                width: shadow * 2.0 + long,
                height: shadow * 2.0 + thickness,
            },
            (DockEdge::Left | DockEdge::Right, true) => LogicalSize {
                width: shadow * 2.0 + card_w + gap + thickness,
                height: shadow * 2.0 + long.max(card_h),
            },
            (DockEdge::Top, true) => LogicalSize {
                width: shadow * 2.0 + long.max(card_w),
                height: shadow * 2.0 + thickness + gap + card_h,
            },
        }
    }
}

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

/// Which side of the capsule the hover card opens toward.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CardSide {
    Left,
    Right,
    Top,
    Bottom,
}

impl CardSide {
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

/// Complete placement result including the card direction and capsule geometry.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Placement {
    pub rect: PixelRect,
    pub card_side: CardSide,
    /// Capsule visual rectangle relative to the window's top-left (logical px).
    pub capsule_x: f64,
    pub capsule_y: f64,
    pub capsule_width: f64,
    pub capsule_height: f64,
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

/// Length of the capsule's long axis in logical px at the default 0.8 scale.
pub fn capsule_long_length(item_count: usize) -> f64 {
    ScaledMetrics::default().capsule_long_length(item_count)
}

pub fn logical_window_size(edge: DockEdge, expanded: bool, item_count: usize) -> LogicalSize {
    ScaledMetrics::default().logical_window_size(edge, expanded, item_count)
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

/// Free placement stays strictly inside the work area with no extra snap margin.
fn clamp_free_axis(raw: f64, work_start: f64, work_len: f64, size: f64) -> f64 {
    let max = work_start + work_len - size;
    if max < work_start {
        work_start
    } else {
        raw.max(work_start).min(max)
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

fn valid_dpi(scale: f64) -> f64 {
    if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    }
}

pub fn default_card_side(edge: DockEdge) -> CardSide {
    match edge {
        DockEdge::Left => CardSide::Right,
        DockEdge::Right => CardSide::Left,
        DockEdge::Top => CardSide::Bottom,
    }
}

fn normalized_card_side(edge: DockEdge, card_side: CardSide) -> CardSide {
    if edge.is_vertical() {
        if matches!(card_side, CardSide::Left | CardSide::Right) {
            card_side
        } else {
            default_card_side(edge)
        }
    } else if matches!(card_side, CardSide::Top | CardSide::Bottom) {
        card_side
    } else {
        default_card_side(edge)
    }
}

/// Visual capsule rectangle relative to the window top-left, in logical px.
pub fn capsule_rect_logical(
    edge: DockEdge,
    expanded: bool,
    item_count: usize,
    metrics: &ScaledMetrics,
    card_side: CardSide,
) -> (f64, f64, f64, f64) {
    let side = normalized_card_side(edge, card_side);
    let shadow = metrics.shadow_pad as f64;
    let thickness = metrics.capsule_thickness as f64;
    let long = metrics.capsule_long_length(item_count);
    let gap = metrics.card_gap as f64;
    match (edge, expanded) {
        (DockEdge::Left | DockEdge::Right, false) => (shadow, shadow, thickness, long),
        (DockEdge::Top, false) => (shadow, shadow, long, thickness),
        (DockEdge::Left | DockEdge::Right, true) => {
            let card_w = metrics.card_width as f64;
            let card_h = metrics.card_height as f64;
            let inner_h = long.max(card_h);
            let x = match side {
                CardSide::Left => shadow + card_w + gap,
                _ => shadow,
            };
            let y = shadow + (inner_h - long) / 2.0;
            (x, y, thickness, long)
        }
        (DockEdge::Top, true) => {
            let card_w = metrics.card_width as f64;
            let card_h = metrics.card_height as f64;
            let inner_w = long.max(card_w);
            let x = shadow + (inner_w - long) / 2.0;
            let y = match side {
                CardSide::Top => shadow + card_h + gap,
                _ => shadow,
            };
            (x, y, long, thickness)
        }
    }
}

/// Chooses the card side from a free anchor's capsule center relative to the
/// work-area center: right half -> card left, left half -> right; top half ->
/// card below, bottom half -> above.
pub fn card_side_for_anchor(
    edge: DockEdge,
    item_count: usize,
    work: WorkArea,
    dpi_scale: f64,
    metrics: &ScaledMetrics,
    position: Option<CustomPosition>,
) -> CardSide {
    let Some(pos) = position else {
        return default_card_side(edge);
    };
    let dpi = valid_dpi(dpi_scale);
    let logical = metrics.logical_window_size(edge, false, item_count);
    let w = to_pixel_size(logical.width, dpi) as f64;
    let h = to_pixel_size(logical.height, dpi) as f64;
    let ax = clamp_free_axis(pos.x, work.x, work.width, w);
    let ay = clamp_free_axis(pos.y, work.y, work.height, h);
    let (off_x, off_y, cap_w, cap_h) =
        capsule_rect_logical(edge, false, item_count, metrics, default_card_side(edge));
    let cx = ax + off_x * dpi + cap_w * dpi / 2.0;
    let cy = ay + off_y * dpi + cap_h * dpi / 2.0;
    let (mid_x, mid_y) = work.center();
    if edge.is_vertical() {
        if cx >= mid_x {
            CardSide::Left
        } else {
            CardSide::Right
        }
    } else if cy <= mid_y {
        CardSide::Bottom
    } else {
        CardSide::Top
    }
}

/// Full placement for current edge/position/scale. The returned window rect is
/// in platform coordinates; `card_side` and capsule offsets are in logical px.
pub fn place_detailed(
    edge: DockEdge,
    expanded: bool,
    item_count: usize,
    work: WorkArea,
    dpi_scale: f64,
    ui_scale: f64,
    position: Option<CustomPosition>,
) -> Placement {
    let dpi = valid_dpi(dpi_scale);
    let metrics = ScaledMetrics::for_scale(ui_scale);
    let card_side = card_side_for_anchor(edge, item_count, work, dpi, &metrics, position);
    let card_side = normalized_card_side(edge, card_side);
    let logical = metrics.logical_window_size(edge, expanded, item_count);
    let width = to_pixel_size(logical.width, dpi);
    let height = to_pixel_size(logical.height, dpi);
    let w = width as f64;
    let h = height as f64;

    let (x, y) = if let Some(pos) = position {
        let collapsed = metrics.logical_window_size(edge, false, item_count);
        let cw = to_pixel_size(collapsed.width, dpi) as f64;
        let ch = to_pixel_size(collapsed.height, dpi) as f64;
        let ax = clamp_free_axis(pos.x, work.x, work.width, cw);
        let ay = clamp_free_axis(pos.y, work.y, work.height, ch);
        if !expanded {
            (ax.round(), ay.round())
        } else {
            let (c0x, c0y, _, _) =
                capsule_rect_logical(edge, false, item_count, &metrics, card_side);
            let (c1x, c1y, _, _) =
                capsule_rect_logical(edge, true, item_count, &metrics, card_side);
            let base_x = ax.round();
            let base_y = ay.round();
            let capsule_px = base_x + (c0x * dpi).round();
            let capsule_py = base_y + (c0y * dpi).round();
            let raw_x = capsule_px - (c1x * dpi).round();
            let raw_y = capsule_py - (c1y * dpi).round();
            (
                clamp_free_axis(raw_x, work.x, work.width, w).round(),
                clamp_free_axis(raw_y, work.y, work.height, h).round(),
            )
        }
    } else {
        let margin = (metrics.edge_margin as f64 * dpi).round().max(0.0);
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
        (
            clamp_axis(raw_x, work.x, work.width, margin, w).round(),
            clamp_axis(raw_y, work.y, work.height, margin, h).round(),
        )
    };

    let (cap_x, cap_y, cap_w, cap_h) =
        capsule_rect_logical(edge, expanded, item_count, &metrics, card_side);
    Placement {
        rect: PixelRect {
            x: x as i32,
            y: y as i32,
            width: width.max(1),
            height: height.max(1),
        },
        card_side,
        capsule_x: cap_x,
        capsule_y: cap_y,
        capsule_width: cap_w,
        capsule_height: cap_h,
    }
}

/// Place the window for the requested edge/state inside `work` (default 0.8 UI
/// scale, no free position). Kept for tests and edge docking callers.
pub fn place(
    edge: DockEdge,
    expanded: bool,
    item_count: usize,
    work: WorkArea,
    scale: f64,
) -> PixelRect {
    place_detailed(
        edge,
        expanded,
        item_count,
        work,
        scale,
        DEFAULT_UI_SCALE,
        None,
    )
    .rect
}

/// Convenience wrapper returning only the window rectangle with free position.
pub fn place_with_position(
    edge: DockEdge,
    expanded: bool,
    item_count: usize,
    work: WorkArea,
    dpi_scale: f64,
    ui_scale: f64,
    position: Option<CustomPosition>,
) -> PixelRect {
    place_detailed(
        edge, expanded, item_count, work, dpi_scale, ui_scale, position,
    )
    .rect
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

/// Convert window centre (in platform coordinates) to a dock edge. Edge-snap
/// callers may still use this; free dragging intentionally does not.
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
        // 0.8 reference: pad 8*2, idle 30, slot 36.
        assert_eq!(capsule_long_length(0), 46.0);
        assert_eq!(capsule_long_length(1), 52.0);
        assert_eq!(capsule_long_length(8), 304.0);
        assert_eq!(capsule_long_length(50), 340.0);
    }

    #[test]
    fn collapsed_sizes_follow_edge() {
        let right = logical_window_size(DockEdge::Right, false, 3);
        assert_eq!(
            right,
            LogicalSize {
                width: 60.0,
                height: 136.0
            }
        );
        let top = logical_window_size(DockEdge::Top, false, 3);
        assert_eq!(
            top,
            LogicalSize {
                width: 136.0,
                height: 60.0
            }
        );
    }

    #[test]
    fn expanded_sizes_include_card() {
        let right = logical_window_size(DockEdge::Right, true, 1);
        assert_eq!(
            right,
            LogicalSize {
                width: 352.0,
                height: 298.0
            }
        );
        let top = logical_window_size(DockEdge::Top, true, 1);
        assert_eq!(
            top,
            LogicalSize {
                width: 298.0,
                height: 352.0
            }
        );
        // Long capsules win over the card height (9 slots at 12 items).
        let tall = logical_window_size(DockEdge::Right, true, 12);
        assert_eq!(tall.height, 340.0 + 12.0);
    }

    #[test]
    fn right_dock_is_centered_vertically_and_hugs_right_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Right, false, 3, w, 1.0);
        assert_eq!(r.width, 60);
        assert_eq!(r.height, 136);
        assert_eq!(r.x, 1920 - 8 - 60);
        assert_eq!(r.y, ((1040.0_f64 - 136.0) / 2.0).round() as i32);
    }

    #[test]
    fn left_dock_hugs_left_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Left, false, 1, w, 1.0);
        assert_eq!(r.x, 8);
        assert_eq!(r.width, 60);
        assert_eq!(r.height, 64);
    }

    #[test]
    fn top_dock_is_centered_horizontally() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Top, false, 3, w, 1.0);
        assert_eq!(r.y, 8);
        assert_eq!(r.height, 60);
        assert_eq!(r.x, ((1920.0_f64 - 136.0) / 2.0).round() as i32);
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
        assert_eq!(expanded.width, 352);
        assert_eq!(expanded.height, 298);
        assert!(expanded.x < collapsed.x);
    }

    #[test]
    fn expanded_left_keeps_left_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let expanded = place(DockEdge::Left, true, 2, w, 1.0);
        assert_eq!(expanded.x, 8);
    }

    #[test]
    fn expanded_top_keeps_top_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let expanded = place(DockEdge::Top, true, 2, w, 1.0);
        assert_eq!(expanded.y, 8);
        assert_eq!(expanded.height, 352);
    }

    #[test]
    fn mixed_dpi_scales_sizes_and_margins() {
        let w = work(0.0, 0.0, 2560.0, 1400.0);
        let r125 = place(DockEdge::Right, false, 3, w, 1.25);
        // 60*1.25=75, 136*1.25=170, margin 8*1.25=10
        assert_eq!(r125.width, 75);
        assert_eq!(r125.height, 170);
        assert_eq!(r125.x, 2560 - 10 - 75);
        let r150 = place(DockEdge::Top, false, 3, w, 1.5);
        // 136*1.5=204, 60*1.5=90, margin 8*1.5=12
        assert_eq!(r150.height, 90);
        assert_eq!(r150.width, 204);
        assert_eq!(r150.y, 12);
    }

    #[test]
    fn negative_origin_monitor_is_supported() {
        let w = work(-1920.0, -200.0, 1920.0, 1080.0);
        let left = place(DockEdge::Left, false, 1, w, 1.0);
        assert_eq!(left.x, -1912);
        let right = place(DockEdge::Right, false, 1, w, 1.0);
        assert_eq!(right.x, -8 - 60);
        let top = place(DockEdge::Top, false, 1, w, 1.0);
        assert_eq!(top.y, -192);
        assert!(left.y >= -192);
        assert!(right.y >= -192);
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

    #[test]
    fn scaled_metrics_exact_reference_and_monotonic_scales() {
        let at80 = ScaledMetrics::for_scale(0.8);
        assert_eq!(at80.capsule_thickness, 48);
        assert_eq!(at80.capsule_pad, 8);
        assert_eq!(at80.slot, 36);
        assert_eq!(at80.avatar, 28);
        assert_eq!(at80.idle_slot, 30);
        assert_eq!(at80.badge, 13);
        assert_eq!(at80.shadow_pad, 6);
        assert_eq!(at80.card_gap, 6);
        assert_eq!(at80.edge_margin, 8);
        assert_eq!(at80.card_width, 286);
        assert_eq!(at80.card_height, 286);

        let at60 = ScaledMetrics::for_scale(0.6);
        assert_eq!(
            (
                at60.capsule_thickness,
                at60.capsule_pad,
                at60.slot,
                at60.avatar,
                at60.idle_slot,
                at60.badge,
                at60.edge_margin,
                at60.card_width
            ),
            (36, 6, 27, 21, 22, 10, 6, 245)
        );
        let at100 = ScaledMetrics::for_scale(1.0);
        assert_eq!(
            (
                at100.capsule_thickness,
                at100.capsule_pad,
                at100.slot,
                at100.avatar,
                at100.idle_slot,
                at100.badge,
                at100.edge_margin,
                at100.card_width
            ),
            (60, 10, 45, 35, 38, 16, 10, 326)
        );
        let at130 = ScaledMetrics::for_scale(1.3);
        assert_eq!(
            (
                at130.capsule_thickness,
                at130.capsule_pad,
                at130.slot,
                at130.avatar,
                at130.idle_slot,
                at130.badge,
                at130.edge_margin,
                at130.card_width
            ),
            (78, 13, 59, 46, 49, 21, 13, 386)
        );
        let metrics = [at60, at80, at100, at130];
        for pair in metrics.windows(2) {
            assert!(pair[1].capsule_thickness > pair[0].capsule_thickness);
            assert!(pair[1].capsule_pad > pair[0].capsule_pad);
            assert!(pair[1].slot > pair[0].slot);
            assert!(pair[1].avatar > pair[0].avatar);
            assert!(pair[1].idle_slot > pair[0].idle_slot);
            assert!(pair[1].badge > pair[0].badge);
            assert!(pair[1].card_width > pair[0].card_width);
            assert!(pair[1].card_scale > pair[0].card_scale);
        }
        // Invalid scales fall back to default 0.8.
        assert_eq!(ScaledMetrics::for_scale(f64::NAN), at80);
        assert_eq!(ScaledMetrics::for_scale(0.1), at60);
    }

    #[test]
    fn scales_stay_monotonic_and_inside_work_area_at_mixed_dpi() {
        let w = work(0.0, 0.0, 2560.0, 1440.0);
        let mut prev = (0u32, 0u32);
        for scale in [0.6, 0.8, 1.0, 1.3] {
            for dpi in [1.0, 1.25, 1.5, 2.0] {
                let r = place_detailed(DockEdge::Right, false, 3, w, dpi, scale, None).rect;
                assert!(r.x >= 0 && r.y >= 0);
                assert!(r.x + r.width as i32 <= 2560);
                assert!(r.y + r.height as i32 <= 1440);
                if dpi == 1.0 {
                    if prev.0 > 0 {
                        assert!(r.width > prev.0, "scale {scale} width");
                        assert!(r.height > prev.1, "scale {scale} height");
                    }
                    prev = (r.width, r.height);
                }
            }
        }
    }

    #[test]
    fn free_position_anchors_capsule_top_left_and_clamps() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let pos = CustomPosition { x: 400.0, y: 300.0 };
        let p = place_detailed(DockEdge::Right, false, 3, w, 1.0, 0.8, Some(pos));
        assert_eq!(p.rect.x, 400);
        assert_eq!(p.rect.y, 300);
        assert_eq!(p.rect.width, 60);
        assert_eq!(p.rect.height, 136);
        assert_eq!(p.card_side, CardSide::Right);

        // Out-of-range positions clamp into the work area, not to an edge.
        let far = place_detailed(
            DockEdge::Right,
            false,
            3,
            w,
            1.0,
            0.8,
            Some(CustomPosition {
                x: 5000.0,
                y: -500.0,
            }),
        );
        assert_eq!(far.rect.x, 1920 - 60);
        assert_eq!(far.rect.y, 0);
        let neg = place_detailed(
            DockEdge::Right,
            false,
            3,
            w,
            1.0,
            0.8,
            Some(CustomPosition {
                x: -400.0,
                y: -20.0,
            }),
        );
        assert_eq!(neg.rect.x, 0);
        assert_eq!(neg.rect.y, 0);
        // A position in the middle is not snapped/centered on any edge.
        let middle = place_detailed(
            DockEdge::Left,
            false,
            3,
            w,
            1.0,
            0.8,
            Some(CustomPosition { x: 900.0, y: 450.0 }),
        );
        assert_eq!((middle.rect.x, middle.rect.y), (900, 450));
    }

    #[test]
    fn free_expansion_picks_all_four_card_sides_from_capsule_center() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        // Vertical edge: right half -> card left, left half -> card right.
        let right_half = place_detailed(
            DockEdge::Right,
            true,
            2,
            w,
            1.0,
            0.8,
            Some(CustomPosition {
                x: 1500.0,
                y: 400.0,
            }),
        );
        assert_eq!(right_half.card_side, CardSide::Left);
        let left_half = place_detailed(
            DockEdge::Right,
            true,
            2,
            w,
            1.0,
            0.8,
            Some(CustomPosition { x: 100.0, y: 400.0 }),
        );
        assert_eq!(left_half.card_side, CardSide::Right);
        // Horizontal edge: top half -> card below, bottom half -> card above.
        let top_half = place_detailed(
            DockEdge::Top,
            true,
            2,
            w,
            1.0,
            0.8,
            Some(CustomPosition { x: 500.0, y: 100.0 }),
        );
        assert_eq!(top_half.card_side, CardSide::Bottom);
        let bottom_half = place_detailed(
            DockEdge::Top,
            true,
            2,
            w,
            1.0,
            0.8,
            Some(CustomPosition { x: 500.0, y: 800.0 }),
        );
        assert_eq!(bottom_half.card_side, CardSide::Top);
    }

    #[test]
    fn free_expansion_keeps_capsule_screen_position_across_all_card_sides() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let cases = [
            (
                DockEdge::Right,
                CustomPosition {
                    x: 1500.0,
                    y: 400.0,
                },
                CardSide::Left,
            ),
            (
                DockEdge::Right,
                CustomPosition { x: 100.0, y: 400.0 },
                CardSide::Right,
            ),
            (
                DockEdge::Top,
                CustomPosition { x: 500.0, y: 100.0 },
                CardSide::Bottom,
            ),
            (
                DockEdge::Top,
                CustomPosition { x: 500.0, y: 800.0 },
                CardSide::Top,
            ),
        ];
        for dpi in [1.0, 1.25, 1.5] {
            for (edge, pos, expected_side) in cases {
                let collapsed = place_detailed(edge, false, 2, w, dpi, 0.8, Some(pos));
                let expanded = place_detailed(edge, true, 2, w, dpi, 0.8, Some(pos));
                assert_eq!(expanded.card_side, expected_side);
                let caps_x0 = collapsed.rect.x as f64 + collapsed.capsule_x * dpi;
                let caps_y0 = collapsed.rect.y as f64 + collapsed.capsule_y * dpi;
                let caps_x1 = expanded.rect.x as f64 + expanded.capsule_x * dpi;
                let caps_y1 = expanded.rect.y as f64 + expanded.capsule_y * dpi;
                assert!(
                    (caps_x0 - caps_x1).abs() <= 1.0,
                    "edge {edge:?} dpi {dpi} x moved {caps_x0} -> {caps_x1}"
                );
                assert!(
                    (caps_y0 - caps_y1).abs() <= 1.0,
                    "edge {edge:?} dpi {dpi} y moved {caps_y0} -> {caps_y1}"
                );
                // Expanded window remains inside the work area.
                assert!(expanded.rect.x as f64 >= w.x);
                assert!(expanded.rect.y as f64 >= w.y);
                assert!(expanded.rect.x as f64 + expanded.rect.width as f64 <= w.right() + 0.01);
                assert!(expanded.rect.y as f64 + expanded.rect.height as f64 <= w.bottom() + 0.01);
            }
        }
    }

    #[test]
    fn free_position_on_negative_origin_monitor() {
        let w = work(-1920.0, -180.0, 1920.0, 1080.0);
        let pos = CustomPosition {
            x: -1200.0,
            y: -100.0,
        };
        let p = place_detailed(DockEdge::Left, false, 3, w, 1.0, 0.8, Some(pos));
        assert_eq!((p.rect.x, p.rect.y), (-1200, -100));
        // Capsule center is in the left half of this monitor -> card right.
        let expanded = place_detailed(DockEdge::Left, true, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(expanded.card_side, CardSide::Right);
        let caps_x0 = p.rect.x as f64 + p.capsule_x;
        let caps_x1 = expanded.rect.x as f64 + expanded.capsule_x;
        assert!((caps_x0 - caps_x1).abs() <= 1.0);
    }

    #[test]
    fn removed_display_position_clamps_into_nearest_valid_work_area() {
        let primary = work(0.0, 0.0, 1920.0, 1040.0);
        // Saved coordinates from a disconnected right-hand monitor.
        let p = place_detailed(
            DockEdge::Right,
            false,
            2,
            primary,
            1.0,
            0.8,
            Some(CustomPosition {
                x: 4000.0,
                y: 2000.0,
            }),
        );
        assert_eq!(p.rect.x, 1920 - p.rect.width as i32);
        assert_eq!(p.rect.y, 1040 - p.rect.height as i32);
        let expanded = place_detailed(
            DockEdge::Right,
            true,
            2,
            primary,
            1.0,
            0.8,
            Some(CustomPosition {
                x: 4000.0,
                y: 2000.0,
            }),
        );
        assert!(expanded.rect.x >= 0 && expanded.rect.y >= 0);
        assert!(expanded.rect.x + expanded.rect.width as i32 <= 1920);
        assert!(expanded.rect.y + expanded.rect.height as i32 <= 1040);
    }
}
