# Call Band Only on My Room's Chat, and the Call Row in My Bar — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** During a call, my call's band shows only above my room's chat. Another chat gets its out-of-call head, with
no connection mark. My bar at the bottom of the channel list gains a call row (option C2): connection, room, share,
noise suppression and leave.

**Architecture:**
- **Chat layout:** a new layout, `"stage-in-call"`, for another chat on the stage during a call. Shell renders that
  chat's own head instead of the call band.
- **Heads:** `ChatTitle` and `ChatBand` gain a slot for my room's chat button, and the connection mark becomes
  optional.
- **Call row:** a new `CallRow` component sits at the top of the `.me-bar` while in a call. Shell feeds it the same
  callbacks the band uses, plus a noise-mode change that saves the setting and applies it to the call's Mic.

**Tech Stack:** React 19 + TS, vitest, plain CSS in `ui/shell.css`.

**Spec:** `docs/superpowers/specs/2026-11-13-call-row-design.md` (approved 2026-11-13). Mockups (git-ignored):
`.superpowers/brainstorm/1687-1794623839/content/c-variacoes.html` (the C2 card).

## Global Constraints

- App only: no backend change, no migration, no new dependency, no Tauri change.
- UI text pt-BR in `copy.ts`; code, logs, commits in English.
- Shell CSS rules (`shell-css.test.ts`):
  - no gold (`--accent`) text;
  - font sizes only from `--t-*` / `--d-*`;
  - motion ≤ 200 ms;
  - no border on in-flow elements: the call row is set apart by background only.
- Unchanged:
  - the perch screen (head, dock, corner button);
  - my room's chat with its band;
  - the side panel while watching a share (the band stays over the video);
  - everything out of a call.
- Short status texts on the call row: "Conectado", "Entrando...", "Reconectando...", "Sem conexão". The full text
  (`stageStatus`) goes in the tooltip.
- Checks run only against the test stack (`backend/config.e2e.local.toml`). Agents never play a call sound
  (`ui-shots.ps1` sets the dry-run variables). Leave the definitive stack running at the end.

## Review Focus

- **Noise mode while the call's Mic is still starting** (`call.mic` is null): the choice must be saved and picked up
  when the Mic starts, never lost or thrown. Covered by the Task 3 test `saves_without_a_mic`.
- **Picking the mode already in use:** no save, no new capture. Each capture swap is audible, so a repeat click must not
  restart the mic. Covered by the Task 3 test `same_mode_does_nothing`.
- **Long names and long status in the 256 px bar:** a long room name, a long display name and "Reconectando..." end in
  "…" and never push the leave button out. CSS has no unit test here, so the Task 6 visual check covers it at 960x600.
- **Two live connection statuses at once:** only the call row announces (`role="status"`), and only on the
  `stage-in-call` layout. On the perch and on my room's chat the head or band keeps it. Covered by the Task 4 test
  `announces_only_when_asked`.
- **"Voltar para a chamada" from the admin page or from my own chat:**
  - from the admin page, it leaves the page;
  - from my own chat, it changes nothing (the same place object);
  - it never minimizes my room's chat.

  Covered by the Task 1 test `back_to_call_closes_only_another_chat`.

---

### Task 1: The `stage-in-call` layout and "back to call"

**Files:**
- Modify: `app/src/ui/chat-place.ts`
- Test: `app/src/ui/chat-place.test.ts`

**Interfaces:**
- Produces:
  - `ChatLayout = "none" | "stage" | "stage-under-band" | "stage-in-call" | "panel"`;
  - `chatLayout(v)` returns `"stage-under-band"` only when `myChatShown(v)`, and `"stage-in-call"` for another chat in a
    call that is not watching;
  - `ChatInput` gains `{ kind: "back-to-call" }`;
  - `chatStep(place, { kind: "back-to-call" }, c)` returns `{ place: { ...place, open: null }, save: null, focus: null }`
    when `c.inCall && place.open !== null`, and otherwise `{ place, save: null, focus: null }` (the same object).

