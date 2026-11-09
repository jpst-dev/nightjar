use tauri::webview::NewWindowResponse;
use tauri::WebviewWindowBuilder;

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
                .on_new_window(|_url, _features| NewWindowResponse::Allow)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
