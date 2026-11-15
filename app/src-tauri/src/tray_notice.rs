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

/// One close of the main window, as `tray::on_window_event` handled it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Close {
    pub action: CloseAction,
    /// `window.hide()` succeeded (always `false` for `Exit`).
    pub hidden: bool,
    /// A quit was already pending (tray "Sair", or an earlier X with closeToTray off) before this close.
    pub quitting: bool,
}

impl Close {
    /// Only a close that really left the app running in the tray: it hid, and no quit is on its way.
    fn counts(self) -> bool {
        self.action == CloseAction::Hide && self.hidden && !self.quitting
    }
}

/// The spec's table (D4), in this order. `counts` is `Close::counts`; `decided` is whether an earlier counted close
/// of this process came first; `seen` is read only when the table needs the marker.
fn decide(
    counts: bool,
    dry_run: bool,
    installed: bool,
    decided: bool,
    seen: impl FnOnce() -> Seen,
) -> Step {
    if !counts {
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

/// The marker at `path`: a file (any content) is `Shown`; nothing there is `Absent`; anything else (a directory,
/// an error other than not found) is `Unreadable`.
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

/// What the close path does outside the decision: behind a trait so the tests see the order.
trait Effects {
    fn read_seen(&self) -> Seen;
    fn write_marker(&self) -> io::Result<()>;
    /// Queues the toast (the plugin shows it on a task of its own).
    fn show_toast(&self) -> Result<(), String>;
    fn log(&self, line: &str);
    fn log_dry_run(&self);
}

/// The table, then its effects: the marker first, and no toast when it cannot be written, so it never repeats.
/// `decided` is spent only by a close that counts.
fn on_close(decided: &AtomicBool, installed: bool, close: Close, dry_run: bool, fx: &impl Effects) {
    let counts = close.counts();
    let earlier = counts && decided.swap(true, Ordering::SeqCst);
    match decide(counts, dry_run, installed, earlier, || fx.read_seen()) {
        Step::Nothing => {}
        Step::DryRun => fx.log_dry_run(),
        Step::NotInstalled => fx.log("not installed"),
        Step::Show => {
            if let Err(e) = fx.write_marker() {
                fx.log(&format!("marker not written: {e}"));
                return;
            }
            match fx.show_toast() {
                Ok(()) => fx.log("toast queued"),
                Err(e) => fx.log(&format!("toast failed: {e}")),
            }
        }
    }
}

/// The real effects: the marker file and the plugin's toast.
struct Live<'a> {
    app: &'a AppHandle,
    /// `None` without a data dir: unreadable, and never written.
    marker: Option<&'a Path>,
    in_call: bool,
}

impl Effects for Live<'_> {
    fn read_seen(&self) -> Seen {
        self.marker.map_or(Seen::Unreadable, read_seen)
    }

    fn write_marker(&self) -> io::Result<()> {
        match self.marker {
            Some(path) => write_shown(path),
            None => Err(io::Error::other("no data dir")),
        }
    }

    /// Silent (no sound name), and no extra: a click only dismisses it.
    fn show_toast(&self) -> Result<(), String> {
        self.app
            .notification()
            .builder()
            .title(notify::toast_field(
                &title(&self.app.package_info().name),
                notify::TITLE_MAX_CHARS,
            ))
            .body(notify::toast_field(
                body(self.in_call),
                notify::BODY_MAX_CHARS,
            ))
            .show()
            .map_err(|e| e.to_string())
    }

    fn log(&self, line: &str) {
        log(format_args!("{line}"));
    }

    fn log_dry_run(&self) {
        let _ = writeln!(std::io::stderr(), "notify (dry run): tray notice");
    }
}

