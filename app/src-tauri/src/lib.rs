mod autostart;
mod call_sounds;
mod hotkeys;
mod input_idle;
mod notify;
mod open_url;
mod ptt;
mod ptt_keys;
mod tray;
mod tray_icon;
mod tray_notice;
mod updater;
mod window_border;

use autostart::Launch;
use tauri::webview::NewWindowResponse;
use tauri::{DeviceEventFilter, Emitter, Manager, RunEvent, Url, WebviewWindowBuilder};

/// The page never opens an app window ("Destacar" is the browser's video picture-in-picture), so
/// every new-window request is denied; external links go to the system browser through the
/// `open_url` command (`open_url.rs`), never `window.open`.
fn allow_new_window(_url: &Url) -> bool {
    false
}

/// Where Tauri 2 serves the app's own files on Windows: its custom protocol over WebView2 is
/// `http://tauri.localhost` (`https://` only with the window's `useHttpsScheme`, which is off).
const APP_ORIGIN: &str = "http://tauri.localhost";

/// Same scheme, host and port (the default port when none is written).
fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// The main window only ever shows the app: a navigation is allowed only to the app's own origin,
/// or, in `tauri dev`, to the dev server (`dev_url`, `build.devUrl`). Everything else (other hosts
/// and ports, `https` on the app's host, `file:`, `data:`, `javascript:`, `blob:`, `about:`) is
/// refused. Chat links never navigate: they go to the system browser through `open_url`.
fn navigation_allowed(url: &Url, dev_url: Option<&Url>) -> bool {
    let app: Url = APP_ORIGIN.parse().expect("app origin is a URL");
    same_origin(url, &app) || dev_url.is_some_and(|dev| same_origin(url, dev))
}

