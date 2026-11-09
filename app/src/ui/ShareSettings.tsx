import { useSyncExternalStore } from "react";
import type { ShareSettings } from "@api/ShareSettings";
import { copy } from "../copy";
import { effectiveCodec } from "../share/options";
import type { SettingsStore } from "../settings/settings";
import { CodecPicker } from "./CodecPicker";

/** "Compartilhamento": the screen-share codec (saved in the settings store). */
export function ShareSettingsSection({ share, settings }: { share: ShareSettings | null; settings: SettingsStore }) {
  const s = useSyncExternalStore(settings.subscribe, settings.get);
  if (!share) {
    return (
      <section>
        <p className="hint">{copy.share.waitingServer}</p>
      </section>
    );
  }
  return (
    <section>
      <div className="toggle-row">
        <div>
          <div className="legend">{copy.share.codec}</div>
          <div className="hint">{copy.share.codecExplain}</div>
        </div>
        <CodecPicker
          share={share}
          codec={effectiveCodec(s.shareCodec, share)}
          onCodec={(c) => settings.save({ ...settings.get(), shareCodec: c })}
        />
      </div>
    </section>
  );
}
