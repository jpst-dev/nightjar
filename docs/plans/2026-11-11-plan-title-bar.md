# Custom title bar (window frame) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Nightjar window loses the native Windows frame and draws its own minimize / maximize / close
controls in a 32 px strip of sky, so the window reads as one object.

**Architecture:**
- **Config:** the "main" window gets `decorations: false` and `theme: "Dark"`. The shadow stays on (rounded
  corners on Windows 11, Tauri's own undecorated resize handles), and three window permissions are added.
- **Page:**
  - `lib/window-controls.ts` wraps the Tauri window calls.
  - A pure model (`ui/titlebar-model.ts`) says which buttons show.
  - `ui/TitleBar.tsx` draws the strip. `App.tsx` mounts it on every screen: over the stage column on the
    main screen, full width on the login and update screens.
  - The sidebar head becomes a `deep` drag region.
- **Rust:** unchanged, except a 1 px border colour fix through DWM that is built **only if** Task 1 finds the
  system border light.

**Tech Stack:** Tauri 2.12.5 (`@tauri-apps/api` 2.12.4), React 19 + TypeScript, vitest 5 (node environment,
`renderToStaticMarkup`, no DOM), Rust `windows-sys` 0.61.2.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`. Read:
- "Visual identity" → "Window frame (custom title bar; user-approved 2026-11-11)";
- "Lines" (the second flat exception);
- "Color rules";
- "Motion".

Mockups were scratch files and are not kept; the spec text is the source.

**Base and timing:** written on branch `titlebar/design` from `main` at `1f11c7f` (4b's plan committed, 4b not
built).
- **Tasks 1–5 run now on this branch** (user, 2026-11-11), in parallel with plan 4b.
- **Overlap with 4b:** `app/src/ui/shell.css`, `app/src/copy.ts`, `app/src-tauri/tauri.conf.json` (4b changes the
  CSP, this plan the window object) and possibly `app/src-tauri/Cargo.toml`. All are different lines, so the
  conflicts are textual.
- **This plan does not touch `Shell.tsx`.**
- **Task 0 runs after 4b is merged and before Task 6:** it re-bases this branch and re-checks the anchors.
- **Shared resources:** the Tauri app is single instance and only one backend runs at a time. Before any app start
  (Task 1, Task 6), make sure the 4b session has no app or stack check running; ask the user.

## Global Constraints

- **Dependencies:** no new crate, npm package or Tauri plugin.
  - One new feature on an existing crate is approved: `Win32_Graphics_Dwm` in `app/src-tauri/Cargo.toml`'s
    `windows-sys`, **only if** Task 1 records that the border reads light with `theme: "Dark"` (user, 2026-11-11).
  - Anything else: ask the user.
- **UI text:** pt-BR, in `app/src/copy.ts`. Code, identifiers, logs and commits in English.
- **Styling:**
  - Lives in `app/src/ui/shell.css`, class-based on the tokens. No inline styles, no CSS-in-JS.
  - No new color token. The accent is never a text color and shows here only as the focus ring.
  - Font sizes only from `--t-*` / `--d-*` (the strip has no text).
  - Motion at most 200 ms (here 120 ms), none with `prefers-reduced-motion: reduce`.
  - No border on in-flow elements. The window controls are flat, with no line of their own except the close
    button's hover state, which uses an inset box-shadow.
- **OS title:** stays "Nightjar" (`tauri.conf.json` `title`). The app draws no title text.
- **Must stay** (`app/src-tauri/src/lib.rs`):
  - `device_event_filter(DeviceEventFilter::Always)`;
  - `on_new_window` denies every URL;
  - quitting goes leave call → `quit_now` → `app.exit(0)`, never `std::process::exit`;
  - the X goes through the existing `CloseRequested` handler in `tray.rs`.
- **Agent rules** (`CLAUDE.md`):
  - Starting the Tauri app opens a window that can take the focus, so it needs **the user's ok in chat for each
    run**, after listing the open processes, and never while a game or anti-cheat runs.
  - No key or mouse injection: Alt+Space, drag and resize are pressed by the user.
  - The installed Nightjar must be quit from its tray (Sair) before any `tauri dev` run (single instance).
  - Any WebView2 the agent starts uses its own profile (`WEBVIEW2_USER_DATA_FOLDER` in a scratch dir), so it never
    opens with the user's real session.
  - Test stack only. Leave the definitive stack running at the end.
  - Never touch `tailscale serve`.
- **Done means:** `npm run check`, `npm run build`, `cargo test` and `cargo clippy --all-targets -- -D warnings`
  (in `app/src-tauri`) and `node design/tools/contrast.mjs --css app/src/theme/tokens.css`, each run with its
  output shown.

## Review Focus

Failure modes that no single feature test exercises on its own, each pinned by a test in the task that owns it:

1. **A dialog is open** (settings, share, delete) and the user wants to move or minimize the window: the strip
   must sit above the dialog scrim (`.scrim`, `z-index: 10`). Pinned in Task 4: `.titlebar`'s z-index is
   above `.scrim`'s.
2. **The window is maximized** and the user throws the mouse to the screen's top-right corner: it must hit
   Fechar. Pinned in Task 4: `.win-ctl` sits at `top: 0; right: 0` and `.win-btn` is `var(--titlebar-h)` high.
3. **The window is maximized or restored without our button** (double-click on a drag region, Win+↑, Aero
   snap): the second button must follow (Restaurar ↔ Maximizar). Pinned in Task 2: `watchMaximized`
   reports a change caused by a resize event alone.
4. **A window command fails** (missing permission, window gone): no unhandled rejection and no crash, a warning
   in the console. Pinned in Task 2.
5. **Outside Tauri** (`npm run dev`, `ui-shots.ps1` headless Edge) there is no window to control: nothing may
   render or call Tauri. Pinned in Task 2 (`nativeWindowControls()` is `null`) and Task 3 (empty markup for
   `controls: null`).

---

### Task 0: Re-base after 4b and re-check the anchors (after Task 5, before Task 6)

**Files:** none changed unless an anchor moved.

- [ ] **Step 1:** Confirm 4b is merged: `git log --oneline main -20` shows the plan-4b merge.
  - If it is not merged, stop and tell the user.
  - Otherwise, bring this branch onto `main` with `git rebase main` on `titlebar/design`, or by merging `main`
    into it. Ask the user which one first, since rebasing rewrites the branch.
- [ ] **Step 2:** Resolve the conflicts, which are expected only in `shell.css`, `copy.ts`, `tauri.conf.json`
  and maybe `Cargo.toml`: keep both sides.
- [ ] **Step 3:** Re-check the anchors against 4b's changes:
  - the offsets of `.stage`, `.page` and `.gate`;
  - `.scrim`'s z-index;
  - that 4b's image viewer (a dialog) sits under the strip like the other dialogs.
- [ ] **Step 4:** Run `npm run check` and `cargo test`. Commit the merge or re-anchor fixes.

### Task 1: Verify the frameless window (spike; the results decide Tasks 3 and 5)

**Files:**
- Create: `docs/plans/2026-11-11-plan-title-bar-results.md`, the record of the answers below.
- Temporarily modify, then revert: `app/src-tauri/tauri.conf.json`. The window ships frameless only in Task 4,
  together with its controls.

- [ ] **Step 1:** In `tauri.conf.json`, add `"decorations": false` and `"theme": "Dark"` to the `main` window.
  Do not commit.
- [ ] **Step 2:** Ask the user in chat for the ok to start the app once.
  - List the running processes that matter: games, anti-cheat, `patio`.
  - Ask them to quit the installed Nightjar from the tray (Sair).
  - Wait for a clear yes.
- [ ] **Step 3:** Start `npm run tauri dev` in `app/` with `WEBVIEW2_USER_DATA_FOLDER` set to a fresh scratch dir,
  the same way `app/scripts/share-clients.ps1` does for client A. The login screen shows with no session, so no
  account is used.
- [ ] **Step 4:** Capture the window and its border without injecting input, then record in the results file
  whether the 1 px border reads **light** or **dark** against the sky.
  - Write a scratch PowerShell script that finds the window by title "Nightjar".
  - The script reads `GetWindowRect` and uses `Graphics.CopyFromScreen` on the rect plus 4 px.
- [ ] **Step 5:** Ask the user to do these by hand and report, then record each answer:
  - **a)** Press Alt+Space with the window focused: does the system menu open?
  - **b)** Drag each of the 4 edges and 4 corners: does the window resize?
  - **c)** Press Win+↑: does the maximized window fit the screen? Nothing should be cut at the top or right,
    which the screen capture can also show.
  - **d)** Press Win+Z: does the layouts flyout open?
- [ ] **Step 6:** Stop the app (kill the process tree you started; the profile is a scratch one) and revert
  `tauri.conf.json` with `git checkout app/src-tauri/tauri.conf.json`.
- [ ] **Step 7:** Write the two decisions into the results file.
  - **Border fix:** needed if the border was light; otherwise Task 5 is skipped.
  - **Tab order:** if Alt+Space opened the menu, the controls stay out of the Tab order (`IN_TAB_ORDER = false`
    in Task 3); otherwise they are in it (`true`).
  - If **b)** failed, stop and bring it to the user: the spec assumes Tauri's undecorated resizing works.
- [ ] **Step 8:** Commit only the results file: `docs(plan-title-bar): frameless window check`.

### Task 2: Window controls module

**Files:**
- Create: `app/src/lib/window-controls.ts`
- Test: `app/src/lib/window-controls.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type WindowControls = {
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    /** Calls `cb(maximized)` with the current state, then once per change; returns the unsubscribe. */
    watchMaximized(cb: (maximized: boolean) => void): () => void;
  };
  /** The main window's controls; null outside Tauri. */
  export function nativeWindowControls(): WindowControls | null;
  ```

- [ ] **Step 1: Write the failing tests.**
  - Mock `@tauri-apps/api/core` (`isTauri` reads a test variable `tauri`).
  - Mock `@tauri-apps/api/window`: `getCurrentWindow()` returns `isMaximized`, which reads a variable or
    rejects once, and `onResized(handler)`, which stores the handler and resolves to an unlisten that clears it.
    It also returns `minimize`, `toggleMaximize` and `close` as `vi.fn`s returning promises.
  - Follow the pattern of `window-visibility.test.ts`, including its `flush`.

  ```ts
  it("outside_tauri_there_are_no_controls", () => {
    tauri = false;
    expect(nativeWindowControls()).toBeNull();
  });
  it("reports_the_initial_state_then_each_change_once", async () => {
    const cb = vi.fn();
    nativeWindowControls()!.watchMaximized(cb);
    await flush();
    expect(cb).toHaveBeenCalledWith(false);
    resized();                      // no change
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);
    win.maximized = true;           // e.g. Win+Up or a double-click on a drag region
    resized();
    await flush();
    expect(cb).toHaveBeenLastCalledWith(true);
    expect(cb).toHaveBeenCalledTimes(2);
  });
  it("a_failed_check_is_logged_and_the_watch_goes_on", async () => { /* isMaximized rejects once:
    console.warn called with "window: maximized check failed"; the next resize still reports true */ });
  it("stop_unlistens_and_drops_late_answers", async () => { /* stop() before flush: cb never called;
    the onResized handler is cleared */ });
  it.each(["minimize", "toggleMaximize", "close"] as const)(
    "%s_failure_is_logged_not_thrown", async (cmd) => { /* the window method rejects:
    calling it does not throw, no unhandled rejection, console.warn called with `window: ${cmd} failed` */ });
  it.each(["minimize", "toggleMaximize", "close"] as const)(
    "%s_calls_the_window", (cmd) => { /* the matching window method was called once */ });
  ```
- [ ] **Step 2:** Run `npx vitest run src/lib/window-controls.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `app/src/lib/window-controls.ts`.
  - Use `getCurrentWindow()` from `@tauri-apps/api/window`.
  - Checks are serialized on one promise chain and keep the last state, as `watchWindowHidden` does.
  - Unlike `watchWindowHidden`, the first answer is always reported (start from `null`).
  - Commands are fire-and-forget with `.catch(e => console.warn(\`window: ${cmd} failed\`, e))`.
  - Add a header comment saying the strip's X reaches `tray.rs`'s `CloseRequested`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(app): window controls module`.

### Task 3: Title bar component, glyphs and copy

**Files:**
- Create: `app/src/ui/titlebar-model.ts`, `app/src/ui/TitleBar.tsx`
- Modify: `app/src/ui/icons.tsx` (three glyphs), `app/src/copy.ts` (`window` group)
- Test: `app/src/ui/titlebar-model.test.ts`, `app/src/ui/TitleBar.test.tsx`, `app/src/ui/icons.test.tsx`

**Interfaces:**
- Consumes: `WindowControls` (Task 2); the Tab-order decision (Task 1 results).
- Produces:
  ```ts
  // titlebar-model.ts
  export type WindowAction = "minimize" | "toggleMaximize" | "close";
  export type WindowButton = { action: WindowAction; label: string; icon: IconName; close: boolean };
  export function windowButtons(maximized: boolean): WindowButton[];
  // TitleBar.tsx
  export const IN_TAB_ORDER: boolean; // from Task 1
  export function TitleBar(p: { wide: boolean; controls: WindowControls | null }): ReactElement | null;
  ```
  - `IconName` gains `"winMin" | "winMax" | "winRestore"`. The close glyph reuses the existing `"close"`.
  - `copy.window = { group: "Janela", minimize: "Minimizar", maximize: "Maximizar", restore: "Restaurar",
    close: "Fechar" }`.

- [ ] **Step 1: Write the failing tests.**
  ```ts
  // titlebar-model.test.ts
  it("restored_window_offers_maximize", () => {
    expect(windowButtons(false).map((b) => [b.action, b.label, b.icon, b.close])).toEqual([
      ["minimize", "Minimizar", "winMin", false],
      ["toggleMaximize", "Maximizar", "winMax", false],
      ["close", "Fechar", "close", true],
    ]);
  });
  it("maximized_window_offers_restore", () => {
    expect(windowButtons(true)[1]).toEqual({ action: "toggleMaximize", label: "Restaurar", icon: "winRestore", close: false });
  });
  // TitleBar.test.tsx (renderToStaticMarkup; a fake WindowControls whose watchMaximized does nothing)
  it("renders_nothing_without_controls", () => expect(html({ controls: null })).toBe(""));
  it("strip_is_a_drag_region_with_a_labelled_group", () => {
    // root: class="titlebar" data-tauri-drag-region="" ; wide adds " wide"
    // a role="group" aria-label="Janela"; exactly 3 <button type="button" class="win-btn…">
    // title and aria-label: Minimizar, Maximizar, Fechar; the last has class "win-btn close"
    // each button's glyph sits in <span class="win-face">
  });
  it("tab_order_follows_the_frame_check", () => {
    // IN_TAB_ORDER false → every button has tabindex="-1"; true → none has a tabindex
  });
  // icons.test.tsx: add "winMin", "winMax", "winRestore" to redesignIcons
  ```
- [ ] **Step 2:** Run `npx vitest run src/ui/titlebar-model.test.ts src/ui/TitleBar.test.tsx src/ui/icons.test.tsx`.
  Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Glyphs**, drawn for the app on the 24-unit grid and shown at 12 px:
    - `winMin`: `M5 12h14`;
    - `winMax`: a 14 × 14 square at (5, 5) with radius 3;
    - `winRestore`: a 10 × 10 square at (5, 9) with radius 2.5, plus the back square's top-right corner
      `M9 5h7a3 3 0 0 1 3 3v7`.

    No third-party source, so no licence entry.
  - **`TitleBar`:**
    - Maps `windowButtons(maximized)` to buttons that call `controls[b.action]()`.
    - Keeps `maximized` in state from `controls.watchMaximized` inside an effect, starting at `false`.
    - Renders `null` when `controls` is null.
    - Drag region: the bare `data-tauri-drag-region` attribute goes on the strip only. Buttons are never drag
      regions: Tauri's script skips them.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(app): title bar component and window glyphs`.

