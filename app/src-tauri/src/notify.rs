//! Windows notifications for mentions (plan 4d, D9/D10). The page decides when one shows
//! (`chat/notify.ts`) and calls `notify_mention`; the toast carries its channel id, and a click on
//! it comes back through the plugin's `on_action` handler, which brings the window up and tells the
//! page which chat to open (`notification-open`). Used from Rust only: the page has none of the
//! plugin's own permissions.

use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::{ActionPerformed, NotificationExt};

use crate::tray;

/// Longest toast title and body, in characters (the page already cuts the body at 140).
pub(crate) const TITLE_MAX_CHARS: usize = 200;
pub(crate) const BODY_MAX_CHARS: usize = 300;
/// Harness only: with the value `1`, `notify_mention` logs the channel id and shows nothing, so an
/// automated check never raises a real toast (like `NIGHTJAR_OPEN_URL_DRY_RUN`).
pub(crate) const DRY_RUN_ENV: &str = "NIGHTJAR_NOTIFY_DRY_RUN";
/// The toast's extra payload key that holds the chat to open on a click.
const CHANNEL_KEY: &str = "channel_id";
/// What the plugin reports for a click on the toast itself.
const TAP: &str = "tap";
/// The page's event: open this chat (`lib/notify.ts`).
const OPEN_EVENT: &str = "notification-open";
/// The toast's sound: Windows' default (D10). It must be set: with no sound name the plugin passes
/// none to `notify-rust`, and `tauri-winrt-notification` then writes `<audio silent="true"/>`, a
/// silent toast. "Default" parses to its `Sound::Default`, which leaves the `<audio>` element out.
const TOAST_SOUND: &str = "Default";

