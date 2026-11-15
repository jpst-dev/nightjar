import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { ReadRequest, ServerMessage } from "@api/index";
import { createChatReader, type ChatReader } from "../chat/chat-reader";
import { createNotifier } from "../chat/notify";
import { callChatBadge, countsAsRead, createReadPoster, readPosition } from "../chat/read-state";
import { ChatSession, type ChatSnapshot } from "../chat/session";
import { uploadImage } from "../chat/upload";
import { Api } from "../lib/api";
import { createIdleReporter, pollInputIdle } from "../lib/input-idle";
import { notifyMention, onNotificationOpen } from "../lib/notify";
import { nativeHotkeyDeps, nativePttDeps } from "../lib/ptt-native";
import { soundsDryRun } from "../lib/sounds-dry-run";
import { setCloseToTray, setTrayHandlers, setTrayState } from "../lib/tray";
import { watchWindowFocus, watchWindowHidden } from "../lib/window-visibility";
import type { ConnectionStatus, TimerLike } from "../lib/ws";
import { copy } from "../copy";
import { createSettingsStore, type Session } from "../settings/settings";
import { loadAudio, saveAudio } from "../settings/saved-audio";
import { serverStorage } from "../settings/server-storage";
import { getShareVolume, getVolume, isLocallyMuted } from "../settings/volumes";
import {
  effectiveCodec,
  encodingFor,
  loadSharePrefs,
  resolveSharePrefs,
  saveSharePrefs,
  type SharePrefs,
} from "../share/options";
import { photoUrl, shownName } from "../state/people";
import { channelOf, textChannels, voiceChannels, type ServerState } from "../state/reducer";
import { useStore, type Store } from "../state/store";
import type { UpdateController } from "../update/controller";
import { createCallSoundPlayer, type CallSoundPlayer } from "../voice/call-sound-player";
import { viewerSound } from "../share/viewers";
import { audioSound, CallSoundTracker, snapshotOf } from "../voice/call-sounds";
import { applyMuteFailure, type Audio } from "../voice/call-state";
import { canModerate, effectiveAudio, guardToggle, serverBlock, type ServerBlock } from "../voice/moderation";
import { applyNoiseMode, startMicCaughtUp } from "../voice/apply-settings";
import { startMic } from "../voice/mic";
import { returnedSettings } from "../voice/mic-return";
import { createHotkeys, dispatchHotkey, type Hotkeys } from "../voice/hotkeys";
import { createPtt, type Ptt, type PttView } from "../voice/ptt";
import { ALIVE_TICK_MS, dropOf, joinErrorOutcome, joinOutcome, RejoinPolicy } from "../voice/rejoin";
import { Call } from "../voice/room";
import { CallChatButton, ChatBand, ChatTitle, type CallBandControls } from "./ChatBand";
import { authorName } from "./ChatMessage";
import {
  callEndedPlace,
  chatActive,
  chatEscYields,
  chatLayout,
  chatStep,
  composerFocusFor,
  escAction,
  joinSucceeded,
  joinedPlace,
  myChatShown,
  NO_CHAT,
  shownChat,
  takesComposerFocus,
  withoutDeletedChat,
  type ChatFocus,
  type ChatInput,
  type ChatPlace,
  type InputKind,
} from "./chat-place";
import { ChatView } from "./ChatView";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { AdminPage } from "./AdminPage";
import { ProfileDialog } from "./ProfileDialog";
import { SettingsDialog } from "./SettingsDialog";
import { ShareDialog } from "./ShareDialog";
import {
  callChannelName,
  chatHeading,
  dockShare,
  dropBanners,
  joinAction,
  joinStart,
  rejoinCancel,
  type RejoinCancelBy,
  moveAction,
  joinErrorText,
  listenOnlyNotice,
  meLocation,
  callRowStatus,
  pttDockKey,
  rememberChannel,
  shareCards,
  sidebarChannels,
  sidebarTextChannels,
  stageStatus,
  stageTiles,
  withMySpeaking,
  type ChannelMemo,
  type ShownRead,
} from "./shell-model";
import { homeChannels, homeView } from "./home-model";
import {
  applyNotice,
  autoRetryActive,
  autoRetryDone,
  clickRetryStart,
  createDeviceRetry,
  createRetrySound,
  dropDeviceGone,
  finishClickRetry,
  micClickAction,
  noticeClearMs,
  noticeForLock,
} from "./listen-only";
import { dropNoiseFallback, onNoiseModeChange } from "./settings-model";
import { useEscapeLayer } from "./layers";
import { myShown, peopleColumn } from "./people-model";
import { peopleToggle, peopleUnderHead, peopleView, watchOpenAfter } from "./people-place";
import { PeoplePanel, PeopleToggle } from "./PeoplePanel";
import { personActions } from "./person-actions";
import type { PersonDrag } from "./person-drag";
import { openerSelector, personMenu, type PersonAnchor, type PersonList } from "./person-menu-model";
import { PersonMenu } from "./PersonMenu";
import { ProfileCard } from "./ProfileCard";
import type { MentionRequest } from "./ChatComposer";
import { Sidebar } from "./Sidebar";
import { Stage, type StageProps } from "./Stage";
import { UpdateNotice } from "./UpdateNotice";

const storage = window.localStorage;

const NO_PTT_VIEW: PttView = { enabled: false, keyName: null, talk: null, failed: false };
const noPttSubscribe = () => () => {};
const noPttView = () => NO_PTT_VIEW;

const REAL_TIMERS: TimerLike = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};
/** An upload failure that means the login ended (`uploadImage` rejects with `AppError` shapes). */
function isUnauthorized(e: unknown): boolean {
  return typeof e === "object" && e !== null && "kind" in e && e.kind === "unauthorized";
}
const OBJECT_URLS = {
  create: (b: Blob) => URL.createObjectURL(b),
  revoke: (url: string) => URL.revokeObjectURL(url),
};
const noop = () => {};

/** The open chat's Esc, as a layer only while it is mounted: dialogs, menus and the edit field take Esc first. */
function ChatEscape({ onEscape }: { onEscape: () => void }) {
  useEscapeLayer(onEscape, chatEscapeYields);
  return null;
}

/** Read at the key press: an open dialog (even one under the chat's layer) or full screen takes Esc. */
function chatEscapeYields(): boolean {
  return chatEscYields({
    fullscreen: document.fullscreenElement !== null,
    modalOpen: document.querySelector('[aria-modal="true"]') !== null,
  });
}

/**
 * Puts the focus where a chat step sends it, after the render that moved the chat. A text channel's chat goes back
 * to its row button. A closed room's chat button shows only on hover or keyboard focus: when the focus there would
 * not show it (a mouse close), the room button takes the focus instead.
 */
function applyChatFocus(target: ChatFocus | { kind: "people" }): void {
  if (target === null) return;
  if (target.kind === "people") {
    document.querySelector<HTMLElement>("[data-people-toggle]")?.focus();
    return;
  }
  if (target.kind !== "room") {
    document.querySelector<HTMLElement>(`[data-call-chat="${target.kind}"]`)?.focus();
    return;
  }
  const textRow = document.querySelector<HTMLElement>(`[data-text-channel="${target.channelId}"]`);
  if (textRow) {
    textRow.focus();
    return;
  }
  const chatButton = document.querySelector<HTMLElement>(`[data-room-chat="${target.channelId}"]`);
  chatButton?.focus();
  let shown = false;
  try {
    shown = chatButton?.matches(":focus-visible") ?? false;
  } catch {
    // An engine without :focus-visible: the room button, which is always shown.
  }
  if (!shown) document.querySelector<HTMLElement>(`[data-room="${target.channelId}"]`)?.focus();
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
  /** The PC went idle (true) or active again (false); the app forwards it to the connection. */
  onIdle(idle: boolean): void;
  /** The shares I watch (user ids); `[]` out of a call. */
  onWatching(ids: readonly number[]): void;
  onLogout(): void;
  /** The updater: its notice shows on the stage. */
  update: UpdateController;
};

