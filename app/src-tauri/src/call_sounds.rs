//! Call sounds: the harness switch that keeps agent checks silent. The player itself lives in the page.

/// Harness only: with the value `1`, the page plays no call sound, so an automated check never
/// makes a noise on the user's PC (like `NIGHTJAR_OPEN_URL_DRY_RUN`).
const DRY_RUN_ENV: &str = "NIGHTJAR_SOUNDS_DRY_RUN";

/// The harness's dry run is on only for the exact value `1`.
fn dry_run(env_value: Option<&str>) -> bool {
    env_value == Some("1")
}

/// Whether the page must skip every call sound; read on each call.
#[tauri::command]
pub fn call_sounds_dry_run() -> bool {
    dry_run(std::env::var(DRY_RUN_ENV).ok().as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dry_run_only_for_exact_one() {
        assert!(dry_run(Some("1")));
        assert!(!dry_run(None));
        assert!(!dry_run(Some("0")));
        assert!(!dry_run(Some("true")));
        assert!(!dry_run(Some(" 1")));
    }

    #[test]
    fn env_name_is_pinned() {
        assert_eq!(DRY_RUN_ENV, "NIGHTJAR_SOUNDS_DRY_RUN");
    }
}
