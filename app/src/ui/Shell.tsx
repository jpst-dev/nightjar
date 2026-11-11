import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { ReadRequest, ServerMessage } from "@api/index";
import { createChatReader, type ChatReader } from "../chat/chat-reader";
import { countsAsRead, createReadPoster, readPosition } from "../chat/read-state";
import { ChatSession, type ChatSnapshot } from "../chat/session";
import { Api } from "../lib/api";
import { nativePttDeps } from "../lib/ptt-native";
import { setCloseToTray, setTrayHandlers, setTrayState } from "../lib/tray";
import { watchWindowHidden } from "../lib/window-visibility";
import type { ConnectionStatus, TimerLike } from "../lib/ws";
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
import { ChatBand } from "./ChatBand";
import {
  chatLayout,
  escAction,
  joinedPlace,
  NO_CHAT,
  openChat,
  withoutDeletedChat,
  type ChatPlace,
} from "./chat-place";
import { ChatView } from "./ChatView";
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
import { useEscapeLayer } from "./layers";
import { Sidebar } from "./Sidebar";
import { Stage, type StageProps } from "./Stage";

const storage = window.localStorage;

const NO_PTT_VIEW: PttView = { enabled: false, keyName: null, talk: null, failed: false };
const noPttSubscribe = () => () => {};
const noPttView = () => NO_PTT_VIEW;

const REAL_TIMERS: TimerLike = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};
const noop = () => {};

/** The open chat's Esc, as a layer only while it is mounted: dialogs, menus and the edit field take Esc first. */
function ChatEscape({ onEscape }: { onEscape: () => void }) {
  useEscapeLayer(onEscape);
  return null;
}

export type ShellProps = {
  session: Session;
  /** Known from login before hello_ok arrives. */
  username: string | null;
  status: ConnectionStatus;
  serverStore: Store<ServerState | null>;
  /** Every server message, after `serverStore` has it; returns the unsubscribe. */
  onServerMessage(fn: (m: ServerMessage) => void): () => void;
  onUnauthorized(): void;
  onLogout(): void;
};

/** Main screen. Mount it keyed by the session: it owns that session's Call. */
export function Shell(props: ShellProps) {
  const { session, onUnauthorized, serverStore, onServerMessage } = props;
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

  // One chat and one read poster per login (this Shell); the open chat is the only one with messages.
  const chat = useMemo(
    () =>
      new ChatSession({
        transport: api,
        myId: session.userId,
        timers: REAL_TIMERS,
        newClientId: () => crypto.randomUUID(),
      }),
    [api, session.userId],
  );
  useEffect(() => () => chat.close(), [chat]);
  const chatSnap = useStore(chat.store);
  // Declared before the chat's open effect: on unmount the poster goes first, so the closing chat posts nothing.
  const readerRef = useRef<ChatReader | null>(null);
  useEffect(() => {
    const reader = createChatReader({
      makePoster: () =>
        createReadPoster({
          post: (channelId, id) =>
            api.post<void>(`/api/channels/${channelId}/read`, { message_id: id } satisfies ReadRequest),
        }),
    });
    readerRef.current = reader;
    return () => {
      reader.dispose();
      if (readerRef.current === reader) readerRef.current = null;
    };
  }, [api]);
  useEffect(
    () =>
      onServerMessage((m) => {
        chat.onServerMessage(m);
        if (m.type !== "hello_ok") return;
        const s = serverStore.get();
        if (s) readerRef.current?.reconnected(s);
      }),
    [chat, onServerMessage, serverStore],
  );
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
  const [chatPlace, setChatPlace] = useState<ChatPlace>(NO_CHAT);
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

  // A deleted room takes its open chat with it (the session closes on the same event).
  const place = withoutDeletedChat(chatPlace, (id) => state === null || state.channels.has(id));
  if (place !== chatPlace) setChatPlace(place);
  const myRoomId = inCall ? view.channelId : null;
  const cards = state ? shareCards(state, view, me.id) : [];
  const placeView = { inCall, myRoomId, openChatId: place.open, inCallOpen: place.inCallOpen };
  const layout = chatLayout({ ...placeView, watching: cards.some((c) => c.watched) });
  const showAdmin = page === "admin" && me.is_admin;
  // Out of a call the open chat is the stage. (In a call it has no place on screen yet.)
  const stageChatId = !showAdmin && layout === "stage" ? place.open : null;
  const stageChat = stageChatId !== null ? (state?.channels.get(stageChatId) ?? null) : null;

  useEffect(() => {
    if (stageChatId === null) return;
    const s = serverStore.get();
    void chat.open(stageChatId, s ? readPosition(s, stageChatId) : 0, s?.latest.get(stageChatId) ?? 0);
    return () => {
      readerRef.current?.flush();
      chat.close();
    };
  }, [chat, stageChatId, serverStore]);

  // Until the open effect runs, the session still holds the previous chat: show this one as loading.
  const stageSnap: ChatSnapshot =
    chatSnap.channelId === stageChatId
      ? chatSnap
      : { channelId: stageChatId, status: "loading", list: null, loadingOlder: false, loadingNewer: false };
  const windowHidden = view.windowHidden;
  const onChatSeen = (id: number) => {
    if (stageChatId === null || !countsAsRead({ chatVisible: true, windowHidden, atEnd: true })) return;
    // Already my position (e.g. a chat opened with nothing new): nothing to post.
    const s = serverStore.get();
    if (s && id <= readPosition(s, stageChatId)) return;
    readerRef.current?.seen(stageChatId, id);
  };
  const closeChat = useCallback(() => setChatPlace((p) => ({ ...p, open: null })), []);
  const minimizeChat = useCallback(() => setChatPlace((p) => ({ ...p, inCallOpen: false })), []);
  const esc = escAction(placeView);
  // A stable layer callback: a new one would move the chat's layer above an open dialog or editor.
  const escRef = useRef<() => void>(noop);
  escRef.current = esc === "close" ? closeChat : esc === "minimize" ? minimizeChat : noop;
  const onChatEscape = useCallback(() => escRef.current(), []);
  const onOpenChat = (channelId: number) => {
    setPage("stage");
    setChatPlace((p) => openChat(p, channelId, { inCall, myRoomId }));
  };

  const join = (channelId: number) => {
    setPage("stage");
    if (joinAction(view, channelId) === "ignore") return;
    setChatPlace((p) => joinedPlace(p, channelId));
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
        openChatId={stageChatId}
        onJoin={join}
        onOpenChat={onOpenChat}
        onToggleMute={() => applyAudio(toggleMute(audio))}
        onToggleDeafen={() => applyAudio(toggleDeafen(audio))}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAdmin={() => setPage((p) => (p === "admin" ? "stage" : "admin"))}
      />
      {showAdmin ? (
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
          shareCards={cards}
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
          chat={
            stageChatId !== null && stageChat !== null && state !== null
              ? {
                  label: stageChat.name,
                  band: (
                    <ChatBand
                      name={stageChat.name}
                      people={channels?.find((c) => c.id === stageChatId)?.people ?? []}
                      status={stageStatus(props.status, view.status)}
                      onJoin={() => join(stageChatId)}
                      onClose={closeChat}
                    />
                  ),
                  view: (
                    <ChatView
                      key={stageChatId}
                      session={chat}
                      snapshot={stageSnap}
                      place={stageChat.name}
                      users={state.users}
                      me={me}
                      onSeen={onChatSeen}
                      active={!windowHidden}
                      variant="stage"
                    />
                  ),
                }
              : null
          }
        />
      )}
      {stageChatId !== null && esc !== null && <ChatEscape onEscape={onChatEscape} />}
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
