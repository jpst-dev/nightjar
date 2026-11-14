import type { UserStatus } from "@api/index";
import { countLabel } from "../chat/read-state";
import { copy } from "../copy";
import type { Audio } from "../voice/call-state";
import { Avatar } from "./Avatar";
import { CallRow, type CallRowProps } from "./CallRow";
import { Icon } from "./icons";
import { Logo } from "./Logo";
import { MenuButton, type MenuItem } from "./Menu";
import type { ShownState } from "./people-model";
import { dropTarget, isPersonDrag, PERSON_MIME, type PersonDrag } from "./person-drag";
import { personTrigger, type OpenPerson } from "./person-menu-model";
import { ServerIcon } from "./ServerIcon";
import { statusMarks, type SidebarChannel, type SidebarTextChannel } from "./shell-model";

export type SidebarProps = {
  channels: SidebarChannel[];
  /** Listed above the rooms; the section is left out when there is none. */
  textChannels: SidebarTextChannel[];
  /** The head: the server's name and icon URL; null falls back to "Nightjar" and the logo. */
  server: { name: string | null; icon: string | null };
  /**
   * `status` is what shows on my avatar (null on a server without online presence: the plain bar);
   * `chosen` is the status I picked, which the menu checks (automatic away shows "away" while `chosen` stays "online").
   */
  me: { id: number; name: string; photo: string | null; isAdmin: boolean; status: ShownState | null; chosen: UserStatus };
  location: { text: string; inCall: boolean };
  audio: ShownAudio;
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
  /** From my status menu; the bar follows the server's `status_updated`, not this call. */
  onSetStatus(status: UserStatus): void;
  /** From "Editar perfil" in my status menu. */
  onEditProfile(): void;
  /** My call's row on top of my bar; null out of a call. */
  call: CallRowProps | null;
  /** The person whose menu this list opened (their row shows it open); null when none. */
  openPersonId: number | null;
  /** A click, a right-click or the context-menu keys on a person under a room open their menu. */
  onOpenPerson: OpenPerson;
  /** A moderator's people rows can be dragged to another room (`canModerate`). */
  canMove?: boolean;
  /** The person being dragged and the room under the pointer: Shell's state (a drag's data is unreadable in `dragover`). */
  dragging?: PersonDrag | null;
  overChannel?: number | null;
  onDragPerson?(drag: PersonDrag | null): void;
  onDragOver?(channelId: number | null): void;
  /** A person dropped on another voice room. */
  onMovePerson?(userId: number, channelId: number): void;
};

const STATUS_ORDER: { id: UserStatus; hint?: string }[] = [
  { id: "online" },
  { id: "away", hint: copy.statusMenu.awayHint },
  { id: "dnd", hint: copy.statusMenu.dndHint },
  { id: "invisible", hint: copy.statusMenu.invisibleHint },
];

/** My menu's items: the statuses, then "Editar perfil". */
type MeChoice = UserStatus | "profile";

/** The statuses' mark is the same one the avatar shows, cut out of the raised menu surface. */
function statusItems(chosen: UserStatus): MenuItem<MeChoice>[] {
  const statuses: MenuItem<MeChoice>[] = STATUS_ORDER.map(({ id, hint }) => ({
    id,
    label: copy.status[id],
    hint,
    checked: id === chosen,
    mark: (
      <span className="avatar menu-mark" aria-hidden="true">
        <i className={`st st-${id}`} />
      </span>
    ),
  }));
  return [...statuses, { id: "profile", label: copy.profile.edit, icon: "edit" }];
}