/** A person's shown name for the diagnostics panel: `#id` for someone this client does not know. */
function personName(state: ServerState | null, id: number): string {
  const u = state?.users.get(id);
  return u ? shownName(u) : `#${id}`;
}

/** Shown names of the people watching my share; an id the app does not know shows as `#id`. */
function viewerNames(state: ServerState): string[] {
  return state.shareViewers.map((id) => personName(state, id));
}
const NO_NAMES: readonly string[] = [];

/** Main screen. Mount it keyed by the session: it owns that session's Call. */
export function Shell(props: ShellProps) {
  const { session, onUnauthorized, serverStore, onServerMessage } = props;
  const state = useStore(props.serverStore);
  const [notice, setNotice] = useState<string | null>(null);
  // The two "Microfone conectado..." texts clear by themselves, only while still shown (leave and unmount clear the timer).
  useEffect(() => {
    const ms = noticeClearMs(notice);
    if (ms === null) return;
    const shown = notice;
    const timer = setTimeout(() => setNotice((n) => (n === shown ? null : n)), ms);
    return () => clearTimeout(timer);
  }, [notice]);
  const { api, call, settings, perServer } = useMemo(() => {
    const api = new Api(session.serverUrl, session.token, onUnauthorized);
    const settings = createSettingsStore(storage);
    // Volumes and share choices are keyed by user id, which is per server.
    const perServer = serverStorage(storage, session.serverUrl);
    // Settings are read at join time, so a change before the next join applies; one made while the Mic
    // starts is applied to it once it resolves. A saved
    // mic that is gone falls back to the system default with a notice; the choice stays saved
    // (D6) and the Mic goes back to it when it is plugged in again.
    const start = () =>
      startMicCaughtUp(settings, startMic, () => {
        setNotice(copy.voiceSettings.deviceGone);
      }).then((m) => {
        // The device going away mid-call: same fallback and notice as at start.
        m.onInputLost((lost) => {
          if (lost) {
            setNotice(copy.voiceSettings.deviceGone);
          } else {
            // The Call goes listen-only (unpublishes and stops the Mic); the stage says so.
            setNotice(copy.stage.listenOnly.lost);
          }
        });
        // Back on the chosen mic: a new id after a re-plug becomes the saved choice.
        m.onInputReturned(({ from, to }) => {
          const next = returnedSettings(settings.get(), from, to);
          if (next) settings.save(next);
          setNotice(copy.voiceSettings.deviceBack);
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
  // Going back to the room after a drop (`voice/rejoin.ts` decides): in memory only, one per Shell, so it never
  // survives an app start, a login or a logout. Attempts go through `runJoin` (below), like a click.
  const rejoin = useMemo(() => new RejoinPolicy(Date.now), [call]);
  const rejoinView = useSyncExternalStore(rejoin.subscribe, () => rejoin.view);
  useEffect(() => {
    let prev = call.current;
    return call.onChange((v) => {
      const d = dropOf(prev, v);
      prev = v;
      if (d) rejoin.dropped(d.channelId, d.reason);
    });
  }, [call, rejoin]);
  useEffect(() => rejoin.setOnline(props.status === "online"), [rejoin, props.status]);
  useEffect(() => () => rejoin.cancel(), [rejoin]);
  // "Cancelar" also hides that drop's text (a cancel shows nothing); the next join shows drops again.
  const [dropHidden, setDropHidden] = useState(false);
  // Every person's action that ends a rejoin comes here (`rejoinCancel` decides). "Cancelar" during an attempt also
  // leaves the call, silently (like the tray's quit), so the attempt's join never lands me in the room.
  const endRejoin = useCallback(
    (by: RejoinCancelBy) => {
      const a = rejoinCancel(by, rejoin.view);
      if (a.cancel) rejoin.cancel();
      if (a.hideDrop) setDropHidden(true);
      if (a.leaveCall) void call.leave();
    },
    [call, rejoin],
  );
  // Call sounds: one player per login and a tracker of my call. An effect, so StrictMode's second mount gets its
  // own (a disposed player stays silent). In refs for the mute/deafen path, the leave button and the preview.
  // A leave that is not a drop plays nothing unless `leaveByUser` asked for it, so the tray's quit, logout and
  // unmount stay silent (unmount also unsubscribes and disposes the player).
  const soundPlayerRef = useRef<CallSoundPlayer | null>(null);
  const soundTrackerRef = useRef<CallSoundTracker | null>(null);
  useEffect(() => {
    // Opens no audio output until a sound plays.
    const player = createCallSoundPlayer({ settings: settings.get, dryRun: soundsDryRun() });
    const tracker = new CallSoundTracker();
    soundPlayerRef.current = player;
    soundTrackerRef.current = tracker;
    const off = call.onChange((v) => {
      for (const sound of tracker.update(snapshotOf(v, session.userId))) player.play(sound);
    });
    return () => {
      off();
      player.dispose();
      if (soundPlayerRef.current === player) soundPlayerRef.current = null;
      if (soundTrackerRef.current === tracker) soundTrackerRef.current = null;
    };
  }, [call, settings, session.userId]);

  // Which shares I watch is what the server is told: the watched list of my call, `[]` out of a call. Minimizing,
  // hiding, full screen and detaching never change it.
  const { onWatching } = props;
  const watchedIds = view.watch.watched;
  useEffect(() => {
    onWatching(view.status === "idle" ? [] : watchedIds);
  }, [onWatching, view.status, watchedIds]);
  // Viewer sounds: `lastViewers` is the last list seen. `hello_ok` sets it without a sound; `share_viewers` plays
  // `viewerSound` through the call-sound player (so the switch, volume, repeat window and dry run apply). The list
  // reaches every connection of mine, so only the app with the live share plays; `lastViewers` always follows.
  const sharingLive = view.share.status === "live";
  const sharingLiveRef = useRef(sharingLive);
  useEffect(() => {
    sharingLiveRef.current = sharingLive;
  }, [sharingLive]);
  useEffect(() => {
    let lastViewers: readonly number[] = serverStore.get()?.shareViewers ?? [];
    return onServerMessage((m) => {
      if (m.type === "hello_ok") {
        lastViewers = m.share_viewers ?? [];
      } else if (m.type === "share_viewers") {
        const sound = viewerSound(lastViewers, m.user_ids, m.quiet, sharingLiveRef.current);
        lastViewers = m.user_ids;
        if (sound) soundPlayerRef.current?.play(sound);
      }
    });
  }, [onServerMessage, serverStore]);

  // One chat and one read poster per login (this Shell); the open chat is the only one with messages.
  const chat = useMemo(
    () =>
      new ChatSession({
        transport: api,
        myId: session.userId,
        timers: REAL_TIMERS,
        newClientId: () => crypto.randomUUID(),
        upload: (file, width, height, onProgress) => {
          const u = uploadImage({ base: session.serverUrl, token: session.token, file, width, height, onProgress });
          // A lost login logs out, as `Api` does for every other request; the send fails with its reason.
          const done = u.done.catch((e: unknown) => {
            if (isUnauthorized(e)) onUnauthorized();
            throw e;
          });
          return { done, abort: u.abort };
        },
        objectUrls: OBJECT_URLS,
      }),
    [api, session.userId, session.serverUrl, session.token, onUnauthorized],
  );
  // The login ends: the sends kept for closed chats go with it.
  useEffect(() => () => chat.dispose(), [chat]);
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
  // Mention toasts (D9): read when a message arrives, so they live in refs. The visible chat is set each render below.
  const windowFocusedRef = useRef(true);
  useEffect(
    () =>
      watchWindowFocus((focused) => {
        windowFocusedRef.current = focused;
      }),
    [],
  );
  const visibleChatRef = useRef<number | null>(null);
  // One notifier per login: it remembers the ids already seen (the overlap after a reconnect).
  const notifier = useMemo(() => createNotifier(notifyMention), []);
  useEffect(
    () =>
      onServerMessage((m) => {
        if (m.type !== "message_created") return;
        const s = serverStore.get();
        const channel = s?.channels.get(m.message.channel_id);
        // A channel the app does not know never notifies.
        if (!s || !channel) return;
        const author = authorName(s.users.get(m.message.author_id), m.message.author_id);
        notifier.onMessage(
          m.message,
          {
            meId: s.me.id,
            muted: s.muted,
            known: (id) => s.channels.has(id),
            windowFocused: windowFocusedRef.current,
            visibleChatId: visibleChatRef.current,
            dnd: s.myStatus === "dnd",
          },
          author,
          channel,
        );
      }),
    [notifier, onServerMessage, serverStore],
  );

  // My own mute and deafen, saved for the next start or login (global `audio.v1`; never the effective state).
  const [audio, setAudio] = useState<Audio>(() => loadAudio(storage));
  const audioRef = useRef(audio);
  audioRef.current = audio;
  useEffect(() => saveAudio(storage, audio), [audio]);
  // What the server forces on me (set from my user record below). My own `audio` is never touched by it: the call,
  // the push-to-talk, the tray and the buttons get `effectiveAudio(audio, block)`.
  const blockRef = useRef<ServerBlock>({ mic: false, receive: false });
  // What the call was last given, so a block that changes alone is pushed once.
  const sentRef = useRef({ micMuted: false, deafened: false });
  const pushAudio = useCallback(
    (a: Audio) => {
      const e = effectiveAudio(a, blockRef.current, call.current.micProblem !== null);
      sentRef.current = { micMuted: e.micMuted, deafened: e.deafened };
      call.setMicMuted(e.micMuted);
      call.setDeafened(e.deafened);
    },
    [call],
  );
  // The Call knows the saved state before any join, so the first join publishes the mic already muted.
  useEffect(() => pushAudio(audioRef.current), [pushAudio]);
  // The one mute/deafen path (dock and tray). The ref is updated at once, so a second toggle
  // before the next render starts from this one.
  const applyAudio = useCallback(
    (next: Audio) => {
      // Read before the ref moves on. A rolled-back mute (onMicMuteFailed) does not come through here: silent.
      const sound = audioSound(audioRef.current, next);
      audioRef.current = next;
      setAudio(next);
      pushAudio(next);
      if (sound) soundPlayerRef.current?.play(sound);
    },
    [pushAudio],
  );
  // Every toggle goes through the lock: a control the server locks changes nothing.
  const toggleAudio = useCallback(
    (kind: "mute" | "deafen") => applyAudio(guardToggle(audioRef.current, blockRef.current, kind)),
    [applyAudio],
  );
  // Listen-only (`ui/listen-only.ts` decides): "unmute" once per retry that ends with an open mic.
  const retrySound = useMemo(() => createRetrySound(() => soundPlayerRef.current?.play("unmute")), []);
  // Every mic control (dock, me-bar, call row, chat band, tray) comes here. A server lock wins; with a Mic it is the
  // mute toggle; listen-only it retries the mic as "turn my mic on" (`retryAudio`, never an undeafen). A failure puts
  // my own state back, pushes it to the call (a switch may have adopted the Mic) and says the cause. A click while a
  // click retry runs joins it.
  const clickRetryRef = useRef<Promise<boolean> | null>(null);
  const micClick = useCallback(() => {
    const action = micClickAction({
      locked: blockRef.current.mic,
      problem: call.current.micProblem,
      status: call.current.status,
    });
    if (action === "toggle") toggleAudio("mute");
    if (action !== "retry" || clickRetryRef.current) return;
    const before = call.current.micProblem;
    const prev = audioRef.current;
    const { next, muted } = clickRetryStart(prev, blockRef.current);
    // No sound here: the retry's outcome decides it.
    audioRef.current = next;
    setAudio(next);
    const run = call.retryMic(muted);
    clickRetryRef.current = run;
    void run.then((ok) => {
      if (clickRetryRef.current === run) clickRetryRef.current = null;
      finishClickRetry(
        { ok, run, before, prev, next, current: audioRef.current, problem: call.current.micProblem, block: blockRef.current },
        {
          setAudio: (a) => {
            audioRef.current = a;
            setAudio(a);
          },
          pushAudio,
          setNotice: (u) => setNotice((n) => applyNotice(n, u)),
          sound: retrySound,
        },
      );
    });
  }, [call, toggleAudio, pushAudio, retrySound]);
  // Tray: "Sair" leaves this call before quitting; its mute is the dock's mic button.
  useEffect(
    () =>
      setTrayHandlers({
        leave: () => {
          endRejoin("tray");
          return call.leave();
        },
        toggleMute: micClick,
      }),
    [call, micClick, endRejoin],
  );
  const [error, setError] = useState<string | null>(null);
  // Push-to-talk (Tauri only): an effect, so StrictMode's second mount gets its own controller.
  const [ptt, setPtt] = useState<Ptt | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    const p = createPtt({ ...nativePttDeps(), settings, setTalk: (open) => call.setTalk(open) });
    p.setMuted(effectiveAudio(audioRef.current, blockRef.current).micMuted);
    setPtt(p);
    return () => {
      p.dispose();
      setPtt(null);
    };
  }, [call, settings]);
  // The native hooks exist only during a call (connecting included); leaving removes them.
  const pttInCall = view.status !== "idle";
  useEffect(() => ptt?.setInCall(pttInCall), [ptt, pttInCall]);
  // Mute and deafen hotkeys (Tauri only; audit D3): the mute key is the mic button's `micClick`, the deafen key the
  // audio button's `toggleAudio("deafen")`, read from a ref so a press always runs the latest ones. Same hooks and the
  // same "only in a call" as push-to-talk.
  const hotkeyButtonsRef = useRef({ mute: micClick, deafen: () => toggleAudio("deafen") });
  hotkeyButtonsRef.current = { mute: micClick, deafen: () => toggleAudio("deafen") };
  const [hotkeys, setHotkeys] = useState<Hotkeys | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    const h = createHotkeys({
      ...nativeHotkeyDeps(),
      settings,
      act: (action) => dispatchHotkey(action, hotkeyButtonsRef.current),
    });
    setHotkeys(h);
    return () => {
      h.dispose();
      setHotkeys(null);
    };
  }, [settings]);
  useEffect(() => hotkeys?.setInCall(pttInCall), [hotkeys, pttInCall]);
  const pttView = useSyncExternalStore(ptt?.subscribe ?? noPttSubscribe, ptt?.view ?? noPttView);
  useEffect(
    () =>
      call.onMicMuteFailed((muted) => {
        const prevAudio = audioRef.current;
        const next = applyMuteFailure(prevAudio, muted);
        audioRef.current = next;
        setAudio(next);
        // A deafen whose mute failed is undone as well (see applyMuteFailure).
        const e = effectiveAudio(next, blockRef.current);
        sentRef.current = { micMuted: e.micMuted, deafened: e.deafened };
        call.setDeafened(e.deafened);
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
  const [profileOpen, setProfileOpen] = useState(false);
  const closeProfile = useCallback(() => setProfileOpen(false), []);
  // The share dialog belongs to the call it was opened in (a switch or leave closes it).
  const [shareDialogFor, setShareDialogFor] = useState<number | null>(null);
  const closeShareDialog = useCallback(() => setShareDialogFor(null), []);
  // Diagnostics panel: a watched person's id, or "me" for my own share.
  const [statsFor, setStatsFor] = useState<number | "me" | null>(null);
  const closeStats = useCallback(() => setStatsFor(null), []);
  const [shareAudioMissing, setShareAudioMissing] = useState(false);
  const settingsValue = useSyncExternalStore(settings.subscribe, settings.get);
  // A new mic choice (a pick in Voz e áudio): the "…até ele voltar" notice was about the old one.
  const inputChoice = settingsValue.inputDeviceId;
  useEffect(() => setNotice(dropDeviceGone), [inputChoice]);
  // "Silenciar para mim" is stored outside React (per server): a change re-renders the lists' marks through this tick.
  const [prefsTick, bumpPrefs] = useReducer((n: number) => n + 1, 0);
  const localMuted = useMemo(() => {
    void prefsTick;
    const seen = new Map<number, boolean>();
    return (id: number) => {
      let v = seen.get(id);
      if (v === undefined) seen.set(id, (v = isLocallyMuted(perServer, id)));
      return v;
    };
  }, [perServer, prefsTick]);
  // The person menu: whose, the list that opened it (only that row or tile shows it open), and the menu or the
  // profile card in its place. The menu reads the person from state on every render, so the server boxes follow
  // `user_updated`, not the request.
  const [personOpen, setPersonOpen] = useState<{
    id: number;
    from: PersonList;
    anchor: PersonAnchor;
    view: "menu" | "profile";
    /** This open menu has shown the moderation group (its server boxes then stay while it is open). */
    moderationShown?: boolean;
  } | null>(null);
  const personOpenerRef = useRef<HTMLElement | null>(null);
  const openPerson = (from: PersonList) => (id: number, anchor: PersonAnchor) => {
    personOpenerRef.current = anchor.el;
    // A second click on the opener closes it (a right-click moves it to the pointer).
    setPersonOpen((o) =>
      o !== null && o.id === id && o.anchor.el === anchor.el && anchor.point === null
        ? null
        : { id, from, anchor, view: "menu" },
    );
  };
  // Back to the opener, unless the close moved the focus somewhere (a click elsewhere, "Mencionar").
  const closePerson = useCallback(() => {
    setPersonOpen(null);
    const opener = personOpenerRef.current;
    setTimeout(() => {
      const a = document.activeElement;
      if (opener?.isConnected && (a === null || a === document.body)) opener.focus();
    }, 0);
  }, []);
  const actions = useMemo(() => personActions(api), [api]);
  // Dragging a person (a moderator) to another room: what is dragged and the room under the pointer. A drag that
  // starts closes an open menu.
  const [dragging, setDragging] = useState<PersonDrag | null>(null);
  const [overChannel, setOverChannel] = useState<number | null>(null);
  const dragPerson = (d: PersonDrag | null) => {
    setDragging(d);
    if (d !== null) setPersonOpen(null);
    else setOverChannel(null);
  };
  // "Mencionar": each new seq inserts `@login ` into the composer of the chat on screen.
  const [mention, setMention] = useState<MentionRequest | undefined>(undefined);

  const me = state?.me ?? {
    id: session.userId,
    username: props.username ?? `#${session.userId}`,
    is_admin: false,
    server_muted: false,
    server_deafened: false,
    disabled: false,
    display_name: null,
    avatar: null,
  };
  const inCall = view.status !== "idle" && view.channelId !== null;
  // While in a call the rejoin notes "alive": a drop long after the last note is a PC that slept (no rejoin).
  // Out of a call it rests, so the next call's first note is not taken for a sleep.
  useEffect(() => {
    if (!inCall) return;
    rejoin.alive();
    const id = setInterval(() => rejoin.alive(), ALIVE_TICK_MS);
    return () => {
      clearInterval(id);
      rejoin.rest();
    };
  }, [inCall, rejoin]);
  // The stage's drop and rejoin banners.
  const cancelRejoin = () => endRejoin("banner");
  const rejoinRoom = rejoinView.phase === "off" ? null : (state?.channels.get(rejoinView.channelId)?.name ?? null);
  const banners = dropBanners(rejoinView, dropHidden ? null : view.lastDrop, rejoinRoom);
  const block = serverBlock(me);
  blockRef.current = block;
  // Listen-only: the missing mic is laid over my own choice like a server block (the choice itself stays).
  const noMic = view.micProblem !== null;
  const eff = effectiveAudio(audio, block, noMic);
  // A server mute or deafen (or a missing mic) that comes or goes on its own reaches the call and the push-to-talk here.
  useEffect(() => {
    const e = effectiveAudio(audioRef.current, { mic: block.mic, receive: block.receive }, noMic);
    if (e.micMuted !== sentRef.current.micMuted || e.deafened !== sentRef.current.deafened) pushAudio(audioRef.current);
  }, [pushAudio, block.mic, block.receive, noMic]);
  // Listen-only with a device that may come back ("missing", "failed"; never "blocked": no event comes for it): one
  // retry `AUTO_RETRY_MS` after the last `devicechange`, keeping my own mute choice. A failure stays quiet.
  const autoRetryOn = autoRetryActive(view.status, view.micProblem);
  useEffect(() => {
    if (!autoRetryOn) return;
    const devices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
    if (!devices?.addEventListener) return;
    const retry = createDeviceRetry(() => {
      const run = call.retryMic(effectiveAudio(audioRef.current, blockRef.current).micMuted);
      void run.then((ok) => {
        const done = autoRetryDone(ok, audioRef.current, blockRef.current);
        retrySound(run, done.open);
        setNotice((n) => applyNotice(n, done.notice));
      });
    });
    const onDeviceChange = () => retry.event();
    devices.addEventListener("devicechange", onDeviceChange);
    return () => {
      devices.removeEventListener("devicechange", onDeviceChange);
      retry.dispose();
    };
  }, [call, autoRetryOn, retrySound]);
  // Muted always wins over push-to-talk (deafen and a server block mute too).
  useEffect(() => ptt?.setMuted(eff.micMuted), [ptt, eff.micMuted]);
  // Automatic "Ausente": one reporter per Shell; a call never counts as idle.
  const onIdleRef = useRef(props.onIdle);
  onIdleRef.current = props.onIdle;
  // An effect, so StrictMode's second mount gets its own reporter (the first one is stopped).
  const inCallRef = useRef(false);
  const idleReporterRef = useRef<ReturnType<typeof createIdleReporter> | null>(null);
  useEffect(() => {
    const reporter = createIdleReporter({ poll: pollInputIdle, onIdle: (v) => onIdleRef.current(v) });
    idleReporterRef.current = reporter;
    reporter.setInCall(inCallRef.current);
    return () => {
      reporter.stop();
      if (idleReporterRef.current === reporter) idleReporterRef.current = null;
    };
  }, []);
  useEffect(() => {
    inCallRef.current = inCall;
    idleReporterRef.current?.setInCall(inCall);
  }, [inCall]);
  useEffect(() => setTrayState(inCall, eff.micMuted), [inCall, eff.micMuted]);
  useEffect(() => () => setTrayState(false, false), []);
  useEffect(() => setCloseToTray(settingsValue.closeToTray), [settingsValue.closeToTray]);
  // With push-to-talk on, my speaking ring shows the talk state.
  // A server-blocked or missing mic (listen-only) never lights the ring.
  const shown = withMySpeaking(view, me.id, pttView.talk, block.mic || noMic);
  const shareSettings = state?.share ?? null;
  const shareDialogOpen = shareDialogFor !== null && shareDialogFor === view.channelId && view.status !== "idle";
  if (shareDialogFor !== null && !shareDialogOpen) setShareDialogFor(null);
  // Kept while the call is up if its channel is deleted mid-call (idempotent per render).
  const channelMemo = useRef<ChannelMemo | null>(null);
  channelMemo.current = rememberChannel(channelMemo.current, state, view);

  // A deleted room takes its open chat with it (the session closes on the same event). The end of the call
  // (left, dropped, or a failed switch) takes the chat it was showing, back to the out-of-call screen.
  const place = callEndedPlace(
    withoutDeletedChat(chatPlace, (id) => state === null || state.channels.has(id)),
    inCall,
  );
  if (place !== chatPlace) setChatPlace(place);
  const myRoomId = inCall ? view.channelId : null;
  const cards = state ? shareCards(state, view, me.id, session.serverUrl) : [];
  const placeView = { inCall, myRoomId, openChatId: place.open, inCallOpen: place.inCallOpen };
  const layout = chatLayout({ ...placeView, watching: cards.some((c) => c.watched) });
  const showAdmin = page === "admin" && me.is_admin;
  // The chat on screen (the stage or the panel): the only one with messages, the only one that can count as
  // read. A minimized chat is not open at all.
  const shownId = !showAdmin && layout !== "none" ? shownChat(placeView) : null;
  const shownRoom = shownId !== null ? (state?.channels.get(shownId) ?? null) : null;
  const mineShown = shownId !== null && myChatShown(placeView);
  // My room's chat button (corner or band), while my room's chat is not on screen: my mention count there, or with
  // none a dot for unread.
  const chatBadge = state !== null ? callChatBadge(state, myRoomId, mineShown) : { count: 0, dot: false };

  useEffect(() => {
    if (shownId === null) return;
    const s = serverStore.get();
    void chat.open(shownId, s ? readPosition(s, shownId) : 0, s?.latest.get(shownId) ?? 0);
    return () => {
      readerRef.current?.flush();
      chat.close();
    };
  }, [chat, shownId, serverStore]);

  // Until the open effect runs, the session still holds the previous chat: show this one as loading.
  const shownSnap: ChatSnapshot =
    chatSnap.channelId === shownId
      ? chatSnap
      : { channelId: shownId, status: "loading", list: null, loadingOlder: false, loadingNewer: false };
  const windowHidden = view.windowHidden;
  // A full-screen share covers the panel: its chat does not count as read meanwhile.
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement !== null);
    update();
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const chatIsActive = chatActive({ windowHidden, fullscreen });
  // The chat a mention there does not toast for while the window has the focus: the one on screen, unless the
  // window is hidden or a full-screen share covers it.
  visibleChatRef.current = chatIsActive ? shownId : null;
  // Whether the shown chat's list is at its end (ChatView reports it), for the dot on a text channel on screen.
  // False again whenever another chat (or none) is shown, so a newly opened chat keeps its dot until the end is seen.
  const [shownEnd, setShownEnd] = useState<{ id: number | null; atEnd: boolean }>({ id: null, atEnd: false });
  if (shownEnd.id !== shownId) setShownEnd({ id: shownId, atEnd: false });
  const shownAtEnd = shownEnd.id === shownId && shownEnd.atEnd;
  const onChatAtEnd = (atEnd: boolean) => setShownEnd((e) => (e.id === shownId ? { id: shownId, atEnd } : e));
  const shownRead: ShownRead =
    shownId === null
      ? null
      : { id: shownId, countsAsRead: countsAsRead({ chatVisible: !fullscreen, windowHidden, atEnd: shownAtEnd }) };
  const onChatSeen = (id: number) => {
    if (shownId === null || !countsAsRead({ chatVisible: !fullscreen, windowHidden, atEnd: true })) return;
    // Already my position (e.g. a chat opened with nothing new): nothing to post.
    const s = serverStore.get();
    if (s && id <= readPosition(s, shownId)) return;
    readerRef.current?.seen(shownId, id);
  };

  // Where the focus goes after the render that moves the chat (the target may exist only then).
  const chatFocusRef = useRef<ChatFocus | { kind: "people" }>(null);
  useEffect(() => {
    const target = chatFocusRef.current;
    chatFocusRef.current = null;
    applyChatFocus(target);
  });
  // How the last user action came: a chat opened with the pointer puts the cursor in its composer.
  const inputKindRef = useRef<InputKind | null>(null);
  useEffect(() => {
    const pointer = () => {
      inputKindRef.current = "pointer";
    };
    const keyboard = () => {
      inputKindRef.current = "keyboard";
    };
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("keydown", keyboard, true);
    return () => {
      document.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("keydown", keyboard, true);
    };
  }, []);
  // The chat whose composer takes the focus once its list is ready (ChatView asks); dropped once another chat,
  // or none, is on screen. Runs after ChatView's effects, so a ready list takes it first.
  const composerFocusRef = useRef<number | null>(null);
  useEffect(() => {
    if (composerFocusRef.current !== shownId) composerFocusRef.current = null;
  });
  const takeComposerFocus = useCallback((channelId: number, ready: boolean) => {
    const modalOpen = document.querySelector('[aria-modal="true"]') !== null;
    if (!takesComposerFocus(composerFocusRef.current, channelId, ready, modalOpen)) return false;
    composerFocusRef.current = null;
    return true;
  }, []);
  // Every user action on the chat: the new place, the saved in-call choice and the focus.
  const stepChat = (input: ChatInput) => {
    const step = chatStep(place, input, { inCall, myRoomId });
    if (step.place === place) return;
    setChatPlace(step.place);
    if (step.save !== null) settings.save({ ...settings.get(), chatOpenInCall: step.save });
    chatFocusRef.current = step.focus;
    // Opening (a room's chat button, the corner or the band's button), not closing or minimizing.
    const after = { inCall, myRoomId, openChatId: step.place.open, inCallOpen: step.place.inCallOpen };
    composerFocusRef.current =
      input.kind === "dismiss" ? null : composerFocusFor(inputKindRef.current, shownChat(after));
  };
  const dismissChat = () => stepChat({ kind: "dismiss" });
  const onMyChat = () => stepChat({ kind: "my-chat" });
  const esc = escAction(placeView);
  // A stable layer callback: a new one would move the chat's layer above an open dialog or editor.
  const escRef = useRef<() => void>(noop);
  escRef.current = dismissChat;
  const onChatEscape = useCallback(() => escRef.current(), []);

  // The people column. A server without online presence (no `myStatus`) has no column and no button. While
  // watching a share the column starts closed and its own open/closed choice lives here, never in the settings.
  const watching = cards.some((c) => c.watched);
  const peopleAvailable = state !== null && state.myStatus !== null;
  const [peopleWatch, setPeopleWatch] = useState({ watching: false, open: false });
  const watchOpen = watchOpenAfter({
    wasWatching: peopleWatch.watching,
    watching,
    watchOpen: peopleWatch.open,
    chatLayout: layout,
  });
  if (peopleWatch.watching !== watching || peopleWatch.open !== watchOpen) {
    setPeopleWatch({ watching, open: watchOpen });
  }
  const shownPeople = peopleAvailable
    ? peopleView({ saved: settingsValue.peopleOpen, watching, watchOpen, fullscreen })
    : "none";
  const onPeopleToggle = () => {
    const t = peopleToggle({ saved: settingsValue.peopleOpen, watching, watchOpen });
    if (t.saved !== settingsValue.peopleOpen) settings.save({ ...settings.get(), peopleOpen: t.saved });
    setPeopleWatch({ watching, open: t.watchOpen });
    // Opening beside a chat panel closes the panel as its own X would (a minimize saves the chat's choice).
    if (t.closeChatPanel && layout === "panel") {
      dismissChat();
      chatFocusRef.current = { kind: "people" };
    }
  };
  const peopleButton =
    peopleAvailable && !showAdmin ? <PeopleToggle open={shownPeople !== "none"} onClick={onPeopleToggle} /> : null;
  const peopleRows =
    state !== null && shownPeople !== "none" ? peopleColumn(state, session.serverUrl, localMuted) : null;
  const peopleBeside = peopleRows !== null && shownPeople === "beside" && !showAdmin;
  const onOpenChat = (channelId: number) => {
    setPage("stage");
    stepChat({ kind: "row", channelId });
  };
  // A click on a mention toast (Rust brought the window up): that chat opens as from its row. A channel deleted
  // since, or never known, is ignored.
  const toastOpenRef = useRef<(channelId: number) => void>(noop);
  toastOpenRef.current = (channelId) => {
    if (serverStore.get()?.channels.has(channelId)) onOpenChat(channelId);
  };
  useEffect(() => onNotificationOpen((channelId) => toastOpenRef.current(channelId)), []);

  /**
   * The one join path, for clicks and for the rejoin's attempts (`auto`). `fromChat`: the chat band's "Entrar na
   * chamada", whose pointer click puts the cursor in the chat it lands in. An attempt reports its outcome to the
   * policy; a refused one shows the join error (a lost login logs out instead).
   */
  const runJoin = (channelId: number, o: { fromChat?: boolean; auto?: boolean } = {}) => {
    const fromChat = o.fromChat ?? false;
    const by = fromChat ? inputKindRef.current : null;
    // An attempt keeps the page and the stage's messages (`joinStart`); its outcome goes to that attempt only.
    const start = joinStart(o.auto ?? false);
    const attempt = rejoin.attempt;
    if (start.showStage) setPage("stage");
    if (joinAction(view, channelId) === "ignore") {
      if (o.auto) rejoin.attemptEnded("superseded", attempt);
      return;
    }
    if (start.clearMessages) {
      setError(null);
      setNotice(null);
    }
    setDropHidden(false);
    const joined = call.join(channelId).then(() => {
      // Only a join that succeeded moves the chat (a superseded join resolves too): any other chat closes and
      // my room's chat opens or stays minimized by the last choice.
      if (!joinSucceeded(call.current, channelId)) return;
      // Joined without a working mic: the stage says why and how to bring it back.
      const problem = call.current.micProblem;
      if (problem) setNotice(listenOnlyNotice(problem));
      setChatPlace((p) => joinedPlace(p, channelId, settings.get().chatOpenInCall));
      // Landing minimized shows no chat: the request is dropped on that render.
      if (fromChat) composerFocusRef.current = composerFocusFor(by, channelId);
    });
    if (!o.auto) {
      joined.catch((e: unknown) => setError(joinErrorText(e)));
      return;
    }
    joined
      .then(() => rejoin.attemptEnded(joinOutcome(call.current, channelId), attempt))
      .catch((e: unknown) => {
        const outcome = joinErrorOutcome(e);
        // A late error after a cancel or a newer attempt shows nothing.
        if (rejoin.attemptEnded(outcome, attempt) && outcome === "refused" && !isUnauthorized(e)) {
          setError(joinErrorText(e));
        }
      });
  };
  /** A person's join (sidebar, home, chat band; `by: "move"` for `voice_move`): it ends any rejoin first. */
  const join = (channelId: number, fromChat = false, by: "room" | "move" = "room") => {
    endRejoin(by);
    runJoin(channelId, { fromChat });
  };

  // The rejoin's one timer: on `wakeAt()`, `tick()` says whether to try now (the room must still be a voice room).
  // A wake that changes nothing (an early timer) bumps `wakes`, so the effect sets the timer again.
  const runJoinRef = useRef(runJoin);
  runJoinRef.current = runJoin;
  const [wakes, bumpWakes] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const at = rejoin.wakeAt();
    if (at === null) return;
    const id = setTimeout(
      () => {
        const room = rejoin.tick((c) => serverStore.get()?.channels.get(c)?.kind === "voice");
        if (room !== null) runJoinRef.current(room, { auto: true });
        bumpWakes();
      },
      Math.max(0, at - Date.now()),
    );
    return () => clearTimeout(id);
  }, [rejoin, rejoinView, wakes, serverStore]);

  // `voice_move`: an admin moved me; the same path as a click on that room, only from a connected call.
  const joinRef = useRef(join);
  joinRef.current = join;
  useEffect(
    () =>
      onServerMessage((m) => {
        if (m.type !== "voice_move") return;
        if (moveAction(call.current, m.channel_id, serverStore.get()?.channels) === "join") joinRef.current(m.channel_id, false, "move");
      }),
    [onServerMessage, call, serverStore],
  );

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

  // The call band's leave button: "Eu saí" (asked before leaving, so the idle that follows plays nothing). The tray's
  // "Sair", logout and unmount leave without it.
  const leave = () => {
    endRejoin("leave");
    setError(null);
    setNotice(null);
    const sounds = soundTrackerRef.current?.leaveByUser() ?? [];
    for (const sound of sounds) soundPlayerRef.current?.play(sound);
    void call.leave();
  };

  // One ShownRead for both lists: the chat on screen (a text channel or a room) shows no count while it counts as read.
  const channels = state
    ? sidebarChannels(state, shown, { id: me.id, deafened: eff.deafened }, shownRead, session.serverUrl, localMuted)
    : null;
  const textRows = state ? sidebarTextChannels(state, shownRead) : [];
  const callStatus = stageStatus(props.status, view.status);
  const share = dockShare(view.share, shareSettings !== null && view.status !== "connecting");

  // The chat on screen and where it goes: the stage (out of a call, or under my call's band) or the panel.
  // Its heading follows the live channel (a rename shows at once) and its kind: a room or a text channel.
  const heading = shownRoom !== null ? chatHeading(shownRoom) : null;
  const shownView =
    shownId !== null && heading !== null && state !== null ? (
      <ChatView
        key={shownId}
        session={chat}
        snapshot={shownSnap}
        place={heading.place}
        deleteBody={heading.deleteBody}
        users={state.users}
        me={me}
        inCall={(id) => channelOf(state, id) !== null}
        onSeen={onChatSeen}
        onAtEnd={onChatAtEnd}
        active={chatIsActive}
        variant={layout === "panel" ? "panel" : "stage"}
        serverUrl={session.serverUrl}
        windowHidden={windowHidden}
        takeComposerFocus={takeComposerFocus}
        mention={mention}
      />
    ) : null;
  const callControls: CallBandControls = {
    audio: eff,
    share,
    onToggleMute: micClick,
    onToggleDeafen: () => toggleAudio("deafen"),
    onShareAction,
    onLeave: leave,
    chatLit: mineShown,
    chatDot: chatBadge.dot,
    chatCount: chatBadge.count,
    onChat: onMyChat,
  };
  // In a call with a chat open, the call shrinks to this band (no head, no dock).
  const callBand =
    inCall && shownView !== null ? (
      <ChatBand
        name={callChannelName(state, view, channelMemo.current) ?? ""}
        people={channels?.find((c) => c.id === myRoomId)?.people ?? []}
        status={callStatus}
        peopleToggle={peopleButton}
        call={callControls}
      />
    ) : null;
  // The X on a title row: another room's chat closes, my room's chat (in the panel) minimizes.
  const xLabel = esc === "minimize" ? copy.chat.minimize : copy.chat.close;
  const myChatButton = (
    <CallChatButton place="band" lit={false} dot={chatBadge.dot} count={chatBadge.count} onClick={onMyChat} />
  );
  let stageChat: StageProps["chat"] = null;
  let panel: StageProps["panel"] = null;
  if (shownView !== null && shownRoom !== null && shownId !== null && heading?.kind === "text") {
    // A text channel: its own title row with the # (never my room's chat, so never `mineShown`). Out of a call the
    // row also says "canal de texto" and shows the connection, since no band is above it.
    if (layout === "stage") {
      stageChat = {
        label: heading.title,
        band: (
          <ChatTitle
            variant="stage"
            title={heading.title}
            icon="hash"
            kindLabel={copy.chat.textChannel}
            status={callStatus}
            peopleToggle={peopleButton}
            xLabel={copy.chat.close}
            onX={dismissChat}
          />
        ),
        view: shownView,
      };
    } else if (layout === "stage-in-call") {
      // Another chat in a call: its own head, with my room's chat button; my call's band stays out of it.
      stageChat = {
        label: heading.title,
        band: (
          <ChatTitle
            variant="stage"
            title={heading.title}
            icon="hash"
            kindLabel={copy.chat.textChannel}
            peopleToggle={peopleButton}
            callChat={myChatButton}
            xLabel={copy.chat.close}
            onX={dismissChat}
          />
        ),
        view: shownView,
      };
    } else if (layout === "panel") {
      panel = {
        label: heading.title,
        band: callBand,
        view: (
          <>
            <ChatTitle title={heading.title} variant="panel" icon="hash" xLabel={xLabel} onX={dismissChat} />
            {shownView}
          </>
        ),
      };
    }
  } else if (shownView !== null && shownRoom !== null && shownId !== null) {
    if (layout === "stage") {
      stageChat = {
        label: shownRoom.name,
        band: (
          <ChatBand
            name={shownRoom.name}
            people={channels?.find((c) => c.id === shownId)?.people ?? []}
            status={callStatus}
            peopleToggle={peopleButton}
            onJoin={() => join(shownId, true)}
            onClose={dismissChat}
          />
        ),
        view: shownView,
      };
    } else if (layout === "stage-in-call") {
      stageChat = {
        label: shownRoom.name,
        band: (
          <ChatBand
            name={shownRoom.name}
            people={channels?.find((c) => c.id === shownId)?.people ?? []}
            peopleToggle={peopleButton}
            onJoin={() => join(shownId, true)}
            onClose={dismissChat}
            callChat={myChatButton}
          />
        ),
        view: shownView,
      };
    } else if (layout === "stage-under-band") {
      // Only my room's chat: it sits right under my call's band.
      stageChat = { label: shownRoom.name, band: callBand, view: shownView };
    } else if (layout === "panel") {
      const title = mineShown ? copy.chat.roomChat : shownRoom.name;
      panel = {
        label: title,
        band: callBand,
        view: (
          <>
            <ChatTitle title={title} variant="panel" xLabel={xLabel} onX={dismissChat} />
            {shownView}
          </>
        ),
      };
    }
  }
  // Minimized in a call: my room's chat button in the stage's top-right corner.
  const corner =
    inCall && shownId === null ? (
      <CallChatButton place="corner" lit={false} dot={chatBadge.dot} count={chatBadge.count} onClick={onMyChat} />
    ) : null;

  // The person menu (or its profile card), for the person as the server has them now; a disabled or unknown person
  // closes it.
  const menuPerson = personOpen !== null ? state?.users.get(personOpen.id) : undefined;
  const menuShown = personOpen !== null && menuPerson !== undefined && !menuPerson.disabled && state !== null;
  const menuRoom = menuShown && menuPerson !== undefined && state !== null ? channelOf(state, menuPerson.id) : null;
  const menuModel =
    menuShown && personOpen !== null && menuPerson !== undefined && state !== null
      ? personMenu({
          me,
          person: menuPerson,
          inVoice: menuRoom !== null,
          // Share audio is only known for the people in my call.
          sharingWithAudio: cards.some((c) => c.id === menuPerson.id && c.sharing && c.audio),
          chatOnScreen: shownView !== null,
          otherVoiceRooms: voiceChannels(state)
            .filter((c) => c.id !== menuRoom)
            .map((c) => ({ id: c.id, name: c.name })),
          moderationShown: personOpen.moderationShown,
        })
      : null;
  // After each render: a disabled or unknown person closes the menu (the focus goes back to the opener). A list that
  // re-created the person's button (the perch re-rows, the people column moves them between Online and Offline, or
  // goes from beside to the split) re-anchors it; a person no longer in that list closes it.
  useEffect(() => {
    if (personOpen === null) return;
    if (!menuShown) {
      closePerson();
      return;
    }
    // Once shown, the moderation group stays for as long as this menu is open.
    if (menuModel?.moderation && !personOpen.moderationShown) {
      setPersonOpen((o) => (o === null ? o : { ...o, moderationShown: true }));
    }
    if (personOpen.anchor.el.isConnected) return;
    const again = document.querySelector<HTMLElement>(openerSelector(personOpen.from, personOpen.id));
    if (again === null) {
      closePerson();
      return;
    }
    personOpenerRef.current = again;
    setPersonOpen((o) => (o === null ? o : { ...o, anchor: { el: again, point: o.anchor.point } }));
  });
  const openIn = (from: PersonList) => (personOpen?.from === from ? personOpen.id : null);
  let personLayer = null;
  if (menuShown && personOpen !== null && menuPerson !== undefined && state !== null && menuModel !== null) {
    const id = menuPerson.id;
    const failed = (what: string) => (e: unknown) => {
      console.warn(`person menu: ${what} failed`, e);
      setError(copy.personMenu.actionFailed);
    };
    personLayer =
      personOpen.view === "profile" ? (
        <ProfileCard
          key={`profile-${id}`}
          person={menuPerson}
          photo={photoUrl(session.serverUrl, menuPerson.avatar)}
          shown={id === me.id ? myShown(state) : (state.online.get(id) ?? "offline")}
          anchor={personOpen.anchor}
          onClose={closePerson}
        />
      ) : (
        <PersonMenu
          key={`menu-${id}`}
          model={menuModel}
          person={menuPerson}
          anchor={personOpen.anchor}
          volume={getVolume(perServer, id)}
          shareVolume={getShareVolume(perServer, id)}
          localMuted={localMuted(id)}
          onVolume={(pct) => call.setVolume(id, pct)}
          onShareVolume={(pct) => {
            call.setShareVolume(id, pct);
            // The watched share's player shows the same volume: redraw only then.
            if (cards.some((c) => c.id === id && c.watched)) bumpPrefs();
          }}
          onLocalMute={(on) => {
            call.setLocalMute(id, on);
            bumpPrefs();
          }}
          onProfile={() => setPersonOpen((o) => (o === null ? o : { ...o, view: "profile" }))}
          onMention={() => {
            setMention((m) => ({ login: menuPerson.username, seq: (m?.seq ?? 0) + 1 }));
            closePerson();
          }}
          onMove={(channelId) => {
            closePerson();
            actions.move(id, channelId).catch(failed("move"));
          }}
          onServerMute={(on) => void actions.setServerMuted(id, on).catch(failed("server mute"))}
          onServerDeafen={(on) => void actions.setServerDeafened(id, on).catch(failed("server deafen"))}
          onDisconnect={() => {
            closePerson();
            actions.disconnect(id).catch(failed("disconnect"));
          }}
          onClose={closePerson}
        />
      );
  }

  return (
    <div
      className={`shell${peopleBeside ? " with-people" : ""}${
        // The stage renders its head exactly when it has no chat band and no panel band.
        peopleUnderHead({ beside: peopleBeside, chatShown: stageChat !== null || panel !== null })
          ? " people-under-head"
          : ""
      }`}
    >
      <Sidebar
        call={
          inCall
            ? {
                status: callRowStatus(props.status, view.status),
                announce: showAdmin || layout === "stage-in-call",
                room: callChannelName(state, view, channelMemo.current) ?? "",
                share,
                noiseMode: settingsValue.noiseMode,
                onBackToCall: () => {
                  setPage("stage");
                  stepChat({ kind: "back-to-call" });
                },
                onShareAction,
                onNoiseMode: (m) => {
                  applyNoiseMode(settings, call.mic, m).catch((e: unknown) => {
                    console.warn("noise: apply failed", e);
                    // Like the dialog: a pick that is no longer the saved mode says nothing.
                    if (settings.get().noiseMode === m) setError(copy.voiceSettings.inputFailed);
                  });
                },
                onLeave: leave,
              }
            : null
        }
        channels={channels ?? []}
        textChannels={textRows}
        server={{ name: state?.server.name ?? null, icon: photoUrl(session.serverUrl, state?.server.icon) }}
        me={{
          id: me.id,
          name: shownName(me),
          photo: photoUrl(session.serverUrl, me.avatar),
          isAdmin: me.is_admin,
          status: state !== null && state.myStatus !== null ? myShown(state) : null,
          chosen: state?.myStatus ?? "online",
        }}
        location={
          state !== null && state.myStatus !== null
            ? { text: copy.status[myShown(state)], inCall: false }
            : meLocation(state, view, channelMemo.current)
        }
        audio={eff}
        openChatId={shownId}
        onJoin={join}
        onOpenChat={onOpenChat}
        onToggleMute={micClick}
        onToggleDeafen={() => toggleAudio("deafen")}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAdmin={() => setPage((p) => (p === "admin" ? "stage" : "admin"))}
        onEditProfile={() => setProfileOpen(true)}
        onSetStatus={(s) => api.setStatus(s).catch((e: unknown) => console.warn("status: set failed", e))}
        onSetMute={(channelId, muted) =>
          api.setMute(channelId, muted).catch((e: unknown) => console.warn("mute: set failed", e))
        }
        openPersonId={openIn("side")}
        onOpenPerson={openPerson("side")}
        canMove={canModerate(me)}
        dragging={dragging}
        overChannel={overChannel}
        onDragPerson={dragPerson}
        onDragOver={setOverChannel}
        onMovePerson={(userId, channelId) =>
          actions.move(userId, channelId).catch((e: unknown) => {
            console.warn("person drag: move failed", e);
            setError(copy.personMenu.actionFailed);
          })
        }
      />
      {showAdmin ? (
        <AdminPage
          api={api}
          textChannels={state ? textChannels(state) : []}
          voiceChannels={state ? voiceChannels(state) : []}
          users={state ? [...state.users.values()] : []}
          server={state?.server ?? { name: null, icon: null }}
          serverUrl={session.serverUrl}
          inCall={inCall}
          onClose={() => setPage("stage")}
        />
      ) : (
        <Stage
          inCall={inCall}
          channelName={inCall ? callChannelName(state, view, channelMemo.current) : null}
          status={callStatus}
          tiles={state ? stageTiles(state, shown, me.id, eff.deafened, session.serverUrl, localMuted) : []}
          error={error}
          dropText={banners.drop}
          rejoin={banners.rejoin !== null ? { text: banners.rejoin, onCancel: cancelRejoin } : null}
          notice={noticeForLock(notice, block.mic)}
          updateNotice={<UpdateNotice update={props.update} inCall={inCall} />}
          audio={eff}
          receiveBlocked={block.receive || !view.server.receiveAllowed}
          pttKey={pttDockKey(pttView)}
          openPersonId={openIn("perch")}
          onOpenPerson={openPerson("perch")}
          onToggleMute={micClick}
          onToggleDeafen={() => toggleAudio("deafen")}
          onLeave={leave}
          share={share}
          onShareAction={onShareAction}
          viewerNames={view.share.status === "live" && state ? viewerNames(state) : NO_NAMES}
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
          onOpenSettings={() => setSettingsOpen(true)}
          chat={stageChat}
          panel={panel}
          corner={corner}
          peopleToggle={peopleButton}
          peopleSplit={
            peopleRows !== null && shownPeople === "split" ? (
              <PeoplePanel
                rows={peopleRows}
                className="in-split"
                openPersonId={openIn("people")}
                onOpenPerson={openPerson("people")}
              />
            ) : null
          }
        />
      )}
      {peopleBeside && peopleRows !== null && (
        <PeoplePanel rows={peopleRows} openPersonId={openIn("people")} onOpenPerson={openPerson("people")} />
      )}
      {personLayer}
      {shownId !== null && esc !== null && <ChatEscape onEscape={onChatEscape} />}
      {shareDialogOpen && shareSettings && (
        <ShareDialog
          share={shareSettings}
          prefs={resolveSharePrefs(shareSettings, loadSharePrefs(perServer, me.id))}
          codec={effectiveCodec(settingsValue.shareCodec, shareSettings)}
          onCodec={(c) => settings.save({ ...settings.get(), shareCodec: c })}
          onStart={startShare}
          audioBlocked={block.mic || !view.server.micAllowed}
          onClose={closeShareDialog}
        />
      )}
      {statsFor !== null && inCall && (
        <DiagnosticsPanel
          key={statsFor}
          role={statsFor === "me" ? "sharer" : "viewer"}
          person={statsFor === "me" ? shownName(me) : personName(state, statsFor)}
          getReport={() => call.shareStats(statsFor === "me" ? null : statsFor)}
          getLog={() => call.shareLog.lines()}
          onClose={closeStats}
        />
      )}
      {profileOpen && <ProfileDialog api={api} me={me} serverUrl={session.serverUrl} onClose={closeProfile} />}
      {settingsOpen && (
        <SettingsDialog
          call={call}
          api={api}
          settings={settings}
          ptt={ptt}
          hotkeys={hotkeys}
          share={state?.share ?? null}
          update={props.update}
          onClose={closeSettings}
          onPreviewSound={() => soundPlayerRef.current?.preview()}
          onLogout={() => {
            setSettingsOpen(false);
            endRejoin("logout");
            void call.leave();
            props.onLogout();
          }}
        />
      )}
    </div>
  );
}