### Task 4: Frameless window, layout, drag regions and styles

**Files:**
- Modify:
  - `app/src-tauri/tauri.conf.json` (`main`: `"decorations": false`, `"theme": "Dark"`);
  - `app/src-tauri/capabilities/default.json` (add `core:window:allow-close`, `core:window:allow-toggle-maximize`,
    `core:window:allow-start-dragging`);
  - `app/src/App.tsx`;
  - `app/src/ui/Sidebar.tsx` (`.side-head`);
  - `app/src/ui/shell.css`.
- Test: `app/src/ui/shell-css.test.ts`, `app/src/ui/ChatBand.test.tsx` (it already renders `Sidebar`).

**Interfaces:**
- Consumes: `TitleBar` (Task 3) and `nativeWindowControls` (Task 2).
- Produces: the CSS variable `--titlebar-h: 32px` on `:root` in `shell.css`. It is a layout constant, not a
  color token: say so in a comment.

- [ ] **Step 1: Write the failing tests.**
  ```ts
  // shell-css.test.ts, in describe("shell.css")
  it("the_title_bar_sits_above_the_dialogs", () => {
    // z-index of the rule whose selector is exactly ".titlebar" > z-index of ".scrim"
  });
  it("the_close_button_reaches_the_corner", () => {
    // ".win-ctl" declares top: 0 and right: 0; ".win-btn" declares height: var(--titlebar-h)
  });
  it("window_controls_stop_moving_with_reduced_motion", () => {
    // the raw stylesheet's @media (prefers-reduced-motion: reduce) block(s) contain a rule for
    // ".win-face" with "transition: none"
  });
  // ChatBand.test.tsx (Sidebar markup)
  it("sidebar_head_drags_the_window_and_admin_stays_a_button", () => {
    // contains '<div class="side-head" data-tauri-drag-region="deep">'; with isAdmin the shield is
    // still a <button type="button" class="btn icon-btn" ... aria-label="Administração">
  });
  ```
  The existing "only what floats has a border", "nothing but the canto runs longer than 200 ms" and "font
  sizes come from the scale" tests must keep passing with the new rules.
