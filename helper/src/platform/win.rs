//! Windows backend: borderless, transparent, non-activating, always-on-top
//! WebView2 window driven by a tao event loop. Orca window state is tracked
//! with event-driven WinEvent hooks plus a fallback poller.

use std::io::{self, Write};
use std::mem::size_of;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tao::dpi::LogicalSize;
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Window, WindowBuilder};
use wry::{WebView, WebViewBuilder};

use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, DefWindowProcW, EnumWindows, GetAncestor, GetCursorPos, GetForegroundWindow,
    GetWindow, GetWindowLongPtrW, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    IsIconic, IsWindowVisible, SetWindowLongPtrW, SetWindowPos, ShowWindow,
    EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART,
    EVENT_SYSTEM_MOVESIZEEND, GA_ROOT, GA_ROOTOWNER, GWLP_WNDPROC, GWL_EXSTYLE, GW_OWNER,
    HWND_TOPMOST, MA_NOACTIVATE, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE,
    SW_SHOWNOACTIVATE, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_MOUSEACTIVATE, WNDPROC,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
};

use crate::drag::{
    drag_end_should_finish, drag_should_finish, drag_window_rect, DragTickScheduler,
};
use crate::engine::{Effects, Engine};
use crate::ipc::{parse_ipc, IpcCommand};
use crate::layout::{place_detailed, settle_free_drag, PixelRect, WorkArea};
use crate::native_hover::{point_inside_bounds, NativeHoverTracker, RectBounds};
use crate::orca::{aggregate_windows_orca, win_is_orca_process_name, WinForeground, WinWindow};
use crate::platform::{platform_name, UserEvent};
use crate::protocol::{
    decode_worker_line, read_bounded_lines, CustomPosition, HelperMessage, MAX_LINE_BYTES,
};
use crate::ui::build_page_html;

static PREV_WNDPROC: AtomicIsize = AtomicIsize::new(0);
static EVENT_PROXY: OnceLock<Mutex<Option<EventLoopProxy<UserEvent>>>> = OnceLock::new();
static HOOKS: OnceLock<Mutex<Vec<usize>>> = OnceLock::new();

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

unsafe extern "system" fn island_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_MOUSEACTIVATE {
        // Never take activation when the user clicks the island.
        return MA_NOACTIVATE as LRESULT;
    }
    let prev = PREV_WNDPROC.load(Ordering::SeqCst);
    if prev != 0 {
        let prev_fn: WNDPROC = std::mem::transmute(prev);
        if prev_fn.is_some() {
            return CallWindowProcW(prev_fn, hwnd, msg, wparam, lparam);
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

unsafe extern "system" fn win_event_proc(
    _hook: HWINEVENTHOOK,
    _event: u32,
    _hwnd: HWND,
    _id_object: i32,
    _id_child: i32,
    _event_thread: u32,
    _event_time: u32,
) {
    if let Some(cell) = EVENT_PROXY.get() {
        if let Ok(guard) = cell.lock() {
            if let Some(proxy) = guard.as_ref() {
                let _ = proxy.send_event(UserEvent::PollOrca);
            }
        }
    }
}

fn process_image_path(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        let ok =
            QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut size);
        CloseHandle(handle);
        if ok == 0 || size == 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..size as usize]))
    }
}

fn process_image_name(pid: u32) -> String {
    process_image_path(pid)
        .map(|path| {
            path.rsplit(['\\', '/'])
                .next()
                .unwrap_or_default()
                .to_string()
        })
        .unwrap_or_default()
}

fn window_title(hwnd: HWND) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd).max(0) as usize;
        if len == 0 {
            return String::new();
        }
        let mut buf = vec![0u16; len + 1];
        let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32).max(0) as usize;
        String::from_utf16_lossy(&buf[..n.min(buf.len())])
    }
}

