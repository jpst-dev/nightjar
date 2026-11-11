import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import type { SidebarPerson, Tone } from "./shell-model";

export type ChatBandProps = {
  /** The room's name. */
  name: string;
  /** Who is in the room's call. */
  people: SidebarPerson[];
  /** The connection, as the stage head shows it. */
  status: { text: string; tone: Tone };
  onJoin(): void;
  onClose(): void;
};

/**
 * The room on a band above its chat, out of a call (sketch chat-mensagens.html, frame 3): who is there,
 * the connection, "Entrar na chamada" and the X.
 */
export function ChatBand(p: ChatBandProps) {
  const n = p.people.length;
  return (
    <header className="chat-band">
      <div className="band-where">
        <h2>{p.name}</h2>
        {n > 0 && <span>{copy.chat.inCall(n)}</span>}
      </div>
      {n > 0 && (
        <ul className="band-roost">
          {p.people.map((person) => (
            <li key={person.id} className="band-bird" title={person.name}>
              <Avatar id={person.id} name={person.name} speaking={person.speaking} />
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
      <span role="status" className={`net ${p.status.tone}`}>
        <i aria-hidden="true" />
        {p.status.text}
      </span>
      <div className="band-ctl">
        <button type="button" className="btn btn-primary band-join" onClick={p.onJoin}>
          <Icon name="speaker" />
          <span className="band-long">{copy.chat.joinCall}</span>
          <span className="band-short">{copy.chat.join}</span>
        </button>
        <span className="band-sep" aria-hidden="true" />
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
    </header>
  );
}
