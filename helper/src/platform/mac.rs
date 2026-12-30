//! macOS backend: a non-activating floating `NSPanel` hosting a transparent
//! WKWebView child. Orca state is tracked from NSWorkspace notifications plus
//! a fallback poller. The panel is shown with `orderFrontRegardless` and never
//! activates the helper application.

use std::cell::Cell;
use std::ffi::c_void;
use std::io::{self, Write};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use block2::RcBlock;
use core_foundation::base::TCFType;
use core_foundation::dictionary::{CFDictionaryGetValueIfPresent, CFDictionaryRef};
use core_foundation::number::{CFNumber, CFNumberRef};
use core_graphics::window::{
    copy_window_info, kCGNullWindowID, kCGWindowLayer, kCGWindowListExcludeDesktopElements,
    kCGWindowListOptionOnScreenOnly, kCGWindowOwnerPID,
};
use objc2::rc::Retained;
use objc2::runtime::{NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationPolicy,
    NSApplicationDidChangeScreenParametersNotification, NSAutoresizingMaskOptions,
    NSBackingStoreType, NSColor, NSEvent, NSFloatingWindowLevel, NSPanel, NSRunningApplication,
    NSScreen, NSView, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask, NSWorkspace,
    NSWorkspaceActiveSpaceDidChangeNotification, NSWorkspaceDidActivateApplicationNotification,
    NSWorkspaceDidHideApplicationNotification, NSWorkspaceDidUnhideApplicationNotification,
};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSPoint, NSRect, NSSize};
use raw_window_handle::{
    AppKitWindowHandle, HandleError, HasWindowHandle, RawWindowHandle, WindowHandle,
};
use tao::event::{Event, StartCause};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
use wry::{WebView, WebViewBuilder};

use crate::drag::{
    drag_end_should_finish, drag_origin, drag_should_finish_with_button_latch, DragTickScheduler,
};
use crate::engine::Engine;
use crate::ipc::{parse_ipc, IpcCommand};
use crate::island_phase::{
    cursor_in_hit_regions, cursor_local_point, decide_frame_applied, decide_frame_timeout,
    panel_ignores_mouse, plan_drag_release, plan_frame_commit, set_slots_script, FrameCommitPlan,
    HitRegions, IslandPhase, IslandPhaseMachine, LayoutState, PendingCommit, PhaseContext,
    PhaseEffect, VisualRect,
};
use crate::layout::{place_fixed_canvas, PixelRect, Placement, WorkArea};
use crate::native_hover::NativeHoverTracker;
use crate::orca::{aggregate_macos_orca, MacRunningApp, MacWindow};
use crate::platform::{platform_name, UserEvent};
use crate::protocol::{decode_worker_line, read_bounded_lines, HelperMessage, MAX_LINE_BYTES};
use crate::ui::build_page_html;

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

fn log(message: &str) {
    let clipped: String = message.chars().take(300).collect();
    eprintln!("[agent-island-helper] {clipped}");
}

fn emit_message(message: &HelperMessage) {
    let mut out = io::stdout().lock();
    let _ = out.write_all(message.to_line().as_bytes());
    let _ = out.flush();
}

fn emit_all(messages: &[HelperMessage]) {
    if messages.is_empty() {
        return;
    }
    let mut out = io::stdout().lock();
    for message in messages {
        let _ = out.write_all(message.to_line().as_bytes());
    }
    let _ = out.flush();
}

fn exit_now() -> ! {
    let _ = io::stdout().flush();
    std::process::exit(0);
}

/// Minimal `HasWindowHandle` adapter around our NSPanel's content view so wry
/// can mount a child WKWebView without creating its own tao window.
struct PanelHost {
    view: NonNull<c_void>,
}

impl HasWindowHandle for PanelHost {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let handle = AppKitWindowHandle::new(self.view);
        Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::AppKit(handle)) })
    }
}

#[derive(Clone, Copy)]
struct ScreenInfo {
    frame: NSRect,
    visible_frame: NSRect,
}

fn collect_screens(mtm: MainThreadMarker) -> (Vec<ScreenInfo>, f64) {
    let screens = NSScreen::screens(mtm);
    let mut list = Vec::new();
    for screen in screens.iter() {
        list.push(ScreenInfo {
            frame: screen.frame(),
            visible_frame: screen.visibleFrame(),
        });
    }
    let primary_height = list.first().map(|s| s.frame.size.height).unwrap_or(0.0);
    (list, primary_height)
}

fn to_top_left_rect(frame: NSRect, primary_height: f64) -> WorkArea {
    WorkArea::new(
        frame.origin.x,
        primary_height - (frame.origin.y + frame.size.height),
        frame.size.width,
        frame.size.height,
    )
}

fn work_area_for_point(screens: &[ScreenInfo], primary_height: f64, x: f64, y: f64) -> WorkArea {
    for screen in screens {
        let frame = to_top_left_rect(screen.frame, primary_height);
        if x >= frame.x && x <= frame.x + frame.width && y >= frame.y && y <= frame.y + frame.height
        {
            return to_top_left_rect(screen.visible_frame, primary_height);
        }
    }
    screens
        .first()
        .map(|screen| to_top_left_rect(screen.visible_frame, primary_height))
        .unwrap_or_else(|| WorkArea::new(0.0, 0.0, 1024.0, 768.0))
}

/// Whether our panel is the frontmost mouse-hit window at `mouse` (AppKit
/// screen coordinates). Callers must first run `sync_mouse_passthrough` so the
/// panel has `ignoresMouseEvents == false` when the cursor is inside a visual
/// hit region: AppKit `windowNumberAtPoint:` returns the window that a
/// `mouseDown` would hit, skipping windows with `ignoresMouseEvents == true`.
/// (`CGWindowListCopyWindowInfo` lists on-screen windows independently of the
/// mouse-event mask; we intentionally use the mouse-hit query so click-through
/// overlays above us do not block hover while real occluding windows still do.)
fn panel_is_topmost_at(mouse: NSPoint, panel: &NSPanel, mtm: MainThreadMarker) -> bool {
    let topmost = NSWindow::windowNumberAtPoint_belowWindowWithWindowNumber(mouse, 0, mtm);
    topmost == panel.windowNumber()
}

fn app_snapshot(app: &NSRunningApplication) -> MacRunningApp {
    MacRunningApp {
        pid: app.processIdentifier(),
        bundle_id: app.bundleIdentifier().map(|value| value.to_string()),
        localized_name: app.localizedName().map(|value| value.to_string()),
    }
}

/// Reads the on-screen window list via CoreGraphics. Hidden apps (`Cmd+H`)
/// and minimized windows (`Cmd+M`) are absent from this list, so a matched
/// Orca PID with an onscreen regular (`layer == 0`) window is the single
/// definition of `orca_visible`.
fn collect_onscreen_windows() -> Vec<MacWindow> {
    let Some(info) = copy_window_info(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        kCGNullWindowID,
    ) else {
        return Vec::new();
    };
    let mut windows = Vec::new();
    for item in info.get_all_values() {
        if item.is_null() {
            continue;
        }
        let dict = item as CFDictionaryRef;
        let mut pid_value: *const c_void = std::ptr::null();
        let has_pid = unsafe {
            CFDictionaryGetValueIfPresent(dict, kCGWindowOwnerPID as *const c_void, &mut pid_value)
                != 0
        };
        if !has_pid || pid_value.is_null() {
            continue;
        }
        let owner_pid = unsafe { CFNumber::wrap_under_get_rule(pid_value as CFNumberRef).to_i32() };
        let Some(owner_pid) = owner_pid else {
            continue;
        };
        let mut layer_value: *const c_void = std::ptr::null();
        let has_layer = unsafe {
            CFDictionaryGetValueIfPresent(dict, kCGWindowLayer as *const c_void, &mut layer_value)
                != 0
        };
        let layer = if has_layer && !layer_value.is_null() {
            unsafe { CFNumber::wrap_under_get_rule(layer_value as CFNumberRef).to_i32() }
                .unwrap_or(-1)
        } else {
            -1
        };
        windows.push(MacWindow {
            owner_pid,
            layer,
            // The list was requested with `OnScreenOnly`.
            onscreen: true,
        });
    }
    windows
}

