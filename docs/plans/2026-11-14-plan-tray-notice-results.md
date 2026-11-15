# Results: first close-to-tray notice (audit N10)

Branch `feature/tray-notice` from `main` `afbd688`. Spec `docs/superpowers/specs/2026-11-14-tray-notice-design.md`
and plan `docs/plans/2026-11-14-plan-tray-notice.md`, both approved (orquestrador, provisional, 2026-11-14). App only
(Rust). There is no page change, no backend change, no new dependency and no new crate feature. The app was not
run, no real toast was shown and no server was started.

## Decisions (provisional, for the user's review)

- **Channel: a silent Windows toast** sent from Rust through `tauri-plugin-notification`.
  - An in-app notice would be hidden with the window, and a tray balloon is not in Tauri's API.
  - Plugin 2.8.1 checked: on Windows it needs no channel id, and a click is only reported to `on_action`
    handlers. The plugin itself focuses nothing.
- **Click: nothing.** The toast has no `channel_id` extra, so `notify::on_click` ignores it and Windows dismisses
  it. The tray's "Abrir" still opens the window.
- **Storage: the marker `tray-notice.v1`** in the app's local data dir.
  - It is global, and each identifier has its own: the test build keeps its own.
  - It is written before the toast is shown. A marker that cannot be written means no toast; a marker that exists
    but cannot be read counts as shown.
  - Existing installs see the notice once, on their first close after the update.
- **When:** only on the X's `Hide` (the X, Alt+F4 and the taskbar's close all count).
  - It never shows when `closeToTray` is off or without a tray icon (`Exit`).
  - It never shows for a hidden autostart, which never goes through `CloseRequested`.
  - The marker is read once per process.
  - Only an installed build shows the toast or touches the file: `tauri dev` and a harness's `target\release`
    share the real data dir.
  - With `NIGHTJAR_NOTIFY_DRY_RUN=1`, every hide logs `notify (dry run): tray notice` and touches no file.
- **Texts:**
  - title: `O {name} continua aberto na bandeja`;
  - body outside a call: "Fechar a janela não encerra o app. Para sair, clique com o botão direito no ícone perto
    do relógio e escolha Sair. Dá para mudar isso em Configurações → Voz e áudio.";
  - body in a call: "Você continua na chamada. Para sair, …", with the same ending;
  - no room name and no people's names.
- **Accepted start-up race:** until the page sends `closeToTray`, Rust holds the default (on). An X in that moment
  hides and shows the notice, which is then still true.

## Commits

- `53192a9` docs: tray notice spec and plan (N10)
- `5935720` feat(app): tray notice decision and marker (N10)
- `c1e3a06` feat(app): first close-to-tray toast, once (N10)
- this file: docs: tray notice results (N10)

## RED

