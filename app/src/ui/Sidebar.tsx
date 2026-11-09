import { copy } from "../copy";
import type { Audio } from "../voice/call-state";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import type { SidebarChannel } from "./shell-model";

export type SidebarProps = {
  channels: SidebarChannel[];
  me: { id: number; name: string; isAdmin: boolean };
  location: { text: string; inCall: boolean };
  audio: Audio;
  onJoin(channelId: number): void;
  onToggleMute(): void;
  onToggleDeafen(): void;
  onOpenSettings(): void;
  onOpenAdmin(): void;
};

export function Sidebar(p: SidebarProps) {
  return (
    <aside className="side" aria-label={copy.shell.voiceChannels}>
      <div className="side-head">
        <span className="mark" aria-hidden="true">
          <Icon name="mark" size={16} />
        </span>
        <h2>{copy.appName}</h2>
        {p.me.isAdmin && (
          <button
            type="button"
            className="btn icon-btn"
            title={copy.shell.admin}
            aria-label={copy.shell.admin}
            onClick={p.onOpenAdmin}
          >
            <Icon name="gear" />
          </button>
        )}
      </div>

      <nav className="side-list">
        <h3 className="side-label">{copy.shell.voiceChannels}</h3>
        {p.channels.map((ch) => (
          <div key={ch.id}>
            <button
              type="button"
              className={`chan${ch.here ? " here" : ""}`}
              aria-current={ch.here ? "true" : undefined}
              title={ch.here ? undefined : copy.shell.join(ch.name)}
              onClick={() => p.onJoin(ch.id)}
            >
              <Icon name="speaker" />
              <span className="name">{ch.name}</span>
              {ch.people.length > 0 && (
                <span className="count" aria-label={`${ch.people.length} ${copy.shell.inVoice}`}>
                  {ch.people.length}
                </span>
              )}
            </button>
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
                    {person.deafened ? (
                      <span className="icon-off">
                        <Icon name="headOff" size={15} label={copy.shell.audioOff} />
                      </span>
                    ) : (
                      person.micMuted && (
                        <span className="icon-off">
                          <Icon name="micOff" size={15} label={copy.shell.micOff} />
                        </span>
                      )
                    )}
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