/// Collects every top-level ownerless window (excluding this helper's own
/// process and tool windows) so the pure aggregator can evaluate all Orca
/// instances together instead of picking a single "best" window.
unsafe extern "system" fn enum_top_level_windows(hwnd: HWND, lparam: LPARAM) -> i32 {
    let list = &mut *(lparam as *mut Vec<WinWindow>);
    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    if pid == 0 || pid == std::process::id() {
        return 1;
    }
    if !GetWindow(hwnd, GW_OWNER).is_null() {
        return 1;
    }
    let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
    if ex_style & WS_EX_TOOLWINDOW != 0 {
        return 1;
    }
    let process_name = process_image_name(pid);
    if !win_is_orca_process_name(&process_name) {
        // Only Orca.exe (and dev electron.exe windows below) can match.
        let title = window_title(hwnd);
        if !crate::orca::win_is_electron_process_name(&process_name) || title.is_empty() {
            return 1;
        }
        list.push(WinWindow {
            hwnd: hwnd as usize,
            pid,
            process_name,
            title,
            visible: IsWindowVisible(hwnd) != 0,
            iconic: IsIconic(hwnd) != 0,
            ownerless: true,
        });
        return 1;
    }
    list.push(WinWindow {
        hwnd: hwnd as usize,
        pid,
        process_name,
        title: window_title(hwnd),
        visible: IsWindowVisible(hwnd) != 0,
        iconic: IsIconic(hwnd) != 0,
        ownerless: true,
    });
    1
}

fn foreground_observation() -> Option<WinForeground> {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(fg, &mut pid);
        if pid == 0 {
            return None;
        }
        let root = {
            let owner = GetAncestor(fg, GA_ROOTOWNER);
            if owner.is_null() {
                GetAncestor(fg, GA_ROOT)
            } else {
                owner
            }
        };
        let root_pid = if root.is_null() {
            None
        } else {
            let mut root_process: u32 = 0;
            GetWindowThreadProcessId(root, &mut root_process);
            if root_process == 0 {
                None
            } else {
                Some(root_process)
            }
        };
        Some(WinForeground {
            hwnd: fg as usize,
            pid,
            process_name: process_image_name(pid),
            title: window_title(fg),
            root_pid,
        })
    }
}

fn query_orca() -> (bool, bool) {
    let mut windows: Vec<WinWindow> = Vec::new();
    unsafe {
        EnumWindows(
            Some(enum_top_level_windows),
            &mut windows as *mut Vec<WinWindow> as LPARAM,
        );
    }
    let foreground = foreground_observation();
    aggregate_windows_orca(&windows, foreground.as_ref(), std::process::id())
}

fn cleanup_hooks() {
    if let Some(hooks) = HOOKS.get() {
        if let Ok(mut list) = hooks.lock() {
            for hook in list.drain(..) {
                unsafe {
                    UnhookWinEvent(hook as HWINEVENTHOOK);
                }
            }
        }
    }
}

fn exit_now() -> ! {
    cleanup_hooks();
    let _ = io::stdout().flush();
    std::process::exit(0);
}

#[derive(Clone, Copy)]
struct DragState {
    start_cursor: (i32, i32),
    start_rect: PixelRect,
    current_rect: PixelRect,
    started_at: Instant,
}

fn cursor_position() -> Option<(i32, i32)> {
    let mut point = POINT { x: 0, y: 0 };
    if unsafe { GetCursorPos(&mut point) } != 0 {
        Some((point.x, point.y))
    } else {
        None
    }
}

fn left_button_down() -> bool {
    let state = unsafe { GetAsyncKeyState(VK_LBUTTON as i32) };
    (state as u16 & 0x8000) != 0
}

/// Poll cadence: sample at 20 ms only while the island is shown and expanded,
/// backing off to 250 ms when hidden, collapsed or dragging.
const HOVER_POLL_ACTIVE_MS: u64 = 20;
const HOVER_POLL_IDLE_MS: u64 = 250;

fn hover_poll_active_for(shown: bool, expanded: bool) -> bool {
    shown && expanded
}

fn hover_poll_interval_ms(active: bool) -> u64 {
    if active {
        HOVER_POLL_ACTIVE_MS
    } else {
        HOVER_POLL_IDLE_MS
    }
}

/// Pure helper shared by the Windows hover poller and its unit tests: feed a
/// global cursor/button sample into the click-outside collapse state machine.
fn hover_poll_transition(
    tracker: &mut NativeHoverTracker,
    now_ms: f64,
    expanded: bool,
    rect: PixelRect,
    cursor: (i32, i32),
    pressed: bool,
) -> Option<bool> {
    let bounds = RectBounds {
        x: f64::from(rect.x),
        y: f64::from(rect.y),
        width: f64::from(rect.width),
        height: f64::from(rect.height),
    };
    let inside = point_inside_bounds(f64::from(cursor.0), f64::from(cursor.1), bounds);
    tracker.poll(now_ms, expanded, inside, true, pressed)
}

