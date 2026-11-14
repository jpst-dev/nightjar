import type { ReactNode } from "react";
import { copy } from "../copy";
import type { Audio } from "../voice/call-state";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import { MenuButton } from "./Menu";
import type { DockShare, SidebarPerson, Tone } from "./shell-model";
import { DeafenButton, MentionPill, MicButton } from "./Sidebar";
import { SHARE_MENU } from "./Stage";

/** My call's controls on the band, in place of "Entrar na chamada" and the X. */
export type CallBandControls = {
  audio: Audio;
  share: DockShare;
  onToggleMute(): void;
  onToggleDeafen(): void;
  onShareAction(action: "start" | "swap" | "stats" | "stop"): void;
  onLeave(): void;
  /** My room's chat is the one on screen: the chat button is lit and a click minimizes it. */
  chatLit: boolean;
  /** Unread in my room's chat while it is not the one on screen, with no mention count (`callChatBadge`). */
  chatDot: boolean;
  /** My mentions in my room's chat while it is not the one on screen (`callChatBadge`): the pill when above 0. */
  chatCount: number;
  onChat(): void;
};

type BandRoom = {
  /** The room's name. */
  name: string;
  /** Who is in the room's call. */
  people: SidebarPerson[];
  /** The connection, as the stage head shows it; left out when my call row announces it instead. */
  status?: { text: string; tone: Tone };
};

export type ChatBandProps = BandRoom & {
  /** The "Pessoas" button: before the chat button in a call, before "Entrar na chamada" out of one. */
  peopleToggle?: ReactNode;
} & ({ call?: undefined; onJoin(): void; onClose(): void; callChat?: ReactNode } | { call: CallBandControls });

/**
 * The room on a band above its chat (sketch chat-mensagens.html): who is there, and the connection when `status` is
 * given (not in a call: my call row announces it there). Out of a call
 * (frame 3) it ends in "Entrar na chamada" and the X; in my call (frame 1) the call shrinks to it, with mic, audio,
 * share, "Sair" and my room's chat button, lit while that chat is open.
 */