fn query_orca() -> (bool, bool) {
    let workspace = NSWorkspace::sharedWorkspace();
    let apps: Vec<MacRunningApp> = workspace
        .runningApplications()
        .iter()
        .map(|app| app_snapshot(&app))
        .collect();
    let frontmost = workspace
        .frontmostApplication()
        .map(|app| app_snapshot(&app));
    let windows = collect_onscreen_windows();
    let self_pid = std::process::id() as i32;
    aggregate_macos_orca(&apps, &windows, frontmost.as_ref(), self_pid)
}

#[derive(Clone, Copy)]
struct MacDragState {
    start_mouse: (f64, f64),
    start_origin: (f64, f64),
    current_origin: (f64, f64),
    started_at: Instant,
    saw_button_down: bool,
}

struct PendingFrame {
    token: u64,
    rect: PixelRect,
    display: bool,
    deadline: Instant,
    /// Layout snapshot (slots, hit regions, engine metrics) that belongs to
    /// `rect`. It stays staged until the frame actually commits so the
    /// rendered CSS slots, Rust hit regions and window frame always describe
    /// the same geometry.
    layout: Option<LayoutState>,
}

struct IslandHitViewIvars {
    regions: Cell<HitRegions>,
}

define_class!(
    #[unsafe(super(NSView))]
    #[ivars = IslandHitViewIvars]
    struct IslandHitView;
    impl IslandHitView {
        #[unsafe(method_id(hitTest:))]
        // AppKit `hitTest:` contract: `point` is expressed in the receiver's
        // superview coordinate system (or window base coordinates when
        // `superview` is nil, matching `convertPoint:fromView:nil`). Region
        // rects are top-left local bounds coords, so convert from the
        // superview for the region check, while `super hitTest:` takes the
        // original superview-coordinate `point` unchanged.
        fn hit_test(&self, point: NSPoint) -> Option<Retained<NSView>> {
            let superview = unsafe { self.superview() };
            let local = self.convertPoint_fromView(point, superview.as_deref());
            let y_from_top = self.bounds().size.height - local.y;
            if self.ivars().regions.get().contains(local.x, y_from_top) {
                unsafe { msg_send![super(self), hitTest: point] }
            } else {
                None
            }
        }
    }
);

fn allow_fixed_canvas_beyond_visible_frame(frame_rect: NSRect) -> NSRect {
    frame_rect
}

// NSWindow's default `constrainFrameRect:toScreen:` keeps a visible panel
// inside the screen's visible frame. The fixed transparent canvas is larger
// than the collapsed capsule, so it must extend beyond the screen edge during
// edge drags or the visible capsule can never reach the work-area top/sides.
define_class!(
    #[unsafe(super(NSPanel))]
    #[ivars = ()]
    struct IslandPanel;

    impl IslandPanel {
        #[unsafe(method(constrainFrameRect:toScreen:))]
        fn constrain_frame_rect(&self, frame_rect: NSRect, _screen: Option<&NSScreen>) -> NSRect {
            allow_fixed_canvas_beyond_visible_frame(frame_rect)
        }
    }
);

struct MacApp {
    engine: Engine,
    panel: Retained<IslandPanel>,
    webview: Option<WebView>,
    proxy: EventLoopProxy<UserEvent>,
    mtm: MainThreadMarker,
    shown: bool,
    last_rect: Option<PixelRect>,
    drag: Option<MacDragState>,
    drag_scheduler: DragTickScheduler,
    native_hover: NativeHoverTracker,
    webview_pointer_pressed: bool,
    machine: IslandPhaseMachine,
    last_slot_css: Option<[String; 8]>,
    pending_frame: Option<PendingFrame>,
    next_frame_token: u64,
    capsule_local: VisualRect,
    card_local: VisualRect,
    content: Retained<IslandHitView>,
    hover_polling_active: Arc<AtomicBool>,
    _blocks: Vec<RcBlock<dyn Fn(NonNull<NSNotification>)>>,
    _tokens: Vec<Retained<ProtocolObject<dyn NSObjectProtocol>>>,
    _proxy_keepalive: EventLoopProxy<UserEvent>,
}

fn build_webview(host: &PanelHost, proxy: EventLoopProxy<UserEvent>) -> Result<WebView, String> {
    let ipc_proxy = proxy.clone();
    WebViewBuilder::new()
        .with_transparent(true)
        .with_html(build_page_html())
        .with_ipc_handler(move |request: wry::http::Request<String>| {
            let _ = ipc_proxy.send_event(UserEvent::Ipc(request.into_body()));
        })
        .build_as_child(host)
        .map_err(|err| format!("webview build failed: {err}"))
}

impl MacApp {
    fn points_rect(&self, primary_height: f64) -> PixelRect {
        let frame = self.panel.frame();
        let x = frame.origin.x.round() as i32;
        let y = (primary_height - (frame.origin.y + frame.size.height)).round() as i32;
        PixelRect {
            x,
            y,
            width: frame.size.width.round().max(1.0) as u32,
            height: frame.size.height.round().max(1.0) as u32,
        }
    }

    fn compute_expanded_placement(&self, primary_height: f64) -> Placement {
        let (screens, _) = collect_screens(self.mtm);
        let position = self.engine.state.config.position;
        let (px, py) = match position {
            Some(pos) => (pos.x, pos.y),
            None => self.points_rect(primary_height).center(),
        };
        let work = work_area_for_point(&screens, primary_height, px, py);
        let edge = self.engine.state.config.dock_edge;
        let item_count = self.engine.state.item_count();
        let scale = self.engine.state.config.scale;
        place_fixed_canvas(edge, item_count, work, 1.0, scale, position)
    }

    fn phase_context(&self, now: Instant, primary_height: f64) -> PhaseContext {
        PhaseContext {
            now,
            should_show: self.engine.state.should_show(),
            target_expanded: self.engine.state.expanded,
            webview_ready: self.engine.webview_ready,
            panel_shown: self.shown,
            committed_rect: self.last_rect,
            expanded: self.compute_expanded_placement(primary_height),
        }
    }

    fn set_frame_rect(&mut self, rect: PixelRect, display: bool, primary_height: f64) {
        let cocoa_y = primary_height - (f64::from(rect.y) + f64::from(rect.height));
        let frame = NSRect::new(
            NSPoint::new(f64::from(rect.x), cocoa_y),
            NSSize::new(f64::from(rect.width), f64::from(rect.height)),
        );
        self.panel.setFrame_display(frame, display);
        if let Some(webview) = &self.webview {
            let _ = webview.set_bounds(wry::Rect {
                position: wry::dpi::LogicalPosition::new(0.0, 0.0).into(),
                size: wry::dpi::LogicalSize::new(f64::from(rect.width), f64::from(rect.height))
                    .into(),
            });
        }
        self.last_rect = Some(rect);
    }

    fn flush_scripts(&self, scripts: &mut String) {
        if scripts.is_empty() {
            return;
        }
        if let Some(webview) = &self.webview {
            let _ = webview.evaluate_script(scripts);
        }
        scripts.clear();
    }

