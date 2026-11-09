import { useEffect, useRef, useState } from "react";
import { copy } from "../copy";
import type { Api } from "../lib/api";
import type { SettingsStore } from "../settings/settings";
import type { Call } from "../voice/room";
import { AccountSettings } from "./AccountSettings";
import { trapTab, useEscapeLayer } from "./layers";
import { VoiceSettings } from "./VoiceSettings";

type Section = "voice" | "account";

export type SettingsDialogProps = {
  call: Call;
  api: Api;
  settings: SettingsStore;
  /** Must be stable (it is the dialog's Escape layer). */
  onClose(): void;
  onLogout(): void;
};

/** Modal settings: traps Tab, owns Escape while on top, returns focus to its opener. */
export function SettingsDialog({ call, api, settings, onClose, onLogout }: SettingsDialogProps) {
  const [section, setSection] = useState<Section>("voice");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeLayer(onClose);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    // Focus that lands outside (e.g. a click-through) comes back into the dialog.
    const onFocusIn = (e: FocusEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) closeRef.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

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
      <div
        ref={dialogRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={copy.settings.title}
        onKeyDown={(e) => {
          if (dialogRef.current) trapTab(dialogRef.current, e);
        }}
      >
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
          {section === "voice" ? (
            <VoiceSettings call={call} settings={settings} />
          ) : (
            <AccountSettings api={api} onLogout={onLogout} />
          )}
        </div>
      </div>
    </div>
  );
}
