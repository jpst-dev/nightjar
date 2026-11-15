//! System tray, close-to-tray and the quit path shared by the tray and the window's X.
//!
//! Quitting always goes through the page (`quit-requested`): it leaves a call first, so the
//! others see Nightjar go now instead of after the backend's reconcile, then calls `quit_now`,
//! which ends through `app.exit(0)` → `RunEvent::Exit` (where push-to-talk removes its hooks).

use std::io::Write;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, Window, WindowEvent, Wry};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    FLASHW_TIMERNOFG, FLASHW_TRAY, FLASHWINFO, FlashWindowEx, GetForegroundWindow,
    SetForegroundWindow,
};

use crate::tray_icon::{TrayState, tray_image, tray_size, tray_state};

const MUTE_TEXT: &str = "Silenciar microfone";
const UNMUTE_TEXT: &str = "Ligar microfone";
const QUIT_TEXT: &str = "Sair";

/// A page that never answers `quit-requested` (hung or crashed) must not keep the app alive:
/// the page itself gives up on a hanging leave after 2 s, so this only catches a dead page.
const QUIT_FALLBACK: Duration = Duration::from_secs(5);

/// What the window's X does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseAction {
    /// The window hides; the app (and a call) keeps running in the tray.
    Hide,
    /// The app quits (through the page, so it leaves a call first).
    Exit,
}

pub fn close_action(close_to_tray: bool) -> CloseAction {
    if close_to_tray {
        CloseAction::Hide
    } else {
        CloseAction::Exit
    }
}

/// A tray menu entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayAction {
    Open,
    Mute,
    Quit,
}

pub fn menu_action(id: &str) -> Option<TrayAction> {
    match id {
        "open" => Some(TrayAction::Open),
        "mute" => Some(TrayAction::Mute),
        "quit" => Some(TrayAction::Quit),
        _ => None,
    }
}

fn mute_text(muted: bool) -> &'static str {
    if muted { UNMUTE_TEXT } else { MUTE_TEXT }
}

/// `name` is the product name ("Nightjar", or "Nightjar Teste" for the test build).
fn tooltip(name: &str, in_call: bool) -> String {
    if in_call {
        format!("{name} — em chamada")
    } else {
        name.to_owned()
    }
}

fn open_text(name: &str) -> String {
    format!("Abrir {name}")
}

/// The tray's live parts (the icon itself stays registered in the app by its id).
struct TrayUi {
    icon: tauri::tray::TrayIcon<Wry>,
    mute: MenuItem<Wry>,
    /// What the icon shows, to draw it again when the display scale changes.
    state: Mutex<TrayState>,
}

/// Managed state. Without a tray icon (it failed to start) the X always quits: a hidden window
/// with no icon to bring it back would leave the app unreachable.
pub struct Tray {
    close_to_tray: AtomicBool,
    quitting: AtomicBool,
    ui: Option<TrayUi>,
}

impl Tray {
    fn closes_to_tray(&self) -> bool {
        self.ui.is_some() && self.close_to_tray.load(Ordering::Relaxed)
    }

    /// Whether the tray shows a call (`tray_set_state`): what the first close's notice says.
    fn in_call(&self) -> bool {
        shows_call(
            self.ui
                .as_ref()
                .and_then(|ui| ui.state.lock().ok().map(|state| *state)),
        )
    }
}

/// A call or a muted call; no tray icon (or a poisoned lock) is not known to be in one.
fn shows_call(state: Option<TrayState>) -> bool {
    state.is_some_and(|state| state != TrayState::Idle)
}

fn log(msg: std::fmt::Arguments<'_>) {
    // Not `eprintln!`: a closed stderr (release build, no console) must not panic.
    let _ = writeln!(std::io::stderr(), "tray: {msg}");
}

/// Whether the tray icon exists (an autostart starts hidden only then: `autostart.rs`).
pub fn has_icon(app: &AppHandle) -> bool {
    app.try_state::<Tray>().is_some_and(|t| t.ui.is_some())
}

