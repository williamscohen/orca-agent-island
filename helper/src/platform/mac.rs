//! macOS backend: a non-activating floating `NSPanel` hosting a transparent
//! WKWebView child. Orca state is tracked from NSWorkspace notifications plus
//! a fallback poller. The panel is shown with `orderFrontRegardless` and never
//! activates the helper application.

use std::ffi::c_void;
use std::io::{self, Write};
use std::ptr::NonNull;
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
use objc2::{MainThreadMarker, MainThreadOnly};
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
use crate::layout::{place_detailed, settle_free_drag, PixelRect, WorkArea};
use crate::native_hover::{point_inside_bounds, NativeHoverTracker, RectBounds};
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

/// Whether our panel is the frontmost window at `mouse` (AppKit screen
/// coordinates). Used to avoid hover-expanding "through" Spotlight, Control
/// Center or other floating overlays that cover the collapsed capsule.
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

struct MacApp {
    engine: Engine,
    panel: Retained<NSPanel>,
    webview: Option<WebView>,
    proxy: EventLoopProxy<UserEvent>,
    mtm: MainThreadMarker,
    shown: bool,
    last_rect: Option<PixelRect>,
    drag: Option<MacDragState>,
    drag_scheduler: DragTickScheduler,
    native_hover: NativeHoverTracker,
    webview_pointer_pressed: bool,
    _content: Retained<NSView>,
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

    fn sync_window(&mut self, now: f64) {
        if self.drag.is_some() {
            // A cursor-tracked drag owns the panel position until it finishes;
            // syncing layout here would snap the island back mid-drag.
            return;
        }
        let should_show = self.engine.state.should_show();
        if should_show {
            let (screens, primary_height) = collect_screens(self.mtm);
            let position = self.engine.state.config.position;
            // Free placement selects the owning monitor by anchor point; a
            // saved coordinate on a removed display falls back to the primary
            // (nearest valid) screen and is clamped below by layout.
            let (px, py) = match position {
                Some(pos) => (pos.x, pos.y),
                None => {
                    let current = self.points_rect(primary_height);
                    current.center()
                }
            };
            let work = work_area_for_point(&screens, primary_height, px, py);
            let edge = self.engine.state.config.dock_edge;
            let expanded = self.engine.state.expanded;
            let items = self.engine.state.item_count();
            let ui_scale = self.engine.state.config.scale;
            let placement = place_detailed(edge, expanded, items, work, 1.0, ui_scale, position);
            self.engine.set_card_side(placement.card_side);
            self.engine.set_edge_pads(placement.pads);
            self.engine
                .set_capsule_offsets(placement.capsule_offset_x, placement.capsule_offset_y);
            let rect = placement.rect;
            let changed = self.last_rect != Some(rect) || !self.shown;
            if changed {
                let cocoa_y = primary_height - (rect.y as f64 + rect.height as f64);
                let frame = NSRect::new(
                    NSPoint::new(rect.x as f64, cocoa_y),
                    NSSize::new(rect.width as f64, rect.height as f64),
                );
                self.panel.setFrame_display(frame, true);
                if let Some(webview) = &self.webview {
                    let _ = webview.set_bounds(wry::Rect {
                        position: wry::dpi::LogicalPosition::new(0.0, 0.0).into(),
                        size: wry::dpi::LogicalSize::new(rect.width as f64, rect.height as f64)
                            .into(),
                    });
                }
                if !self.shown {
                    // Shows without activating the helper app or stealing focus.
                    self.panel.orderFrontRegardless();
                }
                self.last_rect = Some(rect);
            }
            self.shown = true;
            if self.engine.webview_ready {
                if let Some(webview) = &self.webview {
                    if let Some(script) = self.engine.ui_script(now) {
                        let _ = webview.evaluate_script(&script);
                    }
                    for script in self.engine.take_avatar_scripts() {
                        let _ = webview.evaluate_script(&script);
                    }
                }
            }
        } else {
            self.native_hover.reset();
            self.webview_pointer_pressed = false;
            if self.shown {
                self.panel.orderOut(None);
                self.shown = false;
            }
            self.last_rect = None;
        }
    }

    fn cursor_inside_panel(&self) -> bool {
        let mouse = NSEvent::mouseLocation();
        let frame = self.panel.frame();
        point_inside_bounds(
            mouse.x,
            mouse.y,
            RectBounds {
                x: frame.origin.x,
                y: frame.origin.y,
                width: frame.size.width,
                height: frame.size.height,
            },
        )
    }

