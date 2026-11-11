import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Api } from "../lib/api";
import { nativePttDeps } from "../lib/ptt-native";
import { setCloseToTray, setTrayHandlers, setTrayState } from "../lib/tray";
import { watchWindowHidden } from "../lib/window-visibility";
import type { ConnectionStatus } from "../lib/ws";
import { copy } from "../copy";
import { createSettingsStore, type Session } from "../settings/settings";
import { serverStorage } from "../settings/server-storage";
import { getShareVolume, getVolume } from "../settings/volumes";
import {
  effectiveCodec,
  encodingFor,
  loadSharePrefs,
  resolveSharePrefs,
  saveSharePrefs,
  type SharePrefs,
} from "../share/options";
import { voiceChannels, type ServerState } from "../state/reducer";
import { useStore, type Store } from "../state/store";
import { applyMuteFailure, toggleDeafen, toggleMute, type Audio } from "../voice/call-state";
import { withInputFallback } from "../voice/apply-settings";
import { startMic } from "../voice/mic";
import { createPtt, type Ptt, type PttView } from "../voice/ptt";
import { Call } from "../voice/room";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { AdminPage } from "./AdminPage";
import { SettingsDialog } from "./SettingsDialog";
import { ShareDialog } from "./ShareDialog";
import {
  callChannelName,
  dockShare,
  joinAction,
  joinErrorText,
  meLocation,
  pttDockKey,
  rememberChannel,
  shareCards,
  sidebarChannels,
  stageStatus,
  stageTiles,
  withMySpeaking,
  type ChannelMemo,
} from "./shell-model";
import { homeChannels, homeView } from "./home-model";
import { dropNoiseFallback, onNoiseModeChange } from "./settings-model";
import { Sidebar } from "./Sidebar";
import { Stage, type StageProps } from "./Stage";

const storage = window.localStorage;

const NO_PTT_VIEW: PttView = { enabled: false, keyName: null, talk: null, failed: false };
const noPttSubscribe = () => () => {};
const noPttView = () => NO_PTT_VIEW;

export type ShellProps = {
  session: Session;
  /** Known from login before hello_ok arrives. */
  username: string | null;
  status: ConnectionStatus;
  serverStore: Store<ServerState | null>;
  onUnauthorized(): void;
  onLogout(): void;
};