/// The first `max` characters (Unicode scalar values) of `s`; a character is never split.
pub fn truncate_chars(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

/// A toast title or body: control characters dropped (XML 1.0 refuses most of them, and the plugin
/// drops the failed toast silently on its thread), then cut at `max` characters.
pub(crate) fn toast_field(s: &str, max: usize) -> String {
    truncate_chars(
        &s.chars().filter(|c| !c.is_control()).collect::<String>(),
        max,
    )
}

/// The harness's dry run is on only for the exact value `1`.
pub(crate) fn dry_run(env_value: Option<&str>) -> bool {
    env_value == Some("1")
}

/// The chat a click on one of our toasts opens: only a click on the toast itself (`tap`), only
/// with a numeric `channel_id` in its extra payload.
pub fn channel_of(action: &ActionPerformed) -> Option<i64> {
    if action.action_id() != TAP {
        return None;
    }
    action.notification()?.extra().get(CHANNEL_KEY)?.as_i64()
}

fn log(msg: std::fmt::Arguments<'_>) {
    use std::io::Write;
    // Not `eprintln!`: a closed stderr (release build, no console) must not panic.
    let _ = writeln!(std::io::stderr(), "notify: {msg}");
}

/// Shows a mention's toast with Windows' default sound. The text is the page's (`toastText`),
/// without control characters and cut again here at 200 / 300 characters. The dry run logs only the channel id, never the text.
#[tauri::command]
pub fn notify_mention(
    app: AppHandle,
    channel_id: i64,
    title: String,
    body: String,
) -> Result<(), String> {
    if dry_run(std::env::var(DRY_RUN_ENV).ok().as_deref()) {
        use std::io::Write;
        // Not `eprintln!`: a closed stderr must not panic the command.
        let _ = writeln!(std::io::stderr(), "notify (dry run): channel {channel_id}");
        return Ok(());
    }
    app.notification()
        .builder()
        .title(toast_field(&title, TITLE_MAX_CHARS))
        .body(toast_field(&body, BODY_MAX_CHARS))
        .sound(TOAST_SOUND)
        .extra(CHANNEL_KEY, channel_id)
        .show()
        .map_err(|e| e.to_string())
}

/// Registers the click handler (in `setup`, so every toast reports its click). A click on one of
/// our toasts shows the main window without taking the focus (`tray::show_main_without_focus`)
/// and asks the page to open that chat; the page ignores a
/// channel it does not know. Runs on the plugin's thread, and only while the toast is on screen
/// (a toast already in the Action Center reports nothing).
pub fn on_click(app: &AppHandle) -> tauri_plugin_notification::Result<()> {
    let handle = app.clone();
    app.notification().on_action(move |action| {
        let Some(channel_id) = channel_of(action) else {
            return;
        };
        tray::show_main_without_focus(&handle);
        if let Err(e) = handle.emit(OPEN_EVENT, channel_id) {
            log(format_args!("open event not sent: {e}"));
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::ipc::InvokeResponseBody;

    /// An `ActionPerformed` as the plugin builds it on desktop (`actionId`, `inputValue`, and the
    /// shown notification's data), parsed from JSON.
    fn action(json: &str) -> ActionPerformed {
        InvokeResponseBody::Json(json.to_owned())
            .deserialize()
            .expect("an ActionPerformed")
    }

    /// What may never run on a toast click: tao's focus call (it can inject a left Alt key press
    /// that reaches a game in front), the input tricks behind it, the focusing `show_main`, and
    /// tao's attention request (it returns early while the window is the thread's active window,
    /// so it never flashed). A plain foreground request and `FlashWindowEx` are allowed. Built
    /// with `concat!` so this test's own source does not match.
    const FOCUS_CALLS: [&str; 6] = [
        concat!("set_", "focus"),
        concat!("Send", "Input"),
        concat!("keybd_", "event"),
        concat!("AttachThread", "Input"),
        concat!("show_", "main("),
        concat!("request_user_", "attention"),
    ];

    #[test]
    fn toast_click_never_reaches_a_focus_call() {
        let notify = include_str!("notify.rs");
        let tray = include_str!("tray.rs");
        let begin = concat!("// toast-path:", "begin");
        let end = concat!("// toast-path:", "end");
        let start = tray
            .find(begin)
            .expect("toast-path begin marker in tray.rs");
        let stop = tray.find(end).expect("toast-path end marker in tray.rs");
        assert!(start < stop);
        let toast_path = &tray[start..stop];
        assert!(toast_path.contains("fn show_main_without_focus("));
        assert!(toast_path.contains("SetForegroundWindow(hwnd)"));
        assert!(toast_path.contains("FlashWindowEx(&"));
        assert!(notify.contains("tray::show_main_without_focus(&handle)"));
        for call in FOCUS_CALLS {
            assert!(!notify.contains(call), "notify.rs contains {call}");
            assert!(!toast_path.contains(call), "the toast path contains {call}");
        }
    }

    #[test]
    fn truncate_counts_scalar_values() {
        assert_eq!(truncate_chars("abc", 5), "abc");
        assert_eq!(truncate_chars("abc", 3), "abc");
        assert_eq!(truncate_chars("abcd", 3), "abc");
        assert_eq!(truncate_chars("", 3), "");
        // A multi-byte character at the cut stays whole: `é` is two bytes, `😀` four.
        assert_eq!(truncate_chars("aéb", 2), "aé");
        assert_eq!(truncate_chars("éééé", 3), "ééé");
        assert_eq!(truncate_chars("a😀b", 2), "a😀");
        let long = "é".repeat(TITLE_MAX_CHARS + 1);
        assert_eq!(
            truncate_chars(&long, TITLE_MAX_CHARS).chars().count(),
            TITLE_MAX_CHARS
        );
        assert_eq!(TITLE_MAX_CHARS, 200);
        assert_eq!(BODY_MAX_CHARS, 300);
    }

    #[test]
    fn toast_field_drops_control_characters_before_the_cut() {
        assert_eq!(toast_field("a\u{0001}b\u{0007}", 10), "ab");
        assert_eq!(toast_field("a\u{0000}b\u{001b}c\u{007f}d", 10), "abcd");
        assert_eq!(toast_field("oi @jp", 10), "oi @jp");
        // The cut counts the characters left after the drop.
        assert_eq!(toast_field("\u{0001}\u{0002}abc", 2), "ab");
        assert_eq!(toast_field("a\u{0001}é😀b", 3), "aé😀");
    }

    #[test]
    fn toast_sound_is_windows_default() {
        // Without a sound name the toast is written with `<audio silent="true"/>`; "Default" is
        // the default sound (no `<audio>` element).
        assert_eq!(TOAST_SOUND, "Default");
    }

    #[test]
    fn channel_of_reads_tap_only() {
        let tap = action(
            r#"{"actionId":"tap","inputValue":null,
                "notification":{"id":7,"title":"t","extra":{"channel_id":42}}}"#,
        );
        assert_eq!(channel_of(&tap), Some(42));
        let other = action(
            r#"{"actionId":"reply","inputValue":null,
                "notification":{"id":7,"extra":{"channel_id":42}}}"#,
        );
        assert_eq!(channel_of(&other), None);
        let no_extra = action(r#"{"actionId":"tap","inputValue":null,"notification":{"id":7}}"#);
        assert_eq!(channel_of(&no_extra), None);
        let no_notification = action(r#"{"actionId":"tap","inputValue":null}"#);
        assert_eq!(channel_of(&no_notification), None);
        let not_a_number = action(
            r#"{"actionId":"tap","inputValue":null,
                "notification":{"id":7,"extra":{"channel_id":"42"}}}"#,
        );
        assert_eq!(channel_of(&not_a_number), None);
    }

    #[test]
    fn dry_run_reads_the_env_var() {
        assert_eq!(DRY_RUN_ENV, "NIGHTJAR_NOTIFY_DRY_RUN");
        assert!(dry_run(Some("1")));
        assert!(!dry_run(None));
        assert!(!dry_run(Some("")));
        assert!(!dry_run(Some("0")));
        assert!(!dry_run(Some("true")));
        assert!(!dry_run(Some(" 1")));
    }
}