    /// Samples the global cursor on the 50ms hover timer and expands/collapses
    /// the island through the pure state machine. Dragging and hidden panels
    /// always clear the tracker first.
    fn handle_hover_poll(&mut self, now: f64) {
        if !self.shown || self.drag.is_some() {
            self.native_hover.reset();
            return;
        }
        let mouse = NSEvent::mouseLocation();
        let frame = self.panel.frame();
        let inside_frame = point_inside_bounds(
            mouse.x,
            mouse.y,
            RectBounds {
                x: frame.origin.x,
                y: frame.origin.y,
                width: frame.size.width,
                height: frame.size.height,
            },
        );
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
                self.last_rect = None;
                self.sync_window(now);
            }
        }
    }

    fn rebuild_webview(&mut self, now: f64, host: &PanelHost) {
        self.webview_pointer_pressed = false;
        self.webview = None;
        match build_webview(host, self.proxy.clone()) {
            Ok(webview) => {
                self.webview = Some(webview);
                self.engine.note_webview_created(now);
                self.last_rect = None;
            }
            Err(err) => {
                log(&err);
                let fx = self.engine.webview_failed(now, &err);
                emit_all(&fx.emit);
            }
        }
    }

    /// Starts a cursor-tracked drag without blocking the event loop. Mouse
    /// state is polled from the shared fixed 8ms cadence so worker messages,
    /// webview heartbeats and rebuild ticks keep flowing during a long drag
    /// (matching the Windows backend).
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
        match self.drag_scheduler.next_deadline() {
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
        let rect = self.points_rect(primary_height);
        let (cx, cy) = rect.center();
        let work = work_area_for_point(&screens, primary_height, cx, cy);
        let current_edge = self.engine.state.config.dock_edge;
        let item_count = self
            .engine
            .state
            .snapshot
            .as_ref()
            .map(|snapshot| snapshot.items.len())
            .unwrap_or(0);
        // Smart free-drag settle: top/bottom zone becomes horizontal, the
        // screen half picks left/right, and the released anchor is preserved
        // (no snap back to centre) inside the owning screen work area.
        let current_pads = self.engine.effective_edge_pads();
        let (edge, position) = settle_free_drag(
            rect,
            work,
            1.0,
            current_edge,
            item_count,
            self.engine.state.config.scale,
            current_pads,
        );
        self.engine.state.set_dock_edge(edge);
        self.engine.state.set_position(Some(position));
        self.engine.state.expanded = false;
        self.last_rect = None;
        emit_message(&HelperMessage::DockMoved {
            edge,
            x: Some(position.x),
            y: Some(position.y),
        });
        self.sync_window(now);
        self.webview_pointer_pressed = false;
        if self.shown {
            // The pointer is usually still over the collapsed capsule right
            // after releasing a drag; keep hover expansion suppressed until
            // it leaves and re-enters the frame.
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
                    IpcCommand::Hover {
                        hovered: false,
                        manual: true,
                    } => {
                        if self.shown {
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
                let was_expanded = self.engine.state.expanded;
                let fx = self.engine.handle_ipc(&raw, now);
                emit_all(&fx.emit);
                if let Some(pressed) = fx.pointer_press {
                    self.webview_pointer_pressed = pressed;
                }
                if fx.drag_start {
                    if was_expanded {
                        // `handle_ipc` already collapsed `expanded`; apply the
                        // collapsed capsule layout (resize the panel/webview)
                        // before capturing the drag origin, so the capsule
                        // stays anchored under the pointer instead of dragging
                        // a stale expanded frame.
                        self.sync_window(now);
                    }
                    self.start_drag();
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
    {
        // Lightweight native hover sampling: DOM mouseenter/pointerenter do
        // not fire reliably for an inactive floating panel, so the main
        // thread checks the global cursor every 50ms instead.
        let hover_proxy = proxy.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(50));
            if hover_proxy.send_event(UserEvent::HoverPoll).is_err() {
                break;
            }
        });
    }

    // Create the non-activating floating panel.
    let initial_rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(72.0, 76.0));
    let style = NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel;
    let panel: Retained<NSPanel> = NSPanel::initWithContentRect_styleMask_backing_defer(
        NSPanel::alloc(mtm),
        initial_rect,
        style,
        NSBackingStoreType::Buffered,
        false,
    );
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
    panel.setIgnoresMouseEvents(false);

    let content: Retained<NSView> = {
        let view = NSView::initWithFrame(NSView::alloc(mtm), initial_rect);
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
        _content: content,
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
            }
            Event::MainEventsCleared => {
                // NSApp/pointer wakeups can arrive between timer slots; run a
                // due tick here too, without blocking stdin/IPC or heartbeats
                // and without moving the fixed deadline.
                app.run_drag_tick_if_due(Instant::now());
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
