# Plan person menu — results

## LiveKit probe (Task 6, 2026-11-14)

### Setup
- Branch `feature/person-menu` at `b043b9b`. Backend built from the worktree (`cargo build`, agent target dir) and run on
  the main checkout's `backend\config.e2e.local.toml` (test database `data/e2e`). LiveKit `livekit-server` 1.13.11
  (pid 29040) and `tailscale serve` were not touched.
- Before switching: no `patio.exe`, no established connection on 8443 (`tailscale serve`) and none to 3100; the only
  connection to 7880 was the backend's own. So no call was in progress.
- 03:18:15: only the definitive backend (pid 12972) was stopped. With no backend running, the test database (`app.db`,
  `-wal`, `-shm`) was copied to `app.db.2026-11-14-before-0009*`. 03:18:21: branch backend started hidden
  (`Start-Process -WindowStyle Hidden`, logs in `%TEMP%\nightjar-stack-logs\backend-probe-20261114-031821.*.log`), pid
  40204. It applied migration `0009` (`9 voice moderation success=1`).
- Clients: `app/scripts/ui-shots.ps1 -Start -Clients 2` (headless Edge, temporary profiles, sounds dry-run). Admin =
  e2e-admin (id 1, CDP 9231). A = e2e-member (id 2, CDP 9232). Both logged in by REST login + `session.v1`, and both
  joined "E2E voice" (`voice-1`) with an element `click()`.