- [ ] **Step 1: Update the existing tests and add the new ones**

  - In `last_choice_holds_across_rooms` and `in_call_open_chat_shrinks_the_call_to_the_band`, my room's chat keeps
    `"stage-under-band"` (unchanged).
  - Rename `another_rooms_chat_sits_under_my_band` to `another_chat_in_a_call_has_no_band` and change its layout
    expectation to `expect(chatLayout(v)).toBe("stage-in-call")`. Keep its other assertions.
  - Add:

```ts
it("a_text_channel_in_a_call_has_no_band", () => {
  const place = joinedPlace(NO_CHAT, ROOM, true);
  const text = chatStep(place, { kind: "row", channelId: TEXT }, ctx(ROOM)).place;
  expect(chatLayout(viewOf(text, ROOM))).toBe("stage-in-call");
  expect(chatLayout({ ...viewOf(text, ROOM), watching: true })).toBe("panel");
});

it("back_to_call_closes_only_another_chat", () => {
  const mine = joinedPlace(NO_CHAT, ROOM, true);
  // My room's chat open, or the perch: nothing changes (same object).
  expect(chatStep(mine, { kind: "back-to-call" }, ctx(ROOM)).place).toBe(mine);
  const perch = joinedPlace(NO_CHAT, ROOM, false);
  expect(chatStep(perch, { kind: "back-to-call" }, ctx(ROOM)).place).toBe(perch);
  // Another chat: it closes, nothing is saved, no focus move.
  const other = chatStep(mine, { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM)).place;
  const back = chatStep(other, { kind: "back-to-call" }, ctx(ROOM));
  expect(back).toEqual({ place: { ...other, open: null }, save: null, focus: null });
  expect(chatLayout(viewOf(back.place, ROOM))).toBe("none");
  // Out of a call: nothing.
  const out = { open: OTHER_ROOM, inCallOpen: false, call: null };
  expect(chatStep(out, { kind: "back-to-call" }, { inCall: false, myRoomId: null }).place).toBe(out);
});
```

  If the file has no `TEXT` constant, add one: a text channel id that is neither `ROOM` nor `OTHER_ROOM`.

- [ ] **Step 2: Run, expect failures**

Run (in `app`): `npx vitest run src/ui/chat-place.test.ts`. Expected: FAIL on the `"stage-in-call"` and `back-to-call`
assertions.

- [ ] **Step 3: Implement**
  - Change `chatLayout` and `ChatLayout` as in Interfaces.
  - Add the `back-to-call` branch to `chatStep`, before the `dismiss` handling.
  - Update the file's header comment: in a call, my room's chat sits under my call's band; another chat has its own
    head.
  - `people-place.ts` only checks `"panel"`, so no change there.

- [ ] **Step 4: Run, expect pass**

Run: `npx vitest run src/ui/chat-place.test.ts src/ui/people-place.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/src/ui/chat-place.ts app/src/ui/chat-place.test.ts
git commit -m "feat: another chat in a call gets its own layout, and back-to-call"
```

---

### Task 2: The call row's status text and copy

**Files:**
- Modify: `app/src/ui/shell-model.ts`, `app/src/copy.ts`
- Test: `app/src/ui/shell-model.test.ts`

**Interfaces:**
- Consumes: `stageStatus(ws, call)` (unchanged).
- Produces:
  - `callRowStatus(ws: ConnectionStatus, call: CallStatus): { text: string; full: string; tone: Tone }`. `full` and
    `tone` are `stageStatus`'s values. `text` is the short form:
    - offline → `copy.shell.callRow.offline`;
    - connecting → `.connecting`;
    - reconnecting → `.reconnecting`;
    - otherwise `.connected`.
  - `copy.shell.callRow`:

```ts
callRow: {
  label: "Chamada",
  connected: "Conectado",
  connecting: "Entrando...",
  reconnecting: "Reconectando...",
  offline: "Sem conexão",
  backToCall: "Voltar para a chamada",
},
```

- [ ] **Step 1: Write the failing test** `call_row_status_is_short_with_the_full_text_kept`:

