//! The first close-to-tray notice (audit N10, spec `docs/superpowers/specs/2026-11-14-tray-notice-design.md`).
//!
//! The first time ever that the X hides Nightjar instead of quitting, a silent Windows toast says it still runs in
//! the tray (and in the call), how to quit and where to change it. A marker file in the app's local data dir
//! (`tray-notice.v1`) records it, written before the toast: it never shows twice. Only an installed build reads or
//! writes it (`tauri dev` and a harness's `target\release` share the real data dir); the dry run only logs.

use std::io;
use std::path::{Path, PathBuf};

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
    hide: bool,
    dry_run: bool,
    installed: bool,
    decided: bool,
    seen: impl FnOnce() -> Seen,
) -> Step {
    if !hide {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::time::{SystemTime, UNIX_EPOCH};

    /// `decide` with a marker that counts its reads.
    fn run(hide: bool, dry: bool, installed: bool, decided: bool, seen: Seen) -> (Step, u32) {
        let reads = Cell::new(0);
        let step = decide(hide, dry, installed, decided, || {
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
        assert_eq!(run(true, false, true, false, Unreadable), (Step::Nothing, 1));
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
