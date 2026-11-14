import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import type { PersonRow } from "./people-model";
import { personTrigger, type OpenPerson } from "./person-menu-model";
import { statusMarks } from "./shell-model";
import { LocalMuteMark, StatusMarks } from "./Sidebar";

const noOpen: OpenPerson = () => {};

function Group({
  title,
  rows,
  offline,
  openPersonId,
  onOpenPerson,
}: {
  title: string;
  rows: PersonRow[];
  offline: boolean;
  openPersonId: number | null;
  onOpenPerson: OpenPerson;
}) {
  return (
    <section className="people-group">
      <h3 className="people-head">{title}</h3>
      <ul className="people-list">
        {rows.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              className={`people-row${offline ? " is-offline" : ""}`}
              title={`@${r.login}`}
              data-person={r.id}
              aria-haspopup="dialog"
              aria-expanded={openPersonId === r.id}
              {...personTrigger(r.id, onOpenPerson)}
            >
              <Avatar id={r.id} name={r.name} size="sm" status={r.shown} photo={r.photo} />
              <span className="people-text">
                <span className="people-name">{r.name}</span>
                {r.line !== null && <span className="people-line">{r.line}</span>}
              </span>
              {r.localMuted && <LocalMuteMark />}
              <StatusMarks
                marks={statusMarks({ micMuted: false, deafened: false, serverMuted: r.serverMuted, serverDeafened: r.serverDeafened }).icons}
              />
              <span className="sr-only">{copy.status[r.shown]}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The right-hand people column (online presence). A person opens their menu, as in the channel list. */
export function PeoplePanel({
  rows,
  className,
  openPersonId = null,
  onOpenPerson = noOpen,
}: {
  rows: { online: PersonRow[]; offline: PersonRow[] };
  className?: string;
  /** The person whose menu this column opened; null when none. */
  openPersonId?: number | null;
  onOpenPerson?: OpenPerson;
}) {
  return (
    <aside className={`people-col${className ? ` ${className}` : ""}`} aria-label={copy.people.title}>
      <Group
        title={copy.people.online(rows.online.length)}
        rows={rows.online}
        offline={false}
        openPersonId={openPersonId}
        onOpenPerson={onOpenPerson}
      />
      <Group
        title={copy.people.offline(rows.offline.length)}
        rows={rows.offline}
        offline
        openPersonId={openPersonId}
        onOpenPerson={onOpenPerson}
      />
    </aside>
  );
}

/**
 * The "Pessoas" button in the stage's top-right corner: lit while the column is open. Like the call's chat button,
 * its name stays "Pessoas" and `aria-pressed` carries the state; only the tooltip says what a click does.
 */
export function PeopleToggle({ open, onClick }: { open: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      className={`btn icon-btn people-toggle${open ? " lit" : ""}`}
      data-people-toggle=""
      aria-pressed={open}
      title={open ? copy.people.hide : copy.people.show}
      aria-label={copy.people.title}
      onClick={onClick}
    >
      <Icon name="people" size={20} />
    </button>
  );
}