```ts
expect(callRowStatus("online", "connected")).toEqual({ text: "Conectado", full: "Conectado", tone: "ok" });
expect(callRowStatus("online", "connecting")).toEqual({ text: "Entrando...", full: "Entrando na chamada...", tone: "muted" });
expect(callRowStatus("online", "reconnecting")).toEqual({ text: "Reconectando...", full: "Reconectando à chamada...", tone: "muted" });
expect(callRowStatus("offline", "connected")).toEqual({
  text: "Sem conexão",
  full: "Sem conexão com o servidor. Tentando de novo...",
  tone: "danger",
});
```

- [ ] **Step 2: Run, expect FAIL** with `npx vitest run src/ui/shell-model.test.ts`: `callRowStatus` is not exported.
- [ ] **Step 3: Implement** `callRowStatus` next to `stageStatus`, and add `copy.shell.callRow`.
- [ ] **Step 4: Run, expect PASS** with the same command.
- [ ] **Step 5: Commit** with `feat: short call status for the call row`.

---

### Task 3: Changing the noise mode live from outside Settings

**Files:**
- Modify: `app/src/voice/apply-settings.ts`, `app/src/ui/settings-model.ts`, `app/src/ui/VoiceSettings.tsx`
- Test: `app/src/voice/apply-settings.test.ts`, `app/src/ui/settings-model.test.ts`

**Interfaces:**
- Produces:
  - `applyNoiseMode(store: Pick<SettingsStore, "get" | "save">, mic: MicControls | null, mode: NoiseMode): Promise<void>`
    in `apply-settings.ts`. Same mode: returns without saving or applying. Otherwise:
    1. save `{ ...prev, noiseMode: mode }`;
    2. if `mic`, `await applyToMic(mic, prev, next)`.

    A rejection from the Mic propagates to the caller.
  - `NOISE_MODES` and `NOISE` move from `VoiceSettings.tsx` to `settings-model.ts` (exported, same values), and
    `VoiceSettings.tsx` imports them.
  - `noiseMenuItems(current: NoiseMode): MenuItem<NoiseMode>[]` in `settings-model.ts`. One item per mode, in
    `NOISE_MODES` order, with `label`, `hint`, `checked: m === current`, and `mark: null`. A radio menu needs no icon,
    and the check mark comes from `checked`.

- [ ] **Step 1: Write the failing tests**

  In `apply-settings.test.ts`, add a `describe("applyNoiseMode")`. Reuse `fakeMic()`, which records `input:…` strings
  and keeps `setNoiseMode` as a bare mock, and `base` (noise mode `"standard"`). Add a tiny store:
  `const storeOf = (s: Settings) => { let cur = s; let saves = 0; return { get: () => cur, save: (n: Settings) => { cur = n; saves++; }, saves: () => saves }; }`.

```ts
it("same_mode_does_nothing", async () => {
  const mic = fakeMic();
  const store = storeOf(base);
  await applyNoiseMode(store, mic, "standard");
  expect(store.saves()).toBe(0);
  expect(mic.setNoiseMode).not.toHaveBeenCalled();
  expect(mic.calls).toEqual([]);
});
it("strong_saves_and_applies_the_diff", async () => {
  const mic = fakeMic();
  const store = storeOf(base);
  await applyNoiseMode(store, mic, "strong");
  expect(store.get().noiseMode).toBe("strong");
  expect(mic.setNoiseMode).toHaveBeenCalledWith("strong");
  // standard -> strong: the capture loses its own suppression (a new capture).
  expect(mic.calls).toEqual(["input:a:true:false:true"]);
});
it("saves_without_a_mic", async () => {
  const store = storeOf(base);
  await applyNoiseMode(store, null, "off");
  expect(store.get().noiseMode).toBe("off");
});
```

  The exact `input:` string depends on `defaultSettings` (echo cancellation, AGC). Read the defaults, and fix the
  expected string to `input:a:<ec>:false:<agc>`.

  In `settings-model.test.ts`:

```ts
it("noise_menu_checks_the_current_mode", () => {
  const items = noiseMenuItems("strong");
  expect(items.map((i) => [i.id, i.label, i.checked])).toEqual([
    ["off", "Desligada", false],
    ["standard", "Padrão", false],
    ["strong", "Forte", true],
  ]);
  expect(items[2]!.hint).toBe(copy.voiceSettings.noiseStrongHint);
});
```

