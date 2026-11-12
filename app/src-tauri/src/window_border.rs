//! The 1 px border Windows 11 draws around the undecorated main window.
//!
//! Without a title bar Windows paints that border in a neutral gray, which clashes with the
//! palette; `apply` sets it to `--line` (`#2e3454`) through DWM. Windows 10 has no such attribute:
//! the call fails, the gray border stays and the app runs as before.

use std::ffi::c_void;
use std::io::Write;

use windows_sys::Win32::Graphics::Dwm::{DWMWA_BORDER_COLOR, DwmSetWindowAttribute};

/// `--line` in `app/src/theme/tokens.css`.
const LINE: (u8, u8, u8) = (0x2e, 0x34, 0x54);

/// 0x00BBGGRR, as DWM wants it.
pub fn colorref(r: u8, g: u8, b: u8) -> u32 {
    u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16)
}

/// Sets the undecorated window's 1 px border to `--line` (#2e3454). A failure is logged and ignored.
pub fn apply(window: &tauri::WebviewWindow) {
    let hwnd = match window.hwnd() {
        Ok(hwnd) => hwnd,
        Err(err) => {
            let _ = writeln!(std::io::stderr(), "window: border colour not set: {err}");
            return;
        }
    };
    let value = colorref(LINE.0, LINE.1, LINE.2);
    // SAFETY: `hwnd` is the live main window and `value` outlives the call; the size passed is
    // that of the `u32` it points to.
    let hr = unsafe {
        DwmSetWindowAttribute(
            hwnd.0,
            DWMWA_BORDER_COLOR as u32,
            (&raw const value).cast::<c_void>(),
            size_of::<u32>() as u32,
        )
    };
    if hr < 0 {
        let _ = writeln!(
            std::io::stderr(),
            "window: border colour not set: HRESULT {hr:#010x}"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_token_as_colorref() {
        assert_eq!(colorref(0x2e, 0x34, 0x54), 0x0054_342E);
    }
}
