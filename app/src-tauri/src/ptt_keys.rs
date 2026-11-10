//! pt-BR names of push-to-talk bindings for the settings screen ("Ctrl direito", "Botão lateral 1").

use windows_sys::Win32::UI::Input::KeyboardAndMouse::{MAPVK_VK_TO_CHAR, MapVirtualKeyW};

use crate::ptt::{Binding, MouseButton};

/// Name of a binding. Keys without a fixed name (punctuation, which moves between keyboard
/// layouts) are named by `layout_char`: the character the key types, if any.
pub fn key_name(binding: Binding, layout_char: impl Fn(u8) -> Option<char>) -> String {
    let vk = match binding {
        Binding::Mouse { button } => return mouse_name(button).to_owned(),
        Binding::Key { vk } => vk.get(),
    };
    if let Some(name) = fixed_name(vk) {
        return name.to_owned();
    }
    match vk {
        // Digits and letters: the code is the character.
        0x30..=0x39 | 0x41..=0x5A => char::from(vk).to_string(),
        0x60..=0x69 => format!("Num {}", vk - 0x60),
        0x70..=0x87 => format!("F{}", vk - 0x70 + 1),
        _ => match layout_char(vk) {
            Some(c) => c.to_uppercase().collect(),
            None => format!("Tecla {vk}"),
        },
    }
}

fn mouse_name(button: MouseButton) -> &'static str {
    match button {
        MouseButton::X1 => "Botão lateral 1",
        MouseButton::X2 => "Botão lateral 2",
        MouseButton::Middle => "Botão do meio",
    }
}

/// Keys named the same on every layout, by virtual-key code.
fn fixed_name(vk: u8) -> Option<&'static str> {
    Some(match vk {
        0x08 => "Backspace",
        0x09 => "Tab",
        0x0D => "Enter",
        0x10 => "Shift",
        0x11 => "Ctrl",
        0x12 => "Alt",
        0x13 => "Pause",
        0x14 => "Caps Lock",
        0x1B => "Esc",
        0x20 => "Espaço",
        0x21 => "Page Up",
        0x22 => "Page Down",
        0x23 => "End",
        0x24 => "Home",
        0x25 => "Seta para a esquerda",
        0x26 => "Seta para cima",
        0x27 => "Seta para a direita",
        0x28 => "Seta para baixo",
        0x2C => "Print Screen",
        0x2D => "Insert",
        0x2E => "Delete",
        0x5B => "Windows esquerdo",
        0x5C => "Windows direito",
        0x5D => "Menu",
        0x6A => "Num *",
        0x6B => "Num +",
        0x6D => "Num -",
        0x6E => "Num ,",
        0x6F => "Num /",
        0x90 => "Num Lock",
        0x91 => "Scroll Lock",
        0xA0 => "Shift esquerdo",
        0xA1 => "Shift direito",
        0xA2 => "Ctrl esquerdo",
        0xA3 => "Ctrl direito",
        0xA4 => "Alt esquerdo",
        0xA5 => "Alt direito",
        _ => return None,
    })
}

/// The character the key types on the current keyboard layout, if it is a visible one.
fn layout_char(vk: u8) -> Option<char> {
    // SAFETY: no pointers.
    let mapped = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_CHAR) };
    // The top bit only marks a dead key (´ ~ ^ on ABNT2); the character is in the low word.
    char::from_u32(mapped & 0xFFFF).filter(|c| !c.is_control() && !c.is_whitespace())
}

/// The name to show for a binding, e.g. `V`, `Ctrl direito`, `F13`, `Botão lateral 1`.
#[tauri::command]
pub fn ptt_key_name(binding: Binding) -> String {
    key_name(binding, layout_char)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ptt::MouseButton;
    use std::num::NonZeroU8;

    /// Name of a key on a keyboard whose layout gives no character for it.
    fn name_of_vk(vk: u8) -> String {
        let vk = NonZeroU8::new(vk).unwrap();
        key_name(Binding::Key { vk }, |_| None)
    }

    fn name_of_button(button: MouseButton) -> String {
        key_name(Binding::Mouse { button }, |_| None)
    }

    #[test]
    #[allow(non_snake_case)]
    fn name_of_vk_0x56_is_V() {
        assert_eq!(name_of_vk(0x56), "V");
    }

    #[test]
    fn name_of_rcontrol_is_ctrl_direito() {
        assert_eq!(name_of_vk(0xA3), "Ctrl direito");
        assert_eq!(name_of_vk(0xA2), "Ctrl esquerdo");
    }

    #[test]
    fn name_of_xbutton1_is_botao_lateral_1() {
        assert_eq!(name_of_button(MouseButton::X1), "Botão lateral 1");
        assert_eq!(name_of_button(MouseButton::X2), "Botão lateral 2");
        assert_eq!(name_of_button(MouseButton::Middle), "Botão do meio");
    }

    #[test]
    fn letters_digits_function_and_numpad_keys_are_named_by_range() {
        assert_eq!(name_of_vk(0x41), "A");
        assert_eq!(name_of_vk(0x5A), "Z");
        assert_eq!(name_of_vk(0x30), "0");
        assert_eq!(name_of_vk(0x39), "9");
        assert_eq!(name_of_vk(0x70), "F1");
        assert_eq!(name_of_vk(0x7C), "F13");
        assert_eq!(name_of_vk(0x87), "F24");
        assert_eq!(name_of_vk(0x60), "Num 0");
        assert_eq!(name_of_vk(0x69), "Num 9");
    }

    #[test]
    fn common_named_keys() {
        assert_eq!(name_of_vk(0x20), "Espaço");
        assert_eq!(name_of_vk(0x14), "Caps Lock");
        assert_eq!(name_of_vk(0xA1), "Shift direito");
        assert_eq!(name_of_vk(0xA4), "Alt esquerdo");
        assert_eq!(name_of_vk(0x26), "Seta para cima");
    }

    #[test]
    fn layout_keys_use_the_layout_character_in_upper_case() {
        // VK_OEM_1 is "ç" on ABNT2 and ";" on a US keyboard: the layout decides.
        let abnt2 = |vk| (vk == 0xBA).then_some('ç');
        let vk = NonZeroU8::new(0xBA).unwrap();
        assert_eq!(key_name(Binding::Key { vk }, abnt2), "Ç");
        assert_eq!(key_name(Binding::Key { vk }, |_| Some(';')), ";");
    }

    #[test]
    fn a_key_with_no_name_still_gets_a_label() {
        assert_eq!(name_of_vk(0xE9), "Tecla 233");
        // A fixed name wins over whatever the layout says.
        let vk = NonZeroU8::new(0x56).unwrap();
        assert_eq!(key_name(Binding::Key { vk }, |_| Some('x')), "V");
    }
}
