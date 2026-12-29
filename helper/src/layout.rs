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
/// Transparent margin reserved around the capsule for its CSS drop shadow.
pub const SHADOW_PAD: f64 = 16.0;
/// Outer padding kept on a side the capsule is flush against (docked/snapped).
/// Zero makes the capsule touch the screen edge; its ring border is an inset
/// box-shadow, so nothing is clipped at the work-area boundary.
pub const FLUSH_PAD: i32 = 0;
/// Distance from a work-area edge (logical px) that magnetically snaps a
/// finished free drag flush against that edge. Multiplied by monitor DPI.
pub const SNAP_ZONE_PX: f64 = 24.0;
pub const CAPSULE_THICKNESS_AT_DEFAULT: f64 = 48.0;
pub const CAPSULE_PAD_AT_DEFAULT: f64 = 8.0;
pub const SLOT_AT_DEFAULT: f64 = 36.0;
pub const AVATAR_AT_DEFAULT: f64 = 28.0;
pub const IDLE_SLOT_AT_DEFAULT: f64 = 30.0;
pub const BADGE_AT_DEFAULT: f64 = 13.0;
pub const CARD_MIN_WIDTH: f64 = 360.0;
pub const CARD_MAX_WIDTH: f64 = 400.0;
pub const CARD_HEIGHT_AT_DEFAULT: f64 = 482.0;
/// Card height never exceeds this fraction of the monitor work area height.
pub const CARD_MAX_SCREEN_HEIGHT_RATIO: f64 = 0.6;
pub const CARD_GAP: f64 = 6.0;
pub const EDGE_MARGIN_AT_SCALE_ONE: f64 = 10.0;
/// Distance from the top/bottom edge (logical px) that settles a free drag
/// into a horizontal capsule. Multiplied by the monitor DPI scale.
pub const HORIZONTAL_ZONE_PX: f64 = 96.0;

/// Outer window padding (logical px) on each side of the capsule/card content.
///
/// Docked or magnetically snapped edges collapse their own side to
/// `FLUSH_PAD` while the remaining sides keep the shadow margin, so the
/// capsule sits flush against the work-area edge without losing its shadow on
/// the other sides.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EdgePads {
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub left: i32,
}

impl EdgePads {
    pub fn uniform(pad: i32) -> Self {
        Self {
            top: pad,
            right: pad,
            bottom: pad,
            left: pad,
        }
    }

    /// Collapse the padding on `edge` to `FLUSH_PAD`, leaving the other three
    /// sides at `shadow_pad`.
    pub fn for_edge(edge: DockEdge, shadow_pad: i32) -> Self {
        let mut pads = Self::uniform(shadow_pad);
        pads.flush_edge(edge);
        pads
    }

    pub fn flush_edge(&mut self, edge: DockEdge) {
        match edge {
            DockEdge::Top => self.top = FLUSH_PAD,
            DockEdge::Right => self.right = FLUSH_PAD,
            DockEdge::Bottom => self.bottom = FLUSH_PAD,
            DockEdge::Left => self.left = FLUSH_PAD,
        }
    }

    pub fn horizontal(&self) -> i32 {
        self.left + self.right
    }

    pub fn vertical(&self) -> i32 {
        self.top + self.bottom
    }
}