    fn collect_push_ui(&mut self, now_ms: f64, force: bool, scripts: &mut String) {
        if !self.engine.webview_ready || self.webview.is_none() {
            return;
        }
        let script = if force {
            self.engine.force_ui_script(now_ms)
        } else {
            self.engine.ui_script(now_ms)
        };
        if let Some(script) = script {
            scripts.push_str(&script);
        }
        for avatar_script in self.engine.take_avatar_scripts() {
            scripts.push_str(&avatar_script);
        }
    }

    fn apply_layout_state(&mut self, layout: &LayoutState) {
        self.engine.set_card_side(layout.card_side);
        self.engine.set_edge_pads(layout.pads);
        self.engine.set_card_size(
            layout.card_local.width.round() as i32,
            layout.card_local.height.round() as i32,
        );
        self.engine
            .set_capsule_offsets(layout.capsule_offset_x, layout.capsule_offset_y);
        self.capsule_local = layout.capsule_local;
        self.card_local = layout.card_local;
    }

    fn push_slot_script(&mut self, slot_css: &[String; 8], scripts: &mut String) {
        if self.last_slot_css.as_ref() == Some(slot_css) {
            return;
        }
        scripts.push_str(&set_slots_script(slot_css));
        self.last_slot_css = Some(slot_css.clone());
    }

    /// Applies a layout snapshot immediately: engine metrics, Rust hit regions
    /// and the WebView CSS slots all switch together. Used only when the window
    /// frame already matches (or commits in the same batch as) this layout.
    fn apply_layout_now(&mut self, layout: LayoutState, now_ms: f64, scripts: &mut String) {
        self.apply_layout_state(&layout);
        self.push_slot_script(&layout.slot_css, scripts);
        // Layout metrics invalidate the cached UI payload; push the refreshed
        // state in the same script batch when they changed.
        self.collect_push_ui(now_ms, false, scripts);
    }

    fn apply_effects(&mut self, effects: Vec<PhaseEffect>, now_ms: f64) {
        let (_, primary_height) = collect_screens(self.mtm);
        let mut scripts = String::new();
        let mut deferred_rect: Option<(PixelRect, bool)> = None;
        let mut deferred_order_front = false;
        // SyncLayout is staged until the batch's frame decision is known: when
        // a visible panel defers SetFrame, the slots/hit regions stay on the
        // committed (old) canvas until the frame commits atomically.
        let mut staged_layout: Option<LayoutState> = None;
        for effect in effects {
            match effect {
                PhaseEffect::SyncLayout { placement } => {
                    staged_layout = Some(LayoutState::from_placement(
                        &placement,
                        self.engine.state.config.dock_edge,
                        self.engine.state.config.scale,
                    ));
                }
                PhaseEffect::SetFrame { rect, display } => {
                    deferred_rect = Some((rect, display));
                }
                PhaseEffect::PushUi => self.collect_push_ui(now_ms, false, &mut scripts),
                PhaseEffect::ForcePushUi => self.collect_push_ui(now_ms, true, &mut scripts),
                PhaseEffect::SetDomPhase { dom_phase } => {
                    let dom = serde_json::to_string(dom_phase).expect("phase string json");
                    scripts.push_str(&format!(
                        "window.__agentIsland&&window.__agentIsland.setPhase({dom});"
                    ));
                }
                PhaseEffect::OrderFront => {
                    if !self.shown {
                        deferred_order_front = true;
                    }
                }
                PhaseEffect::OrderOut => {
                    self.pending_frame = None;
                    deferred_rect = None;
                    deferred_order_front = false;
                    if let Some(layout) = staged_layout.take() {
                        self.apply_layout_now(layout, now_ms, &mut scripts);
                    }
                    self.flush_scripts(&mut scripts);
                    self.panel.orderOut(None);
                    self.shown = false;
                    self.last_rect = None;
                    self.native_hover.reset();
                    self.webview_pointer_pressed = false;
                }
                PhaseEffect::StartDrag => {
                    // Commit any deferred frame before capturing the drag origin
                    // so the drag starts from a consistent frame/slot pair.
                    if let Some(pending) = self.pending_frame.take() {
                        if let Some(layout) = pending.layout {
                            self.apply_layout_now(layout, now_ms, &mut scripts);
                        }
                        self.set_frame_rect(pending.rect, pending.display, primary_height);
                    }
                    deferred_rect = None;
                    deferred_order_front = false;
                    if let Some(layout) = staged_layout.take() {
                        self.apply_layout_now(layout, now_ms, &mut scripts);
                    }
                    self.flush_scripts(&mut scripts);
                    self.start_drag();
                }
            }
        }
        let pending_summary = self.pending_frame.as_ref().map(|p| (p.rect, p.deadline));
        let layout_rect = staged_layout.as_ref().map(|layout| layout.rect);
        match plan_frame_commit(
            self.shown,
            self.last_rect,
            pending_summary,
            deferred_rect,
            deferred_order_front,
            layout_rect,
            Instant::now(),
        ) {
            FrameCommitPlan::Immediate { rect, order_front } => {
                self.pending_frame = None;
                if let Some(layout) = staged_layout.take() {
                    self.apply_layout_now(layout, now_ms, &mut scripts);
                }
                self.flush_scripts(&mut scripts);
                if let Some((rect, display)) = rect {
                    self.set_frame_rect(rect, display, primary_height);
                }
                if order_front {
                    self.panel.orderFrontRegardless();
                    self.shown = true;
                }
            }
            FrameCommitPlan::Defer {
                rect,
                display,
                deadline,
            } => {
                self.next_frame_token = self.next_frame_token.wrapping_add(1).max(1);
                let token = self.next_frame_token;
                let layout = match staged_layout.take() {
                    Some(layout) => Some(layout),
                    None => self.pending_frame.as_ref().and_then(|p| p.layout.clone()),
                };
                self.pending_frame = Some(PendingFrame {
                    token,
                    rect,
                    display,
                    deadline,
                    layout,
                });
                scripts.push_str(";void document.getElementById('shell').offsetHeight;requestAnimationFrame(function(){requestAnimationFrame(function(){window.ipc.postMessage('{\"type\":\"frame_applied\",\"token\":");
                scripts.push_str(&token.to_string());
                scripts.push_str("}');});});");
                self.flush_scripts(&mut scripts);
            }
            FrameCommitPlan::None { cancel_pending } => {
                if cancel_pending {
                    self.pending_frame = None;
                }
                if let Some(layout) = staged_layout.take() {
                    let keep_pending = self
                        .pending_frame
                        .as_ref()
                        .is_some_and(|pending| pending.rect == layout.rect);
                    if keep_pending {
                        if let Some(pending) = self.pending_frame.as_mut() {
                            pending.layout = Some(layout);
                        }
                    } else {
                        self.apply_layout_now(layout, now_ms, &mut scripts);
                    }
                }
                self.flush_scripts(&mut scripts);
            }
        }
        self.sync_mouse_passthrough(NSEvent::mouseLocation());
    }

    /// Commits a deferred window frame together with its staged layout
    /// snapshot (CSS slots, hit regions, engine metrics) so the WebView slots
    /// and the native frame switch in the same step. Reached from the rAF
    /// `frame_applied` ack and from the 150ms timeout fallback.
    fn commit_pending_frame(&mut self, pending: PendingFrame, now_ms: f64) {
        let (_, primary_height) = collect_screens(self.mtm);
        let mut scripts = String::new();
        if let Some(layout) = pending.layout {
            self.apply_layout_now(layout, now_ms, &mut scripts);
        }
        self.set_frame_rect(pending.rect, pending.display, primary_height);
        self.flush_scripts(&mut scripts);
        self.sync_mouse_passthrough(NSEvent::mouseLocation());
    }