- [ ] **Step 2:** Run `npx vitest run src/ui/shell-css.test.ts src/ui/ChatBand.test.tsx`. Expected: the new
  tests FAIL.
- [ ] **Step 3: Implement.**
  - **`App.tsx`:**
    - Build the screen's element in each of the three branches as today.
    - Return it followed by `<TitleBar wide={screen.name !== "main"} controls={windowControls} />`, where
      `windowControls` is a module-level `const windowControls = nativeWindowControls();`.
    - Last in the DOM, so a tabbable strip comes at the end of the Tab order.
  - **`Sidebar.tsx`:** add `data-tauri-drag-region="deep"` to `.side-head`.
  - **`shell.css`, a new "window frame" section:**
    - `.titlebar`: `position: fixed; top: 0; right: 0; height: var(--titlebar-h); z-index: 20`. It has no
      background, so it is the sky.
      - `left: calc(10px + 256px + 10px)` on the main screen, which is the shell's padding, the sidebar and the
        gap: reuse the numbers `.shell` already uses and comment the sum.
      - `left: 0` with `.wide`.
    - `.win-ctl`: absolute at `top: 0; right: 0`, flex.
    - `.win-btn`: a 40 × `var(--titlebar-h)` hit box, no border or background, centering `.win-face`.
      - `.win-btn.close` is 44 px wide with its face 2 px from its left edge, so the drawn shapes sit 4 px apart
        and the last one 6 px from the window edge.
      - `.win-face` is 36 × 26 with `--radius-sm`.
    - States, all on `.win-face`, per the spec table:
      - hover `--hover` + `--text`;
      - `:active` `--raised` + `--text`;
      - close hover `--danger-hover` + `--danger` and `box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--danger) 35%, transparent)`;
      - close `:active` `--danger` + `--text`.
    - Glyph color `--muted` at rest. `.win-btn .icon { stroke-width: 3; }`, which is 1.5 px at 12 px.
    - Focus: `.win-btn:focus-visible { outline: none; }` and `.win-btn:focus-visible .win-face { outline: 2px
      solid var(--accent); outline-offset: 1px; }`, so the ring is not clipped by the window edge.
    - Motion: `transition: background-color 120ms, color 120ms` on `.win-face`, and `transition: none` inside the
      existing `prefers-reduced-motion` media block.
    - `.stage, .page { margin-top: calc(var(--titlebar-h) - 10px); }`, so the stage and admin columns start under
      the strip. The sidebar keeps the shell's 10 px.
    - `.gate { padding-top: calc(var(--titlebar-h) + 16px); }`. Check the existing short-window rule for `.gate`
      (the `600 px` block) and keep its spacing logic.
  - **Config:** the two JSON edits above.