/// Creates the tray icon and its menu. A failure is logged and leaves the app without a tray.
pub fn setup(app: &AppHandle) -> Tray {
    let ui = build_ui(app)
        .inspect_err(|e| log(format_args!("tray icon not created: {e}")))
        .ok();
    Tray {
        // The page's setting (default on) is sent at start-up; until then the default holds.
        close_to_tray: AtomicBool::new(true),
        quitting: AtomicBool::new(false),
        ui,
    }
}

fn build_ui(app: &AppHandle) -> tauri::Result<TrayUi> {
    let name = &app.package_info().name;
    let open = MenuItem::with_id(app, "open", open_text(name), true, None::<&str>)?;
    // Disabled until the page reports a call (`tray_set_state`); the login screen never does.
    let mute = MenuItem::with_id(app, "mute", mute_text(false), false, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", QUIT_TEXT, true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &mute, &separator, &quit])?;
    let icon = TrayIconBuilder::with_id("main")
        .icon(icon_for(app, TrayState::Idle))
        .tooltip(tooltip(name, false))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            if let Some(action) = menu_action(event.id().as_ref()) {
                run_action(app, action);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                run_action(tray.app_handle(), TrayAction::Open);
            }
        })
        .build(app)?;
    Ok(TrayUi {
        icon,
        mute,
        state: Mutex::new(TrayState::Idle),
    })
}

fn primary_scale(app: &AppHandle) -> f64 {
    match app.primary_monitor() {
        Ok(Some(monitor)) => monitor.scale_factor(),
        _ => 1.0,
    }
}

fn icon_for(app: &AppHandle, state: TrayState) -> tauri::image::Image<'static> {
    tray_image(state, tray_size(primary_scale(app)))
}

/// The display scale changed: the same state, drawn at the size for the new scale.
fn redraw_icon(app: &AppHandle) {
    let Some(tray) = app.try_state::<Tray>() else {
        return;
    };
    let Some(ui) = &tray.ui else {
        return;
    };
    let Ok(state) = ui.state.lock().map(|state| *state) else {
        return;
    };
    if let Err(e) = ui.icon.set_icon(Some(icon_for(app, state))) {
        log(format_args!("tray icon not redrawn: {e}"));
    }
}

fn run_action(app: &AppHandle, action: TrayAction) {
    match action {
        TrayAction::Open => show_main(app),
        // The page toggles through the dock's own mute path (mute wins over push-to-talk).
        TrayAction::Mute => {
            let _ = app.emit("tray-mute", ());
        }
        TrayAction::Quit => request_quit(app),
    }
}

/// Shows, unminimizes and focuses the main window (tray "Abrir", a second launch).
pub fn show_main(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    for (what, result) in [
        ("show", window.show()),
        ("unminimize", window.unminimize()),
        ("focus", window.set_focus()),
    ] {
        if let Err(e) = result {
            log(format_args!("main window {what} failed: {e}"));
        }
    }
    notify_visibility(app);
}

