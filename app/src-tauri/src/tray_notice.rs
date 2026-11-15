//! The first close-to-tray notice (audit N10, spec `docs/superpowers/specs/2026-11-14-tray-notice-design.md`).
//!
//! The first time ever that the X hides Nightjar instead of quitting, a silent Windows toast says it still runs in
//! the tray (and in the call), how to quit and where to change it. A marker file in the app's local data dir
//! (`tray-notice.v1`) records it, written before the toast: it never shows twice. Only an installed build reads or
//! writes it (`tauri dev` and a harness's `target\release` share the real data dir); the dry run only logs.

use std::io;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::notify;
use crate::tray::CloseAction;
use crate::updater::is_installed;

/// In the app's local data dir: exists once the notice was shown (content `shown`).
const MARKER_FILE: &str = "tray-notice.v1";

/// What the marker says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Seen {
    /// No file: never shown.
    Absent,
    Shown,
    /// Something is there that cannot be read: counts as shown, so the notice can never repeat.
    Unreadable,
}

/// What one hide of the window does about the notice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Nothing,
    /// `NIGHTJAR_NOTIFY_DRY_RUN=1`: log only, no file touched.
    DryRun,
    /// `tauri dev` or a build that is not installed: logged once, no file touched.
    NotInstalled,
    /// Write the marker, then show the toast.
    Show,
}

/// The spec's table (D4). `hide` is the X's `CloseAction::Hide`; `decided` is set after the first hide of this
/// process; `seen` is read only when the table needs the marker.
fn decide(
    action: CloseAction,
    dry_run: bool,
    installed: bool,
    decided: bool,
    seen: impl FnOnce() -> Seen,
) -> Step {
    if action != CloseAction::Hide {
        Step::Nothing
    } else if dry_run {
        Step::DryRun
    } else if decided {
        Step::Nothing
    } else if !installed {
        Step::NotInstalled
    } else if seen() == Seen::Absent {
        Step::Show
    } else {
        Step::Nothing
    }
}

fn read_seen(path: &Path) -> Seen {
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_file() => Seen::Shown,
        Ok(_) => Seen::Unreadable,
        Err(e) if e.kind() == io::ErrorKind::NotFound => Seen::Absent,
        Err(_) => Seen::Unreadable,
    }
}

fn write_shown(path: &Path) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, "shown")
}

/// `name` is the product name ("Nightjar", or "Nightjar Teste" for the test build).
fn title(name: &str) -> String {
    format!("O {name} continua aberto na bandeja")
}

/// Never the room or the people: only whether the person is still in a call.
fn body(in_call: bool) -> &'static str {
    if in_call {
        "Você continua na chamada. Para sair, clique com o botão direito no ícone perto do relógio e escolha \
         Sair. Dá para mudar isso em Configurações → Voz e áudio."
    } else {
        "Fechar a janela não encerra o app. Para sair, clique com o botão direito no ícone perto do relógio e \
         escolha Sair. Dá para mudar isso em Configurações → Voz e áudio."
    }
}

fn log(msg: std::fmt::Arguments<'_>) {
    // Not `eprintln!`: a closed stderr (release build, no console) must not panic.
    let _ = writeln!(std::io::stderr(), "tray notice: {msg}");
}

/// Managed state (`lib.rs`, before the tray).
pub struct TrayNotice {
    /// Set by the first close of this process: the marker is read at most once.
    decided: AtomicBool,
    /// Not `tauri dev`, and the NSIS uninstaller sits next to the exe (the updater's test).
    installed: bool,
    /// `None` without a data dir: the notice then never shows.
    marker: Option<PathBuf>,
}

impl TrayNotice {
    pub fn new(app: &AppHandle) -> TrayNotice {
        let installed = !tauri::is_dev()
            && std::env::current_exe()
                .ok()
                .as_deref()
                .and_then(Path::parent)
                .is_some_and(is_installed);
        TrayNotice {
            decided: AtomicBool::new(false),
            installed,
            marker: app
                .path()
                .app_local_data_dir()
                .ok()
                .map(|dir| dir.join(MARKER_FILE)),
        }
    }
}