/// Padding used when no platform placement has been reported yet: docked mode
/// flushes the configured edge, free placement keeps the uniform shadow margin.
pub fn default_pads_for(
    edge: DockEdge,
    position: Option<CustomPosition>,
    ui_scale: f64,
) -> EdgePads {
    let shadow = ScaledMetrics::for_scale(ui_scale).shadow_pad;
    match position {
        Some(_) => EdgePads::uniform(shadow),
        None => EdgePads::for_edge(edge, shadow),
    }
}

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
    /// Per-side outer padding actually used for window geometry and CSS.
    pub pad_top: i32,
    pub pad_right: i32,
    pub pad_bottom: i32,
    pub pad_left: i32,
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
        // Issue #47: the grouped card is 360–400px wide across island scales
        // and its height is capped at 60% of the monitor work area (see
        // `card_height_cap_logical`). `card_scale` keeps the historical
        // informational ratio.
        let card_scale = 0.85 + (scale - DEFAULT_UI_SCALE) * 0.6;
        let width_ratio = ((scale - 0.6) / (1.3 - 0.6)).clamp(0.0, 1.0);
        // Keep the card width at `2 mod 4` (even, so half-pixel centering never
        // shifts the capsule) within 360–400px; this also keeps the 70px
        // capsule+card sum integral at 125%/150% display DPI so docked edges
        // stay flush without a 0.5px gap.
        let raw_width = CARD_MIN_WIDTH + (CARD_MAX_WIDTH - CARD_MIN_WIDTH) * width_ratio;
        let snapped = (((raw_width - 2.0) / 4.0).round() * 4.0 + 2.0) as i32;
        let card_width = snapped.clamp(362, 398);
        let card_height = CARD_HEIGHT_AT_DEFAULT.round() as i32;
        Self {
            capsule_thickness: scaled(CAPSULE_THICKNESS_AT_DEFAULT),
            capsule_pad: scaled(CAPSULE_PAD_AT_DEFAULT),
            slot: scaled(SLOT_AT_DEFAULT),
            avatar: scaled(AVATAR_AT_DEFAULT),
            idle_slot: scaled(IDLE_SLOT_AT_DEFAULT),
            badge: scaled(BADGE_AT_DEFAULT),
            shadow_pad: SHADOW_PAD as i32,
            pad_top: SHADOW_PAD as i32,
            pad_right: SHADOW_PAD as i32,
            pad_bottom: SHADOW_PAD as i32,
            pad_left: SHADOW_PAD as i32,
            card_gap: CARD_GAP as i32,
            edge_margin: (EDGE_MARGIN_AT_SCALE_ONE * scale).round().max(1.0) as i32,
            card_width,
            card_height,
            card_scale,
        }
    }

    /// Clamps the card height to at most 60% of the work area height.
    pub fn with_card_height_cap(mut self, max_logical_height: i32) -> Self {
        if max_logical_height >= 1 {
            self.card_height = self.card_height.min(max_logical_height);
        }
        self
    }

    pub fn default() -> Self {
        Self::for_scale(DEFAULT_UI_SCALE)
    }

    /// Return a copy carrying the asymmetric outer padding for the current
    /// placement while preserving every scale-derived dimension.
    pub fn with_pads(mut self, pads: EdgePads) -> Self {
        self.pad_top = pads.top;
        self.pad_right = pads.right;
        self.pad_bottom = pads.bottom;
        self.pad_left = pads.left;
        self
    }

    pub fn pads(&self) -> EdgePads {
        EdgePads {
            top: self.pad_top,
            right: self.pad_right,
            bottom: self.pad_bottom,
            left: self.pad_left,
        }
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
        let left = self.pad_left as f64;
        let right = self.pad_right as f64;
        let top = self.pad_top as f64;
        let bottom = self.pad_bottom as f64;
        let thickness = self.capsule_thickness as f64;
        let long = self.capsule_long_length(item_count);
        let card_w = self.card_width as f64;
        let card_h = self.card_height as f64;
        let gap = self.card_gap as f64;
        match (edge, expanded) {
            (DockEdge::Left | DockEdge::Right, false) => LogicalSize {
                width: left + right + thickness,
                height: top + bottom + long,
            },
            (DockEdge::Top | DockEdge::Bottom, false) => LogicalSize {
                width: left + right + long,
                height: top + bottom + thickness,
            },
            (DockEdge::Left | DockEdge::Right, true) => LogicalSize {
                width: left + right + card_w + gap + thickness,
                height: top + bottom + long.max(card_h),
            },
            (DockEdge::Top | DockEdge::Bottom, true) => LogicalSize {
                width: left + right + long.max(card_w),
                height: top + bottom + thickness + gap + card_h,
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

/// Maximum card height in logical px for a work area (60% of the screen).
pub fn card_height_cap_logical(work: &WorkArea, dpi_scale: f64) -> i32 {
    let logical_height = work.height / valid_dpi(dpi_scale);
    (logical_height * CARD_MAX_SCREEN_HEIGHT_RATIO)
        .floor()
        .max(1.0) as i32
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
    /// Visual card rectangle relative to the window's top-left (logical px).
    pub card_x: f64,
    pub card_y: f64,
    /// Optional cross-axis offset (logical px, >= 0) from the expanded content
    /// box start to the capsule when a free window is clamped inside the work
    /// area; keeps the capsule at its collapsed screen position.
    pub capsule_offset_x: Option<f64>,
    pub capsule_offset_y: Option<f64>,
    /// Outer padding used to size this placement; mirror into the UI metrics
    /// so `.shell` padding matches the native window geometry.
    pub pads: EdgePads,
    /// Card dimensions actually used for this placement (logical px; height
    /// capped at 60% of the work area).
    pub card_width: f64,
    pub card_height: f64,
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
        DockEdge::Bottom => CardSide::Top,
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
    let pad_top = metrics.pad_top as f64;
    let pad_left = metrics.pad_left as f64;
    let thickness = metrics.capsule_thickness as f64;
    let long = metrics.capsule_long_length(item_count);
    let gap = metrics.card_gap as f64;
    match (edge, expanded) {
        (DockEdge::Left | DockEdge::Right, false) => (pad_left, pad_top, thickness, long),
        (DockEdge::Top | DockEdge::Bottom, false) => (pad_left, pad_top, long, thickness),
        (DockEdge::Left | DockEdge::Right, true) => {
            let card_w = metrics.card_width as f64;
            let card_h = metrics.card_height as f64;
            let inner_h = long.max(card_h);
            let x = match side {
                CardSide::Left => pad_left + card_w + gap,
                _ => pad_left,
            };
            let y = pad_top + (inner_h - long) / 2.0;
            (x, y, thickness, long)
        }
        (DockEdge::Top | DockEdge::Bottom, true) => {
            let card_w = metrics.card_width as f64;
            let card_h = metrics.card_height as f64;
            let inner_w = long.max(card_w);
            let x = pad_left + (inner_w - long) / 2.0;
            // Top opens the card below the capsule; Bottom opens it above and
            // anchors the capsule at the window's bottom edge.
            let y = match side {
                CardSide::Top => pad_top + card_h + gap,
                _ => pad_top,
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
    card_side_for_capsule_anchor(edge, item_count, work, dpi, metrics, ax, ay)
}

fn card_side_for_capsule_anchor(
    edge: DockEdge,
    item_count: usize,
    work: WorkArea,
    dpi: f64,
    metrics: &ScaledMetrics,
    ax: f64,
    ay: f64,
) -> CardSide {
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

const EDGE_EPSILON: f64 = 0.5;

/// Resolve asymmetric outer padding and the collapsed window anchor for a free
/// position.
///
/// A free window whose uniform shadow rect touches or crosses a work-area
/// edge collapses the padding on that side to `FLUSH_PAD` and anchors flush
/// against the edge; everywhere else keeps the uniform shadow margin. The
/// result is idempotent so the anchor returned by `settle_free_drag` resolves
/// to the same pads when the platform later calls `place_detailed`.
fn resolve_free_anchor(
    edge: DockEdge,
    item_count: usize,
    work: WorkArea,
    dpi: f64,
    scale: f64,
    position: CustomPosition,
) -> (EdgePads, ScaledMetrics, f64, f64) {
    let base = ScaledMetrics::for_scale(scale);
    let uniform = EdgePads::uniform(base.shadow_pad);
    let uniform_size = base
        .with_pads(uniform)
        .logical_window_size(edge, false, item_count);
    let cw0 = to_pixel_size(uniform_size.width, dpi) as f64;
    let ch0 = to_pixel_size(uniform_size.height, dpi) as f64;

    let flush_left = position.x <= work.x + EDGE_EPSILON;
    let flush_right = position.x + cw0 >= work.right() - EDGE_EPSILON;
    let flush_top = position.y <= work.y + EDGE_EPSILON;
    let flush_bottom = position.y + ch0 >= work.bottom() - EDGE_EPSILON;

    let mut pads = uniform;
    if flush_left {
        pads.left = FLUSH_PAD;
    }
    if flush_right {
        pads.right = FLUSH_PAD;
    }
    if flush_top {
        pads.top = FLUSH_PAD;
    }
    if flush_bottom {
        pads.bottom = FLUSH_PAD;
    }
    let metrics = base.with_pads(pads);
    let collapsed = metrics.logical_window_size(edge, false, item_count);
    let cw = to_pixel_size(collapsed.width, dpi) as f64;
    let ch = to_pixel_size(collapsed.height, dpi) as f64;

    let ax = if flush_left {
        work.x
    } else if flush_right {
        clamp_free_axis(work.right() - cw, work.x, work.width, cw)
    } else {
        clamp_free_axis(position.x, work.x, work.width, cw)
    };
    let ay = if flush_top {
        work.y
    } else if flush_bottom {
        clamp_free_axis(work.bottom() - ch, work.y, work.height, ch)
    } else {
        clamp_free_axis(position.y, work.y, work.height, ch)
    };
    (pads, metrics, ax, ay)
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
    let height_cap = card_height_cap_logical(&work, dpi);
    let base = ScaledMetrics::for_scale(ui_scale).with_card_height_cap(height_cap);
    let (pads, metrics, free_anchor) = match position {
        Some(pos) => {
            let (pads, metrics, ax, ay) =
                resolve_free_anchor(edge, item_count, work, dpi, ui_scale, pos);
            (
                pads,
                metrics.with_card_height_cap(height_cap),
                Some((ax, ay)),
            )
        }
        None => {
            let pads = EdgePads::for_edge(edge, base.shadow_pad);
            (pads, base.with_pads(pads), None)
        }
    };
    let card_side = match free_anchor {
        Some((ax, ay)) => {
            card_side_for_capsule_anchor(edge, item_count, work, dpi, &metrics, ax, ay)
        }
        None => card_side_for_anchor(edge, item_count, work, dpi, &metrics, None),
    };
    let card_side = normalized_card_side(edge, card_side);
    let logical = metrics.logical_window_size(edge, expanded, item_count);
    let width = to_pixel_size(logical.width, dpi);
    let height = to_pixel_size(logical.height, dpi);
    let w = width as f64;
    let h = height as f64;

    let mut capsule_offset_x = None;
    let mut capsule_offset_y = None;
    let (x, y) = if let Some((ax, ay)) = free_anchor {
        if !expanded {
            (ax.round(), ay.round())
        } else {
            let (c0x, c0y, _, _) =
                capsule_rect_logical(edge, false, item_count, &metrics, card_side);
            let (c1x, c1y, _, _) =
                capsule_rect_logical(edge, true, item_count, &metrics, card_side);
            let base_x = ax.round();
            let base_y = ay.round();
            let cap_screen_x = base_x + c0x * dpi;
            let cap_screen_y = base_y + c0y * dpi;
            let raw_x = cap_screen_x - c1x * dpi;
            let raw_y = cap_screen_y - c1y * dpi;
            let win_x = clamp_free_axis(raw_x, work.x, work.width, w).round();
            let win_y = clamp_free_axis(raw_y, work.y, work.height, h).round();
            let long = metrics.capsule_long_length(item_count);
            if edge.is_vertical() {
                let pad_top = metrics.pad_top as f64;
                let inner_h = long.max(metrics.card_height as f64);
                let cap_y =
                    ((cap_screen_y - win_y as f64) / dpi).clamp(pad_top, pad_top + inner_h - long);
                capsule_offset_y = Some((cap_y - pad_top).max(0.0));
            } else {
                let pad_left = metrics.pad_left as f64;
                let inner_w = long.max(metrics.card_width as f64);
                let cap_x = ((cap_screen_x - win_x as f64) / dpi)
                    .clamp(pad_left, pad_left + inner_w - long);
                capsule_offset_x = Some((cap_x - pad_left).max(0.0));
            }
            (win_x, win_y)
        }
    } else {
        // Docked: the docked side is flush (edge margin 0 on that axis); the
        // perpendicular axis centres the capsule and keeps a safe margin.
        let margin = (metrics.edge_margin as f64 * dpi).round().max(0.0);
        let centered_x = work.x + (work.width - w) / 2.0;
        let centered_y = work.y + (work.height - h) / 2.0;
        let (raw_x, raw_y) = match edge {
            DockEdge::Left => (
                work.x,
                clamp_axis(centered_y, work.y, work.height, margin, h),
            ),
            DockEdge::Right => (
                work.right() - w,
                clamp_axis(centered_y, work.y, work.height, margin, h),
            ),
            DockEdge::Top => (
                clamp_axis(centered_x, work.x, work.width, margin, w),
                work.y,
            ),
            DockEdge::Bottom => (
                clamp_axis(centered_x, work.x, work.width, margin, w),
                work.bottom() - h,
            ),
        };
        (
            clamp_free_axis(raw_x, work.x, work.width, w).round(),
            clamp_free_axis(raw_y, work.y, work.height, h).round(),
        )
    };

    let (mut cap_x, mut cap_y, cap_w, cap_h) =
        capsule_rect_logical(edge, expanded, item_count, &metrics, card_side);
    if let Some(offset_x) = capsule_offset_x {
        cap_x = metrics.pad_left as f64 + offset_x;
    }
    if let Some(offset_y) = capsule_offset_y {
        cap_y = metrics.pad_top as f64 + offset_y;
    }
    let inner_w = f64::from(width) - f64::from(pads.horizontal());
    let inner_h = f64::from(height) - f64::from(pads.vertical());
    let (card_x, card_y, _, _) = card_rect_logical(edge, &metrics, card_side, inner_w, inner_h);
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
        card_x,
        card_y,
        capsule_offset_x,
        capsule_offset_y,
        pads,
        card_width: metrics.card_width as f64,
        card_height: metrics.card_height as f64,
    }
}

/// Visual card rectangle relative to the window's top-left in logical px for
/// an expanded placement (`inner_w` / `inner_h` are the content size after
/// subtracting outer pads).
pub fn card_rect_logical(
    edge: DockEdge,
    metrics: &ScaledMetrics,
    card_side: CardSide,
    inner_w: f64,
    inner_h: f64,
) -> (f64, f64, f64, f64) {
    let side = normalized_card_side(edge, card_side);
    let pad_left = metrics.pad_left as f64;
    let pad_top = metrics.pad_top as f64;
    let thickness = metrics.capsule_thickness as f64;
    let gap = metrics.card_gap as f64;
    let card_w = metrics.card_width as f64;
    let card_h = metrics.card_height as f64;
    match side {
        CardSide::Left => (pad_left, pad_top + (inner_h - card_h) / 2.0, card_w, card_h),
        CardSide::Right => (
            pad_left + thickness + gap,
            pad_top + (inner_h - card_h) / 2.0,
            card_w,
            card_h,
        ),
        CardSide::Top => (pad_left + (inner_w - card_w) / 2.0, pad_top, card_w, card_h),
        CardSide::Bottom => (
            pad_left + (inner_w - card_w) / 2.0,
            pad_top + thickness + gap,
            card_w,
            card_h,
        ),
    }
}

/// Expanded card slot inside `placement.rect` (logical px).
pub fn placement_card_rect(
    placement: &Placement,
    _edge: DockEdge,
    _ui_scale: f64,
) -> (f64, f64, f64, f64) {
    (
        placement.card_x,
        placement.card_y,
        placement.card_width,
        placement.card_height,
    )
}

/// Conservative toast box in logical px for fixed-canvas anchor math (real CSS
/// toast is ~46x19px; extra room absorbs the 3px toast-in translateY offset).
pub const FIXED_TOAST_W: f64 = 64.0;
pub const FIXED_TOAST_H: f64 = 24.0;

fn rect_overlap_area(a: (f64, f64, f64, f64), b: (f64, f64, f64, f64)) -> f64 {
    let w = (a.0 + a.2).min(b.0 + b.2) - a.0.max(b.0);
    let h = (a.1 + a.3).min(b.1 + b.3) - a.1.max(b.1);
    if w > 0.0 && h > 0.0 {
        w * h
    } else {
        0.0
    }
}

/// Toast top-left inside the fixed canvas (logical px). Every candidate is
/// clamped into `placement.rect` so the toast is never clipped by the window;
/// preference avoids covering the capsule and card header, then card body.
pub fn toast_anchor(placement: &Placement, edge: DockEdge, ui_scale: f64) -> (f64, f64) {
    let (card_x, card_y, card_w, card_h) = placement_card_rect(placement, edge, ui_scale);
    let cap = (
        placement.capsule_x,
        placement.capsule_y,
        placement.capsule_width,
        placement.capsule_height,
    );
    let card = (card_x, card_y, card_w, card_h);
    let header = (card_x, card_y, card_w, 44.0_f64.min(card_h));
    let rw = f64::from(placement.rect.width);
    let rh = f64::from(placement.rect.height);
    let gap = f64::from(ScaledMetrics::for_scale(ui_scale).card_gap);
    let cap_mid_x = cap.0 + (cap.2 - FIXED_TOAST_W) / 2.0;
    let cap_mid_y = cap.1 + (cap.3 - FIXED_TOAST_H) / 2.0;
    let candidates = [
        (cap_mid_x, cap.1 + cap.3 + gap),
        (cap_mid_x, cap.1 - gap - FIXED_TOAST_H),
        (cap.0 + cap.2 + gap, cap_mid_y),
        (cap.0 - gap - FIXED_TOAST_W, cap_mid_y),
        (cap_mid_x, card.1 - gap - FIXED_TOAST_H),
        (cap_mid_x, card.1 + card.3 + gap),
        (card.0 + card.2 + gap, cap_mid_y),
        (card.0 - gap - FIXED_TOAST_W, cap_mid_y),
    ];
    let mut best: Option<(f64, f64, f64)> = None;
    for (idx, (x, y)) in candidates.into_iter().enumerate() {
        let tx = clamp_free_axis(x, 0.0, rw, FIXED_TOAST_W);
        let ty = clamp_free_axis(y, 0.0, rh, FIXED_TOAST_H);
        let t = (tx, ty, FIXED_TOAST_W, FIXED_TOAST_H);
        let ov_cap = rect_overlap_area(t, cap);
        let ov_header = rect_overlap_area(t, header);
        let ov_card = rect_overlap_area(t, card);
        let score = ov_cap * 1_000_000.0 + ov_header * 100_000.0 + ov_card + idx as f64 * 0.001;
        if best.map_or(true, |(best_score, _, _)| score < best_score) {
            best = Some((score, tx, ty));
        }
    }
    let (_, tx, ty) = best.expect("non-empty toast candidates");
    (tx, ty)
}

/// Fixed-canvas placement for the zero-resize macOS panel. Ignores hover
/// `expanded` state: the capsule stays at the collapsed screen rectangle, the
/// card sits `card_gap` away along `card_side` (flipped to the roomier side if
/// the preferred side would leave `work` while the other side fits) with its
/// cross axis clamped into `work`, and one shared `rect` encloses both slots
/// plus outer `pads`.
pub fn place_fixed_canvas(
    edge: DockEdge,
    item_count: usize,
    work: WorkArea,
    dpi_scale: f64,
    ui_scale: f64,
    position: Option<CustomPosition>,
) -> Placement {
    let collapsed = place_detailed(edge, false, item_count, work, dpi_scale, ui_scale, position);
    let pads = collapsed.pads;
    let height_cap = card_height_cap_logical(&work, dpi_scale);
    let metrics = ScaledMetrics::for_scale(ui_scale)
        .with_pads(pads)
        .with_card_height_cap(height_cap);
    let target_cap_x = f64::from(collapsed.rect.x) + collapsed.capsule_x;
    let target_cap_y = f64::from(collapsed.rect.y) + collapsed.capsule_y;
    let cap_w = collapsed.capsule_width;
    let cap_h = collapsed.capsule_height;
    let card_w = f64::from(metrics.card_width);
    let card_h = f64::from(metrics.card_height);
    let gap = f64::from(metrics.card_gap);
    let preferred_side = collapsed.card_side;
    let alternative_side = match (edge.is_vertical(), preferred_side) {
        (true, CardSide::Left) => CardSide::Right,
        (true, _) => CardSide::Left,
        (false, CardSide::Top) => CardSide::Bottom,
        (false, _) => CardSide::Top,
    };
    let main_clearance = |side: CardSide| match side {
        CardSide::Left => target_cap_x - work.x - gap - card_w,
        CardSide::Right => work.right() - (target_cap_x + cap_w) - gap - card_w,
        CardSide::Top => target_cap_y - work.y - gap - card_h,
        CardSide::Bottom => work.bottom() - (target_cap_y + cap_h) - gap - card_h,
    };
    let card_side = if main_clearance(preferred_side) >= 0.0
        || main_clearance(preferred_side) >= main_clearance(alternative_side)
    {
        preferred_side
    } else {
        alternative_side
    };
    let cross_x = (target_cap_x + (cap_w - card_w) / 2.0).round();
    let cross_y = (target_cap_y + (cap_h - card_h) / 2.0).round();
    let (card_sx, card_sy) = match card_side {
        CardSide::Left => (
            target_cap_x - gap - card_w,
            clamp_free_axis(cross_y, work.y, work.height, card_h),
        ),
        CardSide::Right => (
            target_cap_x + cap_w + gap,
            clamp_free_axis(cross_y, work.y, work.height, card_h),
        ),
        CardSide::Top => (
            clamp_free_axis(cross_x, work.x, work.width, card_w),
            target_cap_y - gap - card_h,
        ),
        CardSide::Bottom => (
            clamp_free_axis(cross_x, work.x, work.width, card_w),
            target_cap_y + cap_h + gap,
        ),
    };
    let min_x = target_cap_x.min(card_sx) - f64::from(pads.left);
    let min_y = target_cap_y.min(card_sy) - f64::from(pads.top);
    let max_x = (target_cap_x + cap_w).max(card_sx + card_w) + f64::from(pads.right);
    let max_y = (target_cap_y + cap_h).max(card_sy + card_h) + f64::from(pads.bottom);
    let rect = PixelRect {
        x: min_x.round() as i32,
        y: min_y.round() as i32,
        width: (max_x - min_x).ceil().max(1.0) as u32,
        height: (max_y - min_y).ceil().max(1.0) as u32,
    };
    Placement {
        card_x: card_sx - f64::from(rect.x),
        card_y: card_sy - f64::from(rect.y),
        capsule_x: target_cap_x - f64::from(rect.x),
        capsule_y: target_cap_y - f64::from(rect.y),
        capsule_width: cap_w,
        capsule_height: cap_h,
        capsule_offset_x: None,
        capsule_offset_y: None,
        rect,
        card_side,
        pads,
        card_width: card_w,
        card_height: card_h,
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

/// Pick the nearest allowed dock edge (left, right, top or bottom) for a
/// dragged window whose centre is at `(cx, cy)` in the same space as `work`.
pub fn nearest_edge(cx: f64, cy: f64, work: WorkArea) -> DockEdge {
    let dl = (cx - work.x).abs();
    let dr = (cx - work.right()).abs();
    let dt = (cy - work.y).abs();
    let db = (cy - work.bottom()).abs();
    // Prefer top, then bottom, then left, then right on equal distances.
    if dt <= dl && dt <= dr && dt <= db {
        DockEdge::Top
    } else if db <= dl && db <= dr {
        DockEdge::Bottom
    } else if dl <= dr {
        DockEdge::Left
    } else {
        DockEdge::Right
    }
}

/// Settles a finished free drag into a dock edge and the new top-left anchor.
///
/// `rect` is the released outer window rectangle carrying `current_pads`, so
/// the visible capsule bounds are derived from those pads and all magnetic /
/// orientation distances are measured from the capsule body rather than the
/// transparent shadow margin. Releasing within `SNAP_ZONE_PX * DPI` of any
/// work-area edge magnetically snaps flush to the nearest edge (ties prefer
/// top, then bottom, left, right), collapsing that side's padding and keeping
/// the perpendicular free coordinate. Otherwise releasing near the top or
/// bottom edge (within `HORIZONTAL_ZONE_PX * DPI`) settles into a horizontal
/// Top/Bottom capsule, and the side of the work-area midpoint picks a vertical
/// Left/Right capsule.
///
/// For interior (non-snapped) releases the uniform-pad window anchor is
/// back-calculated from the visible capsule's screen coordinates so dragging
/// out of a flush Left/Top window does not jump by the 16 px shadow margin.
/// Right/bottom flush positions are persisted just inside the work area
/// (`right - 1`, `bottom - 1`) so they stay flush across item-count and UI
/// scale changes while remaining on the same monitor.
pub fn settle_free_drag(
    rect: PixelRect,
    work: WorkArea,
    dpi_scale: f64,
    current_edge: DockEdge,
    item_count: usize,
    ui_scale: f64,
    current_pads: EdgePads,
) -> (DockEdge, CustomPosition) {
    let dpi = valid_dpi(dpi_scale);
    let base = ScaledMetrics::for_scale(ui_scale);
    let zone = HORIZONTAL_ZONE_PX * dpi;
    let snap_zone = SNAP_ZONE_PX * dpi;
    let uniform_pad = base.shadow_pad as f64 * dpi;
    let rect_left = rect.x as f64;
    let rect_top = rect.y as f64;
    let rect_right = rect.right();
    let rect_bottom = rect.bottom();

    // Visible capsule rectangle: inset the released window by the pads it is
    // currently rendered with (flush sides are 0, other sides 16 logical px).
    let cap_left = rect_left + current_pads.left as f64 * dpi;
    let cap_top = rect_top + current_pads.top as f64 * dpi;
    let cap_right = (rect_right - current_pads.right as f64 * dpi).max(cap_left);
    let cap_bottom = (rect_bottom - current_pads.bottom as f64 * dpi).max(cap_top);
    let cap_cx = (cap_left + cap_right) / 2.0;
    let cap_cy = (cap_top + cap_bottom) / 2.0;
    let d_left = (cap_left - work.x).abs();
    let d_right = (cap_right - work.right()).abs();
    let d_top = (cap_top - work.y).abs();
    let d_bottom = (cap_bottom - work.bottom()).abs();

    let snap = [
        (DockEdge::Top, d_top),
        (DockEdge::Bottom, d_bottom),
        (DockEdge::Left, d_left),
        (DockEdge::Right, d_right),
    ]
    .into_iter()
    .filter(|(_, distance)| *distance <= snap_zone)
    .min_by(|a, b| a.1.total_cmp(&b.1))
    .map(|(edge, _)| edge);

    let near_top =
        (d_top <= zone && d_top <= d_left && d_top <= d_right) || cap_cy <= work.y + zone;
    let near_bottom = (d_bottom <= zone && d_bottom <= d_left && d_bottom <= d_right)
        || cap_cy >= work.bottom() - zone;
    let new_edge = snap.unwrap_or(if near_top {
        DockEdge::Top
    } else if near_bottom {
        DockEdge::Bottom
    } else if cap_cx <= work.x + work.width / 2.0 {
        DockEdge::Left
    } else {
        DockEdge::Right
    });

    let pads = if snap == Some(new_edge) {
        EdgePads::for_edge(new_edge, base.shadow_pad)
    } else {
        EdgePads::uniform(base.shadow_pad)
    };
    let metrics = base.with_pads(pads);
    let collapsed = metrics.logical_window_size(new_edge, false, item_count);
    let new_w = to_pixel_size(collapsed.width, dpi) as f64;
    let new_h = to_pixel_size(collapsed.height, dpi) as f64;

    let mut raw_x;
    let mut raw_y;
    if current_edge.is_vertical() == new_edge.is_vertical() {
        // Same orientation: re-anchor the uniform-pad window from the visible
        // capsule's top-left so dragging out of a flush Left/Top state keeps
        // the capsule at the same screen position (no 16 px jump).
        raw_x = cap_left - uniform_pad;
        raw_y = cap_top - uniform_pad;
    } else if new_edge.is_vertical() {
        // Horizontal -> vertical: keep the released capsule centre, or
        // preserve the visible capsule edge when the old horizontal capsule
        // hugged that side.
        raw_x = if new_edge == DockEdge::Left && d_left <= zone {
            cap_left - uniform_pad
        } else if new_edge == DockEdge::Right && d_right <= zone {
            cap_right + uniform_pad - new_w
        } else {
            cap_cx - new_w / 2.0
        };
        raw_y = cap_cy - new_h / 2.0;
    } else {
        // Vertical -> horizontal: keep the released capsule centre; Top keeps
        // the visible capsule top and Bottom aligns the visible capsule bottom.
        raw_x = cap_cx - new_w / 2.0;
        raw_y = if new_edge == DockEdge::Bottom {
            cap_bottom + uniform_pad - new_h
        } else {
            cap_top - uniform_pad
        };
    }

    if let Some(edge) = snap {
        match edge {
            DockEdge::Top => raw_y = work.y,
            DockEdge::Bottom => raw_y = work.bottom() - new_h,
            DockEdge::Left => raw_x = work.x,
            DockEdge::Right => raw_x = work.right() - new_w,
        }
    }

    // Resolve final flush pads/anchor consistently with `place_detailed` so
    // the persisted position is idempotent across subsequent layout calls.
    let (resolved_pads, _, ax, ay) = resolve_free_anchor(
        new_edge,
        item_count,
        work,
        dpi,
        ui_scale,
        CustomPosition { x: raw_x, y: raw_y },
    );
    // Right/bottom flush positions use a sentinel one pixel inside the work
    // area so they remain flush for any item count / UI scale and keep
    // adjacent monitors' hit-testing in the same (half-open) work interval.
    let x = if resolved_pads.right == FLUSH_PAD {
        (work.right() - 1.0).max(work.x)
    } else if resolved_pads.left == FLUSH_PAD {
        work.x
    } else {
        ax
    };
    let y = if resolved_pads.bottom == FLUSH_PAD {
        (work.bottom() - 1.0).max(work.y)
    } else if resolved_pads.top == FLUSH_PAD {
        work.y
    } else {
        ay
    };
    (new_edge, CustomPosition { x, y })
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
                width: 80.0,
                height: 156.0
            }
        );
        let top = logical_window_size(DockEdge::Top, false, 3);
        assert_eq!(
            top,
            LogicalSize {
                width: 156.0,
                height: 80.0
            }
        );
    }

    #[test]
    fn expanded_sizes_include_card() {
        let right = logical_window_size(DockEdge::Right, true, 1);
        assert_eq!(
            right,
            LogicalSize {
                width: 456.0,
                height: 514.0
            }
        );
        let top = logical_window_size(DockEdge::Top, true, 1);
        assert_eq!(
            top,
            LogicalSize {
                width: 402.0,
                height: 568.0
            }
        );
        // The 482px card dominates the 340px long capsule at 12 items; the
        // 60% screen-height cap is applied by place_detailed/place_fixed_canvas.
        let tall = logical_window_size(DockEdge::Right, true, 12);
        assert_eq!(tall.height, 482.0 + 32.0);
    }

    #[test]
    fn right_dock_is_centered_vertically_and_hugs_right_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Right, false, 3, w, 1.0);
        // Right padding collapses to 0 so the window is 16 + 48 = 64 wide and
        // its right edge sits exactly at the work-area edge.
        assert_eq!(r.width, 64);
        assert_eq!(r.height, 156);
        assert_eq!(r.x, 1920 - 64);
        assert_eq!(r.y, ((1040.0_f64 - 156.0) / 2.0).round() as i32);
    }

    #[test]
    fn left_dock_hugs_left_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Left, false, 1, w, 1.0);
        assert_eq!(r.x, 0);
        assert_eq!(r.width, 64);
        assert_eq!(r.height, 84);
    }

    #[test]
    fn top_dock_is_centered_horizontally() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let r = place(DockEdge::Top, false, 3, w, 1.0);
        assert_eq!(r.y, 0);
        assert_eq!(r.height, 64);
        assert_eq!(r.x, ((1920.0_f64 - 156.0) / 2.0).round() as i32);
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
        assert_eq!(expanded.width, 440);
        assert_eq!(expanded.height, 514);
        assert!(expanded.x < collapsed.x);
    }

    #[test]
    fn expanded_left_keeps_left_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let expanded = place(DockEdge::Left, true, 2, w, 1.0);
        assert_eq!(expanded.x, 0);
    }

    #[test]
    fn expanded_top_keeps_top_edge() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let expanded = place(DockEdge::Top, true, 2, w, 1.0);
        assert_eq!(expanded.y, 0);
        assert_eq!(expanded.height, 552);
    }

    #[test]
    fn mixed_dpi_scales_sizes_and_margins() {
        let w = work(0.0, 0.0, 2560.0, 1400.0);
        let r125 = place(DockEdge::Right, false, 3, w, 1.25);
        // Right-docked flush width 64 * 1.25 = 80, height 156 * 1.25 = 195.
        assert_eq!(r125.width, 80);
        assert_eq!(r125.height, 195);
        assert_eq!(r125.x, 2560 - 80);
        let r150 = place(DockEdge::Top, false, 3, w, 1.5);
        // 156 * 1.5 = 234 wide, flush-docked height 64 * 1.5 = 96.
        assert_eq!(r150.height, 96);
        assert_eq!(r150.width, 234);
        assert_eq!(r150.y, 0);
    }

    #[test]
    fn negative_origin_monitor_is_supported() {
        let w = work(-1920.0, -200.0, 1920.0, 1080.0);
        let left = place(DockEdge::Left, false, 1, w, 1.0);
        assert_eq!(left.x, -1920);
        let right = place(DockEdge::Right, false, 1, w, 1.0);
        assert_eq!(right.x, -64);
        let top = place(DockEdge::Top, false, 1, w, 1.0);
        assert_eq!(top.y, -200);
        assert!(left.y >= -200);
        assert!(right.y >= -200);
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
        // Dragged below the work area: the bottom edge is now closest.
        assert_eq!(nearest_edge(500.0, 900.0, w), DockEdge::Bottom);
        assert_eq!(nearest_edge(500.0, 790.0, w), DockEdge::Bottom);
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
        assert_eq!(at80.shadow_pad, 16);
        assert!(SHADOW_PAD >= 16.0);
        assert_eq!(SHADOW_PAD, 16.0);
        assert_eq!(at80.card_gap, 6);
        assert_eq!(at80.edge_margin, 8);
        assert_eq!(at80.card_width, 370);
        assert_eq!(at80.card_height, 482);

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
            (36, 6, 27, 21, 22, 10, 6, 362)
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
            (60, 10, 45, 35, 38, 16, 10, 382)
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
            (78, 13, 59, 46, 49, 21, 13, 398)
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
        assert_eq!(p.rect.width, 80);
        assert_eq!(p.rect.height, 156);
        assert_eq!(p.card_side, CardSide::Right);

        // Out-of-range positions clamp flush into the work area, not to the
        // centre.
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
        assert_eq!(far.rect.x, 1920 - far.rect.width as i32);
        assert_eq!(far.rect.y, 0);
        assert_eq!(far.pads.right, FLUSH_PAD);
        assert_eq!(far.pads.top, FLUSH_PAD);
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

    #[test]
    fn bottom_dock_is_horizontal_centered_bottom_with_card_above() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let collapsed = place(DockEdge::Bottom, false, 3, w, 1.0);
        assert_eq!(collapsed.y, 1040 - 64);
        assert_eq!(collapsed.height, 64);
        assert_eq!(collapsed.width, 156);
        assert_eq!(collapsed.x, ((1920.0_f64 - 156.0) / 2.0).round() as i32);
        assert_eq!(default_card_side(DockEdge::Bottom), CardSide::Top);
        let p = place_detailed(DockEdge::Bottom, false, 3, w, 1.0, 0.8, None);
        assert_eq!(p.card_side, CardSide::Top);
        assert_eq!(p.capsule_width, 124.0);
        assert_eq!(p.capsule_height, 48.0);
        let expanded = place_detailed(DockEdge::Bottom, true, 2, w, 1.0, 0.8, None);
        assert_eq!(expanded.card_side, CardSide::Top);
        assert_eq!(
            expanded.rect.y + expanded.rect.height as i32,
            collapsed.y + collapsed.height as i32
        );
        assert_eq!(
            logical_window_size(DockEdge::Bottom, false, 3),
            logical_window_size(DockEdge::Top, false, 3)
        );
        assert_eq!(
            logical_window_size(DockEdge::Bottom, true, 2),
            logical_window_size(DockEdge::Top, true, 2)
        );
        // Capsule keeps its bottom screen position when the card opens above.
        let collapsed_capsule_y = collapsed.y as f64 + p.capsule_y;
        let expanded_capsule_y = expanded.rect.y as f64 + expanded.capsule_y;
        assert!((collapsed_capsule_y - expanded_capsule_y).abs() <= 1.0);
    }

    #[test]
    fn bottom_dock_supports_negative_origin_and_mixed_dpi() {
        let w = work(-1920.0, -200.0, 1920.0, 1080.0);
        let r = place(DockEdge::Bottom, false, 1, w, 1.0);
        assert_eq!(r.y, -200 + 1080 - 64);
        assert_eq!(r.height, 64);
        let dpi = place(
            DockEdge::Bottom,
            false,
            3,
            work(0.0, 0.0, 2560.0, 1400.0),
            1.5,
        );
        assert_eq!(dpi.width, 234);
        assert_eq!(dpi.height, 96);
        assert_eq!(dpi.y, 1400 - 96);
    }

    #[test]
    fn settle_free_drag_top_zone_becomes_horizontal_preserving_x() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let pads = EdgePads::uniform(16);
        // Vertical drag whose visible capsule top is 10px from the top
        // magnetically snaps flush: horizontal Top, centre x kept (830), y=0.
        let rect = PixelRect {
            x: 800,
            y: -6,
            width: 60,
            height: 136,
        };
        let (edge, pos) = settle_free_drag(rect, w, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos, CustomPosition { x: 752.0, y: 0.0 });
        assert_eq!(pos.x + 156.0 / 2.0, 830.0);
        // Visible capsule top at exactly HORIZONTAL_ZONE_PX (96) is horizontal
        // but outside the magnetic snap zone, so it keeps the capsule top (the
        // persisted anchor is offset by the uniform shadow pad).
        let boundary = PixelRect {
            x: 300,
            y: 80,
            width: 60,
            height: 136,
        };
        let (edge, pos) = settle_free_drag(boundary, w, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos, CustomPosition { x: 252.0, y: 80.0 });
        // One pixel below the boundary stays vertical with the visible
        // capsule top-left preserved.
        let outside = PixelRect {
            x: 300,
            y: 81,
            width: 60,
            height: 136,
        };
        let (edge, pos) = settle_free_drag(outside, w, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(pos, CustomPosition { x: 300.0, y: 81.0 });
        // A vertical free drag whose visible capsule is 10px from the left or
        // 18px from the right snaps flush to that edge while keeping y.
        let left = PixelRect {
            x: -6,
            y: 400,
            width: 60,
            height: 136,
        };
        assert_eq!(
            settle_free_drag(left, w, 1.0, DockEdge::Left, 3, 0.8, pads),
            (DockEdge::Left, CustomPosition { x: 0.0, y: 400.0 })
        );
        let right = PixelRect {
            x: 1858,
            y: 400,
            width: 60,
            height: 136,
        };
        assert_eq!(
            settle_free_drag(right, w, 1.0, DockEdge::Right, 3, 0.8, pads),
            (
                DockEdge::Right,
                CustomPosition {
                    x: 1919.0,
                    y: 400.0
                }
            )
        );
    }

    #[test]
    fn settle_free_drag_bottom_zone_becomes_horizontal_aligning_bottom() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let pads = EdgePads::uniform(16);
        // Visible capsule bottom 20px from the bottom (inside the 24px magnetic
        // zone): centre x preserved, persisted y is the bottom-1 sentinel.
        let rect = PixelRect {
            x: 800,
            y: 900,
            width: 60,
            height: 136,
        };
        let (edge, pos) = settle_free_drag(rect, w, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Bottom);
        assert_eq!(
            pos,
            CustomPosition {
                x: 752.0,
                y: 1039.0
            }
        );
        assert_eq!(pos.y, w.bottom() - 1.0);
        assert_eq!(pos.x + 156.0 / 2.0, 830.0);
        let placed = place_detailed(edge, false, 3, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.rect.bottom(), w.bottom());
        // Overshooting the work area still clamps flush against the bottom.
        let beyond = PixelRect {
            x: 800,
            y: 950,
            width: 60,
            height: 136,
        };
        let (edge, pos) = settle_free_drag(beyond, w, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Bottom);
        assert_eq!(
            pos,
            CustomPosition {
                x: 752.0,
                y: 1039.0
            }
        );
    }

    #[test]
    fn settle_free_drag_horizontal_to_vertical_preserves_center_or_side_margin() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let pads = EdgePads::uniform(16);
        // Horizontal capsule dropped mid-screen on the right half -> Right,
        // keeping the visible capsule centre (1068, 530).
        let centered = PixelRect {
            x: 1000,
            y: 500,
            width: 136,
            height: 60,
        };
        let (edge, pos) = settle_free_drag(centered, w, 1.0, DockEdge::Top, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Right);
        assert_eq!(
            pos,
            CustomPosition {
                x: 1028.0,
                y: 452.0
            }
        );
        assert_eq!(pos.x + 40.0, centered.center().0);
        assert_eq!(pos.y + 78.0, centered.center().1);
        // Visible capsule left 16px from the left edge -> magnetic snap Left
        // while keeping the released vertical centre.
        let near_left = PixelRect {
            x: 0,
            y: 500,
            width: 136,
            height: 60,
        };
        let (edge, pos) = settle_free_drag(near_left, w, 1.0, DockEdge::Top, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(pos, CustomPosition { x: 0.0, y: 452.0 });
        // Visible capsule right 20px from the right edge snaps flush right;
        // the persisted coordinate is the right-1 sentinel.
        let near_right = PixelRect {
            x: 1780,
            y: 500,
            width: 136,
            height: 60,
        };
        let (edge, pos) = settle_free_drag(near_right, w, 1.0, DockEdge::Top, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Right);
        assert_eq!(
            pos,
            CustomPosition {
                x: 1919.0,
                y: 452.0
            }
        );
        assert_eq!(pos.x, w.right() - 1.0);
    }

    #[test]
    fn settle_free_drag_preserves_top_left_same_orientation_and_clamps() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let pads = EdgePads::uniform(16);
        // Horizontal -> horizontal whose visible capsule top is 10px from top
        // keeps the released x and snaps the docked axis flush.
        let top = PixelRect {
            x: 1500,
            y: -6,
            width: 136,
            height: 60,
        };
        assert_eq!(
            settle_free_drag(top, w, 1.0, DockEdge::Top, 3, 0.8, pads),
            (DockEdge::Top, CustomPosition { x: 1500.0, y: 0.0 })
        );
        // Negative/over-range coordinates clamp into the work area without
        // snapping to the centre; clamped sides flush against the edges.
        let negative = PixelRect {
            x: -500,
            y: -500,
            width: 60,
            height: 136,
        };
        let (edge, pos) = settle_free_drag(negative, w, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos, CustomPosition { x: 0.0, y: 0.0 });
        let over = PixelRect {
            x: 5000,
            y: 5000,
            width: 60,
            height: 136,
        };
        let (edge, pos) = settle_free_drag(over, w, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Bottom);
        // Flush right/bottom persist as half-open-safe sentinels.
        assert_eq!(
            pos,
            CustomPosition {
                x: 1919.0,
                y: 1039.0
            }
        );
    }

    #[test]
    fn settle_free_drag_scales_zone_and_sizes_with_dpi_and_negative_monitor() {
        let w = work(0.0, 0.0, 2400.0, 1300.0);
        let pads = EdgePads::uniform(16);
        // 96 logical px * 1.25 DPI = 120 physical px zone; 24px magnetic zone
        // is 30 physical px. Visible capsule top is 110px from the work top
        // (rect y=90 plus 20px pad), inside the horizontal zone but outside
        // the magnetic zone.
        let inside = PixelRect {
            x: 1000,
            y: 90,
            width: 75,
            height: 170,
        };
        let (edge, pos) = settle_free_drag(inside, w, 1.25, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos, CustomPosition { x: 940.0, y: 90.0 });
        assert_eq!(pos.x + 195.0 / 2.0, 1037.5);
        let outside = PixelRect {
            x: 1000,
            y: 101,
            width: 75,
            height: 170,
        };
        let (edge, pos) = settle_free_drag(outside, w, 1.25, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(
            pos,
            CustomPosition {
                x: 1000.0,
                y: 101.0
            }
        );

        let negative_work = work(-1920.0, -180.0, 1920.0, 1080.0);
        let rect = PixelRect {
            x: -1000,
            y: -175,
            width: 60,
            height: 136,
        };
        let (edge, pos) = settle_free_drag(rect, negative_work, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        // Visible capsule top is 21px below the negative-origin work-area top
        // -> snapped flush to y = -180 instead of leaving a gap.
        assert_eq!(
            pos,
            CustomPosition {
                x: -1048.0,
                y: -180.0
            }
        );
    }

    fn capsule_screen(placement: &Placement, dpi: f64) -> (f64, f64, f64, f64) {
        (
            placement.rect.x as f64 + placement.capsule_x * dpi,
            placement.rect.y as f64 + placement.capsule_y * dpi,
            placement.capsule_width * dpi,
            placement.capsule_height * dpi,
        )
    }

    fn assert_inside_work(rect: PixelRect, work: &WorkArea) {
        assert!(
            rect.x as f64 >= work.x,
            "rect.x {} < work.x {}",
            rect.x,
            work.x
        );
        assert!(
            rect.y as f64 >= work.y,
            "rect.y {} < work.y {}",
            rect.y,
            work.y
        );
        assert!(
            rect.right() <= work.right() + 0.01,
            "rect right exceeds work"
        );
        assert!(
            rect.bottom() <= work.bottom() + 0.01,
            "rect bottom exceeds work"
        );
    }

    fn assert_capsule_flush(edge: DockEdge, screen: (f64, f64, f64, f64), work: &WorkArea) {
        let (x, y, w, h) = screen;
        match edge {
            DockEdge::Top => assert!((y - work.y).abs() <= 0.01, "top gap {}", y - work.y),
            DockEdge::Bottom => assert!(
                ((y + h) - work.bottom()).abs() <= 0.01,
                "bottom gap {}",
                work.bottom() - (y + h)
            ),
            DockEdge::Left => assert!((x - work.x).abs() <= 0.01, "left gap {}", x - work.x),
            DockEdge::Right => assert!(
                ((x + w) - work.right()).abs() <= 0.01,
                "right gap {}",
                work.right() - (x + w)
            ),
        }
    }

    fn assert_screen_inside_work(rect: (f64, f64, f64, f64), work: &WorkArea) {
        let (x, y, w, h) = rect;
        assert!(x >= work.x - 0.01, "x {x} < work.x {}", work.x);
        assert!(y >= work.y - 0.01, "y {y} < work.y {}", work.y);
        assert!(
            x + w <= work.right() + 0.01,
            "right {} > work.right {}",
            x + w,
            work.right()
        );
        assert!(
            y + h <= work.bottom() + 0.01,
            "bottom {} > work.bottom {}",
            y + h,
            work.bottom()
        );
    }

    /// Card visual rectangle in screen coordinates for an expanded placement.
    fn card_screen(
        placement: &Placement,
        edge: DockEdge,
        item_count: usize,
        ui_scale: f64,
        dpi: f64,
    ) -> (f64, f64, f64, f64) {
        let metrics = ScaledMetrics::for_scale(ui_scale).with_pads(placement.pads);
        let card_w = metrics.card_width as f64;
        let card_h = metrics.card_height as f64;
        let long = metrics.capsule_long_length(item_count);
        let thickness = metrics.capsule_thickness as f64;
        let gap = metrics.card_gap as f64;
        let pad_left = metrics.pad_left as f64;
        let pad_top = metrics.pad_top as f64;
        let win_x = placement.rect.x as f64;
        let win_y = placement.rect.y as f64;
        match edge {
            DockEdge::Top | DockEdge::Bottom => {
                let inner_w = long.max(card_w);
                let logical_x = pad_left + (inner_w - card_w) / 2.0;
                let logical_y = match placement.card_side {
                    CardSide::Top => pad_top,
                    _ => pad_top + thickness + gap,
                };
                (
                    win_x + logical_x * dpi,
                    win_y + logical_y * dpi,
                    card_w * dpi,
                    card_h * dpi,
                )
            }
            DockEdge::Left | DockEdge::Right => {
                let inner_h = long.max(card_h);
                let logical_y = pad_top + (inner_h - card_h) / 2.0;
                let logical_x = match placement.card_side {
                    CardSide::Left => pad_left,
                    _ => pad_left + thickness + gap,
                };
                (
                    win_x + logical_x * dpi,
                    win_y + logical_y * dpi,
                    card_w * dpi,
                    card_h * dpi,
                )
            }
        }
    }

    #[test]
    fn edge_pads_are_asymmetric_on_the_flush_side_and_backed_by_metrics() {
        let base = ScaledMetrics::default();
        assert_eq!(base.pads(), EdgePads::uniform(16));
        assert_eq!(
            (base.pad_top, base.pad_right, base.pad_bottom, base.pad_left),
            (16, 16, 16, 16)
        );
        for (edge, pads, collapsed, expanded) in [
            (
                DockEdge::Top,
                EdgePads {
                    top: 0,
                    right: 16,
                    bottom: 16,
                    left: 16,
                },
                (156.0, 64.0),
                (402.0, 552.0),
            ),
            (
                DockEdge::Bottom,
                EdgePads {
                    top: 16,
                    right: 16,
                    bottom: 0,
                    left: 16,
                },
                (156.0, 64.0),
                (402.0, 552.0),
            ),
            (
                DockEdge::Left,
                EdgePads {
                    top: 16,
                    right: 16,
                    bottom: 16,
                    left: 0,
                },
                (64.0, 156.0),
                (440.0, 514.0),
            ),
            (
                DockEdge::Right,
                EdgePads {
                    top: 16,
                    right: 0,
                    bottom: 16,
                    left: 16,
                },
                (64.0, 156.0),
                (440.0, 514.0),
            ),
        ] {
            assert_eq!(EdgePads::for_edge(edge, 16), pads);
            assert_eq!(pads.horizontal(), pads.left + pads.right);
            assert_eq!(pads.vertical(), pads.top + pads.bottom);
            let mut mutable = EdgePads::uniform(16);
            mutable.flush_edge(edge);
            assert_eq!(mutable, pads);
            let metrics = base.with_pads(pads);
            assert_eq!(
                (
                    metrics.pad_top,
                    metrics.pad_right,
                    metrics.pad_bottom,
                    metrics.pad_left
                ),
                (pads.top, pads.right, pads.bottom, pads.left)
            );
            assert_eq!(metrics.pads(), pads);
            // 3 items collapsed / 2 items expanded: long axis is 124 / 88 and
            // the 372x482 card dominates the expanded window dimensions.
            let c = metrics.logical_window_size(edge, false, 3);
            assert_eq!((c.width, c.height), collapsed);
            let e = metrics.logical_window_size(edge, true, 2);
            assert_eq!((e.width, e.height), expanded);
            // Default scale also uses full 16px shadow padding.
            let uniform = metrics.logical_window_size(edge, false, 3);
            assert!(uniform.width >= c.width && uniform.height >= c.height);
            assert_eq!(default_pads_for(edge, None, 0.8), pads);
            assert_eq!(
                default_pads_for(edge, Some(CustomPosition { x: 0.0, y: 0.0 }), 0.8),
                EdgePads::uniform(16)
            );
        }
        let top_metrics = base.with_pads(EdgePads::for_edge(DockEdge::Top, 16));
        assert_eq!(
            capsule_rect_logical(DockEdge::Top, false, 3, &top_metrics, CardSide::Bottom),
            (16.0, 0.0, 124.0, 48.0)
        );
        let right_metrics = base.with_pads(EdgePads::for_edge(DockEdge::Right, 16));
        assert_eq!(
            capsule_rect_logical(DockEdge::Right, true, 2, &right_metrics, CardSide::Left),
            (392.0, 213.0, 48.0, 88.0)
        );
    }

    #[test]
    fn docked_placement_flushes_each_edge_and_stays_inside_work_area() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        for edge in [
            DockEdge::Top,
            DockEdge::Bottom,
            DockEdge::Left,
            DockEdge::Right,
        ] {
            let expected_pads = EdgePads::for_edge(edge, 16);
            let collapsed = place_detailed(edge, false, 3, w, 1.0, 0.8, None);
            assert_eq!(collapsed.pads, expected_pads);
            assert_inside_work(collapsed.rect, &w);
            assert_capsule_flush(edge, capsule_screen(&collapsed, 1.0), &w);
            let expanded = place_detailed(edge, true, 3, w, 1.0, 0.8, None);
            assert_eq!(expanded.pads, expected_pads);
            assert_inside_work(expanded.rect, &w);
            assert_capsule_flush(edge, capsule_screen(&expanded, 1.0), &w);
            // Docked edge margin is 0 on the dock axis and the window hugs the
            // exact work-area boundary.
            match edge {
                DockEdge::Top => assert_eq!(collapsed.rect.y, 0),
                DockEdge::Bottom => {
                    assert_eq!(collapsed.rect.bottom(), w.bottom());
                }
                DockEdge::Left => assert_eq!(collapsed.rect.x, 0),
                DockEdge::Right => {
                    assert_eq!(collapsed.rect.right(), w.right());
                }
            }
        }
    }

    #[test]
    fn free_interior_position_keeps_uniform_pads() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let p = place_detailed(
            DockEdge::Right,
            false,
            3,
            w,
            1.0,
            0.8,
            Some(CustomPosition { x: 400.0, y: 300.0 }),
        );
        assert_eq!(p.pads, EdgePads::uniform(16));
        assert_eq!(capsule_screen(&p, 1.0), (416.0, 316.0, 48.0, 124.0));
    }

    #[test]
    fn settle_free_drag_magnetically_snaps_all_four_edges_within_zone() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let pads = EdgePads::uniform(16);
        // Top: horizontal whose visible capsule top is 10px from the top ->
        // flush y=0, free x kept (visible left 1516 stays 1516).
        let top = PixelRect {
            x: 1500,
            y: -6,
            width: 120,
            height: 80,
        };
        let (edge, pos) = settle_free_drag(top, w, 1.0, DockEdge::Top, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos, CustomPosition { x: 1500.0, y: 0.0 });
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads.top, FLUSH_PAD);
        assert_eq!((placed.rect.x, placed.rect.y), (1500, 0));
        assert_eq!(capsule_screen(&placed, 1.0).0, 1516.0);
        assert_capsule_flush(edge, capsule_screen(&placed, 1.0), &w);
        // Visible capsule top 25px from the top is still Top by the 96px zone
        // but does not snap flush.
        let top_out = PixelRect {
            x: 1500,
            y: 9,
            width: 120,
            height: 80,
        };
        let (edge, pos) = settle_free_drag(top_out, w, 1.0, DockEdge::Top, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos, CustomPosition { x: 1500.0, y: 9.0 });
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads, pads);
        assert_eq!(capsule_screen(&placed, 1.0).1, 25.0);

        // Bottom: visible capsule bottom 20px from the bottom -> flush, free x
        // kept, persisted y is the bottom-1 sentinel.
        let bottom = PixelRect {
            x: 600,
            y: 956,
            width: 120,
            height: 80,
        };
        let (edge, pos) = settle_free_drag(bottom, w, 1.0, DockEdge::Bottom, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Bottom);
        assert_eq!(
            pos,
            CustomPosition {
                x: 600.0,
                y: 1039.0
            }
        );
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads.bottom, FLUSH_PAD);
        assert_eq!(placed.rect.bottom(), w.bottom());
        assert_eq!(capsule_screen(&placed, 1.0).0, 616.0);
        assert_capsule_flush(edge, capsule_screen(&placed, 1.0), &w);
        let bottom_out = PixelRect {
            x: 600,
            y: 951,
            width: 120,
            height: 80,
        };
        let (edge, pos) = settle_free_drag(bottom_out, w, 1.0, DockEdge::Bottom, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Bottom);
        assert_eq!(pos, CustomPosition { x: 600.0, y: 951.0 });
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads, pads);
        assert_eq!(capsule_screen(&placed, 1.0).1 + 48.0, 1015.0);

        // Left: visible capsule left 10px from the left -> flush x=0, free y kept.
        let left = PixelRect {
            x: -6,
            y: 400,
            width: 80,
            height: 120,
        };
        let (edge, pos) = settle_free_drag(left, w, 1.0, DockEdge::Left, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(pos, CustomPosition { x: 0.0, y: 400.0 });
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads.left, FLUSH_PAD);
        assert_eq!(placed.rect.x, 0);
        assert_eq!(capsule_screen(&placed, 1.0).1, 416.0);
        assert_capsule_flush(edge, capsule_screen(&placed, 1.0), &w);
        let left_out = PixelRect {
            x: 9,
            y: 400,
            width: 80,
            height: 120,
        };
        let (edge, pos) = settle_free_drag(left_out, w, 1.0, DockEdge::Left, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(pos, CustomPosition { x: 9.0, y: 400.0 });
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads, pads);
        assert_eq!(capsule_screen(&placed, 1.0).0, 25.0);

        // Right: visible capsule right 18px from the right -> flush right via
        // the right-1 sentinel, free y kept.
        let right = PixelRect {
            x: 1838,
            y: 400,
            width: 80,
            height: 120,
        };
        let (edge, pos) = settle_free_drag(right, w, 1.0, DockEdge::Right, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Right);
        assert_eq!(
            pos,
            CustomPosition {
                x: 1919.0,
                y: 400.0
            }
        );
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads.right, FLUSH_PAD);
        assert_eq!(placed.rect.right(), w.right());
        assert_eq!(capsule_screen(&placed, 1.0).1, 416.0);
        assert_capsule_flush(edge, capsule_screen(&placed, 1.0), &w);
        let right_out = PixelRect {
            x: 1831,
            y: 400,
            width: 80,
            height: 120,
        };
        let (edge, pos) = settle_free_drag(right_out, w, 1.0, DockEdge::Right, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Right);
        assert_eq!(
            pos,
            CustomPosition {
                x: 1831.0,
                y: 400.0
            }
        );
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads, pads);
        assert_eq!(capsule_screen(&placed, 1.0).0 + 48.0, 1895.0);
    }

    #[test]
    fn magnetic_snap_zone_scales_with_dpi() {
        let w = work(0.0, 0.0, 2400.0, 1300.0);
        let pads = EdgePads::uniform(16);
        // 24 logical px * 1.25 DPI = 30 physical px magnetic zone; visible
        // capsule edges are inset by 16 logical px * 1.25 = 20 physical px.
        let inside = PixelRect {
            x: 9,
            y: 500,
            width: 100,
            height: 150,
        };
        let (edge, pos) = settle_free_drag(inside, w, 1.25, DockEdge::Right, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(pos, CustomPosition { x: 0.0, y: 500.0 });
        let placed = place_detailed(edge, false, 2, w, 1.25, 0.8, Some(pos));
        assert_eq!(placed.pads.left, FLUSH_PAD);
        assert_capsule_flush(edge, capsule_screen(&placed, 1.25), &w);

        let outside = PixelRect {
            x: 11,
            y: 500,
            width: 100,
            height: 150,
        };
        let (edge, pos) = settle_free_drag(outside, w, 1.25, DockEdge::Right, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(pos, CustomPosition { x: 11.0, y: 500.0 });
        let placed = place_detailed(edge, false, 2, w, 1.25, 0.8, Some(pos));
        assert_eq!(placed.pads, pads);
        assert_eq!(capsule_screen(&placed, 1.25).0, 31.0);

        // Top edge at 1.25 DPI: visible 29px snaps flush, visible 31px does not.
        let top_in = PixelRect {
            x: 800,
            y: 9,
            width: 100,
            height: 150,
        };
        let (edge, pos) = settle_free_drag(top_in, w, 1.25, DockEdge::Right, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos.y, 0.0);
        let placed = place_detailed(edge, false, 2, w, 1.25, 0.8, Some(pos));
        assert_eq!(placed.pads.top, FLUSH_PAD);
        assert_capsule_flush(edge, capsule_screen(&placed, 1.25), &w);
        let top_out = PixelRect {
            x: 800,
            y: 11,
            width: 100,
            height: 150,
        };
        let (edge, pos) = settle_free_drag(top_out, w, 1.25, DockEdge::Right, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos.y, 11.0);
        let placed = place_detailed(edge, false, 2, w, 1.25, 0.8, Some(pos));
        assert_eq!(placed.pads, pads);
        assert_eq!(capsule_screen(&placed, 1.25).1, 31.0);
    }

    #[test]
    fn negative_origin_monitor_flushes_and_clamps_without_bleeding() {
        let w = work(-1920.0, -200.0, 1920.0, 1080.0);
        for edge in [
            DockEdge::Top,
            DockEdge::Bottom,
            DockEdge::Left,
            DockEdge::Right,
        ] {
            for expanded in [false, true] {
                let p = place_detailed(edge, expanded, 3, w, 1.25, 0.8, None);
                assert_eq!(p.pads, EdgePads::for_edge(edge, 16));
                assert_inside_work(p.rect, &w);
                assert_capsule_flush(edge, capsule_screen(&p, 1.25), &w);
            }
        }

        // Magnetic snap on the negative-origin monitor: top snap stays within
        // this monitor's work area and flushes to its edge.
        let pads = EdgePads::uniform(16);
        let rect = PixelRect {
            x: -1000,
            y: -200,
            width: 75,
            height: 170,
        };
        let (edge, pos) = settle_free_drag(rect, w, 1.0, DockEdge::Right, 3, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos.y, -200.0);
        for expanded in [false, true] {
            let p = place_detailed(edge, expanded, 3, w, 1.0, 0.8, Some(pos));
            assert_inside_work(p.rect, &w);
            if !expanded {
                assert_capsule_flush(edge, capsule_screen(&p, 1.0), &w);
            }
        }

        // Saved positions far outside the negative-origin monitor clamp
        // strictly inside its work area (never onto a neighbouring display).
        for pos in [
            CustomPosition {
                x: -9999.0,
                y: -9999.0,
            },
            CustomPosition {
                x: 9999.0,
                y: 9999.0,
            },
        ] {
            for expanded in [false, true] {
                let p = place_detailed(DockEdge::Right, expanded, 3, w, 1.0, 0.8, Some(pos));
                assert_inside_work(p.rect, &w);
            }
        }
    }

    #[test]
    fn expand_and_collapse_keep_capsule_anchored_with_zero_offset() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        // Docked on all four edges: exact zero displacement at 1.0 DPI.
        for edge in [
            DockEdge::Top,
            DockEdge::Bottom,
            DockEdge::Left,
            DockEdge::Right,
        ] {
            let collapsed = place_detailed(edge, false, 2, w, 1.0, 0.8, None);
            let expanded = place_detailed(edge, true, 2, w, 1.0, 0.8, None);
            let expected_pads = EdgePads::for_edge(edge, 16);
            assert_eq!(collapsed.pads, expected_pads);
            assert_eq!(expanded.pads, expected_pads);
            let c0 = capsule_screen(&collapsed, 1.0);
            let c1 = capsule_screen(&expanded, 1.0);
            assert_eq!(c0, c1, "docked {edge:?} capsule moved");
            assert_capsule_flush(edge, c0, &w);
            assert_capsule_flush(edge, c1, &w);
            assert_inside_work(collapsed.rect, &w);
            assert_inside_work(expanded.rect, &w);
        }

        // Free positions magnetically snapped to each edge: zero displacement
        // and both states keep the capsule flush.
        let released = [
            (
                DockEdge::Top,
                PixelRect {
                    x: 800,
                    y: -8,
                    width: 120,
                    height: 80,
                },
            ),
            (
                DockEdge::Bottom,
                PixelRect {
                    x: 800,
                    y: 968,
                    width: 120,
                    height: 80,
                },
            ),
            (
                DockEdge::Left,
                PixelRect {
                    x: -8,
                    y: 400,
                    width: 80,
                    height: 120,
                },
            ),
            (
                DockEdge::Right,
                PixelRect {
                    x: 1848,
                    y: 400,
                    width: 80,
                    height: 120,
                },
            ),
        ];
        let pads = EdgePads::uniform(16);
        for (expected_edge, rect) in released {
            let (edge, pos) = settle_free_drag(rect, w, 1.0, expected_edge, 2, 0.8, pads);
            assert_eq!(edge, expected_edge);
            let collapsed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
            let expanded = place_detailed(edge, true, 2, w, 1.0, 0.8, Some(pos));
            let expected_pads = EdgePads::for_edge(edge, 16);
            assert_eq!(collapsed.pads, expected_pads);
            assert_eq!(expanded.pads, expected_pads);
            let c0 = capsule_screen(&collapsed, 1.0);
            let c1 = capsule_screen(&expanded, 1.0);
            assert_eq!(c0, c1, "snapped {edge:?} capsule moved");
            assert_capsule_flush(edge, c0, &w);
            assert_capsule_flush(edge, c1, &w);
            assert_inside_work(collapsed.rect, &w);
            assert_inside_work(expanded.rect, &w);
            // Settled position is idempotent when placed again.
            let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
            assert_eq!(
                (placed.rect.x, placed.rect.y),
                (collapsed.rect.x, collapsed.rect.y)
            );
        }
    }

    #[test]
    fn right_and_bottom_flush_persist_when_item_count_or_scale_shrinks() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let current_pads = EdgePads::uniform(16);
        for scale in [0.8, 1.3] {
            let m = ScaledMetrics::for_scale(scale);
            let long = m.capsule_long_length(3);
            let thickness = m.capsule_thickness as f64;
            let rect_w = (long + 32.0).round() as u32;
            let rect_h = (thickness + 32.0).round() as u32;
            let rect_x = (w.right() - 10.0 - long - 16.0).round() as i32;

            // Top-right corner: visible capsule 5px from top, 10px from right.
            let rect = PixelRect {
                x: rect_x,
                y: (w.y + 5.0 - 16.0).round() as i32,
                width: rect_w,
                height: rect_h,
            };
            let (edge, pos) = settle_free_drag(rect, w, 1.0, DockEdge::Top, 3, scale, current_pads);
            assert_eq!(edge, DockEdge::Top);
            assert_eq!(pos.y, w.y);
            assert_eq!(pos.x, w.right() - 1.0);
            assert!(pos.x >= w.x && pos.x < w.right());
            assert!(pos.x < 1920.0, "right sentinel must stay in monitor 1");
            for (count, ui_scale) in [(3, scale), (2, 0.6), (0, 0.6), (2, scale), (0, scale)] {
                for expanded in [false, true] {
                    let p = place_detailed(edge, expanded, count, w, 1.0, ui_scale, Some(pos));
                    let (cx, _cy, cw, _ch) = capsule_screen(&p, 1.0);
                    assert!(
                        (cx + cw - w.right()).abs() <= 0.01,
                        "top-right scale {scale} -> {count}@{ui_scale} expanded {expanded}: right {}",
                        cx + cw
                    );
                    assert_eq!(p.pads.right, FLUSH_PAD);
                    assert_inside_work(p.rect, &w);
                }
            }

            // Bottom-right corner: visible capsule 5px from bottom, 10px right.
            let rect_bottom = PixelRect {
                x: rect_x,
                y: (w.bottom() - 5.0 - thickness - 16.0).round() as i32,
                width: rect_w,
                height: rect_h,
            };
            let (edge, pos) = settle_free_drag(
                rect_bottom,
                w,
                1.0,
                DockEdge::Bottom,
                3,
                scale,
                current_pads,
            );
            assert_eq!(edge, DockEdge::Bottom);
            assert_eq!(pos.y, w.bottom() - 1.0);
            assert_eq!(pos.x, w.right() - 1.0);
            assert!(pos.y >= w.y && pos.y < w.bottom());
            for (count, ui_scale) in [(3, scale), (2, 0.6), (0, 0.6), (2, scale), (0, scale)] {
                for expanded in [false, true] {
                    let p = place_detailed(edge, expanded, count, w, 1.0, ui_scale, Some(pos));
                    let (cx, cy, cw, ch) = capsule_screen(&p, 1.0);
                    assert!(
                        (cx + cw - w.right()).abs() <= 0.01,
                        "bottom-right scale {scale} -> {count}@{ui_scale} expanded {expanded}: right {}",
                        cx + cw
                    );
                    assert!(
                        (cy + ch - w.bottom()).abs() <= 0.01,
                        "bottom-right scale {scale} -> {count}@{ui_scale} expanded {expanded}: bottom {}",
                        cy + ch
                    );
                    assert_eq!(p.pads.right, FLUSH_PAD);
                    assert_eq!(p.pads.bottom, FLUSH_PAD);
                    assert_inside_work(p.rect, &w);
                }
            }

            // Legacy `work.right() - cw` anchors still resolve flush at the
            // current size.
            let legacy = CustomPosition {
                x: w.right() - (long + 32.0),
                y: w.y,
            };
            let legacy_placed =
                place_detailed(DockEdge::Top, false, 3, w, 1.0, scale, Some(legacy));
            let (lcx, _, lcw, _) = capsule_screen(&legacy_placed, 1.0);
            assert_eq!(legacy_placed.pads.right, FLUSH_PAD);
            assert!((lcx + lcw - w.right()).abs() <= 0.01);
        }

        // Adjacent monitor [1920, 3840): the right sentinel stays in that
        // monitor's half-open work interval as well.
        let right_monitor = work(1920.0, 0.0, 1920.0, 1040.0);
        let m = ScaledMetrics::for_scale(0.8);
        let long = m.capsule_long_length(3);
        let thickness = m.capsule_thickness as f64;
        let rect = PixelRect {
            x: (right_monitor.right() - 10.0 - long - 16.0).round() as i32,
            y: -11,
            width: (long + 32.0).round() as u32,
            height: (thickness + 32.0).round() as u32,
        };
        let (edge, pos) = settle_free_drag(
            rect,
            right_monitor,
            1.0,
            DockEdge::Top,
            3,
            0.8,
            current_pads,
        );
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos.x, 3839.0);
        assert!(pos.x >= 1920.0 && pos.x < 3840.0);
        let placed = place_detailed(edge, false, 3, right_monitor, 1.0, 0.8, Some(pos));
        let (cx, _, cw, _) = capsule_screen(&placed, 1.0);
        assert_eq!(placed.pads.right, FLUSH_PAD);
        assert!((cx + cw - right_monitor.right()).abs() <= 0.01);
    }

    #[test]
    fn magnetic_snap_tie_priority_is_top_bottom_left_right() {
        let pads = EdgePads::uniform(16);
        // Top vs Bottom tie (both 16px): Top wins.
        let short = work(0.0, 0.0, 1920.0, 120.0);
        let rect = PixelRect {
            x: 800,
            y: 0,
            width: 80,
            height: 120,
        };
        let (edge, _) = settle_free_drag(rect, short, 1.0, DockEdge::Right, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Top);

        // Bottom vs Left tie (both 10px): Bottom wins.
        let square = work(0.0, 0.0, 400.0, 400.0);
        let rect = PixelRect {
            x: -6,
            y: 286,
            width: 80,
            height: 120,
        };
        let (edge, _) = settle_free_drag(rect, square, 1.0, DockEdge::Right, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Bottom);

        // Left vs Right tie (both 10px): Left wins.
        let rect = PixelRect {
            x: -6,
            y: 156,
            width: 412,
            height: 120,
        };
        let (edge, _) = settle_free_drag(rect, square, 1.0, DockEdge::Top, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Left);

        // Only Right is inside the zone: Right is selected.
        let rect = PixelRect {
            x: 306,
            y: 160,
            width: 100,
            height: 120,
        };
        let (edge, _) = settle_free_drag(rect, square, 1.0, DockEdge::Left, 2, 0.8, pads);
        assert_eq!(edge, DockEdge::Right);
    }

    #[test]
    fn settle_free_drag_uses_visible_capsule_and_reanchors_from_flush_edges() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        let uniform = EdgePads::uniform(16);

        // Uniform pads: window is 10px from the left, but the visible capsule
        // left edge is 26px away (> 24px), so it must NOT snap flush.
        let rect = PixelRect {
            x: 10,
            y: 400,
            width: 80,
            height: 120,
        };
        let (edge, pos) = settle_free_drag(rect, w, 1.0, DockEdge::Left, 2, 0.8, uniform);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(pos, CustomPosition { x: 10.0, y: 400.0 });
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads, uniform);
        assert_eq!(capsule_screen(&placed, 1.0).0, 26.0);

        // Dragging a flush-Left window into the interior back-calculates the
        // uniform-pad anchor from the visible capsule so nothing jumps 16px.
        let flush_left_pads = EdgePads::for_edge(DockEdge::Left, 16);
        let dragged = PixelRect {
            x: 500,
            y: 400,
            width: 64,
            height: 120,
        };
        let (edge, pos) =
            settle_free_drag(dragged, w, 1.0, DockEdge::Left, 2, 0.8, flush_left_pads);
        assert_eq!(edge, DockEdge::Left);
        assert_eq!(pos, CustomPosition { x: 484.0, y: 400.0 });
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads, uniform);
        // Visible capsule was at (500, 416) before release and stays there.
        assert_eq!(capsule_screen(&placed, 1.0).0, 500.0);
        assert_eq!(capsule_screen(&placed, 1.0).1, 416.0);

        // Dragging a flush-Top window down to a visible capsule top of 50px
        // (outside the 24px snap zone, inside the 96px horizontal zone) keeps
        // the capsule top at 50px instead of adding the shadow pad twice.
        let flush_top_pads = EdgePads::for_edge(DockEdge::Top, 16);
        let dragged_top = PixelRect {
            x: 400,
            y: 50,
            width: 120,
            height: 64,
        };
        let (edge, pos) =
            settle_free_drag(dragged_top, w, 1.0, DockEdge::Top, 2, 0.8, flush_top_pads);
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(pos, CustomPosition { x: 400.0, y: 34.0 });
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads, uniform);
        assert_eq!(capsule_screen(&placed, 1.0).1, 50.0);

        // Dragging a flush-Right window to 20px from the right (visible edge)
        // snaps flush using the visible capsule right edge.
        let flush_right_pads = EdgePads::for_edge(DockEdge::Right, 16);
        let dragged_right = PixelRect {
            x: 1836,
            y: 400,
            width: 64,
            height: 120,
        };
        let (edge, pos) = settle_free_drag(
            dragged_right,
            w,
            1.0,
            DockEdge::Right,
            2,
            0.8,
            flush_right_pads,
        );
        assert_eq!(edge, DockEdge::Right);
        assert_eq!(
            pos,
            CustomPosition {
                x: 1919.0,
                y: 400.0
            }
        );
        let placed = place_detailed(edge, false, 2, w, 1.0, 0.8, Some(pos));
        assert_eq!(placed.pads.right, FLUSH_PAD);
        assert_capsule_flush(edge, capsule_screen(&placed, 1.0), &w);
    }

    #[test]
    fn free_hover_expansion_keeps_capsule_anchored_in_corners_and_near_edges() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);

        let assert_stable = |edge: DockEdge,
                             pos: CustomPosition,
                             item_count: usize,
                             ui_scale: f64| {
            let collapsed = place_detailed(edge, false, item_count, w, 1.0, ui_scale, Some(pos));
            let expanded = place_detailed(edge, true, item_count, w, 1.0, ui_scale, Some(pos));
            let c0 = capsule_screen(&collapsed, 1.0);
            let c1 = capsule_screen(&expanded, 1.0);
            assert!(
                (c0.0 - c1.0).abs() <= 1e-6 && (c0.1 - c1.1).abs() <= 1e-6,
                "edge {edge:?} pos {pos:?} count {item_count} scale {ui_scale}: \
                 capsule moved ({}, {}) -> ({}, {})",
                c0.0,
                c0.1,
                c1.0,
                c1.1
            );
            assert_eq!((c0.2, c0.3), (c1.2, c1.3));
            assert_inside_work(collapsed.rect, &w);
            assert_inside_work(expanded.rect, &w);
            assert_screen_inside_work(card_screen(&expanded, edge, item_count, ui_scale, 1.0), &w);
            assert_eq!(collapsed.capsule_offset_x, None);
            assert_eq!(collapsed.capsule_offset_y, None);
            if edge.is_vertical() {
                assert_eq!(expanded.capsule_offset_x, None);
                let offset = expanded
                    .capsule_offset_y
                    .expect("vertical expanded placement needs y offset");
                assert!(offset >= 0.0);
                assert!((offset - (expanded.capsule_y - expanded.pads.top as f64)).abs() <= 1e-9);
            } else {
                assert_eq!(expanded.capsule_offset_y, None);
                let offset = expanded
                    .capsule_offset_x
                    .expect("horizontal expanded placement needs x offset");
                assert!(offset >= 0.0);
                assert!((offset - (expanded.capsule_x - expanded.pads.left as f64)).abs() <= 1e-9);
            }
            // Capsule keeps whichever screen edges it touched while collapsed.
            if (pos.x - w.x).abs() <= 1e-9 {
                assert!((c0.0 - w.x).abs() <= 0.01);
            }
            if (pos.x - (w.right() - 1.0)).abs() <= 1e-9 {
                assert!(((c0.0 + c0.2) - w.right()).abs() <= 0.01);
            }
            if (pos.y - w.y).abs() <= 1e-9 {
                assert!((c0.1 - w.y).abs() <= 0.01);
            }
            if (pos.y - (w.bottom() - 1.0)).abs() <= 1e-9 {
                assert!(((c0.1 + c0.3) - w.bottom()).abs() <= 0.01);
            }
        };

        // Gate case: 0.8 scale, 1920x1040, 3 items, top-right corner settled
        // from a 3-item drag, then expanded/collapsed.
        let m = ScaledMetrics::for_scale(0.8);
        let long = m.capsule_long_length(3);
        let thickness = m.capsule_thickness as f64;
        let released = PixelRect {
            x: (w.right() - 10.0 - long - 16.0) as i32,
            y: -11,
            width: (long + 32.0) as u32,
            height: (thickness + 32.0) as u32,
        };
        let (edge, top_right_pos) = settle_free_drag(
            released,
            w,
            1.0,
            DockEdge::Top,
            3,
            0.8,
            EdgePads::uniform(16),
        );
        assert_eq!(edge, DockEdge::Top);
        assert_eq!(top_right_pos, CustomPosition { x: 1919.0, y: 0.0 });
        assert_stable(edge, top_right_pos, 3, 0.8);

        // Near-edge right position: pos.x = 1720 with 3 items clamps the
        // expanded window to x = 1518; the capsule offset keeps it at 1736.
        let near_pos = CustomPosition { x: 1720.0, y: 0.0 };
        assert_stable(DockEdge::Top, near_pos, 3, 0.8);
        let near_expanded = place_detailed(DockEdge::Top, true, 3, w, 1.0, 0.8, Some(near_pos));
        assert_eq!(near_expanded.rect.x, 1518);
        assert_eq!(near_expanded.capsule_offset_x, Some(202.0));
        assert_eq!(capsule_screen(&near_expanded, 1.0).0, 1736.0);

        // Four corners on horizontal edges and four corners on vertical edges,
        // plus near-edge vertical placements and scale variants.
        let cases = [
            (DockEdge::Top, CustomPosition { x: 0.0, y: 0.0 }, 3, 0.8),
            (DockEdge::Top, CustomPosition { x: 1919.0, y: 0.0 }, 3, 0.8),
            (
                DockEdge::Bottom,
                CustomPosition { x: 0.0, y: 1039.0 },
                3,
                0.8,
            ),
            (
                DockEdge::Bottom,
                CustomPosition {
                    x: 1919.0,
                    y: 1039.0,
                },
                3,
                0.8,
            ),
            (DockEdge::Left, CustomPosition { x: 0.0, y: 0.0 }, 3, 0.8),
            (DockEdge::Left, CustomPosition { x: 0.0, y: 1039.0 }, 3, 0.8),
            (
                DockEdge::Right,
                CustomPosition { x: 1919.0, y: 0.0 },
                3,
                0.8,
            ),
            (
                DockEdge::Right,
                CustomPosition {
                    x: 1919.0,
                    y: 1039.0,
                },
                3,
                0.8,
            ),
            (DockEdge::Left, CustomPosition { x: 0.0, y: 400.0 }, 2, 0.8),
            (
                DockEdge::Right,
                CustomPosition {
                    x: 1919.0,
                    y: 400.0,
                },
                2,
                0.8,
            ),
            (DockEdge::Top, CustomPosition { x: 1919.0, y: 0.0 }, 2, 1.3),
            (
                DockEdge::Bottom,
                CustomPosition {
                    x: 1919.0,
                    y: 1039.0,
                },
                0,
                0.6,
            ),
            (DockEdge::Left, CustomPosition { x: 0.0, y: 0.0 }, 2, 1.3),
            (
                DockEdge::Right,
                CustomPosition {
                    x: 1919.0,
                    y: 1039.0,
                },
                0,
                0.6,
            ),
        ];
        for (edge, pos, item_count, ui_scale) in cases {
            assert_stable(edge, pos, item_count, ui_scale);
        }
    }

    #[test]
    fn expanded_card_slot_matches_card_screen_and_keeps_gap() {
        let w = work(0.0, 0.0, 1920.0, 1040.0);
        for edge in [
            DockEdge::Left,
            DockEdge::Right,
            DockEdge::Top,
            DockEdge::Bottom,
        ] {
            for ui_scale in [0.6, 0.8, 1.0, 1.3] {
                for item_count in [0usize, 2, 8, 12] {
                    for pos in [
                        None,
                        Some(CustomPosition { x: 0.0, y: 0.0 }),
                        Some(CustomPosition {
                            x: w.right() - 200.0,
                            y: 300.0,
                        }),
                        Some(CustomPosition {
                            x: 900.0,
                            y: w.bottom() - 120.0,
                        }),
                    ] {
                        let expanded =
                            place_detailed(edge, true, item_count, w, 1.0, ui_scale, pos);
                        let (x, y, cw, ch) = placement_card_rect(&expanded, edge, ui_scale);
                        let expected = card_screen(&expanded, edge, item_count, ui_scale, 1.0);
                        assert!((x - (expected.0 - f64::from(expanded.rect.x))).abs() < 1e-6);
                        assert!((y - (expected.1 - f64::from(expanded.rect.y))).abs() < 1e-6);
                        assert_eq!((cw, ch), (expected.2, expected.3));

                        // Local card rect keeps the exact configured gap to the
                        // capsule in `card_side`'s direction (offsets apply on
                        // the cross axis only, so main-axis gap never changes).
                        let cap_x = expanded.capsule_x;
                        let cap_y = expanded.capsule_y;
                        let gap = f64::from(ScaledMetrics::for_scale(ui_scale).card_gap);
                        match expanded.card_side {
                            CardSide::Left => {
                                assert!(((x + cw + gap) - cap_x).abs() < 1e-6);
                            }
                            CardSide::Right => {
                                assert!(((cap_x + expanded.capsule_width + gap) - x).abs() < 1e-6);
                            }
                            CardSide::Top => {
                                assert!(((y + ch + gap) - cap_y).abs() < 1e-6);
                            }
                            CardSide::Bottom => {
                                assert!(((cap_y + expanded.capsule_height + gap) - y).abs() < 1e-6);
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn fixed_expanded_canvas_capsule_screen_position_matches_collapsed_capsule() {
        let work_areas = [
            work(0.0, 0.0, 1920.0, 1040.0),
            work(-1440.0, 80.0, 1440.0, 880.0),
            work(100.0, 50.0, 800.0, 640.0),
        ];
        for w in work_areas {
            for edge in [
                DockEdge::Left,
                DockEdge::Right,
                DockEdge::Top,
                DockEdge::Bottom,
            ] {
                for ui_scale in [0.6, 0.8, 1.0, 1.3] {
                    for item_count in [0usize, 1, 4, 8, 9, 17] {
                        let positions = [
                            None,
                            Some(CustomPosition { x: w.x, y: w.y }),
                            Some(CustomPosition {
                                x: w.right() - 1.0,
                                y: w.bottom() - 1.0,
                            }),
                            Some(CustomPosition {
                                x: w.x + w.width * 0.5,
                                y: w.y + w.height * 0.5,
                            }),
                            Some(CustomPosition {
                                x: w.x + 12.0,
                                y: w.bottom() - 40.0,
                            }),
                        ];
                        for pos in positions {
                            let collapsed =
                                place_detailed(edge, false, item_count, w, 1.0, ui_scale, pos);
                            let expanded =
                                place_fixed_canvas(edge, item_count, w, 1.0, ui_scale, pos);
                            // Fixed canvas renders the capsule at its fixed local slot
                            // inside `expanded.rect`; its screen origin equals the
                            // collapsed capsule's screen origin within 1 px.
                            let fixed_screen = (
                                f64::from(expanded.rect.x) + expanded.capsule_x,
                                f64::from(expanded.rect.y) + expanded.capsule_y,
                            );
                            let c0 = capsule_screen(&collapsed, 1.0);
                            assert!(
                                (fixed_screen.0 - c0.0).abs() < 1e-6
                                    && (fixed_screen.1 - c0.1).abs() < 1e-6,
                                "fixed-canvas capsule drift edge {edge:?} scale {ui_scale} count {item_count} pos {pos:?}: {fixed_screen:?} vs collapsed {c0:?}"
                            );
                            assert_eq!(expanded.capsule_width, collapsed.capsule_width);
                            assert_eq!(expanded.capsule_height, collapsed.capsule_height);
                            assert_eq!(expanded.capsule_offset_x, None);
                            assert_eq!(expanded.capsule_offset_y, None);
                        }
                    }
                }
            }
        }
    }

    fn assert_fixed_canvas_invariants(
        w: WorkArea,
        edge: DockEdge,
        item_count: usize,
        ui_scale: f64,
        pos: Option<CustomPosition>,
    ) {
        let collapsed = place_detailed(edge, false, item_count, w, 1.0, ui_scale, pos);
        let canvas = place_fixed_canvas(edge, item_count, w, 1.0, ui_scale, pos);
        let (cap_sx, cap_sy, cap_w, cap_h) = (
            f64::from(canvas.rect.x) + canvas.capsule_x,
            f64::from(canvas.rect.y) + canvas.capsule_y,
            canvas.capsule_width,
            canvas.capsule_height,
        );
        let (c0x, c0y, c0w, c0h) = capsule_screen(&collapsed, 1.0);
        assert!(
            (cap_sx - c0x).abs() < 1e-6
                && (cap_sy - c0y).abs() < 1e-6
                && (cap_w - c0w).abs() < 1e-6
                && (cap_h - c0h).abs() < 1e-6,
            "capsule drift edge {edge:?} scale {ui_scale} count {item_count} pos {pos:?}: ({cap_sx},{cap_sy}) vs ({c0x},{c0y})"
        );
        assert_eq!(canvas.capsule_offset_x, None);
        assert_eq!(canvas.capsule_offset_y, None);

        let (cx, cy, cw, ch) = placement_card_rect(&canvas, edge, ui_scale);
        assert_eq!((cx, cy), (canvas.card_x, canvas.card_y));
        let card_sx = f64::from(canvas.rect.x) + cx;
        let card_sy = f64::from(canvas.rect.y) + cy;

        let gap = f64::from(ScaledMetrics::for_scale(ui_scale).card_gap);
        match canvas.card_side {
            CardSide::Left => {
                assert!((card_sx + cw + gap - cap_sx).abs() < 1e-6, "gap Left");
                assert!(card_sx + cw < cap_sx);
            }
            CardSide::Right => {
                assert!((cap_sx + cap_w + gap - card_sx).abs() < 1e-6, "gap Right");
                assert!(card_sx > cap_sx + cap_w);
            }
            CardSide::Top => {
                assert!((card_sy + ch + gap - cap_sy).abs() < 1e-6, "gap Top");
                assert!(card_sy + ch < cap_sy);
            }
            CardSide::Bottom => {
                assert!((cap_sy + cap_h + gap - card_sy).abs() < 1e-6, "gap Bottom");
                assert!(card_sy > cap_sy + cap_h);
            }
        }

        // Work fits the card beside the pinned capsule on this main axis (or
        // fits on neither side, in which case card_gap separation wins).
        let chosen_fits = match canvas.card_side {
            CardSide::Left => cap_sx - w.x - gap - cw >= -1e-6,
            CardSide::Right => w.right() - (cap_sx + cap_w) - gap - cw >= -1e-6,
            CardSide::Top => cap_sy - w.y - gap - ch >= -1e-6,
            CardSide::Bottom => w.bottom() - (cap_sy + cap_h) - gap - ch >= -1e-6,
        };
        let alt_side = match (edge.is_vertical(), canvas.card_side) {
            (true, CardSide::Left) => CardSide::Right,
            (true, _) => CardSide::Left,
            (false, CardSide::Top) => CardSide::Bottom,
            (false, _) => CardSide::Top,
        };
        let alt_fits = match alt_side {
            CardSide::Left => cap_sx - w.x - gap - cw >= -1e-6,
            CardSide::Right => w.right() - (cap_sx + cap_w) - gap - cw >= -1e-6,
            CardSide::Top => cap_sy - w.y - gap - ch >= -1e-6,
            CardSide::Bottom => w.bottom() - (cap_sy + cap_h) - gap - ch >= -1e-6,
        };
        assert!(
            !alt_fits || chosen_fits,
            "preferred side overflows work while alternative fits: side {:?} alt {:?} edge {edge:?} pos {pos:?}",
            canvas.card_side,
            alt_side
        );
        if chosen_fits {
            assert!(
                card_sx >= w.x - 1e-6
                    && card_sy >= w.y - 1e-6
                    && card_sx + cw <= w.right() + 1e-6
                    && card_sy + ch <= w.bottom() + 1e-6,
                "card out of work edge {edge:?} side {:?} scale {ui_scale} count {item_count} pos {pos:?}: card ({card_sx},{card_sy},{cw},{ch}) work ({},{},{},{})",
                canvas.card_side,
                w.x,
                w.y,
                w.width,
                w.height
            );
        }

        let rx = f64::from(canvas.rect.x);
        let ry = f64::from(canvas.rect.y);
        let rr = rx + f64::from(canvas.rect.width);
        let rb = ry + f64::from(canvas.rect.height);
        assert!(
            cap_sx >= rx && cap_sy >= ry && cap_sx + cap_w <= rr && cap_sy + cap_h <= rb,
            "capsule outside canvas.rect: cap ({cap_sx},{cap_sy},{cap_w},{cap_h}) canvas ({rx},{ry},{},{})",
            canvas.rect.width,
            canvas.rect.height
        );
        assert!(
            card_sx >= rx && card_sy >= ry && card_sx + cw <= rr && card_sy + ch <= rb,
            "card outside canvas.rect: card ({card_sx},{card_sy},{cw},{ch}) canvas ({rx},{ry},{},{})",
            canvas.rect.width,
            canvas.rect.height
        );
        assert!(cx >= 0.0 && cy >= 0.0 && canvas.capsule_x >= 0.0 && canvas.capsule_y >= 0.0);
    }

    #[test]
    fn fixed_canvas_keeps_card_in_work_and_inside_canvas_across_free_and_drag_landings() {
        let work_areas = [
            work(0.0, 30.0, 1440.0, 860.0),
            work(-1440.0, 0.0, 1440.0, 900.0),
            work(100.0, 50.0, 800.0, 640.0),
            work(0.0, 0.0, 1920.0, 1040.0),
        ];
        for w in work_areas {
            for edge in [
                DockEdge::Left,
                DockEdge::Right,
                DockEdge::Top,
                DockEdge::Bottom,
            ] {
                for ui_scale in [0.6, 0.8, 1.0, 1.3] {
                    for item_count in [0usize, 1, 4, 8, 9, 17] {
                        for pos in [
                            None,
                            Some(CustomPosition { x: w.x, y: w.y }),
                            Some(CustomPosition {
                                x: w.right() - 1.0,
                                y: w.y,
                            }),
                            Some(CustomPosition {
                                x: w.x,
                                y: w.bottom() - 1.0,
                            }),
                            Some(CustomPosition {
                                x: w.right() - 1.0,
                                y: w.bottom() - 1.0,
                            }),
                            Some(CustomPosition {
                                x: w.x + w.width * 0.25,
                                y: w.y + w.height * 0.75,
                            }),
                        ] {
                            assert_fixed_canvas_invariants(w, edge, item_count, ui_scale, pos);
                        }

                        // Real settle_free_drag landings, including releases
                        // past the screen edges that snap or reorient.
                        for current_edge in [
                            DockEdge::Left,
                            DockEdge::Right,
                            DockEdge::Top,
                            DockEdge::Bottom,
                        ] {
                            for ix in 0..=10 {
                                for iy in 0..=10 {
                                    let cap_cx = w.x - 40.0 + (w.width + 80.0) * (ix as f64 / 10.0);
                                    let cap_cy =
                                        w.y - 40.0 + (w.height + 80.0) * (iy as f64 / 10.0);
                                    let metrics = ScaledMetrics::for_scale(ui_scale);
                                    let (cap_w, cap_h) = if current_edge.is_vertical() {
                                        (
                                            f64::from(metrics.capsule_thickness),
                                            metrics.capsule_long_length(item_count),
                                        )
                                    } else {
                                        (
                                            metrics.capsule_long_length(item_count),
                                            f64::from(metrics.capsule_thickness),
                                        )
                                    };
                                    let pads = if (ix + iy) % 2 == 0 {
                                        EdgePads::uniform(metrics.shadow_pad)
                                    } else {
                                        EdgePads::for_edge(current_edge, metrics.shadow_pad)
                                    };
                                    let cap_left = cap_cx - cap_w / 2.0;
                                    let cap_top = cap_cy - cap_h / 2.0;
                                    let released = PixelRect {
                                        x: (cap_left - f64::from(pads.left)).round() as i32,
                                        y: (cap_top - f64::from(pads.top)).round() as i32,
                                        width: (cap_w + f64::from(pads.left + pads.right)).round()
                                            as u32,
                                        height: (cap_h + f64::from(pads.top + pads.bottom)).round()
                                            as u32,
                                    };
                                    let (new_edge, new_pos) = settle_free_drag(
                                        released,
                                        w,
                                        1.0,
                                        current_edge,
                                        item_count,
                                        ui_scale,
                                        pads,
                                    );
                                    assert_fixed_canvas_invariants(
                                        w,
                                        new_edge,
                                        item_count,
                                        ui_scale,
                                        Some(new_pos),
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn fixed_canvas_toast_anchor_stays_inside_window_for_four_docked_edges() {
        let w = work(0.0, 30.0, 1440.0, 860.0);
        for edge in [
            DockEdge::Left,
            DockEdge::Right,
            DockEdge::Top,
            DockEdge::Bottom,
        ] {
            for ui_scale in [0.6, 0.8, 1.0, 1.3] {
                for item_count in [0usize, 1, 3, 8, 17] {
                    let canvas = place_fixed_canvas(edge, item_count, w, 1.0, ui_scale, None);
                    let (tx, ty) = toast_anchor(&canvas, edge, ui_scale);
                    let rw = f64::from(canvas.rect.width);
                    let rh = f64::from(canvas.rect.height);
                    assert!(
                        tx >= 0.0 && ty >= 0.0 && tx + FIXED_TOAST_W <= rw && ty + FIXED_TOAST_H <= rh,
                        "toast outside window edge {edge:?} scale {ui_scale} count {item_count}: toast ({tx},{ty}) size ({FIXED_TOAST_W},{FIXED_TOAST_H}) window ({rw},{rh})"
                    );
                    let t = (tx, ty, FIXED_TOAST_W, FIXED_TOAST_H);
                    let cap = (
                        canvas.capsule_x,
                        canvas.capsule_y,
                        canvas.capsule_width,
                        canvas.capsule_height,
                    );
                    assert_eq!(
                        rect_overlap_area(t, cap),
                        0.0,
                        "toast overlaps capsule on docked edge {edge:?} scale {ui_scale} count {item_count}"
                    );
                    let (_, card_y, _, card_h) = placement_card_rect(&canvas, edge, ui_scale);
                    let header = (
                        canvas.card_x,
                        card_y,
                        ScaledMetrics::for_scale(ui_scale).card_width as f64,
                        44.0_f64.min(card_h),
                    );
                    assert_eq!(
                        rect_overlap_area(t, header),
                        0.0,
                        "toast overlaps card header on docked edge {edge:?} scale {ui_scale} count {item_count}"
                    );

                    // Free positions (including flush corners) must never clip
                    // the toast outside the fixed window either.
                    for (px, py) in [
                        (w.x, w.y),
                        (w.right() - 1.0, w.y),
                        (w.x, w.bottom() - 1.0),
                        (w.right() - 1.0, w.bottom() - 1.0),
                        (w.x + w.width * 0.5, w.y + w.height * 0.5),
                    ] {
                        let free_canvas = place_fixed_canvas(
                            edge,
                            item_count,
                            w,
                            1.0,
                            ui_scale,
                            Some(CustomPosition { x: px, y: py }),
                        );
                        let (fx, fy) = toast_anchor(&free_canvas, edge, ui_scale);
                        assert!(
                            fx >= 0.0
                                && fy >= 0.0
                                && fx + FIXED_TOAST_W <= f64::from(free_canvas.rect.width)
                                && fy + FIXED_TOAST_H <= f64::from(free_canvas.rect.height),
                            "free-position toast outside window edge {edge:?} pos ({px},{py})"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn card_width_stays_between_360_and_400_and_height_caps_at_60_percent_of_screen() {
        for scale in [0.6, 0.8, 1.0, 1.3] {
            let metrics = ScaledMetrics::for_scale(scale);
            assert!(
                (360..=400).contains(&metrics.card_width),
                "scale {scale} card width {}",
                metrics.card_width
            );
        }
        // A 600px-high work area caps the 482px card at 60% (360px).
        let w = work(0.0, 0.0, 1920.0, 600.0);
        let placed = place_detailed(DockEdge::Right, true, 2, w, 1.0, 0.8, None);
        assert!(placed.card_height <= 360.0);
        assert!((placed.card_height - 360.0).abs() <= 1e-9);
        assert_inside_work(placed.rect, &w);
        let canvas = place_fixed_canvas(DockEdge::Right, 2, w, 1.0, 0.8, None);
        assert!((canvas.card_height - 360.0).abs() <= 1e-9);
        assert_inside_work(canvas.rect, &w);
        // Normal screens keep the full grouped-card height.
        let tall = work(0.0, 0.0, 1920.0, 1080.0);
        let normal = place_detailed(DockEdge::Right, true, 2, tall, 1.0, 0.8, None);
        assert_eq!(normal.card_height, 482.0);
    }
}
