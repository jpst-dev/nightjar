//! Global hotkeys that toggle the mic mute and deafen during a call. The push-to-talk worker
//! (`ptt.rs`) matches them on its own hooks; this is only their state: which key does what, and
//! whether a key is held (one action per press, never on auto-repeat).
//!
//! An action fires only from a key-down the hook delivered. Reading a key's real state (the poll
//! of a held key, the idle reads that notice a hook Windows removed) never fires one.

use serde::{Deserialize, Serialize};

use crate::ptt::{Binding, IDLE_DOWN_POLLS, InputEvent, PttError};

/// What a hotkey does: the mic button (`mute`) or the audio button (`deafen`) of the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum HotkeyAction {
    Mute,
    Deafen,
}

/// Payload of the `hotkey` event, once per press.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct HotkeyEvent {
    pub action: HotkeyAction,
}

/// The keys `hotkeys_set` gets from the page; `null` is "no key".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
pub struct HotkeyBindings {
    pub mute: Option<Binding>,
    pub deafen: Option<Binding>,
}

#[derive(Debug)]
struct Slot {
    action: HotkeyAction,
    binding: Binding,
    /// Down, as far as we know: its next key-down is auto-repeat, not a press.
    held: bool,
    /// Idle reads in a row that found the key down with no event from the hook.
    idle_downs: u32,
    /// Held because the idle reads said so, and the hook has not delivered an event of the key since.
    suspect: bool,
}

/// The toggle keys and whether each is held. Exists only with at least one key.
#[derive(Debug)]
pub(crate) struct Toggles {
    slots: Vec<Slot>,
    keys: HotkeyBindings,
    /// Idle reads are off until the page sends the keys again: a key the idle reads marked held was
    /// missed by the fresh hook as well (injected input), so swapping the hook again would not help.
    idle_off: bool,
}

impl Toggles {
    /// `None` without any key; the same key for both is `Conflict`.
    pub(crate) fn new(keys: HotkeyBindings) -> Result<Option<Self>, PttError> {
        if keys.mute.is_some() && keys.mute == keys.deafen {
            return Err(PttError::Conflict);
        }
        let slots: Vec<Slot> = [
            (HotkeyAction::Mute, keys.mute),
            (HotkeyAction::Deafen, keys.deafen),
        ]
        .into_iter()
        .filter_map(|(action, binding)| {
            binding.map(|binding| Slot {
                action,
                binding,
                held: false,
                idle_downs: 0,
                suspect: false,
            })
        })
        .collect();
        Ok((!slots.is_empty()).then_some(Self {
            slots,
            keys,
            idle_off: false,
        }))
    }

    /// The keys as the page sent them.
    pub(crate) fn keys(&self) -> HotkeyBindings {
        self.keys
    }

