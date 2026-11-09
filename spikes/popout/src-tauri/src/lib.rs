// Throwaway spike (plan 3 brainstorming): can a watched video leave the main window?
// Tests element fullscreen, video PiP, Document PiP and window.open popups, and
// whether each keeps playing while the main window is minimized or hidden.
use std::io::Write;
use std::sync::atomic::{AtomicU32, Ordering};

static POPUP_COUNTER: AtomicU32 = AtomicU32::new(0);

/// Appends one line to the file named by SPIKE_LOG_OUT (path never comes from the page).
#[tauri::command]
fn log_line(line: String) -> Result<(), String> {
    let path = std::env::var("SPIKE_LOG_OUT").map_err(|_| "SPIKE_LOG_OUT not set".to_string())?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![log_line])
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
                .title("Popout Spike")
                .inner_size(1200.0, 800.0)
                .on_new_window(move |url, features| {
                    // `#tauri` in the URL: Tauri creates the window (NewWindowResponse::Create).
                    // Anything else: WebView2's default popup (NewWindowResponse::Allow).
                    if url.fragment() == Some("tauri") {
                        let n = POPUP_COUNTER.fetch_add(1, Ordering::SeqCst);
                        let built = tauri::WebviewWindowBuilder::new(
                            &handle,
                            format!("popup-{n}"),
                            tauri::WebviewUrl::External("about:blank".parse().unwrap()),
                        )
                        .window_features(features)
                        .title("Popout (Tauri window)")
                        .build();
                        match built {
                            Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                            Err(e) => {
                                eprintln!("popup build failed: {e}");
                                tauri::webview::NewWindowResponse::Deny
                            }
                        }
                    } else {
                        tauri::webview::NewWindowResponse::Allow
                    }
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
