//! The app updates itself (plan 5a) through the official Tauri updater plugin, used from Rust only
//! like the notification plugin: the page has none of its permissions and calls the four commands
//! below. The endpoint and the public key are fixed in `tauri.conf.json` (`plugins.updater`).
//!
//! It works only in an installed release build: `tauri dev`, a `target\release\patio.exe` run by a
//! harness (an update from there would install over the user's real Nightjar) and
//! `NIGHTJAR_UPDATER_OFF=1` make every command answer `disabled`.
//!
//! Installing leaves the app without `RunEvent::Exit`: on Windows the plugin ends the process right
//! after it starts the installer (the one accepted exception to "never `std::process::exit`"). So
//! its exit hook (`before_exit`) does what `RunEvent::Exit` and the plugin's own default hook do:
//! the push-to-talk shutdown and `cleanup_before_exit` (the tray icon).

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{autostart, ptt};

/// Harness only: with the value `1`, the updater does nothing and logs `updater: off`.
const OFF_ENV: &str = "NIGHTJAR_UPDATER_OFF";
/// What the NSIS installer leaves next to the installed exe (confirmed by the plan's probe, Task 1);
/// a build run from `target\release` has none.
const UNINSTALLER: &str = "uninstall.exe";
/// Limit for the check's request.
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
/// Limit for the whole download (it covers the body): an installer over a slow connection.
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);

/// The commands' error codes (the page maps them; no text from here reaches the screen).
const DISABLED: &str = "disabled";
const NO_UPDATE: &str = "no_update";
const CHECK_FAILED: &str = "check_failed";
const DOWNLOAD_FAILED: &str = "download_failed";
const INSTALL_FAILED: &str = "install_failed";

/// The identifier of the "Nightjar Teste" build (`tauri.test.conf.json`). Installed beside the real
/// Nightjar, it must never fetch the real feed: an update would run the real installer.
pub const TEST_IDENTIFIER: &str = "dev.jpst.voiceapp.test";

/// Why the updater is off, or `None` when it works. The env var first (harnesses set it on any
/// build), then the test build, then `tauri dev` (its exe has no uninstaller either), then a build
/// that is not installed.
fn off_reason(
    is_dev: bool,
    installed: bool,
    off_env: Option<&str>,
    test_build: bool,
) -> Option<&'static str> {
    if off_env == Some("1") {
        Some("off")
    } else if test_build {
        Some("test build")
    } else if is_dev {
        Some("dev build")
    } else if !installed {
        Some("not installed")
    } else {
        None
    }
}

/// Only an installed release build that is not switched off (exact value `1`) and is not the test
/// build updates itself.
fn enabled(is_dev: bool, installed: bool, off_env: Option<&str>, test_build: bool) -> bool {
    off_reason(is_dev, installed, off_env, test_build).is_none()
}

/// "Installed" is tested, not assumed: the NSIS uninstaller sits next to the exe.
pub(crate) fn is_installed(exe_dir: &Path) -> bool {
    exe_dir.join(UNINSTALLER).is_file()
}

fn log(msg: std::fmt::Arguments<'_>) {
    use std::io::Write;
    // Not `eprintln!`: a closed stderr (release build, no console) must not panic.
    let _ = writeln!(std::io::stderr(), "updater: {msg}");
}

/// A plugin error for the log, never with a URL: a `reqwest` error carries the request's URL, and
/// a download is redirected by GitHub to a storage URL with a signed query. The causes follow.
fn describe(e: tauri_plugin_updater::Error) -> String {
    let e: Box<dyn std::error::Error> = match e {
        tauri_plugin_updater::Error::Reqwest(e) => Box::new(e.without_url()),
        e => Box::new(e),
    };
    let mut text = e.to_string();
    let mut source = e.source();
    while let Some(cause) = source {
        text.push_str(": ");
        text.push_str(&cause.to_string());
        source = cause.source();
    }
    text
}

/// What `updater_install` does when the plugin's `install` returns an error.
#[derive(Debug, PartialEq, Eq)]
enum InstallFailure {
    /// The hook ran: push-to-talk is shut down for good and the tray icon is gone, so the app
    /// restarts through the normal exit path.
    Restart,
    /// It failed before the hook (a signature that does not verify, a package it cannot read):
    /// the app is intact, the page is told.
    Report,
}

