import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ShareSettings } from "@api/ShareSettings";
import { copy } from "../copy";
import type { Api } from "../lib/api";
import type { SettingsStore } from "../settings/settings";
import type { UpdateController } from "../update/controller";
import type { Hotkeys } from "../voice/hotkeys";
import type { Ptt } from "../voice/ptt";
import type { Call } from "../voice/room";
import { AccountSettings } from "./AccountSettings";
import { Icon, type IconName } from "./icons";
import { trapTab, useEscapeLayer } from "./layers";
import { ShareSettingsSection } from "./ShareSettings";
import { afterCheck, checkLine, type CheckUi } from "./update-model";
import { VoiceSettings } from "./VoiceSettings";

type Section = "voice" | "sharing" | "account";

export type SettingsDialogProps = {
  call: Call;
  api: Api;
  settings: SettingsStore;
  /** Push-to-talk; null outside Tauri. */
  ptt: Ptt | null;
  /** The mute and deafen hotkeys; null (or left out) outside Tauri. */
  hotkeys?: Hotkeys | null;
  /** Server share settings; null until the first server state arrives. */
  share: ShareSettings | null;
  /** Must be stable (it is the dialog's Escape layer). */
  onClose(): void;
  onLogout(): void;
  /** "Ouvir exemplo" in Voz e áudio. */
  onPreviewSound(): void;
  /** The version and "Procurar atualização" in the navigation foot. */
  update: UpdateController;
};

/** Modal settings: traps Tab, owns Escape while on top, returns focus to its opener. */
export function SettingsDialog({
  call,
  api,
  settings,
  ptt,
  hotkeys = null,
  share,
  onClose,
  onLogout,
  onPreviewSound,
  update,
}: SettingsDialogProps) {
  const [section, setSection] = useState<Section>("voice");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeLayer(onClose);
  const info = useSyncExternalStore(update.subscribe, update.get, update.get);
  const [checkUi, setCheckUi] = useState<CheckUi>("idle");
  const checkText = checkLine(checkUi, "settings");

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

  const title = { voice: copy.settings.voice, sharing: copy.settings.sharing, account: copy.settings.account }[section];
  const item = (s: Section, label: string, icon: IconName) => (
    <button type="button" aria-current={section === s ? "page" : undefined} onClick={() => setSection(s)}>
      <Icon name={icon} size={16} />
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
          {item("voice", copy.settings.voice, "mic")}
          {item("sharing", copy.settings.sharing, "screen")}
          {item("account", copy.settings.account, "user")}
          {info.version !== "" && (
            <div className="set-nav-foot">
              <span className="small">{copy.update.version(info.version)}</span>
              {info.enabled && (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={checkUi === "searching"}
                    onClick={() => {
                      setCheckUi("searching");
                      void update.checkNow().then((r) => setCheckUi(afterCheck(r, "settings")));
                    }}
                  >
                    {copy.update.checkNow}
                  </button>
                  {checkText && (
                    <p className="hint" role="status">
                      {checkText}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </nav>
        <div className="set-body">
          <header>
            <h2>{title}</h2>
            <button
              ref={closeRef}
              type="button"
              className="btn icon-btn"
              aria-label={copy.settings.close}
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </header>
          {section === "voice" ? (
            <VoiceSettings
              call={call}
              settings={settings}
              ptt={ptt}
              hotkeys={hotkeys}
              onPreviewSound={onPreviewSound}
            />
          ) : section === "sharing" ? (
            <ShareSettingsSection share={share} settings={settings} />
          ) : (
            <AccountSettings api={api} onLogout={onLogout} />
          )}
        </div>
      </div>
    </div>
  );
}
