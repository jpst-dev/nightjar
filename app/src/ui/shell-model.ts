// View models for the main shell (pure; the components only render them).
import { mentionCount, textChannelDot } from "../chat/read-state";
import { copy } from "../copy";
import type { Channel } from "@api/index";
import { messageFor, type AppError } from "../lib/errors";
import type { ConnectionStatus } from "../lib/ws";
import type { ShareState } from "../share/session";
import { photoUrl, shownName } from "../state/people";
import { textChannels, voiceChannels, type ServerState } from "../state/reducer";
import type { DropReason } from "../voice/call-state";
import type { MicProblem } from "../voice/mic-problem";
import type { PttView } from "../voice/ptt";
import type { RejoinView } from "../voice/rejoin";
import type { CallStatus, CallView } from "../voice/room";
import type { MenuItem } from "./Menu";

export type SidebarPerson = {
  id: number;
  name: string;
  /** Profile photo URL, or null (initials). */
  photo: string | null;
  screenSharing: boolean;
  speaking: boolean;
  micMuted: boolean;
  /** Only known for me; remote participants' deafen isn't published. */
  deafened: boolean;
  /** Admin server mute / server deafen (from the user record). */
  serverMuted: boolean;
  serverDeafened: boolean;
  /** I muted this person's voice just for me. */
  localMuted: boolean;
};
export type SidebarChannel = {
  id: number;
  name: string;
  here: boolean;
  people: SidebarPerson[];
  /** My mention count (0 when muted, or when this chat is on screen and counts as read). */
  mentions: number;
  muted: boolean;
  /** The unread dot: unread, unless this is the chat on screen and it counts as read (as a text channel). */
  unread: boolean;
};
export type Tile = {
  id: number;
  name: string;
  photo: string | null;
  isMe: boolean;
  speaking: boolean;
  micMuted: boolean;
  deafened: boolean;
  sharing: boolean;
  serverMuted: boolean;
  serverDeafened: boolean;
  localMuted: boolean;
};
export type Tone = "ok" | "muted" | "danger";

/**
 * Avatar backgrounds: white initials at >= 4.5:1, hues kept away from the accent (gold)
 * and the speaking green (spec "Visual identity"). Checked by the tests.
 */
export const AVATAR_COLORS: readonly string[] = [
  "#2a6f7c", // teal
  "#a8492e", // rust
  "#a63d6a", // rose
  "#6a4fb0", // violet
  "#2a6a9e", // blue
  "#66605a", // warm gray
];

function inCallChannel(call: CallView): number | null {
  return call.status === "idle" ? null : call.channelId;
}

/** The speaking ring never shows for someone whose mic is off. */
function isSpeaking(p: { speaking: boolean; micMuted: boolean } | undefined): boolean {
  return !!p && p.speaking && !p.micMuted;
}

/**
 * With push-to-talk on, my own speaking ring follows the talk state (`true` = key held or in
 * its release time, not muted) instead of the voice level. While the mic is held (the others
 * hear silence) the ring is off either way. `null` (push-to-talk off, not held) or a call I am
 * not in yet leaves the view unchanged. While the server blocks my mic (`micBlocked`) the ring is off whatever
 * else says.
 */
export function withMySpeaking(call: CallView, meId: number, talk: boolean | null, micBlocked = false): CallView {
  const mine = call.participants.get(meId);
  if (!mine || (talk === null && !call.micHeld && !micBlocked)) return call;
  const participants = new Map(call.participants);
  participants.set(meId, { ...mine, speaking: !micBlocked && !call.micHeld && talk === true });
  return { ...call, participants };
}

/**
 * The key the dock's mic pill names (`Aperte <tecla> para falar`), or null for the plain mic
 * label: push-to-talk off, or failed (the key does nothing then).
 */
export function pttDockKey(view: PttView): string | null {
  return view.enabled && !view.failed ? view.keyName : null;
}

/** A click on the channel the call is already in (or entering) does nothing. */
export function joinAction(call: CallView, channelId: number): "join" | "ignore" {
  return inCallChannel(call) === channelId ? "ignore" : "join";
}

/** A `voice_move` to a room: only a connected call follows it, only into a voice room the app knows, and not into
 *  the room it is already in. */
export function moveAction(
  call: CallView,
  channelId: number,
  channels: ReadonlyMap<number, Channel> | undefined,
): "join" | "ignore" {
  if (channels?.get(channelId)?.kind !== "voice") return "ignore";
  return call.status === "connected" && call.channelId !== channelId ? "join" : "ignore";
}