/// The X was handled (`tray::on_window_event`, after the hide): the notice, at most once ever.
pub fn after_close(app: &AppHandle, close: Close, in_call: bool) {
    let Some(state) = app.try_state::<TrayNotice>() else {
        return;
    };
    let dry_run = notify::dry_run(std::env::var(notify::DRY_RUN_ENV).ok().as_deref());
    let live = Live {
        app,
        marker: state.marker.as_deref(),
        in_call,
    };
    on_close(&state.decided, state.installed, close, dry_run, &live);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::time::{SystemTime, UNIX_EPOCH};

    /// `decide` with a marker that counts its reads. `hide` is a close that counts (`Close::counts`).
    fn run(hide: bool, dry: bool, installed: bool, decided: bool, seen: Seen) -> (Step, u32) {
        let reads = Cell::new(0);
        let step = decide(hide, dry, installed, decided, || {
            reads.set(reads.get() + 1);
            seen
        });
        (step, reads.get())
    }

    const HIDDEN: Close = Close {
        action: CloseAction::Hide,
        hidden: true,
        quitting: false,
    };

    #[test]
    fn a_close_counts_only_when_the_window_really_hid_and_no_quit_is_pending() {
        assert!(HIDDEN.counts());
        // The hide failed: the window is still on screen, the notice would be false.
        assert!(
            !Close {
                hidden: false,
                ..HIDDEN
            }
            .counts()
        );
        // A quit is pending (tray "Sair", or an X with closeToTray off): the app is about to exit.
        assert!(
            !Close {
                quitting: true,
                ..HIDDEN
            }
            .counts()
        );
        for hidden in [false, true] {
            for quitting in [false, true] {
                let exit = Close {
                    action: CloseAction::Exit,
                    hidden,
                    quitting,
                };
                assert!(!exit.counts());
            }
        }
    }

    /// Records what the close path does, in order.
    struct Fake {
        seen: Seen,
        write_fails: bool,
        show_fails: bool,
        events: RefCell<Vec<String>>,
    }

    impl Fake {
        fn new(seen: Seen) -> Fake {
            Fake {
                seen,
                write_fails: false,
                show_fails: false,
                events: RefCell::default(),
            }
        }

        fn events(&self) -> Vec<String> {
            self.events.borrow().clone()
        }

        fn push(&self, event: impl Into<String>) {
            self.events.borrow_mut().push(event.into());
        }
    }

    impl Effects for Fake {
        fn read_seen(&self) -> Seen {
            self.push("read");
            self.seen
        }

        fn write_marker(&self) -> io::Result<()> {
            self.push("write");
            if self.write_fails {
                Err(io::Error::other("disk full"))
            } else {
                Ok(())
            }
        }

        fn show_toast(&self) -> Result<(), String> {
            self.push("show");
            if self.show_fails {
                Err("no toast".into())
            } else {
                Ok(())
            }
        }

        fn log(&self, line: &str) {
            self.push(format!("log {line}"));
        }

        fn log_dry_run(&self) {
            self.push("dry run");
        }
    }

    #[test]
    fn the_first_counted_close_writes_the_marker_then_queues_the_toast() {
        let fake = Fake::new(Seen::Absent);
        let decided = AtomicBool::new(false);
        on_close(&decided, true, HIDDEN, false, &fake);
        assert_eq!(fake.events(), ["read", "write", "show", "log toast queued"]);
    }

    #[test]
    fn a_marker_that_cannot_be_written_shows_no_toast() {
        let fake = Fake {
            write_fails: true,
            ..Fake::new(Seen::Absent)
        };
        on_close(&AtomicBool::new(false), true, HIDDEN, false, &fake);
        assert_eq!(
            fake.events(),
            ["read", "write", "log marker not written: disk full"]
        );
    }

    #[test]
    fn a_failed_toast_is_logged_and_not_retried() {
        let fake = Fake {
            show_fails: true,
            ..Fake::new(Seen::Absent)
        };
        let decided = AtomicBool::new(false);
        on_close(&decided, true, HIDDEN, false, &fake);
        on_close(&decided, true, HIDDEN, false, &fake);
        assert_eq!(
            fake.events(),
            ["read", "write", "show", "log toast failed: no toast"]
        );
    }

    #[test]
    fn once_per_process_the_second_close_reads_nothing() {
        // The fake's marker stays absent: only the process's `decided` stops the second toast.
        let fake = Fake::new(Seen::Absent);
        let decided = AtomicBool::new(false);
        on_close(&decided, true, HIDDEN, false, &fake);
        on_close(&decided, true, HIDDEN, false, &fake);
        assert_eq!(fake.events(), ["read", "write", "show", "log toast queued"]);
        // Not installed: logged once.
        let dev = Fake::new(Seen::Absent);
        let decided = AtomicBool::new(false);
        on_close(&decided, false, HIDDEN, false, &dev);
        on_close(&decided, false, HIDDEN, false, &dev);
        assert_eq!(dev.events(), ["log not installed"]);
    }

    #[test]
    fn a_failed_hide_or_a_pending_quit_spends_nothing() {
        for close in [
            Close {
                hidden: false,
                ..HIDDEN
            },
            Close {
                quitting: true,
                ..HIDDEN
            },
            Close {
                action: CloseAction::Exit,
                hidden: false,
                quitting: false,
            },
        ] {
            let fake = Fake::new(Seen::Absent);
            let decided = AtomicBool::new(false);
            on_close(&decided, true, close, false, &fake);
            // Also in a dry run: a check sees no notice where the person would see none.
            on_close(&decided, true, close, true, &fake);
            assert!(fake.events().is_empty(), "{close:?}: {:?}", fake.events());
            // Not spent: the next close that really hides still shows it.
            on_close(&decided, true, HIDDEN, false, &fake);
            assert_eq!(
                fake.events(),
                ["read", "write", "show", "log toast queued"],
                "{close:?}"
            );
        }
    }

    #[test]
    fn the_dry_run_logs_every_counted_close_and_touches_no_file() {
        let fake = Fake::new(Seen::Absent);
        let decided = AtomicBool::new(false);
        on_close(&decided, true, HIDDEN, true, &fake);
        on_close(&decided, false, HIDDEN, true, &fake);
        assert_eq!(fake.events(), ["dry run", "dry run"]);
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
        // Compared without whitespace, so `cargo fmt`'s line breaks do not matter.
        let tray: String = include_str!("tray.rs")
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        let find = |s: &str| tray.find(s).unwrap_or_else(|| panic!("tray.rs has {s}"));
        assert_eq!(
            tray.matches("tray_notice::after_close(").count(),
            1,
            "one call into the notice"
        );
        let at = find("crate::tray_notice::after_close(app,close,in_call);");
        // The pending quit is read before this close can start one.
        let quitting =
            find("letquitting=tray.as_ref().is_some_and(|t|t.quitting.load(Ordering::SeqCst));");
        let hide = find("CloseAction::Hide=>{lethidden=window.hide()");
        let exit = find("CloseAction::Exit=>{request_quit(app);false}");
        let close = find("letclose=crate::tray_notice::Close{action,hidden,quitting,};");
        assert!(quitting < hide, "the pending quit is read before the match");
        assert!(hide < exit && exit < close && close < at);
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