// toast-path:begin
/// A click on a mention toast (`notify.rs`): shows and unminimizes the main window, asks Windows to
/// bring it to the front, and flashes its taskbar button when Windows refuses (user, 2026-11-12).
///
/// - Never tao's focus call: when Windows refuses the foreground change, tao presses a left Alt
///   key through the input queue and retries, and with a game in front that key goes to the game.
/// - A plain `SetForegroundWindow` is only a request: it injects no input, and Windows decides
///   (it may grant it, since the user just clicked our toast, or refuse it).
/// - The flash is `FlashWindowEx` called directly: tao's attention request returns early while the
///   window is the thread's active window, which it is after the show even when it is not in the
///   foreground, so it never flashed (the probe of 2026-11-12).
///
/// The tray "Abrir" and a second launch keep `show_main`.
pub fn show_main_without_focus(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    for (what, result) in [("show", window.show()), ("unminimize", window.unminimize())] {
        if let Err(e) = result {
            log(format_args!("main window {what} failed: {e}"));
        }
    }
    // Queued after the show and the unminimize on the main thread, so it runs after them.
    let queued = app.run_on_main_thread(move || {
        let Ok(main) = window.hwnd() else {
            return;
        };
        let hwnd: HWND = main.0;
        // SAFETY: `hwnd` is the live main window; the call only asks for the foreground.
        let granted = unsafe { SetForegroundWindow(hwnd) };
        // SAFETY: no arguments; it only reads which window is in the foreground (may be null).
        let foreground = unsafe { GetForegroundWindow() };
        if needs_attention(foreground, hwnd) {
            log(format_args!(
                "notification click: SetForegroundWindow returned {granted}; window not in front, \
                 flashing the taskbar button"
            ));
            let info = tray_flash(hwnd);
            // SAFETY: `info` is a filled FLASHWINFO with its own size, alive for the call. The
            // result is the window's previous state, not an error.
            let _ = unsafe { FlashWindowEx(&info) };
        }
    });
    if let Err(e) = queued {
        log(format_args!("main window front request not queued: {e}"));
    }
    notify_visibility(app);
}

/// Whether the main window needs the taskbar flash: it is not the foreground window.
fn needs_attention(foreground: HWND, main: HWND) -> bool {
    foreground != main
}

/// The flash for `hwnd`: its taskbar button only, until the window comes to the foreground.
fn tray_flash(hwnd: HWND) -> FLASHWINFO {
    FLASHWINFO {
        cbSize: size_of::<FLASHWINFO>() as u32,
        hwnd,
        dwFlags: FLASHW_TRAY | FLASHW_TIMERNOFG,
        uCount: 0,
        dwTimeout: 0,
    }
}
// toast-path:end

/// Tells the page to re-check whether the window is hidden: a hide or show from Rust (e.g. a
/// close sent to an inactive window from the taskbar thumbnail) may bring no focus or resize
/// event, and watched share video must be unsubscribed while hidden.
fn notify_visibility(app: &AppHandle) {
    let _ = app.emit("window-visibility", ());
}

/// Asks the page to leave a call and quit; quits anyway if the page never answers.
fn request_quit(app: &AppHandle) {
    let _ = app.emit("quit-requested", ());
    let Some(tray) = app.try_state::<Tray>() else {
        app.exit(0);
        return;
    };
    if tray.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_FALLBACK);
        log(format_args!("page did not quit in time; exiting"));
        app.exit(0);
    });
}

/// The main window's X: hides to the tray, or quits through the page. Never closes the window
/// directly (that would kill the page without leaving the call).
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if matches!(event, WindowEvent::ScaleFactorChanged { .. }) && window.label() == "main" {
        redraw_icon(window.app_handle());
        return;
    }
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if window.label() != "main" {
        return;
    }
    api.prevent_close();
    let app = window.app_handle();
    let tray = app.try_state::<Tray>();
    let to_tray = tray.as_ref().is_some_and(|t| t.closes_to_tray());
    let in_call = tray.as_ref().is_some_and(|t| t.in_call());
    // Read before this close can start a quit of its own: an X while one is pending is not "still open".
    let quitting = tray
        .as_ref()
        .is_some_and(|t| t.quitting.load(Ordering::SeqCst));
    let action = close_action(to_tray);
    let hidden = match action {
        CloseAction::Hide => {
            let hidden = window
                .hide()
                .inspect_err(|e| log(format_args!("main window hide failed: {e}")))
                .is_ok();
            notify_visibility(app);
            hidden
        }
        CloseAction::Exit => {
            request_quit(app);
            false
        }
    };
    // The first close ever that leaves the app in the tray says so (audit N10).
    let close = crate::tray_notice::Close {
        action,
        hidden,
        quitting,
    };
    crate::tray_notice::after_close(app, close, in_call);
}

