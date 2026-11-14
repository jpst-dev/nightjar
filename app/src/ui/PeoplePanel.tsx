import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import type { PersonRow } from "./people-model";
import { statusMarks } from "./shell-model";
import { StatusMarks } from "./Sidebar";

function Group({ title, rows, offline }: { title: string; rows: PersonRow[]; offline: boolean }) {
  return (
    <section className="people-group">
      <h3 className="people-head">{title}</h3>
      <ul className="people-list">
        {rows.map((r) => (
          <li key={r.id} className={`people-row${offline ? " is-offline" : ""}`} title={`@${r.login}`}>
            <Avatar id={r.id} name={r.name} size="sm" status={r.shown} photo={r.photo} />
            <span className="people-text">
              <span className="people-name">{r.name}</span>
              {r.line !== null && <span className="people-line">{r.line}</span>}
            </span>
            <StatusMarks
              marks={statusMarks({ micMuted: false, deafened: false, serverMuted: r.serverMuted, serverDeafened: r.serverDeafened }).icons}
            />
            <span className="sr-only">{copy.status[r.shown]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The right-hand people column (online presence). Presentational: no action on a person. */
export function PeoplePanel({
  rows,
  className,
}: {
  rows: { online: PersonRow[]; offline: PersonRow[] };
  className?: string;
}) {
  return (
    <aside className={`people-col${className ? ` ${className}` : ""}`} aria-label={copy.people.title}>
      <Group title={copy.people.online(rows.online.length)} rows={rows.online} offline={false} />
      <Group title={copy.people.offline(rows.offline.length)} rows={rows.offline} offline />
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
