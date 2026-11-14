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
2. **Republish the mic itself when the block is lifted.** LiveKit does not restore it. Calling
   `publishTrack(sameTrack, { source: Microphone })` after `ParticipantPermissionsChanged` (sources contain 2 again)
   works and gives a new sid. The app's track stays `live` through the server-side unpublish. Drive it from
   `ParticipantPermissionsChanged` (or from `user_updated`, then wait for the permission). A publish sent before the
   permission arrives is rejected at once by the client.
3. **Share audio:** LiveKit drops it on mute (the video goes on). The app does not need to unpublish it. It should
   update its own state so it does not think it is still sending share audio. Restoring share audio after the unmute
   would need its own republish. The simplest rule may be to leave it off until the next share (decision for the plan).
4. **Mic/deafen UI:** the unmodified app keeps showing "Microfone" on and "Áudio" on while blocked. Task 8 must show
   the server state.
5. **Deafen:** existing subscriptions end (`TrackUnsubscribed`, status `desired`) and LiveKit restores them by itself on
   undeafen. No resubscribe code is needed. While deafened, "Assistir" leaves a black pane with no event or error, and
   the sharer's viewer count includes the deafened person. Task 8 should disable or hide "Assistir" (and not send
   `watching`) while deafened, or accept and explain this.
6. A failed join because of a block produced no LiveKit participant events on the other client. Whether the backend's
   presence (webhooks) briefly showed A was not checked.