fn after_install_error(hook_ran: bool) -> InstallFailure {
    if hook_ran {
        InstallFailure::Restart
    } else {
        InstallFailure::Report
    }
}

fn download_timeout() -> Duration {
    DOWNLOAD_TIMEOUT
}

/// Whether the bytes downloaded for `old` (version, signature) also serve `new`: the same release.
fn keeps_bytes(old: (&str, &str), new: (&str, &str)) -> bool {
    old == new
}

/// The update found by the last check, and its verified bytes once downloaded.
struct Kept {
    update: Update,
    bytes: Option<Vec<u8>>,
}

/// The updater's state, managed by the app (`lib.rs`, before the window exists).
pub struct Updater {
    /// The app's identifier is the test build's (`TEST_IDENTIFIER`).
    test_build: bool,
    /// Whether the updater works, decided (and its reason logged) once per process.
    enabled: OnceLock<bool>,
    kept: Mutex<Option<Kept>>,
    /// Set by the exit hook: from then on the app cannot go on (`InstallFailure::Restart`).
    hook_ran: AtomicBool,
}

impl Updater {
    /// The state for the app with this identifier (its config's `identifier`).
    pub fn new(identifier: &str) -> Updater {
        Updater {
            test_build: identifier == TEST_IDENTIFIER,
            enabled: OnceLock::new(),
            kept: Mutex::new(None),
            hook_ran: AtomicBool::new(false),
        }
    }

    fn enabled(&self) -> bool {
        *self.enabled.get_or_init(|| {
            let installed = std::env::current_exe()
                .ok()
                .and_then(|exe| exe.parent().map(is_installed))
                .unwrap_or(false);
            let off_env = std::env::var(OFF_ENV).ok();
            let (is_dev, off_env) = (tauri::is_dev(), off_env.as_deref());
            if let Some(reason) = off_reason(is_dev, installed, off_env, self.test_build) {
                log(format_args!("{reason}"));
            }
            enabled(is_dev, installed, off_env, self.test_build)
        })
    }

    fn gate(&self) -> Result<(), String> {
        if self.enabled() {
            Ok(())
        } else {
            Err(DISABLED.into())
        }
    }

    /// The kept update. A poisoned lock still holds a whole value (every write is one assignment).
    fn kept(&self) -> MutexGuard<'_, Option<Kept>> {
        self.kept.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// The plugin's exit hook, run after the installer is written and right before it starts. It
/// replaces the plugin's default hook, which only calls `cleanup_before_exit`.
fn before_exit(app: &AppHandle) {
    if let Some(updater) = app.try_state::<Updater>() {
        updater.hook_ran.store(true, Ordering::SeqCst);
    }
    log(format_args!("installing"));
    // The same shutdown as `RunEvent::Exit`, which this exit never reaches: no hook stays behind.
    if let Some(ptt) = app.try_state::<ptt::Ptt>() {
        ptt.shutdown();
    }
    // The relaunch keeps this process's arguments: an `--autostart` instance whose window is open comes back
    // shown. Before the cleanup, which hides the window.
    autostart::remember_shown(app);
    // The plugin's default hook: removes the tray icon and hides the window.
    app.cleanup_before_exit();
}

#[derive(Serialize)]
pub struct Status {
    enabled: bool,
    version: String,
}

/// Whether this build updates itself, and the installed version (the settings show it).
#[tauri::command]
pub fn updater_status(app: AppHandle, updater: State<'_, Updater>) -> Status {
    Status {
        enabled: updater.enabled(),
        version: app.package_info().version.to_string(),
    }
}

/// Asks the endpoint for a newer version: its number, or `null`. The answer replaces any update
/// kept before; its bytes stay only when it is the same release. A failed check leaves the kept one
/// alone.
#[tauri::command]
pub async fn updater_check(
    app: AppHandle,
    updater: State<'_, Updater>,
) -> Result<Option<String>, String> {
    updater.gate()?;
    let hook_app = app.clone();
    let failed = |e: tauri_plugin_updater::Error| {
        log(format_args!("check failed: {}", describe(e)));
        CHECK_FAILED.to_owned()
    };
    let found = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        .on_before_exit(move || before_exit(&hook_app))
        .build()
        .map_err(failed)?
        .check()
        .await
        .map_err(failed)?;
    let version = found.as_ref().map(|update| update.version.clone());
    match &version {
        Some(version) => log(format_args!("found {version}")),
        None => log(format_args!("no update")),
    }
    let mut kept = updater.kept();
    let old = kept.take();
    *kept = found.map(|update| {
        let bytes = old
            .filter(|old| {
                keeps_bytes(
                    (&old.update.version, &old.update.signature),
                    (&update.version, &update.signature),
                )
            })
            .and_then(|old| old.bytes);
        Kept { update, bytes }
    });
    Ok(version)
}

/// Downloads the kept update and verifies its signature, keeps the bytes and returns its version.
#[tauri::command]
pub async fn updater_download(updater: State<'_, Updater>) -> Result<String, String> {
    updater.gate()?;
    let mut update = {
        let kept = updater.kept();
        let Some(kept) = kept.as_ref() else {
            return Err(NO_UPDATE.into());
        };
        kept.update.clone()
    };
    // The check's builder set its own limit on the update; the download's covers the whole body.
    update.timeout = Some(download_timeout());
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| {
        log(format_args!("download failed: {}", describe(e)));
        DOWNLOAD_FAILED.to_owned()
    })?;
    let mut kept = updater.kept();
    match kept.as_mut() {
        // Still the same release (a check may have run meanwhile).
        Some(kept)
            if keeps_bytes(
                (&kept.update.version, &kept.update.signature),
                (&update.version, &update.signature),
            ) =>
        {
            log(format_args!(
                "downloaded {}, {} bytes",
                update.version,
                bytes.len()
            ));
            kept.bytes = Some(bytes);
            Ok(update.version)
        }
        _ => {
            log(format_args!("download of {} superseded", update.version));
            Err(DOWNLOAD_FAILED.into())
        }
    }
}

