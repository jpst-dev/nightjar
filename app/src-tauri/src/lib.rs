mod ptt;
mod ptt_keys;

use tauri::webview::NewWindowResponse;
use tauri::{DeviceEventFilter, Emitter, Manager, RunEvent, Url, WebviewWindowBuilder};

/// The page never opens an app window ("Destacar" is the browser's video picture-in-picture), so
/// every new-window request is denied; future external links must go through an external-open
/// path, not `window.open`.
fn allow_new_window(_url: &Url) -> bool {
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // The window library registers for raw keyboard input by default, and while a window of
        // a process registered like that has the focus, Windows does not call that process's own
        // low-level keyboard hook: push-to-talk would stop whenever Nightjar is in front.
        // `Always` filters the device events out (we use none), which removes the registration.
        .device_event_filter(DeviceEventFilter::Always)
        .invoke_handler(tauri::generate_handler![
            ptt::ptt_set_binding,
            ptt::ptt_capture_next,
            ptt_keys::ptt_key_name
        ])
        .setup(|app| {
            // Managed before the window exists, so no command can run without it. This starts
            // only a parked thread: hooks are installed when the page sets a binding.
            let (handle, lost_handle) = (app.handle().clone(), app.handle().clone());
            app.manage(ptt::Ptt::start(
                move |pressed| {
                    let _ = handle.emit("ptt", ptt::PttEvent { pressed });
                },
                // The binding's hook is gone for good: the page keeps the mic closed and says so.
                move || {
                    let _ = lost_handle.emit("ptt_hook_lost", ());
                },
            )?);
            // The main window comes from tauri.conf.json (`create: false`) but is built here so it can
            // answer WebView2's new-window request: without a handler WebView2 opens its default popup.
            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .expect("main window config")
                .clone();
            WebviewWindowBuilder::from_config(app, &config)?
                .on_new_window(|url, _features| {
                    if allow_new_window(&url) {
                        NewWindowResponse::Allow
                    } else {
                        NewWindowResponse::Deny
                    }
                })
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Every exit path of the app ends in `Exit`, and none may leave the global push-to-talk
            // hooks installed. Only `Exit`, not `ExitRequested`: Tauri emits `Exit` after every
            // `ExitRequested` that is not prevented, and `shutdown` is final, so with Task 6's
            // close-to-tray (`api.prevent_exit()`) an `ExitRequested` arm would end push-to-talk
            // for an exit that does not go ahead.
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
}
