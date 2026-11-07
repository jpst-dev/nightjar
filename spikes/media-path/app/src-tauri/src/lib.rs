// Spike app shell. Lab autorun (Task 5 debugging): when SPIKE_LAB_OUT is set, the
// page runs the encoder lab at startup and writes the report to that path.
#[tauri::command]
fn lab_autorun() -> bool {
    std::env::var_os("SPIKE_LAB_OUT").is_some()
}

#[tauri::command]
fn lab_cases() -> Option<String> {
    std::env::var("SPIKE_LAB_CASES").ok()
}

#[tauri::command]
fn write_lab_report(text: String) -> Result<(), String> {
    // Path comes only from the environment, never from the page.
    let path = std::env::var("SPIKE_LAB_OUT").map_err(|_| "SPIKE_LAB_OUT not set".to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![lab_autorun, lab_cases, write_lab_report])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