- [ ] **Step 4:** Run `npm run check` in `app/`. Expected: PASS, all suites.
- [ ] **Step 5:** Run `cargo test` in `app/src-tauri` so the capability file is validated by `tauri-build`.
  Expected: PASS.
- [ ] **Step 6:** Commit `feat(app): frameless window with the custom title bar`.

### Task 5: Border colour through DWM (only if Task 1 recorded a light border)

Skip the whole task, and say so in the results file, if the border read dark.

**Files:**
- Modify: `app/src-tauri/Cargo.toml` (add `"Win32_Graphics_Dwm"` to `windows-sys` features; approved),
  `app/src-tauri/src/lib.rs` (call after the main window's `.build()?`)
- Create: `app/src-tauri/src/window_border.rs`

**Interfaces:**
- Produces:
  ```rust
  /// 0x00BBGGRR, as DWM wants it.
  pub fn colorref(r: u8, g: u8, b: u8) -> u32;
  /// Sets the undecorated window's 1 px border to `--line` (#2e3454). A failure is logged and ignored.
  pub fn apply(window: &tauri::WebviewWindow);
  ```

- [ ] **Step 1: Write the failing test.**
  ```rust
  #[test]
  fn line_token_as_colorref() {
      assert_eq!(colorref(0x2e, 0x34, 0x54), 0x0054_342E);
  }
  ```
- [ ] **Step 2:** Run `cargo test window_border` in `app/src-tauri`. Expected: FAIL, not defined.
- [ ] **Step 3: Implement.**
  - `apply` calls `DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &value, 4)` with the HWND from
    `window.hwnd()`, passing the pointer as `*mut c_void`.
  - On an error HRESULT, or a failed `hwnd()`, log with `writeln!(std::io::stderr(), "window: border colour
    not set: …")`, as `tray.rs` logs. Windows 10 returns an error and nothing changes.
  - In `lib.rs`, keep the built window from the existing `WebviewWindowBuilder::from_config(...)...build()?` and
    call `window_border::apply(&window)`.
  - Do not touch `on_new_window` or `device_event_filter`.
- [ ] **Step 4:** Run `cargo test` and `cargo clippy --all-targets -- -D warnings`. Expected: PASS, no warnings.
- [ ] **Step 5:** Commit `feat(app): window border in the line colour`.

### Task 6: Contrast row, full checks and the windowed look

**Files:**
- Modify: `design/tools/contrast.mjs` (`APP_CONTRAST_CHECKS`)
- Modify: `docs/plans/2026-11-11-plan-title-bar-results.md`

- [ ] **Step 1:** Add `{ fg: "text", bg: "danger", min: 3, what: "Ícone do fechar pressionado" }` to
  `APP_CONTRAST_CHECKS`.
  - The other two pairs are already measured: `--muted` on the sky's top is darker than `--bg`, and
    `--danger` on `--danger-hover` has its own row.
  - Run `node design/tools/contrast.mjs --css app/src/theme/tokens.css`. Expected: exit 0 and the new row at
    about 3.06.
- [ ] **Step 2:** Run all checks and paste their output into the results file:
  - `npm run check` and `npm run build` in `app/`;
  - `cargo test` and `cargo clippy --all-targets -- -D warnings` in `app/src-tauri`;
  - the contrast command.
- [ ] **Step 3:** Get a windowed look.
  - Ask the user's ok for one run, as in Task 1 Step 2.
  - Start the app with a scratch WebView2 profile on the **test stack**, logged into a test account with
    the tokens from `backend/scripts/e2e.ps1`. Use `app/scripts/share-clients.ps1 -Start` (client A) or
    the Task 1 method plus the test login.
  - Take screen captures, without injected input, of: the login screen, the main screen out of a call, and the
    main screen with the window maximized (the user presses Win+↑).
  - Attach them to the results.
  - Stop everything you started and leave the definitive stack running.
- [ ] **Step 4:** Build the installer for the user's check: `npm run tauri build -- --bundles nsis`.
- [ ] **Step 5:** Write the M1 checklist into the results file, from the spec's "Checks" bullet, for the user to
  run with the installer:
  - drag and double-click on every screen;
  - resize on 4 edges and 4 corners;
  - Win+arrows, Win+Z, Alt+Space, Alt+F4;
  - the X with close-to-tray on and off;
  - the restore glyph;
  - 100 / 125 / 150 % scale and a second monitor;
  - tray "Abrir" and a second launch;
  - full-screen and detached share;
  - the share picker listing "Nightjar".
- [ ] **Step 6:** Commit `docs(plan-title-bar): results`.
- [ ] **Step 7:** Suggest the `CLAUDE.md` lines to the user, without writing them unasked:
  - the frame decisions: frameless window, snap-layouts flyout given up, controls flat;
  - the `--titlebar-h` constant;
  - "the strip renders only in Tauri".
