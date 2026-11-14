//! Start with Windows (spec `docs/superpowers/specs/2026-11-14-autostart-design.md`): a value in the user's
//! `Run` key starts Nightjar at logon with `--autostart`, hidden in the tray and without the focus.
//!
//! Only an installed release build of the real app touches the registry (the updater's gate without its env
//! var, and only with the real identifier): `tauri dev`, a `target\release\patio.exe` run by a harness, the test
//! build ("Nightjar Teste") and the update harness's "Nightjar UpdTest" never read or write it. The flag itself
//! is honored in any build.
//!
//! The truth is the registry: on = our Run value exists and Windows has not disabled it (Task Manager ›
//! Inicializar writes `StartupApproved`, it never deletes the value). A marker file (`autostart.v1`, `on` or
//! `off`) applies the default once and brings the value back after a reinstall's uninstaller deleted it; it
//! is always written before the registry change it describes.

use std::ffi::{OsStr, OsString};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::tray;
use crate::updater::{TEST_IDENTIFIER, is_installed};

/// The flag the Run value passes: the app starts hidden in the tray.
pub const FLAG: &str = "--autostart";
/// The per-user Run key. Tauri's NSIS uninstaller deletes `RUN_VALUE` here on a real uninstall (not on an
/// update), so no hook of ours is needed.
pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Where Task Manager and Configurações do Windows › Aplicativos › Inicialização keep "disabled".
pub const APPROVED_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
/// The value's name: the product name, the one Tauri's uninstaller removes (`${PRODUCTNAME}`).
pub const RUN_VALUE: &str = "Nightjar";
/// The real app's identifier (`tauri.conf.json`): the only one that touches the registry.
const REAL_IDENTIFIER: &str = "dev.jpst.voiceapp";
/// In the app's local data dir: `on` or `off`, whether the Run value should exist.
const MARKER_FILE: &str = "autostart.v1";
/// In the app's local data dir: written by the updater's exit hook while the window is visible (the time, in
/// seconds), so the relaunch after the update shows the window even with `--autostart`.
const SHOWN_FILE: &str = "show-after-update";
/// How old `SHOWN_FILE` may be and still count (a passive install takes well under a minute).
const SHOWN_MAX_AGE_SECS: u64 = 600;
/// A clock that moved back a little still counts; a time far in the future does not.
const SHOWN_MAX_AHEAD_SECS: u64 = 60;

/// The commands' error codes (the page maps them; no text from here reaches the screen).
const UNAVAILABLE: &str = "unavailable";
const FAILED: &str = "failed";

fn log(msg: std::fmt::Arguments<'_>) {
    use std::io::Write;
    // Not `eprintln!`: a closed stderr (release build, no console) must not panic.
    let _ = writeln!(std::io::stderr(), "autostart: {msg}");
}

/// The Run value's data: the quoted exe path, then the flag. A Windows path never holds a `"`.
pub fn command_line(exe: &Path) -> OsString {
    let mut line = OsString::from("\"");
    line.push(exe);
    line.push("\" ");
    line.push(FLAG);
    line
}

/// Why the registry is left alone, or `None` in an installed release build of the real app. Another identifier
/// first ("Nightjar Teste", and the update harness's "Nightjar UpdTest", which installs itself and must never
/// write the real value), then `tauri dev`, then a build that is not installed.
fn off_reason(is_dev: bool, installed: bool, identifier: &str) -> Option<&'static str> {
    if identifier == TEST_IDENTIFIER {
        Some("test build")
    } else if identifier != REAL_IDENTIFIER {
        Some("other build")
    } else if is_dev {
        Some("dev build")
    } else if !installed {
        Some("not installed")
    } else {
        None
    }
}

/// Whether a Run value runs `command`: the exe path compared without case, quotes or slash direction, then the
/// arguments exactly (the flag is compared byte for byte at start-up).
fn same_command(value: &OsStr, command: &OsStr) -> bool {
    // A path that is not valid Unicode (never ours) is compared as it is.
    let (Some(value), Some(command)) = (value.to_str(), command.to_str()) else {
        return value == command;
    };
    match (split_command(value), split_command(command)) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// The exe path (lower case, backslashes) and the arguments (trimmed), as Windows splits the first argument: a
/// quoted path ends at the next quote and must be followed by a space; an unquoted one ends at the first space.
fn split_command(line: &str) -> Option<(String, &str)> {
    let line = line.trim();
    let (path, rest) = match line.strip_prefix('"') {
        Some(quoted) => {
            let end = quoted.find('"')?;
            let rest = &quoted[end + 1..];
            if !rest.is_empty() && !rest.starts_with(char::is_whitespace) {
                return None;
            }
            (&quoted[..end], rest)
        }
        None => line.split_at(line.find(char::is_whitespace).unwrap_or(line.len())),
    };
    if path.is_empty() {
        return None;
    }
    Some((path.replace('/', "\\").to_lowercase(), rest.trim()))
}

/// What the marker says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    On,
    Off,
}

impl Mark {
    /// Anything but `on` is `off`: a broken file never turns autostart on over the user.
    fn parse(text: &str) -> Mark {
        if text == "on" { Mark::On } else { Mark::Off }
    }

    fn text(self) -> &'static str {
        match self {
            Mark::On => "on",
            Mark::Off => "off",
        }
    }
}

/// What the start-up pass writes: the marker first (when `Some`), then the Run value.
#[derive(Debug, PartialEq, Eq)]
struct Plan {
    marker: Option<Mark>,
    write_value: bool,
}

