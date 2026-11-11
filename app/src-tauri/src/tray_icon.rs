//! Which of the tray's twelve icons to show: three call states, four sizes.

use tauri::image::Image;

/// The sizes drawn for the tray, smallest first.
const SIZES: [u32; 4] = [16, 20, 24, 32];
const BASE_SIZE: f64 = 16.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayState {
    Idle,
    Call,
    Muted,
}

pub fn tray_state(in_call: bool, muted: bool) -> TrayState {
    match (in_call, muted) {
        (false, _) => TrayState::Idle,
        (true, false) => TrayState::Call,
        (true, true) => TrayState::Muted,
    }
}

/// The smallest drawn size that covers the scale, so Windows scales the icon down, not up; above
/// 200 % no size covers it and the 32 px icon is scaled up.
pub fn tray_size(scale_factor: f64) -> u32 {
    if !scale_factor.is_finite() || scale_factor <= 0.0 {
        return SIZES[0];
    }
    let wanted = (BASE_SIZE * scale_factor).round();
    SIZES
        .into_iter()
        .find(|&size| f64::from(size) >= wanted)
        .unwrap_or(SIZES[SIZES.len() - 1])
}

/// The icon for a state; `size` is one of `tray_size`'s results (anything else gets 32 px).
pub fn tray_image(state: TrayState, size: u32) -> Image<'static> {
    match (state, size) {
        (TrayState::Idle, 16) => tauri::include_image!("icons/tray/tray-idle-16.png"),
        (TrayState::Idle, 20) => tauri::include_image!("icons/tray/tray-idle-20.png"),
        (TrayState::Idle, 24) => tauri::include_image!("icons/tray/tray-idle-24.png"),
        (TrayState::Idle, _) => tauri::include_image!("icons/tray/tray-idle-32.png"),
        (TrayState::Call, 16) => tauri::include_image!("icons/tray/tray-call-16.png"),
        (TrayState::Call, 20) => tauri::include_image!("icons/tray/tray-call-20.png"),
        (TrayState::Call, 24) => tauri::include_image!("icons/tray/tray-call-24.png"),
        (TrayState::Call, _) => tauri::include_image!("icons/tray/tray-call-32.png"),
        (TrayState::Muted, 16) => tauri::include_image!("icons/tray/tray-muted-16.png"),
        (TrayState::Muted, 20) => tauri::include_image!("icons/tray/tray-muted-20.png"),
        (TrayState::Muted, 24) => tauri::include_image!("icons/tray/tray-muted-24.png"),
        (TrayState::Muted, _) => tauri::include_image!("icons/tray/tray-muted-32.png"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_follows_the_call() {
        assert_eq!(tray_state(false, false), TrayState::Idle);
        assert_eq!(tray_state(false, true), TrayState::Idle);
        assert_eq!(tray_state(true, false), TrayState::Call);
        assert_eq!(tray_state(true, true), TrayState::Muted);
    }

    #[test]
    fn size_follows_the_scale() {
        assert_eq!(tray_size(1.0), 16);
        assert_eq!(tray_size(1.25), 20);
        assert_eq!(tray_size(1.5), 24);
        assert_eq!(tray_size(1.75), 32);
        assert_eq!(tray_size(2.0), 32);
        assert_eq!(tray_size(1.1), 20);
    }

    #[test]
    fn size_survives_a_bad_scale() {
        assert_eq!(tray_size(0.0), 16);
        assert_eq!(tray_size(-1.0), 16);
        assert_eq!(tray_size(f64::NAN), 16);
        assert_eq!(tray_size(f64::INFINITY), 16);
        assert_eq!(tray_size(3.0), 32);
    }

    #[test]
    fn every_state_has_every_size() {
        for state in [TrayState::Idle, TrayState::Call, TrayState::Muted] {
            for size in [16, 20, 24, 32] {
                let image = tray_image(state, size);
                assert_eq!((image.width(), image.height()), (size, size), "{state:?}");
            }
        }
    }
}