- Reading LiveKit state: the page's `livekit-client` dep module URL (`performance.getEntriesByType('resource')`,
  `/node_modules/.vite/deps/livekit-client.js?v=…`) was `import()`ed. CDP `Runtime.queryObjects` on `Room.prototype`
  gave the live `Room` (and on `LocalAudioTrack.prototype` the app's tracks). Listeners were attached from the page for
  the `RoomEvent`s below. Page-only CDP (`Runtime.*`); no input injection, no window.
- Moderation: `POST /api/users/2/voice-moderation` with the admin's token. Every call answered `204`.
- At the end (03:27): clients stopped (`-Stop`) and branch backend stopped. The migrated test database was renamed aside
  to `app.db.2026-11-14-with-0009-probe*` and the pre-0009 copy restored (hashes equal to the copy). No backup was
  taken on the test stack (`backup-state.json` unchanged). The definitive backend
  (`backend\target\debug\backend.exe --config backend\config.local.toml`) was started hidden again: pid 37876,
  `listening on 127.0.0.1:3100`, `/api/setup` 200.

`ParticipantPermissionsChanged` passes the **previous** permissions as its first argument. The new ones are read from
the participant afterwards. Below, "→" gives the new `canPublishSources` / `canSubscribe` as read from the participant
objects (numeric proto ids). The event JSON prints them as names.

### a. Server mute mid-call (mic only)
- A, 24.5 s: `ParticipantPermissionsChanged` (previous
  `"canPublishSources":["MICROPHONE","SCREEN_SHARE","SCREEN_SHARE_AUDIO"]`), new
  `"canPublishSources":["SCREEN_SHARE"]`. `localParticipant.permissions.canPublishSources` = `[3]`, `canPublish=true`,
  `canSubscribe=true`. **This confirms the ids 2/3/4**: the backend's `[3]` is exactly the screen share video.
- A, 24.5 s: `LocalTrackUnpublished {"source":"microphone","sid":"TR_AMpTXKWSrZbbqx"}`. LiveKit unpublished the mic
  server side, and `localParticipant.trackPublications` no longer lists it (`isMicrophoneEnabled=false`). The app's
  `LocalAudioTrack` (label `MediaStreamAudioDestinationNode`) stays `readyState: live`, `enabled: true`.
- Admin, 24.6 s: `TrackUnsubscribed` → `TrackSubscriptionStatusChanged … desired` → `TrackUnpublished
  {"source":"microphone","sid":"TR_AMpTXKWSrZbbqx"}` for participant 2. A's remote permissions show
  `canPublishSources=[3]`. A's mic publication is **gone, not muted**: nothing of A's audio reaches the admin.
- A's unmodified UI does not notice: the dock still shows "Microfone" `aria-pressed=true`. Toggling it off and on only
  logs `call sound (dry run): mute` / `unmute`. There is no publish attempt and no error.

### b. Server mute while sharing with audio
- Headless Edge's fake screen does give a share-audio track (`screen_share_audio`, label `Fake audio`). A shared at
  30 fps / AV1 with "Incluir áudio", and the admin watched ("Assistir": `share: subscribe 2 video=true audio=true`).
- Mute, A at 182.8 s: `LocalTrackUnpublished screen_share_audio TR_AsTCS8cDNi2ZcS`, then `LocalTrackUnpublished
  microphone TR_AMdqqWLG7wXMqq`. Both local tracks stay `live`.
- Admin, 182.8 s: `TrackUnsubscribed` / `TrackUnpublished` for `screen_share_audio` and for `microphone`. The app logs
  `share: subscribe 2 video=true audio=false`.
- **Video unaffected**: `screen_share TR_VSM5B2vjj2fVsv` stays published and subscribed on the admin (bytes growing,
  `<video>` 1920x1080 playing). A's dock shows "Compartilhando".
- Lifting the mute brings back neither the share audio nor the mic.

### c. Server deafen mid-call
- A, 210.5 s: `ParticipantPermissionsChanged`, new `canSubscribe=false`, `canPublishSources=["SCREEN_SHARE"]` (the
  backend's deafen also mutes). `LocalTrackUnpublished microphone TR_AMrYxjvyoTMuyA`, so A's mic stops reaching the
  admin (admin: `TrackUnsubscribed` + `TrackUnpublished` microphone).
- A, 210.8 s: `TrackUnsubscribed {"track":"microphone","sid":"TR_AM9dovGCpyWiRZ"} | participant 1`, then
  `TrackSubscriptionStatusChanged … desired`. The publication stays listed with `subscribed=false status=desired
  permission=allowed`.
- A's own share video kept publishing, and the admin kept receiving it.
- The admin started a share with audio, and A pressed the unmodified "Assistir": the app logs `share: subscribe 1
  video=true audio=true`, and LiveKit gives `TrackSubscriptionStatusChanged … desired` for `screen_share` and
  `screen_share_audio`, and **nothing more**. There is no `TrackSubscribed`, no `TrackSubscriptionFailed` and no error.
  A's watched pane stays black (`<video>` 0x0, paused) under "Admin Ágata ao vivo".
- The admin's app still counted A as a viewer: `call sound (dry run): viewerJoin`, eye "1". The app sends `watching`
  from its list, not from the subscription.

### d. Lifting the blocks
- Unmute (81.5 s): only `ParticipantPermissionsChanged` (new sources `[2,3,4]`). **No mic comes back**: A has no mic
  publication until something publishes it again. The unmodified app never does.
- Publishing again, tested from the page with the app's own track (found by `queryObjects` on `LocalAudioTrack`):
  - while muted: `localParticipant.publishTrack(track, { source: Microphone })` rejects after 1 ms with
    `PublishTrackError: failed to publish track, insufficient permissions` (client-side check of the permissions);
  - after the unmute: the same call resolves in 50 ms with a new sid `TR_AMdqqWLG7wXMqq` (`LocalTrackPublished` on A).
    The admin gets `TrackPublished` → `TrackSubscribed` → `subscribed`, and its inbound packets grow.
- Undeafen (268.1 s): `ParticipantPermissionsChanged` (new `canSubscribe=true`, sources `[2,3,4]`). Within the same
  100 ms, **LiveKit resubscribed by itself** every publication left `desired`: `TrackSubscribed` microphone, then
  `screen_share_audio`, then `screen_share` of participant 1. The app attached them (3 `<audio>`/`<video>` elements
  playing; the black pane now shows 1920x1080). The mic did **not** come back (`isMicrophoneEnabled=false`).

### e. Join while blocked
- A server-muted, then "Sair da chamada" and "Entrar em E2E voice" (unmodified app). The client connects (`connected to
  Livekit Server … version: 1.13.11, protocol: 18`), then:
  `warn insufficient permissions to publish {"source":"microphone",…}` → `info disconnect from room` → `warn could not
  createOffer with closed peer connection` → `connected -> disconnected`. The app shows **"Não foi possível entrar na
  chamada. Tente de novo."** on the home screen. **Confirmed: the unmodified app's join fails.**
- Server-deafened only (`{"server_muted":false,"server_deafened":true}`): same sequence and the same text (deafen
  includes the mic block).
- The admin's page got no `ParticipantConnected`/`Disconnected` and no join sound for either failed join.
- With both flags cleared, the same app joined normally and published the mic (`TR_AMVhkrKGzDowB7`).

### f. Backend logs
Eleven lines, one per call, e.g. `voice moderation: user 2 server_muted=true server_deafened=false by 1`. There was no
`set permission … failed` line and no other warning. The real `update_participant` call works with the ids 2/3/4.

### Decision (Step 5)
LiveKit 1.13.11 itself unpublishes a track whose source leaves `canPublishSources` (mic and share audio). A
`mute_published_track` call is therefore **not needed**. No backend code was changed.

### What Task 8 must do
1. **Never publish the mic while blocked.** On join with `server_muted` or `server_deafened` set, skip the mic publish.
   Otherwise the join fails (`insufficient permissions to publish`, "Não foi possível entrar na chamada"). Keep the
   capture and processing chain alive so the published track exists for later.
2. **Republish the mic itself when the block is lifted; LiveKit does not restore it.**
   - The trigger for every media action is LiveKit's `ParticipantPermissionsChanged` on the local participant. The
     `User` flags from `user_updated` are for the UI only.
   - The app waits for that event, with `canPublishSources` containing 2 again, before it calls
     `publishTrack(sameTrack, { source: Microphone })`. A publish sent before the permission arrives is refused at once
     (`PublishTrackError: … insufficient permissions`). After the permission it works and gives a new sid.
   - The app's track stays `live` through the server-side unpublish.
   - The republish keeps the person's own mute choice: the track's enabled state / `mute()` is applied as in a join.
     The probe did not record whether a republished track keeps its enabled state, so Task 8 must set it explicitly.
3. **Share audio stays off after an unmute until the next share.** LiveKit drops it on mute while the video goes on;
   the app does not unpublish it, but it updates its own state so it does not think it is still sending share audio.
   A running share does not get its audio back.
4. **Two sources of state.** The UI's server marks (mic and audio shown as blocked) come from the `User` flags
   (`server_muted`, `server_deafened`) via `user_updated` / `hello_ok.users`. The media state comes from the local
   participant's permissions. The unmodified app keeps showing "Microfone" on and "Áudio" on while blocked.
5. **Deafen:**
   - Existing subscriptions end (`TrackUnsubscribed`, status `desired`).
   - While server-deafened, the app stops watching every share: its watch list is emptied, so the `watching` messages
     go out empty and the sharer's viewer count no longer includes the person. Without this the count does include
     them (observation c).
   - "Assistir" is disabled with the tooltip "Áudio desativado no servidor".
   - After an undeafen the app does **not** re-watch shares on its own: the person clicks "Assistir" again. LiveKit's
     automatic resubscribe covers every subscription still `desired`, shares included (observation d: the mic,
     `screen_share_audio` and `screen_share` came back). That is why the app unsubscribes watched shares explicitly
     when it empties the watch list. (Wording corrected in Task 12.)
6. A failed join because of a block produced no LiveKit participant events on the other client. Whether the backend's
   presence (webhooks) briefly showed A was not checked.
7. **Untested:** observation (e) used the unmodified app. A listen-only join with `canSubscribe=false` (new app,
   deafened person) was not exercised; Task 12's headless check must cover it.

## What was built (branch `feature/person-menu`, base `a4e789c`)

| Task | What | Commits |
|---|---|---|
| 1 | Migration `0009` (`users.server_muted`, `users.server_deafened`), the `User` flags (ts-rs) | `ad4c4ec` |
| 2 | `VoicePermission` in voice tokens (`can_publish_sources` without mic and share audio, `can_subscribe`); `set_permission` on the media server (`update_participant`) | `ce08977` |
| 3 | `POST /api/users/{id}/voice-moderation`, `can_moderate`, `user_updated` to everyone | `a97ee4e` |
| 4 | Permission re-applied on `participant_joined` and in the reconcile; the reconcile leaves permissions alone when the flags read fails | `c110a90`, `0c77df8` |
| 5 | `voice-move` (asks the person's app, `voice_move` message, 10 s fallback removal) and `voice-disconnect` | `b043b9b` |
| 6 | LiveKit probe on the test stack (above); docs only | `84a989a`, `1000ec6` |
| 7 | App models: server block, local mute (`srv:<origin>:voice-mutes.v1`), status marks | `24f1a78` |
| 8 | The call follows its LiveKit permission: listen-only join, mic republish with the own mute choice, share audio dropped, deafen empties the watch list | `8833d3b`, `e671c03` |
| 9 | Locks (`aria-disabled` + tooltip) on the me-bar, dock and call band; red server marks; share dialog audio lock; "Assistir" lock | `a32a102`, `8e39788` |
| 10 | `PersonMenu`, profile card, "Mencionar"; opener re-found by `[data-person]`; native context menu kept away | `79d0cbc`, `a0b13d6` |
| 11 | Drag and drop onto another voice room; the app obeys `voice_move` | `881fcce` |
| 12 | Checks and this record | `e2b43e6` |
| Final review | One fix wave for the whole-branch review and the headless findings (see "Final review") | `7e884d6`, `d304c9a`, `8667328`, and the docs commit |

## Checks (Task 12, 2026-11-14)

### Step 1 — full checks (run on the branch head `881fcce`, Task 11's commit; the branch base is `a4e789c`)
- Backend, `cargo test` (agent target dir): 26 test binaries, every one `test result: ok`; **484 passed, 0 failed,
  0 ignored** (largest binary: `test result: ok. 34 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out`).
- `cargo clippy --all-targets -- -D warnings`: `Finished \`dev\` profile [unoptimized + debuginfo] target(s)`, no warning.
- `cargo fmt --check`: no output, exit 0.
- App, `npm run check` (`tsc --noEmit && vitest run`): `Test Files  105 passed (105)`, `Tests  1589 passed (1589)`.
- `npm run build`: `✓ 152 modules transformed.`, `✓ built in 1.06s` (only the existing "chunks larger than 500 kB"
  notice).
- `node design/tools/contrast.mjs --css app/src/theme/tokens.css`: 47 `ok` rows, no failed row, exit 0.

### Step 2 — headless checks on the test stack
Setup, as the probe did:
- Before switching: no `patio.exe`; the only established connection to 7880 was the backend's own, none on 3100 or
  8443. So no call was in progress.
- Only the definitive backend was stopped (04:44:05). With no backend running, the test database (`app.db`, `-wal`,
  `-shm`) was copied to `app.db.2026-11-14-before-0009-t12*`. The branch backend (`881fcce`, agent target dir) was
  started hidden on the main checkout's `backend\config.e2e.local.toml`, with logs in
  `%TEMP%\nightjar-stack-logs\backend-t12-20261114-044406.*.log`.
- Clients: `app/scripts/ui-shots.ps1 -Start -Clients 2`, first at 1280x800, then again at 960x600. A (CDP 9231) is
  e2e-admin, the moderator. B (CDP 9232) is e2e-member. Both logged in by REST login + `session.v1`.
- Only page-level CDP was used: element `click()`, `Runtime.evaluate`, and synthetic `MouseEvent` / `KeyboardEvent` /
  `DragEvent` dispatched from page JS. No `Input.*`, no OS input, nothing that took the focus. No Edge profile showed a
  signed-in account.
- LiveKit state was read the probe's way: the page's `livekit-client` module plus `Runtime.queryObjects` on
  `Room.prototype`.
- The test database already had three voice rooms ("E2E voice", "TESTE", "E2E voice 2") and text channels, so nothing
  was created.
- Screenshots are in the session scratchpad (`shots-person-menu\`), named below; they are not in the repo.

| Item | Result | Evidence |
|---|---|---|
| a. Menu: openers, contents, placement | PASS | See a. below. |
| b. Server mute | PASS | See b. |
| c. Server deafen | PASS | See c. |
| d. Listen-only joins | PASS | See d. |
| e. Share dialog while muted | PASS (Finding 2, visual) | See e. |
| f. Move (menu, drag and drop) | PASS (drop cue weak, known) | See f. |
| g. Disconnect | PASS | See g. |
| h. Local mute and sliders | PASS | See h. |
| i. Profile card, "Mencionar" | PASS | See i. |
| j. Menu robustness | PASS (Finding 1) | See j. |
| k. Backend log | PASS | See k. |

**a.**
- Opened by `click()` from the channel list, a perch tile and the people column, and by a synthetic ContextMenu
  keydown on a focused row.
- Admin on the member: name, "Perfil", "Volume da voz", "Silenciar para mim", "Mover para ›", both server boxes
  (`danger`) and "Desconectar da chamada" (`danger`). "Mencionar" is absent: no chat on screen. "Mover para"
  expanded lists "TESTE" and "E2E voice 2", the current room left out (`a1`–`a4`).
- My own menu: as admin, name + "Perfil" + the two server boxes (`a5`); as member, name + "Perfil" only (`a6`).
- Member on the admin: group 1 + volume + "Silenciar para mim", no moderation (`a7`).
- Placement, `getBoundingClientRect` inside the viewport in every case:
  - 1280x800 from all three lists;
  - a right-click at y=790 (bottom), also with "Mover para" expanded: `[200,306,460,790]` (`a8`);
  - 960x600 from all three lists, plus the key path;
  - a right-click at (900,592) in the people column: `[692,348,952,592]` (`a10`);
  - a bottom right-click with "Mover para" expanded: `[250,108,510,592]` (`a11`).
- A menu taller than the room above and below its opener is clamped and covers the opener (`a2`, `a3`). That is
  acceptable.
- Escape returned the focus to the opener row (`people-row data-person="2"`).

**b.**
- Admin's box → `voice moderation: user 2 server_muted=true …`.
- Member: `ParticipantPermissionsChanged` (new sources `[SCREEN_SHARE]`) and `LocalTrackUnpublished microphone`.
- Admin: `TrackUnpublished microphone` for participant 2, and no mic publication is listed. The mic is gone.
- Red `micOff` (`rgb(240,73,92)` = `--danger`) labelled "Silenciado no servidor", on both clients: channel list,
  perch badge (tile text "Silenciado no servidor") and people column (`b1`, `b2`).
- Member's me-bar and dock mic buttons: `aria-disabled="true"`, `title="Silenciado no servidor"`, no `disabled`
  attribute. The call band's mic (chat on screen) is the same (`b3`). The locked look is the muted look plus the
  tooltip, with no extra dimming (Task 9 known item).
- A `click()` on the locked dock mic changed nothing (no LiveKit event).
- Unchecked, member not self-muted: `LocalTrackPublished microphone` (new sid) `muted=false`. The admin got
  `TrackSubscribed`, and inbound packets grew. Audible.
- Unchecked, member self-muted before the block: `LocalTrackPublished`, then `TrackMuted` about 100 ms later. The track
  is disabled before the publish (`room.ts` `republishMic`), so only silence went out (24 packets, 1.7 KB). The member
  stays muted, with the own "microfone desligado" mark (at `881fcce` that mark was still `--danger`; it is grey only
  after the final fix wave, see "Final review", I2).
- The admin's box followed the server state each time (checked, then unchecked).

**c.**
- Setup: the admin shared a screen with audio, and the member watched it (`<video>` 1920x1080 playing; the admin's
  eye showed "Assistindo: Membro …").
- The admin checked "Desativar áudio no servidor":
  - the member got `canSubscribe=false`, sources `[SCREEN_SHARE]`, and its mic was unpublished;
  - the watched `screen_share` and `screen_share_audio` went to `unsubscribed`, and no `<video>` was left;
  - the admin's viewers element disappeared: the count no longer includes the member;
  - the member's audio buttons (me-bar, dock): `aria-disabled`, "Áudio desativado no servidor". Its mic buttons:
    "Silenciado no servidor";
  - "Assistir": `disabled`, `title="Áudio desativado no servidor"` (`c2`);
  - the red headphones-off mark and the label "Áudio desativado no servidor" on both clients (`c2`, `c3`). A server
    deafen shows one mark, which stands for the muted mic too (`statusMarks`).
- The admin's menu: "Silenciar no servidor" `[x disabled]`, shown dimmed; "Desativar áudio no servidor" `[x]` (`c1`).
- Unchecked:
  - the member's mic was republished;
  - the share stayed `unsubscribed`, with no `<video>` and no viewer: the member is **not** watching again by itself;
  - "Assistir" was enabled. A `click()` made the video play again, and the admin's eye showed the member again.
- At 960x600 the locked dock buttons are icon-only (`c4`).

**d.**
- Server-muted member: "Sair", then joins "E2E voice" again. Status "Conectado", no error banner, no warning in the
  console. `canPublishSources=[3]`, no local mic publication, and the admin's mic `subscribed` with packets coming in
  (`d1`).
- Server-deafened only (`{"server_muted":false,"server_deafened":true}`): the join succeeds. "Conectado",
  `canSubscribe=false`, the admin's mic `desired`, no error (`d2`).
- Lifting the deafen republished the mic.

**e.**
- The server-muted member opened the share dialog. "Incluir áudio" was unchecked and `disabled`, with
  `title="Silenciado no servidor"` on its label (`e1`).
- The share started video-only: the admin saw the member with `screen_share` only. The admin's "Assistir" played it,
  1920x1080 (`e2`).
- After the unmute, "Trocar o que compartilho" with audio published `screen_share_audio` again.
- Finding 2 is about how the disabled option looks.

**f.**
- Menu: "Mover para" → "E2E voice 2". The member's client was in "E2E voice 2" within about 2 s ("Conectado", head
  "E2E voice 2"), and the admin's list showed it there. Its running share ended, as a manual switch does (`f1`, `f2`).
- Drag and drop on the admin's client, with synthetic `DragEvent`s sharing one `DataTransfer`:
  - `dragstart` on the member's row set `application/x-nightjar-person`;
  - `dragover` on "E2E voice" (another room) gave its block `drop-target` (`f3`);
  - "TESTE" got it too when hovered;
  - the member's own room and the text channel `geral` never got it;
  - `drop`, then `dragend`, moved the member back to "E2E voice" within 1 s, with no `drop-target` left.
- Rows: on the member's client no row has `draggable`; on the admin's client the member's row is `draggable="true"`
  and the admin's own row is not.
- `dragover` reports `defaultPrevented` everywhere because of the app's window-level file-drop guard, so the class was
  the measure.
- The `drop-target` background is `--hover`, the same as the current room's background, so it is a weak cue (`f3`,
  Task 11 known item).
- No `voice move fallback` line.

**g.**
- "Desconectar da chamada": the member's client left the call and shows "Você foi removido da chamada." (`g1`).
- 15 s later it was still out of the call (no room `here`), and the admin's list showed nobody else in the room.

**h.**
- "Silenciar para mim": the admin's `RemoteParticipant.getVolume(Microphone)` went from 1.5 to 0. The share audio
  stayed at 0.4. The stored voice volume `{"2":150}` was kept, and `voice-mutes.v1=[2]` was stored.
- The grey mark "Silenciado para mim" (`rgb(138,142,171)`) showed in the channel list and the perch, only on the
  admin's client (`h2`).
- Unchecking brought the volume back to 1.5.
- The voice slider set to 150 and the share slider set to 40 were both still there when the menu was opened again.
- With the member's share (with audio) watched, the menu's "Volume da transmissão" set to 40 moved the player's
  "Som da tela" slider to 40 (`h1`).

**i.**
- "Perfil" opens a card with the large photo, "Membro Mariana Albuquerque", `@e2e-member` and "Disponível" with the
  online dot. The focus is on its X (`i1`).
- Escape and the X both close it, and the focus returns to the opener row.
- "Mencionar" with the text chat `geral` on screen inserts `@e2e-member ` into its composer (caret 12) and focuses it
  (`i2`). It is absent with no chat on screen (a.).

**j.**
- Admin's menu open on the member from the people column, while the member was in a call. The member's page was
  navigated to `about:blank`, which closed its WebSocket and left the call.
- The member moved to Offline, and the menu stayed open at the new row (`aria-expanded="true"` on the Offline row).
  The moderation group went away, because the member is no longer in a room and has no flags (`j1`).
- Escape returned the focus to `people-row is-offline data-person="2"`.
- A synthetic `contextmenu` on the focused "Perfil" and on a focused checkbox inside the popover:
  `defaultPrevented === true`.
- A synthetic right-click (`contextmenu`, button 2) on e2e-third while a menu was open opened e2e-third's menu, and
  only one popover was present (`j2`).
- Out of a call: with no flags, the menu has no moderation group. With `server_muted` set, it shows only the two
  server boxes (`j0`), as the visibility rule says. Unchecking the box closes that group (Finding 1).

**k.**
- The branch backend's log has one `voice moderation: user 2 server_muted=… server_deafened=… by 1` line per action
  (20 lines), plus `voice move: user 2 to channel 3 by 1`, `voice move: user 2 to channel 1 by 1` and
  `voice disconnect: user 2 by 1`.
- No `set permission … failed`, no `voice move fallback`, no warning; the err log is empty.

Teardown:
- Both headless clients and vite were stopped (`-Stop`), and the branch backend was stopped (04:54:32).
- No backup was taken on the test stack (`backup-state.json` unchanged).
- The migrated test database was renamed aside to `app.db.2026-11-14-with-0009-t12*`. The pre-0009 copy was restored,
  with hashes equal to the copy.
- The definitive backend (`backend\target\debug\backend.exe --config backend\config.local.toml`) was started hidden
  again, and `/api/setup` answered 200.
- LiveKit and `tailscale serve` were not touched.

## Findings
1. **Focus falls to `<body>` when the box you used removes its own group** (minor, a11y).
   - Case: an out-of-call person whose only server flag is unchecked from their menu. The moderation group disappears
     while the menu stays open, and `document.activeElement` becomes `BODY`.
   - Escape still closes the menu, but the Tab trap no longer holds the focus inside it.
   - Seen with `server_muted` on e2e-member out of a call (j.).
   - Spec: placement and keyboard details are the builder's. The focus should stay in the popover (for example on the
     first control).
2. **The share dialog's disabled "Incluir áudio" has no visible disabled look** (minor, visual).
   - While server-muted the box is unchecked and `disabled`. The reason ("Silenciado no servidor") is only in its
     `title`.
   - The box and its label look the same as an enabled, unchecked option, and the orange whole-screen audio warning
     ("Tela inteira manda todo o som do PC…") still shows (`e1`).
   - Spec: "off and disabled with the tooltip": met in substance, but the reason is invisible without hovering.

No other behaviour departed from the spec.

Observation (not a finding): when a self-muted person's block is lifted, the republished mic shows as unmuted on the
others for about 100 ms (`TrackPublished muted=false`, then `TrackMuted`). The track is disabled before the publish,
so only silence goes out.

## Decisions taken during execution
Every `Ruling` line of the ledger, in order, with what it costs if it is wrong.
1. T7 also updates the existing `statusMarks` callers (Sidebar, Perch/Stage tiles) to the new `{ name, server }` shape
   so tsc stays green; the red styling stays in T9. Cost if wrong: a few lines moved between T7 and T9.
2. Backend cargo uses the agent target dir instead of the main checkout's target (the running definitive
   `backend.exe` locks it, os error 5). Cost if wrong: a cold rebuild if the dir is cleared.
3. T4 (Important, plan-mandated): on a flags-read error the reconcile skips the permission correction (an `Option`
   map) instead of restoring FULL to every blocked participant. Reason: the spec's anti-goal, "a server-muted person
   able to talk by any route". Cost if wrong: one reconcile without correction.
4. The commit trailer from Task 6 on is `Co-Authored-By: Claude Fable 5.2` (the session model changed). Cost if wrong:
   trailer text only.
5. T6/T12 stack switch:
   - The precedent is the call-row/presence results: LiveKit untouched, only the backend swapped and started hidden,
     after checking that nobody is in a call.
   - The branch backend runs with the main checkout's `config.e2e.local.toml`.
   - The test database is copied before and put back after; the migrated copy is kept aside.

   Cost if wrong: one extra copy and rename.
6. T6 concerns: the deafened black pane and viewer count are already covered by the spec. Share audio is not
   restored after an unmute (spec). Presence during a failed blocked join is left to the final review. Cost if wrong:
   that last point is checked later.
7. T6 is docs-only and T7 touches only app files, so they ran in parallel; T8 waited for the T6 review. Cost if wrong:
   not stated in the ledger.
8. T6 list, binding T8:
   - The trigger for media actions is LiveKit's local `ParticipantPermissionsChanged`; the `User` flags are for the UI
     only.
   - The mic republish waits for that event and keeps the person's own mute choice.
   - No re-watch after an undeafen.
   - Share audio stays off until the next share.

   Cost if wrong: one extra click for the person.
9. T8:
   - Blocked share audio → `ShareResult` `"live"` (video-only); `"audio-missing"` stays for a capture without audio.
     Cost if wrong: a one-line result change.
   - A failed `mute()` after a republish → the mic is unpublished again (silent, shown muted). Cost if wrong: not
     stated in the ledger.
10. T9: no "Áudio desativado no servidor" notice pane in the share's place. The spec as amended (the app stops
    watching; "Assistir" is disabled) wins over the plan's Step 3. Cost if wrong: one small pane to add.
11. T10/T11 tests:
    - There is no jsdom or Testing Library, and a new dependency needs the user's ok. So the interaction tests are
      written as pure functions, static markup, and direct calls of the handlers.
    - Cost if wrong: weaker interaction coverage, compensated by T12's headless clicks.
12. T10 was dispatched while the T9 re-review ran. The T9 fix was a proven test-only commit. Cost if wrong: a
    sequenced follow-up.
13. T12 records findings and fixes no product code; one fix wave follows with the final review. Cost if wrong: a
    finding waits one step longer.
14. T12 headless checks stay page-only CDP; the native WebView2 context menu and a real mouse drag go to the user's M1.
    Cost if wrong: two behaviours confirmed later.

## Final review (2026-11-14)
One fix wave took the whole-branch review's findings and the two headless findings above. Commits: `7e884d6` (backend),
`d304c9a` (app: engine and models), `8667328` (app: UI), then the docs commit. Details, the failing tests first and the
full checks: `.superpowers/sdd/2026-11-14-plan-person-menu/final-fix-report.md` (git-ignored working notes).

What was done:
- **I1** (move fallback kicked a person who obeyed): the timer keeps the participant sid of each old room at request
  time and removes only that same session (`Presence::sid_of`). Tests: moved A→B→A within the timeout, and a second
  move A→C obeyed, remove nobody; a person who never moved is still removed.
- **T5 test:** a member calling `voice-move` gets `403 {"code":"forbidden"}`.
- **M2** (reconcile stale flags): before correcting a permission the reconcile re-reads that user's flags; a failed
  read skips the correction. Test: a mute made while `list_participants` is paused is not undone.
- **M4b:** `livekit.move_timeout_ms` is in `backend/README.md`.
- **I3** (new app, older server): `serverBlock` coerces missing flags to `false`, so the tray and the audio path never
  get `undefined`. The older-server reducer fixture lost the new fields again.
- **M1** (audio labelled as screen share): remote audio is attached only from a Microphone or ScreenShareAudio
  publication.
- **T7 test:** "a lifted deafen keeps the mic lock while the mute stays" has its own input (own-muted, mic block).
- **M3** (`voice_move` for an unknown channel): `moveAction` follows only into a voice channel the app knows.
- **I2** (server marks not distinct): own marks beside names are grey (`--muted`), server marks `--danger` with the
  class `server` in the channel list, the people column and the perch badge (titled with the server label).
- **F1** (focus lost in the open menu): the popover root has `tabindex="-1"`; after a render that left the focus on
  the body, it goes back to the first control (or the root). The two server boxes stay while the menu that showed them
  is open; "Mover para" and "Desconectar da chamada" still need the person in voice.
- **F2** (disabled "Incluir áudio" looked enabled): a visible hint "Silenciado no servidor: a transmissão vai sem som."
  (provisional wording) tied with `aria-describedby`, the row dimmed (`.check-row:has(input:disabled)`), and no
  whole-screen warning while blocked.

Rulings of the final review, with what each costs if it is wrong:
- I2: follow the spec ("a server mark replaces the matching own (grey) mark"); this changes the own-mark colour (red
  → grey), for the user's M1. Cost if wrong: a one-line CSS revert plus another cue for the server mark.
- F1: fix the focus and keep the server boxes while the menu is open. Cost if wrong: remove the input.
- F2: a visible hint, a dimmed row, no whole-screen warning while blocked; wording provisional. Cost if wrong: a copy
  change.
- M1, M2, M3 folded into the wave. Cost if wrong: a small extra diff.

### Known items after the final review
- The presence blip of a blocked 0.2.2 join (not checked).
- The sub-second window when a modified app rejoins with a pre-mute token (closed by the webhook re-apply).
- Every person row is its own Tab stop.
- The whole-screen warning also shows when the user unchecks audio themselves (pre-existing).

## Known items (deferred minors from the reviews)
- **T1:** the migration test reads a post-migration row; the login path is not asserted.
- **T2:** `permission_from_sources` reads only the mic; it relies on the mic + share-audio invariant.
- **T3:** a race between concurrent `apply_permission` calls, and a no-op that skips re-applying. Both heal at the
  next join or reconcile.
- **T4:**
  - flags are read before `list_participants` awaits (a stale-map race that heals itself; fixed in the final review, M2);
  - a duplicated "log failed set_permission" pattern.
- **T5:**
  - `voice-disconnect` returns `409` (not `404`) for an unknown or disabled id;
  - two moves in a row to different rooms: the first timer may remove the person while the second move is pending
    (fixed in the final review, I1: a person who obeyed the second move is not removed);
  - untested: a disabled target on move and a failed remove that still returns `204` (a non-admin `voice-move` is
    tested since the final review);
  - 0.2.2's harmlessness for `voice_move` rests on its reducer's default case.
- **T6:** the probe's wording slip (item 5) is corrected above.
- **T7:**
  - the moderation test "a lifted deafen keeps the mic lock" reused the first test's input (fixed in the final review);
  - the `statusMarks` text drops "audio off" for a server mute + own deafen;
  - no `statusMarks` test with both server flags;
  - long fixture lines.
- **T8:**
  - my own speaking ring lit while server-muted (carried into T9);
  - (a) an unmute while the republish's `mute()` is in flight, if that `mute()` rejects: shown unmuted, mic
    unpublished until the next toggle;
  - (b) a block and an unblock both during the share-audio publish leave `audio:true` with the publication dropped;
  - (c) a stale `micTrack` after a late server-side unpublish with no further permission event;
  - (d) `logCaptured` may log "+ audio" for a video-only share;
  - (e) the publish-refused paths assume the permission update reaches the client before the rejection.
- **T9:**
  - `blockRef.current` is assigned during render;
  - `.btn[aria-disabled="true"]` has no visual dimming (seen in b.: the lock reads as the muted look plus a tooltip);
  - no click-through test of the Shell wiring (covered here);
  - `ChatBand.test.tsx` `not.toContain("disabled")` is a loose check.
- **T10:**
  - an action error uses the Stage banner, which is invisible on the admin page;
  - `Shell.tsx` is at about 1244 lines;
  - "Mencionar" on my own menu inserts my own `@login`;
  - perch tiles have no tooltip;
  - the open menu follows a person who moves to another room in the channel list;
  - `closePerson`'s focus restore can briefly focus the old opener;
  - m1/m3/m5 have no unit tests (partly covered here: the perch re-row, disabling the person and leaving the call
    closing the menu were not exercised).
- **T11:**
  - stale drag state if the dragged row unmounts mid-drag;
  - the `dragstart` test does not assert `setData`;
  - `onDragLeave`, a failed drop, and "drag start closes the menu" are untested;
  - `.drop-target` uses `--hover`, a weak cue (seen in f.);
  - a redundant inline `dropTarget` call (`Sidebar.tsx:394`);
  - a real WebView2 drag of a `<button>` was not run.

## Not checked here / for the manual test (M1)
- The native WebView2 context menu on the real context-menu key and on Shift+F10 (only synthetic events here).
- A real mouse drag of a person row in the Tauri app (WebView2, `"dragDropEnabled": false`).
- A perch re-row with 5+ people while a perch menu is open.
- The 0.2.2 app against the new server: a blocked person can't join (accepted), and `voice_move` is ignored.
- The menu closing when the person is disabled (not exercised here).
- Push-to-talk and the tray while server-muted.
- A real voice reaching the other PC after an unmute (headless used the fake mic).

## Release items
- (a) A server-muted or server-deafened person on app 0.2.2 can't join a call (accepted in the spec). Lift the blocks,
  or have everyone update, before using them.
- (b) The backend deploy applies migration `0009`: take a `--backup-now` with the new binary (or the manual
  `app.db.<date>-before-0009` copy) first.
- (c) Server first, then the app release (`deploy/release.ps1`, by the user).
- (d) A person on app 0.2.2 who is moved by an admin is removed from the call after the 10 s fallback: their app
  ignores `voice_move`.
- (e) A person on 0.2.2 who is server-muted and then unmuted mid-call stays silent until they rejoin: their app does not
  republish the mic.
- (f) Rollback: the old backend binary does not start on a database that has migration `0009`. The backup before the
  deploy is mandatory, and a rollback means restoring it.

## Merge and server deploy (2026-11-14, user ok)
- Merged into `main` (`93a95b8`, `--no-ff`; status in `CLAUDE.md` `7e829ce`). On the merged tree: `cargo test` 489 passed,
  0 failed; `npm run check` 105 files, 1603 passed. Test build `Nightjar-Teste_0.2.2_7e829ce_x64-setup.exe` (2947086 bytes,
  SHA-256 `6DD9F4D9E7E84D51018F98B259F54C1C1946C5C4263CC1BB066438AEDDCDB47B`, Defender clean).
- Nobody was in a call (only the backend's own connection to LiveKit on 7880). Only the backend was restarted; LiveKit
  (pid 29040) kept running.
- Backups: `--backup-now` with the old binary beside the running server (`backup done: db app-20261114T195950Z.db
  (106496 bytes), 2 new uploads, pruned 0 db copies and 0 uploads`), then, after the stop, the manual copy
  `backend\data\main\app.db.2026-11-14-before-0009` (plus `-wal`, `-shm`; same SHA-256 as `app.db`, `6919DB2D...9F34F69`).
- Debug build of `7e829ce` into `backend\target`, started hidden with `backend\config.local.toml` (logs in
  `%TEMP%\nightjar-stack-logs\backend-20261114-170047.*`; a first start with an absolute config path split on the space in the
  profile path and exited before opening the database).
- Checks: `/health` 200 locally and on the tailnet; `/api/setup` 200; `_sqlx_migrations` 1 to 9 all successful
  (`(9, 'voice moderation', 1)`); `users` has `server_muted` and `server_deafened`, all 0 for the 3 users. No backup line at
  the start (the `--backup-now` copy was a minute old).

## Re-check after the final fix wave (2026-11-14)

Commit checked: `fa01f45` (the worktree head; backend built from it in the agent target dir).

Setup, as in Task 12:
- Before switching: no `patio.exe`; the only established connection to 7880 was the backend's own, none on 3100 or 8443.
  So no call was in progress.
- 05:32:17: only the definitive backend was stopped. The test database (`app.db`, `-wal`, `-shm`) was copied to
  `app.db.2026-11-14-before-0009-recheck*`. The branch backend ran hidden on the main checkout's
  `backend\config.e2e.local.toml` (logs `%TEMP%\nightjar-stack-logs\backend-recheck-20261114-053217.*.log`).
- Clients: `ui-shots.ps1 -Start -Clients 2` at 1280x800. A (CDP 9231) = e2e-admin, B (CDP 9232) = e2e-member, both
  logged in by REST login + `session.v1`.
- Only page-level CDP (`Runtime.*`, element `click()`/`focus()`, synthetic `KeyboardEvent`s from page JS). No `Input.*`,
  no OS input, no window. No Edge profile showed a signed-in account.
- Screenshots are in the session scratchpad, `shots-person-menu\recheck\`, named below.
- Resolved tokens on both clients: `--muted` = `rgb(173, 176, 198)`, `--danger` = `rgb(240, 73, 92)`, `--faint` =
  `rgb(138, 142, 171)`.

| Item | Result |
|---|---|
| R1. Grey own marks, red server marks | PASS |
| R2. Menu focus | PASS |
| R3. Share dialog while server-muted | PASS |
| R4. Move A→B→A, no fallback | PASS |
| R5. Audio still attaches | PASS (Finding 1, pre-existing) |

**R1.**
- Member self-muted: on the admin's client the mark is `<span class="icon-off">` in the channel list, `color` =
  `--muted`, label "microfone desligado". The perch badge is `<span class="perch-badge">`, `--muted`, with no title
  (`r1a`).
- Member self-deafened: on the member's own client, grey `icon-off` marks "microfone desligado" and "áudio desligado"
  in the channel list, and a grey perch badge (`r1b`).
- Server mute: the mark is `icon-off server` / `perch-badge server`, `color` = `--danger`, label/`title` "Silenciado no
  servidor". This holds in the channel list, the perch and the people column, on both clients.
- Server deafen: the same three places on both clients, red, "Áudio desativado no servidor" (`r1d`).
- Side by side on the admin's client (admin self-muted, member server-muted): the admin's own marks are grey and the
  member's are red in the channel list and the perch. The people column shows the member's red mark (`r1c`).
- The people column shows only server marks: it never had an own mark (`PeoplePanel` passes `micMuted: false`). That
  is unchanged.
- An own deafen is seen as grey on the person's own client only. The admin's client showed only the grey mic mark for
  the member. This is unchanged from before the wave.
- "Silenciado para mim" (`perch-badge local`) stays `--faint`.
- Buttons: the fix wave's `shell.css` diff touches only the marks, the perch badge and `.check-row`. A plain
  self-mute still shows the dock's red-tinted "Microfone"/"Áudio" pills and the me-bar icons as before (`r1b`).
  Server-muted: me-bar and dock mic `aria-disabled="true"`, `title="Silenciado no servidor"`.

**R2.**
- Member out of a call and server-muted; the admin opened its menu from the people column. Items: "Perfil", volume,
  "[ ] Silenciar para mim", "[x] Silenciar no servidor", "[ ] Desativar áudio no servidor". There was no "Mover para"
  and no "Desconectar".
- The box got `focus()`, then `click()`:
  - the menu stayed, and both server boxes were still shown (unchecked) on the same node;
  - `document.activeElement` was the box itself, inside `.person-pop`;
  - `GET /api/users`: `server_muted:false` (`r2a`).
- A second `click()` checked it again. The focus stayed inside, and `GET /api/users` gave `server_muted:true`.
- Tab trap: from the last control, Tab went to "Perfil" and Shift+Tab back to the box (both inside).
- Escape closed the menu, and the focus returned to `people-row data-person="2"`.
- Flags cleared and the menu reopened, member out of a call: "Perfil", volume, "Silenciar para mim" only, with no
  moderation section (`r2b`).
- Member in a call, menu open with the focus on "Desconectar da chamada", then the member left the call:
  - "Mover para" and "Desconectar" vanished, and the two server boxes stayed (sticky);
  - the focus moved to a `pm-item` inside the popover, not `<body>` (`r2c`);
  - Escape returned the focus to the opener row.

**R3.**
- Member server-muted, share dialog opened:
  - "Incluir áudio" is `disabled`, unchecked, `aria-describedby="share-audio-blocked"`;
  - the `<p id="share-audio-blocked" class="hint">` reads "Silenciado no servidor: a transmissão vai sem som." and is
    visible;
  - the row (`label.check-row`) has `color` = `--faint` and `cursor: not-allowed`, with no `title`;
  - the whole-screen warning is absent (`r3a`).
- After the unmute, a newly opened dialog shows the box enabled, with no `aria-describedby`, no hint, `color` = `--text`
  and `cursor: pointer`. The `hint warn-text` "Tela inteira manda todo o som do PC…" is shown (`r3b`).

**R4.** Two runs from the admin's menu ("Mover para" → "E2E voice 2", then → "E2E voice"):
- Run 1: the member was in B ("Conectado") after 0.9 s, and was moved back 1.0 s after the first move. At 14 s it was
  in "E2E voice", connected, with no "Você foi removido da chamada.".
- Run 2: the member's LiveKit room `voice-3` was `connected` after 1.1 s. It stayed there 2 s, then was moved back; its
  `voice-1` room was `connected` again. At 15 s: in "E2E voice", connected, no removal text.
- Backend log: four `voice move:` lines (`user 2 to channel 3 by 1`, `… channel 1 by 1`, twice), no `voice move
  fallback:` line, and an empty err log.

**R5.**
- Member unblocked and unmuted. On the admin's page, the member's `microphone` publication is `subscribed=true`, and its
  track has one attached `<audio>`, which is in the document and not paused.
- The app plays through `webAudioMix`: the element is `muted`/`volume 0` by design, the `AudioContext` is `running`,
  and `getVolume(Microphone)` = 1.
- The admin shared with "Incluir áudio", and the member clicked "Assistir":
  - `screen_share`: subscribed, `<video>` 1920x1080 playing;
  - `screen_share_audio`: subscribed, one attached `<audio>` not paused (the headless fake screen has an audio track);
  - the admin's mic is still attached (`r5`).

### Findings (re-check)
1. **Each unsubscribe of a remote audio track leaves an empty `<audio>` in the hidden audio host** (minor; not from
   this wave).
   - At the end, the admin's page had 6 `<audio>` elements with no `srcObject`, paused, plus the live one. The member's
     page had 5.
   - One server-mute cycle of the member added exactly one more empty element on the admin's page, on the
     mute (empty 6 → 7), then 7 → 8 in total after the unmute republish.
   - A self-mute added none.
   - `TrackUnsubscribed` runs `for (const el of track.detach()) el.remove()`. The leftover elements have their
     `srcObject` cleared, which suggests LiveKit already detached them before the event, so `detach()` returns nothing
     to remove.
   - The handler predates this branch (`d655e55`). Moderation adds one more trigger (every server mute/deafen).
     Leaving a call is likely another.
   - Expected: no element is left per unsubscribe. The cost is small (empty elements, with no stream) but grows over a
     long session.

No other problem was seen.

Teardown:
- Clients and vite stopped (`-Stop`), and the branch backend stopped at 05:40:04.
- The migrated test database was renamed aside to `app.db.2026-11-14-with-0009-recheck*`. The pre-0009 copy was
  restored, with hashes equal to the copy. `backup-state.json` is unchanged.
- The definitive backend (`backend\target\debug\backend.exe --config backend\config.local.toml`) was started hidden
  again, and `/api/setup` answered 200.
- LiveKit and `tailscale serve` were not touched. The token scratch files were deleted.
