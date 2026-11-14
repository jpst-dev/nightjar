import { useEffect, useState, type ReactElement } from "react";
import { copy } from "../copy";
import type { WindowControls } from "../lib/window-controls";
import { Icon } from "./icons";
import { windowButtons, type WindowButton } from "./titlebar-model";

/**
 * Whether the window buttons are Tab stops. False: Alt+Space opens the system menu on the
 * undecorated window (frameless-window check), so the buttons stay pointer-only.
 */
export const IN_TAB_ORDER = false;

/** The 32 px strip with the window controls; null outside Tauri. `tag`: the test build's "TESTE · <commit>". */
export function TitleBar({
  wide,
  controls,
  tag,
}: {
  wide: boolean;
  controls: WindowControls | null;
  tag?: string | null;
}): ReactElement | null {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!controls) return;
    return controls.watchMaximized(setMaximized);
  }, [controls]);

  if (!controls) return null;
  return (
    <div className={wide ? "titlebar wide" : "titlebar"} data-tauri-drag-region="">
      {tag && <span className="build-tag">{tag}</span>}
      <div className="win-ctl" role="group" aria-label={copy.window.group}>
        {windowButtons(maximized).map((b) => (
          <WinButton key={b.action} button={b} onPress={() => controls[b.action]()} />
        ))}
      </div>
    </div>
  );
}

/**
 * One window control. Like a native caption button it never takes the focus: a press leaves it where it was
 * (the composer, an open dialog), so Space/Enter cannot repeat the window action.
 */
export function WinButton({ button: b, onPress }: { button: WindowButton; onPress: () => void }): ReactElement {
  return (
    <button
      type="button"
      className={b.close ? "win-btn close" : "win-btn"}
      title={b.label}
      aria-label={b.label}
      tabIndex={IN_TAB_ORDER ? undefined : -1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
    >
      <span className="win-face">
        <Icon name={b.icon} size={12} />
      </span>
    </button>
  );
}