/// The spec's start-up table. `marker` is `None` when the file does not exist (first start with this feature).
fn startup_plan(marker: Option<Mark>, value: Option<&OsStr>, command: &OsStr) -> Plan {
    match value {
        // A value under our name exists: the marker follows it; another command is repaired.
        Some(value) => Plan {
            marker: (marker != Some(Mark::On)).then_some(Mark::On),
            write_value: !same_command(value, command),
        },
        // First start with this feature: the default (on).
        None if marker.is_none() => Plan {
            marker: Some(Mark::On),
            write_value: true,
        },
        // `on` with no value: a reinstall's uninstaller deleted it. `off`: the user's choice.
        None => Plan {
            marker: None,
            write_value: marker == Some(Mark::On),
        },
    }
}

/// Whether Windows disabled the value: StartupApproved's first byte is odd (`03 …`); `02 …` and `06 …` are
/// enabled, and no value means enabled.
fn approved_disabled(bytes: Option<&[u8]>) -> bool {
    bytes
        .and_then(|b| b.first())
        .is_some_and(|first| first & 1 == 1)
}

/// How the main window starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Launch {
    /// Shown, as without autostart.
    Normal,
    /// Built with `visible(false)`: only the tray icon shows.
    Hidden,
    /// No tray icon to bring a hidden window back: shown, but built with `focused(false)`.
    Unfocused,
}

fn launch_mode(flag: bool, shown_before_update: bool, has_tray: bool) -> Launch {
    if !flag || shown_before_update {
        Launch::Normal
    } else if has_tray {
        Launch::Hidden
    } else {
        Launch::Unfocused
    }
}

/// Whether the command line carries `--autostart`.
pub fn has_flag<S: AsRef<OsStr>>(args: &[S]) -> bool {
    args.iter().any(|a| a.as_ref() == FLAG)
}

/// A second launch handed over by single instance: a manual one shows the window; one from the Run value
/// (Windows starting it while Nightjar already runs) does nothing.
pub fn second_launch_shows<S: AsRef<OsStr>>(args: &[S]) -> bool {
    !has_flag(args)
}

/// Whether `SHOWN_FILE`, written at `written` (seconds), still counts at `now`.
fn shown_fresh(written: u64, now: u64) -> bool {
    written <= now.saturating_add(SHOWN_MAX_AHEAD_SECS)
        && now.saturating_sub(written) <= SHOWN_MAX_AGE_SECS
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Writes `SHOWN_FILE` in `dir` with the time `now`.
fn write_shown(dir: &Path, now: u64) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(SHOWN_FILE), now.to_string())
}

/// Reads and removes `SHOWN_FILE` in `dir`: whether a fresh one was there.
fn take_shown(dir: &Path, now: u64) -> bool {
    let path = dir.join(SHOWN_FILE);
    let Ok(text) = std::fs::read_to_string(&path) else {
        return false;
    };
    if let Err(e) = std::fs::remove_file(&path) {
        log(format_args!("show-after-update not removed: {e}"));
    }
    text.trim()
        .parse::<u64>()
        .is_ok_and(|written| shown_fresh(written, now))
}

/// String and binary values under `HKEY_CURRENT_USER`. Absent (key or value) is `Ok(None)`; deleting an absent
/// value is `Ok(())`. Behind a trait so the unit tests never touch the real Run key.
trait Store {
    fn get_string(&self, key: &str, name: &str) -> io::Result<Option<OsString>>;
    fn get_bytes(&self, key: &str, name: &str) -> io::Result<Option<Vec<u8>>>;
    fn set_string(&self, key: &str, name: &str, value: &OsStr) -> io::Result<()>;
    fn delete(&self, key: &str, name: &str) -> io::Result<()>;
}

/// The marker file.
trait Marker {
    /// The file's text, or `None` when it does not exist.
    fn read(&self) -> io::Result<Option<String>>;
    fn write(&self, text: &str) -> io::Result<()>;
}

struct FileMarker(PathBuf);

