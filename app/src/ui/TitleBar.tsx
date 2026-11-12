import { useEffect, useState, type ReactElement } from "react";
import { copy } from "../copy";
import type { WindowControls } from "../lib/window-controls";
import { Icon } from "./icons";
import { windowButtons } from "./titlebar-model";

/**
 * Whether the window buttons are Tab stops. False: Alt+Space opens the system menu on the
 * undecorated window (frameless-window check), so the buttons stay pointer-only.
 */
export const IN_TAB_ORDER = false;

/** The 32 px strip with the window controls; null outside Tauri. */
export function TitleBar({ wide, controls }: { wide: boolean; controls: WindowControls | null }): ReactElement | null {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!controls) return;
    return controls.watchMaximized(setMaximized);
  }, [controls]);

  if (!controls) return null;
  return (
    <div className={wide ? "titlebar wide" : "titlebar"} data-tauri-drag-region="">
      <div className="win-ctl" role="group" aria-label={copy.window.group}>
        {windowButtons(maximized).map((b) => (
          <button
            key={b.action}
            type="button"
            className={b.close ? "win-btn close" : "win-btn"}
            title={b.label}
            aria-label={b.label}
            tabIndex={IN_TAB_ORDER ? undefined : -1}
            onClick={() => controls[b.action]()}
          >
            <span className="win-face">
              <Icon name={b.icon} size={12} />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
