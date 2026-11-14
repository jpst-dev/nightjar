//! Opens a chat link in the system browser. The page never opens a window of its own
//! (`on_new_window` denies every URL), so a link click comes here and goes to `ShellExecuteW`.
//! It also opens one fixed page, the Windows microphone privacy settings (`open_mic_settings`).

use std::ptr;

use windows_sys::Win32::UI::Shell::ShellExecuteW;
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

/// Longest URL the command opens, in characters.
const MAX_URL_CHARS: usize = 2048;
/// The only schemes opened, compared without case.
const SCHEMES: [&str; 2] = ["http://", "https://"];
/// Characters that never appear in an opened URL (besides whitespace and control characters).
const REFUSED: [char; 6] = ['"', '\'', '`', '<', '>', '\\'];
/// Harness only: with the value `1`, the command validates and logs the URL but opens nothing,
/// so an automated check never starts a browser (like `NIGHTJAR_PTT_ALLOW_INJECTED`).
const DRY_RUN_ENV: &str = "NIGHTJAR_OPEN_URL_DRY_RUN";
/// The only page `open_mic_settings` opens: Windows' microphone privacy settings.
const MIC_SETTINGS_URI: &str = "ms-settings:privacy-microphone";
/// Harness only: with the value `1`, `open_mic_settings` logs but opens nothing, so an automated
/// check never starts the Settings window (like `DRY_RUN_ENV`).
const MIC_SETTINGS_DRY_RUN_ENV: &str = "NIGHTJAR_MIC_SETTINGS_DRY_RUN";

/// Whether `url` may go to the system browser: `http`/`https` only, something after the scheme,
/// at most 2048 characters, and no whitespace, quote, backtick, angle bracket, backslash or
/// control character.
pub fn check_url(url: &str) -> Result<(), &'static str> {
    if url.chars().count() > MAX_URL_CHARS {
        return Err("url too long");
    }
    let scheme = SCHEMES
        .into_iter()
        .find(|s| {
            url.get(..s.len())
                .is_some_and(|p| p.eq_ignore_ascii_case(s))
        })
        .ok_or("url scheme not allowed")?;
    if url.len() == scheme.len() {
        return Err("url has nothing after the scheme");
    }
    if url
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || REFUSED.contains(&c))
    {
        return Err("url has a refused character");
    }
    Ok(())
}

/// The harness's dry run is on only for the exact value `1`.
fn dry_run(env_value: Option<&str>) -> bool {
    env_value == Some("1")
}

/// Opens a checked `http`/`https` URL in the system browser.
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    check_url(&url).map_err(str::to_owned)?;
    if dry_run(std::env::var(DRY_RUN_ENV).ok().as_deref()) {
        use std::io::Write;
        // Not `eprintln!`: a closed stderr must not panic the command.
        let _ = writeln!(std::io::stderr(), "open_url (dry run): {url}");
        return Ok(());
    }
    shell_open(&url)
}

/// Opens the fixed Windows microphone privacy page. It takes nothing from the page.
#[tauri::command]
pub fn open_mic_settings() -> Result<(), String> {
    if dry_run(std::env::var(MIC_SETTINGS_DRY_RUN_ENV).ok().as_deref()) {
        use std::io::Write;
        // Not `eprintln!`: a closed stderr must not panic the command.
        let _ = writeln!(
            std::io::stderr(),
            "open_mic_settings (dry run): {MIC_SETTINGS_URI}"
        );
        return Ok(());
    }
    shell_open(MIC_SETTINGS_URI)
}

/// Opens `target` with the shell's `open` verb.
fn shell_open(target: &str) -> Result<(), String> {
    let verb = wide("open");
    let file = wide(target);
    // SAFETY: both strings are null-terminated UTF-16 that outlive the call; the other pointers
    // are null, which ShellExecuteW accepts (no owner window, no parameters, default directory).
    let result = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            ptr::null(),
            ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    // The result is an HINSTANCE only for compatibility: a value of 32 or less is an error code.
    let code = result as isize;
    if code <= 32 {
        return Err(format!("ShellExecuteW failed ({code})"));
    }
    Ok(())
}