impl Marker for FileMarker {
    fn read(&self) -> io::Result<Option<String>> {
        match std::fs::read_to_string(&self.0) {
            Ok(text) => Ok(Some(text)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    fn write(&self, text: &str) -> io::Result<()> {
        if let Some(dir) = self.0.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(&self.0, text)
    }
}

/// The marker as the start-up table reads it: a file that cannot be read counts as `off`.
fn read_marker(marker: &impl Marker) -> Option<Mark> {
    match marker.read() {
        Ok(text) => text.map(|t| Mark::parse(t.trim())),
        Err(e) => {
            log(format_args!("marker not read: {e}"));
            Some(Mark::Off)
        }
    }
}

/// On = the Run value exists and Windows has not disabled it.
fn is_on(store: &impl Store) -> io::Result<bool> {
    if store.get_string(RUN_KEY, RUN_VALUE)?.is_none() {
        return Ok(false);
    }
    let approved = store.get_bytes(APPROVED_KEY, RUN_VALUE)?;
    Ok(!approved_disabled(approved.as_deref()))
}

/// The start-up pass: the spec's table, marker first.
fn apply_startup(store: &impl Store, marker: &impl Marker, command: &OsStr) -> io::Result<Plan> {
    let value = store.get_string(RUN_KEY, RUN_VALUE)?;
    let plan = startup_plan(read_marker(marker), value.as_deref(), command);
    if let Some(mark) = plan.marker {
        marker.write(mark.text())?;
    }
    if plan.write_value {
        store.set_string(RUN_KEY, RUN_VALUE, command)?;
    }
    Ok(plan)
}

/// The switch in Configurações. The marker first: when it cannot be written, nothing changes. Both directions
/// delete Windows' StartupApproved value (absent = enabled), so "on" here is on there too.
fn set(store: &impl Store, marker: &impl Marker, command: &OsStr, on: bool) -> io::Result<()> {
    if on {
        marker.write(Mark::On.text())?;
        store.set_string(RUN_KEY, RUN_VALUE, command)?;
    } else {
        marker.write(Mark::Off.text())?;
        store.delete(RUN_KEY, RUN_VALUE)?;
    }
    store.delete(APPROVED_KEY, RUN_VALUE)
}

mod registry {
    use std::ffi::{OsStr, OsString};
    use std::io;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};

    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{
        HKEY_CURRENT_USER, REG_ROUTINE_FLAGS, REG_SZ, RRF_NOEXPAND, RRF_RT_REG_BINARY,
        RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ, RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW,
    };

    use super::Store;

    /// NUL-terminated UTF-16.
    pub(super) fn wide(s: &OsStr) -> Vec<u16> {
        s.encode_wide().chain(Some(0)).collect()
    }

    fn error(code: u32) -> io::Error {
        io::Error::from_raw_os_error(code as i32)
    }

    /// The registry under `HKEY_CURRENT_USER\<root>`; `root` is empty for the real thing. Only the one
    /// registry test sets a root (a throwaway `Software\NightjarTest-…`).
    pub(super) struct Hkcu {
        root: String,
    }

    impl Hkcu {
        pub(super) fn real() -> Hkcu {
            Hkcu {
                root: String::new(),
            }
        }

        #[cfg(test)]
        pub(super) fn under(root: &str) -> Hkcu {
            Hkcu {
                root: root.to_owned(),
            }
        }

        pub(super) fn path(&self, key: &str) -> Vec<u16> {
            if self.root.is_empty() {
                wide(OsStr::new(key))
            } else {
                wide(OsStr::new(&format!(r"{}\{key}", self.root)))
            }
        }

        /// The value's raw bytes of the type `flags` allows; `None` when the key or the value is absent.
        fn get(
            &self,
            key: &str,
            name: &str,
            flags: REG_ROUTINE_FLAGS,
        ) -> io::Result<Option<Vec<u8>>> {
            let (path, name) = (self.path(key), wide(OsStr::new(name)));
            // The value may grow between the size query and the read: a few tries.
            for _ in 0..4 {
                let mut size = 0u32;
                // SAFETY: both strings are NUL-terminated and alive; a null buffer asks only for the size.
                let code = unsafe {
                    RegGetValueW(
                        HKEY_CURRENT_USER,
                        path.as_ptr(),
                        name.as_ptr(),
                        flags,
                        std::ptr::null_mut(),
                        std::ptr::null_mut(),
                        &mut size,
                    )
                };
                match code {
                    ERROR_SUCCESS => {}
                    ERROR_FILE_NOT_FOUND => return Ok(None),
                    code => return Err(error(code)),
                }
                let mut data = vec![0u8; size as usize];
                // SAFETY: `data` holds `size` bytes, as the call is told.
                let code = unsafe {
                    RegGetValueW(
                        HKEY_CURRENT_USER,
                        path.as_ptr(),
                        name.as_ptr(),
                        flags,
                        std::ptr::null_mut(),
                        data.as_mut_ptr().cast(),
                        &mut size,
                    )
                };
                match code {
                    ERROR_SUCCESS => {
                        data.truncate(size as usize);
                        return Ok(Some(data));
                    }
                    ERROR_FILE_NOT_FOUND => return Ok(None),
                    ERROR_MORE_DATA => continue,
                    code => return Err(error(code)),
                }
            }
            Err(error(ERROR_MORE_DATA))
        }

        fn set(&self, key: &str, name: &str, kind: u32, data: &[u8]) -> io::Result<()> {
            let (path, name) = (self.path(key), wide(OsStr::new(name)));
            let len = u32::try_from(data.len()).map_err(|_| io::Error::other("value too long"))?;
            // SAFETY: both strings are NUL-terminated and alive; `data` holds `len` bytes. The call creates the
            // key when it is missing.
            let code = unsafe {
                RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    path.as_ptr(),
                    name.as_ptr(),
                    kind,
                    data.as_ptr().cast(),
                    len,
                )
            };
            if code == ERROR_SUCCESS {
                Ok(())
            } else {
                Err(error(code))
            }
        }

        /// Test only: an expandable string, as another tool could write the Run value.
        #[cfg(test)]
        pub(super) fn set_expand(&self, key: &str, name: &str, value: &OsStr) -> io::Result<()> {
            let bytes: Vec<u8> = wide(value).iter().flat_map(|u| u.to_le_bytes()).collect();
            self.set(
                key,
                name,
                windows_sys::Win32::System::Registry::REG_EXPAND_SZ,
                &bytes,
            )
        }

        /// Test only: a binary value, as Task Manager writes StartupApproved.
        #[cfg(test)]
        pub(super) fn set_bytes(&self, key: &str, name: &str, data: &[u8]) -> io::Result<()> {
            self.set(
                key,
                name,
                windows_sys::Win32::System::Registry::REG_BINARY,
                data,
            )
        }
    }

    impl Store for Hkcu {
        fn get_string(&self, key: &str, name: &str) -> io::Result<Option<OsString>> {
            // An expandable string is read as written (not expanded), so a value another tool wrote that way
            // compares as another command and is rewritten as a plain string.
            let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND;
            Ok(self.get(key, name, flags)?.map(|bytes| {
                let mut units: Vec<u16> = bytes
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|c| u16::from_le_bytes(*c))
                    .collect();
                while units.last() == Some(&0) {
                    units.pop();
                }
                OsString::from_wide(&units)
            }))
        }

        fn get_bytes(&self, key: &str, name: &str) -> io::Result<Option<Vec<u8>>> {
            self.get(key, name, RRF_RT_REG_BINARY)
        }

        fn set_string(&self, key: &str, name: &str, value: &OsStr) -> io::Result<()> {
            let bytes: Vec<u8> = wide(value).iter().flat_map(|u| u.to_le_bytes()).collect();
            self.set(key, name, REG_SZ, &bytes)
        }

        fn delete(&self, key: &str, name: &str) -> io::Result<()> {
            let (path, name) = (self.path(key), wide(OsStr::new(name)));
            // SAFETY: both strings are NUL-terminated and alive.
            match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, path.as_ptr(), name.as_ptr()) } {
                ERROR_SUCCESS | ERROR_FILE_NOT_FOUND => Ok(()),
                code => Err(error(code)),
            }
        }
    }
}

