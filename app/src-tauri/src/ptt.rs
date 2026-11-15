//! Global push-to-talk for Windows: low-level keyboard/mouse hooks report the press and release of
//! one chosen key or mouse button to the page as the `ptt` event (`{ "pressed": bool }`).
//!
//! Two threads. The hook thread installs the hooks, pumps messages and owns the guard that removes
//! them. Its callbacks run for every keyboard or mouse event of the whole PC, so they only hand
//! the raw event to a bounded queue and return `CallNextHookEx`: never swallowed, never waiting.
//! The worker thread owns everything else: the binding, the pressed state, the capture of the next
//! key (only with a Nightjar window in front), the poll that releases a key whose key-up was
//! missed, the idle read that notices a hook Windows removed while the key was up (the key
//! reads down but no press came), the re-install of hooks Windows dropped (bounded; a final
//! failure is the `ptt_hook_lost` event), and the hook thread itself, which runs above normal
//! priority.
//! Hooks exist only while a binding is set or a capture is pending.
//!
//! The same worker serves the mute and deafen hotkeys (`hotkeys.rs`): their keys are two more
//! bindings on the same hooks (one hook per device for all three), each fresh key-down of one is
//! the `hotkey` event, and when the re-install gives up they go too (`hotkeys_lost`).

use std::cell::Cell;
use std::io;
use std::marker::PhantomData;
use std::num::NonZeroU8;
use std::ptr;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TryRecvError, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle, Thread};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::async_runtime::{Sender as ReplySender, channel as reply_channel};

use crate::hotkeys::{HotkeyAction, HotkeyBindings, Toggles};
#[cfg(debug_assertions)]
use windows_sys::Win32::Foundation::GetLastError;
use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::{
    GetCurrentThread, GetCurrentThreadId, SetThreadPriority, THREAD_PRIORITY_HIGHEST,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_ESCAPE, VK_MBUTTON, VK_XBUTTON1, VK_XBUTTON2,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId, HC_ACTION, HHOOK,
    HOOKPROC, KBDLLHOOKSTRUCT, LLKHF_INJECTED, LLMHF_INJECTED, MSG, MSLLHOOKSTRUCT, PM_NOREMOVE,
    PeekMessageW, PostQuitMessage, PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx,
    WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_QUIT,
    WM_SYSKEYDOWN, WM_SYSKEYUP, WM_USER, WM_XBUTTONDOWN, WM_XBUTTONUP, XBUTTON1, XBUTTON2,
};

/// Raw events and requests waiting for the worker. The worker spends microseconds on each, so the
/// queue only fills if the worker is stuck; the callbacks then drop events instead of waiting.
const QUEUE_CAPACITY: usize = 256;
/// How often the key's real state is read while it is pressed.
const POLL_INTERVAL: Duration = Duration::from_millis(100);
/// Longest wait for the hook thread after WM_QUIT. It ends at once unless it is inside another
/// program's slow hook (`CallNextHookEx`); it is then left to end on its own.
const HOOK_STOP_WAIT: Duration = Duration::from_secs(1);
/// Longest wait for the worker when the app exits; covers a `HOOK_STOP_WAIT` it may be inside.
const SHUTDOWN_WAIT: Duration = Duration::from_millis(1500);
/// Harness only: with the value `1`, the hooks also accept injected (`SendInput`) events, the
/// only kind an automated check can produce (`app/scripts/ptt-input.ps1`).
const ALLOW_INJECTED_ENV: &str = "NIGHTJAR_PTT_ALLOW_INJECTED";
/// Installs tried, one after the other, to bring back a hook Windows dropped.
const REINSTALL_ATTEMPTS: u32 = 3;
/// Wait between two of those installs.
const REINSTALL_RETRY: Duration = Duration::from_millis(500);
/// A hook thread that ends on its own again within this time of the last ending is the same
/// trouble going on, so its endings count against `REINSTALL_ATTEMPTS` together.
const ENDED_WINDOW: Duration = Duration::from_secs(10);
/// After a poll found the pressed key up, how long its key-up may still be on its way from the
/// hook (the key state can change before the hook's event reaches the worker). The key-up
/// arriving in this time proves the hook alive and cancels the re-install.
const MISSED_KEY_UP_GRACE: Duration = Duration::from_millis(50);
/// How often the bound key's real state is read while it is not pressed, to notice a hook
/// Windows removed without a word (it does so with a low-level hook that answers late).
const IDLE_POLL_INTERVAL: Duration = Duration::from_millis(250);
/// Idle reads in a row that must find the key down, with no press from the hook, before the
/// hook counts as gone. One read could be a key-down still on its way.
pub(crate) const IDLE_DOWN_POLLS: u32 = 2;

/// What push-to-talk is bound to. Same JSON as the page's `PttBinding`:
/// `{"kind":"key","vk":86}` or `{"kind":"mouse","button":"x1"|"x2"|"middle"}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Binding {
    /// A Windows virtual-key code, 1 to 255. Left and right Ctrl/Shift/Alt have their own codes.
    Key {
        vk: NonZeroU8,
    },
    Mouse {
        button: MouseButton,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MouseButton {
    X1,
    X2,
    Middle,
}

/// Payload of the `ptt` event, sent only when the pressed state changes.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct PttEvent {
    pub pressed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PttError {
    /// The capture ended without a choice: Escape, a newer capture, or `ptt_set_binding`.
    Cancelled,
    /// Windows refused the hook.
    HookFailed,
    /// The worker's queue is full.
    Busy,
    /// The app is exiting (or the worker is gone).
    Closed,
    /// `hotkeys_set` got the same key for mute and deafen.
    Conflict,
}

impl PttError {
    /// The error string the page gets from a command.
    pub fn code(self) -> &'static str {
        match self {
            Self::Cancelled => "cancelled",
            Self::HookFailed => "hook_failed",
            Self::Busy => "busy",
            Self::Closed => "closed",
            Self::Conflict => "conflict",
        }
    }
}

// --- pressed state -----------------------------------------------------------------------------

/// A key or button going down or up; `input` names it the way a binding does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct InputEvent {
    pub(crate) input: Binding,
    pub(crate) down: bool,
}

/// Whether the bound key is pressed. Both methods return the new state only when it changes.
#[derive(Debug)]
struct PttState {
    binding: Binding,
    pressed: bool,
}

impl PttState {
    fn new(binding: Binding) -> Self {
        Self {
            binding,
            pressed: false,
        }
    }

    fn on_input(&mut self, ev: InputEvent) -> Option<bool> {
        if ev.input != self.binding {
            return None;
        }
        self.set(ev.down)
    }

    /// `key_down_now` is the key's real state. This poll of a pressed key only ever releases: it
    /// ends a press whose key-up never arrived. The idle reads (`Worker::idle_poll`) are what can
    /// open the mic without a hook event (a dropped hook; a key the hook skips, once per binding).
    fn on_poll(&mut self, key_down_now: bool) -> Option<bool> {
        if key_down_now {
            return None;
        }
        self.set(false)
    }

    fn set(&mut self, pressed: bool) -> Option<bool> {
        if self.pressed == pressed {
            return None;
        }
        self.pressed = pressed;
        Some(pressed)
    }
}

/// What an input means while the page waits for the next key: a key-down or a side/middle
/// button-down is the choice, Escape cancels, releases are not a choice.
fn capture_choice(ev: InputEvent) -> Option<Result<Binding, PttError>> {
    if !ev.down {
        return None;
    }
    Some(match ev.input {
        Binding::Key { vk } if u16::from(vk.get()) == VK_ESCAPE => Err(PttError::Cancelled),
        chosen => Ok(chosen),
    })
}

// --- raw events --------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Device {
    Keyboard,
    Mouse,
}

/// A hook event as the callback saw it: the window message, and the virtual-key code (keyboard)
/// or `mouseData` (mouse). Making sense of it is the worker's job.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct RawEvent {
    device: Device,
    message: u32,
    data: u32,
    /// Produced by software (`SendInput`), not by a device.
    injected: bool,
}

/// The only mouse messages the mouse hook passes on. Moves, wheel and the left/right buttons are
/// not bindable, and the callback returns for them before anything else.
fn is_button_message(message: u32) -> bool {
    matches!(
        message,
        WM_XBUTTONDOWN | WM_XBUTTONUP | WM_MBUTTONDOWN | WM_MBUTTONUP
    )
}

fn translate(raw: RawEvent) -> Option<InputEvent> {
    let (input, down) = match raw.device {
        Device::Keyboard => {
            // With Alt held, keys arrive as the SYS variants.
            let down = match raw.message {
                WM_KEYDOWN | WM_SYSKEYDOWN => true,
                WM_KEYUP | WM_SYSKEYUP => false,
                _ => return None,
            };
            let vk = NonZeroU8::new(u8::try_from(raw.data).ok()?)?;
            (Binding::Key { vk }, down)
        }
        Device::Mouse => {
            let button = match raw.message {
                WM_MBUTTONDOWN | WM_MBUTTONUP => MouseButton::Middle,
                // Which X button is in the high word.
                WM_XBUTTONDOWN | WM_XBUTTONUP => match (raw.data >> 16) as u16 {
                    XBUTTON1 => MouseButton::X1,
                    XBUTTON2 => MouseButton::X2,
                    _ => return None,
                },
                _ => return None,
            };
            let down = matches!(raw.message, WM_MBUTTONDOWN | WM_XBUTTONDOWN);
            (Binding::Mouse { button }, down)
        }
    };
    Some(InputEvent { input, down })
}

// --- hook thread -------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HookKind {
    Keyboard,
    Mouse,
}

/// The hooks a mode needs: only the devices of the bindings (push-to-talk's and the hotkeys'), so
/// key bindings never put our code in the mouse path (and the reverse); both only while a capture
/// waits for the next key.
fn hooks_for(capturing: bool, bindings: impl IntoIterator<Item = Binding>) -> &'static [HookKind] {
    if capturing {
        return &[HookKind::Keyboard, HookKind::Mouse];
    }
    let (mut keyboard, mut mouse) = (false, false);
    for binding in bindings {
        match binding {
            Binding::Key { .. } => keyboard = true,
            Binding::Mouse { .. } => mouse = true,
        }
    }
    match (keyboard, mouse) {
        (true, true) => &[HookKind::Keyboard, HookKind::Mouse],
        (true, false) => &[HookKind::Keyboard],
        (false, true) => &[HookKind::Mouse],
        (false, false) => &[],
    }
}

/// The installed hooks. Dropping it removes them, whether the hook thread leaves its loop or
/// unwinds from a panic; nothing else ever holds a hook handle.
struct HookGuard<H: Copy, F: FnMut(H)> {
    hooks: Vec<H>,
    unhook: F,
}

impl<H: Copy, F: FnMut(H)> HookGuard<H, F> {
    fn new(unhook: F) -> Self {
        Self {
            hooks: Vec::new(),
            unhook,
        }
    }

    fn push(&mut self, hook: H) {
        self.hooks.push(hook);
    }
}

impl<H: Copy, F: FnMut(H)> Drop for HookGuard<H, F> {
    fn drop(&mut self) {
        while let Some(hook) = self.hooks.pop() {
            (self.unhook)(hook);
        }
    }
}

type Reply<T> = ReplySender<Result<T, PttError>>;

/// Everything the worker receives, in one queue: raw events from the hook callbacks and requests
/// from the commands.
enum Msg {
    Raw(RawEvent),
    SetBinding(Option<Binding>, Reply<()>),
    SetHotkeys(HotkeyBindings, Reply<()>),
    Capture(Reply<Binding>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Offer {
    /// Injected, and injected events are not accepted.
    Ignored,
    Sent,
    /// The queue is full: the event is lost and counted.
    Dropped,
    /// The worker's end of the queue is closed.
    WorkerGone,
}

/// All a hook callback can reach: the queue to the worker and a few counters.
struct HookCtx {
    queue: SyncSender<Msg>,
    worker: Thread,
    allow_injected: bool,
    worker_gone: AtomicBool,
    dropped: AtomicU32,
    #[cfg(debug_assertions)]
    timing: timing::CallTiming,
}

impl HookCtx {
    fn new(queue: SyncSender<Msg>, worker: Thread, allow_injected: bool) -> Self {
        Self {
            queue,
            worker,
            allow_injected,
            worker_gone: AtomicBool::new(false),
            dropped: AtomicU32::new(0),
            #[cfg(debug_assertions)]
            timing: timing::CallTiming::default(),
        }
    }

    /// Hands a raw event to the worker without ever waiting. The worker never waits inside the
    /// channel (it parks, see `Worker::run`), so `try_send` on the pre-allocated queue has no
    /// waiter to wake and stays on its lock-free path; `unpark` is an atomic swap, plus a wake
    /// only if the worker is asleep.
    fn offer(&self, raw: RawEvent) -> Offer {
        if raw.injected && !self.allow_injected {
            return Offer::Ignored;
        }
        match self.queue.try_send(Msg::Raw(raw)) {
            Ok(()) => {
                self.worker.unpark();
                Offer::Sent
            }
            Err(TrySendError::Full(_)) => {
                self.dropped.fetch_add(1, Ordering::Relaxed);
                Offer::Dropped
            }
            Err(TrySendError::Disconnected(_)) => {
                self.worker_gone.store(true, Ordering::Relaxed);
                Offer::WorkerGone
            }
        }
    }

    fn worker_gone(&self) -> bool {
        self.worker_gone.load(Ordering::Relaxed)
    }

    /// Read by the debug build's "hooks removed" line.
    #[cfg(any(test, debug_assertions))]
    fn dropped(&self) -> u32 {
        self.dropped.load(Ordering::Relaxed)
    }
}

/// Whether the hook thread leaves its message loop, which removes the hooks: on WM_QUIT
/// (`GetMessageW` returns 0), on a failed `GetMessageW` (-1), or when nobody listens any more.
fn must_stop(get_message: i32, worker_gone: bool) -> bool {
    worker_gone || get_message <= 0
}

thread_local! {
    /// The context of the hooks this thread installed; null when it has none. Windows calls a
    /// low-level hook on the thread that installed it, so a thread-local is all the sharing the
    /// callbacks need: no lock, and no other thread can change it under a running callback.
    static HOOK_CTX: Cell<*const HookCtx> = const { Cell::new(ptr::null()) };
}

/// Publishes a `HookCtx` to this thread's callbacks until dropped. It borrows the context, so the
/// pointer is cleared before the context can go away; the raw-pointer marker keeps it on its
/// thread. It must be dropped, never forgotten.
struct CtxSlot<'a>(PhantomData<(&'a HookCtx, *const ())>);

impl<'a> CtxSlot<'a> {
    fn publish(ctx: &'a HookCtx) -> Self {
        let _ = HOOK_CTX.try_with(|slot| slot.set(ctx));
        Self(PhantomData)
    }
}

impl Drop for CtxSlot<'_> {
    fn drop(&mut self) {
        let _ = HOOK_CTX.try_with(|slot| slot.set(ptr::null()));
    }
}

/// Runs `f` with this thread's hook context, if it has one. One thread-local read.
fn with_ctx(f: impl FnOnce(&HookCtx)) {
    let Ok(ctx) = HOOK_CTX.try_with(Cell::get) else {
        return;
    };
    // SAFETY: a non-null pointer was published on this thread by a `CtxSlot` that is still alive
    // (it clears the pointer when dropped), and that slot borrows the context it points to.
    if let Some(ctx) = unsafe { ctx.as_ref() } {
        f(ctx);
    }
}

