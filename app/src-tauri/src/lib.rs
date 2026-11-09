use tauri::webview::NewWindowResponse;
use tauri::{Url, WebviewWindowBuilder};

/// The page never opens an app window ("Destacar" is the browser's video picture-in-picture), so
/// every new-window request is denied; future external links must go through an external-open
/// path, not `window.open`.
fn allow_new_window(_url: &Url) -> bool {
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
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
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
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