/// `s` as null-terminated UTF-16.
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_http_and_https() {
        assert_eq!(check_url("http://example.com"), Ok(()));
        assert_eq!(check_url("https://example.com/a?b=c#d"), Ok(()));
        assert_eq!(
            check_url("https://pt.wikipedia.org/wiki/Teste_(software)"),
            Ok(())
        );
    }

    #[test]
    fn scheme_is_case_insensitive() {
        assert_eq!(check_url("HTTP://example.com"), Ok(()));
        assert_eq!(check_url("HtTpS://example.com"), Ok(()));
    }

    #[test]
    fn refuses_other_schemes() {
        for url in [
            "javascript:alert(1)",
            "file:///c:/",
            "ftp://x",
            "mailto:a@b",
        ] {
            assert!(check_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn refuses_spaces_quotes_and_controls() {
        for c in [
            ' ', '"', '\'', '`', '<', '>', '\\', '\u{0007}', '\u{0000}', '\t',
        ] {
            let url = format!("https://example.com/a{c}b");
            assert!(check_url(&url).is_err(), "{url:?}");
        }
    }

    #[test]
    fn refuses_only_a_scheme() {
        assert!(check_url("http://").is_err());
        assert!(check_url("https://").is_err());
    }

    #[test]
    fn dry_run_only_for_one() {
        assert!(dry_run(Some("1")));
        assert!(!dry_run(None));
        assert!(!dry_run(Some("")));
        assert!(!dry_run(Some("0")));
        assert!(!dry_run(Some("true")));
        assert!(!dry_run(Some(" 1")));
    }

    #[test]
    fn mic_settings_target_is_fixed() {
        assert_eq!(MIC_SETTINGS_URI, "ms-settings:privacy-microphone");
    }

    #[test]
    fn mic_settings_dry_run_reads_its_env_var() {
        assert_eq!(MIC_SETTINGS_DRY_RUN_ENV, "NIGHTJAR_MIC_SETTINGS_DRY_RUN");
    }

    #[test]
    fn open_url_still_refuses_ms_settings() {
        assert!(check_url(MIC_SETTINGS_URI).is_err());
        assert!(check_url("MS-SETTINGS:privacy-microphone").is_err());
    }

    #[test]
    fn open_mic_settings_takes_no_argument() {
        let src = include_str!("open_url.rs");
        let code = &src[..src.find(concat!("#[cfg", "(test)]")).unwrap()];
        assert!(code.contains("pub fn open_mic_settings() -> Result<(), String>"));
        // Exactly two callers: open_url with a checked URL, open_mic_settings with the constant.
        assert_eq!(code.matches("shell_open(").count(), 3); // the definition + two calls
        assert!(code.contains("shell_open(&url)"));
        assert!(code.contains("shell_open(MIC_SETTINGS_URI)"));
    }

    #[test]
    fn lib_registers_open_mic_settings() {
        assert!(include_str!("lib.rs").contains("open_url::open_mic_settings"));
    }

    #[test]
    fn length_limit_is_2048() {
        let base = "https://example.com/";
        let ok = format!("{base}{}", "a".repeat(2048 - base.len()));
        assert_eq!(ok.chars().count(), 2048);
        assert_eq!(check_url(&ok), Ok(()));
        let long = format!("{ok}a");
        assert!(check_url(&long).is_err());
        // Counted in characters, not bytes: `é` is two bytes in UTF-8.
        let wide_ok = format!("https://{}", "é".repeat(2040));
        assert_eq!(wide_ok.chars().count(), 2048);
        assert_eq!(check_url(&wide_ok), Ok(()));
        assert!(check_url(&format!("{wide_ok}é")).is_err());
    }
}
