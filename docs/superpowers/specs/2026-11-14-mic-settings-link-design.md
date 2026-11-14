# "Abrir configurações do Windows" for a blocked mic (design)

Status: Approved (orquestrador, provisional, 2026-11-14). The item itself comes from the UX audit (N8,
`docs/plans/2026-11-14-ux-audit.md`, quick wins); every decision here is the orchestrator's and provisional until the
user reviews it.

## Intent

When the microphone is blocked (Windows privacy switch off, or a WebView2 block: `NotAllowedError` / `SecurityError`,
cause `"blocked"` in `voice/mic-problem.ts`), the listen-only notice tells the person to go to "Configurações do Windows ›
Privacidade e segurança › Microfone" by hand. A friend who is already lost has to find that page alone. One button opens
it: `ms-settings:privacy-microphone`.

The listen-only spec (`docs/superpowers/specs/2026-11-14-listen-only-design.md`, "Out of this item") left this link out
on purpose; this is that small item.

## Constraints that shape it

- `open_url` (`app/src-tauri/src/open_url.rs`) opens only `http`/`https` URLs coming from the page (chat links), checked
  by `check_url`. It must stay that way: `ms-settings:` must never become a scheme the page can pass.
- `on_new_window` denies every URL and the main window navigates only within the app: the page cannot open the URI
  itself.
- No new dependency, no new crate feature. **Checked:** `ShellExecuteW` lives in `windows_sys::Win32::UI::Shell`, the
  `Win32_UI_Shell` feature is already enabled in `app/src-tauri/Cargo.toml`, and `open_url.rs` already imports and calls
  it. No new feature is needed. No plugin (`tauri-plugin-opener` / `-shell`) is in the tree, so `ShellExecuteW` is the
  way, as for `open_url`.
- Opening the Settings window takes the focus. Agent checks never open it: a dry-run variable, like
  `NIGHTJAR_OPEN_URL_DRY_RUN`. A real open happens only from the user's own click (manual step).

## Decisions

All (orquestrador, provisional, 2026-11-14).

### The Rust command
- New command **`open_mic_settings`**, **no argument**: the target is the constant
  `MIC_SETTINGS_URI = "ms-settings:privacy-microphone"` in `open_url.rs`. No string from the page ever reaches it.
- It sits in `open_url.rs`, beside `open_url`, and shares one private `shell_open(target: &str)` (the existing
  `ShellExecuteW` call, moved out of `open_url` unchanged: verb `open`, `SW_SHOWNORMAL`, error when the result is 32 or
  less). `open_url` keeps `check_url` before it; `check_url` keeps refusing `ms-settings:` (guard test).
- Dry run: **`NIGHTJAR_MIC_SETTINGS_DRY_RUN`**, on only for the exact value `1` (the existing `dry_run` helper). The
  command then opens nothing and logs to stderr (never `eprintln!`, as in `open_url`):
  **`open_mic_settings (dry run): ms-settings:privacy-microphone`**.
- Registered in `lib.rs`'s `generate_handler!` as `open_url::open_mic_settings`. No capability change (app commands need
  none, like `open_url`).
- A failure returns `Err("ShellExecuteW failed (<code>)")`; the page logs it.

### The page bridge
- `app/src/lib/mic-settings.ts`: `openMicSettings(): Promise<void>`.
  - In Tauri: `invoke("open_mic_settings")` with no argument object; a rejection is logged
    (`console.warn("mic settings: open failed", e)`), never thrown, and nothing is shown (the notice text still names the
    path).
  - Outside Tauri (vite dev, headless checks): opens nothing and logs
    **`console.info("mic settings: not in Tauri, nothing opened")`**.

### Where the action shows
- **Button text: "Abrir configurações do Windows"** (`copy.shell.openMicSettings`).
- One component, `ui/MicSettingsButton.tsx`: a native `<button type="button" className="btn">` with that text, whose click
  calls `openMicSettings()`.
- **In the stage notice**, as the `Banner`'s `action` (the slot "Cancelar" of the rejoin banner and "Reiniciar
  compartilhamento" already use), only when the notice is one of the three "blocked" texts:
  `copy.stage.listenOnly.blocked`, `.still.blocked` and `.locked.blocked` (the last one while the server locks the mic:
  unblocking Windows still makes sense then). Pure test: `noticeOffersMicSettings(n)` in `ui/listen-only.ts`. Never on the
  missing, failed, lost or "Microfone conectado..." texts, nor on any other notice.