/** Shown name and photo of a person; null for a disabled user, `#id` for an unknown one. */
function displayName(s: ServerState, id: number, serverUrl: string): { name: string; photo: string | null } | null {
  const u = s.users.get(id);
  if (u?.disabled) return null;
  return u ? { name: shownName(u), photo: photoUrl(serverUrl, u.avatar) } : { name: `#${id}`, photo: null };
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/**
 * Voice channels with presence. Mute/speaking come from the call, only for its channel;
 * `local` carries my own deafen state (not known for the others).
 */
export function sidebarChannels(
  s: ServerState,
  call: CallView,
  local: { id: number; deafened: boolean } | null = null,
  shown: ShownRead = null,
  serverUrl = "",
  localMuted: (id: number) => boolean = () => false,
): SidebarChannel[] {
  const here = inCallChannel(call);
  return voiceChannels(s).map((ch) => {
    const isHere = ch.id === here;
    const people: SidebarPerson[] = [];
    for (const [id, info] of s.presence.get(ch.id) ?? []) {
      const who = displayName(s, id, serverUrl);
      if (who === null) continue;
      const live = isHere ? call.participants.get(id) : undefined;
      people.push({
        id,
        name: who.name,
        photo: who.photo,
        screenSharing: info.screenSharing,
        speaking: isSpeaking(live),
        micMuted: live?.micMuted ?? false,
        deafened: isHere && local?.id === id && local.deafened,
        serverMuted: s.users.get(id)?.server_muted ?? false,
        serverDeafened: s.users.get(id)?.server_deafened ?? false,
        localMuted: localMuted(id),
      });
    }
    const shownAndRead = ch.id === shown?.id && shown.countsAsRead;
    return {
      id: ch.id,
      name: ch.name,
      here: isHere,
      people: people.sort(byName),
      mentions: mentionCount(s, ch.id, shownAndRead),
      muted: s.muted.has(ch.id),
      unread: textChannelDot(s, ch.id, shownAndRead),
    };
  });
}

export type SidebarTextChannel = {
  id: number;
  name: string;
  open: boolean;
  unread: boolean;
  /** My mention count (0 when muted, or when this chat is on screen and counts as read). */
  mentions: number;
  muted: boolean;
};

/** The chat on screen (text channel or room) and whether it counts as read (null: no chat is shown). */
export type ShownRead = { id: number; countsAsRead: boolean } | null;

/** Text channels for the list: which one is on screen, which show the unread dot and the mention counts. */
export function sidebarTextChannels(s: ServerState, shown: ShownRead): SidebarTextChannel[] {
  return textChannels(s).map((ch) => {
    const open = ch.id === shown?.id;
    const shownAndRead = open && shown.countsAsRead;
    return {
      id: ch.id,
      name: ch.name,
      open,
      unread: textChannelDot(s, ch.id, shownAndRead),
      mentions: mentionCount(s, ch.id, shownAndRead),
      muted: s.muted.has(ch.id),
    };
  });
}

export type ChatHeading = { kind: "text" | "voice"; title: string; place: string; deleteBody: string };

/** What the chat's title row, composer and delete dialog say, derived from the current channel. */
export function chatHeading(ch: Channel): ChatHeading {
  return ch.kind === "text"
    ? { kind: "text", title: ch.name, place: `#${ch.name}`, deleteBody: copy.chat.confirmDelete.bodyText }
    : { kind: "voice", title: ch.name, place: ch.name, deleteBody: copy.chat.confirmDelete.body };
}

/** The call's channel as last seen in the server state. */
export type ChannelMemo = { id: number; name: string };

/**
 * Updates the memo of the call's channel: follows the live channel, and is kept while
 * the call is up after the channel was deleted (the room drops a moment later).
 */
export function rememberChannel(memo: ChannelMemo | null, s: ServerState | null, call: CallView): ChannelMemo | null {
  const id = inCallChannel(call);
  if (id === null) return null;
  const ch = s?.channels.get(id);
  if (!ch) return memo?.id === id ? memo : null;
  return memo?.id === id && memo.name === ch.name ? memo : { id, name: ch.name };
}

/** Name of the call's channel: the live one, else the last known one (deleted mid-call). */
export function callChannelName(s: ServerState | null, call: CallView, memo: ChannelMemo | null): string | null {
  const id = inCallChannel(call);
  if (id === null) return null;
  return s?.channels.get(id)?.name ?? (memo?.id === id ? memo.name : null);
}

/** Own-user bar status line: "Em <canal>" while in (or entering) a call. */
export function meLocation(
  s: ServerState | null,
  call: CallView,
  memo: ChannelMemo | null = null,
): { text: string; inCall: boolean } {
  const name = callChannelName(s, call, memo);
  return name !== null
    ? { text: copy.shell.inChannel(name), inCall: true }
    : { text: copy.shell.outOfCall, inCall: false };
}

/** Mute/deafen marks in display order (mic left, headphones right) and the tile text. */
export function statusMarks(p: {
  micMuted: boolean;
  deafened: boolean;
  serverMuted: boolean;
  serverDeafened: boolean;
}): {
  icons: { name: "micOff" | "headOff"; server: boolean }[];
  text: string | null;
} {
  // A server mark replaces the matching own mark; a server deafen also stands for the muted mic.
  const head = p.serverDeafened || p.deafened;
  const mic = !p.serverDeafened && (p.serverMuted || p.micMuted);
  const icons: { name: "micOff" | "headOff"; server: boolean }[] = [];
  if (mic) icons.push({ name: "micOff", server: p.serverMuted });
  if (head) icons.push({ name: "headOff", server: p.serverDeafened });
  if (p.serverDeafened) return { icons, text: copy.moderation.serverDeafened };
  if (p.serverMuted) return { icons, text: copy.moderation.serverMuted };
  if (mic && head) return { icons, text: copy.shell.micAndAudioOff };
  if (head) return { icons, text: copy.shell.audioOff };
  if (mic) return { icons, text: copy.shell.micOff };
  return { icons, text: null };
}

/** Participant tiles: me first, then the others by name. */
export function stageTiles(
  s: ServerState,
  call: CallView,
  meId: number,
  deafened = false,
  serverUrl = "",
  localMuted: (id: number) => boolean = () => false,
): Tile[] {
  if (inCallChannel(call) === null) return [];
  const tiles: Tile[] = [];
  for (const [id, p] of call.participants) {
    const who = displayName(s, id, serverUrl);
    if (who === null) continue;
    const isMe = id === meId;
    tiles.push({
      id,
      name: who.name,
      photo: who.photo,
      isMe,
      speaking: isSpeaking(p),
      micMuted: p.micMuted,
      deafened: isMe && deafened,
      sharing: p.sharing,
      serverMuted: s.users.get(id)?.server_muted ?? false,
      serverDeafened: s.users.get(id)?.server_deafened ?? false,
      localMuted: localMuted(id),
    });
  }
  return tiles.sort((a, b) => Number(b.isMe) - Number(a.isMe) || byName(a, b));
}

export type ShareCard = {
  id: number;
  name: string;
  photo: string | null;
  watched: boolean;
  focused: boolean;
  isMe: boolean;
  /** False for a watched person who stopped sharing (placeholder until they share again). */
  sharing: boolean;
  /** Publishes share audio (never for me). */
  audio: boolean;
};

/**
 * One card per sharer (me included) plus the watched people who stopped sharing and are still
 * in the call. Focused first, then the other watched, then the rest; each group by name.
 */
export function shareCards(s: ServerState, call: CallView, meId: number, serverUrl = ""): ShareCard[] {
  if (inCallChannel(call) === null) return [];
  const cards: ShareCard[] = [];
  for (const [id, p] of call.participants) {
    const watched = call.watch.watched.includes(id);
    if (!p.sharing && !watched) continue;
    const who = displayName(s, id, serverUrl);
    if (who === null) continue;
    cards.push({
      id,
      name: who.name,
      photo: who.photo,
      watched,
      focused: call.watch.focused === id,
      isMe: id === meId,
      sharing: p.sharing,
      audio: p.shareAudio,
    });
  }
  const rank = (c: ShareCard) => (c.focused ? 0 : c.watched ? 1 : 2);
  return cards.sort((a, b) => rank(a) - rank(b) || byName(a, b));
}

/** How long a detached share may be gone (a republish, a reconnect) before its PiP closes. */
export const PIP_GRACE_MS = 5000;

export type ShareSlot = {
  card: ShareCard;
  /** The large area: the focused watched share (or the first watched). */
  main: boolean;
  /** Shown after the watched shares in the rail (not watched, or my own). */
  later: boolean;
};

export type ShareLayout = {
  /** "cards-only": nothing watched; "solo": the main share alone; "split": main + rail. */
  mode: "cards-only" | "solo" | "split";
  /** In DOM order: by name, then id. */
  slots: ShareSlot[];
};

/**
 * The share grid as one flat list whose order never follows focus or watching (CSS places main
 * and orders the rail), so React never moves or remounts a player when the focus changes: a
 * detached share's `<video>` is in video picture-in-picture and must stay the same element.
 */
export function shareLayout(cards: ShareCard[]): ShareLayout {
  const watched = cards.filter((c) => c.watched);
  const main = watched.find((c) => c.focused) ?? watched[0] ?? null;
  const mode = main === null ? "cards-only" : cards.length === 1 ? "solo" : "split";
  const slots = [...cards]
    .sort((a, b) => byName(a, b) || a.id - b.id)
    .map((card) => ({ card, main: card === main, later: !card.watched }));
  return { mode, slots };
}

/**
 * The picture-in-picture of the detached share: "show" it live, keep it through a "grace" period
 * while the share is gone (a republish is unpublish then publish; a reconnect empties the
 * call for a moment), or "close" it once nothing is detached (unwatched, left the call, leave).
 */
export function pipPhase(detachedId: number | null, card: ShareCard | undefined): "show" | "grace" | "close" {
  if (detachedId === null) return "close";
  return card && card.watched && card.sharing && !card.isMe ? "show" : "grace";
}

/**
 * A `leavepictureinpicture` belongs to this player unless another video is already in PiP
 * (Chromium's implicit replace: that one is the detached share now). Decided at event time.
 */
export function pipLeaveIsMine<T>(pipElement: T | null, el: T): boolean {
  return pipElement === null || pipElement === el;
}

/**
 * CSS sizes for a video in PiP, from the PiP window: adaptive stream picks the received layer
 * from the element's own size, so the element takes the window's size while it is in PiP.
 */
export function pipSizeVars(win: { width: number; height: number }): { "--pip-w": string; "--pip-h": string } | null {
  const w = Math.round(win.width);
  const h = Math.round(win.height);
  if (w <= 0 || h <= 0) return null;
  return { "--pip-w": `${w}px`, "--pip-h": `${h}px` };
}

export type PlayerControl = "volume" | "detach" | "stats" | "fullscreen" | "unwatch";

/**
 * The on-video bar, in order: in the rail only "stop watching"; the sound only for a share with
 * audio. No stats in full screen: their dialog opens outside the full-screen element, unseen.
 */
export function playerControls(p: {
  compact: boolean;
  audio: boolean;
  canDetach: boolean;
  full: boolean;
}): PlayerControl[] {
  if (p.compact) return ["unwatch"];
  const controls: PlayerControl[] = [];
  if (p.audio) controls.push("volume");
  if (p.canDetach) controls.push("detach");
  if (!p.full) controls.push("stats");
  return [...controls, "fullscreen", "unwatch"];
}

export type DockShare = { kind: "start"; disabled: boolean; label: string } | { kind: "live" };

/** The live share's menu, the same in the dock, the call band and the call row. */
export const SHARE_MENU: MenuItem<"swap" | "stats" | "stop">[] = [
  { id: "swap", label: copy.stage.dock.swapShare, icon: "swap" },
  { id: "stats", label: copy.share.stats, icon: "chart" },
  { id: "stop", label: copy.stage.dock.stopShare, icon: "stop", danger: true },
];

/** The menu while live; else "Compartilhar", disabled while the picker is open or until the server's settings arrive. */
export function dockShare(share: ShareState, canShare: boolean): DockShare {
  if (share.status === "live") return { kind: "live" };
  if (share.status === "picking") return { kind: "start", disabled: true, label: copy.stage.dock.share };
  if (!canShare) return { kind: "start", disabled: true, label: copy.stage.dock.waitingServer };
  return { kind: "start", disabled: false, label: copy.stage.dock.share };
}

/** Stage header status: a lost server connection first, then call progress, then the server status. */
export function stageStatus(ws: ConnectionStatus, call: CallStatus): { text: string; tone: Tone } {
  if (ws === "offline") return { text: copy.main.status.offline, tone: "danger" };
  if (call === "connecting") return { text: copy.stage.call.connecting, tone: "muted" };
  if (call === "reconnecting") return { text: copy.stage.call.reconnecting, tone: "muted" };
  return { text: copy.main.status[ws], tone: ws === "online" ? "ok" : "muted" };
}

/**
 * Call row status under the channel list: a short text, with the full stage text and tone kept
 * for the title and colour.
 */
export function callRowStatus(
  ws: ConnectionStatus,
  call: CallStatus,
): { text: string; full: string; tone: Tone } {
  const { text: full, tone } = stageStatus(ws, call);
  const row = copy.shell.callRow;
  let text: string = row.connected;
  if (ws === "offline") text = row.offline;
  else if (ws === "connecting") text = row.serverConnecting;
  else if (call === "connecting") text = row.connecting;
  else if (call === "reconnecting") text = row.reconnecting;
  return { text, full, tone };
}

/**
 * Stage header count: the people in the call or, while watching, the screens that are live.
 * Null while nobody is on the list yet (just after joining), instead of "0 na chamada".
 */
export function stageMeta(people: number, liveShares: number, watching: boolean): string | null {
  if (people === 0) return null;
  return watching ? copy.stage.meta.liveShares(liveShares) : copy.stage.meta.inCall(people);
}

function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "kind" in e;
}