    /// Syncs WindowServer-level `ignoresMouseEvents` and `IslandHitView` hit
    /// regions for the global cursor position. WindowServer only delivers
    /// cross-process click-through when `ignoresMouseEvents` is true; `hitTest:`
    /// returning nil alone cannot route clicks to apps underneath our panel.
    /// Returns whether the cursor is inside an active visual hit region.
    fn sync_mouse_passthrough(&mut self, mouse: NSPoint) -> bool {
        let regions = self.current_hit_regions();
        let (lx, ly) = self.local_top_left_point(mouse);
        let inside = regions.contains(lx, ly);
        let ignore = !self.shown
            || panel_ignores_mouse(
                self.machine.phase(),
                self.drag.is_some(),
                self.machine.is_ignoring_mouse(),
                inside,
            );
        if self.panel.ignoresMouseEvents() != ignore {
            self.panel.setIgnoresMouseEvents(ignore);
        }
        self.content.ivars().regions.set(regions);
        self.hover_polling_active.store(
            self.shown && self.machine.phase() != IslandPhase::Hidden,
            Ordering::Relaxed,
        );
        inside
    }

    fn current_hit_regions(&self) -> HitRegions {
        if !self.shown {
            return HitRegions::default();
        }
        self.machine
            .hit_regions(self.capsule_local, Some(self.card_local))
    }

    fn local_top_left_point(&self, mouse: NSPoint) -> (f64, f64) {
        let (_, primary_height) = collect_screens(self.mtm);
        let frame = self.points_rect(primary_height);
        cursor_local_point(&frame, primary_height, (mouse.x, mouse.y))
    }

    /// Cursor hit test in the committed frame + applied slot coordinates.
    /// During a deferred frame commit the applied layout is still the old
    /// canvas (the pending layout is only applied in `commit_pending_frame`),
    /// so this always compares like with like.
    fn cursor_inside_panel(&self) -> bool {
        let (_, primary_height) = collect_screens(self.mtm);
        let frame = self.points_rect(primary_height);
        let mouse = NSEvent::mouseLocation();
        cursor_in_hit_regions(
            &self.machine,
            &frame,
            primary_height,
            self.capsule_local,
            self.card_local,
            (mouse.x, mouse.y),
        )
    }

    fn sync_window(&mut self, now: f64) {
        if self.drag.is_some() {
            return;
        }
        if !self.engine.state.should_show() {
            self.native_hover.reset();
            self.webview_pointer_pressed = false;
        }
        let (_, primary_height) = collect_screens(self.mtm);
        let ctx = self.phase_context(Instant::now(), primary_height);
        let effects = self.machine.sync(&ctx);
        self.apply_effects(effects, now);
    }

    fn run_animation_if_due(&mut self, now: f64) {
        let at = Instant::now();
        let mut reconcile = false;
        if self
            .pending_frame
            .as_ref()
            .is_some_and(|p| at >= p.deadline)
        {
            let (_, primary_height) = collect_screens(self.mtm);
            let desired_rect = self.compute_expanded_placement(primary_height).rect;
            let decision = decide_frame_timeout(
                self.pending_frame
                    .as_ref()
                    .map(|pending| (pending.rect, pending.deadline)),
                at,
                desired_rect,
            );
            match decision {
                PendingCommit::Commit => {
                    if let Some(pending) = self.pending_frame.take() {
                        self.commit_pending_frame(pending, now);
                    }
                    reconcile = true;
                }
                PendingCommit::DropStale => {
                    self.pending_frame = None;
                    reconcile = true;
                }
                PendingCommit::Idle => {}
            }
        }
        if self.machine.next_deadline().is_some_and(|d| at >= d) {
            let (_, primary_height) = collect_screens(self.mtm);
            let ctx = self.phase_context(at, primary_height);
            let effects = self.machine.tick(&ctx);
            self.apply_effects(effects, now);
        }
        if reconcile {
            // Reconcile immediately after a timeout commit/drop instead of
            // waiting for the next 200ms Tick; `sync_window` is a safe no-op
            // during drags and when the committed frame already matches.
            self.sync_window(now);
        }
    }

    /// Samples the global cursor on the hover/passthrough timer (20ms while
    /// shown, 250ms while hidden) against the visual hit regions shared with
    /// `IslandHitView::hitTest:`. Runs `sync_mouse_passthrough` first so capsule
    /// and card hover always clears `ignoresMouseEvents` before `windowNumberAtPoint:`.
    fn handle_hover_poll(&mut self, now: f64) {
        let mouse = NSEvent::mouseLocation();
        let inside_frame = self.sync_mouse_passthrough(mouse);
        if !self.shown || self.drag.is_some() || self.machine.phase() == IslandPhase::Hidden {
            self.native_hover.reset();
            return;
        }
        let expanded = self.engine.state.expanded;
        let topmost_hit = if !expanded && inside_frame {
            panel_is_topmost_at(mouse, &self.panel, self.mtm)
        } else {
            true
        };
        let pointer_pressed = self.webview_pointer_pressed || NSEvent::pressedMouseButtons() != 0;
        if let Some(next) =
            self.native_hover
                .poll(now, expanded, inside_frame, topmost_hit, pointer_pressed)
        {
            if self.engine.state.set_expanded(next) {
                self.sync_window(now);
            }
        }
    }

    fn rebuild_webview(&mut self, now: f64, host: &PanelHost) {
        self.webview_pointer_pressed = false;
        self.last_slot_css = None;
        self.pending_frame = None;
        if self.drag.take().is_some() {
            self.drag_scheduler.stop();
        }
        self.webview = None;
        match build_webview(host, self.proxy.clone()) {
            Ok(webview) => {
                self.webview = Some(webview);
                self.engine.note_webview_created(now);
            }
            Err(err) => {
                log(&err);
                let fx = self.engine.webview_failed(now, &err);
                emit_all(&fx.emit);
            }
        }
        let (_, primary_height) = collect_screens(self.mtm);
        let ctx = self.phase_context(Instant::now(), primary_height);
        let effects = self.machine.webview_rebuilt(&ctx);
        self.apply_effects(effects, now);
    }

    /// Starts a cursor-tracked drag on the fixed expanded canvas (card already
    /// hidden visually, zero resize). Moves origin only until release.
    fn start_drag(&mut self) {
        self.native_hover.reset();
        if self.drag.is_some() {
            return;
        }
        let mouse = NSEvent::mouseLocation();
        let frame = self.panel.frame();
        let start_origin = (frame.origin.x, frame.origin.y);
        let started_at = Instant::now();
        self.drag = Some(MacDragState {
            start_mouse: (mouse.x, mouse.y),
            start_origin,
            current_origin: start_origin,
            started_at,
            saw_button_down: NSEvent::pressedMouseButtons() & 1 != 0,
        });
        self.drag_scheduler.start(started_at);
    }

    fn drag_tick(&mut self, now: f64) {
        let pressed = NSEvent::pressedMouseButtons() & 1 != 0;
        if pressed {
            if let Some(state) = self.drag.as_mut() {
                state.saw_button_down = true;
            }
        }
        let Some(drag) = self.drag else {
            return;
        };
        let elapsed_ms = drag.started_at.elapsed().as_secs_f64() * 1000.0;
        if drag_should_finish_with_button_latch(elapsed_ms, pressed, drag.saw_button_down) {
            self.finish_drag(now);
            return;
        }
        let mouse = NSEvent::mouseLocation();
        let origin = drag_origin(drag.start_origin, drag.start_mouse, (mouse.x, mouse.y));
        if origin != drag.current_origin {
            // Pure origin move: no resize and no forced synchronous display,
            // so AppKit/WKWebView are not asked to relayout/repaint per frame.
            self.panel.setFrameOrigin(NSPoint::new(origin.0, origin.1));
            if let Some(state) = self.drag.as_mut() {
                state.current_origin = origin;
            }
        }
    }

