import { copy } from "../copy";

/** Admin page in the stage area. Placeholder: Task 14c fills channels, invites and users. */
export function AdminPage({ onClose }: { onClose(): void }) {
  return (
    <main className="page" aria-label={copy.admin.title}>
      <div className="page-wrap">
        <header>
          <div>
            <h1>{copy.admin.title}</h1>
            <p>{copy.admin.subtitle}</p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {copy.admin.close}
          </button>
        </header>
        <p className="hint">{copy.admin.soon}</p>
      </div>
    </main>
  );
}