export function joinErrorText(e: unknown): string {
  if (isAppError(e)) return messageFor(e);
  return copy.stage.joinFailed;
}

/**
 * The stage's drop banner (danger) and rejoin banner (info, with "Cancelar"). While the app goes back to the room, the
 * drop's own text is not shown; when it gives up, its text says so.
 */
export function dropBanners(
  r: RejoinView,
  lastDrop: DropReason | null,
  roomName: string | null,
): { drop: string | null; rejoin: string | null } {
  const t = copy.stage.rejoin;
  switch (r.phase) {
    case "waiting":
    case "joining":
      return { drop: null, rejoin: t.back[r.reason](roomName ?? t.theRoom) };
    case "gave-up":
      return { drop: r.why === "timeout" ? t.gaveUp[r.reason] : copy.stage.drop["channel-deleted"], rejoin: null };
    case "off":
      return { drop: lastDrop ? copy.stage.drop[lastDrop] : null, rejoin: null };
  }
}

/** What ends a rejoin: the banner's "Cancelar", a room click, an admin's move, "Sair", logout, the tray's quit. */
export type RejoinCancelBy = "banner" | "room" | "move" | "leave" | "logout" | "tray";

/**
 * What a person's action does to a rejoin. Every action ends it. Only "Cancelar" during an attempt also leaves the
 * call (silently): the attempt's `Call.join` would otherwise land me in the room. A room click or a move joins (that
 * supersedes the attempt); "Sair", logout and the tray leave by themselves. "Cancelar" hides that drop's text.
 */