/// All a hook callback does with an event it keeps: queue it for the worker. If the worker is
/// gone, end this thread's message loop instead of running hooks nobody listens to.
fn deliver(raw: RawEvent) {
    with_ctx(|ctx| {
        if ctx.offer(raw) == Offer::WorkerGone {
            // SAFETY: no pointers; makes this thread's `GetMessageW` return 0.
            unsafe { PostQuitMessage(0) };
        }
    });
}

/// `WH_KEYBOARD_LL` callback: runs for every key event of the PC, before the system delivers it.
unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        #[cfg(debug_assertions)]
        let entered = Instant::now();
        // SAFETY: with HC_ACTION, `lparam` points to a KBDLLHOOKSTRUCT valid for this call.
        if let Some(key) = unsafe { (lparam as *const KBDLLHOOKSTRUCT).as_ref() } {
            deliver(RawEvent {
                device: Device::Keyboard,
                message: wparam as u32,
                data: key.vkCode,
                injected: key.flags & LLKHF_INJECTED != 0,
            });
        }
        #[cfg(debug_assertions)]
        timing::record(entered);
    }
    // SAFETY: passes the arguments on unchanged; the event is never swallowed.
    unsafe { CallNextHookEx(ptr::null_mut(), code, wparam, lparam) }
}

/// `WH_MOUSE_LL` callback: runs for every mouse event of the PC, moves included, so everything
/// but a side or middle button goes straight to `CallNextHookEx`.
unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        #[cfg(debug_assertions)]
        let entered = Instant::now();
        if is_button_message(wparam as u32) {
            // SAFETY: with HC_ACTION, `lparam` points to a MSLLHOOKSTRUCT valid for this call.
            if let Some(mouse) = unsafe { (lparam as *const MSLLHOOKSTRUCT).as_ref() } {
                deliver(RawEvent {
                    device: Device::Mouse,
                    message: wparam as u32,
                    data: mouse.mouseData,
                    injected: mouse.flags & LLMHF_INJECTED != 0,
                });
            }
        }
        #[cfg(debug_assertions)]
        timing::record(entered);
    }
    // SAFETY: passes the arguments on unchanged; the event is never swallowed.
    unsafe { CallNextHookEx(ptr::null_mut(), code, wparam, lparam) }
}

/// Debug builds time our part of every callback (moves included) and print the worst case when
/// the hooks are removed. Release builds have none of this.
#[cfg(debug_assertions)]
mod timing {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Instant;

    #[derive(Default)]
    pub(super) struct CallTiming {
        pub(super) events: AtomicU64,
        max_ns: AtomicU64,
    }

    /// Called at the end of a callback, just before `CallNextHookEx`.
    pub(super) fn record(entered: Instant) {
        let ns = u64::try_from(entered.elapsed().as_nanos()).unwrap_or(u64::MAX);
        super::with_ctx(|ctx| {
            ctx.timing.events.fetch_add(1, Ordering::Relaxed);
            ctx.timing.max_ns.fetch_max(ns, Ordering::Relaxed);
        });
    }

    impl super::HookCtx {
        /// `events` counts the hook events our callbacks saw, not only the queued ones.
        pub(super) fn log_removed(&self) {
            // Not `eprintln!`: a closed stderr must not panic the hook thread.
            let _ = writeln!(
                std::io::stderr(),
                "ptt: hooks removed (events={} dropped={} max_callback_us={})",
                self.timing.events.load(Ordering::Relaxed),
                self.dropped(),
                self.timing.max_ns.load(Ordering::Relaxed).div_ceil(1000),
            );
        }
    }
}

fn install(kind: HookKind) -> Option<HHOOK> {
    let (id, callback): (_, HOOKPROC) = match kind {
        HookKind::Keyboard => (WH_KEYBOARD_LL, Some(keyboard_proc)),
        HookKind::Mouse => (WH_MOUSE_LL, Some(mouse_proc)),
    };
    // SAFETY: the callback has the HOOKPROC signature and lives as long as the program; a null
    // module name asks for the handle of this executable, which contains the callback.
    let hook = unsafe { SetWindowsHookExW(id, callback, GetModuleHandleW(ptr::null()), 0) };
    (!hook.is_null()).then_some(hook)
}

/// Body of the hook thread: installs `kinds`, reports its thread id (`None` if a hook failed)
/// and pumps messages until WM_QUIT. Windows calls the hooks on this thread, inside `GetMessageW`.
fn hook_thread(
    kinds: &[HookKind],
    queue: SyncSender<Msg>,
    worker: Thread,
    ready: &mpsc::Sender<Option<u32>>,
) {
    // Before the hooks exist, so every callback runs at this priority. Not fatal if refused.
    let raised = raise_priority();
    #[cfg(debug_assertions)]
    if !raised {
        use std::io::Write;
        // Not `eprintln!`: a closed stderr must not panic the hook thread.
        let _ = writeln!(std::io::stderr(), "ptt: hook thread priority not raised");
    }
    #[cfg(not(debug_assertions))]
    let _ = raised;
    // Read once per install.
    let allow_injected = std::env::var_os(ALLOW_INJECTED_ENV).is_some_and(|v| v == "1");
    let ctx = HookCtx::new(queue, worker, allow_injected);
    let mut msg = MSG::default();
    // The first message call creates this thread's queue; without one, the WM_QUIT that stops
    // the thread would have nowhere to go.
    // SAFETY: `msg` is a valid MSG to write to.
    unsafe { PeekMessageW(&mut msg, ptr::null_mut(), WM_USER, WM_USER, PM_NOREMOVE) };
    // Declared before the guard, so dropped after it: the callbacks lose the context only once
    // the hooks are gone.
    let _slot = CtxSlot::publish(&ctx);
    let mut hooks = HookGuard::new(|hook: HHOOK| {
        // SAFETY: `hook` came from SetWindowsHookExW on this thread and is removed only here.
        unsafe { UnhookWindowsHookEx(hook) };
    });
    for &kind in kinds {
        match install(kind) {
            Some(hook) => hooks.push(hook),
            None => {
                let _ = ready.send(None);
                return;
            }
        }
    }
    // SAFETY: no arguments.
    let thread_id = unsafe { GetCurrentThreadId() };
    if ready.send(Some(thread_id)).is_err() {
        return;
    }
    loop {
        // SAFETY: `msg` is a valid MSG to write to. A thread message has no window to dispatch to.
        let got = unsafe { GetMessageW(&mut msg, ptr::null_mut(), 0, 0) };
        if must_stop(got, ctx.worker_gone()) {
            break;
        }
    }
    drop(hooks);
    #[cfg(debug_assertions)]
    ctx.log_removed();
}

/// Starts and stops the hook thread for the worker; `set(&[])` leaves no hook installed.
trait Hooks {
    /// Replaces the installed hooks with `kinds`. On failure none is left installed.
    fn set(&mut self, kinds: &'static [HookKind]) -> Result<(), PttError>;
    /// Whether the hooks ended on their own (the hook thread's message loop failed) since the
    /// last `set`; it then has no hook installed. True once per ending.
    fn ended(&mut self) -> bool;
}

/// The real `Hooks`: one hook thread at a time, stopped before the next one starts.
struct HookThread {
    queue: SyncSender<Msg>,
    worker: Thread,
    running: Option<Running>,
}

struct Running {
    thread: JoinHandle<()>,
    thread_id: u32,
    /// Disconnects when the thread ends, however it ends.
    ended: Receiver<()>,
}

/// Held by the hook thread. When it is dropped (the thread ends or unwinds) it disconnects
/// `ended` and then wakes the worker, so a hook thread that ends on its own is noticed at once.
struct EndSignal {
    ended: Option<mpsc::Sender<()>>,
    worker: Thread,
}

impl Drop for EndSignal {
    fn drop(&mut self) {
        drop(self.ended.take());
        self.worker.unpark();
    }
}

impl HookThread {
    fn stop(&mut self) {
        let Some(running) = self.running.take() else {
            return;
        };
        stop_running(running, post_quit, HOOK_STOP_WAIT);
    }
}

/// Posts WM_QUIT to a hook thread; false if Windows refused it.
fn post_quit(thread_id: u32) -> bool {
    // SAFETY: no pointers.
    let posted = unsafe { PostThreadMessageW(thread_id, WM_QUIT, 0, 0) } != 0;
    #[cfg(debug_assertions)]
    if !posted {
        use std::io::Write;
        // SAFETY: no arguments; read right after the failed call.
        let error = unsafe { GetLastError() };
        // Not `eprintln!`: a closed stderr must not panic the worker.
        let _ = writeln!(
            std::io::stderr(),
            "ptt: WM_QUIT not posted to the hook thread (error {error})"
        );
    }
    posted
}

/// How long to wait before posting WM_QUIT again after a failed post.
const QUIT_RETRY: Duration = Duration::from_millis(50);

/// Asks a hook thread to quit and joins it, waiting at most `wait`; returns whether it ended.
/// `running.thread` still holds the thread's handle, so its id cannot have been reused: the
/// message reaches this thread or, if it already ended, nobody. A thread that already ended is
/// joined at once. After a failed post nothing would make the thread quit, so the post is retried
/// within the same bounded wait. On timeout the thread is left behind. If a post went through,
/// WM_QUIT waits in its queue and it removes its hooks as soon as it is back in `GetMessageW`; if
/// every post failed, its hooks stay until it ends some other way (at the latest with the process).
fn stop_running(running: Running, post: impl Fn(u32) -> bool, wait: Duration) -> bool {
    let deadline = Instant::now() + wait;
    loop {
        let posted = post(running.thread_id);
        let left = deadline.saturating_duration_since(Instant::now());
        let step = if posted { left } else { left.min(QUIT_RETRY) };
        match running.ended.recv_timeout(step) {
            // Nothing is ever sent on `ended`: it only disconnects, when the thread ends.
            Ok(()) | Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) if posted || Instant::now() >= deadline => return false,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
    let _ = running.thread.join();
    true
}

impl Hooks for HookThread {
    fn set(&mut self, kinds: &'static [HookKind]) -> Result<(), PttError> {
        self.stop();
        if kinds.is_empty() {
            return Ok(());
        }
        let (ready_tx, ready) = mpsc::channel();
        let (ended_tx, ended) = mpsc::channel();
        let (queue, worker) = (self.queue.clone(), self.worker.clone());
        let thread = thread::Builder::new()
            .name("ptt-hooks".into())
            .spawn(move || {
                // Dropped when this closure ends or unwinds: that is the `ended` signal.
                let _ended = EndSignal {
                    ended: Some(ended_tx),
                    worker: worker.clone(),
                };
                hook_thread(kinds, queue, worker, &ready_tx);
            })
            .map_err(|_| PttError::HookFailed)?;
        // Waits only for the installs: the thread answers, or drops `ready_tx` if it dies.
        match ready.recv() {
            Ok(Some(thread_id)) => {
                self.running = Some(Running {
                    thread,
                    thread_id,
                    ended,
                });
                Ok(())
            }
            Ok(None) | Err(_) => {
                // The thread is already on its way out; its guard removes what it installed.
                let _ = thread.join();
                Err(PttError::HookFailed)
            }
        }
    }

    fn ended(&mut self) -> bool {
        let Some(running) = &self.running else {
            return false;
        };
        // Nothing is ever sent on `ended`: it only disconnects, when the thread ends.
        if !matches!(running.ended.try_recv(), Err(TryRecvError::Disconnected)) {
            return false;
        }
        if let Some(running) = self.running.take() {
            let _ = running.thread.join();
        }
        true
    }
}

impl Drop for HookThread {
    fn drop(&mut self) {
        self.stop();
    }
}

// --- worker ------------------------------------------------------------------------------------

/// The key or button's real state right now, whatever the hooks saw.
fn is_down(binding: Binding) -> bool {
    let vk = match binding {
        Binding::Key { vk } => u16::from(vk.get()),
        Binding::Mouse { button } => match button {
            MouseButton::X1 => VK_XBUTTON1,
            MouseButton::X2 => VK_XBUTTON2,
            MouseButton::Middle => VK_MBUTTON,
        },
    };
    // SAFETY: no pointers.
    let state = unsafe { GetAsyncKeyState(i32::from(vk)) };
    // The sign bit is "down now".
    state < 0
}

/// Whether the window in front belongs to this process (a Nightjar window). Read on the worker
/// for a capture candidate only, never in a hook callback.
fn own_window_in_front() -> bool {
    // SAFETY: no arguments.
    let window = unsafe { GetForegroundWindow() };
    if window.is_null() {
        return false;
    }
    let mut process_id = 0;
    // SAFETY: `window` is a window handle (a stale one only fails the call) and `process_id` is
    // a valid u32 to write to.
    unsafe { GetWindowThreadProcessId(window, &mut process_id) };
    process_id == std::process::id()
}

/// Runs the calling thread above normal priority, so a busy PC (a game) does not keep the hook
/// thread from answering in time; Windows drops a low-level hook that answers late. Highest, not
/// time-critical: the thread sleeps in `GetMessageW` between events. False if Windows refused.
fn raise_priority() -> bool {
    // SAFETY: the pseudo-handle of the calling thread; no pointers.
    unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST) != 0 }
}

/// A re-install of the hooks waiting to be tried.
#[derive(Debug, Clone, Copy)]
struct Reinstall {
    /// Installs that already failed for this incident.
    failures: u32,
    due: Instant,
    /// Scheduled because a poll found the pressed key up: an event of the binding arriving
    /// before the first install proves the hook alive and cancels it.
    missed_key_up: bool,
}

impl Reinstall {
    fn now(now: Instant) -> Self {
        Self {
            failures: 0,
            due: now,
            missed_key_up: false,
        }
    }
}

/// Which bindings an install was for: if it fails, only those are dropped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Part {
    Ptt,
    Hotkeys,
}

struct Worker<H: Hooks> {
    hooks: H,
    /// Sends the `ptt` event.
    emit: Box<dyn Fn(bool)>,
    is_down: Box<dyn Fn(Binding) -> bool>,
    /// Tells the page that the binding's hook could not be brought back: it is unbound now.
    lost: Box<dyn Fn()>,
    /// Whether one of our windows is in front (`own_window_in_front`).
    in_front: Box<dyn Fn() -> bool>,
    /// The binding and whether it is pressed; `None` while push-to-talk is off.
    state: Option<PttState>,
    /// The answer channel of a `ptt_capture_next` that is waiting for a key.
    capture: Option<Reply<Binding>>,
    /// When to next read the key's real state; set only while pressed.
    poll_due: Option<Instant>,
    /// Set while the hooks of the current mode must be installed again.
    reinstall: Option<Reinstall>,
    /// The last time the hook thread ended on its own, and how many endings in a row came
    /// within `ENDED_WINDOW` of each other.
    last_ended: Option<Instant>,
    ended_streak: u32,
    /// When to next read the bound key's real state while it is not pressed; set only while
    /// bound, not pressed, not capturing and with no re-install pending.
    idle_due: Option<Instant>,
    /// Idle reads in a row that found the key down.
    idle_downs: u32,
    /// The current press was opened by the idle reads (and the hook re-installed), and the
    /// hook has not delivered an event of the binding since. Cleared by any such event.
    idle_suspect: bool,
    /// Idle reads are off for this binding until the next `set_binding`: a press they opened
    /// ended through the pressed poll, so the fresh hook missed the key-up as well. That is a
    /// key the hook skips on purpose (injected input), not a dropped hook.
    idle_off: bool,
    /// The mute and deafen hotkeys; `None` while the page sent no key for either.
    toggles: Option<Toggles>,
    /// When to next read the real state of the held hotkey keys; set only while one is held.
    toggle_poll_due: Option<Instant>,
    /// Sends the `hotkey` event.
    hotkey: Box<dyn Fn(HotkeyAction)>,
    /// Tells the page that the hotkeys' hook could not be brought back: they are gone now.
    hotkeys_lost: Box<dyn Fn()>,
}