    /// Runs the scheduled drag tick only when the fixed cadence is due. The
    /// deadline is owned by `drag_scheduler` and advances only after a tick
    /// actually executes, so WaitCancelled/Cocoa events cannot reset it.
    fn run_drag_tick_if_due(&mut self, at: Instant) {
        if self.drag.is_none() {
            self.drag_scheduler.stop();
            return;
        }
        if !self.drag_scheduler.is_due(at) {
            return;
        }
        self.drag_tick(now_ms());
        if self.drag.is_some() {
            self.drag_scheduler.advance_after_tick(Instant::now());
        } else {
            self.drag_scheduler.stop();
        }
    }

    fn next_control_flow(&mut self) -> ControlFlow {
        if self.drag.is_none() {
            self.drag_scheduler.stop();
        }
        let mut next = match (
            self.drag_scheduler.next_deadline(),
            self.machine.next_deadline(),
        ) {
            (Some(drag), Some(animation)) => Some(drag.min(animation)),
            (Some(drag), None) => Some(drag),
            (None, Some(animation)) => Some(animation),
            (None, None) => None,
        };
        if let Some(pending) = &self.pending_frame {
            next = Some(match next {
                Some(d) => d.min(pending.deadline),
                None => pending.deadline,
            });
        }
        match next {
            Some(deadline) => ControlFlow::WaitUntil(deadline),
            None => ControlFlow::Wait,
        }
    }

    fn finish_drag(&mut self, now: f64) {
        if self.drag.take().is_none() {
            return;
        }
        self.drag_scheduler.stop();
        let (screens, primary_height) = collect_screens(self.mtm);
        let win_rect = self.points_rect(primary_height);
        // The panel frame is the fixed expanded canvas; measure the visible
        // capsule's screen rect from its fixed local slot inside that canvas
        // and reconstruct the collapsed-pads rect `settle_free_drag` expects.
        // `capsule_local` is the applied (committed) slot: any pending layout
        // is only applied together with its frame, so it matches the dragged
        // window frame here.
        let cap_left = f64::from(win_rect.x) + self.capsule_local.x;
        let cap_top = f64::from(win_rect.y) + self.capsule_local.y;
        let cap_cx = cap_left + self.capsule_local.width / 2.0;
        let cap_cy = cap_top + self.capsule_local.height / 2.0;
        let work = work_area_for_point(&screens, primary_height, cap_cx, cap_cy);
        let current_edge = self.engine.state.config.dock_edge;
        let item_count = self.engine.state.item_count();
        // Smart free-drag settle: top/bottom zone becomes horizontal, the
        // screen half picks left/right, and the released anchor is preserved
        // (no snap back to centre) inside the owning screen work area.
        let current_pads = self.engine.effective_edge_pads();
        let release = plan_drag_release(
            &win_rect,
            self.capsule_local,
            current_pads,
            work,
            current_edge,
            item_count,
            self.engine.state.config.scale,
        );
        let edge = release.edge;
        let position = release.position;
        self.engine.state.set_dock_edge(edge);
        self.engine.state.set_position(Some(position));
        self.engine.state.expanded = false;
        self.last_rect = Some(self.points_rect(primary_height));
        let ctx = self.phase_context(Instant::now(), primary_height);
        let effects = self.machine.drag_finished(&ctx);
        self.apply_effects(effects, now);
        emit_message(&HelperMessage::DockMoved {
            edge,
            x: Some(position.x),
            y: Some(position.y),
        });
        self.sync_window(now);
        self.webview_pointer_pressed = false;
        if self.shown {
            // Reset the click-outside tracker after a drag release so a held
            // button is not mistaken for a fresh outside press.
            // `cursor_inside_panel` uses the committed (dragged) frame +
            // applied old slot while the new frame is deferred, so this hit
            // test is always in one coordinate space.
            self.native_hover
                .note_drag_finished(self.cursor_inside_panel());
        } else {
            self.native_hover.reset();
        }
    }

    fn handle_event(&mut self, event: UserEvent, now: f64, host: &PanelHost) {
        match event {
            UserEvent::Worker(message) => {
                let fx = self.engine.apply_worker(message, now);
                emit_all(&fx.emit);
                if fx.exit {
                    exit_now();
                }
                self.sync_window(now);
            }
            UserEvent::StdinEof => exit_now(),
            UserEvent::Ipc(raw) => {
                match parse_ipc(&raw) {
                    IpcCommand::FrameApplied { token } => {
                        if self
                            .pending_frame
                            .as_ref()
                            .is_some_and(|p| p.token == token)
                        {
                            let (_, primary_height) = collect_screens(self.mtm);
                            let desired_rect = self.compute_expanded_placement(primary_height).rect;
                            let decision = decide_frame_applied(
                                self.pending_frame.as_ref().map(|p| (p.token, p.rect)),
                                token,
                                desired_rect,
                            );
                            match decision {
                                PendingCommit::Commit => {
                                    if let Some(pending) = self.pending_frame.take() {
                                        self.commit_pending_frame(pending, now);
                                    }
                                }
                                PendingCommit::DropStale => {
                                    // The desired layout moved on; drop the
                                    // stale frame and let the sync at the end
                                    // of this IPC batch schedule the current one.
                                    self.pending_frame = None;
                                }
                                PendingCommit::Idle => {}
                            }
                        }
                    }
                    IpcCommand::ReducedMotion { reduced } => {
                        self.machine.set_reduced_motion(reduced, Instant::now());
                        self.run_animation_if_due(now);
                    }
                    IpcCommand::Hover {
                        hovered: false,
                        manual: true,
                    } => {
                        if self.shown && self.machine.phase() != IslandPhase::Collapsing {
                            let inside = self.cursor_inside_panel();
                            self.native_hover.note_manual_collapse(inside);
                        } else {
                            self.native_hover.reset();
                        }
                    }
                    IpcCommand::Hover {
                        hovered: false,
                        manual: false,
                    } => {
                        if self.shown {
                            // A plain DOM mouseleave must not leave a stale
                            // suppression behind for a later hover.
                            self.native_hover.note_manual_collapse(false);
                        } else {
                            self.native_hover.reset();
                        }
                    }
                    IpcCommand::Hover { hovered: true, .. } => {
                        if self.shown {
                            self.native_hover.note_external_expand();
                        } else {
                            self.native_hover.reset();
                        }
                    }
                    _ => {}
                }
                let fx = self.engine.handle_ipc(&raw, now);
                emit_all(&fx.emit);
                if let Some(pressed) = fx.pointer_press {
                    self.webview_pointer_pressed = pressed;
                }
                if fx.page_ready {
                    // Ready cleared dedup/avatar caches and set webview_ready:
                    // force-push applyState + avatars and restart Showing.
                    let (_, primary_height) = collect_screens(self.mtm);
                    let ctx = self.phase_context(Instant::now(), primary_height);
                    let effects = self.machine.page_ready(&ctx);
                    self.apply_effects(effects, now);
                }
                if fx.drag_start {
                    // Hide card visually in place (no resize) before StartDrag
                    // captures frame.origin; drag moves origin only.
                    let (_, primary_height) = collect_screens(self.mtm);
                    let ctx = self.phase_context(Instant::now(), primary_height);
                    let effects = self.machine.drag_start(&ctx);
                    self.apply_effects(effects, now);
                }
                if fx.drag_end && self.drag.is_some() {
                    let pressed = NSEvent::pressedMouseButtons() & 1 != 0;
                    if pressed {
                        // Ignore a spurious drag_end (e.g. pointercancel) while
                        // the physical button is still held.
                        if let Some(state) = self.drag.as_mut() {
                            state.saw_button_down = true;
                        }
                    } else if drag_end_should_finish(pressed) {
                        self.finish_drag(now);
                    }
                }
                self.sync_window(now);
            }
            UserEvent::PollOrca => {
                let (visible, focused) = query_orca();
                let fx = self.engine.update_orca(visible, focused);
                emit_all(&fx.emit);
                self.sync_window(now);
            }
            UserEvent::Tick => {
                self.run_animation_if_due(now);
                let fx = self.engine.health_tick(now);
                emit_all(&fx.emit);
                if fx.rebuild {
                    self.rebuild_webview(now, host);
                }
                self.sync_window(now);
            }
            UserEvent::HoverPoll => {
                self.handle_hover_poll(now);
            }
            UserEvent::ScreenChanged => {
                self.last_rect = None;
                self.sync_window(now);
            }
            UserEvent::WebViewFailed(message) => {
                log(&message);
                let fx = self.engine.webview_failed(now, &message);
                emit_all(&fx.emit);
                self.sync_window(now);
            }
        }
    }
}

