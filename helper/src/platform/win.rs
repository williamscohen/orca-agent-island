//! Windows backend: borderless, transparent, non-activating, always-on-top
//! WebView2 window driven by a tao event loop. Orca window state is tracked
//! with event-driven WinEvent hooks plus a fallback poller.

use std::io::{self, Write};
use std::mem::size_of;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tao::dpi::LogicalSize;
use tao::event::Event;
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Window, WindowBuilder};
use wry::{WebView, WebViewBuilder};

use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, DefWindowProcW, EnumWindows, GetForegroundWindow, GetWindow,
    GetWindowLongPtrW, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
    IsWindowVisible, SetWindowLongPtrW, SetWindowPos, ShowWindow, EVENT_SYSTEM_FOREGROUND,
    EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MOVESIZEEND, GWLP_WNDPROC,
    GWL_EXSTYLE, GW_OWNER, HWND_TOPMOST, MA_NOACTIVATE, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_HIDE,
    SW_SHOWNOACTIVATE, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_MOUSEACTIVATE, WNDPROC,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
};

use crate::engine::Engine;
use crate::layout::{nearest_edge_for_rect, place, PixelRect, WorkArea};
use crate::platform::{platform_name, UserEvent};
use crate::protocol::{decode_worker_line, read_bounded_lines, HelperMessage, MAX_LINE_BYTES};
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

fn is_orca_process(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        let ok =
            QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut size);
        CloseHandle(handle);
        if ok == 0 || size == 0 {
            return false;
        }
        let path = String::from_utf16_lossy(&buf[..size as usize]);
        let name = path.rsplit(['\\', '/']).next().unwrap_or_default();
        name.eq_ignore_ascii_case("Orca.exe")
    }
}

unsafe extern "system" fn enum_orca_proc(hwnd: HWND, lparam: LPARAM) -> i32 {
    let candidates = &mut *(lparam as *mut Vec<HWND>);
    if IsWindowVisible(hwnd) == 0 {
        return 1;
    }
    if !GetWindow(hwnd, GW_OWNER).is_null() {
        return 1;
    }
    let title_len = GetWindowTextLengthW(hwnd);
    if title_len <= 0 {
        return 1;
    }
    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    let mut title_buf = [0u16; 256];
    let n = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32).max(0) as usize;
    let title = String::from_utf16_lossy(&title_buf[..n.min(title_buf.len())]);
    let exe_match = is_orca_process(pid);
    let title_match = title.to_ascii_lowercase().contains("orca");
    if exe_match || title_match {
        candidates.push(hwnd);
    }
    1
}

fn find_orca_window() -> Option<HWND> {
    let mut candidates: Vec<HWND> = Vec::new();
    unsafe {
        EnumWindows(
            Some(enum_orca_proc),
            &mut candidates as *mut Vec<HWND> as LPARAM,
        );
    }
    let mut best: Option<(i32, HWND)> = None;
    for hwnd in candidates {
        let mut pid: u32 = 0;
        let mut title_buf = [0u16; 256];
        let n = unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
            GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32).max(0) as usize
        };
        let title = String::from_utf16_lossy(&title_buf[..n.min(title_buf.len())]);
        let mut score = 0;
        if is_orca_process(pid) {
            score += 4;
        }
        if unsafe { IsWindowVisible(hwnd) } != 0 {
            score += 2;
        }
        if title.to_ascii_lowercase().contains("orca") {
            score += 1;
        }
        if best.map(|(s, _)| score > s).unwrap_or(true) {
            best = Some((score, hwnd));
        }
    }
    best.map(|(_, hwnd)| hwnd)
}

fn query_orca() -> (bool, bool) {
    let Some(orca_hwnd) = find_orca_window() else {
        return (false, false);
    };
    unsafe {
        let orca_visible = IsIconic(orca_hwnd) == 0 && IsWindowVisible(orca_hwnd) != 0;
        let foreground = GetForegroundWindow();
        let mut focused = !foreground.is_null() && foreground == orca_hwnd;
        if !focused && !foreground.is_null() {
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(foreground, &mut pid);
            if pid != 0 && is_orca_process(pid) {
                focused = true;
            }
        }
        (orca_visible, focused)
    }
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

struct WinApp {
    engine: Engine,
    window: Window,
    webview: Option<WebView>,
    hwnd: HWND,
    proxy: EventLoopProxy<UserEvent>,
    shown: bool,
    last_rect: Option<PixelRect>,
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
    fn work_and_scale(&self) -> (WorkArea, f64) {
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
        let should_show = self.engine.state.should_show();
        if should_show {
            let (work, scale) = self.work_and_scale();
            let edge = self.engine.state.config.dock_edge;
            let expanded = self.engine.state.expanded;
            let items = self.engine.state.item_count();
            let rect = place(edge, expanded, items, work, scale);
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
                self.last_rect = Some(rect);
            }
            self.shown = true;
            if self.engine.webview_ready {
                if let Some(script) = self.engine.ui_script(now) {
                    if let Some(webview) = &self.webview {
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
    }

    fn rebuild_webview(&mut self, now: f64) {
        self.webview = None;
        match build_webview(&self.window, self.proxy.clone()) {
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
                let fx = self.engine.handle_ipc(&raw, now);
                emit_all(&fx.emit);
                if fx.drag_start {
                    let mut drag_fx = crate::engine::Effects::default();
                    let _ = self.window.drag_window();
                    let (work, _scale) = self.work_and_scale();
                    let rect = self.outer_rect();
                    let edge = nearest_edge_for_rect(rect, work);
                    if self.engine.state.set_dock_edge(edge) {
                        drag_fx.ui = true;
                        drag_fx.layout = true;
                    }
                    self.engine.state.expanded = false;
                    drag_fx.push(HelperMessage::DockMoved {
                        edge,
                        x: Some(rect.x as f64),
                        y: Some(rect.y as f64),
                    });
                    emit_all(&drag_fx.emit);
                    self.last_rect = None;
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
        *control_flow = ControlFlow::Wait;
        if let Event::UserEvent(user_event) = event {
            let now = now_ms();
            app.handle_event(user_event, now);
        }
    });
}