Task 1 (`cargo test tray_notice`, the tests before the module's code):

```
error[E0432]: unresolved import `Seen`
error[E0425]: cannot find type `Step` in this scope
error[E0425]: cannot find function `write_shown` in this scope
error[E0425]: cannot find function `decide` in this scope
error[E0425]: cannot find function `read_seen` in this scope
```

Task 2 (the guard tests and the `CloseAction` table before the wiring):

```
error[E0425]: cannot find function `close_action` in this scope
   --> src\tray_notice.rs:101:27
error: could not compile `patio` (lib test) due to 1 previous error
```

After the wiring, one guard test failed on its own slicing:

```
test tray_notice::tests::the_notice_has_no_click_target_no_sound_and_no_focus_call ... FAILED
```

- Cause: the test cut the source at the first `#[cfg(test)]`, which was a test-only `use` near the top, so it
  checked only the header.
- Fix: the import moved into the test module, and the test then passed.

## Checks (verbatim)

`app/src-tauri`, with `CARGO_TARGET_DIR=C:\Users\João Teixeira\Documents\www\discord-clone\app\src-tauri\target`:

```
cargo test
test result: ok. 161 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.52s

cargo clippy --all-targets -- -D warnings
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 3.22s

cargo fmt --check
fmt exit 0
```

`app/`:

```
npm run check   (tsc --noEmit && vitest run)
 Test Files  119 passed (119)
      Tests  1807 passed (1807)
exit 0

npm run build
✓ built in 248ms
```

The build also prints the existing warning that some chunks are larger than 500 kB.

## Tests added (`app/src-tauri/src/tray_notice.rs`)

- `the_decision_table`:
  - every row of the spec's D4;
  - the marker is read only when the table needs it.
- `the_marker_round_trips`:
  - absent, then shown after a write that creates the dir;
  - any content counts as shown;
  - a directory in its place counts as unreadable.
- `the_marker_file_name`, `the_texts`: the texts verbatim, with the test build's name, within the toast's cuts.
- `the_notice_has_no_click_target_no_sound_and_no_focus_call` (guard). The module's code has none of:
  - `.extra(`, `.sound(`;
  - `show_main`, `set_focus`, `SendInput`, `request_user_attention`, `SetForegroundWindow`.
- `a_click_on_the_notice_is_ignored_by_the_mention_handler` (guard): `notify::channel_of` is `None` for our
  toast's data.
- `the_close_path_asks_after_the_hide_and_lib_manages_the_state_first` (guard):
  - one call into the notice in `tray.rs`, after the hide and the match;
  - `lib.rs` manages `TrayNotice` before `tray::setup`.

## For the live test

Only the user runs these, on an installed test build ("Nightjar Teste", `deploy\test-build.ps1`). A real toast
needs the user's ok, and only the user clicks it.

1. **First close, outside a call.** The window hides, and one silent toast says "O Nightjar Teste continua aberto
   na bandeja" with the out-of-call body. `%LOCALAPPDATA%\dev.jpst.voiceapp.test\tray-notice.v1` now exists.
2. **Close again** (the same run, and after a restart). No toast.
3. **In a call.** Delete `tray-notice.v1`, quit from the tray, start again, join a call and close the window.
   - The toast has the "Você continua na chamada" body.
   - The call keeps going.
   - The toast names no room.
4. **Click the toast.**
   - Nothing opens and nothing takes the focus.
   - With a game in front, no key reaches it.
   - The tray's "Abrir" still opens the window.
5. **`closeToTray` off.** Delete the marker, turn off "Fechar a janela deixa o Nightjar na bandeja" and close. The
   app quits with no toast, and the marker is not written.
6. **Autostart.** Delete the marker, then log on with autostart on (or run `patio.exe --autostart`). No toast at
   the hidden start. The toast comes on the first X after "Abrir".
7. **Alt+F4 and the taskbar's "Fechar janela"** behave like the X: a toast only the first time.
8. **The real app** after the release: each person sees the toast once, on their first close after the update.

## Review fixes (final review, 2026-11-14)

The review found nothing blocking. Every item below was applied, test-first.

1. **A pending quit (should-fix).** An X while a quit is pending no longer spends the marker or says "continua
   aberto" just before the exit. `tray::on_window_event` reads `Tray::quitting` before the match.
2. **A failed hide (should-fix).** The notice runs only when `window.hide()` succeeded. The close is passed on as
   `tray_notice::Close { action, hidden, quitting }`, and `Close::counts` is true only for `Hide`, `hidden` and
   not `quitting`. A close that does not count also leaves the process's "decided" unspent.
3. **Tests (should-fix).** The `Show` step's effects (marker read and write, toast, logs) sit behind the `Effects`
   trait, and `on_close` holds the order. New tests:
   - `a_close_counts_only_when_the_window_really_hid_and_no_quit_is_pending`;
   - `the_first_counted_close_writes_the_marker_then_queues_the_toast` (read, then write, then show);
   - `a_marker_that_cannot_be_written_shows_no_toast`;
   - `a_failed_toast_is_logged_and_not_retried`;
   - `once_per_process_the_second_close_reads_nothing`, which also logs "not installed" once;
   - `a_failed_hide_or_a_pending_quit_spends_nothing`: nothing read, written or shown, even in a dry run, and the
     next real hide still shows the notice;
   - `the_dry_run_logs_every_counted_close_and_touches_no_file`;
   - `tray::tests::in_call_is_call_or_muted`, on the new pure `shows_call` that `Tray::in_call` uses
     (Idle / Call / Muted / none).

   The close-path guard now compares `tray.rs` without whitespace. It pins five things:
   - the pending quit is read before the match;
   - `let hidden = window.hide()` is in the `Hide` arm;
   - `request_quit(app); false` is in the `Exit` arm;
   - the `Close` is built after the match;
   - there is one call to `after_close`.
4. **Nits.**
   - The log says `tray notice: toast queued`, not "shown": the plugin shows the toast on a task of its own.
   - Spec D4 is now a table in `decide`'s order, with the "counts" rule.
   - The spec names Focus Assist / Do Not Disturb: Windows may hold the toast back while the marker is still
     spent (accepted).
   - The `read_seen` doc comment now says what each result means.

RED (`cargo test tray`, the tests before the code):

```
1x error: could not compile `patio` (lib test) due to 26 previous errors
1x error[E0405]: cannot find trait `Effects` in this scope
7x error[E0422]: cannot find struct, variant or union type `Close` in this scope
13x error[E0425]: cannot find function `on_close` in this scope
4x error[E0425]: cannot find function `shows_call` in this scope
1x error[E0425]: cannot find type `Close` in this scope
```

After the code, the close-path guard first failed on `cargo fmt`'s line breaks:

```
test tray_notice::tests::the_close_path_asks_after_the_hide_and_lib_manages_the_state_first ... FAILED
```

The guard now compares the source without whitespace, and it passes.

Checks (verbatim). `app/src-tauri`, same `CARGO_TARGET_DIR`:

```
cargo test
test result: ok. 169 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.52s

cargo clippy --all-targets -- -D warnings
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.58s

cargo fmt --check
fmt exit 0
```

`app/`:

```
npm run check
 Test Files  119 passed (119)
      Tests  1807 passed (1807)
exit 0
```

For the live test, also:

9. **Quit, then close.** Open the window, choose the tray's "Sair" and press the X before the app is gone. There is
   no toast. If the app is still running after that (the page hung), the marker is not written either.
