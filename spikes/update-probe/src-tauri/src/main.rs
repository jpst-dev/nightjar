// Throwaway probe: does Windows let an installed app download and run its own
// update installer? Everything is logged to %TEMP%\nightjar-update-probe.log and
// shown on the page. Never reused in the product.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::UpdaterExt;

#[derive(Default)]
struct ProbeLog(Mutex<Vec<String>>);

fn log(app: &AppHandle, msg: &str) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0);
    let line = format!("{secs:.3} {msg}");
    if let Some(state) = app.try_state::<ProbeLog>() {
        state.0.lock().unwrap().push(line.clone());
    }
    let path = std::env::temp_dir().join("nightjar-update-probe.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{line}");
    }
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
fn probe_log(state: State<'_, ProbeLog>) -> Vec<String> {
    state.0.lock().unwrap().clone()
}

async fn run_probe(app: AppHandle) {
    log(&app, &format!("probe: started, version {}", app.package_info().version));

    let hook_app = app.clone();
    let updater = match app
        .updater_builder()
        .on_before_exit(move || log(&hook_app, "probe: before exit hook"))
        .build()
    {
        Ok(u) => u,
        Err(e) => {
            log(&app, &format!("probe: check failed: {e}"));
            return;
        }
    };

    let update = match updater.check().await {
        Ok(Some(u)) => u,
        Ok(None) => {
            log(&app, "probe: no update");
            return;
        }
        Err(e) => {
            log(&app, &format!("probe: check failed: {e}"));
            return;
        }
    };
    log(&app, &format!("probe: check -> {}", update.version));

    let bytes = match update.download(|_chunk, _total| {}, || {}).await {
        Ok(b) => b,
        Err(e) => {
            log(&app, &format!("probe: download failed: {e}"));
            return;
        }
    };
    log(&app, &format!("probe: downloaded {} bytes", bytes.len()));

    // On Windows a successful install() starts the installer and exits the process
    // (the before-exit hook runs first); it only returns on error.
    if let Err(e) = update.install(bytes) {
        log(&app, &format!("probe: install returned error: {e}"));
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ProbeLog::default())
        .invoke_handler(tauri::generate_handler![app_version, probe_log])
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(run_probe(handle));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the update probe");
}