impl<H: Hooks> Worker<H> {
    fn new(
        hooks: H,
        emit: Box<dyn Fn(bool)>,
        is_down: Box<dyn Fn(Binding) -> bool>,
        lost: Box<dyn Fn()>,
        in_front: Box<dyn Fn() -> bool>,
    ) -> Self {
        Self {
            hooks,
            emit,
            is_down,
            lost,
            in_front,
            state: None,
            capture: None,
            poll_due: None,
            reinstall: None,
            last_ended: None,
            ended_streak: 0,
            idle_due: None,
            idle_downs: 0,
            idle_suspect: false,
            idle_off: false,
            toggles: None,
            toggle_poll_due: None,
            hotkey: Box::new(|_| {}),
            hotkeys_lost: Box::new(|| {}),
        }
    }

    /// Where the `hotkey` and `hotkeys_lost` events go (nowhere by default).
    fn with_hotkeys(mut self, hotkey: Box<dyn Fn(HotkeyAction)>, lost: Box<dyn Fn()>) -> Self {
        self.hotkey = hotkey;
        self.hotkeys_lost = lost;
        self
    }

    /// The worker thread's loop. It never blocks inside the channel: it drains with `try_recv`
    /// and parks, and senders unpark it, which keeps the hook callbacks' `try_send` lock-free.
    /// An unpark that lands between the last `try_recv` and `park` makes that `park` return at
    /// once, so no message waits for the next one. The queue is drained before the scheduled
    /// work, so a poll never decides on a key whose event is already waiting.
    fn run(mut self, inbox: &Receiver<Msg>, closing: &AtomicBool) {
        'run: while !closing.load(Ordering::Acquire) {
            let now = Instant::now();
            // At most one queue's worth per round, so the schedule runs even under a flood;
            // what is left is handled next round, without parking.
            let mut empty = false;
            for _ in 0..QUEUE_CAPACITY {
                match inbox.try_recv() {
                    Ok(msg) => self.handle(msg, now),
                    Err(TryRecvError::Empty) => {
                        empty = true;
                        break;
                    }
                    Err(TryRecvError::Disconnected) => break 'run,
                }
            }
            self.tick(Instant::now());
            if !empty {
                continue;
            }
            match self.next_due() {
                Some(due) => thread::park_timeout(due.saturating_duration_since(Instant::now())),
                None => thread::park(),
            }
        }
        self.close();
    }

    fn handle(&mut self, msg: Msg, now: Instant) {
        match msg {
            Msg::Raw(raw) => {
                if let Some(ev) = translate(raw) {
                    self.on_input(ev, now);
                }
            }
            Msg::SetBinding(binding, reply) => {
                let _ = reply.try_send(self.set_binding(binding, now));
            }
            Msg::SetHotkeys(keys, reply) => {
                let _ = reply.try_send(self.set_hotkeys(keys, now));
            }
            Msg::Capture(reply) => self.start_capture(reply, now),
        }
    }

    fn on_input(&mut self, ev: InputEvent, now: Instant) {
        let ptt = self.binding();
        if self.capture.is_some() {
            // A hotkey does nothing during a capture, but its key state still counts: a key-down
            // (the one that ends the capture, too) marks it held, so its auto-repeat after the
            // capture fires nothing, and a key-up makes the next press a press.
            if let Some(toggles) = self.toggles.as_mut() {
                let _ = toggles.on_input(ev, ptt);
            }
            // A key pressed for another program (typing in a chat, a game) is not a choice;
            // the capture keeps waiting for one made in Nightjar.
            if let Some(choice) = capture_choice(ev)
                && (self.in_front)()
            {
                self.end_capture(choice, now);
            }
            return;
        }
        // An event of a bound key came through the hook, so the hook is alive: a re-install
        // scheduled for a key-up the poll thought missed is not needed (it was only late).
        if self.is_bound(ev.input) && self.reinstall.is_some_and(|r| r.missed_key_up) {
            self.reinstall = None;
        }
        if ptt == Some(ev.input) {
            // The hook sees this key, so a press the idle reads opened was a real drop.
            self.idle_suspect = false;
        }
        let changed = self.state.as_mut().and_then(|state| state.on_input(ev));
        if let Some(pressed) = changed {
            self.changed(pressed, now);
        }
        let action = self
            .toggles
            .as_mut()
            .and_then(|toggles| toggles.on_input(ev, ptt));
        self.schedule_toggle_poll(now);
        if let Some(action) = action {
            (self.hotkey)(action);
        }
    }

    /// Everything that runs on a schedule: a hook thread that ended, the poll of a pressed key,
    /// the idle read of a key that is not pressed, a re-install that is due.
    fn tick(&mut self, now: Instant) {
        self.notice_ended_hooks(now);
        self.poll(now);
        self.poll_toggles(now);
        self.idle_poll(now);
        if self.reinstall.is_some_and(|r| now >= r.due) {
            self.try_reinstall(now);
        }
        self.schedule_idle_poll(now);
    }

    /// While pressed, reads the key's real state on schedule: a key-up the hook never delivered
    /// (Windows drops a hook that answers late; a release can fall in a hook swap) must not
    /// leave the mic open. The schedule is a deadline, so other keys arriving cannot delay it.
    /// A key found up this way means the hook is likely gone, so it is installed again, after a
    /// short grace in which the key-up may still arrive (and cancel it).
    fn poll(&mut self, now: Instant) {
        let (Some(due), Some(state)) = (self.poll_due, self.state.as_mut()) else {
            // Nothing pressed, nothing to poll (and `run` must not wake up for it).
            self.poll_due = None;
            return;
        };
        if now < due {
            return;
        }
        let down = (self.is_down)(state.binding);
        match state.on_poll(down) {
            Some(pressed) => {
                self.changed(pressed, now);
                if std::mem::take(&mut self.idle_suspect) {
                    // The hook just installed missed this key's down and up alike: it skips
                    // the key (injected input), it was not dropped. Another swap would not
                    // help, and the idle reads would open the mic on every such press.
                    self.idle_off = true;
                    return;
                }
                self.reinstall = Some(Reinstall {
                    failures: 0,
                    due: now + MISSED_KEY_UP_GRACE,
                    missed_key_up: true,
                });
            }
            None => self.poll_due = Some(now + POLL_INTERVAL),
        }
    }

    /// While a hotkey key is held, reads its real state on schedule, like the poll of a pressed
    /// push-to-talk key: a key-up the hook never delivered must not turn the next press into an
    /// auto-repeat. A key found up this way is released, and the hook goes in again after the
    /// same grace (unless the idle reads marked that key, see `Toggles::poll_held`).
    fn poll_toggles(&mut self, now: Instant) {
        let (Some(due), Some(toggles)) = (self.toggle_poll_due, self.toggles.as_mut()) else {
            self.toggle_poll_due = None;
            return;
        };
        if now < due {
            return;
        }
        let is_down = &self.is_down;
        let missed = toggles.poll_held(is_down);
        self.toggle_poll_due = toggles.any_held().then(|| now + POLL_INTERVAL);
        if missed && self.reinstall.is_none() {
            self.reinstall = Some(Reinstall {
                failures: 0,
                due: now + MISSED_KEY_UP_GRACE,
                missed_key_up: true,
            });
        }
    }

    /// Starts the poll of held hotkey keys when one is held and it is not running yet.
    fn schedule_toggle_poll(&mut self, now: Instant) {
        let held = self.toggles.as_ref().is_some_and(Toggles::any_held);
        if !held {
            self.toggle_poll_due = None;
        } else if self.toggle_poll_due.is_none() {
            self.toggle_poll_due = Some(now + POLL_INTERVAL);
        }
    }

    /// Whether the idle read runs: no capture, no re-install pending, and a key to watch (see
    /// `ptt_idle` and `Toggles::idle_watch`).
    fn idle_watch(&self) -> bool {
        self.capture.is_none()
            && self.reinstall.is_none()
            && (self.ptt_idle() || self.toggles_idle())
    }

    /// Push-to-talk's key is watched while bound, not pressed and not turned off for this
    /// binding (`idle_off`).
    fn ptt_idle(&self) -> bool {
        !self.idle_off && self.state.as_ref().is_some_and(|state| !state.pressed)
    }

    fn toggles_idle(&self) -> bool {
        let ptt = self.binding();
        self.toggles
            .as_ref()
            .is_some_and(|toggles| toggles.idle_watch(ptt))
    }

    /// The idle reads stop: their counts start over.
    fn stop_idle(&mut self) {
        self.idle_due = None;
        self.idle_downs = 0;
        if let Some(toggles) = self.toggles.as_mut() {
            toggles.reset_idle();
        }
    }

    /// Windows removes a low-level hook that answered late without telling anyone, and with the
    /// key up nothing else would notice. So while bound and not pressed the key's real state is
    /// read now and then: down on `IDLE_DOWN_POLLS` reads in a row, with no press from the hook,
    /// means the hook is gone. It goes in again (the bounded re-install), and the press is
    /// treated as real; the pressed poll ends it if the new hook misses the key-up too.
    ///
    /// The hotkey keys are read the same way (`Toggles::idle_read`), but a key found down never
    /// fires an action: the hook goes in again and the key counts as held until it is up.
    fn idle_poll(&mut self, now: Instant) {
        if !self.idle_watch() {
            self.stop_idle();
            return;
        }
        let Some(due) = self.idle_due else {
            return;
        };
        if now < due {
            return;
        }
        self.idle_due = Some(now + IDLE_POLL_INTERVAL);
        let ptt = self.binding();
        let is_down = &self.is_down;
        let toggles_gone = self
            .toggles
            .as_mut()
            .is_some_and(|toggles| toggles.idle_read(is_down, ptt));
        if toggles_gone {
            self.reinstall = Some(Reinstall::now(now));
            self.schedule_toggle_poll(now);
        }
        let Some(binding) = ptt.filter(|_| self.ptt_idle()) else {
            return;
        };
        if !(self.is_down)(binding) {
            self.idle_downs = 0;
            return;
        }
        self.idle_downs += 1;
        if self.idle_downs < IDLE_DOWN_POLLS {
            return;
        }
        if let Some(pressed) = self.state.as_mut().and_then(|state| state.set(true)) {
            self.changed(pressed, now);
            self.idle_suspect = true;
        }
        self.reinstall = Some(Reinstall::now(now));
    }

    /// Starts the idle reads when they apply and are not running yet; stops them otherwise.
    fn schedule_idle_poll(&mut self, now: Instant) {
        if !self.idle_watch() {
            self.stop_idle();
        } else if self.idle_due.is_none() {
            self.idle_due = Some(now + IDLE_POLL_INTERVAL);
        }
    }

    /// When `run` must wake up without a message: the next poll, idle read or re-install.
    fn next_due(&self) -> Option<Instant> {
        [
            self.poll_due,
            self.toggle_poll_due,
            self.idle_due,
            self.reinstall.map(|r| r.due),
        ]
        .into_iter()
        .flatten()
        .min()
    }

    fn changed(&mut self, pressed: bool, now: Instant) {
        self.poll_due = pressed.then(|| now + POLL_INTERVAL);
        // A press or release the hook reported (or the idle read decided) starts the idle
        // count over.
        self.idle_due = None;
        self.idle_downs = 0;
        (self.emit)(pressed);
    }

    /// Ends a press before the binding or the hooks change under it.
    fn release(&mut self) {
        self.poll_due = None;
        self.idle_suspect = false;
        if let Some(state) = self.state.as_mut()
            && state.set(false).is_some()
        {
            (self.emit)(false);
        }
    }

    fn binding(&self) -> Option<Binding> {
        self.state.as_ref().map(|state| state.binding)
    }

    /// Every bound key: push-to-talk's and the hotkeys'.
    fn bound(&self) -> impl Iterator<Item = Binding> + '_ {
        self.binding()
            .into_iter()
            .chain(self.toggles.iter().flat_map(Toggles::bindings))
    }

    fn is_bound(&self, input: Binding) -> bool {
        self.bound().any(|binding| binding == input)
    }

    /// Installs exactly the hooks the current mode needs. If they cannot be installed, the
    /// bindings of `part` (the request being answered) are dropped, so "bound" always means
    /// "hooked"; whatever else is still bound gets the bounded re-install, which reports it lost
    /// if that fails too. It replaces any re-install still waiting.
    fn apply_hooks(&mut self, part: Part, now: Instant) -> Result<(), PttError> {
        self.reinstall = None;
        let capturing = self.capture.is_some();
        let result = self.hooks.set(hooks_for(capturing, self.bound()));
        if result.is_err() && !capturing {
            match part {
                Part::Ptt => self.state = None,
                Part::Hotkeys => self.toggles = None,
            }
            if self.bound().next().is_some() {
                self.reinstall = Some(Reinstall {
                    failures: 1,
                    due: now + REINSTALL_RETRY,
                    missed_key_up: false,
                });
            }
        }
        result
    }

    /// A hook thread that ended on its own took its hooks with it. The press it was following
    /// is released and the hooks of the current mode go in again (a waiting capture keeps
    /// waiting). Endings that keep coming are given up, so a broken hook thread cannot restart
    /// forever.
    fn notice_ended_hooks(&mut self, now: Instant) {
        if !self.hooks.ended() {
            return;
        }
        self.release();
        let soon_again = self
            .last_ended
            .is_some_and(|last| now.saturating_duration_since(last) < ENDED_WINDOW);
        self.ended_streak = if soon_again { self.ended_streak + 1 } else { 1 };
        self.last_ended = Some(now);
        if self.ended_streak > REINSTALL_ATTEMPTS {
            self.reinstall = None;
            self.give_up();
        } else {
            self.reinstall = Some(Reinstall::now(now));
        }
    }

    /// One install of the current mode's hooks; a failure is retried after `REINSTALL_RETRY`,
    /// at most `REINSTALL_ATTEMPTS` installs in all.
    fn try_reinstall(&mut self, now: Instant) {
        let Some(pending) = self.reinstall.take() else {
            return;
        };
        let capturing = self.capture.is_some();
        if self.hooks.set(hooks_for(capturing, self.bound())).is_ok() {
            return;
        }
        let failures = pending.failures + 1;
        if failures < REINSTALL_ATTEMPTS {
            self.reinstall = Some(Reinstall {
                failures,
                due: now + REINSTALL_RETRY,
                missed_key_up: false,
            });
        } else {
            self.give_up();
        }
    }

    /// Nothing is hooked any more and nothing will be tried again: a waiting capture fails, the
    /// binding and the hotkeys are dropped and the page is told (it shows a notice and keeps the
    /// mic closed).
    fn give_up(&mut self) {
        if let Some(reply) = self.capture.take() {
            let _ = reply.try_send(Err(PttError::HookFailed));
        }
        self.release();
        if self.state.take().is_some() {
            (self.lost)();
        }
        self.toggle_poll_due = None;
        if self.toggles.take().is_some() {
            (self.hotkeys_lost)();
        }
    }

    fn set_binding(&mut self, binding: Option<Binding>, now: Instant) -> Result<(), PttError> {
        // An ending noticed here is followed by this call's own install (a pending re-install
        // means it is not a no-op), so it must not be given up: that would tell the page
        // "lost" right before the hook is back. A binding from the page (a retry after a
        // notice) also gets the full count again.
        self.last_ended = None;
        self.ended_streak = 0;
        // Every binding from the page gets the idle reads again (`idle_off`).
        self.idle_off = false;
        self.notice_ended_hooks(now);
        let was_capturing = self.cancel_capture();
        // Not a no-op while a re-install is pending: the same binding is not hooked then.
        if !was_capturing && self.reinstall.is_none() && self.binding() == binding {
            return Ok(());
        }
        self.release();
        self.state = binding.map(PttState::new);
        // The ending just noticed (if any) is what this install answers: no streak left.
        self.last_ended = None;
        self.ended_streak = 0;
        self.apply_hooks(Part::Ptt, now)
    }

    /// Replaces both hotkeys; the same keys again change nothing. Like `set_binding` it cancels
    /// a waiting capture. The same key for both is refused before anything changes.
    fn set_hotkeys(&mut self, keys: HotkeyBindings, now: Instant) -> Result<(), PttError> {
        let toggles = Toggles::new(keys)?;
        // As in `set_binding`: an ending noticed here is answered by this call's own install.
        self.last_ended = None;
        self.ended_streak = 0;
        self.notice_ended_hooks(now);
        let was_capturing = self.cancel_capture();
        let current = self.toggles.as_ref().map(Toggles::keys).unwrap_or_default();
        if !was_capturing && self.reinstall.is_none() && current == keys {
            // Keys from the page turn the idle reads back on (`Toggles::idle_on`).
            if let Some(toggles) = self.toggles.as_mut() {
                toggles.idle_on();
            }
            return Ok(());
        }
        self.toggles = toggles.map(|mut toggles| {
            let is_down = &self.is_down;
            toggles.start_held(is_down);
            toggles
        });
        self.toggle_poll_due = None;
        self.schedule_toggle_poll(now);
        self.last_ended = None;
        self.ended_streak = 0;
        self.apply_hooks(Part::Hotkeys, now)
    }

    /// Both hooks are installed only from here until the capture ends.
    fn start_capture(&mut self, reply: Reply<Binding>, now: Instant) {
        self.cancel_capture();
        self.release();
        self.capture = Some(reply);
        if let Err(failed) = self.apply_hooks(Part::Ptt, now) {
            self.end_capture(Err(failed), now);
        }
    }

    /// Answers the capture and goes back to the bindings' own hooks (or none). If they cannot go
    /// back in, push-to-talk's binding is dropped (the page sends it again after the failed
    /// capture) and the hotkeys get the bounded re-install.
    fn end_capture(&mut self, choice: Result<Binding, PttError>, now: Instant) {
        let Some(reply) = self.capture.take() else {
            return;
        };
        let restored = self.apply_hooks(Part::Ptt, now);
        let _ = reply.try_send(restored.and(choice));
    }

    /// Answers a waiting capture with "cancelled"; the caller sets the hooks next.
    fn cancel_capture(&mut self) -> bool {
        let Some(reply) = self.capture.take() else {
            return false;
        };
        let _ = reply.try_send(Err(PttError::Cancelled));
        true
    }

    fn close(&mut self) {
        self.cancel_capture();
        self.release();
        self.state = None;
        self.toggles = None;
        self.toggle_poll_due = None;
        self.reinstall = None;
        self.idle_due = None;
        self.idle_off = false;
        let _ = self.hooks.set(&[]);
    }
}

