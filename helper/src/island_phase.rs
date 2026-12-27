//! Pure, clock-injected phase machine for the fixed-canvas macOS island.
//!
//! The native panel and WKWebView keep the expanded canvas size for the entire
//! visible lifetime, so hover expand/collapse only flips CSS phases on fixed
//! slots (zero `SetFrame` on hover). Only show/hide and card fades carry a
//! single wakeup deadline; there is no generation or rAF handshake.
use crate::layout::{PixelRect, Placement};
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
    fn contains(&self, x: f64, y: f64) -> bool {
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
    use crate::layout::{place_detailed, WorkArea};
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
}
