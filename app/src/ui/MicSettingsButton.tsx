import { copy } from "../copy";
import { openMicSettings } from "../lib/mic-settings";

/** "Abrir configurações do Windows": opens the fixed Windows microphone privacy page (shown only for a blocked mic). */
export function MicSettingsButton({ onOpen = openMicSettings }: { onOpen?: () => void | Promise<void> }) {
  return (
    <button type="button" className="btn" onClick={() => void onOpen()}>
      {copy.shell.openMicSettings}
    </button>
  );
}