- **In Configurações › Voz e áudio**, right after the hint under the meter, when the meter's cause is `"blocked"`: in a
  call with no Mic (`view.micProblem === "blocked"`), or out of a call with a failed preview whose problem is `"blocked"`.
  Pure: `meterProblem(...)` in `ui/shell-model.ts`, from which the existing `meterNote` is also derived. Once, not again
  under "Testar microfone".
- **Texts unchanged.** The notices and the meter text keep naming "Configurações do Windows › Privacidade e segurança ›
  Microfone": they still help when the open fails, and the button says where it goes.
- **Outside Tauri the button is shown** and its click only logs (above). The product ships only as the Tauri app; the
  web build is dev and headless only, where the visible button is what the headless check looks at. This matches chat
  links, which render outside Tauri and whose click does nothing there.
- After the click nothing changes in the app: the notice stays, the person unblocks, comes back and clicks the mic
  (listen-only retry as today); the settings preview is retried by reopening "Voz e áudio", as today.

### Accessibility
- A native button in the Tab order (no `tabIndex`, no `aria-hidden`), named by its visible text; Enter and Space work
  natively. It sits inside the info banner's `role="status"`, like the rejoin and share-restart buttons: the status reads
  the text, the button is reached by Tab.
- No focus move inside the app on click; the Settings window takes the focus (Windows' own behaviour after the person's
  click). No new colour or style: `.btn` in `.banner-action`; in "Voz e áudio" the existing `.btn`, with one class-based
  rule in `ui/shell.css` only if the spacing needs it.

### Harness
- `app/scripts/share-clients.ps1` sets `NIGHTJAR_MIC_SETTINGS_DRY_RUN = '1'` beside the sound dry-run line, so a windowed
  harness run never opens Settings. `update-check.ps1`'s run hint says "the four `NIGHTJAR_*_DRY_RUN=1`".
- `ui-shots.ps1` runs on vite outside Tauri: no variable needed (the click only logs).

## Acceptance criteria
- [ ] With `getUserMedia` rejecting `NotAllowedError`, the listen-only notice shows the "Abrir configurações do Windows"
      button; with `NotFoundError` or `NotReadableError` it does not.
- [ ] The "Ainda sem microfone" blocked text and the server-locked blocked text also show it.
- [ ] Out of a call, "Voz e áudio" shows the button under the meter only for the blocked cause; in a listen-only call
      likewise.
- [ ] The button is a native button reachable by Tab, named "Abrir configurações do Windows".
- [ ] In the Tauri app, a click invokes `open_mic_settings` with no argument; the Windows Settings window opens on
      Privacidade e segurança › Microfone (manual check by the user).
- [ ] With `NIGHTJAR_MIC_SETTINGS_DRY_RUN=1` the command opens nothing and logs
      `open_mic_settings (dry run): ms-settings:privacy-microphone`.
- [ ] Outside Tauri the click logs `mic settings: not in Tauri, nothing opened` and opens nothing.
- [ ] `open_url` still refuses `ms-settings:privacy-microphone`; the command's target is a constant (guard tests).
- [ ] No new dependency, no new crate feature, no capability change, no backend change, no text change besides the
      button.

## Risks
- **Windows' privacy switch may not surface as `"blocked"` in WebView2.** If turning off "Permitir que os aplicativos da
  área de trabalho acessem o microfone" gives `NotReadableError` (or `NotFoundError`) instead of `NotAllowedError`, the
  button never shows for the very case it is for. Not knowable headless; the user's manual check (M1) records which
  cause appears. If it is not "blocked", the fix is a follow-up (classification), not this item.
- **WebView2 may need an app restart after access is turned back on.** Then the click on the mic keeps failing after the
  person fixes Windows. M1 records it; a text change would be a follow-up.
- **Focus**: the Settings window comes to the front. It happens only on the person's own click inside Nightjar (Nightjar
  is then in front, no game), never from an agent (dry run) and never by itself.
- **`ShellExecuteW` on `ms-settings:`** returns a value above 32 on success on Windows 10 and 11; a failure is only
  logged. Windows 10 has the same page URI.
- **A shared `shell_open`** makes the two commands one code path; the guard test pins that `open_url` still checks first
  and that the only other caller passes the constant.

## Non-goals
- Retrying the mic or the preview by itself when the person comes back from Settings (focus or visibility events).
- WebView2's own permission prompt or a permission handler (audit N8's second half).
- Links to other Settings pages (sound devices, input device), or changing the notice texts.