struct WinApp {
    engine: Engine,
    window: Window,
    webview: Option<WebView>,
    hwnd: HWND,
    proxy: EventLoopProxy<UserEvent>,
    shown: bool,
    last_rect: Option<PixelRect>,
    drag: Option<DragState>,
    drag_scheduler: DragTickScheduler,
    native_hover: NativeHoverTracker,
    webview_pointer_pressed: bool,
    hover_polling_active: Arc<AtomicBool>,
}

fn build_webview(window: &Window, proxy: EventLoopProxy<UserEvent>) -> Result<WebView, String> {
    let ipc_proxy = proxy.clone();
    let builder = WebViewBuilder::new()
        .with_transparent(true)
        .with_html(build_page_html())
        .with_ipc_handler(move |request: wry::http::Request<String>| {
            let _ = ipc_proxy.send_event(UserEvent::Ipc(request.into_body()));
        });
    let webview = builder
        .build(window)
        .map_err(|err| format!("webview build failed: {err}"))?;

    // Subscribe to ProcessFailed via WebView2 COM; no COM panics if it fails.
    #[cfg(target_os = "windows")]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND;
        use webview2_com::ProcessFailedEventHandler;
        use wry::WebViewExtWindows;

        let failed_proxy = proxy.clone();
        let handler = ProcessFailedEventHandler::create(Box::new(move |_sender, args| {
            let mut kind = -1i32;
            if let Some(args) = args {
                let mut value = COREWEBVIEW2_PROCESS_FAILED_KIND(0);
                if unsafe { args.ProcessFailedKind(&mut value) }.is_ok() {
                    kind = value.0;
                }
            }
            let _ = failed_proxy.send_event(UserEvent::WebViewFailed(format!(
                "webview process failed (kind {kind})"
            )));
            Ok(())
        }));
        let core = webview.webview();
        let mut token: i64 = 0;
        if let Err(err) = unsafe { core.add_ProcessFailed(&handler, &mut token) } {
            log(&format!("ProcessFailed subscribe failed: {err}"));
        }
    }
    Ok(webview)
}