// --- app side ----------------------------------------------------------------------------------

/// Handle to push-to-talk, kept in the app state. `shutdown` must run on every exit path.
pub struct Ptt {
    queue: SyncSender<Msg>,
    worker: Thread,
    closing: Arc<AtomicBool>,
    /// The worker's join handle and its "ended" signal, taken by the first `shutdown`.
    exit: Mutex<Option<(JoinHandle<()>, Receiver<()>)>>,
}

impl Ptt {
    /// Starts the worker. No hook is installed until a binding or a hotkey is set or a capture
    /// starts. `emit` sends the `ptt` event to the page; `lost` tells it that a hook Windows
    /// dropped could not be installed again, and the binding is gone. `hotkey` sends the `hotkey`
    /// event, and `hotkeys_lost` says the same as `lost` for the hotkeys.
    pub fn start(
        emit: impl Fn(bool) + Send + 'static,
        lost: impl Fn() + Send + 'static,
        hotkey: impl Fn(HotkeyAction) + Send + 'static,
        hotkeys_lost: impl Fn() + Send + 'static,
    ) -> io::Result<Self> {
        let (queue, inbox) = mpsc::sync_channel(QUEUE_CAPACITY);
        let closing = Arc::new(AtomicBool::new(false));
        let (ended_tx, ended) = mpsc::channel();
        let (hook_queue, worker_closing) = (queue.clone(), Arc::clone(&closing));
        let thread = thread::Builder::new()
            .name("ptt-worker".into())
            .spawn(move || {
                // Dropped when this closure ends or unwinds: that is the `ended` signal.
                let _ended: mpsc::Sender<()> = ended_tx;
                let hooks = HookThread {
                    queue: hook_queue,
                    worker: thread::current(),
                    running: None,
                };
                Worker::new(
                    hooks,
                    Box::new(emit),
                    Box::new(is_down),
                    Box::new(lost),
                    Box::new(own_window_in_front),
                )
                .with_hotkeys(Box::new(hotkey), Box::new(hotkeys_lost))
                .run(&inbox, &worker_closing);
            })?;
        Ok(Self {
            queue,
            worker: thread.thread().clone(),
            closing,
            exit: Mutex::new(Some((thread, ended))),
        })
    }

    fn send(&self, msg: Msg) -> Result<(), PttError> {
        match self.queue.try_send(msg) {
            Ok(()) => {
                self.worker.unpark();
                Ok(())
            }
            Err(TrySendError::Full(_)) => Err(PttError::Busy),
            Err(TrySendError::Disconnected(_)) => Err(PttError::Closed),
        }
    }

    /// Removes the hooks and ends the worker, for good: later commands answer "closed". Waits for
    /// the worker, but never longer than `SHUTDOWN_WAIT`, so the app's exit cannot hang on it.
    /// A second call does nothing.
    pub fn shutdown(&self) {
        self.closing.store(true, Ordering::Release);
        self.worker.unpark();
        let Some((thread, ended)) = self.exit.lock().ok().and_then(|mut exit| exit.take()) else {
            return;
        };
        if let Err(RecvTimeoutError::Timeout) = ended.recv_timeout(SHUTDOWN_WAIT) {
            return;
        }
        let _ = thread.join();
    }
}

impl Drop for Ptt {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Sends a request to the worker and waits for the answer without holding a thread.
async fn ask<T>(ptt: &Ptt, request: impl FnOnce(Reply<T>) -> Msg) -> Result<T, &'static str> {
    let (reply, mut answer) = reply_channel(1);
    ptt.send(request(reply)).map_err(PttError::code)?;
    // No answer at all means the worker ended first.
    let result = answer.recv().await.unwrap_or(Err(PttError::Closed));
    result.map_err(PttError::code)
}

/// Binds push-to-talk to a key or mouse button; `null` removes the binding and the hooks.
/// Setting the same binding again changes nothing. Also cancels a waiting `ptt_capture_next`.
#[tauri::command]
pub async fn ptt_set_binding(
    ptt: State<'_, Ptt>,
    binding: Option<Binding>,
) -> Result<(), &'static str> {
    ask(&ptt, |reply| Msg::SetBinding(binding, reply)).await
}

/// Sets the mute and deafen hotkeys (each a key or mouse button, or `null`); `null` for both
/// removes them and their hooks. The same keys again change nothing; the same key for both is
/// `"conflict"`. Also cancels a waiting `ptt_capture_next`. The page sends them only during a call.
#[tauri::command]
pub async fn hotkeys_set(
    ptt: State<'_, Ptt>,
    mute: Option<Binding>,
    deafen: Option<Binding>,
) -> Result<(), &'static str> {
    let keys = HotkeyBindings { mute, deafen };
    ask(&ptt, |reply| Msg::SetHotkeys(keys, reply)).await
}