- [ ] **Step 2: Run, expect FAIL** with `npx vitest run src/voice/apply-settings.test.ts src/ui/settings-model.test.ts`.
- [ ] **Step 3: Implement** as in Interfaces. Do not change the Settings dialog's behavior: it keeps its own `push`.
- [ ] **Step 4: Run, expect PASS** with the same command plus `npx tsc --noEmit`.
- [ ] **Step 5: Commit** with `feat: apply a noise mode change to the call's mic from anywhere`.

---

### Task 4: The heads and the call row components

**Files:**
- Create: `app/src/ui/CallRow.tsx`
- Modify: `app/src/ui/ChatBand.tsx`, `app/src/ui/Sidebar.tsx`, `app/src/ui/icons.tsx`, `app/src/ui/shell.css`
- Test: `app/src/ui/ChatBand.test.tsx`, `app/src/ui/Sidebar.test.tsx`, `app/src/ui/icons.test.tsx`

**Interfaces:**
- Consumes:
  - `DockShare` and `SHARE_MENU` (as the band uses them);
  - `noiseMenuItems` (Task 3);
  - `callRowStatus`'s shape and `copy.shell.callRow` (Task 2).
- Produces:
  - `IconName` gains `"noise"`, a new drawing made for the app (sound bars):
    `<path d="M3 12h1M7 8.5v7M11 5v14M15 8v8M19 10.5v3" />`. Comment it as drawn for the app.
  - `ChatTitleProps`:
    - gains `callChat?: ReactNode`, rendered right before the X;
    - `peopleToggle` renders whenever given (no longer only with `status`);
    - the `head` class follows `kindLabel !== undefined` instead of `status`.
  - `ChatBandProps`:
    - `status` becomes optional, and `NetMark` renders only when given;
    - the out-of-call variant gains `callChat?: ReactNode`, between the join button's separator and the X.
  - `CallRowProps`:

```ts
export type CallRowProps = {
  status: { text: string; full: string; tone: Tone };
  /** Only the call row announces the connection, and only when no head or band on screen does. */
  announce: boolean;
  room: string;
  share: DockShare;
  noiseMode: NoiseMode;
  onBackToCall(): void;
  onShareAction(action: "start" | "swap" | "stats" | "stop"): void;
  onNoiseMode(mode: NoiseMode): void;
  onLeave(): void;
};
```

  - `SidebarProps` gains `call: CallRowProps | null`. `Sidebar` renders `<CallRow {...p.call} />` as the first child of
    `.me-bar`, which gets the class `with-call` when `call` is not null.

**`CallRow` markup:**
- Wrapper: `<div className="call-row" role="group" aria-label={copy.shell.callRow.label}>`.
- Status: a `.call-net` block whose first line is the tone's dot and `status.text`, with `title={status.full}`.
  `role="status"` only when `announce`. The tone class (`ok` / `muted` / `danger`) is the same one `.net` uses.
- Room: `<button type="button" className="call-room" title={copy.shell.callRow.backToCall} onClick={onBackToCall}>`
  holding the room name.
- Share:
  - live: `MenuButton` with `iconOnly`, `label={copy.stage.dock.sharing}`, `className="btn icon-btn live"`,
    `items={SHARE_MENU}`;
  - otherwise: an icon button with `title` and `aria-label` set to `share.label`, `disabled={share.disabled}`, calling
    `onShareAction("start")`.
- Noise: `MenuButton` with `iconOnly`, `icon="noise"`, `label` set to
  `` `${copy.voiceSettings.noise}: ${NOISE[noiseMode].label}` ``, and `items={noiseMenuItems(noiseMode)}`.
- Leave: `<button className="btn icon-btn call-leave" title=… aria-label={copy.stage.dock.leaveLabel}>` with the `leave`
  icon.

