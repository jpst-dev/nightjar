use std::sync::atomic::{AtomicU32, Ordering};
use tauri::webview::NewWindowResponse;
use tauri::{Url, WebviewUrl, WebviewWindowBuilder};

static PIP_COUNTER: AtomicU32 = AtomicU32::new(0);

/// Unique label per PiP window: a closing PiP may still exist when the next one opens.
fn next_pip_label() -> String {
    format!("pip-{}", PIP_COUNTER.fetch_add(1, Ordering::Relaxed))
}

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
            let app_handle = app.handle().clone();
            WebviewWindowBuilder::from_config(app, &config)?
                .on_new_window(move |url, features| {
                    if !allow_new_window(&url) {
                        return NewWindowResponse::Deny;
                    }
                    // Built here (not `Allow`) so the PiP is always on top; WebView2's default popup
                    // is a normal window. `window_features` carries the opener's WebView2 environment.
                    let about_blank = match "about:blank".parse() {
                        Ok(u) => u,
                        Err(_) => return NewWindowResponse::Deny,
                    };
                    match WebviewWindowBuilder::new(
                        &app_handle,
                        next_pip_label(),
                        WebviewUrl::External(about_blank),
                    )
                    .window_features(features)
                    .always_on_top(true)
                    .title("Pátio")
                    .on_document_title_changed(|w, t| {
                        let _ = w.set_title(&t);
                    })
                    .build()
                    {
                        Ok(window) => NewWindowResponse::Create { window },
                        Err(e) => {
                            eprintln!("failed to create PiP window: {e}");
                            NewWindowResponse::Deny
                        }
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
    fn pip_labels_are_unique() {
        let (a, b) = (next_pip_label(), next_pip_label());
        assert_ne!(a, b);
        assert!(a.starts_with("pip-") && b.starts_with("pip-"));
    }

    #[test]
    fn only_about_blank_opens() {
        assert!(allow_new_window(&"about:blank".parse().unwrap()));
        assert!(!allow_new_window(&"https://example.com/".parse().unwrap()));
        assert!(!allow_new_window(&"about:blank#x".parse().unwrap()));
    }
}
