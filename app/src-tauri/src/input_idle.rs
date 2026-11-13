//! How long the PC has gone without keyboard or mouse input (online presence, "Ausente").
//!
//! A thread polls `GetLastInputInfo` every 2 s. Its `dwTime` is a tick count that wraps, and
//! `GetTickCount` is not available to us, so idle time is measured with an `Instant` taken when
//! `dwTime` last changed (at most the poll interval of error). The page asks through
//! `input_idle_secs`.
use std::mem::size_of;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::State;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

const POLL_INTERVAL: Duration = Duration::from_secs(2);

pub struct IdleClock {
    last_tick: Option<u32>,
    changed_at: Instant,
}

impl IdleClock {
    pub fn new(now: Instant) -> Self {
        Self {
            last_tick: None,
            changed_at: now,
        }
    }

    /// A tick different from the last one (a wrap-around included) is input: idle time restarts.
    /// The first observation also starts active.
    pub fn observe(&mut self, tick: u32, now: Instant) {
        if self.last_tick != Some(tick) {
            self.last_tick = Some(tick);
            self.changed_at = now;
        }
    }

    pub fn idle_for(&self, now: Instant) -> Duration {
        now.saturating_duration_since(self.changed_at)
    }
}

/// The managed state: the clock the polling thread feeds.
pub struct IdleState(Mutex<IdleClock>);

impl IdleState {
    /// Starts the polling thread.
    pub fn start() -> std::io::Result<std::sync::Arc<Self>> {
        let state = std::sync::Arc::new(Self(Mutex::new(IdleClock::new(Instant::now()))));
        let worker = state.clone();
        std::thread::Builder::new()
            .name("input-idle".into())
            .spawn(move || {
                loop {
                    if let Some(tick) = last_input_tick()
                        && let Ok(mut clock) = worker.0.lock()
                    {
                        clock.observe(tick, Instant::now());
                    }
                    std::thread::sleep(POLL_INTERVAL);
                }
            })?;
        Ok(state)
    }

    fn idle_secs(&self) -> u64 {
        self.0
            .lock()
            .map(|c| c.idle_for(Instant::now()).as_secs())
            .unwrap_or(0)
    }
}

fn last_input_tick() -> Option<u32> {
    let mut info = LASTINPUTINFO {
        cbSize: size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    // SAFETY: `info` is a valid LASTINPUTINFO with `cbSize` set, as the call requires.
    let ok = unsafe { GetLastInputInfo(&mut info) };
    (ok != 0).then_some(info.dwTime)
}

/// Seconds since the last keyboard or mouse input (as of the last 2 s poll).
#[tauri::command]
pub fn input_idle_secs(state: State<'_, std::sync::Arc<IdleState>>) -> u64 {
    state.idle_secs()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_observation_starts_active() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(t0);
        c.observe(5, t0);
        assert_eq!(c.idle_for(t0), Duration::ZERO);
    }

    #[test]
    fn unchanged_tick_accumulates_idle() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(t0);
        c.observe(5, t0);
        c.observe(5, t0 + Duration::from_secs(2));
        c.observe(5, t0 + Duration::from_secs(4));
        assert_eq!(
            c.idle_for(t0 + Duration::from_secs(4)),
            Duration::from_secs(4)
        );
    }

    #[test]
    fn changed_tick_resets() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(t0);
        c.observe(5, t0);
        c.observe(6, t0 + Duration::from_secs(10));
        assert_eq!(
            c.idle_for(t0 + Duration::from_secs(11)),
            Duration::from_secs(1)
        );
    }

    #[test]
    fn wrapped_tick_counts_as_change() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(t0);
        c.observe(u32::MAX, t0);
        c.observe(0, t0 + Duration::from_secs(8));
        assert_eq!(c.idle_for(t0 + Duration::from_secs(8)), Duration::ZERO);
    }
}
