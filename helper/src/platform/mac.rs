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
    NSApplication, NSApplicationActivationPolicy, NSAutoresizingMaskOptions, NSBackingStoreType,
    NSColor, NSEvent, NSFloatingWindowLevel, NSPanel, NSRunningApplication, NSScreen, NSView,
    NSWindowCollectionBehavior, NSWindowStyleMask, NSWorkspace,
    NSWorkspaceDidActivateApplicationNotification, NSWorkspaceDidHideApplicationNotification,
    NSWorkspaceDidUnhideApplicationNotification,
};
use objc2_foundation::{NSNotification, NSPoint, NSRect, NSSize};
use raw_window_handle::{
    AppKitWindowHandle, HandleError, HasWindowHandle, RawWindowHandle, WindowHandle,
};
use tao::event::{Event, StartCause};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use wry::{WebView, WebViewBuilder};

use crate::drag::{drag_origin, drag_should_finish};
use crate::engine::Engine;
use crate::layout::{place_detailed, settle_free_drag, PixelRect, WorkArea};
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

fn point_inside_frame(point: NSPoint, frame: NSRect) -> bool {
    point.x >= frame.origin.x
        && point.x <= frame.origin.x + frame.size.width
        && point.y >= frame.origin.y
        && point.y <= frame.origin.y + frame.size.height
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
    size: (f64, f64),
    started_at: Instant,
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
            if self.shown {
                self.panel.orderOut(None);
                self.shown = false;
            }
            self.last_rect = None;
        }
    }

    /// WebKit does not reliably deliver DOM pointer-enter events while this
    /// nonactivating panel is behind the active application. Use AppKit's
    /// global cursor location as the native hover source so click and hover
    /// have the same hit area without activating the helper.
    fn sync_native_hover(&mut self) {
        if self.drag.is_some() || !self.shown {
            if self.engine.state.expanded {
                self.engine.state.set_expanded(false);
                self.last_rect = None;
            }
            return;
        }
        let inside = point_inside_frame(NSEvent::mouseLocation(), self.panel.frame());
        if self.engine.state.set_expanded(inside) {
            self.last_rect = None;
        }
    }

    fn rebuild_webview(&mut self, now: f64, host: &PanelHost) {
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
    /// state is polled from a ~16ms `ControlFlow::WaitUntil` timer so worker
    /// messages, webview heartbeats and rebuild ticks keep flowing during a
    /// long drag (matching the Windows backend).
    fn start_drag(&mut self) {
        if self.drag.is_some() {
            return;
        }
        let mouse = NSEvent::mouseLocation();
        let frame = self.panel.frame();
        let start_origin = (frame.origin.x, frame.origin.y);
        self.drag = Some(MacDragState {
            start_mouse: (mouse.x, mouse.y),
            start_origin,
            current_origin: start_origin,
            size: (frame.size.width, frame.size.height),
            started_at: Instant::now(),
        });
    }

    fn drag_tick(&mut self, now: f64) {
        let Some(drag) = self.drag else {
            return;
        };
        let pressed = NSEvent::pressedMouseButtons() & 1 != 0;
        let elapsed_ms = drag.started_at.elapsed().as_secs_f64() * 1000.0;
        if drag_should_finish(elapsed_ms, pressed) {
            self.finish_drag(now);
            return;
        }
        let mouse = NSEvent::mouseLocation();
        let origin = drag_origin(drag.start_origin, drag.start_mouse, (mouse.x, mouse.y));
        if origin != drag.current_origin {
            self.panel.setFrame_display(
                NSRect::new(
                    NSPoint::new(origin.0, origin.1),
                    NSSize::new(drag.size.0, drag.size.1),
                ),
                true,
            );
            if let Some(state) = self.drag.as_mut() {
                state.current_origin = origin;
            }
        }
    }

    fn finish_drag(&mut self, now: f64) {
        if self.drag.take().is_none() {
            return;
        }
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
        let (edge, position) = settle_free_drag(
            rect,
            work,
            1.0,
            current_edge,
            item_count,
            self.engine.state.config.scale,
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
                let fx = self.engine.handle_ipc(&raw, now);
                emit_all(&fx.emit);
                if fx.drag_start {
                    self.start_drag();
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
                self.sync_native_hover();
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
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let mtm = MainThreadMarker::new().expect("helper must run on the main thread");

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
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                let now = now_ms();
                app.drag_tick(now);
            }
            Event::UserEvent(user_event) => {
                let now = now_ms();
                app.handle_event(user_event, now, &host);
            }
            _ => {}
        }
        *control_flow = if app.drag.is_some() {
            ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(16))
        } else {
            ControlFlow::Wait
        };
    });
}

#[cfg(test)]
mod tests {
    use super::point_inside_frame;
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    #[test]
    fn cursor_hit_test_accepts_inside_and_edges() {
        let frame = NSRect::new(NSPoint::new(100.0, 200.0), NSSize::new(90.0, 277.0));
        assert!(point_inside_frame(NSPoint::new(145.0, 338.0), frame));
        assert!(point_inside_frame(NSPoint::new(100.0, 200.0), frame));
        assert!(point_inside_frame(NSPoint::new(190.0, 477.0), frame));
    }

    #[test]
    fn cursor_hit_test_rejects_outside_without_coordinate_flip() {
        let frame = NSRect::new(NSPoint::new(100.0, 200.0), NSSize::new(90.0, 277.0));
        assert!(!point_inside_frame(NSPoint::new(99.0, 338.0), frame));
        assert!(!point_inside_frame(NSPoint::new(191.0, 338.0), frame));
        assert!(!point_inside_frame(NSPoint::new(145.0, 199.0), frame));
        assert!(!point_inside_frame(NSPoint::new(145.0, 478.0), frame));
    }
}