/// Resolves with the next key-down or side/middle mouse button-down made with a Nightjar window
/// in front (presses for other programs are ignored and it keeps waiting), without binding it.
/// Escape, a newer capture or `ptt_set_binding` end it with the error `"cancelled"`.
#[tauri::command]
pub async fn ptt_capture_next(ptt: State<'_, Ptt>) -> Result<Binding, &'static str> {
    ask(&ptt, Msg::Capture).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hotkeys::{HotkeyAction, HotkeyBindings};
    use std::cell::{Cell, RefCell};
    use std::rc::Rc;
    use std::sync::Arc;
    use std::sync::mpsc;
    use std::thread;

    use serde::de::DeserializeOwned;
    use tauri::ipc::{InvokeResponseBody, IpcResponse};
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::System::Threading::GetThreadPriority;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP,
        WM_MOUSEHWHEEL, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN,
        WM_SYSKEYUP, WM_XBUTTONDOWN, WM_XBUTTONUP,
    };

    const V: u8 = 0x56;
    const B: u8 = 0x42;
    const F13: u8 = 0x7C;
    const F14: u8 = 0x7D;
    const ESCAPE: u8 = 0x1B;
    const LEFT_CTRL: u8 = 0xA2;
    const RIGHT_CTRL: u8 = 0xA3;

    fn key(vk: u8) -> Binding {
        Binding::Key {
            vk: NonZeroU8::new(vk).unwrap(),
        }
    }

    fn mouse(button: MouseButton) -> Binding {
        Binding::Mouse { button }
    }

    fn down(input: Binding) -> InputEvent {
        InputEvent { input, down: true }
    }

    fn up(input: Binding) -> InputEvent {
        InputEvent { input, down: false }
    }

    /// What the keyboard hook queues for a real (not injected) key message.
    fn raw_key(message: u32, vk: u8) -> RawEvent {
        RawEvent {
            device: Device::Keyboard,
            message,
            data: u32::from(vk),
            injected: false,
        }
    }

    /// What the mouse hook queues: for the X buttons the button number is the high word of the data.
    fn raw_mouse(message: u32, xbutton: u16) -> RawEvent {
        RawEvent {
            device: Device::Mouse,
            message,
            data: u32::from(xbutton) << 16,
            injected: false,
        }
    }

    // --- pressed state ---------------------------------------------------------------------

    #[test]
    fn repeat_keydown_emits_once() {
        let mut state = PttState::new(key(V));
        assert_eq!(state.on_input(down(key(V))), Some(true));
        assert_eq!(state.on_input(down(key(V))), None);
        assert_eq!(state.on_input(down(key(V))), None);
    }

    #[test]
    fn other_key_is_ignored() {
        let mut state = PttState::new(key(V));
        assert_eq!(state.on_input(down(key(B))), None);
        assert_eq!(state.on_input(down(mouse(MouseButton::X1))), None);
        assert_eq!(state.on_input(down(key(V))), Some(true));
        // Another key going up does not close the mic.
        assert_eq!(state.on_input(up(key(B))), None);
        assert_eq!(state.on_input(up(key(V))), Some(false));
    }

    #[test]
    fn release_emits_false() {
        let mut state = PttState::new(key(V));
        assert_eq!(state.on_input(down(key(V))), Some(true));
        assert_eq!(state.on_input(up(key(V))), Some(false));
        assert_eq!(state.on_input(up(key(V))), None);
    }

    #[test]
    fn mouse_x2_binding_matches_xbutton2_only() {
        let mut state = PttState::new(mouse(MouseButton::X2));
        let x1_down = translate(raw_mouse(WM_XBUTTONDOWN, 1)).unwrap();
        let x2_down = translate(raw_mouse(WM_XBUTTONDOWN, 2)).unwrap();
        let x2_up = translate(raw_mouse(WM_XBUTTONUP, 2)).unwrap();
        let middle_down = translate(raw_mouse(WM_MBUTTONDOWN, 0)).unwrap();
        assert_eq!(state.on_input(x1_down), None);
        assert_eq!(state.on_input(middle_down), None);
        // VK_XBUTTON2 (0x06) as a keyboard key is not the mouse button.
        assert_eq!(state.on_input(down(key(0x06))), None);
        assert_eq!(state.on_input(x2_down), Some(true));
        assert_eq!(
            state.on_input(translate(raw_mouse(WM_XBUTTONUP, 1)).unwrap()),
            None
        );
        assert_eq!(state.on_input(x2_up), Some(false));
    }

    #[test]
    fn left_and_right_ctrl_are_distinct() {
        // The low-level hook reports the side-specific codes, never the generic VK_CONTROL.
        let mut state = PttState::new(key(RIGHT_CTRL));
        let event = |message, vk| translate(raw_key(message, vk)).unwrap();
        assert_eq!(state.on_input(event(WM_KEYDOWN, LEFT_CTRL)), None);
        assert_eq!(state.on_input(event(WM_KEYDOWN, RIGHT_CTRL)), Some(true));
        assert_eq!(state.on_input(event(WM_KEYUP, LEFT_CTRL)), None);
        assert_eq!(state.on_input(event(WM_KEYUP, RIGHT_CTRL)), Some(false));
    }

    #[test]
    fn poll_releases_a_stuck_key() {
        let mut state = PttState::new(key(V));
        assert_eq!(state.on_input(down(key(V))), Some(true));
        assert_eq!(state.on_poll(true), None);
        assert_eq!(state.on_poll(false), Some(false));
        assert_eq!(state.on_poll(false), None);
    }

    #[test]
    fn poll_while_released_is_quiet() {
        let mut state = PttState::new(key(V));
        assert_eq!(state.on_poll(false), None);
        // A poll never opens the mic: only a key-down from the hook does.
        assert_eq!(state.on_poll(true), None);
        assert_eq!(state.on_input(down(key(V))), Some(true));
    }

    // --- raw events ------------------------------------------------------------------------

    #[test]
    fn keys_held_with_alt_arrive_as_syskey_messages() {
        assert_eq!(translate(raw_key(WM_SYSKEYDOWN, V)), Some(down(key(V))));
        assert_eq!(translate(raw_key(WM_SYSKEYUP, V)), Some(up(key(V))));
    }

    #[test]
    fn events_without_a_bindable_code_are_dropped() {
        // vk 0 and codes above 255 cannot be a binding.
        for data in [0, 256, 0x1_0056] {
            let raw = RawEvent {
                data,
                ..raw_key(WM_KEYDOWN, V)
            };
            assert_eq!(translate(raw), None);
        }
        // An X button other than 1 or 2, and a message of neither kind.
        assert_eq!(translate(raw_mouse(WM_XBUTTONDOWN, 3)), None);
        assert_eq!(translate(raw_mouse(WM_MOUSEMOVE, 0)), None);
        assert_eq!(translate(raw_key(WM_MOUSEMOVE, V)), None);
    }

    #[test]
    fn mouse_moves_wheel_and_main_buttons_never_reach_the_queue() {
        for message in [
            WM_MOUSEMOVE,
            WM_MOUSEWHEEL,
            WM_MOUSEHWHEEL,
            WM_LBUTTONDOWN,
            WM_LBUTTONUP,
            WM_RBUTTONDOWN,
            WM_RBUTTONUP,
        ] {
            assert!(!is_button_message(message), "{message:#x}");
        }
        for message in [WM_XBUTTONDOWN, WM_XBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP] {
            assert!(is_button_message(message), "{message:#x}");
        }
    }

    // --- hook thread: which hooks, the guard, the queue, when to stop ---------------------

    #[test]
    fn only_the_hook_the_binding_needs() {
        use HookKind::{Keyboard, Mouse};
        assert_eq!(hooks_for(false, None), []);
        assert_eq!(hooks_for(false, Some(key(V))), [Keyboard]);
        assert_eq!(hooks_for(false, Some(mouse(MouseButton::X1))), [Mouse]);
        assert_eq!(hooks_for(true, None), [Keyboard, Mouse]);
        assert_eq!(hooks_for(true, Some(key(V))), [Keyboard, Mouse]);
    }

    #[test]
    fn guard_unhooks_on_drop() {
        let unhooked = RefCell::new(Vec::new());
        {
            let mut guard = HookGuard::new(|hook: u32| unhooked.borrow_mut().push(hook));
            guard.push(1);
            guard.push(2);
            assert!(unhooked.borrow().is_empty());
        }
        assert_eq!(*unhooked.borrow(), [2, 1]);
    }

    #[test]
    fn guard_unhooks_when_the_thread_panics() {
        let unhooked = Arc::new(AtomicU32::new(0));
        let counter = Arc::clone(&unhooked);
        let hook_thread = thread::spawn(move || {
            let mut guard = HookGuard::new(move |_hook: u32| {
                counter.fetch_add(1, Ordering::SeqCst);
            });
            guard.push(1);
            guard.push(2);
            panic!("simulated hook thread panic (expected in this test)");
        });
        assert!(hook_thread.join().is_err());
        assert_eq!(unhooked.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn worker_gone_stops_the_hook_thread() {
        let (queue, worker_end) = mpsc::sync_channel(4);
        let ctx = HookCtx::new(queue, thread::current(), false);
        assert_eq!(ctx.offer(raw_key(WM_KEYDOWN, V)), Offer::Sent);
        assert!(!must_stop(1, ctx.worker_gone()));
        // The worker died: its end of the queue is closed.
        drop(worker_end);
        assert_eq!(ctx.offer(raw_key(WM_KEYUP, V)), Offer::WorkerGone);
        assert!(must_stop(1, ctx.worker_gone()));
    }

    #[test]
    fn quit_message_or_pump_failure_stops_the_hook_thread() {
        assert!(!must_stop(1, false));
        assert!(must_stop(0, false));
        assert!(must_stop(-1, false));
    }

    /// A stand-in for a hook thread: no hooks, no message queue; it ends when `quit` gets a
    /// message or is dropped.
    fn fake_hook_thread(quit: mpsc::Receiver<()>) -> Running {
        let (ended_tx, ended) = mpsc::channel();
        let thread = thread::spawn(move || {
            let _ended: mpsc::Sender<()> = ended_tx;
            let _ = quit.recv();
        });
        Running {
            thread,
            thread_id: 0,
            ended,
        }
    }

    #[test]
    fn a_failed_quit_post_is_retried_until_the_thread_ends() {
        let (quit, quit_rx) = mpsc::channel();
        let attempts = Cell::new(0);
        let post = |_id| {
            attempts.set(attempts.get() + 1);
            attempts.get() >= 3 && quit.send(()).is_ok()
        };
        assert!(stop_running(
            fake_hook_thread(quit_rx),
            post,
            Duration::from_secs(5)
        ));
        assert_eq!(attempts.get(), 3);
    }

    #[test]
    fn a_hook_thread_that_already_ended_is_joined_without_waiting() {
        let (quit, quit_rx) = mpsc::channel::<()>();
        let running = fake_hook_thread(quit_rx);
        drop(quit);
        let started = Instant::now();
        assert!(stop_running(running, |_id| false, Duration::from_secs(5)));
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn a_hook_thread_that_never_quits_is_left_after_the_wait() {
        let (quit, quit_rx) = mpsc::channel::<()>();
        let attempts = Cell::new(0);
        let post = |_id| {
            attempts.set(attempts.get() + 1);
            false
        };
        let started = Instant::now();
        assert!(!stop_running(
            fake_hook_thread(quit_rx),
            post,
            Duration::from_millis(200)
        ));
        assert!(started.elapsed() >= Duration::from_millis(200));
        // Retried within the wait, not once and not in a busy loop.
        assert!((2..=10).contains(&attempts.get()), "{}", attempts.get());
        drop(quit);
    }

    #[test]
    fn a_hook_thread_that_ends_on_its_own_is_reported_once() {
        let (queue, _inbox) = mpsc::sync_channel(1);
        let (quit, quit_rx) = mpsc::channel::<()>();
        let mut hooks = HookThread {
            queue,
            worker: thread::current(),
            running: Some(fake_hook_thread(quit_rx)),
        };
        assert!(!hooks.ended());
        drop(quit);
        let started = Instant::now();
        while !hooks.ended() {
            assert!(started.elapsed() < Duration::from_secs(5), "never noticed");
            thread::sleep(Duration::from_millis(1));
        }
        assert!(hooks.running.is_none());
        assert!(!hooks.ended());
    }

    #[test]
    fn full_queue_drops_and_counts() {
        let (queue, worker_end) = mpsc::sync_channel(2);
        let ctx = HookCtx::new(queue, thread::current(), false);
        assert_eq!(ctx.offer(raw_key(WM_KEYDOWN, V)), Offer::Sent);
        assert_eq!(ctx.offer(raw_key(WM_KEYDOWN, V)), Offer::Sent);
        assert_eq!(ctx.offer(raw_key(WM_KEYDOWN, V)), Offer::Dropped);
        assert_eq!(ctx.offer(raw_key(WM_KEYUP, V)), Offer::Dropped);
        assert_eq!(ctx.dropped(), 2);
        assert!(!ctx.worker_gone());
        assert_eq!(worker_end.try_iter().count(), 2);
    }

    #[test]
    fn injected_events_are_ignored_unless_allowed() {
        let injected = RawEvent {
            injected: true,
            ..raw_key(WM_KEYDOWN, V)
        };
        let (queue, worker_end) = mpsc::sync_channel(4);
        let product = HookCtx::new(queue.clone(), thread::current(), false);
        assert_eq!(product.offer(injected), Offer::Ignored);
        assert_eq!(worker_end.try_iter().count(), 0);
        let harness = HookCtx::new(queue, thread::current(), true);
        assert_eq!(harness.offer(injected), Offer::Sent);
        assert_eq!(worker_end.try_iter().count(), 1);
    }

    /// Calls the real hook callbacks the way Windows does, on a thread with a published context
    /// (no hook is installed: outside a hook, `CallNextHookEx` just returns).
    #[test]
    fn callbacks_queue_only_the_events_they_keep() {
        let (queue, worker_end) = mpsc::sync_channel(8);
        let ctx = HookCtx::new(queue, thread::current(), false);
        let slot = CtxSlot::publish(&ctx);
        let key = KBDLLHOOKSTRUCT {
            vkCode: u32::from(V),
            scanCode: 0,
            flags: 0,
            time: 0,
            dwExtraInfo: 0,
        };
        let injected_key = KBDLLHOOKSTRUCT {
            flags: LLKHF_INJECTED,
            ..key
        };
        let x2 = MSLLHOOKSTRUCT {
            pt: POINT { x: 0, y: 0 },
            mouseData: u32::from(XBUTTON2) << 16,
            flags: 0,
            time: 0,
            dwExtraInfo: 0,
        };
        let key_hook = |code: i32, message: u32, info: &KBDLLHOOKSTRUCT| {
            // SAFETY: `info` is valid for the call, as Windows guarantees for HC_ACTION.
            unsafe { keyboard_proc(code, message as WPARAM, ptr::from_ref(info) as LPARAM) };
        };
        let mouse_hook = |message: u32, info: &MSLLHOOKSTRUCT| {
            let (code, info) = (HC_ACTION as i32, ptr::from_ref(info) as LPARAM);
            // SAFETY: as above.
            unsafe { mouse_proc(code, message as WPARAM, info) };
        };

        key_hook(HC_ACTION as i32, WM_KEYDOWN, &key);
        key_hook(HC_ACTION as i32, WM_KEYUP, &injected_key);
        // A negative code is only passed on.
        key_hook(-1, WM_KEYUP, &key);
        mouse_hook(WM_MOUSEMOVE, &x2);
        mouse_hook(WM_MOUSEWHEEL, &x2);
        mouse_hook(WM_LBUTTONDOWN, &x2);
        mouse_hook(WM_XBUTTONDOWN, &x2);
        let queued: Vec<RawEvent> = worker_end
            .try_iter()
            .map(|msg| match msg {
                Msg::Raw(raw) => raw,
                _ => panic!("the hooks only queue raw events"),
            })
            .collect();
        assert_eq!(
            queued,
            [raw_key(WM_KEYDOWN, V), raw_mouse(WM_XBUTTONDOWN, 2)]
        );
        // Debug builds time every event the callbacks see, the ignored ones included.
        #[cfg(debug_assertions)]
        assert_eq!(ctx.timing.events.load(Ordering::Relaxed), 6);

        // The worker died: the next kept event tells the hook thread to stop.
        drop(worker_end);
        assert!(!ctx.worker_gone());
        mouse_hook(WM_MOUSEMOVE, &x2);
        assert!(!ctx.worker_gone());
        key_hook(HC_ACTION as i32, WM_KEYUP, &key);
        assert!(must_stop(1, ctx.worker_gone()));

        // Without a context (this thread has no hooks) a callback only passes the event on.
        drop(slot);
        key_hook(HC_ACTION as i32, WM_KEYDOWN, &key);
        assert_eq!(ctx.dropped(), 0);
    }

    // --- worker ----------------------------------------------------------------------------

    type HookLog = Rc<RefCell<Vec<&'static [HookKind]>>>;

    /// Records what the worker asks for; like the real thing, a failed install leaves no hook.
    struct FakeHooks {
        log: HookLog,
        /// How many of the next installs fail.
        failures: Rc<Cell<u32>>,
        /// Set by a test: the hook thread ended on its own (`GetMessageW` returned -1).
        ended: Rc<Cell<bool>>,
    }

    impl Hooks for FakeHooks {
        fn set(&mut self, kinds: &'static [HookKind]) -> Result<(), PttError> {
            self.ended.set(false);
            if !kinds.is_empty() && self.failures.get() > 0 {
                self.failures.set(self.failures.get() - 1);
                self.log.borrow_mut().push(&[]);
                return Err(PttError::HookFailed);
            }
            self.log.borrow_mut().push(kinds);
            Ok(())
        }

        fn ended(&mut self) -> bool {
            self.ended.replace(false)
        }
    }

    /// A worker with fake hooks, a fake key state and a recorded `ptt` event.
    struct Rig {
        worker: Worker<FakeHooks>,
        emitted: Rc<RefCell<Vec<bool>>>,
        hooks: HookLog,
        hook_failures: Rc<Cell<u32>>,
        hook_thread_ended: Rc<Cell<bool>>,
        held: Rc<Cell<bool>>,
        polls: Rc<Cell<u32>>,
        /// How many times the page was told the binding's hook is lost for good.
        lost: Rc<Cell<u32>>,
        /// Whether one of our windows is in front; true unless a test says otherwise.
        in_front: Rc<Cell<bool>>,
        front_reads: Rc<Cell<u32>>,
        /// The `hotkey` events, in order.
        fired: Rc<RefCell<Vec<HotkeyAction>>>,
        /// How many times the page was told the hotkeys' hook is lost for good.
        hotkeys_lost: Rc<Cell<u32>>,
        /// When set, the keys that read down (`is_down`); otherwise every key reads as `held`.
        down_keys: Rc<RefCell<Option<Vec<Binding>>>>,
        t0: Instant,
    }

    impl Rig {
        fn new() -> Self {
            let emitted = Rc::new(RefCell::new(Vec::new()));
            let hooks = HookLog::default();
            let hook_failures = Rc::new(Cell::new(0));
            let hook_thread_ended = Rc::new(Cell::new(false));
            let held = Rc::new(Cell::new(true));
            let polls = Rc::new(Cell::new(0));
            let lost = Rc::new(Cell::new(0));
            let in_front = Rc::new(Cell::new(true));
            let front_reads = Rc::new(Cell::new(0));
            let fired = Rc::new(RefCell::new(Vec::new()));
            let hotkeys_lost = Rc::new(Cell::new(0));
            let down_keys: Rc<RefCell<Option<Vec<Binding>>>> = Rc::new(RefCell::new(None));
            let worker = Worker::new(
                FakeHooks {
                    log: Rc::clone(&hooks),
                    failures: Rc::clone(&hook_failures),
                    ended: Rc::clone(&hook_thread_ended),
                },
                Box::new({
                    let emitted = Rc::clone(&emitted);
                    move |pressed| emitted.borrow_mut().push(pressed)
                }),
                Box::new({
                    let (held, polls) = (Rc::clone(&held), Rc::clone(&polls));
                    let down_keys = Rc::clone(&down_keys);
                    move |binding| {
                        polls.set(polls.get() + 1);
                        match &*down_keys.borrow() {
                            Some(keys) => keys.contains(&binding),
                            None => held.get(),
                        }
                    }
                }),
                Box::new({
                    let lost = Rc::clone(&lost);
                    move || lost.set(lost.get() + 1)
                }),
                Box::new({
                    let (in_front, reads) = (Rc::clone(&in_front), Rc::clone(&front_reads));
                    move || {
                        reads.set(reads.get() + 1);
                        in_front.get()
                    }
                }),
            )
            .with_hotkeys(
                Box::new({
                    let fired = Rc::clone(&fired);
                    move |action| fired.borrow_mut().push(action)
                }),
                Box::new({
                    let hotkeys_lost = Rc::clone(&hotkeys_lost);
                    move || hotkeys_lost.set(hotkeys_lost.get() + 1)
                }),
            );
            Self {
                worker,
                emitted,
                hooks,
                hook_failures,
                hook_thread_ended,
                held,
                polls,
                lost,
                in_front,
                front_reads,
                fired,
                hotkeys_lost,
                down_keys,
                t0: Instant::now(),
            }
        }

        fn at(&self, ms: u64) -> Instant {
            self.t0 + Duration::from_millis(ms)
        }

        fn set(&mut self, binding: Option<Binding>) -> Result<(), PttError> {
            let (reply, mut answer) = tauri::async_runtime::channel(1);
            self.worker.handle(Msg::SetBinding(binding, reply), self.t0);
            answer.try_recv().expect("set_binding always answers")
        }

        fn capture(&mut self) -> tauri::async_runtime::Receiver<Result<Binding, PttError>> {
            let (reply, answer) = tauri::async_runtime::channel(1);
            self.worker.handle(Msg::Capture(reply), self.t0);
            answer
        }

        fn input(&mut self, raw: RawEvent) {
            self.input_at(raw, 0);
        }

        fn input_at(&mut self, raw: RawEvent, ms: u64) {
            let now = self.at(ms);
            self.worker.tick(now);
            self.worker.handle(Msg::Raw(raw), now);
        }

        fn emitted(&self) -> Vec<bool> {
            self.emitted.borrow().clone()
        }

        fn set_hotkeys(
            &mut self,
            mute: Option<Binding>,
            deafen: Option<Binding>,
        ) -> Result<(), PttError> {
            let (reply, mut answer) = tauri::async_runtime::channel(1);
            let keys = HotkeyBindings { mute, deafen };
            self.worker.handle(Msg::SetHotkeys(keys, reply), self.t0);
            answer.try_recv().expect("set_hotkeys always answers")
        }

        /// From now on exactly these keys read down.
        fn keys_down(&self, keys: &[Binding]) {
            *self.down_keys.borrow_mut() = Some(keys.to_vec());
        }

        fn fired(&self) -> Vec<HotkeyAction> {
            self.fired.borrow().clone()
        }

        fn hooks(&self) -> Vec<&'static [HookKind]> {
            self.hooks.borrow().clone()
        }
    }

    const KEYBOARD: &[HookKind] = &[HookKind::Keyboard];
    const MOUSE: &[HookKind] = &[HookKind::Mouse];
    const BOTH: &[HookKind] = &[HookKind::Keyboard, HookKind::Mouse];
    const NONE: &[HookKind] = &[];

    #[test]
    fn binding_installs_its_hook_and_removal_removes_it() {
        let mut rig = Rig::new();
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD]);
        assert_eq!(rig.set(None), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE]);
        assert_eq!(rig.set(Some(mouse(MouseButton::X2))), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE, MOUSE]);
        assert!(rig.emitted().is_empty());
    }

    #[test]
    fn same_binding_again_leaves_the_hooks_alone() {
        let mut rig = Rig::new();
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD]);
        // Still pressed: nothing was reset.
        assert_eq!(rig.emitted(), [true]);
        assert_eq!(rig.set(None), Ok(()));
        assert_eq!(rig.set(None), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE]);
    }

    #[test]
    fn press_and_release_reach_the_page_once_each() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        for _ in 0..3 {
            rig.input(raw_key(WM_KEYDOWN, V));
        }
        rig.input(raw_key(WM_KEYDOWN, B));
        rig.input(raw_key(WM_KEYUP, B));
        rig.input(raw_key(WM_KEYUP, V));
        assert_eq!(rig.emitted(), [true, false]);
    }

    #[test]
    fn nothing_is_emitted_without_a_binding() {
        let mut rig = Rig::new();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.input(raw_mouse(WM_XBUTTONDOWN, 1));
        assert!(rig.emitted().is_empty());
        assert!(rig.hooks().is_empty());
    }

    #[test]
    fn binding_change_while_pressed_releases() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(rig.set(Some(key(B))), Ok(()));
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        // The old key no longer talks; the new one does.
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(rig.emitted(), [true, false]);
        rig.input(raw_key(WM_KEYDOWN, B));
        assert_eq!(rig.emitted(), [true, false, true]);
    }

    #[test]
    fn removing_the_binding_while_pressed_releases() {
        let mut rig = Rig::new();
        rig.set(Some(mouse(MouseButton::Middle))).unwrap();
        rig.input(raw_mouse(WM_MBUTTONDOWN, 0));
        assert_eq!(rig.set(None), Ok(()));
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.hooks(), [MOUSE, NONE]);
        // No watchdog left running for a binding that is gone.
        rig.worker.tick(rig.at(1_000));
        assert_eq!(rig.polls.get(), 0);
    }

    #[test]
    fn hook_failure_is_reported_and_leaves_no_binding() {
        let mut rig = Rig::new();
        rig.hook_failures.set(1);
        assert_eq!(rig.set(Some(key(V))), Err(PttError::HookFailed));
        rig.input(raw_key(WM_KEYDOWN, V));
        assert!(rig.emitted().is_empty());
        // Setting it again retries the install.
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(rig.hooks(), [NONE, KEYBOARD]);
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(rig.emitted(), [true]);
    }

    #[test]
    fn capture_resolves_with_the_next_key_down_and_restores_the_bound_hook() {
        let mut rig = Rig::new();
        rig.set(Some(mouse(MouseButton::X1))).unwrap();
        let mut answer = rig.capture();
        assert_eq!(rig.hooks(), [MOUSE, BOTH]);
        // A release (of the key that opened the capture, say) is not a choice.
        rig.input(raw_key(WM_KEYUP, B));
        assert!(answer.try_recv().is_err());
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(answer.try_recv().unwrap(), Ok(key(F13)));
        assert_eq!(rig.hooks(), [MOUSE, BOTH, MOUSE]);
        // The capture only reports: the binding is still the old one and nothing was "pressed".
        assert!(rig.emitted().is_empty());
        rig.input(raw_mouse(WM_XBUTTONDOWN, 1));
        assert_eq!(rig.emitted(), [true]);
    }

    #[test]
    fn capture_takes_a_side_or_middle_mouse_button() {
        for (raw, button) in [
            (raw_mouse(WM_XBUTTONDOWN, 1), MouseButton::X1),
            (raw_mouse(WM_XBUTTONDOWN, 2), MouseButton::X2),
            (raw_mouse(WM_MBUTTONDOWN, 0), MouseButton::Middle),
        ] {
            let mut rig = Rig::new();
            let mut answer = rig.capture();
            rig.input(raw);
            assert_eq!(answer.try_recv().unwrap(), Ok(mouse(button)));
            // No binding was set, so no hook stays behind.
            assert_eq!(rig.hooks(), [BOTH, NONE]);
        }
    }

    #[test]
    fn capture_escape_cancels() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        let mut answer = rig.capture();
        rig.input(raw_key(WM_KEYDOWN, ESCAPE));
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::Cancelled));
        assert_eq!(rig.hooks(), [KEYBOARD, BOTH, KEYBOARD]);
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(rig.emitted(), [true]);
    }

    #[test]
    fn capture_while_pressed_releases_first_and_does_not_talk() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        let mut answer = rig.capture();
        assert_eq!(rig.emitted(), [true, false]);
        // Choosing the bound key again is a capture, not a press.
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(answer.try_recv().unwrap(), Ok(key(V)));
        assert_eq!(rig.emitted(), [true, false]);
        rig.worker.tick(rig.at(1_000));
        assert_eq!(rig.polls.get(), 0);
    }

    #[test]
    fn set_binding_cancels_a_pending_capture() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        let mut answer = rig.capture();
        // Same binding as before: the capture's two hooks must still go away.
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::Cancelled));
        assert_eq!(rig.hooks(), [KEYBOARD, BOTH, KEYBOARD]);
        let mut answer = rig.capture();
        assert_eq!(rig.set(None), Ok(()));
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::Cancelled));
        assert_eq!(rig.hooks().last(), Some(&NONE));
    }

    #[test]
    fn a_new_capture_cancels_the_older_one() {
        let mut rig = Rig::new();
        let mut first = rig.capture();
        let mut second = rig.capture();
        assert_eq!(first.try_recv().unwrap(), Err(PttError::Cancelled));
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(second.try_recv().unwrap(), Ok(key(V)));
    }

    #[test]
    fn capture_reports_a_hook_failure_and_keeps_the_binding() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.hook_failures.set(1);
        let mut answer = rig.capture();
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::HookFailed));
        // The capture's hooks failed; the binding's own hook went back in.
        assert_eq!(rig.hooks(), [KEYBOARD, NONE, KEYBOARD]);
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(rig.emitted(), [true]);
    }

    #[test]
    fn a_binding_whose_hook_cannot_be_restored_is_dropped() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.hook_failures.set(2);
        let mut answer = rig.capture();
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::HookFailed));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE, NONE]);
        // Not hooked, so not bound: setting the same binding again installs it.
        rig.input(raw_key(WM_KEYDOWN, V));
        assert!(rig.emitted().is_empty());
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE, NONE, KEYBOARD]);
    }

    #[test]
    fn a_hook_thread_that_ended_on_its_own_is_reinstalled_by_the_same_binding() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        // `GetMessageW` failed: the hook thread removed its hooks and ended.
        rig.hook_thread_ended.set(true);
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        // The press could not be followed any more, so it was released first.
        assert_eq!(rig.emitted(), [true, false]);
        rig.input(raw_key(WM_KEYDOWN, V));
        assert_eq!(rig.emitted(), [true, false, true]);
    }

    #[test]
    fn set_binding_after_the_hook_thread_ended_during_a_capture_cancels_it() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        let mut answer = rig.capture();
        rig.hook_thread_ended.set(true);
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        // The set is the re-install: one install, not one per cause.
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::Cancelled));
        assert_eq!(rig.hooks(), [KEYBOARD, BOTH, KEYBOARD]);
        assert_eq!(rig.lost.get(), 0);
    }

    // --- re-install of a hook Windows dropped ----------------------------------------------

    fn retry_ms() -> u64 {
        u64::try_from(REINSTALL_RETRY.as_millis()).unwrap()
    }

    #[test]
    fn a_key_up_the_hook_missed_reinstalls_the_hook() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.held.set(false);
        rig.worker.tick(rig.at(100));
        // The mic closes at once; the key-up may still be on its way, so no swap yet.
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.hooks(), [KEYBOARD]);
        assert_eq!(rig.worker.next_due(), Some(rig.at(100 + grace_ms())));
        rig.worker.tick(rig.at(100 + grace_ms()));
        // Windows dropped the hook (that is why the key-up never came): a fresh one goes in.
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        assert_eq!(rig.lost.get(), 0);
        assert!(rig.worker.reinstall.is_none());
        rig.input_at(raw_key(WM_KEYDOWN, V), 200);
        assert_eq!(rig.emitted(), [true, false, true]);
    }

    #[test]
    fn a_key_still_down_or_a_normal_release_reinstalls_nothing() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.worker.tick(rig.at(100));
        rig.input_at(raw_key(WM_KEYUP, V), 150);
        rig.worker.tick(rig.at(1_000));
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.hooks(), [KEYBOARD]);
    }

    #[test]
    fn a_hook_thread_that_ended_on_its_own_is_reinstalled() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        // `GetMessageW` failed: the hook thread removed its hooks and ended.
        rig.hook_thread_ended.set(true);
        rig.worker.tick(rig.at(10));
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        // The press could not be followed any more, so it was released.
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.lost.get(), 0);
        rig.input_at(raw_key(WM_KEYDOWN, V), 20);
        assert_eq!(rig.emitted(), [true, false, true]);
    }

    #[test]
    fn a_capture_survives_its_hook_thread_ending() {
        let mut rig = Rig::new();
        let mut answer = rig.capture();
        rig.hook_thread_ended.set(true);
        rig.worker.tick(rig.at(10));
        assert_eq!(rig.hooks(), [BOTH, BOTH]);
        assert!(answer.try_recv().is_err());
        rig.input_at(raw_key(WM_KEYDOWN, F13), 20);
        assert_eq!(answer.try_recv().unwrap(), Ok(key(F13)));
    }

    #[test]
    fn a_failed_reinstall_is_retried_then_given_up_and_reported() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.hook_failures.set(REINSTALL_ATTEMPTS);
        rig.hook_thread_ended.set(true);
        rig.worker.tick(rig.at(0));
        assert_eq!(rig.hooks().len(), 2);
        // The worker wakes up for the retry, not before.
        assert_eq!(rig.worker.next_due(), Some(rig.at(retry_ms())));
        rig.worker.tick(rig.at(retry_ms() - 1));
        assert_eq!(rig.hooks().len(), 2);
        for n in 1..u64::from(REINSTALL_ATTEMPTS) {
            assert_eq!(rig.lost.get(), 0);
            rig.worker.tick(rig.at(retry_ms() * n));
        }
        let mut expected = vec![KEYBOARD];
        expected.extend(std::iter::repeat_n(NONE, REINSTALL_ATTEMPTS as usize));
        assert_eq!(rig.hooks(), expected);
        assert_eq!(rig.lost.get(), 1);
        assert_eq!(rig.worker.next_due(), None);
        // Not hooked, so not bound: nothing talks, and the same binding set again installs it.
        rig.input_at(raw_key(WM_KEYDOWN, V), 60_000);
        assert!(rig.emitted().is_empty());
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(rig.hooks().last(), Some(&KEYBOARD));
        assert_eq!(rig.lost.get(), 1);
    }

    #[test]
    fn a_reinstall_that_works_on_a_retry_keeps_the_binding() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.hook_failures.set(1);
        rig.hook_thread_ended.set(true);
        rig.worker.tick(rig.at(0));
        rig.worker.tick(rig.at(retry_ms()));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE, KEYBOARD]);
        assert_eq!(rig.lost.get(), 0);
        assert!(rig.worker.reinstall.is_none());
        rig.input_at(raw_key(WM_KEYDOWN, V), retry_ms() + 10);
        assert_eq!(rig.emitted(), [true]);
    }

    #[test]
    fn a_reinstall_given_up_during_a_capture_fails_the_capture() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        let mut answer = rig.capture();
        rig.hook_failures.set(REINSTALL_ATTEMPTS);
        rig.hook_thread_ended.set(true);
        for n in 0..u64::from(REINSTALL_ATTEMPTS) {
            rig.worker.tick(rig.at(retry_ms() * n));
        }
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::HookFailed));
        // The binding went with it, and the page is told.
        assert_eq!(rig.lost.get(), 1);
        rig.input_at(raw_key(WM_KEYDOWN, V), 60_000);
        assert!(rig.emitted().is_empty());
    }

    #[test]
    fn set_binding_during_a_pending_reinstall_installs_at_once() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.hook_failures.set(1);
        rig.hook_thread_ended.set(true);
        rig.worker.tick(rig.at(0));
        // The same binding: not a no-op while it is not hooked.
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE, KEYBOARD]);
        assert_eq!(rig.worker.next_due(), None);
        rig.worker.tick(rig.at(10 * retry_ms()));
        assert_eq!(rig.hooks().len(), 3);
        assert_eq!(rig.lost.get(), 0);
    }

    #[test]
    fn a_hook_thread_that_keeps_ending_is_given_up() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        // Each re-install works, but the new thread ends again soon after.
        let mut ms = 0;
        for _ in 0..REINSTALL_ATTEMPTS {
            rig.hook_thread_ended.set(true);
            rig.worker.tick(rig.at(ms));
            ms += 1_000;
        }
        assert_eq!(rig.hooks().len(), 1 + REINSTALL_ATTEMPTS as usize);
        assert_eq!(rig.lost.get(), 0);
        rig.hook_thread_ended.set(true);
        rig.worker.tick(rig.at(ms));
        assert_eq!(rig.hooks().len(), 1 + REINSTALL_ATTEMPTS as usize);
        assert_eq!(rig.lost.get(), 1);
        // The page's retry starts over.
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        rig.hook_thread_ended.set(true);
        rig.worker.tick(rig.at(ms + 10));
        assert_eq!(rig.lost.get(), 1);
        assert_eq!(rig.hooks().last(), Some(&KEYBOARD));
    }

    #[test]
    fn endings_far_apart_are_each_reinstalled() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        let apart = u64::try_from(ENDED_WINDOW.as_millis()).unwrap();
        for n in 0..(2 * u64::from(REINSTALL_ATTEMPTS)) {
            rig.hook_thread_ended.set(true);
            rig.worker.tick(rig.at(n * apart));
        }
        assert_eq!(rig.lost.get(), 0);
        assert_eq!(rig.hooks().len(), 1 + 2 * REINSTALL_ATTEMPTS as usize);
    }

    fn grace_ms() -> u64 {
        u64::try_from(MISSED_KEY_UP_GRACE.as_millis()).unwrap()
    }

    #[test]
    fn a_key_up_that_comes_just_after_the_poll_reinstalls_nothing() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        // The key is already up, but its key-up is still on its way from the hook.
        rig.held.set(false);
        rig.worker.tick(rig.at(100));
        assert_eq!(rig.emitted(), [true, false]);
        rig.input_at(raw_key(WM_KEYUP, V), 100 + grace_ms() / 2);
        rig.worker.tick(rig.at(1_000));
        // The hook delivered it, so it is alive: no hook thread swap.
        assert_eq!(rig.hooks(), [KEYBOARD]);
        assert!(rig.worker.reinstall.is_none());
        assert_eq!(rig.emitted(), [true, false]);
    }

    #[test]
    fn set_binding_after_a_streak_of_endings_installs_without_reporting_a_loss() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        let mut ms = 0;
        for _ in 0..REINSTALL_ATTEMPTS {
            rig.hook_thread_ended.set(true);
            rig.worker.tick(rig.at(ms));
            ms += 1_000;
        }
        // One more ending, first noticed by the page's set_binding: the set is the re-install,
        // so the page must not get `ptt_hook_lost` while it ends up hooked.
        rig.hook_thread_ended.set(true);
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        assert_eq!(rig.lost.get(), 0);
        assert_eq!(rig.hooks().last(), Some(&KEYBOARD));
        rig.input_at(raw_key(WM_KEYDOWN, V), ms);
        assert_eq!(rig.emitted(), [true]);
    }

    // --- a hook Windows removed while the key was up -----------------------------------------

    fn idle_ms() -> u64 {
        u64::try_from(IDLE_POLL_INTERVAL.as_millis()).unwrap()
    }

    #[test]
    fn a_key_down_the_idle_hook_missed_reinstalls_and_talks() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.held.set(true);
        rig.worker.tick(rig.at(0));
        assert_eq!(rig.worker.next_due(), Some(rig.at(idle_ms())));
        rig.worker.tick(rig.at(idle_ms()));
        // One "down" read may be a key-down still on its way: nothing yet.
        assert_eq!(rig.polls.get(), 1);
        assert!(rig.emitted().is_empty());
        assert_eq!(rig.hooks(), [KEYBOARD]);
        for n in 2..=u64::from(IDLE_DOWN_POLLS) {
            rig.worker.tick(rig.at(n * idle_ms()));
        }
        // Down on every read and the hook never said so: it is gone. A fresh one goes in, and
        // the press is real, so the mic opens.
        assert_eq!(rig.emitted(), [true]);
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        assert_eq!(rig.lost.get(), 0);
        // The new hook sees the key-up: an ordinary release.
        let after = u64::from(IDLE_DOWN_POLLS) * idle_ms();
        rig.input_at(raw_key(WM_KEYUP, V), after + 50);
        assert_eq!(rig.emitted(), [true, false]);
        rig.held.set(false);
        rig.worker.tick(rig.at(after + 5_000));
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
    }

    #[test]
    fn a_hook_press_after_one_idle_down_read_reinstalls_nothing() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.worker.tick(rig.at(0));
        assert_eq!(rig.worker.next_due(), Some(rig.at(idle_ms())));
        rig.worker.tick(rig.at(idle_ms()));
        assert_eq!(rig.polls.get(), 1);
        // The key-down was on its way: the hook is alive.
        rig.input_at(raw_key(WM_KEYDOWN, V), idle_ms() + 10);
        rig.input_at(raw_key(WM_KEYUP, V), idle_ms() + 50);
        // Pressed again right away (still down at the next reads): the count started over.
        let base = idle_ms() + 60;
        rig.worker.tick(rig.at(base));
        rig.worker.tick(rig.at(base + idle_ms()));
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.hooks(), [KEYBOARD]);
        rig.held.set(false);
        rig.worker.tick(rig.at(base + 2 * idle_ms()));
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.hooks(), [KEYBOARD]);
    }

    fn poll_ms() -> u64 {
        u64::try_from(POLL_INTERVAL.as_millis()).unwrap()
    }

    /// Binds V with the key held and runs the idle reads until they take it as a dropped hook.
    /// Returns when that happened.
    fn idle_detected_press(rig: &mut Rig) -> u64 {
        rig.set(Some(key(V))).unwrap();
        rig.held.set(true);
        rig.worker.tick(rig.at(0));
        let detected = u64::from(IDLE_DOWN_POLLS) * idle_ms();
        for n in 1..=u64::from(IDLE_DOWN_POLLS) {
            rig.worker.tick(rig.at(n * idle_ms()));
        }
        assert_eq!(rig.emitted(), [true]);
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        detected
    }

    #[test]
    fn a_key_held_by_injected_input_swaps_the_hook_once_then_idle_reads_stop() {
        let mut rig = Rig::new();
        let detected = idle_detected_press(&mut rig);
        // Injected input (a macro tool): the fresh hook skips it too, so its key-up never comes
        // through either; only the pressed poll ends the press.
        rig.held.set(false);
        rig.worker.tick(rig.at(detected + poll_ms()));
        assert_eq!(rig.emitted(), [true, false]);
        rig.worker.tick(rig.at(detected + 1_000));
        // The fresh hook was not dropped: it ignores that key. No second swap.
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        assert!(rig.worker.reinstall.is_none());
        // Held again by the macro: idle detection is off for this binding.
        let polls = rig.polls.get();
        rig.held.set(true);
        for n in 0..40 {
            rig.worker.tick(rig.at(detected + 1_000 + n * idle_ms()));
        }
        assert_eq!(rig.polls.get(), polls);
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        assert_eq!(rig.worker.next_due(), None);
        // The page's next set_binding turns it back on.
        assert_eq!(rig.set(Some(key(V))), Ok(()));
        rig.worker.tick(rig.at(60_000));
        assert_eq!(rig.worker.next_due(), Some(rig.at(60_000 + idle_ms())));
    }

    #[test]
    fn a_real_drop_whose_key_up_the_fresh_hook_sees_keeps_idle_detection_on() {
        let mut rig = Rig::new();
        let detected = idle_detected_press(&mut rig);
        // The fresh hook is alive: it delivers the key-up.
        rig.input_at(raw_key(WM_KEYUP, V), detected + 50);
        rig.held.set(false);
        assert_eq!(rig.emitted(), [true, false]);
        let polls = rig.polls.get();
        rig.worker.tick(rig.at(detected + 1_000));
        rig.worker.tick(rig.at(detected + 1_000 + idle_ms()));
        assert!(rig.polls.get() > polls);
        // Dropped again later: still noticed.
        rig.held.set(true);
        let base = detected + 1_000 + idle_ms();
        for n in 1..=u64::from(IDLE_DOWN_POLLS) {
            rig.worker.tick(rig.at(base + n * idle_ms()));
        }
        assert_eq!(rig.emitted(), [true, false, true]);
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD, KEYBOARD]);
    }

    #[test]
    fn no_idle_poll_without_a_binding_or_during_a_capture() {
        let mut rig = Rig::new();
        for n in 0..10 {
            rig.worker.tick(rig.at(n * idle_ms()));
        }
        assert_eq!(rig.worker.next_due(), None);
        rig.set(Some(key(V))).unwrap();
        let _answer = rig.capture();
        for n in 10..20 {
            rig.worker.tick(rig.at(n * idle_ms()));
        }
        assert_eq!(rig.worker.next_due(), None);
        assert_eq!(rig.polls.get(), 0);
        assert!(rig.emitted().is_empty());
        assert_eq!(rig.hooks(), [KEYBOARD, BOTH]);
    }

    // --- capture only with our window in front -------------------------------------------

    #[test]
    fn capture_ignores_keys_while_another_app_is_in_front() {
        let mut rig = Rig::new();
        rig.in_front.set(false);
        let mut answer = rig.capture();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.input(raw_mouse(WM_XBUTTONDOWN, 1));
        // Not even Escape: the key belongs to the app in front.
        rig.input(raw_key(WM_KEYDOWN, ESCAPE));
        assert!(answer.try_recv().is_err());
        assert_eq!(rig.hooks(), [BOTH]);
        // The user comes back to Nightjar: the capture is still waiting.
        rig.in_front.set(true);
        rig.input(raw_key(WM_KEYDOWN, B));
        assert_eq!(answer.try_recv().unwrap(), Ok(key(B)));
        assert_eq!(rig.hooks(), [BOTH, NONE]);
    }

    #[test]
    fn the_foreground_is_read_only_for_a_capture_candidate() {
        let mut rig = Rig::new();
        rig.in_front.set(false);
        // A bound key talks whatever app is in front (a game, say).
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.input(raw_key(WM_KEYUP, V));
        assert_eq!(rig.emitted(), [true, false]);
        let _answer = rig.capture();
        // A release is no candidate.
        rig.input(raw_key(WM_KEYUP, B));
        assert_eq!(rig.front_reads.get(), 0);
        rig.input(raw_key(WM_KEYDOWN, B));
        assert_eq!(rig.front_reads.get(), 1);
    }

    #[test]
    fn our_window_is_not_in_front_of_a_test_run() {
        // The test process has no window; whatever is in front belongs to another process.
        assert!(!own_window_in_front());
    }

    // --- hook thread priority --------------------------------------------------------------

    #[test]
    fn raise_priority_makes_the_thread_highest_not_time_critical() {
        let priority = thread::spawn(|| {
            assert!(raise_priority());
            // SAFETY: the pseudo-handle of the calling thread; no pointers.
            unsafe { GetThreadPriority(GetCurrentThread()) }
        })
        .join()
        .unwrap();
        assert_eq!(priority, THREAD_PRIORITY_HIGHEST);
    }

    #[test]
    fn stuck_key_is_released_by_the_poll() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.worker.tick(rig.at(99));
        assert_eq!(rig.polls.get(), 0);
        rig.worker.tick(rig.at(100));
        assert_eq!((rig.polls.get(), rig.emitted()), (1, vec![true]));
        // The key goes up and the hook never reports it.
        rig.held.set(false);
        rig.worker.tick(rig.at(150));
        assert_eq!(rig.polls.get(), 1);
        rig.worker.tick(rig.at(200));
        assert_eq!(rig.emitted(), [true, false]);
        // Released: the poll stops until the next press.
        rig.worker.tick(rig.at(5_000));
        assert_eq!(rig.polls.get(), 2);
    }

    #[test]
    fn other_keys_do_not_delay_the_poll() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.held.set(false);
        // Another key repeating every 30 ms (W held in a game) while V's release was missed.
        for ms in [30, 60, 90] {
            rig.input_at(raw_key(WM_KEYDOWN, 0x57), ms);
        }
        assert_eq!(rig.emitted(), [true]);
        rig.input_at(raw_key(WM_KEYDOWN, 0x57), 120);
        assert_eq!(rig.emitted(), [true, false]);
    }

    #[test]
    fn a_normal_release_stops_the_poll() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.input_at(raw_key(WM_KEYUP, V), 50);
        rig.worker.tick(rig.at(1_000));
        assert_eq!((rig.polls.get(), rig.emitted()), (0, vec![true, false]));
    }

    #[test]
    fn close_releases_cancels_the_capture_and_removes_the_hooks() {
        let mut rig = Rig::new();
        rig.set(Some(key(V))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.worker.close();
        assert_eq!(rig.emitted(), [true, false]);
        assert_eq!(rig.hooks(), [KEYBOARD, NONE]);

        let mut rig = Rig::new();
        let mut answer = rig.capture();
        rig.worker.close();
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::Cancelled));
        assert_eq!(rig.hooks(), [BOTH, NONE]);
    }

    // --- mute and deafen hotkeys -----------------------------------------------------------

    use HotkeyAction::{Deafen, Mute};

    fn x2() -> Binding {
        mouse(MouseButton::X2)
    }

    #[test]
    fn hooks_for_is_the_union_of_the_bindings() {
        use HookKind::{Keyboard, Mouse};
        assert_eq!(hooks_for(false, [key(V), key(F13)]), [Keyboard]);
        assert_eq!(hooks_for(false, [key(V), x2()]), [Keyboard, Mouse]);
        assert_eq!(hooks_for(false, [x2(), mouse(MouseButton::X1)]), [Mouse]);
        assert_eq!(hooks_for(true, [x2()]), [Keyboard, Mouse]);
        assert_eq!(hooks_for(false, []), []);
    }

    #[test]
    fn hotkeys_install_their_hooks_and_none_removes_them() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        assert_eq!(rig.set_hotkeys(Some(key(F13)), None), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD]);
        assert_eq!(rig.set_hotkeys(Some(key(F13)), Some(x2())), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD, BOTH]);
        assert_eq!(rig.set_hotkeys(None, None), Ok(()));
        assert_eq!(rig.hooks(), [KEYBOARD, BOTH, NONE]);
        // With push-to-talk: one hook per device for all three keys.
        rig.set(Some(key(V))).unwrap();
        rig.set_hotkeys(None, Some(x2())).unwrap();
        rig.set(None).unwrap();
        rig.set_hotkeys(None, None).unwrap();
        assert_eq!(
            rig.hooks(),
            [KEYBOARD, BOTH, NONE, KEYBOARD, BOTH, MOUSE, NONE]
        );
        assert!(rig.emitted().is_empty() && rig.fired().is_empty());
    }

    #[test]
    fn a_hotkey_press_reaches_the_page_once() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set(Some(key(V))).unwrap();
        rig.set_hotkeys(Some(key(F13)), Some(x2())).unwrap();
        for _ in 0..3 {
            rig.input(raw_key(WM_KEYDOWN, F13));
        }
        rig.input(raw_key(WM_KEYUP, F13));
        rig.input(raw_mouse(WM_XBUTTONDOWN, 2));
        rig.input(raw_mouse(WM_XBUTTONUP, 2));
        // With Alt held the key comes as WM_SYSKEYDOWN: still a press.
        rig.input(raw_key(WM_SYSKEYDOWN, F13));
        rig.input(raw_key(WM_SYSKEYUP, F13));
        // Push-to-talk's key is push-to-talk only.
        rig.input(raw_key(WM_KEYDOWN, V));
        rig.input(raw_key(WM_KEYUP, V));
        assert_eq!(rig.fired(), [Mute, Deafen, Mute]);
        assert_eq!(rig.emitted(), [true, false]);
    }

    #[test]
    fn the_ptt_key_wins_over_a_hotkey_on_the_same_key() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set(Some(key(F13))).unwrap();
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.input(raw_key(WM_KEYDOWN, F13));
        rig.input(raw_key(WM_KEYUP, F13));
        assert_eq!(rig.emitted(), [true, false]);
        assert!(rig.fired().is_empty());
    }

    #[test]
    fn a_hotkey_already_down_when_set_waits_for_its_release() {
        let mut rig = Rig::new();
        rig.keys_down(&[key(F13)]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        // The auto-repeat of the key just chosen in "Definir tecla".
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert!(rig.fired().is_empty());
        rig.input(raw_key(WM_KEYUP, F13));
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(rig.fired(), [Mute]);
    }

    #[test]
    fn a_capture_ended_by_a_hotkey_key_does_not_fire_on_its_auto_repeat() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        // "Definir tecla" on the deafen row, and the mute key is pressed and held.
        let mut answer = rig.capture();
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(answer.try_recv().unwrap(), Ok(key(F13)));
        // Its auto-repeat after the capture is not a press.
        rig.input(raw_key(WM_KEYDOWN, F13));
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert!(rig.fired().is_empty());
        rig.input(raw_key(WM_KEYUP, F13));
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(rig.fired(), [Mute]);
    }

    #[test]
    fn hotkeys_do_nothing_during_a_capture() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(rig.fired(), [Mute]);
        let mut answer = rig.capture();
        // Pressed for another program: the capture keeps waiting, and nothing toggles.
        rig.in_front.set(false);
        rig.input(raw_key(WM_KEYUP, F13));
        rig.input(raw_key(WM_KEYDOWN, F13));
        rig.input(raw_key(WM_KEYUP, F13));
        assert_eq!(rig.fired(), [Mute]);
        assert!(answer.try_recv().is_err());
        rig.in_front.set(true);
        rig.input(raw_key(WM_KEYDOWN, F14));
        assert_eq!(answer.try_recv().unwrap(), Ok(key(F14)));
        assert_eq!(rig.hooks(), [KEYBOARD, BOTH, KEYBOARD]);
        // The key-up seen during the capture still counted: the next press is a press.
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(rig.fired(), [Mute, Mute]);
    }

    #[test]
    fn same_hotkeys_again_leave_the_hooks_alone() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), Some(key(F14))).unwrap();
        rig.input(raw_key(WM_KEYDOWN, F13));
        rig.set_hotkeys(Some(key(F13)), Some(key(F14))).unwrap();
        assert_eq!(rig.hooks(), [KEYBOARD]);
        // Still held: its auto-repeat does nothing.
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(rig.fired(), [Mute]);
    }

    #[test]
    fn set_hotkeys_cancels_a_pending_capture() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        let mut answer = rig.capture();
        assert_eq!(rig.set_hotkeys(Some(key(F13)), None), Ok(()));
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::Cancelled));
        assert_eq!(rig.hooks(), [BOTH, KEYBOARD]);
    }

    #[test]
    fn a_hotkey_conflict_is_refused_and_changes_nothing() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        let mut answer = rig.capture();
        assert_eq!(
            rig.set_hotkeys(Some(key(F14)), Some(key(F14))),
            Err(PttError::Conflict)
        );
        // Not even the capture: the request was refused before it did anything.
        assert!(answer.try_recv().is_err());
        assert_eq!(rig.hooks(), [KEYBOARD, BOTH]);
        // The next request ends the capture as usual.
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        assert_eq!(answer.try_recv().unwrap(), Err(PttError::Cancelled));
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(rig.fired(), [Mute]);
    }

    #[test]
    fn a_held_hotkey_whose_key_up_was_missed_is_released_and_reinstalls() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.keys_down(&[key(F13)]);
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert_eq!(rig.worker.next_due(), Some(rig.at(100)));
        rig.worker.tick(rig.at(100));
        assert_eq!(rig.hooks(), [KEYBOARD]);
        // Up, and no key-up came: after the grace a fresh hook goes in.
        rig.keys_down(&[]);
        rig.worker.tick(rig.at(200));
        assert_eq!(rig.hooks(), [KEYBOARD]);
        rig.worker.tick(rig.at(200 + grace_ms()));
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        // And the next press is a press, not an auto-repeat.
        rig.input_at(raw_key(WM_KEYDOWN, F13), 300);
        assert_eq!(rig.fired(), [Mute, Mute]);
        assert_eq!(rig.hotkeys_lost.get(), 0);
    }

    #[test]
    fn a_hotkey_key_up_just_after_the_poll_reinstalls_nothing() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.keys_down(&[key(F13)]);
        rig.input(raw_key(WM_KEYDOWN, F13));
        rig.keys_down(&[]);
        rig.worker.tick(rig.at(100));
        rig.input_at(raw_key(WM_KEYUP, F13), 100 + grace_ms() - 1);
        rig.worker.tick(rig.at(1_000));
        assert_eq!(rig.hooks(), [KEYBOARD]);
    }

    #[test]
    fn a_dead_hook_is_noticed_from_a_hotkey_key_without_firing() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.worker.tick(rig.at(0));
        assert_eq!(rig.worker.next_due(), Some(rig.at(idle_ms())));
        // Windows dropped the hook without a word: the key is down and no press came.
        rig.keys_down(&[key(F13)]);
        rig.worker.tick(rig.at(idle_ms()));
        assert_eq!(rig.hooks(), [KEYBOARD]);
        rig.worker.tick(rig.at(2 * idle_ms()));
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        // A key-state read never fires an action.
        assert!(rig.fired().is_empty());
        // The fresh hook sees the key-up: a real drop, so the idle reads stay on.
        rig.input_at(raw_key(WM_KEYUP, F13), 2 * idle_ms() + 10);
        rig.input_at(raw_key(WM_KEYDOWN, F13), 2 * idle_ms() + 20);
        assert_eq!(rig.fired(), [Mute]);
        rig.input_at(raw_key(WM_KEYUP, F13), 2 * idle_ms() + 30);
        rig.worker.tick(rig.at(2 * idle_ms() + 40));
        assert!(rig.worker.idle_due.is_some());
    }

    #[test]
    fn a_hotkey_key_the_fresh_hook_also_misses_turns_the_idle_reads_off() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.worker.tick(rig.at(0));
        // Injected input holds the key: the hook skips it, so the idle reads see it down.
        rig.keys_down(&[key(F13)]);
        rig.worker.tick(rig.at(idle_ms()));
        rig.worker.tick(rig.at(2 * idle_ms()));
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        // The fresh hook misses the key-up too: no second swap, and no more idle reads.
        rig.keys_down(&[]);
        rig.worker.tick(rig.at(2 * idle_ms() + 100));
        rig.worker.tick(rig.at(10_000));
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        rig.keys_down(&[key(F13)]);
        for n in 1..10 {
            rig.worker.tick(rig.at(10_000 + n * idle_ms()));
        }
        assert_eq!(rig.hooks(), [KEYBOARD, KEYBOARD]);
        assert!(rig.fired().is_empty());
        // The page sending the keys again turns them back on.
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.worker.tick(rig.at(20_000));
        assert!(rig.worker.idle_due.is_some());
    }

    #[test]
    fn a_failed_hotkeys_install_keeps_ptt() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set(Some(key(V))).unwrap();
        rig.hook_failures.set(1);
        assert_eq!(rig.set_hotkeys(None, Some(x2())), Err(PttError::HookFailed));
        // The hotkeys are dropped; push-to-talk's hook goes in again on the re-install's schedule.
        assert_eq!(rig.worker.next_due(), Some(rig.at(retry_ms())));
        rig.worker.tick(rig.at(retry_ms()));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE, KEYBOARD]);
        rig.input_at(raw_key(WM_KEYDOWN, V), retry_ms() + 1);
        rig.input_at(raw_mouse(WM_XBUTTONDOWN, 2), retry_ms() + 2);
        assert_eq!(rig.emitted(), [true]);
        assert!(rig.fired().is_empty());
        assert_eq!((rig.lost.get(), rig.hotkeys_lost.get()), (0, 0));
    }

    #[test]
    fn a_failed_ptt_install_keeps_the_hotkeys() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.hook_failures.set(1);
        assert_eq!(rig.set(Some(x2())), Err(PttError::HookFailed));
        rig.worker.tick(rig.at(retry_ms()));
        assert_eq!(rig.hooks(), [KEYBOARD, NONE, KEYBOARD]);
        rig.input_at(raw_key(WM_KEYDOWN, F13), retry_ms() + 1);
        assert_eq!(rig.fired(), [Mute]);
        assert_eq!((rig.lost.get(), rig.hotkeys_lost.get()), (0, 0));
    }

    #[test]
    fn give_up_drops_the_hotkeys_and_tells_the_page() {
        let mut rig = Rig::new();
        rig.keys_down(&[]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.hook_failures.set(REINSTALL_ATTEMPTS);
        rig.hook_thread_ended.set(true);
        for n in 0..u64::from(REINSTALL_ATTEMPTS) {
            rig.worker.tick(rig.at(retry_ms() * n));
        }
        // Push-to-talk was not bound: only the hotkeys are reported.
        assert_eq!((rig.lost.get(), rig.hotkeys_lost.get()), (0, 1));
        assert_eq!(rig.worker.next_due(), None);
        rig.input_at(raw_key(WM_KEYDOWN, F13), 60_000);
        assert!(rig.fired().is_empty());
        // The same keys again install them.
        assert_eq!(rig.set_hotkeys(Some(key(F13)), None), Ok(()));
        assert_eq!(rig.hooks().last(), Some(&KEYBOARD));
    }

    #[test]
    fn close_forgets_the_hotkeys() {
        let mut rig = Rig::new();
        rig.keys_down(&[key(F13)]);
        rig.set_hotkeys(Some(key(F13)), None).unwrap();
        rig.worker.close();
        assert_eq!(rig.hooks(), [KEYBOARD, NONE]);
        assert_eq!(rig.worker.next_due(), None);
        rig.input(raw_key(WM_KEYUP, F13));
        rig.input(raw_key(WM_KEYDOWN, F13));
        assert!(rig.fired().is_empty());
    }

    // --- worker thread and app handle (no hook installed) ------------------------------------

    /// Like `FakeHooks`, but it can cross threads, for `Worker::run` on a thread of its own.
    struct SendHooks {
        log: Arc<Mutex<Vec<&'static [HookKind]>>>,
        /// `run` asks `ended` once per round of its loop: this counts the rounds.
        rounds: Arc<AtomicU32>,
    }

    impl Hooks for SendHooks {
        fn set(&mut self, kinds: &'static [HookKind]) -> Result<(), PttError> {
            self.log.lock().unwrap().push(kinds);
            Ok(())
        }

        fn ended(&mut self) -> bool {
            self.rounds.fetch_add(1, Ordering::Relaxed);
            false
        }
    }

    fn wait_for(what: &str, done: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !done() {
            assert!(Instant::now() < deadline, "timed out waiting for {what}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn the_worker_loop_handles_queued_messages_sleeps_between_polls_and_ends_on_close() {
        let log = Arc::new(Mutex::new(Vec::new()));
        let rounds = Arc::new(AtomicU32::new(0));
        let emitted = Arc::new(Mutex::new(Vec::new()));
        let closing = Arc::new(AtomicBool::new(false));
        let (queue, inbox) = mpsc::sync_channel(QUEUE_CAPACITY);
        let worker = {
            let hooks = SendHooks {
                log: Arc::clone(&log),
                rounds: Arc::clone(&rounds),
            };
            let (emitted, closing) = (Arc::clone(&emitted), Arc::clone(&closing));
            thread::spawn(move || {
                Worker::new(
                    hooks,
                    Box::new(move |pressed| emitted.lock().unwrap().push(pressed)),
                    // Held: the poll of the pressed key finds nothing to release.
                    Box::new(|_binding| true),
                    Box::new(|| {}),
                    Box::new(|| true),
                )
                .run(&inbox, &closing);
            })
        };
        let send = |msg| {
            queue.try_send(msg).unwrap();
            worker.thread().unpark();
        };

        let (reply, mut answer) = tauri::async_runtime::channel(1);
        send(Msg::SetBinding(Some(key(V)), reply));
        assert_eq!(tauri::async_runtime::block_on(answer.recv()), Some(Ok(())));
        send(Msg::Raw(raw_key(WM_KEYDOWN, V)));
        wait_for("the press", || *emitted.lock().unwrap() == [true]);

        // Pressed: the only scheduled work is the poll every `POLL_INTERVAL` (100 ms), so the
        // loop parks in between; a busy loop would make thousands of rounds.
        let before = rounds.load(Ordering::Relaxed);
        thread::sleep(Duration::from_millis(500));
        let spent = rounds.load(Ordering::Relaxed) - before;
        assert!(spent <= 10, "{spent} loop rounds in 500 ms");

        closing.store(true, Ordering::Release);
        worker.thread().unpark();
        wait_for("the worker to end", || worker.is_finished());
        worker.join().unwrap();
        assert_eq!(*log.lock().unwrap(), [KEYBOARD, NONE]);
        assert_eq!(*emitted.lock().unwrap(), [true, false]);
    }

    /// The real entry the app uses, with nothing that installs a hook: no binding, no hotkey
    /// and no capture reach the worker (the capture is only asked after the shutdown).
    #[test]
    fn ptt_answers_until_shutdown_and_closed_after_it() {
        let emitted = Arc::new(AtomicU32::new(0));
        let ptt = Ptt::start(
            {
                let emitted = Arc::clone(&emitted);
                move |_pressed| {
                    emitted.fetch_add(1, Ordering::Relaxed);
                }
            },
            || {},
            |_action| {},
            || {},
        )
        .expect("the worker starts");
        let unbind = |ptt: &Ptt| {
            tauri::async_runtime::block_on(ask(ptt, |reply| Msg::SetBinding(None, reply)))
        };
        let no_hotkeys = |ptt: &Ptt| {
            let keys = HotkeyBindings::default();
            tauri::async_runtime::block_on(ask(ptt, |reply| Msg::SetHotkeys(keys, reply)))
        };
        let conflict = |ptt: &Ptt| {
            let keys = HotkeyBindings {
                mute: Some(key(F13)),
                deafen: Some(key(F13)),
            };
            tauri::async_runtime::block_on(ask(ptt, |reply| Msg::SetHotkeys(keys, reply)))
        };
        // What `ptt_set_binding(null)` and `hotkeys_set(null, null)` do.
        assert_eq!(unbind(&ptt), Ok(()));
        assert_eq!(no_hotkeys(&ptt), Ok(()));
        assert_eq!(conflict(&ptt), Err("conflict"));

        ptt.shutdown();
        assert_eq!(unbind(&ptt), Err("closed"));
        assert_eq!(no_hotkeys(&ptt), Err("closed"));
        assert_eq!(
            tauri::async_runtime::block_on(ask(&ptt, Msg::Capture)),
            Err("closed")
        );
        // A second shutdown does nothing (and `Drop` runs a third).
        ptt.shutdown();
        assert_eq!(emitted.load(Ordering::Relaxed), 0);
    }

    // --- wire format -----------------------------------------------------------------------

    /// JSON as the IPC layer writes it for a command result or an event payload.
    fn to_json(value: impl Serialize) -> String {
        match IpcResponse::body(value).unwrap() {
            InvokeResponseBody::Json(json) => json,
            InvokeResponseBody::Raw(_) => panic!("expected JSON"),
        }
    }

    fn from_json<T: DeserializeOwned>(json: &str) -> Option<T> {
        InvokeResponseBody::Json(json.into()).deserialize().ok()
    }

    #[test]
    fn binding_json_matches_the_page_shape() {
        assert_eq!(to_json(key(V)), r#"{"kind":"key","vk":86}"#);
        assert_eq!(
            to_json(mouse(MouseButton::X1)),
            r#"{"kind":"mouse","button":"x1"}"#
        );
        assert_eq!(from_json(r#"{"kind":"key","vk":86}"#), Some(key(V)));
        for (name, button) in [
            ("x1", MouseButton::X1),
            ("x2", MouseButton::X2),
            ("middle", MouseButton::Middle),
        ] {
            let json = format!(r#"{{"kind":"mouse","button":"{name}"}}"#);
            assert_eq!(from_json(&json), Some(mouse(button)));
            assert_eq!(to_json(mouse(button)), json);
        }
        // `null` is "no binding" for ptt_set_binding.
        assert_eq!(from_json::<Option<Binding>>("null"), Some(None));
    }

    #[test]
    fn binding_json_rejects_what_the_page_rejects() {
        for json in [
            r#"{"kind":"key","vk":0}"#,
            r#"{"kind":"key","vk":256}"#,
            r#"{"kind":"key","vk":-1}"#,
            r#"{"kind":"key","vk":86.5}"#,
            r#"{"kind":"key"}"#,
            r#"{"kind":"mouse","button":"left"}"#,
            r#"{"kind":"mouse","button":"right"}"#,
            r#"{"kind":"wheel"}"#,
            r#"{"vk":86}"#,
        ] {
            assert_eq!(from_json::<Binding>(json), None, "{json}");
        }
    }

    #[test]
    fn ptt_event_and_error_codes_are_what_the_page_reads() {
        assert_eq!(to_json(PttEvent { pressed: true }), r#"{"pressed":true}"#);
        assert_eq!(to_json(PttEvent { pressed: false }), r#"{"pressed":false}"#);
        assert_eq!(PttError::Cancelled.code(), "cancelled");
    }
}