export function rejoinCancel(
  by: RejoinCancelBy,
  r: RejoinView,
): { cancel: boolean; leaveCall: boolean; hideDrop: boolean } {
  if (r.phase === "off") return { cancel: false, leaveCall: false, hideDrop: by === "banner" };
  const banner = by === "banner";
  return { cancel: true, leaveCall: banner && r.phase === "joining", hideDrop: banner };
}

/** A person's join brings the stage up and clears its messages; a rejoin attempt keeps the page and the messages. */
export function joinStart(auto: boolean): { showStage: boolean; clearMessages: boolean } {
  return { showStage: !auto, clearMessages: !auto };
}

/** The stage notice of a call joined (or left) without a working mic. */
export function listenOnlyNotice(p: MicProblem): string {
  return copy.stage.listenOnly[p];
}

/**
 * The mic problem "Voz e áudio" shows under the meter: in a call, the call's problem while it has no Mic; out of a
 * call, the failed preview's problem (else null).
 */
export function meterProblem(s: {
  inCall: boolean;
  hasMic: boolean;
  callProblem: MicProblem | null;
  preview: MicProblem | null;
}): MicProblem | null {
  if (s.inCall) return s.hasMic ? null : s.callProblem;
  return s.preview;
}

/** The note under the meter when there is no Mic to measure. */
export function micProblemMeterText(p: MicProblem): string {
  switch (p) {
    case "missing":
      return copy.voiceSettings.meterMissing;
    case "blocked":
      return copy.voiceSettings.meterBlocked;
    case "failed":
      return copy.voiceSettings.meterUnavailable;
  }
}

export function initials(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toLocaleUpperCase("pt-BR") : "?";
}

export function avatarColor(id: number): string {
  const n = AVATAR_COLORS.length;
  return AVATAR_COLORS[((id % n) + n) % n]!;
}
