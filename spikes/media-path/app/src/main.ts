// Media-path spike UI (Plan 1, Task 4). Throwaway.
import { Room, RoomEvent, Track, RemoteTrack, RemoteTrackPublication, RemoteParticipant } from 'livekit-client';
import { startShare, stopShare, switchFps, sharingFps, shareVideoPublication, ShareOptions } from './share';
import { collectStats } from './stats';
import { diagnoseEncoders, formatDiag } from './diag';

const VARIANT = import.meta.env.VITE_VARIANT ?? 'default';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const hostInput = $<HTMLInputElement>('host');
const nameInput = $<HTMLInputElement>('name');
const btn = {
  join: $<HTMLButtonElement>('join'),
  leave: $<HTMLButtonElement>('leave'),
  share: $<HTMLButtonElement>('share'),
  stop: $<HTMLButtonElement>('stop'),
  switch: $<HTMLButtonElement>('switch'),
  diag: $<HTMLButtonElement>('diag'),
};
const dialog = $<HTMLDialogElement>('share-dialog');
const videos = $('videos');
const statsEl = $('stats');
const logEl = $('log');
const ROOM_NAME = 'test';

function log(msg: string) {
  const line = `${new Date().toLocaleTimeString()} ${msg}\n`;
  logEl.textContent = line + logEl.textContent;
  console.log(msg);
}

let room: Room | undefined;
let viewerReceiver: RTCRtpReceiver | undefined;

function setState(state: 'idle' | 'joined' | 'sharing') {
  btn.join.disabled = state !== 'idle';
  btn.leave.disabled = state === 'idle';
  btn.share.disabled = state !== 'joined';
  btn.stop.disabled = state !== 'sharing';
  btn.switch.disabled = state !== 'sharing';
}

async function join() {
  const host = hostInput.value.trim();
  const identity = nameInput.value.trim() || `user-${Math.floor(Math.random() * 1000)}`;
  try {
    const res = await fetch(`https://${host}/token?identity=${encodeURIComponent(identity)}&room=${ROOM_NAME}`);
    if (!res.ok) throw new Error(`token server HTTP ${res.status}`);
    const { token } = (await res.json()) as { token: string };

    room = new Room({ adaptiveStream: false, dynacast: true });
    room
      .on(RoomEvent.TrackSubscribed, onTrackSubscribed)
      .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
        track.detach().forEach((el) => el.remove());
        if (track.source === Track.Source.ScreenShare) viewerReceiver = undefined;
        log(`unsubscribed ${track.source}`);
      })
      .on(RoomEvent.ParticipantConnected, (p: RemoteParticipant) => log(`${p.identity} joined`))
      .on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => log(`${p.identity} left`))
      .on(RoomEvent.Disconnected, (reason) => {
        log(`disconnected: ${reason}`);
        setState('idle');
      });

    await room.connect(`wss://${host}:8443`, token);
    log(`connected as ${identity} (origin ${location.origin})`);
    await room.localParticipant.setMicrophoneEnabled(true);
    log('mic published');
    setState('joined');
  } catch (err) {
    log(`join failed: ${err instanceof Error ? err.message : String(err)}`);
    room = undefined;
    setState('idle');
  }
}

function onTrackSubscribed(track: RemoteTrack, _pub: RemoteTrackPublication, p: RemoteParticipant) {
  const el = track.attach();
  if (track.kind === Track.Kind.Video) videos.appendChild(el);
  else document.body.appendChild(el); // audio playback
  if (track.source === Track.Source.ScreenShare) viewerReceiver = track.receiver;
  log(`subscribed ${track.source} from ${p.identity} sid=${track.sid}`);
}

async function leave() {
  if (room) {
    await stopShare(room, log);
    await room.disconnect();
  }
  room = undefined;
  setState('idle');
}

function readDialog(): ShareOptions {
  const form = dialog.querySelector('form')!;
  const data = new FormData(form);
  const codec = data.get('codec');
  return {
    fps: Number(data.get('fps')) === 60 ? 60 : 30,
    contentHint: data.get('hint') === 'motion' ? 'motion' : 'detail',
    systemAudio: data.get('audio') === 'on',
    codec: codec === 'av1' || codec === 'h265' ? codec : 'h264',
  };
}

async function runDiagnostics() {
  for (const fps of [30, 60] as const) {
    log(`encoder diagnostics @1080p${fps} (variant ${VARIANT}):\n${formatDiag(await diagnoseEncoders(fps))}`);
  }
}

btn.join.onclick = () => void join();
btn.leave.onclick = () => void leave();
btn.share.onclick = () => dialog.showModal();
btn.diag.onclick = () => void runDiagnostics();
dialog.addEventListener('close', async () => {
  if (dialog.returnValue !== 'ok' || !room) return;
  try {
    await startShare(room, readDialog(), log);
    setState('sharing');
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') log('share cancelled');
    else log(`share failed: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
    setState('joined');
  }
});
btn.stop.onclick = async () => {
  if (room) await stopShare(room, log);
  setState('joined');
};
btn.switch.onclick = async () => {
  const fps = sharingFps();
  if (fps) await switchFps(fps === 30 ? 60 : 30, log);
};

setInterval(async () => {
  const sender = shareVideoPublication()?.track?.sender;
  const parts: string[] = [];
  if (sender) parts.push(JSON.stringify(await collectStats('sharer', sender), null, 1));
  if (viewerReceiver) parts.push(JSON.stringify(await collectStats('viewer', viewerReceiver), null, 1));
  statsEl.textContent = parts.join('\n') || '—';
}, 1000);

$('variant').textContent = `variant: ${VARIANT}`;
document.title = `Media Spike (${VARIANT})`;
setState('idle');