/// The call state the tray shows: the icon, the tooltip and the mute entry's text and whether it
/// is enabled.
#[tauri::command]
pub fn tray_set_state(tray: State<'_, Tray>, in_call: bool, muted: bool) -> Result<(), String> {
    let Some(ui) = &tray.ui else {
        return Ok(());
    };
    ui.mute
        .set_text(mute_text(muted))
        .map_err(|e| e.to_string())?;
    // Outside a call (login screen) there is nothing to mute.
    ui.mute.set_enabled(in_call).map_err(|e| e.to_string())?;
    let state = tray_state(in_call, muted);
    if let Ok(mut last) = ui.state.lock() {
        *last = state;
    }
    ui.icon
        .set_tooltip(Some(tooltip(
            &ui.icon.app_handle().package_info().name,
            in_call,
        )))
        .map_err(|e| e.to_string())?;
    ui.icon
        .set_icon(Some(icon_for(ui.icon.app_handle(), state)))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_close_to_tray(tray: State<'_, Tray>, on: bool) {
    tray.close_to_tray.store(on, Ordering::Relaxed);
}

/// The page has left the call (or given up): the normal exit path, so `RunEvent::Exit` runs.
#[tauri::command]
pub fn quit_now(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_to_tray_hides() {
        assert_eq!(close_action(true), CloseAction::Hide);
    }

    #[test]
    fn in_call_is_call_or_muted() {
        assert!(!shows_call(Some(TrayState::Idle)));
        assert!(shows_call(Some(TrayState::Call)));
        assert!(shows_call(Some(TrayState::Muted)));
        // No tray icon, or a poisoned state lock: not known to be in a call.
        assert!(!shows_call(None));
    }

    #[test]
    fn close_without_tray_exits() {
        assert_eq!(close_action(false), CloseAction::Exit);
    }

    #[test]
    fn menu_id_maps_to_action() {
        assert_eq!(menu_action("open"), Some(TrayAction::Open));
        assert_eq!(menu_action("mute"), Some(TrayAction::Mute));
        assert_eq!(menu_action("quit"), Some(TrayAction::Quit));
        assert_eq!(menu_action("Sair"), None);
        assert_eq!(menu_action(""), None);
    }

    #[test]
    fn needs_attention_unless_the_window_is_in_front() {
        let main: HWND = std::ptr::without_provenance_mut(0x10);
        let other: HWND = std::ptr::without_provenance_mut(0x20);
        assert!(!needs_attention(main, main));
        assert!(needs_attention(other, main));
        // No foreground window at all (e.g. while the desktop switches): not in front either.
        assert!(needs_attention(std::ptr::null_mut(), main));
    }

    #[test]
    fn tray_flash_flashes_the_button_until_the_window_is_in_front() {
        let main: HWND = std::ptr::without_provenance_mut(0x10);
        let info = tray_flash(main);
        assert_eq!(info.cbSize as usize, size_of::<FLASHWINFO>());
        assert_eq!(info.hwnd, main);
        // The taskbar button only (not the caption), until the window comes to the foreground.
        assert_eq!(info.dwFlags, FLASHW_TRAY | FLASHW_TIMERNOFG);
        assert_eq!(info.dwFlags, 0x2 | 0xC);
        assert_eq!(info.uCount, 0);
        assert_eq!(info.dwTimeout, 0);
    }

    #[test]
    fn texts_follow_the_state() {
        assert_eq!(mute_text(false), "Silenciar microfone");
        assert_eq!(mute_text(true), "Ligar microfone");
        assert_eq!(tooltip("Nightjar", false), "Nightjar");
        assert_eq!(tooltip("Nightjar", true), "Nightjar — em chamada");
    }

    #[test]
    fn texts_carry_the_product_name() {
        // "Nightjar Teste" sits beside Nightjar in the tray: its texts must say which one it is.
        assert_eq!(tooltip("Nightjar Teste", false), "Nightjar Teste");
        assert_eq!(
            tooltip("Nightjar Teste", true),
            "Nightjar Teste — em chamada"
        );
        assert_eq!(open_text("Nightjar"), "Abrir Nightjar");
        assert_eq!(open_text("Nightjar Teste"), "Abrir Nightjar Teste");
    }
}