use registry::Hkcu;

/// What the registry work needs, present only where it is allowed.
struct Ready {
    command: OsString,
    marker: FileMarker,
}

/// Managed state (`lib.rs`, before the window): the start-up pass ran in `start`.
pub struct Autostart {
    ready: Option<Ready>,
}

impl Autostart {
    /// The gate, then the start-up pass. Never fails the app: problems are logged.
    pub fn start(app: &AppHandle) -> Autostart {
        let exe = std::env::current_exe().ok();
        let installed = exe
            .as_deref()
            .and_then(Path::parent)
            .is_some_and(is_installed);
        if let Some(reason) = off_reason(tauri::is_dev(), installed, &app.config().identifier) {
            log(format_args!("{reason}"));
            return Autostart { ready: None };
        }
        let (Some(exe), Ok(dir)) = (exe, app.path().app_local_data_dir()) else {
            log(format_args!("no exe path or data dir"));
            return Autostart { ready: None };
        };
        let ready = Ready {
            command: command_line(&exe),
            marker: FileMarker(dir.join(MARKER_FILE)),
        };
        match apply_startup(&Hkcu::real(), &ready.marker, &ready.command) {
            Ok(Plan {
                write_value: true, ..
            }) => log(format_args!("Run value written")),
            Ok(_) => {}
            Err(e) => log(format_args!("start-up pass failed: {e}")),
        }
        Autostart { ready: Some(ready) }
    }
}

/// How the main window starts: the command line, a fresh `SHOWN_FILE` (removed here) and the tray icon.
pub fn launch(app: &AppHandle) -> Launch {
    let args: Vec<OsString> = std::env::args_os().collect();
    let shown = app
        .path()
        .app_local_data_dir()
        .is_ok_and(|dir| take_shown(&dir, now_secs()));
    let mode = launch_mode(has_flag(&args), shown, tray::has_icon(app));
    match mode {
        Launch::Hidden => log(format_args!("starting hidden")),
        Launch::Unfocused => log(format_args!("no tray icon; showing without the focus")),
        Launch::Normal => {}
    }
    mode
}

/// The updater's exit hook, before the window is hidden: a visible window is shown again after the relaunch.
pub fn remember_shown(app: &AppHandle) {
    let visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if !visible {
        return;
    }
    let written = app
        .path()
        .app_local_data_dir()
        .map_err(|e| io::Error::other(e.to_string()))
        .and_then(|dir| write_shown(&dir, now_secs()));
    if let Err(e) = written {
        log(format_args!("show-after-update not written: {e}"));
    }
}

/// What Configurações shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Status {
    available: bool,
    on: bool,
}

fn status_of(ready: Option<&Ready>, store: &impl Store) -> Result<Status, String> {
    if ready.is_none() {
        return Ok(Status {
            available: false,
            on: false,
        });
    }
    is_on(store)
        .map(|on| Status {
            available: true,
            on,
        })
        .map_err(|e| {
            log(format_args!("read failed: {e}"));
            FAILED.to_owned()
        })
}

#[tauri::command]
pub fn autostart_status(state: State<'_, Autostart>) -> Result<Status, String> {
    status_of(state.ready.as_ref(), &Hkcu::real())
}