pub fn run() -> ! {
    let mut event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let mtm = MainThreadMarker::new().expect("helper must run on the main thread");

    // Configure tao's delegate before the loop starts: tao otherwise defaults
    // to Regular and re-applies it in applicationDidFinishLaunching, which
    // overrides the NSApplication call below and leaves a generic `exec` icon
    // in the Dock. Accessory + hidden Dock + no forced activation keeps the
    // helper out of the Dock and Cmd+Tab and stops it stealing focus.
    event_loop.set_activation_policy(ActivationPolicy::Accessory);
    event_loop.set_dock_visibility(false);
    event_loop.set_activate_ignoring_other_apps(false);

    // Accessory app: no Dock icon, no menu bar, never activated.
    let ns_app = NSApplication::sharedApplication(mtm);
    let _ = ns_app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);

    // Worker stdin reader.
    {
        let stdin_proxy = proxy.clone();
        thread::spawn(move || {
            let stdin = io::stdin();
            let result =
                read_bounded_lines(
                    stdin.lock(),
                    MAX_LINE_BYTES,
                    |line| match decode_worker_line(line) {
                        Ok(message) => {
                            let _ = stdin_proxy.send_event(UserEvent::Worker(message));
                        }
                        Err(err) => {
                            if err != crate::protocol::DecodeError::Empty {
                                log(&format!("dropped worker line: {}", err.reason()));
                            }
                        }
                    },
                );
            if let Err(err) = result {
                log(&format!("stdin read failed: {err}"));
            }
            let _ = stdin_proxy.send_event(UserEvent::StdinEof);
        });
    }
    {
        let poll_proxy = proxy.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(700));
            if poll_proxy.send_event(UserEvent::PollOrca).is_err() {
                break;
            }
        });
    }
    {
        let tick_proxy = proxy.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(200));
            if tick_proxy.send_event(UserEvent::Tick).is_err() {
                break;
            }
        });
    }
    let hover_polling_active = Arc::new(AtomicBool::new(false));
    {
        // DOM mouseenter/pointerenter and WindowServer hover delivery are
        // unreliable for an inactive panel with dynamic `ignoresMouseEvents`.
        // Sample globally every 20ms while visible (~1 frame at 60Hz) so hover
        // and click-through flip promptly, and back off to 250ms when hidden.
        let hover_proxy = proxy.clone();
        let active_flag = Arc::clone(&hover_polling_active);
        thread::spawn(move || loop {
            let interval_ms = if active_flag.load(Ordering::Relaxed) {
                20
            } else {
                250
            };
            thread::sleep(Duration::from_millis(interval_ms));
            if hover_proxy.send_event(UserEvent::HoverPoll).is_err() {
                break;
            }
        });
    }

    // Create the non-activating floating panel.
    let initial_rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(72.0, 76.0));
    let style = NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel;
    let panel: Retained<IslandPanel> = {
        let alloc = IslandPanel::alloc(mtm).set_ivars(());
        unsafe {
            msg_send![
                super(alloc),
                initWithContentRect: initial_rect,
                styleMask: style,
                backing: NSBackingStoreType::Buffered,
                defer: false
            ]
        }
    };
    panel.setFloatingPanel(true);
    panel.setBecomesKeyOnlyIfNeeded(true);
    panel.setHidesOnDeactivate(false);
    unsafe {
        panel.setReleasedWhenClosed(false);
    }
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setHasShadow(false);
    panel.setLevel(NSFloatingWindowLevel);
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    panel.setAcceptsMouseMovedEvents(true);
    panel.setIgnoresMouseEvents(true);

    let content: Retained<IslandHitView> = {
        let alloc = IslandHitView::alloc(mtm).set_ivars(IslandHitViewIvars {
            regions: Cell::new(HitRegions::default()),
        });
        let view: Retained<IslandHitView> =
            unsafe { msg_send![super(alloc), initWithFrame: initial_rect] };
        view.setAutoresizingMask(
            NSAutoresizingMaskOptions::ViewWidthSizable
                | NSAutoresizingMaskOptions::ViewHeightSizable,
        );
        view
    };
    panel.setContentView(Some(&content));
    panel.orderOut(None);

    let view_ptr = NonNull::new(Retained::as_ptr(&content) as *mut c_void)
        .expect("content view pointer must be non-null");
    let host = PanelHost { view: view_ptr };

    // NSWorkspace notifications wake the event loop for immediate visibility
    // updates; the 700ms poller remains as a fallback.
    let workspace = NSWorkspace::sharedWorkspace();
    let center = workspace.notificationCenter();
    let mut blocks: Vec<RcBlock<dyn Fn(NonNull<NSNotification>)>> = Vec::new();
    let mut tokens: Vec<Retained<ProtocolObject<dyn NSObjectProtocol>>> = Vec::new();
    let notification_names = unsafe {
        [
            NSWorkspaceDidActivateApplicationNotification,
            NSWorkspaceDidHideApplicationNotification,
            NSWorkspaceDidUnhideApplicationNotification,
            NSWorkspaceActiveSpaceDidChangeNotification,
        ]
    };
    for name in notification_names {
        let notify_proxy = proxy.clone();
        let block: RcBlock<dyn Fn(NonNull<NSNotification>)> =
            RcBlock::new(move |_note: NonNull<NSNotification>| {
                let _ = notify_proxy.send_event(UserEvent::PollOrca);
            });
        let token = unsafe {
            center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block)
        };
        blocks.push(block);
        tokens.push(token);
    }
    {
        // Display attach/detach, resolution and arrangement changes invalidate
        // the cached panel frame; relayout against the new screen parameters.
        let screen_center = NSNotificationCenter::defaultCenter();
        let screen_proxy = proxy.clone();
        let block: RcBlock<dyn Fn(NonNull<NSNotification>)> =
            RcBlock::new(move |_note: NonNull<NSNotification>| {
                let _ = screen_proxy.send_event(UserEvent::ScreenChanged);
            });
        let token = unsafe {
            screen_center.addObserverForName_object_queue_usingBlock(
                Some(NSApplicationDidChangeScreenParametersNotification),
                None,
                None,
                &block,
            )
        };
        blocks.push(block);
        tokens.push(token);
    }

    let mut engine = Engine::new();
    let webview_result = build_webview(&host, proxy.clone());
    emit_message(&HelperMessage::ready(platform_name()));
    let now = now_ms();
    let mut webview = match webview_result {
        Ok(webview) => {
            engine.note_webview_created(now);
            Some(webview)
        }
        Err(err) => {
            log(&err);
            let fx = engine.webview_failed(now, &err);
            emit_all(&fx.emit);
            None
        }
    };

    // Initial size so the child webview starts at the right bounds.
    if let Some(wv) = &webview {
        let _ = wv.set_bounds(wry::Rect {
            position: wry::dpi::LogicalPosition::new(0.0, 0.0).into(),
            size: wry::dpi::LogicalSize::new(72.0, 76.0).into(),
        });
    }
    let _ = &mut webview;

    let mut app = MacApp {
        engine,
        panel,
        webview,
        proxy: proxy.clone(),
        mtm,
        shown: false,
        last_rect: None,
        drag: None,
        drag_scheduler: DragTickScheduler::new(),
        native_hover: NativeHoverTracker::new(),
        webview_pointer_pressed: false,
        machine: IslandPhaseMachine::new(),
        last_slot_css: None,
        pending_frame: None,
        next_frame_token: 1,
        capsule_local: VisualRect::default(),
        card_local: VisualRect::default(),
        content,
        hover_polling_active,
        _blocks: blocks,
        _tokens: tokens,
        _proxy_keepalive: proxy.clone(),
    };

    if std::env::var("AGENT_ISLAND_PREVIEW").ok().as_deref() == Some("1") {
        app.engine.state.config.visible = true;
        app.engine.state.config.visibility = crate::protocol::VisibilityMode::Always;
        let _ = app.engine.state.update_orca(false, false);
    }

    {
        let (visible, focused) = query_orca();
        let fx = app.engine.update_orca(visible, focused);
        emit_all(&fx.emit);
        app.sync_window(now_ms());
    }

    event_loop.run(move |event, _elwt, control_flow| {
        match event {
            Event::NewEvents(StartCause::Init) => {
                // Re-assert Accessory after tao's delegate has run
                // applicationDidFinishLaunching, so the helper cannot end up
                // back in the Dock or Cmd+Tab switcher.
                let ns_app = NSApplication::sharedApplication(app.mtm);
                let _ = ns_app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
            }
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                app.run_drag_tick_if_due(Instant::now());
                app.run_animation_if_due(now_ms());
            }
            Event::MainEventsCleared => {
                // NSApp/pointer wakeups can arrive between timer slots; run a
                // due tick here too, without blocking stdin/IPC or heartbeats
                // and without moving the fixed deadline.
                app.run_drag_tick_if_due(Instant::now());
                app.run_animation_if_due(now_ms());
            }
            Event::UserEvent(user_event) => {
                let now = now_ms();
                app.handle_event(user_event, now, &host);
            }
            _ => {}
        }
        // Wait until the scheduler's own fixed deadline (never `now + 16ms`),
        // so WaitCancelled storms cannot starve drag ticks.
        *control_flow = app.next_control_flow();
    });
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use crate::island_phase::VisualRect;

    fn rect(x: f64, y: f64, w: f64, h: f64) -> NSRect {
        NSRect::new(NSPoint::new(x, y), NSSize::new(w, h))
    }

    fn objc_hit_test(view: &NSView, point: NSPoint) -> Option<Retained<NSView>> {
        unsafe { msg_send![view, hitTest: point] }
    }

    #[test]
    fn island_panel_override_allows_fixed_canvas_above_visible_frame() {
        use objc2::ClassType;

        // A 0.75-scale four-item capsule sits 181 points below the top of the
        // fixed canvas. Moving its top to the visible-frame top therefore
        // requires the canvas top to be 181 points above that visible boundary.
        let desired = NSRect::new(NSPoint::new(298.0, 722.0), NSSize::new(453.0, 514.0));
        assert_eq!(1080.0 - (desired.origin.y + desired.size.height), -156.0);
        let constrained = allow_fixed_canvas_beyond_visible_frame(desired);
        assert_eq!(constrained.origin.x, desired.origin.x);
        assert_eq!(constrained.origin.y, desired.origin.y);
        assert_eq!(constrained.size.width, desired.size.width);
        assert_eq!(constrained.size.height, desired.size.height);

        // Ensure the Objective-C class actually overrides AppKit's default
        // constrainFrameRect:toScreen: implementation, so a visible panel does
        // not clamp the extended drag frame back to the visible screen.
        let selector = objc2::sel!(constrainFrameRect:toScreen:);
        let custom = IslandPanel::class()
            .instance_method(selector)
            .expect("IslandPanel must implement constrainFrameRect:toScreen:")
            .implementation() as usize;
        let default = NSPanel::class()
            .instance_method(selector)
            .expect("NSPanel must inherit constrainFrameRect:toScreen:")
            .implementation() as usize;
        assert_ne!(custom, default);
    }

    fn same_view(a: &Option<Retained<NSView>>, b: &NSView) -> bool {
        a.as_ref().is_some_and(|got| std::ptr::eq(&**got, b))
    }

    #[test]
    fn mac_appkit_frame_conversion_matches_release_hit_test_coordinates() {
        use crate::island_phase::{SHOW_DELAY_MS, SHOW_MS};
        use crate::layout::CardSide;
        use crate::protocol::DockEdge;

        let primary_height = 1080.0_f64;
        let work = WorkArea::new(0.0, 0.0, 1920.0, 1080.0);
        let old_placement = place_fixed_canvas(DockEdge::Right, 5, work, 1.0, 0.8, None);
        let old_layout = LayoutState::from_placement(&old_placement, DockEdge::Right, 0.8);

        // Drag the committed right-docked canvas so its applied capsule slot
        // lands at (300, 400): this flips card_side Left -> Right (~292px).
        let dx = 300.0 - (f64::from(old_placement.rect.x) + old_layout.capsule_local.x);
        let dy = 400.0 - (f64::from(old_placement.rect.y) + old_layout.capsule_local.y);
        let dragged = PixelRect {
            x: old_placement.rect.x + dx.round() as i32,
            y: old_placement.rect.y + dy.round() as i32,
            width: old_placement.rect.width,
            height: old_placement.rect.height,
        };

        // `MacApp::set_frame_rect` writes this Cocoa (bottom-left) NSRect...
        let cocoa = NSRect::new(
            NSPoint::new(
                f64::from(dragged.x),
                primary_height - (f64::from(dragged.y) + f64::from(dragged.height)),
            ),
            NSSize::new(f64::from(dragged.width), f64::from(dragged.height)),
        );
        // ...and `MacApp::points_rect` reads the panel frame back in top-left space.
        let roundtrip = PixelRect {
            x: cocoa.origin.x.round() as i32,
            y: (primary_height - (cocoa.origin.y + cocoa.size.height)).round() as i32,
            width: cocoa.size.width.round().max(1.0) as u32,
            height: cocoa.size.height.round().max(1.0) as u32,
        };
        assert_eq!(roundtrip, dragged);

        let release = plan_drag_release(
            &roundtrip,
            old_layout.capsule_local,
            old_placement.pads,
            work,
            DockEdge::Right,
            5,
            0.8,
        );
        assert_eq!(release.edge, DockEdge::Left);
        assert_eq!(release.placement.card_side, CardSide::Right);

        let t0 = Instant::now();
        let mut machine = IslandPhaseMachine::new();
        let mut ctx = PhaseContext {
            now: t0,
            should_show: true,
            target_expanded: false,
            webview_ready: true,
            panel_shown: false,
            committed_rect: None,
            expanded: release.placement,
        };
        machine.page_ready(&ctx);
        ctx.panel_shown = true;
        ctx.committed_rect = Some(release.placement.rect);
        ctx.now = t0 + Duration::from_millis(SHOW_DELAY_MS);
        machine.tick(&ctx);
        ctx.now = t0 + Duration::from_millis(SHOW_DELAY_MS + SHOW_MS);
        machine.tick(&ctx);
        assert_eq!(machine.phase(), IslandPhase::CollapsedStable);

        // AppKit global cursor at the released capsule centre (bottom-left origin).
        let cap_cx = 300.0 + old_layout.capsule_local.width / 2.0;
        let cap_cy_top = 400.0 + old_layout.capsule_local.height / 2.0;
        let mouse = NSPoint::new(cap_cx, primary_height - cap_cy_top);
        let local = cursor_local_point(&roundtrip, primary_height, (mouse.x, mouse.y));
        assert!(old_layout.capsule_local.contains(local.0, local.1));

        // During the deferred frame commit the applied (old) frame + old slots
        // hit-test true and keep receives-mouse events.
        let inside_before = cursor_in_hit_regions(
            &machine,
            &roundtrip,
            primary_height,
            old_layout.capsule_local,
            old_layout.card_local,
            (mouse.x, mouse.y),
        );
        assert!(inside_before);
        assert!(!panel_ignores_mouse(
            machine.phase(),
            false,
            machine.is_ignoring_mouse(),
            inside_before
        ));
        // Mixing the old frame with the pending layout's slots would miss.
        let mismatched = cursor_in_hit_regions(
            &machine,
            &roundtrip,
            primary_height,
            release.layout.capsule_local,
            release.layout.card_local,
            (mouse.x, mouse.y),
        );
        assert!(!mismatched);
        // After the atomic commit the new frame + new slots hit-test true.
        let inside_after = cursor_in_hit_regions(
            &machine,
            &release.layout.rect,
            primary_height,
            release.layout.capsule_local,
            release.layout.card_local,
            (mouse.x, mouse.y),
        );
        assert!(inside_after);
        assert!(!set_slots_script(&release.layout.slot_css).is_empty());
    }

    // SAFETY note for tests below: MainThreadMarker::new_unchecked explicitly
    // permits off-main use when the specific APIs are safe in that case. These
    // tests create detached offscreen NSViews (no NSWindow, no screen attach, no
    // app activation, no event loop), only adding subviews and running frame/
    // bounds conversion plus hitTest:, which AppKit executes in-process without
    // main-thread window-server access. Markers never leave the test thread.
    #[test]
    fn island_hit_view_hit_test_uses_superview_coords_with_nonzero_origin() {
        let mtm =
            MainThreadMarker::new().unwrap_or_else(|| unsafe { MainThreadMarker::new_unchecked() });
        let holder = NSView::initWithFrame(NSView::alloc(mtm), rect(50.0, 60.0, 600.0, 500.0));
        let view: Retained<IslandHitView> = {
            let alloc = IslandHitView::alloc(mtm).set_ivars(IslandHitViewIvars {
                regions: Cell::new(HitRegions::default()),
            });
            unsafe { msg_send![super(alloc), initWithFrame: rect(17.0, 29.0, 420.0, 380.0)] }
        };
        assert!(!view.isFlipped());
        assert_eq!(view.frame().origin.x, 17.0);
        assert_eq!(view.frame().origin.y, 29.0);
        holder.addSubview(&view);

        let child = NSView::initWithFrame(NSView::alloc(mtm), rect(0.0, 0.0, 420.0, 380.0));
        view.addSubview(&child);

        let capsule = VisualRect {
            x: 350.0,
            y: 40.0,
            width: 60.0,
            height: 240.0,
        };
        let card = VisualRect {
            x: 20.0,
            y: 20.0,
            width: 320.0,
            height: 326.0,
        };
        view.ivars().regions.set(HitRegions {
            capsule: Some(capsule),
            card: Some(card),
        });

        // Top-left visual (tx, ty) -> local bottom-left (tx, 380 - ty) -> superview (tx + 17, 409 - ty).
        let in_super = |tx: f64, ty: f64| NSPoint::new(tx + 17.0, 409.0 - ty);
        // holder.superview == nil: holder hitTest: takes window base coords (holder origin is (50, 60)).
        let in_window = |tx: f64, ty: f64| NSPoint::new(tx + 67.0, 469.0 - ty);

        let cap_super = in_super(380.0, 120.0);
        let card_super = in_super(180.0, 150.0);

        assert!(
            same_view(&objc_hit_test(&view, cap_super), &child),
            "capsule visual rect hit forwards to child view"
        );
        assert!(
            same_view(&objc_hit_test(&view, card_super), &child),
            "interactive card visual rect hit forwards to child view"
        );
        // Discriminating edge points: omitting convertPoint_fromView shifts
        // y_from_top by -29 (and x by -17) and fails both of these assertions.
        assert!(
            same_view(&objc_hit_test(&view, in_super(180.0, 30.0)), &child),
            "card top interior (tx=180, ty=30) hits card, not padding above card"
        );
        assert!(
            objc_hit_test(&view, in_super(200.0, 355.0)).is_none(),
            "just below card bottom (ty=355) is transparent padding, not card interior"
        );
        assert!(
            objc_hit_test(&view, in_super(345.0, 150.0)).is_none(),
            "gap between card and capsule returns nil"
        );
        assert!(
            objc_hit_test(&view, in_super(5.0, 5.0)).is_none(),
            "top-left transparent padding returns nil"
        );
        assert!(
            objc_hit_test(&view, in_super(200.0, 370.0)).is_none(),
            "bottom transparent padding returns nil"
        );
        assert!(
            objc_hit_test(&view, NSPoint::new(5.0, 5.0)).is_none(),
            "superview point outside view frame returns nil"
        );

        view.ivars().regions.set(HitRegions {
            capsule: Some(capsule),
            card: None,
        });
        assert!(
            objc_hit_test(&view, card_super).is_none(),
            "non-interactive card region returns nil"
        );
        assert!(same_view(&objc_hit_test(&view, cap_super), &child));

        view.ivars().regions.set(HitRegions {
            capsule: Some(capsule),
            card: Some(card),
        });
        assert!(
            same_view(&objc_hit_test(&holder, in_window(380.0, 120.0)), &child),
            "real AppKit parent hitTest: dispatch routes capsule hit to child"
        );
        assert!(
            same_view(&objc_hit_test(&holder, in_window(180.0, 150.0)), &child),
            "real AppKit parent hitTest: dispatch routes card hit to child"
        );
        let via_parent_gap = objc_hit_test(&holder, in_window(345.0, 150.0));
        assert!(
            !same_view(&via_parent_gap, &view) && !same_view(&via_parent_gap, &child),
            "AppKit parent hitTest: does not deliver transparent gap clicks to content or child"
        );
        assert!(
            objc_hit_test(&holder, NSPoint::new(10.0, 10.0)).is_none(),
            "point outside window frame returns nil"
        );
    }

    #[test]
    fn island_hit_view_hit_test_without_superview_uses_window_coords() {
        let mtm =
            MainThreadMarker::new().unwrap_or_else(|| unsafe { MainThreadMarker::new_unchecked() });
        let view: Retained<IslandHitView> = {
            let alloc = IslandHitView::alloc(mtm).set_ivars(IslandHitViewIvars {
                regions: Cell::new(HitRegions {
                    capsule: Some(VisualRect {
                        x: 350.0,
                        y: 40.0,
                        width: 60.0,
                        height: 240.0,
                    }),
                    card: None,
                }),
            });
            unsafe { msg_send![super(alloc), initWithFrame: rect(17.0, 29.0, 420.0, 380.0)] }
        };
        assert!(unsafe { view.superview() }.is_none());
        let child = NSView::initWithFrame(NSView::alloc(mtm), rect(0.0, 0.0, 420.0, 380.0));
        view.addSubview(&child);

        let in_window = |tx: f64, ty: f64| NSPoint::new(tx + 17.0, 409.0 - ty);
        assert!(same_view(
            &objc_hit_test(&view, in_window(380.0, 120.0)),
            &child
        ));
        assert!(objc_hit_test(&view, in_window(345.0, 120.0)).is_none());
        assert!(objc_hit_test(&view, NSPoint::new(10.0, 10.0)).is_none());
    }
}
