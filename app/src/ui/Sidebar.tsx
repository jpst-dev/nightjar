import { countLabel } from "../chat/read-state";
import { copy } from "../copy";
import type { Audio } from "../voice/call-state";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import { Logo } from "./Logo";
import { MenuButton, type MenuItem } from "./Menu";
import { statusMarks, type SidebarChannel, type SidebarTextChannel } from "./shell-model";

export type SidebarProps = {
  channels: SidebarChannel[];
  /** Listed above the rooms; the section is left out when there is none. */
  textChannels: SidebarTextChannel[];
  me: { id: number; name: string; isAdmin: boolean };
  location: { text: string; inCall: boolean };
  audio: Audio;
  /** The room whose chat is on screen: its row is marked (its chat button is not kept lit). */
  openChatId: number | null;
  onJoin(channelId: number): void;
  onOpenChat(channelId: number): void;
  onToggleMute(): void;
  onToggleDeafen(): void;
  onOpenSettings(): void;
  onOpenAdmin(): void;
  /** From a row's menu ("Silenciar" / "Reativar"); the row follows the server's `mute_updated`, not this call. */
  onSetMute(channelId: number, muted: boolean): void;
};

export function Sidebar(p: SidebarProps) {
  return (
    <aside className="side" aria-label={copy.shell.channels}>
      <div className="side-head" data-tauri-drag-region="deep">
        <Logo variant="tile" size={30} />
        <h2>{copy.appName}</h2>
        {p.me.isAdmin && (
          <button
            type="button"
            className="btn icon-btn"
            title={copy.shell.admin}
            aria-label={copy.shell.admin}
            onClick={p.onOpenAdmin}
          >
            <Icon name="shield" />
          </button>
        )}
      </div>

      <nav className="side-list">
        {p.textChannels.length > 0 && (
          <>
            <h3 className="side-label">{copy.shell.textChannels}</h3>
            {p.textChannels.map((ch) => (
              <TextChannelRow key={ch.id} channel={ch} onOpenChat={p.onOpenChat} onSetMute={p.onSetMute} />
            ))}
          </>
        )}
        <h3 className="side-label">{copy.shell.voiceChannels}</h3>
        {p.channels.map((ch) => (
          <div key={ch.id}>
            {/* The room button joins the call; the chat button and the ⋯ menu after it show on hover and on keyboard
                focus in the row (the chat button also while it carries a mention count). The data attributes are where
                Shell puts the focus back when that room's chat closes. */}
            <div className={`chan-row${p.openChatId === ch.id ? " open" : ""}`}>
              <button
                type="button"
                className={`chan${ch.here ? " here" : ""}`}
                aria-current={ch.here ? "true" : undefined}
                title={ch.here ? undefined : copy.shell.join(ch.name)}
                data-room={ch.id}
                onClick={() => p.onJoin(ch.id)}
              >
                <Icon name="speaker" />
                <span className="name">{ch.name}</span>
                {ch.muted && <MuteMark />}
                {ch.people.length > 0 && (
                  <span className="count" aria-label={`${ch.people.length} ${copy.shell.inVoice}`}>
                    {ch.people.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                className={`btn icon-btn chan-chat${ch.mentions > 0 ? " has-count" : ""}`}
                title={copy.chat.open(ch.name)}
                aria-label={
                  ch.mentions > 0
                    ? `${copy.chat.open(ch.name)}, ${copy.chat.mentions.count(ch.mentions)}`
                    : copy.chat.open(ch.name)
                }
                data-room-chat={ch.id}
                onClick={() => p.onOpenChat(ch.id)}
              >
                <Icon name="chat" size={16} />
                {ch.mentions > 0 && <MentionPill count={ch.mentions} />}
              </button>
              {rowMenu(ch, p.onSetMute)}
            </div>
            {ch.people.length > 0 && (
              <ul className="people">
                {ch.people.map((person) => (
                  <li key={person.id} className="person">
                    <Avatar id={person.id} name={person.name} size="sm" speaking={person.speaking} />
                    <span className="nm">{person.name}</span>
                    {person.screenSharing && (
                      <span className="icon-live">
                        <Icon name="screen" size={15} label={copy.shell.sharing} />
                      </span>
                    )}
                    {statusMarks(person).icons.map((name) => (
                      <span key={name} className="icon-off">
                        <Icon name={name} size={15} label={name === "micOff" ? copy.shell.micOff : copy.shell.audioOff} />
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </nav>

      <div className="me-bar">
        <Avatar id={p.me.id} name={p.me.name} />
        <div className="who">
          <b>{p.me.name}</b>
          <span className={p.location.inCall ? "in-call" : undefined}>{p.location.text}</span>
        </div>
        <MicButton audio={p.audio} onClick={p.onToggleMute} className="btn icon-btn" />
        <DeafenButton audio={p.audio} onClick={p.onToggleDeafen} className="btn icon-btn" />
        <button
          type="button"
          className="btn icon-btn"
          title={copy.shell.settings}
          aria-label={copy.shell.settings}
          onClick={p.onOpenSettings}
        >
          <Icon name="gear" />
        </button>
      </div>
    </aside>
  );
}

/**
 * A text channel's row: the button that opens its chat (never a call, and not a toggle), then its ⋯ menu. The data
 * attribute is where Shell puts the focus back when that chat closes. The mention count replaces the unread dot; a
 * muted channel shows no count (`mentionCount`), keeps its dot and adds the crossed bell.
 */
export function TextChannelRow(p: {
  channel: SidebarTextChannel;
  onOpenChat(channelId: number): void;
  onSetMute(channelId: number, muted: boolean): void;
}) {
  const ch = p.channel;
  return (
    <div className="chan-row">
      <button
        type="button"
        className={`chan tx${ch.open ? " here" : ""}${ch.unread ? " unread" : ""}${ch.muted ? " muted" : ""}`}
        aria-current={ch.open ? "true" : undefined}
        data-text-channel={ch.id}
        onClick={() => p.onOpenChat(ch.id)}
      >
        <Icon name="hash" />
        <span className="name">{ch.name}</span>
        {ch.mentions > 0 ? (
          <MentionPill count={ch.mentions} />
        ) : (
          ch.unread && (
            <i className="dot">
              <span className="sr-only">{copy.shell.unread}</span>
            </i>
          )
        )}
        {ch.muted && <MuteMark />}
      </button>
      {rowMenu(ch, p.onSetMute)}
    </div>
  );
}

/** My mention count: the accent pill ("99+" above 99), read out as "{n} menções". */
export function MentionPill({ count }: { count: number }) {
  return (
    <span className="mention-count">
      <span aria-hidden="true">{countLabel(count)}</span>
      <span className="sr-only">{copy.chat.mentions.count(count)}</span>
    </span>
  );
}

/** The crossed bell after a muted channel's name. */
function MuteMark() {
  return (
    <span className="chan-mute">
      <Icon name="bellOff" size={15} label={copy.shell.mute.muted} />
    </span>
  );
}

type MuteAction = "mute" | "unmute";
const MUTE: MenuItem<MuteAction>[] = [{ id: "mute", label: copy.shell.mute.mute, icon: "bellOff" }];
const UNMUTE: MenuItem<MuteAction>[] = [{ id: "unmute", label: copy.shell.mute.unmute, icon: "bell" }];

/** A row's ⋯ menu: one item, "Silenciar" or "Reativar". A plain call (not a component), so it sits in the row's tree. */
function rowMenu(ch: { id: number; name: string; muted: boolean }, onSetMute: (channelId: number, muted: boolean) => void) {
  return (
    <MenuButton
      label={copy.shell.mute.options(ch.name)}
      icon="more"
      className="btn icon-btn chan-more"
      iconOnly
      data={{ "data-row-menu": ch.id }}
      items={ch.muted ? UNMUTE : MUTE}
      onSelect={(action) => onSetMute(ch.id, action === "mute")}
    />
  );
}

/** Mic toggle; with `label` it is the dock pill, otherwise an icon button. */
export function MicButton(p: { audio: Audio; onClick(): void; className: string; label?: string }) {
  const off = p.audio.micMuted;
  const action = off ? copy.shell.unmuteMic : copy.shell.muteMic;
  return (
    <button
      type="button"
      className={`${p.className}${off ? " off" : ""}`}
      aria-pressed={p.label ? !off : undefined}
      title={action}
      aria-label={p.label ? undefined : action}
      onClick={p.onClick}
    >
      <Icon name={off ? "micOff" : "mic"} />
      {p.label}
    </button>
  );
}

export function DeafenButton(p: { audio: Audio; onClick(): void; className: string; label?: string }) {
  const off = p.audio.deafened;
  const action = off ? copy.shell.undeafen : copy.shell.deafen;
  return (
    <button
      type="button"
      className={`${p.className}${off ? " off" : ""}`}
      aria-pressed={p.label ? !off : undefined}
      title={action}
      aria-label={p.label ? undefined : action}
      onClick={p.onClick}
    >
      <Icon name={off ? "headOff" : "head"} />
      {p.label}
    </button>
  );
}
