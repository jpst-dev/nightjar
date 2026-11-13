import { copy } from "../copy";
import { Avatar } from "./Avatar";
import type { PersonRow } from "./people-model";

function Group({ title, rows, offline }: { title: string; rows: PersonRow[]; offline: boolean }) {
  return (
    <section className="people-group">
      <h3 className="people-head">{title}</h3>
      <ul className="people-list">
        {rows.map((r) => (
          <li key={r.id} className={`people-row${offline ? " is-offline" : ""}`}>
            <Avatar id={r.id} name={r.name} size="sm" status={r.shown} />
            <span className="people-text">
              <span className="people-name">{r.name}</span>
              {r.line !== null && <span className="people-line">{r.line}</span>}
            </span>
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