    pub(crate) fn bindings(&self) -> impl Iterator<Item = Binding> + '_ {
        self.slots.iter().map(|slot| slot.binding)
    }

    /// Takes each key's real state as its held state: a key already down when the toggles are set
    /// (the one just chosen in "Definir tecla") must not fire on its auto-repeat.
    pub(crate) fn start_held(&mut self, is_down: impl Fn(Binding) -> bool) {
        for slot in &mut self.slots {
            slot.held = is_down(slot.binding);
        }
    }

    /// A key event from the hook. `ptt` is push-to-talk's key, which wins: a toggle on it never fires.
    pub(crate) fn on_input(
        &mut self,
        ev: InputEvent,
        ptt: Option<Binding>,
    ) -> Option<HotkeyAction> {
        if ptt == Some(ev.input) {
            return None;
        }
        let slot = self
            .slots
            .iter_mut()
            .find(|slot| slot.binding == ev.input)?;
        // The hook sees this key: whatever the idle reads counted is over.
        slot.suspect = false;
        slot.idle_downs = 0;
        if !ev.down {
            slot.held = false;
            return None;
        }
        if std::mem::replace(&mut slot.held, true) {
            return None;
        }
        Some(slot.action)
    }

    pub(crate) fn any_held(&self) -> bool {
        self.slots.iter().any(|slot| slot.held)
    }

    /// Reads the real state of each held key and releases the ones found up. Returns whether one of
    /// them was a key-up the hook missed, so the hook should go in again; a key the idle reads marked
    /// held (`suspect`) turns the idle reads off instead.
    pub(crate) fn poll_held(&mut self, is_down: impl Fn(Binding) -> bool) -> bool {
        let mut missed = false;
        for slot in self.slots.iter_mut().filter(|slot| slot.held) {
            if is_down(slot.binding) {
                continue;
            }
            slot.held = false;
            if std::mem::take(&mut slot.suspect) {
                self.idle_off = true;
            } else {
                missed = true;
            }
        }
        missed
    }

    /// Whether a key not held (and not push-to-talk's) is left for the idle reads to watch.
    pub(crate) fn idle_watch(&self, ptt: Option<Binding>) -> bool {
        !self.idle_off
            && self
                .slots
                .iter()
                .any(|slot| !slot.held && Some(slot.binding) != ptt)
    }

    /// One idle read of each watched key. Down on `IDLE_DOWN_POLLS` reads in a row with no event
    /// from the hook means the hook is gone: the key counts as held (no action) and this returns
    /// true, so the hook goes in again.
    pub(crate) fn idle_read(
        &mut self,
        is_down: impl Fn(Binding) -> bool,
        ptt: Option<Binding>,
    ) -> bool {
        if self.idle_off {
            return false;
        }
        let mut gone = false;
        for slot in &mut self.slots {
            if slot.held || Some(slot.binding) == ptt {
                continue;
            }
            if !is_down(slot.binding) {
                slot.idle_downs = 0;
                continue;
            }
            slot.idle_downs += 1;
            if slot.idle_downs >= IDLE_DOWN_POLLS {
                slot.idle_downs = 0;
                slot.held = true;
                slot.suspect = true;
                gone = true;
            }
        }
        gone
    }

    /// The idle reads stopped (a press, a capture, a re-install): their counts start over.
    pub(crate) fn reset_idle(&mut self) {
        for slot in &mut self.slots {
            slot.idle_downs = 0;
        }
    }

    /// The page sent the keys again: the idle reads are back on.
    pub(crate) fn idle_on(&mut self) {
        self.idle_off = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ptt::MouseButton;
    use std::num::NonZeroU8;

    const V: u8 = 0x56;
    const F13: u8 = 0x7C;
    const F14: u8 = 0x7D;

    fn key(vk: u8) -> Binding {
        Binding::Key {
            vk: NonZeroU8::new(vk).unwrap(),
        }
    }

    fn down(input: Binding) -> InputEvent {
        InputEvent { input, down: true }
    }

    fn up(input: Binding) -> InputEvent {
        InputEvent { input, down: false }
    }

    fn toggles(mute: Option<Binding>, deafen: Option<Binding>) -> Toggles {
        Toggles::new(HotkeyBindings { mute, deafen })
            .expect("no conflict")
            .expect("at least one key")
    }

    fn mute_f13_deafen_x2() -> Toggles {
        toggles(
            Some(key(F13)),
            Some(Binding::Mouse {
                button: MouseButton::X2,
            }),
        )
    }

    #[test]
    fn a_toggle_fires_once_per_press() {
        let mut t = mute_f13_deafen_x2();
        assert_eq!(t.on_input(down(key(F13)), None), Some(HotkeyAction::Mute));
        // Auto-repeat: more key-downs while held do nothing.
        assert_eq!(t.on_input(down(key(F13)), None), None);
        assert_eq!(t.on_input(down(key(F13)), None), None);
        assert_eq!(t.on_input(up(key(F13)), None), None);
        assert_eq!(t.on_input(down(key(F13)), None), Some(HotkeyAction::Mute));
        let x2 = Binding::Mouse {
            button: MouseButton::X2,
        };
        assert_eq!(t.on_input(down(x2), None), Some(HotkeyAction::Deafen));
        assert_eq!(t.on_input(up(x2), None), None);
    }

    #[test]
    fn other_keys_and_releases_fire_nothing() {
        let mut t = mute_f13_deafen_x2();
        assert_eq!(t.on_input(down(key(V)), None), None);
        assert_eq!(t.on_input(up(key(V)), None), None);
        assert_eq!(t.on_input(up(key(F13)), None), None);
        let x1 = Binding::Mouse {
            button: MouseButton::X1,
        };
        assert_eq!(t.on_input(down(x1), None), None);
        assert!(!t.any_held());
    }

    #[test]
    fn the_ptt_key_wins_over_a_toggle() {
        let mut t = toggles(Some(key(F13)), None);
        assert_eq!(t.on_input(down(key(F13)), Some(key(F13))), None);
        assert!(!t.any_held());
        // Not a conflict for the idle reads either: push-to-talk's own reads watch that key.
        assert!(!t.idle_watch(Some(key(F13))));
        assert!(t.idle_watch(None));
    }

    #[test]
    fn same_key_for_both_is_a_conflict() {
        let same = HotkeyBindings {
            mute: Some(key(F13)),
            deafen: Some(key(F13)),
        };
        assert_eq!(Toggles::new(same).err(), Some(PttError::Conflict));
        assert_eq!(PttError::Conflict.code(), "conflict");
    }

    #[test]
    fn no_keys_is_no_toggles() {
        assert!(matches!(Toggles::new(HotkeyBindings::default()), Ok(None)));
        let only_deafen = toggles(None, Some(key(F14)));
        assert_eq!(only_deafen.bindings().collect::<Vec<_>>(), [key(F14)]);
        assert_eq!(
            only_deafen.keys(),
            HotkeyBindings {
                mute: None,
                deafen: Some(key(F14))
            }
        );
    }

    #[test]
    fn a_key_held_when_the_toggles_are_set_does_not_fire_until_released() {
        let mut t = toggles(Some(key(F13)), None);
        t.start_held(|b| b == key(F13));
        assert!(t.any_held());
        // The held key's auto-repeat (the key that was just chosen in "Definir tecla").
        assert_eq!(t.on_input(down(key(F13)), None), None);
        assert_eq!(t.on_input(up(key(F13)), None), None);
        assert_eq!(t.on_input(down(key(F13)), None), Some(HotkeyAction::Mute));
    }

    #[test]
    fn poll_releases_a_held_key_and_reports_a_missed_key_up() {
        let mut t = mute_f13_deafen_x2();
        t.on_input(down(key(F13)), None);
        // Still down: nothing changes.
        assert!(!t.poll_held(|_| true));
        assert!(t.any_held());
        // Up without a key-up from the hook: released, and the hook should go in again.
        assert!(t.poll_held(|_| false));
        assert!(!t.any_held());
        assert_eq!(t.on_input(down(key(F13)), None), Some(HotkeyAction::Mute));
        // Nothing held: nothing to report.
        t.on_input(up(key(F13)), None);
        assert!(!t.poll_held(|_| false));
    }

    #[test]
    fn idle_reads_need_two_downs_and_never_fire() {
        let mut t = toggles(Some(key(F13)), None);
        assert!(t.idle_watch(None));
        assert!(
            !t.idle_read(|_| true, None),
            "one read could be a key-down on its way"
        );
        assert!(
            t.idle_read(|_| true, None),
            "the second read in a row: the hook is gone"
        );
        // The key now counts as held: no action, no more idle reads for it.
        assert!(t.any_held());
        assert!(!t.idle_watch(None));
        // A read with the key up starts the count over.
        let mut t = toggles(Some(key(F13)), None);
        assert!(!t.idle_read(|_| true, None));
        assert!(!t.idle_read(|_| false, None));
        assert!(!t.idle_read(|_| true, None));
        // An event of the key from the hook starts it over too.
        t.on_input(up(key(F13)), None);
        assert!(!t.idle_read(|_| true, None));
    }

    #[test]
    fn a_key_the_fresh_hook_misses_turns_idle_reads_off() {
        let mut t = toggles(Some(key(F13)), None);
        t.idle_read(|_| true, None);
        assert!(t.idle_read(|_| true, None));
        // The re-installed hook missed the key-up as well: injected input, not a dropped hook.
        // No second re-install, and no more idle reads for these toggles.
        assert!(!t.poll_held(|_| false));
        assert!(!t.idle_watch(None));
        assert!(!t.idle_read(|_| true, None));
        assert!(!t.idle_read(|_| true, None));
        assert!(!t.any_held());
        // The toggles still fire on hook events.
        assert_eq!(t.on_input(down(key(F13)), None), Some(HotkeyAction::Mute));
        // The page sending the keys again turns the reads back on.
        t.idle_on();
        assert!(!t.idle_watch(None), "held by the press above");
        t.on_input(up(key(F13)), None);
        assert!(t.idle_watch(None));
    }

    #[test]
    fn a_suspect_key_seen_by_the_hook_was_a_real_drop() {
        let mut t = toggles(Some(key(F13)), None);
        t.idle_read(|_| true, None);
        t.idle_read(|_| true, None);
        // The fresh hook delivers the key-up: the hook really was gone; idle reads stay on.
        assert_eq!(t.on_input(up(key(F13)), None), None);
        assert!(!t.any_held());
        assert!(t.idle_watch(None));
    }

    #[test]
    fn hotkey_json_matches_the_page_shape() {
        let json = |action| serde_json::to_string(&HotkeyEvent { action }).unwrap();
        assert_eq!(json(HotkeyAction::Mute), r#"{"action":"mute"}"#);
        assert_eq!(json(HotkeyAction::Deafen), r#"{"action":"deafen"}"#);
        let parsed: HotkeyBindings =
            serde_json::from_str(r#"{"mute":{"kind":"key","vk":124},"deafen":null}"#).unwrap();
        assert_eq!(
            parsed,
            HotkeyBindings {
                mute: Some(key(F13)),
                deafen: None
            }
        );
    }
}