**CSS** (in `shell.css`, next to `.me-bar`; the C2 mockup is the reference):
- `.me-bar.with-call`: `flex-wrap: wrap`.
- `.call-row`: `flex-basis: 100%`, the same `min-width: 0`, negative margins to the bar's edges (`margin: -8px -4px 6px
  -8px`), padding `7px 4px 7px 8px`, top radius `var(--radius-md)`, background
  `color-mix(in srgb, var(--raised) 55%, var(--cut))` (the bar's `--st-cut` color).
- Status and room lines: `--t-xs` with ellipsis. The status color follows the tone (`ok` → `--ok` at weight 600,
  `muted` → `--muted`, `danger` → `--danger`). The room is `--muted`, underlined on hover.
- Icon buttons: 28 px, like `.me-bar .icon-btn`. `.call-leave` uses `--danger` fill with `--danger-ink`, the band's
  leave look. `.live` uses the dock's live look.
- `.call-row .menu-wrap { position: static }`, so its menus span the whole bar like the status menu does.

- [ ] **Step 1: Write the failing tests**
  - `icons.test.tsx`: add `"noise"` to `redesignIcons`.
  - `ChatBand.test.tsx`:
    - rename `text_title_has_it_before_the_x_only_with_a_status` to `text_title_has_it_before_the_x_whenever_given`:
      without `status` the toggle now renders, still before the X;
    - add `text_title_in_a_call_has_the_kind_no_status_and_my_chat_button_before_the_x`: a `ChatTitle` with
      `kindLabel`, `peopleToggle`, and a `callChat` of `<CallChatButton place="band" lit={false} dot count={0} />`.
      Expect class `chat-title stage head`, the order kind < toggle < `data-call-chat=` < `aria-label="Fechar chat"`,
      and no `role="status"`;
    - add `room_band_in_a_call_has_no_status_and_my_chat_button_before_the_x`: a `ChatBand` without `status`, with
      `callChat`. Expect no `class="net`, and the order `band-join` < `data-call-chat=` < `band-x`.
  - `Sidebar.test.tsx`:
    - `no_call_row_out_of_a_call`: `html()` has no `call-row` and no `with-call`;
    - `call_row_sits_first_in_my_bar`: with `call: CALL`, `call-row` comes before the avatar inside `me-bar with-call`;
      it holds the status text, `title="Conectado"`, the room button with `title="Voltar para a chamada"`, the share
      button, the noise button labelled `Supressão de ruído: Padrão`, and the leave button
      `aria-label={copy.stage.dock.leaveLabel}`, in that order;
    - `announces_only_when_asked`: `role="status"` appears in the bar only with `announce: true`;
    - `live_share_is_the_share_menu`: with `share: { kind: "live" }` the share control is a `MenuButton`
      (`aria-haspopup="menu"`) with class `live`.

- [ ] **Step 2: Run, expect FAIL** with `npx vitest run src/ui/ChatBand.test.tsx src/ui/Sidebar.test.tsx src/ui/icons.test.tsx`.
- [ ] **Step 3: Implement** the components and the CSS as in Interfaces.
- [ ] **Step 4: Run, expect PASS** with the same command plus `npx vitest run src/ui/shell-css.test.ts` and
  `npx tsc --noEmit`. To keep `tsc` clean, pass `call={null}` in `Shell.tsx` in this task; Task 5 wires the real value.
- [ ] **Step 5: Commit** with `feat: call row in my bar, and heads without the connection in a call`.

---

### Task 5: Shell wiring

**Files:**
- Modify: `app/src/ui/Shell.tsx`

**Interfaces:**
- Consumes everything above: `chatLayout`'s `"stage-in-call"` and `{ kind: "back-to-call" }` (Task 1),
  `callRowStatus` (Task 2), `applyNoiseMode` (Task 3), and the `ChatTitle` / `ChatBand` slots and `CallRowProps`
  (Task 4).

