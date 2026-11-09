use tauri::webview::NewWindowResponse;
use tauri::{Url, WebviewWindowBuilder};

/// Document PiP is delivered as a WebView2 popup (`about:blank`); everything else is denied, so
/// future external links must go through an external-open path, not `window.open`.
fn allow_new_window(url: &Url) -> bool {
    url.as_str() == "about:blank"
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // The main window comes from tauri.conf.json (`create: false`) but is built here so it can
            // answer WebView2's new-window request: Document PiP ("Destacar") is delivered as one, and
            // without a handler `documentPictureInPicture.requestWindow` fails with "no window".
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
    fn only_about_blank_opens() {
        assert!(allow_new_window(&"about:blank".parse().unwrap()));
        assert!(!allow_new_window(&"https://example.com/".parse().unwrap()));
        assert!(!allow_new_window(&"about:blank#x".parse().unwrap()));
    }
}