/// Turns it on or off; answers the state read back from the registry.
#[tauri::command]
pub fn autostart_set(state: State<'_, Autostart>, on: bool) -> Result<Status, String> {
    let Some(ready) = state.ready.as_ref() else {
        return Err(UNAVAILABLE.into());
    };
    let store = Hkcu::real();
    set(&store, &ready.marker, &ready.command, on).map_err(|e| {
        log(format_args!("set {on} failed: {e}"));
        FAILED.to_owned()
    })?;
    log(format_args!("set {on}"));
    status_of(Some(ready), &store)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::collections::HashMap;

    fn os(s: &str) -> OsString {
        OsString::from(s)
    }

    const EXE: &str = r"C:\Users\João Teixeira\AppData\Local\Nightjar\patio.exe";

    fn cmd() -> OsString {
        command_line(Path::new(EXE))
    }

    #[test]
    fn the_command_is_the_quoted_exe_path_and_the_flag() {
        assert_eq!(
            cmd(),
            os(r#""C:\Users\João Teixeira\AppData\Local\Nightjar\patio.exe" --autostart"#)
        );
        assert_eq!(
            command_line(Path::new(r"D:\Nightjar\patio.exe")),
            os(r#""D:\Nightjar\patio.exe" --autostart"#)
        );
    }

    #[test]
    fn only_an_installed_release_build_of_the_real_app_touches_the_registry() {
        let real = REAL_IDENTIFIER;
        assert_eq!(off_reason(false, true, real), None);
        assert_eq!(off_reason(true, true, real), Some("dev build"));
        assert_eq!(off_reason(false, false, real), Some("not installed")); // a harness's target\release
        assert_eq!(off_reason(false, true, TEST_IDENTIFIER), Some("test build")); // installed "Nightjar Teste"
        assert_eq!(off_reason(true, false, TEST_IDENTIFIER), Some("test build"));
        // The update harness installs "Nightjar UpdTest" and runs it: never the real value.
        assert_eq!(
            off_reason(false, true, "dev.jpst.voiceapp.updtest"),
            Some("other build")
        );
    }

    #[test]
    fn the_gate_names_the_real_identifier_and_no_other_config_has_it() {
        let id = |src: &str| -> serde_json::Value {
            serde_json::from_str::<serde_json::Value>(src).expect("valid JSON")["identifier"]
                .clone()
        };
        assert_eq!(id(include_str!("../tauri.conf.json")), REAL_IDENTIFIER);
        assert_eq!(id(include_str!("../tauri.test.conf.json")), TEST_IDENTIFIER);
        assert_ne!(
            id(include_str!("../tauri.updtest.conf.json")),
            REAL_IDENTIFIER
        );
    }

    #[test]
    fn the_marker_reads_on_only_from_on() {
        assert_eq!(Mark::parse("on"), Mark::On);
        assert_eq!(Mark::parse("off"), Mark::Off);
        assert_eq!(Mark::parse(""), Mark::Off);
        assert_eq!(Mark::parse("ON "), Mark::Off);
        assert_eq!(Mark::parse("garbage"), Mark::Off);
        assert_eq!(Mark::parse(Mark::On.text()), Mark::On);
        assert_eq!(Mark::parse(Mark::Off.text()), Mark::Off);
    }

    fn plan(marker: Option<Mark>, write_value: bool) -> Plan {
        Plan {
            marker,
            write_value,
        }
    }

    #[test]
    fn the_start_up_table() {
        let c = cmd();
        let other = os(r#""C:\Old\patio.exe" --autostart"#);
        use Mark::{Off, On};
        // First start with the feature (fresh install or an older install updated): the default.
        assert_eq!(startup_plan(None, None, &c), plan(Some(On), true));
        // A reinstall's uninstaller deleted the value: back.
        assert_eq!(startup_plan(Some(On), None, &c), plan(None, true));
        // Turned off in Configurações: stays off.
        assert_eq!(startup_plan(Some(Off), None, &c), plan(None, false));
        // Ours: nothing, the marker follows the value.
        assert_eq!(startup_plan(Some(On), Some(&c), &c), plan(None, false));
        assert_eq!(startup_plan(Some(Off), Some(&c), &c), plan(Some(On), false));
        assert_eq!(startup_plan(None, Some(&c), &c), plan(Some(On), false));
        // Another exe path (a reinstall elsewhere): repaired.
        assert_eq!(startup_plan(Some(On), Some(&other), &c), plan(None, true));
        assert_eq!(
            startup_plan(Some(Off), Some(&other), &c),
            plan(Some(On), true)
        );
        assert_eq!(startup_plan(None, Some(&other), &c), plan(Some(On), true));
        // The same command written differently is not rewritten.
        let cased =
            os(r#""c:\users\joão teixeira\APPDATA\local\nightjar\PATIO.EXE"  --autostart "#);
        assert_eq!(startup_plan(Some(On), Some(&cased), &c), plan(None, false));
    }

    #[test]
    fn the_same_command_ignores_path_case_and_quotes() {
        let c = cmd();
        assert!(same_command(&c, &c));
        assert!(same_command(
            &os(r#""C:/USERS/joão teixeira/AppData/Local/Nightjar/patio.exe" --autostart"#),
            &c
        ));
        let plain = command_line(Path::new(r"D:\Nightjar\patio.exe"));
        assert!(same_command(
            &os(r"d:\nightjar\patio.exe --autostart"),
            &plain
        ));
        // Windows reads `"…"--autostart` as one argument: not the flag.
        assert!(!same_command(
            &os(r#""D:\Nightjar\patio.exe"--autostart"#),
            &plain
        ));
        // The flag must stay exact: `has_flag` compares it byte for byte.
        assert!(!same_command(
            &os(r#""D:\Nightjar\patio.exe" --AUTOSTART"#),
            &plain
        ));
        assert!(!same_command(&os(r#""D:\Nightjar\patio.exe""#), &plain));
        assert!(!same_command(
            &os(r#""D:\Other\patio.exe" --autostart"#),
            &plain
        ));
        assert!(!same_command(
            &os(r#""D:\Nightjar\patio.exe --autostart"#),
            &plain
        )); // unclosed quote
        assert!(!same_command(&os(""), &plain));
    }

    #[test]
    fn startup_approved_first_byte_odd_is_disabled() {
        assert!(!approved_disabled(None));
        assert!(!approved_disabled(Some(&[])));
        assert!(!approved_disabled(Some(&[
            2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
        ])));
        assert!(!approved_disabled(Some(&[6, 0, 0, 0])));
        assert!(approved_disabled(Some(&[
            3, 0, 0, 0, 0x10, 0x20, 0, 0, 0, 0, 0, 0
        ])));
        assert!(approved_disabled(Some(&[1])));
        assert!(approved_disabled(Some(&[7, 0])));
    }

    #[test]
    fn the_launch_table() {
        use Launch::{Hidden, Normal, Unfocused};
        assert_eq!(launch_mode(false, false, true), Normal);
        assert_eq!(launch_mode(false, true, true), Normal);
        assert_eq!(launch_mode(false, false, false), Normal);
        assert_eq!(launch_mode(true, false, true), Hidden);
        // The relaunch after an update clicked in the open window.
        assert_eq!(launch_mode(true, true, true), Normal);
        assert_eq!(launch_mode(true, true, false), Normal);
        // No tray icon to bring a hidden window back.
        assert_eq!(launch_mode(true, false, false), Unfocused);
    }

    #[test]
    fn the_flag_and_a_second_launch() {
        assert!(has_flag(&[EXE, "--autostart"]));
        assert!(!has_flag(&[EXE]));
        assert!(!has_flag(&[EXE, "--autostart=1"]));
        assert!(!has_flag::<&str>(&[]));
        assert!(has_flag(&[os(EXE), os(FLAG)]));
        // Single instance hands the second launch's arguments over as strings.
        assert!(second_launch_shows(&[EXE.to_owned()]));
        assert!(!second_launch_shows(&[EXE.to_owned(), FLAG.to_owned()]));
    }

    #[test]
    fn show_after_update_counts_for_ten_minutes() {
        let now = 1_800_000_000;
        assert!(shown_fresh(now, now));
        assert!(shown_fresh(now - 600, now));
        assert!(!shown_fresh(now - 601, now));
        assert!(shown_fresh(now + 60, now));
        assert!(!shown_fresh(now + 61, now));
        assert!(!shown_fresh(0, now));
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "nightjar-autostart-{tag}-{}-{nanos}",
            std::process::id()
        ))
    }

    #[test]
    fn show_after_update_is_taken_once() {
        let dir = temp_dir("shown");
        let now = 1_800_000_000;
        assert!(!take_shown(&dir, now)); // no dir, no file
        write_shown(&dir, now - 30).unwrap();
        assert!(take_shown(&dir, now));
        assert!(!dir.join(SHOWN_FILE).exists());
        assert!(!take_shown(&dir, now));
        // Stale: removed, and it does not count.
        write_shown(&dir, now - 3600).unwrap();
        assert!(!take_shown(&dir, now));
        assert!(!dir.join(SHOWN_FILE).exists());
        // Garbage: removed, does not count.
        std::fs::write(dir.join(SHOWN_FILE), "x").unwrap();
        assert!(!take_shown(&dir, now));
        assert!(!dir.join(SHOWN_FILE).exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_file_marker_round_trips() {
        let dir = temp_dir("marker");
        let marker = FileMarker(dir.join(MARKER_FILE));
        assert_eq!(marker.read().unwrap(), None);
        assert_eq!(read_marker(&marker), None);
        marker.write("on").unwrap();
        assert_eq!(read_marker(&marker), Some(Mark::On));
        marker.write("off").unwrap();
        assert_eq!(read_marker(&marker), Some(Mark::Off));
        std::fs::remove_dir_all(&dir).unwrap();
        // A path that cannot be read as a file (a directory) counts as off.
        std::fs::create_dir_all(dir.join(MARKER_FILE)).unwrap();
        assert_eq!(read_marker(&marker), Some(Mark::Off));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A fake registry and marker that log every write, in order.
    #[derive(Default)]
    struct Fake {
        strings: RefCell<HashMap<(String, String), OsString>>,
        bytes: RefCell<HashMap<(String, String), Vec<u8>>>,
        marker: RefCell<Option<String>>,
        marker_fails: Cell<bool>,
        writes: RefCell<Vec<String>>,
    }

    impl Fake {
        fn with_value(value: &OsStr) -> Fake {
            let fake = Fake::default();
            fake.strings
                .borrow_mut()
                .insert((RUN_KEY.into(), RUN_VALUE.into()), value.to_owned());
            fake
        }

        fn disabled_in_task_manager(&self) {
            self.bytes.borrow_mut().insert(
                (APPROVED_KEY.into(), RUN_VALUE.into()),
                vec![3, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8],
            );
        }

        fn value(&self) -> Option<OsString> {
            self.strings
                .borrow()
                .get(&(RUN_KEY.into(), RUN_VALUE.into()))
                .cloned()
        }

        fn writes(&self) -> Vec<String> {
            self.writes.borrow().clone()
        }
    }

    impl Store for Fake {
        fn get_string(&self, key: &str, name: &str) -> io::Result<Option<OsString>> {
            Ok(self
                .strings
                .borrow()
                .get(&(key.into(), name.into()))
                .cloned())
        }

        fn get_bytes(&self, key: &str, name: &str) -> io::Result<Option<Vec<u8>>> {
            Ok(self.bytes.borrow().get(&(key.into(), name.into())).cloned())
        }

        fn set_string(&self, key: &str, name: &str, value: &OsStr) -> io::Result<()> {
            self.writes.borrow_mut().push(format!("set {key}"));
            self.strings
                .borrow_mut()
                .insert((key.into(), name.into()), value.to_owned());
            Ok(())
        }

        fn delete(&self, key: &str, name: &str) -> io::Result<()> {
            self.writes.borrow_mut().push(format!("delete {key}"));
            self.strings.borrow_mut().remove(&(key.into(), name.into()));
            self.bytes.borrow_mut().remove(&(key.into(), name.into()));
            Ok(())
        }
    }

    impl Marker for Fake {
        fn read(&self) -> io::Result<Option<String>> {
            Ok(self.marker.borrow().clone())
        }

        fn write(&self, text: &str) -> io::Result<()> {
            if self.marker_fails.get() {
                return Err(io::Error::other("marker write failed"));
            }
            self.writes.borrow_mut().push(format!("marker {text}"));
            *self.marker.borrow_mut() = Some(text.to_owned());
            Ok(())
        }
    }

    #[test]
    fn on_means_the_value_exists_and_windows_did_not_disable_it() {
        assert!(!is_on(&Fake::default()).unwrap());
        let fake = Fake::with_value(&cmd());
        assert!(is_on(&fake).unwrap());
        fake.disabled_in_task_manager();
        assert!(!is_on(&fake).unwrap());
    }

    #[test]
    fn the_first_start_writes_the_marker_then_the_value() {
        let fake = Fake::default();
        apply_startup(&fake, &fake, &cmd()).unwrap();
        assert_eq!(fake.writes(), ["marker on", &format!("set {RUN_KEY}")]);
        assert_eq!(fake.value(), Some(cmd()));
        // The next start changes nothing.
        apply_startup(&fake, &fake, &cmd()).unwrap();
        assert_eq!(fake.writes().len(), 2);
    }

    #[test]
    fn a_marker_that_cannot_be_written_applies_no_default() {
        let fake = Fake::default();
        fake.marker_fails.set(true);
        assert!(apply_startup(&fake, &fake, &cmd()).is_err());
        assert_eq!(fake.value(), None);
        assert!(fake.writes().is_empty());
    }

    #[test]
    fn turned_off_stays_off_across_starts() {
        let fake = Fake::default();
        apply_startup(&fake, &fake, &cmd()).unwrap();
        set(&fake, &fake, &cmd(), false).unwrap();
        assert_eq!(fake.value(), None);
        for _ in 0..3 {
            apply_startup(&fake, &fake, &cmd()).unwrap();
        }
        assert_eq!(fake.value(), None);
        assert!(!is_on(&fake).unwrap());
    }

    #[test]
    fn disabled_in_task_manager_stays_disabled_across_starts() {
        let fake = Fake::with_value(&cmd());
        *fake.marker.borrow_mut() = Some("on".into());
        fake.disabled_in_task_manager();
        apply_startup(&fake, &fake, &cmd()).unwrap();
        assert!(fake.writes().is_empty());
        assert!(!is_on(&fake).unwrap());
        // A repair after a move keeps Windows' "disabled" (keyed by the name, not the data).
        let other = os(r#""C:\Old\patio.exe" --autostart"#);
        let moved = Fake::with_value(&other);
        *moved.marker.borrow_mut() = Some("on".into());
        moved.disabled_in_task_manager();
        apply_startup(&moved, &moved, &cmd()).unwrap();
        assert_eq!(moved.value(), Some(cmd()));
        assert!(!is_on(&moved).unwrap());
    }

    #[test]
    fn a_reinstall_that_deleted_the_value_gets_it_back() {
        let fake = Fake::default();
        *fake.marker.borrow_mut() = Some("on".into());
        apply_startup(&fake, &fake, &cmd()).unwrap();
        assert_eq!(fake.writes(), [format!("set {RUN_KEY}")]);
        assert!(is_on(&fake).unwrap());
    }

    #[test]
    fn the_switch_writes_the_marker_first_and_clears_windows_disable() {
        let fake = Fake::default();
        *fake.marker.borrow_mut() = Some("off".into());
        fake.disabled_in_task_manager();
        set(&fake, &fake, &cmd(), true).unwrap();
        assert_eq!(
            fake.writes(),
            [
                "marker on".to_owned(),
                format!("set {RUN_KEY}"),
                format!("delete {APPROVED_KEY}")
            ]
        );
        assert!(is_on(&fake).unwrap());
        fake.writes.borrow_mut().clear();
        set(&fake, &fake, &cmd(), false).unwrap();
        assert_eq!(
            fake.writes(),
            [
                "marker off".to_owned(),
                format!("delete {RUN_KEY}"),
                format!("delete {APPROVED_KEY}")
            ]
        );
        assert!(!is_on(&fake).unwrap());
    }

    #[test]
    fn a_switch_whose_marker_cannot_be_written_changes_nothing() {
        let fake = Fake::with_value(&cmd());
        fake.marker_fails.set(true);
        assert!(set(&fake, &fake, &cmd(), false).is_err());
        assert_eq!(fake.value(), Some(cmd()));
        assert!(fake.writes().is_empty());
    }

    #[test]
    fn status_without_the_gate_is_unavailable_and_reads_nothing() {
        struct Panics;
        impl Store for Panics {
            fn get_string(&self, _: &str, _: &str) -> io::Result<Option<OsString>> {
                panic!("read the registry")
            }
            fn get_bytes(&self, _: &str, _: &str) -> io::Result<Option<Vec<u8>>> {
                panic!("read the registry")
            }
            fn set_string(&self, _: &str, _: &str, _: &OsStr) -> io::Result<()> {
                panic!("wrote the registry")
            }
            fn delete(&self, _: &str, _: &str) -> io::Result<()> {
                panic!("wrote the registry")
            }
        }
        assert_eq!(
            status_of(None, &Panics),
            Ok(Status {
                available: false,
                on: false
            })
        );
    }

    /// The one test on the real registry: only under a throwaway `HKCU\Software\NightjarTest-…`, removed at
    /// the end even when an assertion fails.
    struct ThrowawayKey(String);

    impl Drop for ThrowawayKey {
        fn drop(&mut self) {
            use windows_sys::Win32::System::Registry::{
                HKEY_CURRENT_USER, RegDeleteKeyW, RegDeleteTreeW,
            };
            assert!(self.0.starts_with(r"Software\NightjarTest-"));
            let path = registry::wide(OsStr::new(&self.0));
            // SAFETY: `path` is NUL-terminated and alive; it names only the throwaway key.
            unsafe {
                RegDeleteTreeW(HKEY_CURRENT_USER, path.as_ptr());
                RegDeleteKeyW(HKEY_CURRENT_USER, path.as_ptr());
            }
        }
    }

    #[test]
    fn hkcu_round_trips_under_a_throwaway_key() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = format!(r"Software\NightjarTest-{}-{nanos}", std::process::id());
        let key = ThrowawayKey(root.clone());
        let store = Hkcu::under(&root);
        assert_eq!(store.get_string(RUN_KEY, RUN_VALUE).unwrap(), None);
        assert_eq!(store.get_bytes(APPROVED_KEY, RUN_VALUE).unwrap(), None);
        store.delete(RUN_KEY, RUN_VALUE).unwrap(); // absent: fine
        store.set_string(RUN_KEY, RUN_VALUE, &cmd()).unwrap();
        assert_eq!(store.get_string(RUN_KEY, RUN_VALUE).unwrap(), Some(cmd()));
        assert!(is_on(&store).unwrap());
        store
            .set_bytes(
                APPROVED_KEY,
                RUN_VALUE,
                &[3, 0, 0, 0, 9, 9, 9, 9, 9, 9, 9, 9],
            )
            .unwrap();
        assert!(!is_on(&store).unwrap());
        let fake_marker = Fake::default();
        set(&store, &fake_marker, &cmd(), true).unwrap();
        assert_eq!(store.get_bytes(APPROVED_KEY, RUN_VALUE).unwrap(), None);
        assert!(is_on(&store).unwrap());
        set(&store, &fake_marker, &cmd(), false).unwrap();
        assert_eq!(store.get_string(RUN_KEY, RUN_VALUE).unwrap(), None);
        assert!(!is_on(&store).unwrap());
        // A REG_EXPAND_SZ under our name is read as written (not expanded), so the repair can rewrite it.
        let expand = os(r#""%LOCALAPPDATA%\Nightjar\patio.exe" --autostart"#);
        store.set_expand(RUN_KEY, RUN_VALUE, &expand).unwrap();
        assert_eq!(store.get_string(RUN_KEY, RUN_VALUE).unwrap(), Some(expand));
        *fake_marker.marker.borrow_mut() = Some("on".into());
        let plan = apply_startup(&store, &fake_marker, &cmd()).unwrap();
        assert!(plan.write_value);
        assert_eq!(store.get_string(RUN_KEY, RUN_VALUE).unwrap(), Some(cmd()));
        // The paths really are under the throwaway root.
        let path = String::from_utf16(&store.path(RUN_KEY)).unwrap();
        assert_eq!(path, format!("{root}\\{RUN_KEY}\0"));
        drop(key);
    }

    #[test]
    fn the_real_store_is_rooted_at_hkcu() {
        let path = String::from_utf16(&Hkcu::real().path(RUN_KEY)).unwrap();
        assert_eq!(path, "Software\\Microsoft\\Windows\\CurrentVersion\\Run\0");
    }

    #[test]
    fn the_value_name_is_the_product_name_the_uninstaller_removes() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid JSON");
        assert_eq!(conf["productName"], RUN_VALUE);
        // The test build's uninstaller removes "Nightjar Teste", never the real value.
        let test: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.test.conf.json")).expect("valid JSON");
        assert_ne!(test["productName"], RUN_VALUE);
        assert_eq!(test["identifier"], TEST_IDENTIFIER);
    }

    #[test]
    fn the_main_window_config_never_sets_visible() {
        // Hidden starts come from the builder (`lib.rs`); a `visible` in the config would apply to every start.
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid JSON");
        let main = &conf["app"]["windows"][0];
        assert_eq!(main["label"], "main");
        assert!(main.get("visible").is_none());
        assert!(main.get("focus").is_none());
    }

    #[test]
    fn lib_wires_the_launch_mode_and_the_second_launch() {
        let src = include_str!("lib.rs").replace("\r\n", "\n");
        assert!(src.contains("autostart::second_launch_shows(&args)"));
        // Hidden is unfocused too: without `focused(false)` wry asks WebView2 for the focus at creation.
        assert!(src.contains("Launch::Hidden => builder.visible(false).focused(false),"));
        assert!(src.contains("Launch::Unfocused => builder.focused(false)"));
        assert!(src.contains("autostart::Autostart::start(app.handle())"));
    }
}