- [ ] **Step 1: Wire the layouts.**
  - In the text-channel branch, add `layout === "stage-in-call"`: a `ChatTitle` with `variant="stage"`, `icon="hash"`,
    `kindLabel={copy.chat.textChannel}`, `peopleToggle={peopleButton}`, `callChat={myChatButton}`,
    `xLabel={copy.chat.close}` and `onX={dismissChat}`; the view is `shownView`.
  - In the room branch, add `layout === "stage-in-call"`: a `ChatBand` for `shownRoom`, with no `status`, plus
    `peopleToggle`, `onJoin={() => join(shownId, true)}`, `onClose={dismissChat}` and `callChat={myChatButton}`.
  - `myChatButton` is
    `<CallChatButton place="band" lit={false} dot={chatBadge.dot} count={chatBadge.count} onClick={onMyChat} />`.
  - `"stage-under-band"` now only ever shows my room's chat. Drop its other-room `ChatTitle` branch and its text-channel
    branch, which can no longer happen. `callBand` stays as it is for that layout and for `"panel"`.
- [ ] **Step 2: Wire the call row.** Pass `call` to `Sidebar` when `inCall`, otherwise `null`:
  - `status: callRowStatus(props.status, view.status)`;
  - `announce: layout === "stage-in-call"`;
  - `room: callChannelName(state, view, channelMemo.current) ?? ""`;
  - `share`, `onShareAction` and `onLeave: leave`;
  - `noiseMode: settingsValue.noiseMode`;
  - `onNoiseMode`: `(m) => applyNoiseMode(settings, call.mic, m).catch((e) => { console.warn("noise: apply failed", e); setError(copy.voiceSettings.inputFailed); })`;
  - `onBackToCall`: `() => { setPage("stage"); stepChat({ kind: "back-to-call" }); }`.

  The noise-fallback notice for "Forte" already comes from the call Mic's listener.
- [ ] **Step 3: My row's second line.** `location` becomes
  `state !== null && state.myStatus !== null ? { text: copy.status[myShown(state)], inCall: false } : meLocation(...)`,
  without the `!inCall` condition. A server without presence keeps "Em <sala>".
- [ ] **Step 4: Verify.** Run (in `app`): `npm run check`, then `npm run build`. Expected: tsc clean, all tests
  pass, and the vite build succeeds.
- [ ] **Step 5: Commit** with `feat: shell shows the call band only on my room's chat and feeds the call row`.

---

### Task 6: Visual check, docs, results

**Files:**
- Modify: `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`, `CLAUDE.md`
- Create: `docs/plans/2026-11-13-plan-call-row-results.md`

- [ ] **Step 1: Headless visual check on the test stack.** Run `app/scripts/ui-shots.ps1 -Start -Clients 2`, with the
  test backend (`deploy/start-local.ps1 -Config backend\config.e2e.local.toml`) and test accounts only. Take shots at
  1280x800 and at 960x600:
  1. the perch, with the call row in my bar;
  2. my room's chat, with the band;
  3. a text channel in a call: no band, its head with `Pessoas`, my chat button with a dot (send a message to my room
     from the second client), and X;
  4. another room's chat in a call;
  5. sharing live;
  6. the noise menu open;
  7. a long room name and a long display name (rename on the test stack).

  Also check through the CDP: picking "Forte" and then "Padrão" from the bar updates `settings.v1.noiseMode`, and the
  Settings dialog shows the same choice. Save the shots under the results file's folder convention, as earlier plans
  did.
- [ ] **Step 2: Amend the spec.**
  - "Chat structure", "Other chats during a call": a text channel or another room's chat shows its own head as out of a
    call, without the connection mark and with my room's chat button before the X. There is no call band above it.
  - Add the call row (C2) to the own-user bar, with this design's date and a link to
    `docs/superpowers/specs/2026-11-13-call-row-design.md`.
- [ ] **Step 3: CLAUDE.md.** Add one section line in the project's note style: the band only on my room's chat; the call
  row (C2) in `.me-bar` (`CallRow`); `applyNoiseMode` is the only way outside Settings to change the noise mode live.
- [ ] **Step 4: Results file.** Record:
  - what was built and the commits;
  - the check commands and their output;
  - the visual-check findings;
  - a pending item: M1 with the user (a real call; the user tries the bar's noise menu and leave).
- [ ] **Step 5: Leave the definitive stack running** (`deploy/start-local.ps1` with no `-Config`), then commit the docs
  with `docs: call row results, spec and notes`.