export function ChatBand(p: ChatBandProps) {
  const n = p.people.length;
  return (
    <header className={`chat-band${p.call ? " in-call" : ""}`}>
      <div className="band-where">
        <h2>{p.name}</h2>
        {n > 0 && <span>{copy.chat.inCall(n)}</span>}
      </div>
      {n > 0 && (
        <ul className="band-roost">
          {p.people.map((person) => (
            <li key={person.id} className="band-bird" title={person.name}>
              <Avatar id={person.id} name={person.name} speaking={person.speaking} photo={person.photo} />
              <span className="sr-only">{person.name}</span>
              {person.micMuted && (
                <span className="band-badge">
                  <Icon name="micOff" size={10} label={copy.shell.micOff} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.status && <NetMark status={p.status} />}
      {p.call ? (
        <CallControls c={p.call} peopleToggle={p.peopleToggle} />
      ) : (
        <div className="band-ctl">
          {p.peopleToggle}
          <button type="button" className="btn btn-primary band-join" onClick={p.onJoin}>
            <Icon name="speaker" />
            <span className="band-long">{copy.chat.joinCall}</span>
            <span className="band-short">{copy.chat.join}</span>
          </button>
          <span className="band-sep" aria-hidden="true" />
          {p.callChat}
          <button
            type="button"
            className="btn icon-btn band-x"
            title={copy.chat.close}
            aria-label={copy.chat.close}
            onClick={p.onClose}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
    </header>
  );
}

/**
 * The connection mark: the tone's dot and the text, as the stage head shows it. On a narrow band a plain "Conectado"
 * keeps only its dot (the text stays for screen readers and in the tooltip); a problem's text always shows.
 */
function NetMark({ status }: { status: { text: string; tone: Tone } }) {
  return (
    <span role="status" className={`net ${status.tone}`} title={status.text}>
      <i aria-hidden="true" />
      <span className="net-text">{status.text}</span>
    </span>
  );
}

/** Flat items like the dock's; "Sair" loses its label at the minimum width. */
function CallControls({ c, peopleToggle }: { c: CallBandControls; peopleToggle?: ReactNode }) {
  return (
    <div className="band-ctl">
      <MicButton audio={c.audio} onClick={c.onToggleMute} className="btn icon-btn band-cb" />
      <DeafenButton audio={c.audio} onClick={c.onToggleDeafen} className="btn icon-btn band-cb" />
      {c.share.kind === "live" ? (
        <MenuButton
          label={copy.stage.dock.sharing}
          icon="screen"
          className="btn band-cb live"
          items={SHARE_MENU}
          onSelect={c.onShareAction}
        />
      ) : (
        <button
          type="button"
          className="btn icon-btn band-cb"
          title={c.share.label}
          aria-label={c.share.label}
          disabled={c.share.disabled}
          onClick={() => c.onShareAction("start")}
        >
          <Icon name="screen" />
        </button>
      )}
      <button type="button" className="btn band-cb band-leave" aria-label={copy.stage.dock.leaveLabel} onClick={c.onLeave}>
        <Icon name="leave" />
        <span className="band-leave-label">{copy.stage.dock.leave}</span>
      </button>
      <span className="band-sep" aria-hidden="true" />
      {peopleToggle}
      <CallChatButton place="band" lit={c.chatLit} dot={c.chatDot} count={c.chatCount} onClick={c.onChat} />
    </div>
  );
}

/**
 * My room's chat button in a call: in the stage's top-right corner while the chat is minimized, the band's last
 * item while a chat is open, in the same spot. Lit only while my room's chat is open. While it is not on screen, my
 * mentions there show as the pill; with none, the dot (no number) marks unread.
 */
export function CallChatButton(p: {
  place: "corner" | "band";
  lit: boolean;
  dot: boolean;
  count: number;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      className={`btn icon-btn call-chat ${p.place}${p.lit ? " lit" : ""}`}
      data-call-chat={p.place}
      aria-pressed={p.lit}
      title={p.lit ? copy.chat.minimize : copy.chat.roomChat}
      onClick={p.onClick}
    >
      <Icon name="chat" size={20} />
      <span className="sr-only">{copy.chat.roomChat}</span>
      {p.count > 0 ? (
        <MentionPill count={p.count} />
      ) : (
        p.dot && (
          <i className="chat-dot">
            <span className="sr-only">{copy.chat.newMessages}</span>
          </i>
        )
      )}
    </button>
  );
}

export type ChatTitleProps = {
  title: string;
  variant: "stage" | "panel";
  /** The chat icon (a room's chat, the default) or the # (a text channel). */
  icon?: "chat" | "hash";
  /** "canal de texto", after the name: only on a text channel's head (out of a call or in one). */
  kindLabel?: string;
  /** The connection, as the band shows it: only on a text channel's row out of a call (no band above it). */
  status?: { text: string; tone: Tone };
  /** The "Pessoas" button, before the X (and before `callChat`). */
  peopleToggle?: ReactNode;
  /** My room's chat button in a call, right before the X (another chat's head while I am in a call). */
  callChat?: ReactNode;
  xLabel: string;
  onX(): void;
};

/**
 * A chat's title row: a text channel's head on the stage (`stage`, with `kindLabel`; out of a call it also has
 * `status`, in one it has `callChat`; sketch frame 8), or any chat in the side panel (`panel`). The icon, the
 * title, the kind and the connection when given, the people toggle, my room's chat button and the X.
 */
export function ChatTitle(p: ChatTitleProps) {
  const size = p.variant === "panel" ? 16 : 18;
  return (
    <div className={`chat-title ${p.variant}${p.kindLabel !== undefined ? " head" : ""}`}>
      <Icon name={p.icon ?? "chat"} size={size} />
      <h2>{p.title}</h2>
      {p.kindLabel !== undefined && <span className="kind">{p.kindLabel}</span>}
      {p.status && <NetMark status={p.status} />}
      {p.peopleToggle}
      {p.callChat}
      <button type="button" className="btn icon-btn chat-title-x" title={p.xLabel} aria-label={p.xLabel} onClick={p.onX}>
        <Icon name="close" size={size} />
      </button>
    </div>
  );
}