impl WinApp {
    fn work_and_scale_for_point(&self, x: i32, y: i32) -> (WorkArea, f64) {
        unsafe {
            // Free placement may sit on a non-primary monitor (including
            // negative virtual-desktop coordinates). Pick the owning or
            // nearest monitor by point, and read that monitor's own DPI.
            let monitor = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
            let mut info: MONITORINFO = std::mem::zeroed();
            info.cbSize = size_of::<MONITORINFO>() as u32;
            if !monitor.is_null() && GetMonitorInfoW(monitor, &mut info) != 0 {
                let mut dpi_x: u32 = 0;
                let mut dpi_y: u32 = 0;
                let dpi = if GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y)
                    >= 0
                    && dpi_x > 0
                {
                    dpi_x
                } else {
                    GetDpiForWindow(self.hwnd)
                };
                let scale = if dpi > 0 {
                    dpi as f64 / 96.0
                } else {
                    self.window.scale_factor()
                };
                let work = WorkArea::new(
                    info.rcWork.left as f64,
                    info.rcWork.top as f64,
                    (info.rcWork.right - info.rcWork.left) as f64,
                    (info.rcWork.bottom - info.rcWork.top) as f64,
                );
                (work, scale)
            } else {
                let scale = self.window.scale_factor();
                (WorkArea::new(0.0, 0.0, 1024.0, 768.0), scale)
            }
        }
    }

    fn work_and_scale(&self, position: Option<CustomPosition>) -> (WorkArea, f64) {
        if let Some(pos) = position {
            return self.work_and_scale_for_point(pos.x.round() as i32, pos.y.round() as i32);
        }
        unsafe {
            let monitor = MonitorFromWindow(self.hwnd, MONITOR_DEFAULTTONEAREST);
            let mut info: MONITORINFO = std::mem::zeroed();
            info.cbSize = size_of::<MONITORINFO>() as u32;
            if !monitor.is_null() && GetMonitorInfoW(monitor, &mut info) != 0 {
                let dpi = GetDpiForWindow(self.hwnd);
                let scale = if dpi > 0 {
                    dpi as f64 / 96.0
                } else {
                    self.window.scale_factor()
                };
                let work = WorkArea::new(
                    info.rcWork.left as f64,
                    info.rcWork.top as f64,
                    (info.rcWork.right - info.rcWork.left) as f64,
                    (info.rcWork.bottom - info.rcWork.top) as f64,
                );
                (work, scale)
            } else {
                let scale = self.window.scale_factor();
                (WorkArea::new(0.0, 0.0, 1024.0, 768.0), scale)
            }
        }
    }

    fn outer_rect(&self) -> PixelRect {
        let position = self
            .window
            .outer_position()
            .unwrap_or(tao::dpi::PhysicalPosition::new(0, 0));
        let size = self.window.inner_size();
        PixelRect {
            x: position.x,
            y: position.y,
            width: size.width.max(1),
            height: size.height.max(1),
        }
    }

    fn sync_window(&mut self, now: f64) {
        if self.drag.is_some() {
            // Cursor-tracked drag owns the window position and size until it
            // finishes; syncing layout here would snap the island back.
            self.hover_polling_active.store(false, Ordering::Relaxed);
            return;
        }
        let should_show = self.engine.state.should_show();
        if should_show {
            let position = self.engine.state.config.position;
            let (work, scale) = self.work_and_scale(position);
            let edge = self.engine.state.config.dock_edge;
            let expanded = self.engine.state.expanded;
            let items = self.engine.state.item_count();
            let ui_scale = self.engine.state.config.scale;
            let placement = place_detailed(edge, expanded, items, work, scale, ui_scale, position);
            self.engine.set_card_side(placement.card_side);
            self.engine.set_edge_pads(placement.pads);
            self.engine.set_card_size(
                placement.card_width.round() as i32,
                placement.card_height.round() as i32,
            );
            self.engine
                .set_capsule_offsets(placement.capsule_offset_x, placement.capsule_offset_y);
            let rect = placement.rect;
            let changed = self.last_rect != Some(rect) || !self.shown;
            if changed {
                unsafe {
                    // Keep topmost and show without activating; ShowWindow with
                    // SW_SHOWNOACTIVATE never steals focus from Orca.
                    SetWindowPos(
                        self.hwnd,
                        HWND_TOPMOST,
                        rect.x,
                        rect.y,
                        rect.width as i32,
                        rect.height as i32,
                        SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                    ShowWindow(self.hwnd, SW_SHOWNOACTIVATE);
                }
                if let Some(webview) = &self.webview {
                    // `rect` is already in physical pixels, so tell WebView2
                    // explicitly in physical units; logical bounds would be
                    // double-scaled on >100% DPI displays.
                    let _ = webview.set_bounds(wry::Rect {
                        position: wry::dpi::PhysicalPosition::new(0i32, 0i32).into(),
                        size: wry::dpi::PhysicalSize::new(rect.width, rect.height).into(),
                    });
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
                unsafe {
                    ShowWindow(self.hwnd, SW_HIDE);
                }
                self.shown = false;
            }
            self.last_rect = None;
        }
        self.hover_polling_active.store(
            hover_poll_active_for(self.shown, self.engine.state.expanded),
            Ordering::Relaxed,
        );
    }

    fn rebuild_webview(&mut self, now: f64) {
        self.webview_pointer_pressed = false;
        self.native_hover.reset();
        self.webview = None;
        match build_webview(&self.window, self.proxy.clone()) {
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

    /// Begins a cursor-tracked drag without blocking the event loop.
    /// `drag_tick` advances it on the shared fixed 8ms cadence until the left
    /// button is released or the 30s safety timeout ends.
    fn start_drag(&mut self) {
        self.native_hover.reset();
        self.hover_polling_active.store(false, Ordering::Relaxed);
        if self.drag.is_some() {
            return;
        }
        let Some(start_cursor) = cursor_position() else {
            return;
        };
        let start_rect = self.outer_rect();
        let started_at = Instant::now();
        self.drag = Some(DragState {
            start_cursor,
            start_rect,
            current_rect: start_rect,
            started_at,
        });
        self.drag_scheduler.start(started_at);
    }

    fn drag_tick(&mut self, now: f64) {
        let Some(drag) = self.drag else {
            return;
        };
        let elapsed_ms = drag.started_at.elapsed().as_secs_f64() * 1000.0;
        if drag_should_finish(elapsed_ms, left_button_down()) {
            self.finish_drag(now);
            return;
        }
        let Some(current_cursor) = cursor_position() else {
            return;
        };
        let rect = drag_window_rect(drag.start_rect, drag.start_cursor, current_cursor);
        if rect != drag.current_rect {
            unsafe {
                SetWindowPos(
                    self.hwnd,
                    std::ptr::null_mut(),
                    rect.x,
                    rect.y,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            if let Some(state) = self.drag.as_mut() {
                state.current_rect = rect;
            }
        }
    }

    /// Runs the scheduled drag tick only when the fixed cadence is due. The
    /// deadline is owned by `drag_scheduler` and advances only after a tick
    /// actually executes, so WaitCancelled/pointer events cannot reset it.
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
        self.native_hover.reset();
        let Some(drag) = self.drag.take() else {
            return;
        };
        self.drag_scheduler.stop();
        let rect = drag.current_rect;
        let (cx, cy) = rect.center();
        let (work, scale) = self.work_and_scale_for_point(cx.round() as i32, cy.round() as i32);
        let current_edge = self.engine.state.config.dock_edge;
        let item_count = self.engine.state.item_count();
        // Smart free-drag settle: near top/bottom becomes a horizontal capsule,
        // elsewhere the screen half picks a vertical edge, while preserving the
        // released position/centre instead of snapping back to the centre.
        let current_pads = self.engine.effective_edge_pads();
        let (edge, position) = settle_free_drag(
            rect,
            work,
            scale,
            current_edge,
            item_count,
            self.engine.state.config.scale,
            current_pads,
        );
        let mut fx = Effects::default();
        if self.engine.state.set_dock_edge(edge) {
            fx.ui = true;
            fx.layout = true;
        }
        if self.engine.state.set_position(Some(position)) {
            fx.ui = true;
            fx.layout = true;
        }
        self.engine.state.expanded = false;
        let x = position.x.round() as i32;
        let y = position.y.round() as i32;
        fx.push(HelperMessage::DockMoved {
            edge,
            x: Some(x as f64),
            y: Some(y as f64),
        });
        emit_all(&fx.emit);
        self.last_rect = None;
        self.sync_window(now);
    }

    /// Windows click-outside collapse: samples the global cursor and left
    /// button on the 20 ms hover timer; a fresh primary press outside the
    /// expanded window rect collapses the card (same state machine as macOS).
    fn handle_hover_poll(&mut self, now: f64) {
        if !self.shown
            || self.drag.is_some()
            || !self.engine.state.expanded
            || !self.engine.state.should_show()
        {
            self.native_hover.reset();
            return;
        }
        let Some(cursor) = cursor_position() else {
            return;
        };
        let rect = self.last_rect.unwrap_or_else(|| self.outer_rect());
        let pressed = self.webview_pointer_pressed || left_button_down();
        let expanded = self.engine.state.expanded;
        if let Some(next) =
            hover_poll_transition(&mut self.native_hover, now, expanded, rect, cursor, pressed)
        {
            if self.engine.state.set_expanded(next) {
                self.sync_window(now);
            }
        }
    }

    fn handle_event(&mut self, event: UserEvent, now: f64) {
        match event {
            UserEvent::Worker(message) => {
                let fx = self.engine.apply_worker(message, now);
                emit_all(&fx.emit);
                if fx.exit {
                    exit_now();
                }
                self.sync_window(now);
            }
            UserEvent::StdinEof => {
                // Worker gone: self-exit immediately even with a window open.
                exit_now();
            }
            UserEvent::Ipc(raw) => {
                let was_expanded = self.engine.state.expanded;
                match parse_ipc(&raw) {
                    IpcCommand::Hover { .. } | IpcCommand::DragStart | IpcCommand::DragEnd => {
                        self.native_hover.reset();
                    }
                    _ => {}
                }
                let fx = self.engine.handle_ipc(&raw, now);
                emit_all(&fx.emit);
                if let Some(pressed) = fx.pointer_press {
                    self.webview_pointer_pressed = pressed;
                }
                if fx.drag_start {
                    if was_expanded {
                        // `handle_ipc` already collapsed `expanded`; apply the
                        // collapsed capsule layout (resize the window/webview)
                        // before capturing the drag start rect, so the capsule
                        // stays anchored under the pointer instead of dragging
                        // a stale expanded frame.
                        self.sync_window(now);
                    }
                    self.start_drag();
                }
                if fx.drag_end && drag_end_should_finish(left_button_down()) {
                    // WebView2 can emit pointercancel while the window is being
                    // moved; only honor drag_end once the physical left button
                    // is actually released.
                    self.finish_drag(now);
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
                    self.rebuild_webview(now);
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
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let _ = EVENT_PROXY.set(Mutex::new(Some(proxy.clone())));
    let _ = HOOKS.set(Mutex::new(Vec::new()));

    // Worker stdin reader: bounded lines, malformed lines dropped with a
    // bounded stderr note, EOF forwarded to the event loop for immediate exit.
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

    // Fallback Orca poller (~700ms) and timer tick (200ms) drive heartbeat
    // watchdog and rebuild backoff even if no native event arrives.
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
        // Global cursor/button sampler gated like macOS: 20 ms only while the
        // island is shown and expanded, 250 ms while hidden/collapsed/dragging.
        let hover_proxy = proxy.clone();
        let active_flag = Arc::clone(&hover_polling_active);
        thread::spawn(move || loop {
            let active = active_flag.load(Ordering::Relaxed);
            thread::sleep(Duration::from_millis(hover_poll_interval_ms(active)));
            if hover_proxy.send_event(UserEvent::HoverPoll).is_err() {
                break;
            }
        });
    }

    let window = match WindowBuilder::new()
        .with_title("Agent Island")
        .with_inner_size(LogicalSize::new(72.0, 76.0))
        .with_decorations(false)
        .with_transparent(true)
        .with_resizable(false)
        .with_visible(false)
        .with_always_on_top(true)
        .with_skip_taskbar(true)
        .with_undecorated_shadow(false)
        .build(&event_loop)
    {
        Ok(window) => window,
        Err(err) => {
            let message = format!("window creation failed: {err}");
            log(&message);
            emit_message(&HelperMessage::ready(platform_name()));
            emit_message(&HelperMessage::error("window_failed", &message, true));
            exit_now();
        }
    };

    let hwnd = window.hwnd() as HWND;
    unsafe {
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let new_style = ex_style | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style as isize);

        let prev = GetWindowLongPtrW(hwnd, GWLP_WNDPROC);
        PREV_WNDPROC.store(prev, Ordering::SeqCst);
        SetWindowLongPtrW(
            hwnd,
            GWLP_WNDPROC,
            island_wndproc as *const () as usize as isize,
        );

        // Event-driven Orca detection; callbacks only wake the event loop.
        if let Some(hooks) = HOOKS.get() {
            if let Ok(mut list) = hooks.lock() {
                for (min, max) in [
                    (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND),
                    (EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND),
                    (EVENT_SYSTEM_MOVESIZEEND, EVENT_SYSTEM_MOVESIZEEND),
                ] {
                    let hook = SetWinEventHook(
                        min,
                        max,
                        std::ptr::null_mut(),
                        Some(win_event_proc),
                        0,
                        0,
                        WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
                    );
                    if !hook.is_null() {
                        list.push(hook as usize);
                    }
                }
            }
        }
    }

    // First stdout line is always `ready`, emitted right after WebView creation.
    let mut engine = Engine::new();
    let webview_result = build_webview(&window, proxy.clone());
    emit_message(&HelperMessage::ready(platform_name()));
    let now = now_ms();
    let webview = match webview_result {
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

    let mut app = WinApp {
        engine,
        window,
        webview,
        hwnd,
        proxy,
        shown: false,
        last_rect: None,
        drag: None,
        drag_scheduler: DragTickScheduler::new(),
        native_hover: NativeHoverTracker::new(),
        webview_pointer_pressed: false,
        hover_polling_active,
    };

    // Optional local preview: show an idle island without waiting for a worker.
    if std::env::var("AGENT_ISLAND_PREVIEW").ok().as_deref() == Some("1") {
        app.engine.state.config.visible = true;
        app.engine.state.config.visibility = crate::protocol::VisibilityMode::Always;
        let _ = app.engine.state.update_orca(false, false);
    }

    // Initial poll so the first push reflects real Orca state.
    {
        let (visible, focused) = query_orca();
        let fx = app.engine.update_orca(visible, focused);
        emit_all(&fx.emit);
        app.sync_window(now_ms());
    }

    event_loop.run(move |event, _elwt, control_flow| {
        match event {
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                app.run_drag_tick_if_due(Instant::now());
            }
            Event::MainEventsCleared => {
                // Pointer motion/window messages keep arriving during a drag;
                // this catches a due tick even if ResumeTimeReached is late
                // (or a CursorMoved batch arrives right at the deadline).
                app.run_drag_tick_if_due(Instant::now());
            }
            Event::WindowEvent {
                event: WindowEvent::CursorMoved { .. },
                ..
            } => {
                app.run_drag_tick_if_due(Instant::now());
            }
            Event::UserEvent(user_event) => {
                let now = now_ms();
                app.handle_event(user_event, now);
            }
            _ => {}
        }
        // Wait until the scheduler's own deadline (never `now + 16ms`), so
        // WaitCancelled events cannot push the drag tick out indefinitely.
        *control_flow = app.next_control_flow();
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect() -> PixelRect {
        PixelRect {
            x: 100,
            y: 100,
            width: 500,
            height: 400,
        }
    }

    #[test]
    fn fresh_click_outside_expanded_window_collapses() {
        let mut tracker = NativeHoverTracker::new();
        let r = rect();
        // Button held from before release (inside) is not a fresh press.
        assert_eq!(
            hover_poll_transition(&mut tracker, 0.0, true, r, (200, 200), true),
            None
        );
        assert_eq!(
            hover_poll_transition(&mut tracker, 20.0, true, r, (200, 200), true),
            None
        );
        // Release, then a fresh press outside collapses exactly once.
        assert_eq!(
            hover_poll_transition(&mut tracker, 30.0, true, r, (200, 200), false),
            None
        );
        assert_eq!(
            hover_poll_transition(&mut tracker, 40.0, true, r, (50, 50), true),
            Some(false)
        );
        assert_eq!(
            hover_poll_transition(&mut tracker, 50.0, true, r, (50, 50), true),
            None
        );
    }

    #[test]
    fn clicking_inside_or_collapsed_window_never_collapses() {
        let mut tracker = NativeHoverTracker::new();
        let r = rect();
        assert_eq!(
            hover_poll_transition(&mut tracker, 0.0, true, r, (150, 150), true),
            None
        );
        assert_eq!(
            hover_poll_transition(&mut tracker, 20.0, true, r, (150, 150), false),
            None
        );
        // Collapsed island: outside clicks do not toggle anything natively.
        assert_eq!(
            hover_poll_transition(&mut tracker, 30.0, false, r, (10, 10), true),
            None
        );
    }

    #[test]
    fn rect_edges_are_inside_hit_bounds() {
        let mut tracker = NativeHoverTracker::new();
        let r = rect();
        // Press exactly on the window boundary counts as inside, not outside.
        assert_eq!(
            hover_poll_transition(&mut tracker, 0.0, true, r, (100, 100), true),
            None
        );
        assert_eq!(
            hover_poll_transition(&mut tracker, 20.0, true, r, (100, 100), false),
            None
        );
        assert_eq!(
            hover_poll_transition(&mut tracker, 30.0, true, r, (100, 100), true),
            None,
            "a fresh press on the boundary is inside, not outside"
        );
    }
    #[test]
    fn hover_poll_cadence_is_gated_by_shown_and_expanded() {
        assert!(hover_poll_active_for(true, true));
        assert!(!hover_poll_active_for(true, false));
        assert!(!hover_poll_active_for(false, true));
        assert!(!hover_poll_active_for(false, false));
        assert_eq!(hover_poll_interval_ms(true), 20);
        assert_eq!(hover_poll_interval_ms(false), 250);
    }
}