/// Installs the kept bytes in the NSIS "passive" mode. On success the plugin starts the installer
/// and ends the process, so this never returns. Async on purpose: off the main thread,
/// `app.restart()` goes through the normal exit path (`RunEvent::Exit`).
#[tauri::command]
pub async fn updater_install(app: AppHandle, updater: State<'_, Updater>) -> Result<(), String> {
    updater.gate()?;
    // The bytes are taken: after a failure before the hook they are not tried again.
    let (update, bytes) = {
        let mut kept = updater.kept();
        let Some(kept) = kept.as_mut() else {
            return Err(NO_UPDATE.into());
        };
        let Some(bytes) = kept.bytes.take() else {
            return Err(NO_UPDATE.into());
        };
        (kept.update.clone(), bytes)
    };
    let Err(e) = update.install(&bytes) else {
        return Ok(());
    };
    match after_install_error(updater.hook_ran.load(Ordering::SeqCst)) {
        InstallFailure::Restart => {
            log(format_args!(
                "installer did not start: {}; restarting",
                describe(e)
            ));
            app.restart()
        }
        InstallFailure::Report => {
            log(format_args!("install failed: {}", describe(e)));
            Err(INSTALL_FAILED.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enabled_only_for_an_installed_release_build_that_is_not_switched_off() {
        assert!(enabled(false, true, None, false));
        assert!(!enabled(true, true, None, false)); // tauri dev
        assert!(!enabled(false, false, None, false)); // target\release\patio.exe run by a harness
        assert!(!enabled(false, true, Some("1"), false)); // NIGHTJAR_UPDATER_OFF=1
        assert!(enabled(false, true, Some("0"), false)); // only the exact value 1 switches it off
        assert!(enabled(false, true, Some(""), false));
    }

    #[test]
    fn test_build_is_off_even_when_installed() {
        // An installed "Nightjar Teste" would otherwise fetch the real feed and run the real installer.
        assert_eq!(off_reason(false, true, None, true), Some("test build"));
        assert!(!enabled(false, true, None, true));
    }

    #[test]
    fn off_env_still_wins_in_a_test_build() {
        assert_eq!(off_reason(false, true, Some("1"), true), Some("off"));
    }

    #[test]
    fn test_config_identifier_matches_the_updater_gate() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.test.conf.json")).expect("valid JSON");
        assert_eq!(conf["identifier"], TEST_IDENTIFIER);
        assert_eq!(conf["productName"], "Nightjar Teste");
        // A second lock: even with the gate gone, the test build would ask a closed local port, never the real feed.
        assert_eq!(
            conf["plugins"]["updater"]["endpoints"],
            serde_json::json!(["https://127.0.0.1:9/nightjar-teste-has-no-updates"])
        );
        assert!(Updater::new(TEST_IDENTIFIER).test_build);
        assert!(!Updater::new("dev.jpst.voiceapp").test_build);
    }

    #[test]
    fn installed_means_the_uninstaller_sits_next_to_the_exe() {
        let dir =
            std::env::temp_dir().join(format!("nightjar-updater-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!is_installed(&dir));
        std::fs::write(dir.join("uninstall.exe"), b"").unwrap();
        assert!(is_installed(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_exit_hook_shuts_push_to_talk_down_and_cleans_up() {
        // Our hook replaces the plugin's default: without both calls the hooks or a dead tray icon stay behind.
        let src = include_str!("updater.rs").replace("\r\n", "\n");
        let hook = src
            .split("fn before_exit")
            .nth(1)
            .expect("before_exit exists");
        let body = &hook[..hook.find("\n}\n").expect("end of before_exit")];
        assert!(body.contains(".shutdown()"));
        assert!(body.contains("cleanup_before_exit()"));
        // The window's visibility is read before the cleanup hides it.
        let remember = body
            .find("autostart::remember_shown(app)")
            .expect("before_exit remembers a shown window");
        assert!(remember < body.find("cleanup_before_exit()").unwrap());
    }

    #[test]
    fn our_code_never_ends_the_process_itself() {
        // Every file of `src/` (add a new module here when one is created).
        for (name, src) in [
            ("lib.rs", include_str!("lib.rs")),
            ("main.rs", include_str!("main.rs")),
            ("tray.rs", include_str!("tray.rs")),
            ("tray_icon.rs", include_str!("tray_icon.rs")),
            ("ptt.rs", include_str!("ptt.rs")),
            ("hotkeys.rs", include_str!("hotkeys.rs")),
            ("ptt_keys.rs", include_str!("ptt_keys.rs")),
            ("notify.rs", include_str!("notify.rs")),
            ("open_url.rs", include_str!("open_url.rs")),
            ("call_sounds.rs", include_str!("call_sounds.rs")),
            ("window_border.rs", include_str!("window_border.rs")),
            ("updater.rs", include_str!("updater.rs")),
            ("autostart.rs", include_str!("autostart.rs")),
        ] {
            let code: String = src
                .lines()
                .filter(|l| !l.trim_start().starts_with("//"))
                .collect();
            let needle = ["process", "::", "exit"].concat();
            assert!(!code.contains(&needle), "{name} calls process exit");
        }
    }

    #[test]
    fn a_download_gets_far_longer_than_a_check() {
        // A 20 s cap on the whole download failed every install on a slow connection.
        assert!(download_timeout() >= Duration::from_secs(300));
        assert!(download_timeout() > CHECK_TIMEOUT);
        let src = include_str!("updater.rs").replace("\r\n", "\n");
        let download = src
            .split("pub async fn updater_download")
            .nth(1)
            .expect("updater_download exists");
        let body = &download[..download.find("\n}\n").expect("end of updater_download")];
        assert!(body.contains("update.timeout = Some(download_timeout());"));
        let check = src
            .split("pub async fn updater_check")
            .nth(1)
            .expect("updater_check exists");
        let body = &check[..check.find("\n}\n").expect("end of updater_check")];
        assert!(body.contains(".timeout(CHECK_TIMEOUT)"));
    }

    #[test]
    fn a_check_that_finds_the_same_release_keeps_its_bytes() {
        assert!(keeps_bytes(("0.3.0", "sig-a"), ("0.3.0", "sig-a")));
        assert!(!keeps_bytes(("0.3.0", "sig-a"), ("0.4.0", "sig-a")));
        // The same number signed again is another package.
        assert!(!keeps_bytes(("0.3.0", "sig-a"), ("0.3.0", "sig-b")));
    }

    #[test]
    fn an_installer_that_did_not_start_restarts_the_app_only_after_the_hook() {
        // After the hook, push-to-talk is shut down for good and the tray icon is gone: the app cannot go on.
        assert_eq!(after_install_error(true), InstallFailure::Restart);
        // Before it (nothing kept, a signature that does not verify) the app is intact: report and go on.
        assert_eq!(after_install_error(false), InstallFailure::Report);
    }
}
