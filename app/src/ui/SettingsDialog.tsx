import { useEffect, useRef, useState } from "react";
import { copy } from "../copy";

type Section = "voice" | "account";

/**
 * Settings dialog shell (nav + body). Task 14b fills "Voz e áudio" and "Conta";
 * until then "Conta" only holds "Sair".
 */
export function SettingsDialog({ onClose, onLogout }: { onClose(): void; onLogout(): void }) {
  const [section, setSection] = useState<Section>("voice");
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const title = section === "voice" ? copy.settings.voice : copy.settings.account;
  const item = (s: Section, label: string) => (
    <button type="button" aria-current={section === s ? "page" : undefined} onClick={() => setSection(s)}>
      {label}
    </button>
  );

  return (
    <div
      className="scrim"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-label={copy.settings.title}>
        <nav className="set-nav">
          <h2>{copy.settings.title}</h2>
          {item("voice", copy.settings.voice)}
          {item("account", copy.settings.account)}
        </nav>
        <div className="set-body">
          <header>
            <h2>{title}</h2>
            <button ref={closeRef} type="button" className="btn btn-ghost" onClick={onClose}>
              {copy.settings.close}
            </button>
          </header>
          <section>
            {section === "voice" ? (
              <p className="hint">{copy.settings.soon}</p>
            ) : (
              <button type="button" className="btn" onClick={onLogout}>
                {copy.main.logout}
              </button>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