/// The X was handled (`tray::on_window_event`, after the hide): the notice, at most once ever.
pub fn after_close(app: &AppHandle, action: CloseAction, in_call: bool) {
    let Some(state) = app.try_state::<TrayNotice>() else {
        return;
    };
    let dry_run = notify::dry_run(std::env::var(notify::DRY_RUN_ENV).ok().as_deref());
    let decided = action == CloseAction::Hide && state.decided.swap(true, Ordering::SeqCst);
    let marker = state.marker.as_deref();
    let step = decide(action, dry_run, state.installed, decided, || {
        marker.map_or(Seen::Unreadable, read_seen)
    });
    match step {
        Step::Nothing => {}
        Step::DryRun => {
            let _ = writeln!(std::io::stderr(), "notify (dry run): tray notice");
        }
        Step::NotInstalled => log(format_args!("not installed")),
        Step::Show => {
            let Some(marker) = marker else {
                return;
            };
            // The marker first: a notice that cannot be recorded is not shown, so it never repeats.
            if let Err(e) = write_shown(marker) {
                log(format_args!("marker not written: {e}"));
                return;
            }
            // Silent (no sound name), and no extra: a click only dismisses it.
            let shown = app
                .notification()
                .builder()
                .title(notify::toast_field(
                    &title(&app.package_info().name),
                    notify::TITLE_MAX_CHARS,
                ))
                .body(notify::toast_field(body(in_call), notify::BODY_MAX_CHARS))
                .show();
            match shown {
                Ok(()) => log(format_args!("shown")),
                Err(e) => log(format_args!("toast failed: {e}")),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tray::close_action;
    use std::cell::Cell;
    use std::time::{SystemTime, UNIX_EPOCH};

    /// `decide` with a marker that counts its reads.
    fn run(hide: bool, dry: bool, installed: bool, decided: bool, seen: Seen) -> (Step, u32) {
        let reads = Cell::new(0);
        let step = decide(close_action(hide), dry, installed, decided, || {
            reads.set(reads.get() + 1);
            seen
        });
        (step, reads.get())
    }

    #[test]
    fn the_decision_table() {
        use Seen::{Absent, Shown, Unreadable};
        // Exit (closeToTray off, or no tray icon): nothing, whatever else holds.
        for dry in [false, true] {
            for installed in [false, true] {
                for decided in [false, true] {
                    assert_eq!(
                        run(false, dry, installed, decided, Absent),
                        (Step::Nothing, 0)
                    );
                }
            }
        }
        // Dry run: logs on every hide, in any build, and reads no file.
        assert_eq!(run(true, true, false, false, Absent), (Step::DryRun, 0));
        assert_eq!(run(true, true, true, false, Absent), (Step::DryRun, 0));
        assert_eq!(run(true, true, true, true, Absent), (Step::DryRun, 0));
        // `tauri dev` or a harness's target\release: logged once, no file.
        assert_eq!(
            run(true, false, false, false, Absent),
            (Step::NotInstalled, 0)
        );
        assert_eq!(run(true, false, false, true, Absent), (Step::Nothing, 0));
        // Installed: once per process, then only when the marker is absent.
        assert_eq!(run(true, false, true, true, Absent), (Step::Nothing, 0));
        assert_eq!(run(true, false, true, false, Shown), (Step::Nothing, 1));
        assert_eq!(
            run(true, false, true, false, Unreadable),
            (Step::Nothing, 1)
        );
        assert_eq!(run(true, false, true, false, Absent), (Step::Show, 1));
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "nightjar-tray-notice-{tag}-{}-{nanos}",
            std::process::id()
        ))
    }

    #[test]
    fn the_marker_round_trips() {
        let dir = temp_dir("marker");
        let path = dir.join(MARKER_FILE);
        assert_eq!(read_seen(&path), Seen::Absent); // no dir, no file
        write_shown(&path).unwrap(); // creates the dir
        assert_eq!(read_seen(&path), Seen::Shown);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "shown");
        // Any content counts as shown: the file's existence is the record.
        std::fs::write(&path, "").unwrap();
        assert_eq!(read_seen(&path), Seen::Shown);
        std::fs::remove_dir_all(&dir).unwrap();
        // Something there that cannot be read as a file (a directory): unreadable, never shown again.
        std::fs::create_dir_all(&path).unwrap();
        assert_eq!(read_seen(&path), Seen::Unreadable);
        assert!(write_shown(&path).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// What the notice's code may never do: a click target (`extra`, so `notify::on_click` would act on it), a
    /// sound, and any focus or input call. Built with `concat!` so this test's own source does not match.
    const FORBIDDEN: [&str; 7] = [
        concat!(".ex", "tra("),
        concat!(".so", "und("),
        concat!("show_", "main"),
        concat!("set_", "focus"),
        concat!("Send", "Input"),
        concat!("request_user_", "attention"),
        concat!("SetForeground", "Window"),
    ];

    #[test]
    fn the_notice_has_no_click_target_no_sound_and_no_focus_call() {
        let src = include_str!("tray_notice.rs");
        let code = &src[..src.find(concat!("#[cfg(", "test)]")).expect("test module")];
        for call in FORBIDDEN {
            assert!(!code.contains(call), "tray_notice.rs contains {call}");
        }
        assert!(code.contains(".builder()"));
        assert!(code.contains("notify::toast_field("));
    }

    #[test]
    fn a_click_on_the_notice_is_ignored_by_the_mention_handler() {
        use tauri::ipc::InvokeResponseBody;
        // The plugin reports a click with the shown notification's data; ours has no `channel_id`.
        for json in [
            r#"{"actionId":"tap","inputValue":null,
                "notification":{"id":0,"title":"O Nightjar continua aberto na bandeja","body":"b","extra":{}}}"#,
            r#"{"actionId":"tap","inputValue":null,"notification":{"id":0,"title":"t"}}"#,
        ] {
            let action: tauri_plugin_notification::ActionPerformed =
                InvokeResponseBody::Json(json.to_owned())
                    .deserialize()
                    .expect("an ActionPerformed");
            assert_eq!(crate::notify::channel_of(&action), None);
        }
    }

    #[test]
    fn the_close_path_asks_after_the_hide_and_lib_manages_the_state_first() {
        let tray = include_str!("tray.rs").replace("\r\n", "\n");
        let call = "tray_notice::after_close(app, action, in_call);";
        assert_eq!(
            tray.matches("tray_notice::").count(),
            1,
            "one call into the notice"
        );
        let at = tray.find(call).expect("the close path calls after_close");
        let hide = tray.find("CloseAction::Hide => {").expect("the Hide arm");
        let hidden = tray[hide..].find("window.hide()").expect("the hide") + hide;
        let exit = tray
            .find("CloseAction::Exit => request_quit(app),")
            .expect("the Exit arm");
        assert!(hidden < at && exit < at, "after_close runs after the match");
        let lib = include_str!("lib.rs");
        let managed = lib
            .find("app.manage(tray_notice::TrayNotice::new(app.handle()));")
            .expect("lib manages TrayNotice");
        let tray_setup = lib.find("app.manage(tray::setup(app.handle()));").unwrap();
        assert!(managed < tray_setup);
    }

    #[test]
    fn the_marker_file_name() {
        assert_eq!(MARKER_FILE, "tray-notice.v1");
    }

    #[test]
    fn the_texts() {
        assert_eq!(title("Nightjar"), "O Nightjar continua aberto na bandeja");
        assert_eq!(
            title("Nightjar Teste"),
            "O Nightjar Teste continua aberto na bandeja"
        );
        assert_eq!(
            body(false),
            "Fechar a janela não encerra o app. Para sair, clique com o botão direito no ícone perto do \
             relógio e escolha Sair. Dá para mudar isso em Configurações → Voz e áudio."
        );
        assert_eq!(
            body(true),
            "Você continua na chamada. Para sair, clique com o botão direito no ícone perto do relógio e \
             escolha Sair. Dá para mudar isso em Configurações → Voz e áudio."
        );
        // Nothing is cut by the toast's limits.
        for in_call in [false, true] {
            assert!(body(in_call).chars().count() <= 300);
        }
        assert!(title("Nightjar Teste").chars().count() <= 200);
    }
}