/** Main screen. Mount it keyed by the session: it owns that session's Call. */
export function Shell(props: ShellProps) {
  const { session, onUnauthorized } = props;
  const state = useStore(props.serverStore);
  const [notice, setNotice] = useState<string | null>(null);
  const { api, call, settings, perServer } = useMemo(() => {
    const api = new Api(session.serverUrl, session.token, onUnauthorized);
    const settings = createSettingsStore(storage);
    // Volumes and share choices are keyed by user id, which is per server.
    const perServer = serverStorage(storage, session.serverUrl);
    // Settings are read at join time, so a change before the next join applies. A saved
    // mic that is gone falls back to the system default (saved, so an open settings dialog
    // sees it too) with a notice.
    const start = () =>
      withInputFallback(settings.get(), startMic, (fb) => {
        settings.save(fb);
        setNotice(copy.voiceSettings.deviceGone);
      }).then((m) => {
        // The device going away mid-call: same fallback and notice as at start.
        m.onInputLost((lost) => {
          if (lost) {
            settings.save({ ...settings.get(), inputDeviceId: null });
            setNotice(copy.voiceSettings.deviceGone);
          } else {
            setError(copy.stage.micLost);
          }
        });
        // The stage's listener, one per call Mic (subscribed once it started, not from an effect);
        // the settings dialog adds its own while it is open.
        m.onNoiseFallback(() => setNotice(copy.voiceSettings.noiseFallback));
        return m;
      });
    const c = new Call({ api, startMic: start, storage: perServer });
    return { api, call: c, settings, perServer };
  }, [session, onUnauthorized]);
  // An effect, not part of the memo: it must not run twice per mount under StrictMode.
  useEffect(() => {
    void call.setOutputDevice(settings.get().outputDeviceId);
  }, [call, settings]);
  const view = useSyncExternalStore(
    useCallback((fn: () => void) => call.onChange(fn), [call]),
    () => call.current,
  );
  useEffect(() => () => void call.leave(), [call]);
  // A new noise mode makes the call Mic's fallback notice stale; "Forte" reports it again.
  useEffect(() => onNoiseModeChange(settings, () => setNotice(dropNoiseFallback)), [settings]);
  // Minimized/hidden: watched share video is unsubscribed (WebView2 stays "visible").
  useEffect(() => watchWindowHidden((hidden) => call.setWindowHidden(hidden)), [call]);

  const [audio, setAudio] = useState<Audio>({ micMuted: false, deafened: false, mutedBeforeDeafen: false });
  const audioRef = useRef(audio);
  audioRef.current = audio;
  // The one mute/deafen path (dock and tray). The ref is updated at once, so a second toggle
  // before the next render starts from this one.
  const applyAudio = useCallback(
    (next: Audio) => {
      audioRef.current = next;
      setAudio(next);
      call.setMicMuted(next.micMuted);
      call.setDeafened(next.deafened);
    },
    [call],
  );
  // Tray: "Sair" leaves this call before quitting; its mute is the dock's mute.
  useEffect(
    () =>
      setTrayHandlers({
        leave: () => call.leave(),
        toggleMute: () => applyAudio(toggleMute(audioRef.current)),
      }),
    [call, applyAudio],
  );
  const [error, setError] = useState<string | null>(null);
  // Push-to-talk (Tauri only): an effect, so StrictMode's second mount gets its own controller.
  const [ptt, setPtt] = useState<Ptt | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    const p = createPtt({ ...nativePttDeps(), settings, setTalk: (open) => call.setTalk(open) });
    p.setMuted(audioRef.current.micMuted);
    setPtt(p);
    return () => {
      p.dispose();
      setPtt(null);
    };
  }, [call, settings]);
  // Muted always wins over push-to-talk (deafen mutes too).
  useEffect(() => ptt?.setMuted(audio.micMuted), [ptt, audio.micMuted]);
  // The native hooks exist only during a call (connecting included); leaving removes them.
  const pttInCall = view.status !== "idle";
  useEffect(() => ptt?.setInCall(pttInCall), [ptt, pttInCall]);
  const pttView = useSyncExternalStore(ptt?.subscribe ?? noPttSubscribe, ptt?.view ?? noPttView);
  useEffect(
    () =>
      call.onMicMuteFailed((muted) => {
        const prevAudio = audioRef.current;
        const next = applyMuteFailure(prevAudio, muted);
        audioRef.current = next;
        setAudio(next);
        // A deafen whose mute failed is undone as well (see applyMuteFailure).
        call.setDeafened(next.deafened);
        // A cancelled deafen is said out loud: the user pressed "desligar áudio".
        const cancelledDeafen = prevAudio.deafened && !next.deafened;
        setError(cancelledDeafen ? copy.stage.muteFailedDeafen : copy.stage.muteFailed);
      }),
    [call],
  );
  useEffect(
    () =>
      call.shareSession.onStall((e) => {
        const name = (c: string) => (c === "av1" ? copy.share.codecAv1 : copy.share.codecH264);
        if (e.kind === "switched") setNotice(copy.share.stallSwitched(name(e.from), name(e.to)));
        else setError(e.reason === "switch-failed" ? copy.share.switchFailed : copy.share.stallStopped);
      }),
    [call],
  );
  const [page, setPage] = useState<"stage" | "admin">("stage");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  // The share dialog belongs to the call it was opened in (a switch or leave closes it).
  const [shareDialogFor, setShareDialogFor] = useState<number | null>(null);
  const closeShareDialog = useCallback(() => setShareDialogFor(null), []);
  // Diagnostics panel: a watched person's id, or "me" for my own share.
  const [statsFor, setStatsFor] = useState<number | "me" | null>(null);
  const closeStats = useCallback(() => setStatsFor(null), []);
  const [shareAudioMissing, setShareAudioMissing] = useState(false);
  const settingsValue = useSyncExternalStore(settings.subscribe, settings.get);

  const me = state?.me ?? {
    id: session.userId,
    username: props.username ?? `#${session.userId}`,
    is_admin: false,
    disabled: false,
  };
  const inCall = view.status !== "idle" && view.channelId !== null;
  useEffect(() => setTrayState(inCall, audio.micMuted), [inCall, audio.micMuted]);
  useEffect(() => () => setTrayState(false, false), []);
  useEffect(() => setCloseToTray(settingsValue.closeToTray), [settingsValue.closeToTray]);
  // With push-to-talk on, my speaking ring shows the talk state.
  const shown = withMySpeaking(view, me.id, pttView.talk);
  const shareSettings = state?.share ?? null;
  const shareDialogOpen = shareDialogFor !== null && shareDialogFor === view.channelId && view.status !== "idle";
  if (shareDialogFor !== null && !shareDialogOpen) setShareDialogFor(null);
  // Kept while the call is up if its channel is deleted mid-call (idempotent per render).
  const channelMemo = useRef<ChannelMemo | null>(null);
  channelMemo.current = rememberChannel(channelMemo.current, state, view);

  const join = (channelId: number) => {
    setPage("stage");
    if (joinAction(view, channelId) === "ignore") return;
    setError(null);
    setNotice(null);
    call.join(channelId).catch((e: unknown) => setError(joinErrorText(e)));
  };

  const openShareDialog = () => {
    if (shareSettings && view.channelId !== null) setShareDialogFor(view.channelId);
  };

  const startShare = (prefs: SharePrefs) => {
    setShareDialogFor(null);
    if (!shareSettings) return;
    saveSharePrefs(perServer, me.id, prefs);
    setShareAudioMissing(false);
    call
      .startShare({
        ...prefs,
        codec: effectiveCodec(settings.get().shareCodec, shareSettings),
        encoding: encodingFor(shareSettings, prefs.fps),
        maxHeight: shareSettings.max_height,
      })
      .then((r) => {
        setShareAudioMissing(r === "audio-missing");
        // A banner from before (e.g. a failed start) must not sit over the live share.
        if (r !== "cancelled") setError(null);
      })
      .catch((e: unknown) => {
        console.warn("share: start failed", e);
        setError(copy.share.startFailed);
      });
  };

  // "Trocar" and "Reiniciar": the current share stops, then the dialog opens again.
  const restartShare = () => {
    void call.stopShare();
    openShareDialog();
  };

  const onShareAction: StageProps["onShareAction"] = (action) => {
    if (action === "start") openShareDialog();
    else if (action === "swap") restartShare();
    else if (action === "stats") setStatsFor("me");
    else void call.stopShare();
  };

  const leave = () => {
    setError(null);
    setNotice(null);
    void call.leave();
  };

  const channels = state ? sidebarChannels(state, shown, { id: me.id, deafened: audio.deafened }) : null;

  return (
    <div className="shell">
      <Sidebar
        channels={channels ?? []}
        me={{ id: me.id, name: me.username, isAdmin: me.is_admin }}
        location={meLocation(state, view, channelMemo.current)}
        audio={audio}
        onJoin={join}
        onToggleMute={() => applyAudio(toggleMute(audio))}
        onToggleDeafen={() => applyAudio(toggleDeafen(audio))}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAdmin={() => setPage((p) => (p === "admin" ? "stage" : "admin"))}
      />
      {page === "admin" && me.is_admin ? (
        <AdminPage
          api={api}
          channels={state ? voiceChannels(state) : []}
          users={state ? [...state.users.values()] : []}
          inCall={inCall}
          onClose={() => setPage("stage")}
        />
      ) : (
        <Stage
          inCall={inCall}
          channelName={inCall ? callChannelName(state, view, channelMemo.current) : null}
          status={stageStatus(props.status, view.status)}
          tiles={state ? stageTiles(state, shown, me.id, audio.deafened) : []}
          error={error}
          dropText={view.lastDrop ? copy.stage.drop[view.lastDrop] : null}
          notice={notice}
          audio={audio}
          pttKey={pttDockKey(pttView)}
          getVolume={(id) => getVolume(perServer, id)}
          onVolume={(id, pct) => call.setVolume(id, pct)}
          onToggleMute={() => applyAudio(toggleMute(audio))}
          onToggleDeafen={() => applyAudio(toggleDeafen(audio))}
          onLeave={leave}
          share={dockShare(view.share, shareSettings !== null && view.status !== "connecting")}
          onShareAction={onShareAction}
          shareAudioMissing={shareAudioMissing && view.share.status === "live"}
          onRestartShare={restartShare}
          shareCards={state ? shareCards(state, view, me.id) : []}
          windowHidden={view.windowHidden}
          previewTrack={call.shareSession.previewTrack()}
          getShareVolume={(id) => getShareVolume(perServer, id)}
          onShareVolume={(id, pct) => call.setShareVolume(id, pct)}
          onFocusShare={(id) => call.focus(id)}
          shareTracks={view.shareTracks}
          onWatch={(id) => call.watch(id)}
          onUnwatch={(id) => call.unwatch(id)}
          detachedId={view.watch.detached}
          onDetach={(id) => call.detach(id)}
          onStats={(id) => setStatsFor(id ?? "me")}
          home={homeView(homeChannels(props.status, channels), me.is_admin)}
          onJoin={join}
          onOpenAdmin={() => setPage("admin")}
        />
      )}
      {shareDialogOpen && shareSettings && (
        <ShareDialog
          share={shareSettings}
          prefs={resolveSharePrefs(shareSettings, loadSharePrefs(perServer, me.id))}
          codec={effectiveCodec(settingsValue.shareCodec, shareSettings)}
          onCodec={(c) => settings.save({ ...settings.get(), shareCodec: c })}
          onStart={startShare}
          onClose={closeShareDialog}
        />
      )}
      {statsFor !== null && inCall && (
        <DiagnosticsPanel
          key={statsFor}
          role={statsFor === "me" ? "sharer" : "viewer"}
          person={statsFor === "me" ? me.username : (state?.users.get(statsFor)?.username ?? `#${statsFor}`)}
          getReport={() => call.shareStats(statsFor === "me" ? null : statsFor)}
          getLog={() => call.shareLog.lines()}
          onClose={closeStats}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          call={call}
          api={api}
          settings={settings}
          ptt={ptt}
          share={state?.share ?? null}
          onClose={closeSettings}
          onLogout={() => {
            setSettingsOpen(false);
            void call.leave();
            props.onLogout();
          }}
        />
      )}
    </div>
  );
}