export function Sidebar(p: SidebarProps) {
  /** The room a person drag over `channelId` would move to; null when this is not a person drag or not a target. */
  const target = (types: readonly string[], channelId: number) =>
    p.dragging && isPersonDrag(types) ? dropTarget(p.dragging, channelId) : null;
  const who = (
    <>
      <b>{p.me.name}</b>
      <span className={p.location.inCall ? "in-call" : undefined}>{p.location.text}</span>
    </>
  );
  return (
    <aside className="side" aria-label={copy.shell.channels}>
      <div className="side-head" data-tauri-drag-region="deep">
        <ServerIcon src={p.server.icon} className="side-icon" fallback={<Logo variant="tile" size={30} />} />
        <h2>{p.server.name ?? copy.appName}</h2>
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
          <div
            key={ch.id}
            data-drop-room={ch.id}
            className={p.dragging && dropTarget(p.dragging, ch.id) !== null && p.overChannel === ch.id ? "drop-target" : undefined}
            onDragOver={(e) => {
              if (target(e.dataTransfer.types, ch.id) === null) return p.onDragOver?.(null);
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              p.onDragOver?.(ch.id);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) p.onDragOver?.(null);
            }}
            onDrop={(e) => {
              const to = target(e.dataTransfer.types, ch.id);
              if (to === null) return;
              e.preventDefault();
              p.onDragOver?.(null);
              p.onMovePerson?.(p.dragging!.userId, to);
              p.onDragPerson?.(null);
            }}
          >
            {/* The room button joins the call; the chat button and the ⋯ menu after it show on hover and on keyboard
                focus in the row (the chat button also while it carries a mention count or the unread dot; the count
                replaces the dot, and a muted room dims it). The data attributes are where Shell puts the focus back
                when that room's chat closes. */}
            <div className={`chan-row${p.openChatId === ch.id ? " open" : ""}`}>
              <button
                type="button"
                className={`chan${ch.here ? " here" : ""}${ch.unread && !ch.muted ? " unread" : ""}`}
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
                className={`btn icon-btn chan-chat${
                  ch.mentions > 0 ? " has-count" : ch.unread ? " has-dot" : ""
                }${ch.muted ? " muted" : ""}`}
                title={copy.chat.open(ch.name)}
                aria-label={
                  ch.mentions > 0
                    ? copy.chat.openWithMentions(ch.name, ch.mentions)
                    : ch.unread
                      ? copy.chat.openWithUnread(ch.name)
                      : copy.chat.open(ch.name)
                }
                data-room-chat={ch.id}
                onClick={() => p.onOpenChat(ch.id)}
              >
                <Icon name="chat" size={16} />
                {ch.mentions > 0 ? (
                  <MentionPill count={ch.mentions} />
                ) : (
                  // aria-hidden, unlike the text row's sr-only dot: this button's aria-label already says it.
                  ch.unread && <i className="dot" aria-hidden="true" />
                )}
              </button>
              {rowMenu(ch, p.onSetMute)}
            </div>
            {ch.people.length > 0 && (
              <ul className="people">
                {ch.people.map((person) => (
                  <li key={person.id}>
                    <button
                      type="button"
                      className="person"
                      data-person={person.id}
                      draggable={p.canMove && person.id !== p.me.id ? true : undefined}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(PERSON_MIME, String(person.id));
                        e.dataTransfer.effectAllowed = "move";
                        p.onDragPerson?.({ userId: person.id, fromChannel: ch.id });
                      }}
                      onDragEnd={() => {
                        p.onDragPerson?.(null);
                        p.onDragOver?.(null);
                      }}
                      aria-haspopup="dialog"
                      aria-expanded={p.openPersonId === person.id}
                      {...personTrigger(person.id, p.onOpenPerson)}
                    >
                      <Avatar id={person.id} name={person.name} size="sm" speaking={person.speaking} photo={person.photo} />
                      <span className="nm">{person.name}</span>
                      {person.screenSharing && (
                        <span className="icon-live">
                          <Icon name="screen" size={15} label={copy.shell.sharing} />
                        </span>
                      )}
                      {person.localMuted && <LocalMuteMark />}
                      <StatusMarks marks={statusMarks(person).icons} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </nav>

      <div className={`me-bar${p.call ? " with-call" : ""}`}>
        {p.call && <CallRow {...p.call} />}
        <Avatar id={p.me.id} name={p.me.name} status={p.me.status ?? undefined} photo={p.me.photo} />
        {p.me.status === null ? (
          <div className="who">{who}</div>
        ) : (
          <MenuButton
            label={copy.statusMenu.label}
            icon="chev"
            className="who"
            content={who}
            items={statusItems(p.me.chosen)}
            onSelect={(id) => (id === "profile" ? p.onEditProfile() : p.onSetStatus(id))}
          />
        )}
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

/** A person I muted for myself ("Silenciar para mim"): a grey crossed bell, never the danger red. */
export function LocalMuteMark() {
  return (
    <span className="icon-local">
      <Icon name="bellOff" size={15} label={copy.personMenu.localMuted} />
    </span>
  );
}

/** The mute marks of one person; a server mark is red and says the server did it. */
export function StatusMarks({ marks }: { marks: { name: "micOff" | "headOff"; server: boolean }[] }) {
  return marks.map(({ name, server }) => {
    const label = server
      ? name === "micOff"
        ? copy.moderation.serverMuted
        : copy.moderation.serverDeafened
      : name === "micOff"
        ? copy.shell.micOff
        : copy.shell.audioOff;
    return (
      <span key={name} className={server ? "icon-off server" : "icon-off"}>
        <Icon name={name} size={15} label={label} />
      </span>
    );
  });
}

/** What the audio buttons show: the effective state, and which control the server locks. */
export type ShownAudio = Pick<Audio, "micMuted" | "deafened"> & {
  mutedBeforeDeafen?: boolean;
  micLocked?: boolean;
  audioLocked?: boolean;
  /** Listen-only: no Mic in the call; the button is off but not locked (a click retries). */
  micMissing?: boolean;
};

/**
 * Mic toggle; with `label` it is the dock pill, otherwise an icon button. Locked: focusable, click does nothing.
 * Missing (listen-only, not locked): off, says so, and the click retries the mic.
 */
export function MicButton(p: { audio: ShownAudio; onClick(): void; className: string; label?: string }) {
  const off = p.audio.micMuted;
  const locked = p.audio.micLocked === true;
  const missing = !locked && p.audio.micMissing === true;
  const action = locked
    ? copy.moderation.serverMuted
    : missing
      ? copy.shell.noMic
      : off
        ? copy.shell.unmuteMic
        : copy.shell.muteMic;
  return (
    <button
      type="button"
      className={`${p.className}${off ? " off" : ""}`}
      aria-pressed={p.label ? !off : undefined}
      aria-disabled={locked ? true : undefined}
      title={action}
      aria-label={p.label ? undefined : action}
      onClick={locked ? undefined : p.onClick}
    >
      <Icon name={off ? "micOff" : "mic"} />
      {p.label && <span className="btn-label">{p.label}</span>}
    </button>
  );
}

export function DeafenButton(p: { audio: ShownAudio; onClick(): void; className: string; label?: string }) {
  const off = p.audio.deafened;
  const locked = p.audio.audioLocked === true;
  const action = locked ? copy.moderation.serverDeafened : off ? copy.shell.undeafen : copy.shell.deafen;
  return (
    <button
      type="button"
      className={`${p.className}${off ? " off" : ""}`}
      aria-pressed={p.label ? !off : undefined}
      aria-disabled={locked ? true : undefined}
      title={action}
      aria-label={p.label ? undefined : action}
      onClick={locked ? undefined : p.onClick}
    >
      <Icon name={off ? "headOff" : "head"} />
      {p.label && <span className="btn-label">{p.label}</span>}
    </button>
  );
}
