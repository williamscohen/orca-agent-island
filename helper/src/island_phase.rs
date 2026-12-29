//! Pure, clock-injected phase machine for the fixed-canvas macOS island.
//!
//! The native panel and WKWebView keep the expanded canvas size for the entire
//! visible lifetime, so hover expand/collapse only flips CSS phases on fixed
//! slots (zero `SetFrame` on hover). Only show/hide and card fades carry a
//! single wakeup deadline; there is no generation or rAF handshake.
use crate::layout::{
    place_fixed_canvas, placement_card_rect, settle_free_drag, toast_anchor, CardSide, EdgePads,
    PixelRect, Placement, WorkArea,
};
use crate::protocol::{CustomPosition, DockEdge};
use std::time::{Duration, Instant};

pub const SHOW_DELAY_MS: u64 = 24;
pub const SHOW_MS: u64 = 120;
pub const EXPAND_MS: u64 = 160;
pub const COLLAPSE_MS: u64 = 140;
pub const HIDE_MS: u64 = 120;

pub fn transition_duration_ms(phase: IslandPhase, reduced_motion: bool) -> u64 {
    if reduced_motion {
        return 0;
    }
    match phase {
        IslandPhase::Showing => SHOW_MS,
        IslandPhase::Expanding => EXPAND_MS,
        IslandPhase::Collapsing => COLLAPSE_MS,
        IslandPhase::Hiding => HIDE_MS,
        IslandPhase::Hidden
        | IslandPhase::CollapsedStable
        | IslandPhase::ExpandedStable
        | IslandPhase::Dragging => 0,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IslandPhase {
    Hidden,
    Showing,
    CollapsedStable,
    Expanding,
    ExpandedStable,
    Collapsing,
    Hiding,
    Dragging,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PhaseStage {
    AwaitingPageReady,
    ShowPending { deadline: Instant },
    Animating { deadline: Instant },
    Stable,
    Dragging,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PhaseContext {
    pub now: Instant,
    pub should_show: bool,
    pub target_expanded: bool,
    pub webview_ready: bool,
    pub panel_shown: bool,
    pub committed_rect: Option<PixelRect>,
    pub expanded: Placement,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum PhaseEffect {
    SyncLayout { placement: Placement },
    SetFrame { rect: PixelRect, display: bool },
    PushUi,
    ForcePushUi,
    SetDomPhase { dom_phase: &'static str },
    OrderFront,
    OrderOut,
    StartDrag,
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct VisualRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl VisualRect {
    pub fn contains(&self, x: f64, y: f64) -> bool {
        x.is_finite()
            && y.is_finite()
            && self.width > 0.0
            && self.height > 0.0
            && x >= self.x
            && x <= self.x + self.width
            && y >= self.y
            && y <= self.y + self.height
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct HitRegions {
    pub capsule: Option<VisualRect>,
    pub card: Option<VisualRect>,
}

impl HitRegions {
    pub fn contains(&self, x: f64, y: f64) -> bool {
        self.capsule.is_some_and(|rect| rect.contains(x, y))
            || self.card.is_some_and(|rect| rect.contains(x, y))
    }
}

/// WindowServer-level `NSPanel.ignoresMouseEvents` decision. `hitTest:` alone
/// cannot pass clicks to other processes; only `ignoresMouseEvents == true` does.
pub const fn panel_ignores_mouse(
    phase: IslandPhase,
    is_dragging: bool,
    is_ignoring_mouse: bool,
    pointer_in_hit_regions: bool,
) -> bool {
    if is_dragging || matches!(phase, IslandPhase::Dragging) {
        return false;
    }
    if is_ignoring_mouse
        || matches!(
            phase,
            IslandPhase::Hidden | IslandPhase::Showing | IslandPhase::Hiding
        )
    {
        return true;
    }
    !pointer_in_hit_regions
}

/// Complete native layout snapshot produced by one `SyncLayout` effect:
/// engine layout metrics, applied hit-test slots, and the CSS slot strings.
///
/// Invariant: the window frame, the CSS slot variables actually rendered in
/// the WebView, the Rust hit regions (`capsule_local`/`card_local`), and the
/// engine layout metrics always describe the same geometry. A `LayoutState`
/// is applied either immediately (hidden panel / same frame) or atomically
/// with the deferred window frame it belongs to — never ahead of it.
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutState {
    pub rect: PixelRect,
    pub card_side: CardSide,
    pub pads: EdgePads,
    pub capsule_offset_x: Option<f64>,
    pub capsule_offset_y: Option<f64>,
    pub capsule_local: VisualRect,
    pub card_local: VisualRect,
    pub slot_css: [String; 8],
}

impl LayoutState {
    pub fn from_placement(placement: &Placement, edge: DockEdge, ui_scale: f64) -> Self {
        let (card_x, card_y, card_w, card_h) = placement_card_rect(placement, edge, ui_scale);
        let (toast_x, toast_y) = toast_anchor(placement, edge, ui_scale);
        let slot_css = [
            format!("{:.4}px", placement.capsule_x),
            format!("{:.4}px", placement.capsule_y),
            format!("{card_x:.4}px"),
            format!("{card_y:.4}px"),
            format!("{:.4}px", placement.capsule_width),
            format!("{:.4}px", placement.capsule_height),
            format!("{toast_x:.4}px"),
            format!("{toast_y:.4}px"),
        ];
        Self {
            rect: placement.rect,
            card_side: placement.card_side,
            pads: placement.pads,
            capsule_offset_x: placement.capsule_offset_x,
            capsule_offset_y: placement.capsule_offset_y,
            capsule_local: VisualRect {
                x: placement.capsule_x,
                y: placement.capsule_y,
                width: placement.capsule_width,
                height: placement.capsule_height,
            },
            card_local: VisualRect {
                x: card_x,
                y: card_y,
                width: card_w,
                height: card_h,
            },
            slot_css,
        }
    }
}

/// JavaScript call that updates every fixed-canvas slot CSS variable in one
/// `evaluate_script` invocation.
pub fn set_slots_script(slot_css: &[String; 8]) -> String {
    let js = |i: usize| serde_json::to_string(&slot_css[i]).expect("css string json");
    format!(
        "window.__agentIsland&&window.__agentIsland.setSlots({},{},{},{},{},{},{},{});",
        js(0),
        js(1),
        js(2),
        js(3),
        js(4),
        js(5),
        js(6),
        js(7)
    )
}

/// Converts an AppKit global cursor point (bottom-left origin) into the
/// panel's top-left local coordinates for the committed window frame `frame`
/// (top-left screen space on a display whose primary height is
/// `primary_height`). Mirrors `NSWindow.frame` conversion in the macOS backend.
pub fn cursor_local_point(frame: &PixelRect, primary_height: f64, mouse: (f64, f64)) -> (f64, f64) {
    (
        mouse.0 - f64::from(frame.x),
        (primary_height - f64::from(frame.y)) - mouse.1,
    )
}

/// Whether the AppKit global cursor point falls inside the hit regions that
/// belong to the committed window frame `frame`. Callers must pass the
/// committed frame together with the applied slot regions (never a pending
/// frame's rect or uncommitted slot regions).
pub fn cursor_in_hit_regions(
    machine: &IslandPhaseMachine,
    frame: &PixelRect,
    primary_height: f64,
    capsule_local: VisualRect,
    card_local: VisualRect,
    mouse: (f64, f64),
) -> bool {
    let (lx, ly) = cursor_local_point(frame, primary_height, mouse);
    machine
        .hit_regions(capsule_local, Some(card_local))
        .contains(lx, ly)
}

/// Reconstructs the collapsed-pads outer window rectangle `settle_free_drag`
/// expects from the dragged window frame, the applied capsule slot inside it
/// and the pads the capsule is currently rendered with.
pub fn dragged_capsule_outer_rect(
    dragged_frame: &PixelRect,
    capsule_local: VisualRect,
    pads: EdgePads,
) -> PixelRect {
    let cap_left = f64::from(dragged_frame.x) + capsule_local.x;
    let cap_top = f64::from(dragged_frame.y) + capsule_local.y;
    let cap_w = capsule_local.width;
    let cap_h = capsule_local.height;
    PixelRect {
        x: (cap_left - f64::from(pads.left)).round() as i32,
        y: (cap_top - f64::from(pads.top)).round() as i32,
        width: (cap_w + f64::from(pads.left + pads.right)).round().max(1.0) as u32,
        height: (cap_h + f64::from(pads.top + pads.bottom)).round().max(1.0) as u32,
    }
}

/// Settled placement for a finished free drag.
#[derive(Debug, Clone, PartialEq)]
pub struct DragRelease {
    pub edge: DockEdge,
    pub position: CustomPosition,
    pub placement: Placement,
    pub layout: LayoutState,
}

/// Pure `finish_drag` geometry: settles the released capsule into the owning
/// work area and computes the new fixed-canvas placement/layout snapshot. The
/// returned layout is applied atomically with the new window frame so the
/// applied (old) slots keep hit-testing until the frame actually commits.
pub fn plan_drag_release(
    dragged_frame: &PixelRect,
    applied_capsule_local: VisualRect,
    applied_pads: EdgePads,
    work: WorkArea,
    current_edge: DockEdge,
    item_count: usize,
    ui_scale: f64,
) -> DragRelease {
    let cap_rect = dragged_capsule_outer_rect(dragged_frame, applied_capsule_local, applied_pads);
    let (edge, position) = settle_free_drag(
        cap_rect,
        work,
        1.0,
        current_edge,
        item_count,
        ui_scale,
        applied_pads,
    );
    let placement = place_fixed_canvas(edge, item_count, work, 1.0, ui_scale, Some(position));
    let layout = LayoutState::from_placement(&placement, edge, ui_scale);
    DragRelease {
        edge,
        position,
        placement,
        layout,
    }
}

/// Hard cap for the double-rAF frame-commit handshake.
pub const FRAME_ACK_TIMEOUT: Duration = Duration::from_millis(150);

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum FrameCommitPlan {
    /// Nothing to commit. `cancel_pending` is true when a previously pending
    /// frame became stale (the desired layout rolled back to the committed
    /// rect) and must be dropped without committing.
    None { cancel_pending: bool },
    Immediate {
        rect: Option<(PixelRect, bool)>,
        order_front: bool,
    },
    Defer {
        rect: PixelRect,
        display: bool,
        deadline: Instant,
    },
}

/// Decides how a batch's `SetFrame` / `OrderFront` commit. Hidden (`orderOut`)
/// panels never fire rAF, so they commit synchronously; visible panels defer
/// only `SetFrame` to the double-rAF ack with a non-sliding deadline for the
/// same target rect so repeated syncs cannot starve the commit.
///
/// `layout_rect` is the desired window rect of the batch's `SyncLayout` (if
/// any). When a pending frame is followed by a layout rollback to the
/// committed rect (A -> B -> A before B's ack/timeout), the stale pending
/// frame is cancelled so its late ack or timeout cannot commit B.
pub fn plan_frame_commit(
    shown: bool,
    committed_rect: Option<PixelRect>,
    pending: Option<(PixelRect, Instant)>,
    deferred_rect: Option<(PixelRect, bool)>,
    deferred_order_front: bool,
    layout_rect: Option<PixelRect>,
    now: Instant,
) -> FrameCommitPlan {
    if !shown {
        if deferred_rect.is_none() && !deferred_order_front {
            return FrameCommitPlan::None {
                cancel_pending: pending.is_some(),
            };
        }
        return FrameCommitPlan::Immediate {
            rect: deferred_rect,
            order_front: deferred_order_front,
        };
    }
    let target = match (deferred_rect, layout_rect) {
        (Some((rect, display)), _) => Some((rect, display)),
        (None, Some(layout)) if committed_rect != Some(layout) => Some((layout, false)),
        _ => None,
    };
    let Some((rect, display)) = target else {
        let rollback = layout_rect.is_some() && layout_rect == committed_rect;
        return FrameCommitPlan::None {
            cancel_pending: rollback && pending.is_some(),
        };
    };
    if committed_rect == Some(rect) {
        return FrameCommitPlan::None {
            cancel_pending: pending.is_some(),
        };
    }
    let deadline = match pending {
        Some((prev_rect, prev_deadline)) if prev_rect == rect => prev_deadline,
        _ => now + FRAME_ACK_TIMEOUT,
    };
    FrameCommitPlan::Defer {
        rect,
        display,
        deadline,
    }
}

/// Outcome of checking a pending deferred frame against an ack or timeout.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PendingCommit {
    /// Nothing to do (no pending frame, not due yet, or a stale ack token).
    Idle,
    /// Commit the pending frame: it matches the current desired layout rect.
    Commit,
    /// Drop the pending frame without committing: its target no longer
    /// matches the current desired layout rect.
    DropStale,
}

/// Decides how a `frame_applied` ack affects the pending frame. Only the
/// current token can commit, and only while its rect still matches the
/// desired layout rect.
pub fn decide_frame_applied(
    pending: Option<(u64, PixelRect)>,
    token: u64,
    desired_rect: PixelRect,
) -> PendingCommit {
    match pending {
        Some((pending_token, pending_rect)) if pending_token == token => {
            if pending_rect == desired_rect {
                PendingCommit::Commit
            } else {
                PendingCommit::DropStale
            }
        }
        _ => PendingCommit::Idle,
    }
}

/// Decides how a timeout check affects the pending frame. A due frame still
/// matching `desired_rect` commits; a due frame whose target no longer
/// matches is dropped so the caller can reconcile immediately.
pub fn decide_frame_timeout(
    pending: Option<(PixelRect, Instant)>,
    now: Instant,
    desired_rect: PixelRect,
) -> PendingCommit {
    match pending {
        Some((pending_rect, deadline)) if now >= deadline => {
            if pending_rect == desired_rect {
                PendingCommit::Commit
            } else {
                PendingCommit::DropStale
            }
        }
        _ => PendingCommit::Idle,
    }
}

#[derive(Debug)]
pub struct IslandPhaseMachine {
    phase: IslandPhase,
    stage: PhaseStage,
    reduced_motion: bool,
}

impl Default for IslandPhaseMachine {
    fn default() -> Self {
        Self::new()
    }
}

impl IslandPhaseMachine {
    pub const fn new() -> Self {
        Self {
            phase: IslandPhase::Hidden,
            stage: PhaseStage::AwaitingPageReady,
            reduced_motion: false,
        }
    }

    pub const fn phase(&self) -> IslandPhase {
        self.phase
    }

    pub const fn stage(&self) -> PhaseStage {
        self.stage
    }

    pub const fn reduced_motion(&self) -> bool {
        self.reduced_motion
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        match self.stage {
            PhaseStage::ShowPending { deadline } | PhaseStage::Animating { deadline } => {
                Some(deadline)
            }
            PhaseStage::AwaitingPageReady | PhaseStage::Stable | PhaseStage::Dragging => None,
        }
    }

    pub const fn is_ignoring_mouse(&self) -> bool {
        matches!(
            self.phase,
            IslandPhase::Hidden | IslandPhase::Showing | IslandPhase::Hiding
        )
    }

    pub const fn is_card_interactive(&self) -> bool {
        matches!(
            self.phase,
            IslandPhase::Expanding | IslandPhase::ExpandedStable
        )
    }

    pub const fn dom_phase(&self) -> &'static str {
        match self.phase {
            IslandPhase::Hidden => "hidden",
            IslandPhase::Showing => match self.stage {
                PhaseStage::ShowPending { .. } => "hidden",
                _ => "showing",
            },
            IslandPhase::CollapsedStable | IslandPhase::Dragging => "collapsed-stable",
            IslandPhase::Expanding => "expanding",
            IslandPhase::ExpandedStable => "expanded-stable",
            IslandPhase::Collapsing => "collapsing",
            IslandPhase::Hiding => "hiding",
        }
    }

    pub fn hit_regions(&self, capsule: VisualRect, card: Option<VisualRect>) -> HitRegions {
        if self.is_ignoring_mouse() {
            return HitRegions::default();
        }
        HitRegions {
            capsule: Some(capsule),
            card: if self.is_card_interactive() {
                card
            } else {
                None
            },
        }
    }

    pub fn set_reduced_motion(&mut self, reduced: bool, now: Instant) {
        self.reduced_motion = reduced;
        if reduced {
            match &mut self.stage {
                PhaseStage::ShowPending { deadline } | PhaseStage::Animating { deadline } => {
                    if *deadline > now {
                        *deadline = now;
                    }
                }
                _ => {}
            }
        }
    }

    pub fn page_ready(&mut self, ctx: &PhaseContext) -> Vec<PhaseEffect> {
        if !ctx.webview_ready {
            return Vec::new();
        }
        if ctx.should_show {
            self.start_show(ctx)
        } else {
            self.phase = IslandPhase::Hidden;
            self.stage = PhaseStage::Stable;
            vec![
                PhaseEffect::SetDomPhase {
                    dom_phase: self.dom_phase(),
                },
                PhaseEffect::OrderOut,
            ]
        }
    }

    pub fn webview_rebuilt(&mut self, _ctx: &PhaseContext) -> Vec<PhaseEffect> {
        self.phase = IslandPhase::Hidden;
        self.stage = PhaseStage::AwaitingPageReady;
        vec![
            PhaseEffect::SetDomPhase {
                dom_phase: "hidden",
            },
            PhaseEffect::OrderOut,
        ]
    }

    pub fn drag_start(&mut self, ctx: &PhaseContext) -> Vec<PhaseEffect> {
        if self.phase == IslandPhase::Dragging {
            return Vec::new();
        }
        self.phase = IslandPhase::Dragging;
        self.stage = PhaseStage::Dragging;
        vec![
            PhaseEffect::SyncLayout {
                placement: ctx.expanded,
            },
            PhaseEffect::ForcePushUi,
            PhaseEffect::SetDomPhase {
                dom_phase: "collapsed-stable",
            },
            PhaseEffect::StartDrag,
        ]
    }

    pub fn drag_finished(&mut self, ctx: &PhaseContext) -> Vec<PhaseEffect> {
        self.phase = IslandPhase::CollapsedStable;
        self.stage = PhaseStage::Stable;
        let mut effects = vec![
            PhaseEffect::SyncLayout {
                placement: ctx.expanded,
            },
            PhaseEffect::ForcePushUi,
            PhaseEffect::SetDomPhase {
                dom_phase: self.dom_phase(),
            },
        ];
        if ctx.committed_rect != Some(ctx.expanded.rect) {
            effects.push(PhaseEffect::SetFrame {
                rect: ctx.expanded.rect,
                display: false,
            });
        }
        effects
    }

    pub fn sync(&mut self, ctx: &PhaseContext) -> Vec<PhaseEffect> {
        if self.phase == IslandPhase::Dragging {
            return Vec::new();
        }
        if !ctx.should_show {
            return match self.phase {
                IslandPhase::Hidden => {
                    if ctx.panel_shown {
                        vec![PhaseEffect::OrderOut]
                    } else {
                        Vec::new()
                    }
                }
                IslandPhase::Hiding => Vec::new(),
                _ => self.start_hiding(ctx.now),
            };
        }
        if !ctx.webview_ready {
            if self.phase != IslandPhase::Hidden || ctx.panel_shown {
                self.phase = IslandPhase::Hidden;
                self.stage = PhaseStage::AwaitingPageReady;
                return vec![
                    PhaseEffect::SetDomPhase {
                        dom_phase: "hidden",
                    },
                    PhaseEffect::OrderOut,
                ];
            }
            return Vec::new();
        }
        match self.phase {
            IslandPhase::Hidden => self.start_show(ctx),
            IslandPhase::Showing => self.canvas_effects(ctx, false),
            IslandPhase::CollapsedStable => {
                if ctx.target_expanded {
                    self.start_expanding(ctx)
                } else {
                    self.canvas_effects(ctx, false)
                }
            }
            IslandPhase::ExpandedStable => {
                if ctx.target_expanded {
                    self.canvas_effects(ctx, false)
                } else {
                    self.start_collapsing(ctx)
                }
            }
            IslandPhase::Expanding => {
                if ctx.target_expanded {
                    self.canvas_effects(ctx, false)
                } else {
                    self.start_collapsing(ctx)
                }
            }
            IslandPhase::Collapsing => {
                if ctx.target_expanded {
                    self.start_expanding(ctx)
                } else {
                    self.canvas_effects(ctx, false)
                }
            }
            IslandPhase::Hiding => {
                self.begin_animating(IslandPhase::Showing, ctx.now);
                let mut effects = self.canvas_effects(ctx, false);
                effects.push(PhaseEffect::SetDomPhase {
                    dom_phase: self.dom_phase(),
                });
                effects
            }
            IslandPhase::Dragging => Vec::new(),
        }
    }

    pub fn tick(&mut self, ctx: &PhaseContext) -> Vec<PhaseEffect> {
        let due = match self.stage {
            PhaseStage::ShowPending { deadline } | PhaseStage::Animating { deadline } => {
                ctx.now >= deadline
            }
            PhaseStage::AwaitingPageReady | PhaseStage::Stable | PhaseStage::Dragging => false,
        };
        if !due {
            return Vec::new();
        }
        match self.phase {
            IslandPhase::Showing => match self.stage {
                PhaseStage::ShowPending { .. } => {
                    if !ctx.should_show {
                        return self.start_hiding(ctx.now);
                    }
                    self.begin_animating(IslandPhase::Showing, ctx.now);
                    let mut effects = self.canvas_effects(ctx, false);
                    effects.push(PhaseEffect::SetDomPhase {
                        dom_phase: self.dom_phase(),
                    });
                    effects
                }
                PhaseStage::Animating { .. } => {
                    if !ctx.should_show {
                        self.start_hiding(ctx.now)
                    } else if ctx.target_expanded {
                        self.start_expanding(ctx)
                    } else {
                        self.enter_collapsed_stable()
                    }
                }
                _ => Vec::new(),
            },
            IslandPhase::Expanding => {
                if !ctx.should_show {
                    self.start_hiding(ctx.now)
                } else if !ctx.target_expanded {
                    self.start_collapsing(ctx)
                } else {
                    self.phase = IslandPhase::ExpandedStable;
                    self.stage = PhaseStage::Stable;
                    vec![
                        PhaseEffect::PushUi,
                        PhaseEffect::SetDomPhase {
                            dom_phase: self.dom_phase(),
                        },
                    ]
                }
            }
            IslandPhase::Collapsing => {
                if !ctx.should_show {
                    self.start_hiding(ctx.now)
                } else if ctx.target_expanded {
                    self.start_expanding(ctx)
                } else {
                    self.enter_collapsed_stable()
                }
            }
            IslandPhase::Hiding => {
                self.phase = IslandPhase::Hidden;
                self.stage = PhaseStage::Stable;
                vec![
                    PhaseEffect::SetDomPhase {
                        dom_phase: self.dom_phase(),
                    },
                    PhaseEffect::OrderOut,
                ]
            }
            IslandPhase::Hidden
            | IslandPhase::CollapsedStable
            | IslandPhase::ExpandedStable
            | IslandPhase::Dragging => Vec::new(),
        }
    }

    fn begin_animating(&mut self, phase: IslandPhase, now: Instant) {
        let duration = transition_duration_ms(phase, self.reduced_motion);
        self.phase = phase;
        self.stage = PhaseStage::Animating {
            deadline: now + Duration::from_millis(duration),
        };
    }

    /// Fixed-canvas layout sync: only re-commits native frame/webview bounds
    /// when real geometry (`ctx.expanded.rect`) changed, never on hover flips.
    fn canvas_effects(&self, ctx: &PhaseContext, force_ui: bool) -> Vec<PhaseEffect> {
        let mut effects = vec![PhaseEffect::SyncLayout {
            placement: ctx.expanded,
        }];
        effects.push(if force_ui {
            PhaseEffect::ForcePushUi
        } else {
            PhaseEffect::PushUi
        });
        if ctx.committed_rect != Some(ctx.expanded.rect) {
            effects.push(PhaseEffect::SetFrame {
                rect: ctx.expanded.rect,
                display: false,
            });
        }
        effects
    }

    fn start_show(&mut self, ctx: &PhaseContext) -> Vec<PhaseEffect> {
        self.phase = IslandPhase::Showing;
        let delay = if self.reduced_motion {
            0
        } else {
            SHOW_DELAY_MS
        };
        self.stage = PhaseStage::ShowPending {
            deadline: ctx.now + Duration::from_millis(delay),
        };
        vec![
            PhaseEffect::SyncLayout {
                placement: ctx.expanded,
            },
            PhaseEffect::ForcePushUi,
            PhaseEffect::SetDomPhase {
                dom_phase: "hidden",
            },
            PhaseEffect::SetFrame {
                rect: ctx.expanded.rect,
                display: false,
            },
            PhaseEffect::OrderFront,
        ]
    }

    fn start_expanding(&mut self, ctx: &PhaseContext) -> Vec<PhaseEffect> {
        self.begin_animating(IslandPhase::Expanding, ctx.now);
        let mut effects = self.canvas_effects(ctx, false);
        effects.push(PhaseEffect::SetDomPhase {
            dom_phase: self.dom_phase(),
        });
        effects
    }

    fn start_collapsing(&mut self, ctx: &PhaseContext) -> Vec<PhaseEffect> {
        self.begin_animating(IslandPhase::Collapsing, ctx.now);
        let mut effects = self.canvas_effects(ctx, false);
        effects.push(PhaseEffect::SetDomPhase {
            dom_phase: self.dom_phase(),
        });
        effects
    }

    fn start_hiding(&mut self, now: Instant) -> Vec<PhaseEffect> {
        self.begin_animating(IslandPhase::Hiding, now);
        vec![
            PhaseEffect::PushUi,
            PhaseEffect::SetDomPhase {
                dom_phase: self.dom_phase(),
            },
        ]
    }

    fn enter_collapsed_stable(&mut self) -> Vec<PhaseEffect> {
        self.phase = IslandPhase::CollapsedStable;
        self.stage = PhaseStage::Stable;
        vec![
            PhaseEffect::PushUi,
            PhaseEffect::SetDomPhase {
                dom_phase: self.dom_phase(),
            },
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::{place_detailed, place_fixed_canvas, WorkArea};
    use crate::native_hover::NativeHoverTracker;
    use crate::protocol::{CustomPosition, DockEdge};

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    fn sample_canvas() -> Placement {
        place_detailed(
            DockEdge::Right,
            true,
            5,
            WorkArea::new(0.0, 0.0, 1920.0, 1080.0),
            1.0,
            0.8,
            None,
        )
    }

    fn base_ctx(t0: Instant, expanded: Placement) -> PhaseContext {
        PhaseContext {
            now: t0,
            should_show: true,
            target_expanded: false,
            webview_ready: true,
            panel_shown: false,
            committed_rect: None,
            expanded,
        }
    }

    fn has_set_frame(effects: &[PhaseEffect]) -> bool {
        effects
            .iter()
            .any(|e| matches!(e, PhaseEffect::SetFrame { .. }))
    }

    fn shown_collapsed(t0: Instant) -> (IslandPhaseMachine, PhaseContext) {
        let mut m = IslandPhaseMachine::new();
        let mut ctx = base_ctx(t0, sample_canvas());
        m.page_ready(&ctx);
        ctx.panel_shown = true;
        ctx.committed_rect = Some(ctx.expanded.rect);
        ctx.now = t0 + ms(SHOW_DELAY_MS);
        m.tick(&ctx);
        ctx.now = t0 + ms(SHOW_DELAY_MS + SHOW_MS);
        m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::CollapsedStable);
        (m, ctx)
    }

    #[test]
    fn hover_expand_and_collapse_never_resize_fixed_canvas() {
        let t0 = Instant::now();
        let (mut m, mut ctx) = shown_collapsed(t0);
        assert_eq!(m.dom_phase(), "collapsed-stable");
        assert!(m.is_ignoring_mouse() == false);
        assert!(!m.is_card_interactive());

        let t_expand = t0 + ms(200);
        ctx.now = t_expand;
        ctx.target_expanded = true;
        let fx = m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Expanding);
        assert_eq!(m.dom_phase(), "expanding");
        assert!(m.is_card_interactive());
        assert!(!has_set_frame(&fx), "expand must not SetFrame: {fx:?}");
        assert!(fx.contains(&PhaseEffect::SetDomPhase {
            dom_phase: "expanding"
        }));
        assert_eq!(m.next_deadline(), Some(t_expand + ms(EXPAND_MS)));

        ctx.now = t_expand + ms(60);
        assert!(m
            .sync(&ctx)
            .iter()
            .all(|e| !matches!(e, PhaseEffect::SetFrame { .. })));
        assert_eq!(m.next_deadline(), Some(t_expand + ms(EXPAND_MS)));

        ctx.now = t_expand + ms(EXPAND_MS);
        m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::ExpandedStable);
        assert_eq!(m.dom_phase(), "expanded-stable");
        assert_eq!(m.next_deadline(), None);

        let t_collapse = t_expand + ms(300);
        ctx.now = t_collapse;
        ctx.target_expanded = false;
        let fx = m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Collapsing);
        assert_eq!(m.dom_phase(), "collapsing");
        assert!(
            !m.is_card_interactive(),
            "Collapsing card must not be interactive"
        );
        assert!(!has_set_frame(&fx), "collapse must not SetFrame: {fx:?}");

        ctx.now = t_collapse + ms(COLLAPSE_MS);
        let done = m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::CollapsedStable);
        assert_eq!(m.dom_phase(), "collapsed-stable");
        assert!(!has_set_frame(&done), "collapse settle must not SetFrame");
        assert_eq!(m.next_deadline(), None);
    }

    #[test]
    fn mid_expand_and_mid_collapse_reverse_without_resize_or_stale_deadlines() {
        let t0 = Instant::now();
        let (mut m, mut ctx) = shown_collapsed(t0);
        ctx.target_expanded = true;
        m.sync(&ctx);
        ctx.now = t0 + ms(70);
        ctx.target_expanded = false;
        let fx1 = m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Collapsing);
        assert_eq!(m.dom_phase(), "collapsing");
        assert!(!has_set_frame(&fx1));
        assert_eq!(m.next_deadline(), Some(t0 + ms(70 + COLLAPSE_MS)));

        ctx.now = t0 + ms(120);
        ctx.target_expanded = true;
        let fx2 = m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Expanding);
        assert_eq!(m.dom_phase(), "expanding");
        assert!(!has_set_frame(&fx2));
        assert_eq!(m.next_deadline(), Some(t0 + ms(120 + EXPAND_MS)));

        ctx.now = t0 + ms(200);
        assert!(m.tick(&ctx).is_empty(), "superseded deadline must not fire");
        assert_eq!(m.phase(), IslandPhase::Expanding);
        ctx.now = t0 + ms(120 + EXPAND_MS);
        m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::ExpandedStable);
    }

    #[test]
    fn real_geometry_change_commits_expanded_canvas_frame() {
        let t0 = Instant::now();
        let (mut m, mut ctx) = shown_collapsed(t0);
        let old = ctx.expanded.rect;
        let mut moved = ctx.expanded.rect;
        moved.x -= 320;
        moved.width += 40;
        ctx.committed_rect = Some(old);
        ctx.expanded.rect = moved;
        let fx = m.sync(&ctx);
        assert!(fx.contains(&PhaseEffect::SetFrame {
            rect: moved,
            display: false
        }));
        assert!(fx.contains(&PhaseEffect::SyncLayout {
            placement: ctx.expanded
        }));
    }

    #[test]
    fn hide_waits_120ms_before_order_out_and_mid_hiding_restore_does_not_reset_opacity() {
        let t0 = Instant::now();
        let (mut m, mut ctx) = shown_collapsed(t0);
        ctx.now = t0 + ms(500);
        ctx.should_show = false;
        let fx = m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Hiding);
        assert_eq!(m.dom_phase(), "hiding");
        assert!(m.is_ignoring_mouse());
        assert!(!fx.contains(&PhaseEffect::OrderOut));
        assert_eq!(m.next_deadline(), Some(t0 + ms(500 + HIDE_MS)));

        ctx.now = t0 + ms(560);
        assert!(m.tick(&ctx).is_empty());
        ctx.should_show = true;
        let revive = m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Showing);
        assert_eq!(
            m.dom_phase(),
            "showing",
            "restore must fade from current opacity"
        );
        assert!(!revive.contains(&PhaseEffect::OrderFront));
        assert!(!revive.contains(&PhaseEffect::OrderOut));
        assert!(!revive.contains(&PhaseEffect::SetDomPhase {
            dom_phase: "hidden"
        }));

        ctx.now = t0 + ms(570);
        ctx.should_show = false;
        m.sync(&ctx);
        ctx.now = t0 + ms(570 + HIDE_MS);
        let out = m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::Hidden);
        assert_eq!(m.next_deadline(), None);
        assert!(out.contains(&PhaseEffect::OrderOut));
    }

    #[test]
    fn showing_chains_into_expanding_when_hovered_during_fade_in() {
        let t0 = Instant::now();
        let mut m = IslandPhaseMachine::new();
        let mut ctx = base_ctx(t0, sample_canvas());
        ctx.target_expanded = true;
        let fx = m.page_ready(&ctx);
        assert_eq!(m.phase(), IslandPhase::Showing);
        assert_eq!(m.dom_phase(), "hidden");
        assert!(fx.contains(&PhaseEffect::OrderFront));
        assert!(fx.contains(&PhaseEffect::SetFrame {
            rect: ctx.expanded.rect,
            display: false
        }));
        assert!(!m
            .hit_regions(
                VisualRect {
                    x: 0.0,
                    y: 0.0,
                    width: 40.0,
                    height: 100.0
                },
                None
            )
            .contains(5.0, 5.0));

        ctx.panel_shown = true;
        ctx.committed_rect = Some(ctx.expanded.rect);
        ctx.now = t0 + ms(SHOW_DELAY_MS);
        m.tick(&ctx);
        assert_eq!(m.dom_phase(), "showing");
        ctx.now = t0 + ms(SHOW_DELAY_MS + SHOW_MS);
        m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::Expanding);
    }

    #[test]
    fn drag_start_hides_card_without_resize_and_settle_realigns_canvas_origin() {
        let t0 = Instant::now();
        let (mut m, mut ctx) = shown_collapsed(t0);
        ctx.target_expanded = true;
        m.sync(&ctx);
        ctx.now += ms(EXPAND_MS);
        m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::ExpandedStable);

        let fx = m.drag_start(&ctx);
        assert_eq!(m.phase(), IslandPhase::Dragging);
        assert_eq!(m.next_deadline(), None);
        assert!(
            !has_set_frame(&fx),
            "drag_start must not resize or move window: {fx:?}"
        );
        assert!(!fx.contains(&PhaseEffect::OrderOut));
        assert!(fx.contains(&PhaseEffect::SetDomPhase {
            dom_phase: "collapsed-stable"
        }));

        ctx.now = t0 + ms(300);
        ctx.target_expanded = true;
        assert!(m.sync(&ctx).is_empty());

        let mut dragged_origin = ctx.expanded.rect;
        dragged_origin.x -= 300;
        dragged_origin.y -= 80;
        ctx.committed_rect = Some(dragged_origin);
        let settle = m.drag_finished(&ctx);
        assert_eq!(m.phase(), IslandPhase::CollapsedStable);
        assert!(settle.contains(&PhaseEffect::SetFrame {
            rect: ctx.expanded.rect,
            display: false
        }));
        assert!(settle.contains(&PhaseEffect::SyncLayout {
            placement: ctx.expanded
        }));
    }

    #[test]
    fn webview_rebuild_invalidates_in_flight_deadlines_until_new_ready() {
        let t0 = Instant::now();
        let (mut m, mut ctx) = shown_collapsed(t0);
        ctx.now = t0 + ms(200);
        ctx.target_expanded = true;
        m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Expanding);

        ctx.webview_ready = false;
        let fx = m.webview_rebuilt(&ctx);
        assert_eq!(m.phase(), IslandPhase::Hidden);
        assert_eq!(m.stage(), PhaseStage::AwaitingPageReady);
        assert_eq!(m.next_deadline(), None);
        assert!(fx.contains(&PhaseEffect::OrderOut));
        ctx.panel_shown = false;
        ctx.now = t0 + ms(2000);
        assert!(m.tick(&ctx).is_empty());
        assert!(m.sync(&ctx).is_empty());

        ctx.webview_ready = true;
        ctx.should_show = true;
        let ready_fx = m.page_ready(&ctx);
        assert_eq!(m.phase(), IslandPhase::Showing);
        assert!(ready_fx.contains(&PhaseEffect::ForcePushUi));
        assert!(ready_fx.contains(&PhaseEffect::OrderFront));

        ctx.should_show = false;
        let hide_fx = m.page_ready(&ctx);
        assert_eq!(m.phase(), IslandPhase::Hidden);
        assert!(hide_fx.contains(&PhaseEffect::OrderOut));
    }

    #[test]
    fn reduced_motion_maps_every_duration_and_transition_to_zero_ms() {
        for phase in [
            IslandPhase::Showing,
            IslandPhase::Expanding,
            IslandPhase::Collapsing,
            IslandPhase::Hiding,
            IslandPhase::Hidden,
        ] {
            assert_eq!(transition_duration_ms(phase, true), 0);
        }
        assert_eq!(transition_duration_ms(IslandPhase::Expanding, false), 160);
        assert_eq!(transition_duration_ms(IslandPhase::Collapsing, false), 140);
        assert_eq!(transition_duration_ms(IslandPhase::Showing, false), 120);
        assert_eq!(transition_duration_ms(IslandPhase::Hiding, false), 120);

        let t0 = Instant::now();
        let mut m = IslandPhaseMachine::new();
        m.set_reduced_motion(true, t0);
        let mut ctx = base_ctx(t0, sample_canvas());
        m.page_ready(&ctx);
        assert_eq!(m.next_deadline(), Some(t0));
        ctx.panel_shown = true;
        ctx.committed_rect = Some(ctx.expanded.rect);
        m.tick(&ctx);
        assert_eq!(m.dom_phase(), "showing");
        m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::CollapsedStable);

        ctx.target_expanded = true;
        m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Expanding);
        assert_eq!(m.next_deadline(), Some(t0));
        m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::ExpandedStable);

        ctx.target_expanded = false;
        m.sync(&ctx);
        m.tick(&ctx);
        assert_eq!(m.phase(), IslandPhase::CollapsedStable);

        ctx.should_show = false;
        m.sync(&ctx);
        assert_eq!(m.phase(), IslandPhase::Hiding);
        assert!(m.tick(&ctx).contains(&PhaseEffect::OrderOut));
        assert_eq!(m.phase(), IslandPhase::Hidden);
    }

    #[test]
    fn hit_regions_and_panel_ignores_mouse_match_fixed_canvas_interaction_contract() {
        let capsule = VisualRect {
            x: 380.0,
            y: 40.0,
            width: 48.0,
            height: 200.0,
        };
        let card = VisualRect {
            x: 20.0,
            y: 10.0,
            width: 326.0,
            height: 326.0,
        };
        for phase in [
            IslandPhase::Hidden,
            IslandPhase::Showing,
            IslandPhase::CollapsedStable,
            IslandPhase::Expanding,
            IslandPhase::ExpandedStable,
            IslandPhase::Collapsing,
            IslandPhase::Hiding,
            IslandPhase::Dragging,
        ] {
            let in_cap = panel_ignores_mouse(phase, false, false, true);
            let out_cap = panel_ignores_mouse(phase, false, false, false);
            match phase {
                IslandPhase::Hidden | IslandPhase::Showing | IslandPhase::Hiding => {
                    assert!(in_cap && out_cap, "{phase:?} must always ignore mouse");
                }
                IslandPhase::Dragging => {
                    assert!(!in_cap && !out_cap, "Dragging must never ignore mouse");
                }
                _ => {
                    assert!(
                        !in_cap,
                        "{phase:?} capsule/visual region must receive mouse"
                    );
                    assert!(out_cap, "{phase:?} transparent envelope must click through");
                }
            }
            assert!(
                !panel_ignores_mouse(phase, true, true, true),
                "active drag always captures"
            );
        }

        let mut m = IslandPhaseMachine {
            phase: IslandPhase::Collapsing,
            stage: PhaseStage::Stable,
            reduced_motion: false,
        };
        let regions = m.hit_regions(capsule, Some(card));
        assert_eq!(regions.capsule, Some(capsule));
        assert_eq!(regions.card, None);
        m.phase = IslandPhase::CollapsedStable;
        assert_eq!(m.hit_regions(capsule, Some(card)).card, None);
        m.phase = IslandPhase::Expanding;
        assert_eq!(m.hit_regions(capsule, Some(card)).card, Some(card));
        m.phase = IslandPhase::ExpandedStable;
        assert_eq!(m.hit_regions(capsule, Some(card)).card, Some(card));
        m.phase = IslandPhase::Showing;
        assert_eq!(m.hit_regions(capsule, Some(card)), HitRegions::default());
    }

    #[test]
    fn custom_position_and_scale_placements_stay_constant_across_hover_flags() {
        let work = WorkArea::new(0.0, 30.0, 2560.0, 1410.0);
        for edge in [
            DockEdge::Left,
            DockEdge::Right,
            DockEdge::Top,
            DockEdge::Bottom,
        ] {
            for scale in [0.6, 0.8, 1.3] {
                for position in [
                    None,
                    Some(CustomPosition {
                        x: 2343.0,
                        y: 567.0,
                    }),
                    Some(CustomPosition {
                        x: 1800.0,
                        y: 320.0,
                    }),
                ] {
                    for count in [1usize, 5, 14] {
                        let e = place_detailed(edge, true, count, work, 1.0, scale, position);
                        // Fixed canvas uses `e` for every phase; local capsule and
                        // card slots never vary with `target_expanded`.
                        let mut m = IslandPhaseMachine::new();
                        let t0 = Instant::now();
                        let mut ctx = base_ctx(t0, e);
                        m.page_ready(&ctx);
                        ctx.panel_shown = true;
                        ctx.committed_rect = Some(e.rect);
                        ctx.now = t0 + ms(SHOW_DELAY_MS + SHOW_MS);
                        m.tick(&ctx);
                        m.tick(&ctx);
                        ctx.target_expanded = true;
                        assert!(!has_set_frame(&m.sync(&ctx)));
                        ctx.target_expanded = false;
                        assert!(!has_set_frame(&m.sync(&ctx)));
                    }
                }
            }
        }
    }

    // -----------------------------------------------------------------------
    // Fixed-canvas frame/slot/hit-region commit consistency
    // -----------------------------------------------------------------------

    fn placed(
        edge: DockEdge,
        item_count: usize,
        work: WorkArea,
        scale: f64,
        position: Option<CustomPosition>,
    ) -> (Placement, LayoutState) {
        let placement = place_fixed_canvas(edge, item_count, work, 1.0, scale, position);
        let layout = LayoutState::from_placement(&placement, edge, scale);
        (placement, layout)
    }

    fn capsule_screen_rect(frame: &PixelRect, layout: &LayoutState) -> VisualRect {
        VisualRect {
            x: f64::from(frame.x) + layout.capsule_local.x,
            y: f64::from(frame.y) + layout.capsule_local.y,
            width: layout.capsule_local.width,
            height: layout.capsule_local.height,
        }
    }

    fn rect_intersection(a: VisualRect, b: VisualRect) -> Option<VisualRect> {
        let left = a.x.max(b.x);
        let top = a.y.max(b.y);
        let right = (a.x + a.width).min(b.x + b.width);
        let bottom = (a.y + a.height).min(b.y + b.height);
        if right > left && bottom > top {
            Some(VisualRect {
                x: left,
                y: top,
                width: right - left,
                height: bottom - top,
            })
        } else {
            None
        }
    }

    fn collapsed_machine() -> IslandPhaseMachine {
        IslandPhaseMachine {
            phase: IslandPhase::CollapsedStable,
            stage: PhaseStage::Stable,
            reduced_motion: false,
        }
    }

    struct ReleaseScenario {
        old_placement: Placement,
        old_layout: LayoutState,
        dragged_frame: PixelRect,
        new_edge: DockEdge,
        #[allow(dead_code)]
        new_position: CustomPosition,
        new_placement: Placement,
        new_layout: LayoutState,
    }

    /// Simulates the macOS `finish_drag` math: drag the committed window frame
    /// so its applied capsule slot lands at `drop_capsule_top_left`, then run
    /// the same pure release planner the native backend uses.
    fn simulate_release(
        old_edge: DockEdge,
        old_position: Option<CustomPosition>,
        item_count: usize,
        scale: f64,
        work: WorkArea,
        drop_capsule_top_left: (f64, f64),
    ) -> ReleaseScenario {
        let (old_placement, old_layout) = placed(old_edge, item_count, work, scale, old_position);
        let old_cap_left = f64::from(old_placement.rect.x) + old_layout.capsule_local.x;
        let old_cap_top = f64::from(old_placement.rect.y) + old_layout.capsule_local.y;
        let dx = (drop_capsule_top_left.0 - old_cap_left).round() as i32;
        let dy = (drop_capsule_top_left.1 - old_cap_top).round() as i32;
        let dragged_frame = PixelRect {
            x: old_placement.rect.x + dx,
            y: old_placement.rect.y + dy,
            width: old_placement.rect.width,
            height: old_placement.rect.height,
        };
        let release = plan_drag_release(
            &dragged_frame,
            old_layout.capsule_local,
            old_placement.pads,
            work,
            old_edge,
            item_count,
            scale,
        );
        ReleaseScenario {
            old_placement,
            old_layout,
            dragged_frame,
            new_edge: release.edge,
            new_position: release.position,
            new_placement: release.placement,
            new_layout: release.layout,
        }
    }

    fn appkit_mouse(top_left: (f64, f64), primary_height: f64) -> (f64, f64) {
        (top_left.0, primary_height - top_left.1)
    }

    /// Runs the post-release contract for a cursor point that is on the
    /// capsule both before and after the deferred frame commits:
    /// - during the defer window the applied old frame + old slots hit-test
    ///   true, so `ignoresMouseEvents` stays false (no click-through);
    /// - after the atomic commit the new frame + new slots still hit-test true;
    /// - `note_drag_finished` suppresses hover expansion until the cursor
    ///   actually leaves and re-enters (60ms debounce expands).
    fn assert_release_contract(
        res: &ReleaseScenario,
        primary_height: f64,
        cursor_top_left: (f64, f64),
    ) {
        let machine = collapsed_machine();
        let mouse = appkit_mouse(cursor_top_left, primary_height);
        let inside_before = cursor_in_hit_regions(
            &machine,
            &res.dragged_frame,
            primary_height,
            res.old_layout.capsule_local,
            res.old_layout.card_local,
            mouse,
        );
        assert!(
            inside_before,
            "cursor must hit the applied old layout during the defer window"
        );
        assert!(
            !panel_ignores_mouse(IslandPhase::CollapsedStable, false, false, inside_before),
            "capsule hover must receive mouse events while the frame is deferred"
        );
        let inside_after = cursor_in_hit_regions(
            &machine,
            &res.new_layout.rect,
            primary_height,
            res.new_layout.capsule_local,
            res.new_layout.card_local,
            mouse,
        );
        assert!(
            inside_after,
            "cursor must still hit the committed capsule after the atomic commit"
        );
        assert!(!panel_ignores_mouse(
            IslandPhase::CollapsedStable,
            false,
            false,
            inside_after
        ));
        // Regression witness: mixing the old frame with the new (uncommitted)
        // slot regions would have reported outside and enabled click-through.
        let mismatched = cursor_in_hit_regions(
            &machine,
            &res.dragged_frame,
            primary_height,
            res.new_layout.capsule_local,
            res.new_layout.card_local,
            mouse,
        );
        assert!(
            !mismatched,
            "old frame + new slot regions must not accidentally hit-test true"
        );

        let mut hover = NativeHoverTracker::new();
        hover.note_drag_finished(inside_before);
        for step in 0..20 {
            assert_eq!(
                hover.poll(1_000.0 + f64::from(step) * 20.0, false, true, true, false),
                None,
                "cursor still over the capsule must not auto-expand after release"
            );
        }
        // Commit happens here; suppression must survive it while inside.
        assert_eq!(
            hover.poll(1_500.0, false, inside_after, true, false),
            None,
            "suppression must persist across the deferred frame commit"
        );
        // Issue #47: leaving/re-entering the capsule never auto-expands; only
        // a click toggles the card.
        assert_eq!(hover.poll(1_520.0, false, false, true, false), None);
        assert_eq!(hover.poll(1_540.0, false, true, true, false), None);
        assert_eq!(hover.poll(1_599.0, false, true, true, false), None);
        assert_eq!(hover.poll(1_600.0, false, true, true, false), None);
    }

    #[test]
    fn drag_release_card_side_flip_keeps_suppression_and_mouse_capture() {
        let work = WorkArea::new(0.0, 0.0, 1920.0, 1080.0);
        let primary_height = 1080.0;

        // Right edge (card Left) -> drop in the left half (edge Left, card Right).
        let res = simulate_release(DockEdge::Right, None, 5, 0.8, work, (300.0, 400.0));
        assert_eq!(res.old_placement.card_side, CardSide::Left);
        assert_eq!(res.new_edge, DockEdge::Left);
        assert_eq!(res.new_placement.card_side, CardSide::Right);
        // The card_width + gap (370 + 6 = 376px at 0.8 scale) local/frame
        // coordinate swap is exactly what broke the old finish_drag hit test
        // when slots were applied ahead of the frame.
        let local_delta = res.old_layout.capsule_local.x - res.new_layout.capsule_local.x;
        assert!(
            (local_delta - 376.0).abs() <= 1.0,
            "expected ~376px slot swap, got {local_delta}"
        );
        let frame_delta = f64::from(res.new_layout.rect.x) - f64::from(res.dragged_frame.x);
        assert!((frame_delta - 376.0).abs() <= 1.0);
        let old_cap = capsule_screen_rect(&res.dragged_frame, &res.old_layout);
        let new_cap = capsule_screen_rect(&res.new_layout.rect, &res.new_layout);
        assert!((old_cap.x - new_cap.x).abs() <= 1.0);
        assert!((old_cap.y - new_cap.y).abs() <= 1.0);
        let cursor = (
            old_cap.x + old_cap.width / 2.0,
            old_cap.y + old_cap.height / 2.0,
        );
        assert_release_contract(&res, primary_height, cursor);

        // Left edge (card Right) -> drop in the right half (edge Right, card Left).
        let res = simulate_release(DockEdge::Left, None, 5, 0.8, work, (1500.0, 400.0));
        assert_eq!(res.old_placement.card_side, CardSide::Right);
        assert_eq!(res.new_edge, DockEdge::Right);
        assert_eq!(res.new_placement.card_side, CardSide::Left);
        let local_delta = res.new_layout.capsule_local.x - res.old_layout.capsule_local.x;
        assert!(
            local_delta >= 280.0,
            "expected a large slot swap, got {local_delta}"
        );
        let frame_delta = f64::from(res.new_layout.rect.x) - f64::from(res.dragged_frame.x);
        assert!((frame_delta + local_delta).abs() <= 1.0);
        let old_cap = capsule_screen_rect(&res.dragged_frame, &res.old_layout);
        let new_cap = capsule_screen_rect(&res.new_layout.rect, &res.new_layout);
        assert!((old_cap.x - new_cap.x).abs() <= 1.0);
        let cursor = (
            old_cap.x + old_cap.width / 2.0,
            old_cap.y + old_cap.height / 2.0,
        );
        assert_release_contract(&res, primary_height, cursor);
    }

    #[test]
    fn drag_release_off_capsule_does_not_suppress_hover() {
        let work = WorkArea::new(0.0, 0.0, 1920.0, 1080.0);
        let primary_height = 1080.0;
        let res = simulate_release(DockEdge::Right, None, 5, 0.8, work, (300.0, 400.0));
        let machine = collapsed_machine();
        let old_cap = capsule_screen_rect(&res.dragged_frame, &res.old_layout);
        // Cursor released away from the capsule (e.g. on transparent canvas).
        let outside_top_left = (old_cap.x - 120.0, old_cap.y - 120.0);
        let outside_mouse = appkit_mouse(outside_top_left, primary_height);
        let inside_before = cursor_in_hit_regions(
            &machine,
            &res.dragged_frame,
            primary_height,
            res.old_layout.capsule_local,
            res.old_layout.card_local,
            outside_mouse,
        );
        assert!(!inside_before);
        assert!(panel_ignores_mouse(
            IslandPhase::CollapsedStable,
            false,
            false,
            inside_before
        ));
        let mut hover = NativeHoverTracker::new();
        hover.note_drag_finished(inside_before);
        assert_eq!(hover.poll(2_000.0, false, false, true, false), None);
        // Moving onto the committed capsule expands after the 60ms debounce.
        let new_cap = capsule_screen_rect(&res.new_layout.rect, &res.new_layout);
        let inside_top_left = (
            new_cap.x + new_cap.width / 2.0,
            new_cap.y + new_cap.height / 2.0,
        );
        let inside_mouse = appkit_mouse(inside_top_left, primary_height);
        assert!(cursor_in_hit_regions(
            &machine,
            &res.new_layout.rect,
            primary_height,
            res.new_layout.capsule_local,
            res.new_layout.card_local,
            inside_mouse,
        ));
        // Issue #47: hovering onto the committed capsule never auto-expands.
        assert_eq!(hover.poll(2_020.0, false, true, true, false), None);
        assert_eq!(hover.poll(2_079.0, false, true, true, false), None);
        assert_eq!(hover.poll(2_080.0, false, true, true, false), None);
        // A fresh click outside an expanded card collapses it instead.
        assert_eq!(hover.poll(2_100.0, true, false, true, true), Some(false));
    }

    struct ReleaseMatrixCase {
        name: &'static str,
        old_edge: DockEdge,
        old_position: Option<CustomPosition>,
        scale: f64,
        work: WorkArea,
        drop: (f64, f64),
        expect_edge: DockEdge,
        expect_flip: Option<(CardSide, CardSide)>,
    }

    #[test]
    fn drag_release_matrix_covers_orientation_edges_monitors_and_scales() {
        let item_count = 5;
        let monitor_a = WorkArea::new(0.0, 0.0, 1920.0, 1080.0);
        let monitor_left = WorkArea::new(-1920.0, 0.0, 1920.0, 1080.0);
        let monitor_right = WorkArea::new(1920.0, 0.0, 2560.0, 1440.0);
        let top_drop = |work: WorkArea, scale: f64| -> (f64, f64) {
            let thickness =
                f64::from(crate::layout::ScaledMetrics::for_scale(scale).capsule_thickness);
            (work.x + work.width / 2.0 - thickness / 2.0, work.y + 50.0)
        };
        let bottom_drop = |work: WorkArea, scale: f64| -> (f64, f64) {
            let metrics = crate::layout::ScaledMetrics::for_scale(scale);
            let long = metrics.capsule_long_length(item_count);
            (
                work.x + work.width / 2.0 - f64::from(metrics.capsule_thickness) / 2.0,
                work.bottom() - 60.0 - long,
            )
        };
        let thickness = |scale: f64| {
            f64::from(crate::layout::ScaledMetrics::for_scale(scale).capsule_thickness)
        };
        let cases = vec![
            ReleaseMatrixCase {
                name: "right->left card flip 0.8",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 0.8,
                work: monitor_a,
                drop: (300.0, 400.0),
                expect_edge: DockEdge::Left,
                expect_flip: Some((CardSide::Left, CardSide::Right)),
            },
            ReleaseMatrixCase {
                name: "left->right card flip 1.0",
                old_edge: DockEdge::Left,
                old_position: None,
                scale: 1.0,
                work: monitor_a,
                drop: (1500.0, 400.0),
                expect_edge: DockEdge::Right,
                expect_flip: Some((CardSide::Right, CardSide::Left)),
            },
            ReleaseMatrixCase {
                name: "right->left card flip 1.3",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 1.3,
                work: monitor_a,
                drop: (300.0, 400.0),
                expect_edge: DockEdge::Left,
                expect_flip: Some((CardSide::Left, CardSide::Right)),
            },
            ReleaseMatrixCase {
                name: "vertical->horizontal top settle 0.8",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 0.8,
                work: monitor_a,
                drop: top_drop(monitor_a, 0.8),
                expect_edge: DockEdge::Top,
                expect_flip: None,
            },
            ReleaseMatrixCase {
                name: "vertical->horizontal top settle 1.3",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 1.3,
                work: monitor_a,
                drop: top_drop(monitor_a, 1.3),
                expect_edge: DockEdge::Top,
                expect_flip: None,
            },
            ReleaseMatrixCase {
                name: "vertical->horizontal bottom settle 0.8",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 0.8,
                work: monitor_a,
                drop: bottom_drop(monitor_a, 0.8),
                expect_edge: DockEdge::Bottom,
                expect_flip: None,
            },
            ReleaseMatrixCase {
                name: "vertical->horizontal bottom settle 1.0",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 1.0,
                work: monitor_a,
                drop: bottom_drop(monitor_a, 1.0),
                expect_edge: DockEdge::Bottom,
                expect_flip: None,
            },
            ReleaseMatrixCase {
                name: "horizontal->vertical left settle 1.0",
                old_edge: DockEdge::Top,
                old_position: None,
                scale: 1.0,
                work: monitor_a,
                drop: (300.0, 400.0),
                expect_edge: DockEdge::Left,
                expect_flip: None,
            },
            ReleaseMatrixCase {
                name: "horizontal->vertical right settle 0.8",
                old_edge: DockEdge::Bottom,
                old_position: None,
                scale: 0.8,
                work: monitor_a,
                drop: (1500.0, 400.0),
                expect_edge: DockEdge::Right,
                expect_flip: None,
            },
            ReleaseMatrixCase {
                name: "snap left edge 0.8",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 0.8,
                work: monitor_a,
                drop: (10.0, 400.0),
                expect_edge: DockEdge::Left,
                expect_flip: Some((CardSide::Left, CardSide::Right)),
            },
            ReleaseMatrixCase {
                name: "snap right edge 0.8",
                old_edge: DockEdge::Left,
                old_position: None,
                scale: 0.8,
                work: monitor_a,
                drop: (monitor_a.right() - 10.0 - thickness(0.8), 400.0),
                expect_edge: DockEdge::Right,
                expect_flip: Some((CardSide::Right, CardSide::Left)),
            },
            ReleaseMatrixCase {
                name: "snap top edge 0.8",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 0.8,
                work: monitor_a,
                drop: (
                    monitor_a.x + monitor_a.width / 2.0 - thickness(0.8) / 2.0,
                    10.0,
                ),
                expect_edge: DockEdge::Top,
                expect_flip: None,
            },
            ReleaseMatrixCase {
                name: "snap bottom edge 0.8",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 0.8,
                work: monitor_a,
                drop: (
                    monitor_a.x + monitor_a.width / 2.0 - thickness(0.8) / 2.0,
                    monitor_a.bottom()
                        - 10.0
                        - crate::layout::ScaledMetrics::for_scale(0.8)
                            .capsule_long_length(item_count),
                ),
                expect_edge: DockEdge::Bottom,
                expect_flip: None,
            },
            ReleaseMatrixCase {
                name: "left monitor negative origin 0.8",
                old_edge: DockEdge::Right,
                old_position: None,
                scale: 0.8,
                work: monitor_left,
                drop: (monitor_left.x + 300.0, 400.0),
                expect_edge: DockEdge::Left,
                expect_flip: Some((CardSide::Left, CardSide::Right)),
            },
            ReleaseMatrixCase {
                name: "right monitor positive origin 1.3",
                old_edge: DockEdge::Left,
                old_position: None,
                scale: 1.3,
                work: monitor_right,
                drop: (monitor_right.x + 1500.0, 500.0),
                expect_edge: DockEdge::Right,
                expect_flip: Some((CardSide::Right, CardSide::Left)),
            },
        ];

        for case in cases {
            let res = simulate_release(
                case.old_edge,
                case.old_position,
                item_count,
                case.scale,
                case.work,
                case.drop,
            );
            assert_eq!(res.new_edge, case.expect_edge, "{}", case.name);
            if let Some((old_side, new_side)) = case.expect_flip {
                assert_eq!(res.old_placement.card_side, old_side, "{}", case.name);
                assert_eq!(res.new_placement.card_side, new_side, "{}", case.name);
            }
            let old_cap = capsule_screen_rect(&res.dragged_frame, &res.old_layout);
            let new_cap = capsule_screen_rect(&res.new_layout.rect, &res.new_layout);
            let overlap = rect_intersection(old_cap, new_cap).unwrap_or_else(|| {
                panic!(
                    "{}: old {old_cap:?} and new {new_cap:?} capsule must overlap",
                    case.name
                )
            });
            let cursor = (
                overlap.x + overlap.width / 2.0,
                overlap.y + overlap.height / 2.0,
            );
            let primary_height = 1080.0;
            assert_release_contract(&res, primary_height, cursor);

            // The slot CSS snapshot always matches the placement it came from.
            assert_eq!(
                res.new_layout.slot_css[0],
                format!("{:.4}px", res.new_placement.capsule_x),
                "{}",
                case.name
            );
            assert_eq!(
                res.new_layout.slot_css[1],
                format!("{:.4}px", res.new_placement.capsule_y),
                "{}",
                case.name
            );
            let script = set_slots_script(&res.new_layout.slot_css);
            assert!(script.contains(&format!("\"{}\"", res.new_layout.slot_css[0])));
        }
    }

    #[test]
    fn plan_frame_commit_immediate_when_hidden_and_non_sliding_deadline_when_shown() {
        let r1 = PixelRect {
            x: 100,
            y: 200,
            width: 320,
            height: 360,
        };
        let r2 = PixelRect {
            x: 400,
            y: 200,
            width: 320,
            height: 360,
        };
        let t0 = Instant::now();
        let d0 = t0 + FRAME_ACK_TIMEOUT;

        // Hidden panel (orderOut): never waits on rAF even if a stale pending exists.
        assert_eq!(
            plan_frame_commit(
                false,
                None,
                Some((r1, d0)),
                Some((r1, false)),
                true,
                None,
                t0
            ),
            FrameCommitPlan::Immediate {
                rect: Some((r1, false)),
                order_front: true,
            }
        );
        assert_eq!(
            plan_frame_commit(false, None, None, None, true, None, t0),
            FrameCommitPlan::Immediate {
                rect: None,
                order_front: true,
            }
        );
        assert_eq!(
            plan_frame_commit(false, None, None, None, false, None, t0),
            FrameCommitPlan::None {
                cancel_pending: false
            }
        );
        assert_eq!(
            plan_frame_commit(false, None, Some((r1, d0)), None, false, None, t0),
            FrameCommitPlan::None {
                cancel_pending: true
            }
        );

        // Shown panel: first SetFrame defers to double rAF with 150ms hard cap.
        assert_eq!(
            plan_frame_commit(true, Some(r1), None, Some((r1, false)), false, Some(r1), t0),
            FrameCommitPlan::None {
                cancel_pending: false
            }
        );
        assert_eq!(
            plan_frame_commit(true, None, None, Some((r1, false)), false, Some(r1), t0),
            FrameCommitPlan::Defer {
                rect: r1,
                display: false,
                deadline: d0,
            }
        );
        // Repeated same target rect does NOT slide the timeout forward.
        let t1 = t0 + Duration::from_millis(100);
        assert_eq!(
            plan_frame_commit(
                true,
                None,
                Some((r1, d0)),
                Some((r1, false)),
                false,
                Some(r1),
                t1
            ),
            FrameCommitPlan::Defer {
                rect: r1,
                display: false,
                deadline: d0,
            }
        );
        // A genuinely new target rect gets its own 150ms budget.
        let t2 = t0 + Duration::from_millis(120);
        assert_eq!(
            plan_frame_commit(
                true,
                None,
                Some((r1, d0)),
                Some((r2, false)),
                false,
                Some(r2),
                t2
            ),
            FrameCommitPlan::Defer {
                rect: r2,
                display: false,
                deadline: t2 + FRAME_ACK_TIMEOUT,
            }
        );
        // No SetFrame and no layout change keeps an existing pending frame.
        assert_eq!(
            plan_frame_commit(true, None, Some((r1, d0)), None, false, None, t1),
            FrameCommitPlan::None {
                cancel_pending: false
            }
        );
    }

    #[test]
    fn a_b_a_rollback_cancels_pending_frame_before_ack_and_timeout() {
        let a = PixelRect {
            x: 100,
            y: 200,
            width: 320,
            height: 360,
        };
        let b = PixelRect {
            x: 400,
            y: 200,
            width: 320,
            height: 360,
        };
        let t0 = Instant::now();
        let deadline = t0 + FRAME_ACK_TIMEOUT;

        // A committed -> B requested: defers with its own deadline.
        let plan = plan_frame_commit(true, Some(a), None, Some((b, false)), false, Some(b), t0);
        let FrameCommitPlan::Defer {
            rect,
            deadline: pending_deadline,
            ..
        } = plan
        else {
            panic!("expected Defer, got {plan:?}");
        };
        assert_eq!(rect, b);
        let token_b = 2_u64;
        let pending = Some((b, pending_deadline));

        // Rollback to A before the ack arrives: planner cancels pending B.
        let rollback = plan_frame_commit(
            true,
            Some(a),
            pending,
            None,
            false,
            Some(a),
            t0 + Duration::from_millis(20),
        );
        assert_eq!(
            rollback,
            FrameCommitPlan::None {
                cancel_pending: true
            }
        );
        // Late ack for B after the rollback was applied (pending cleared) is ignored.
        assert_eq!(decide_frame_applied(None, token_b, a), PendingCommit::Idle);
        // Timeout for B never fires after rollback cleared it.
        assert_eq!(
            decide_frame_timeout(None, deadline + Duration::from_millis(10), a),
            PendingCommit::Idle
        );

        // Rollback before timeout without clearing pending (defense in depth):
        // timeout validation drops the stale B instead of committing it.
        assert_eq!(
            decide_frame_timeout(Some((b, deadline)), deadline, a),
            PendingCommit::DropStale
        );
        // A matching ack for the current pending B commits only while B is desired.
        assert_eq!(
            decide_frame_applied(Some((token_b, b)), token_b, b),
            PendingCommit::Commit
        );
        assert_eq!(
            decide_frame_applied(Some((token_b, b)), token_b, a),
            PendingCommit::DropStale
        );
        assert_eq!(
            decide_frame_applied(Some((token_b, b)), 1, b),
            PendingCommit::Idle
        );
        // After B committed, a late stale token (1) cannot overwrite it.
        assert_eq!(decide_frame_applied(None, 1, b), PendingCommit::Idle);
    }

    #[test]
    fn timeout_commit_reconciles_immediately_with_current_desired_layout() {
        let a = PixelRect {
            x: 100,
            y: 200,
            width: 320,
            height: 360,
        };
        let b = PixelRect {
            x: 400,
            y: 200,
            width: 320,
            height: 360,
        };
        let c = PixelRect {
            x: 700,
            y: 200,
            width: 320,
            height: 360,
        };
        let t0 = Instant::now();
        let deadline = t0 + FRAME_ACK_TIMEOUT;
        let now = deadline + Duration::from_millis(1);

        // Due pending B still matches desired B: commit B, then the immediate
        // reconcile sync sees committed == desired and schedules nothing new.
        assert_eq!(
            decide_frame_timeout(Some((b, deadline)), now, b),
            PendingCommit::Commit
        );
        let committed = b;
        assert_eq!(
            plan_frame_commit(true, Some(committed), None, None, false, Some(b), now),
            FrameCommitPlan::None {
                cancel_pending: false
            }
        );

        // Desired layout moved to C before the timeout: drop stale B and the
        // immediate reconcile sync defers C with a fresh timeout budget.
        assert_eq!(
            decide_frame_timeout(Some((b, deadline)), now, c),
            PendingCommit::DropStale
        );
        let reconcile = plan_frame_commit(true, Some(a), None, None, false, Some(c), now);
        assert_eq!(
            reconcile,
            FrameCommitPlan::Defer {
                rect: c,
                display: false,
                deadline: now + FRAME_ACK_TIMEOUT,
            }
        );

        // A not-yet-due pending frame stays untouched.
        assert_eq!(
            decide_frame_timeout(Some((b, deadline)), t0 + Duration::from_millis(149), b),
            PendingCommit::Idle
        );
    }
}