/// What a refused navigation logs: the scheme, host and port, never the path or the query.
fn log_origin(url: &Url) -> String {
    match (url.host_str(), url.port()) {
        (Some(host), Some(port)) => format!("{}://{host}:{port}", url.scheme()),
        (Some(host), None) => format!("{}://{host}", url.scheme()),
        (None, _) => format!("{}:", url.scheme()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First plugin, as the plugin requires: a second launch hands off to this instance and
        // exits before anything else starts; here the running window comes to the front, unless the
        // second launch is Windows running the autostart value while Nightjar already runs.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if autostart::second_launch_shows(&args) {
                tray::show_main(app);
            }
        }))
        // Mention toasts, from Rust only (`notify.rs`): the page gets none of the plugin's
        // permissions and calls our own `notify_mention`.
        .plugin(tauri_plugin_notification::init())
        // Self-update (`updater.rs`), also from Rust only: the page calls our `updater_*` commands.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // The window library registers for raw keyboard input by default, and while a window of
        // a process registered like that has the focus, Windows does not call that process's own
        // low-level keyboard hook: push-to-talk would stop whenever Nightjar is in front.
        // `Always` filters the device events out (we use none), which removes the registration.
        .device_event_filter(DeviceEventFilter::Always)
        .invoke_handler(tauri::generate_handler![
            autostart::autostart_status,
            autostart::autostart_set,
            call_sounds::call_sounds_dry_run,
            input_idle::input_idle_secs,
            notify::notify_mention,
            open_url::open_url,
            open_url::open_mic_settings,
            ptt::ptt_set_binding,
            ptt::ptt_capture_next,
            ptt::hotkeys_set,
            ptt_keys::ptt_key_name,
            tray::tray_set_state,
            tray::set_close_to_tray,
            tray::quit_now,
            updater::updater_status,
            updater::updater_check,
            updater::updater_download,
            updater::updater_install
        ])
        // The X hides to the tray or quits through the page; it never destroys the window.
        .on_window_event(tray::on_window_event)
        .setup(|app| {
            // Only a polling thread: "Ausente" after 10 min without input (the page decides).
            app.manage(input_idle::IdleState::start()?);
            // Before the tray, like the tray before the window: the X's first-close notice (audit N10).
            app.manage(tray_notice::TrayNotice::new(app.handle()));
            // Before the window: the X and the tray commands need it from the first moment.
            app.manage(tray::setup(app.handle()));
            // Before any toast: a toast shown before the handler exists never reports its click.
            notify::on_click(app.handle())?;
            // Managed before the window exists, so no command can run without it. This starts
            // only a parked thread: hooks are installed when the page sets a binding.
            let (handle, lost_handle) = (app.handle().clone(), app.handle().clone());
            let (hotkey_handle, hotkeys_lost_handle) = (app.handle().clone(), app.handle().clone());
            app.manage(ptt::Ptt::start(
                move |pressed| {
                    let _ = handle.emit("ptt", ptt::PttEvent { pressed });
                },
                // The binding's hook is gone for good: the page keeps the mic closed and says so.
                move || {
                    let _ = lost_handle.emit("ptt_hook_lost", ());
                },
                // A fresh press of the mute or deafen hotkey: the page runs that button's function.
                move |action| {
                    let _ = hotkey_handle.emit("hotkey", hotkeys::HotkeyEvent { action });
                },
                // The hotkeys' hook is gone for good: the page says so in Voz e áudio.
                move || {
                    let _ = hotkeys_lost_handle.emit("hotkeys_lost", ());
                },
            )?);
            // Before the window, like push-to-talk: no `updater_*` command can run without it.
            // The test build ("Nightjar Teste") keeps it off.
            app.manage(updater::Updater::new(&app.config().identifier));
            // Start with Windows: the registry pass (installed real app only) and the switch's state.
            app.manage(autostart::Autostart::start(app.handle()));
            // After the tray: a hidden start needs its icon to come back.
            let launch = autostart::launch(app.handle());
            // The main window comes from tauri.conf.json (`create: false`) but is built here so it can
            // answer WebView2's new-window request (without a handler WebView2 opens its default popup)
            // and refuse every navigation away from the app.
            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .expect("main window config")
                .clone();
            // The dev server is an app origin only in `tauri dev`; a release build loads only
            // `APP_ORIGIN`.
            let dev_url = if tauri::is_dev() {
                app.config().build.dev_url.clone()
            } else {
                None
            };
            let builder = WebviewWindowBuilder::from_config(app, &config)?
                // The product name, not the config's fixed "Nightjar": the taskbar and Alt+Tab tell the test
                // build ("Nightjar Teste") apart.
                .title(app.package_info().name.clone())
                .on_new_window(|url, _features| {
                    if allow_new_window(&url) {
                        NewWindowResponse::Allow
                    } else {
                        NewWindowResponse::Deny
                    }
                })
                .on_navigation(move |url| {
                    let allowed = navigation_allowed(url, dev_url.as_ref());
                    if !allowed {
                        use std::io::Write;
                        // Not `eprintln!`: a closed stderr (release build, no console) must not panic.
                        let _ =
                            writeln!(std::io::stderr(), "navigation refused: {}", log_origin(url));
                    }
                    allowed
                });
            // An autostart never shows the window (so nothing flashes) and never takes the focus: without
            // `focused(false)` wry asks WebView2 for the focus at creation even in a hidden window. Showing it
            // later (`tray::show_main`) focuses the window, and wry moves the focus into the webview then.
            let builder = match launch {
                Launch::Normal => builder,
                Launch::Hidden => builder.visible(false).focused(false),
                Launch::Unfocused => builder.focused(false),
            };
            let window = builder.build()?;
            window_border::apply(&window);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Every exit path of the app ends in `Exit`, and none may leave the global push-to-talk
            // hooks installed. Only `Exit`, not `ExitRequested`: Tauri emits `Exit` after every
            // `ExitRequested` that is not prevented, and `shutdown` is final, so an `ExitRequested`
            // arm would end push-to-talk for an exit that does not go ahead. Close-to-tray never
            // reaches either (the X is `prevent_close` + hide); quitting is `quit_now`'s
            // `app.exit(0)`, which ends here.
            if matches!(event, RunEvent::Exit)
                && let Some(ptt) = app.try_state::<ptt::Ptt>()
            {
                ptt.shutdown();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_window_opens() {
        assert!(!allow_new_window(&"about:blank".parse().unwrap()));
        assert!(!allow_new_window(&"https://example.com/".parse().unwrap()));
    }

    fn url(s: &str) -> Url {
        s.parse().unwrap()
    }

    fn dev_url() -> Url {
        url("http://localhost:1420")
    }

    #[test]
    fn navigation_allows_the_app_origin_with_any_path() {
        for u in [
            "http://tauri.localhost",
            "http://tauri.localhost/",
            "http://tauri.localhost/index.html",
            "http://tauri.localhost/a/b?c=d#e",
            "http://TAURI.localhost:80/",
        ] {
            assert!(navigation_allowed(&url(u), None), "{u}");
            assert!(navigation_allowed(&url(u), Some(&dev_url())), "{u}");
        }
    }

    #[test]
    fn navigation_allows_the_dev_origin_only_in_dev() {
        for u in ["http://localhost:1420", "http://localhost:1420/a?b=c#d"] {
            assert!(navigation_allowed(&url(u), Some(&dev_url())), "{u}");
            assert!(!navigation_allowed(&url(u), None), "{u}");
        }
    }

    #[test]
    fn navigation_refuses_everything_else() {
        for u in [
            "http://tauri.localhost.evil.com/",
            "https://tauri.localhost/",
            "http://tauri.localhost:8080/",
            "http://localhost:1421/",
            "https://localhost:1420/",
            "http://localhost/",
            "http://127.0.0.1:1420/",
            "https://example.com/",
            "http://example.com/",
            "file:///C:/x",
            "data:text/html,x",
            "javascript:alert(1)",
            "about:blank",
            "blob:http://tauri.localhost/0b6f1c2e-0000-0000-0000-000000000000",
            "tauri://localhost/",
        ] {
            assert!(!navigation_allowed(&url(u), Some(&dev_url())), "{u}");
            assert!(!navigation_allowed(&url(u), None), "{u}");
        }
    }

    /// The plan 3c rules the hotkeys must not bend (`CLAUDE.md`): the device filter stays, the
    /// exit path shuts the hooks down, and the hotkeys reach the page through the worker's events.
    #[test]
    fn the_exit_path_and_the_device_filter_stay() {
        let src = include_str!("lib.rs");
        let code = &src[..src.find("#[cfg(test)]").expect("tests at the end")];
        assert!(code.contains(".device_event_filter(DeviceEventFilter::Always)"));
        assert!(code.contains("ptt::hotkeys_set,"));
        assert!(code.contains("emit(\"hotkey\", hotkeys::HotkeyEvent { action })"));
        assert!(code.contains("emit(\"hotkeys_lost\", ())"));
        let run = &code[code.find(".run(|app, event|").expect("the run closure")..];
        assert!(run.contains("matches!(event, RunEvent::Exit)"));
        assert!(run.contains("ptt.shutdown();"));
    }

    #[test]
    fn app_origin_is_http_tauri_localhost() {
        // Tauri 2 serves the app on Windows from `http://tauri.localhost` unless the window sets
        // `useHttpsScheme`; the main window must not, or the allowed origin is wrong.
        assert_eq!(APP_ORIGIN, "http://tauri.localhost");
        assert!(!include_str!("../tauri.conf.json").contains("useHttpsScheme"));
    }

    #[test]
    fn refused_navigation_logs_no_path_or_query() {
        assert_eq!(
            log_origin(&url("https://example.com:8443/a?token=x#y")),
            "https://example.com:8443"
        );
        assert_eq!(
            log_origin(&url("https://example.com/a?token=x")),
            "https://example.com"
        );
        assert_eq!(log_origin(&url("data:text/html,secret")), "data:");
        assert_eq!(log_origin(&url("javascript:alert(1)")), "javascript:");
        assert_eq!(log_origin(&url("file:///C:/x")), "file:");
    }
}
