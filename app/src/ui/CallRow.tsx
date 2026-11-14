import { copy } from "../copy";
import type { NoiseMode } from "../settings/settings";
import { Icon } from "./icons";
import { MenuButton } from "./Menu";
import { NOISE, noiseMenuItems } from "./settings-model";
import type { DockShare, Tone } from "./shell-model";
import { SHARE_MENU } from "./Stage";

export type CallRowProps = {
  status: { text: string; full: string; tone: Tone };
  /** Only the call row announces the connection, and only when no head or band on screen does. */
  announce: boolean;
  room: string;
  share: DockShare;
  noiseMode: NoiseMode;
  onBackToCall(): void;
  onShareAction(action: "start" | "swap" | "stats" | "stop"): void;
  onNoiseMode(mode: NoiseMode): void;
  onLeave(): void;
};

/**
 * My call on top of my bar (design "C2"): the connection, the room (a click goes back to the call), and the
 * share, noise and "Sair" buttons. Out of a call the bar has no such row.
 */
export function CallRow(p: CallRowProps) {
  return (
    <div className="call-row" role="group" aria-label={copy.shell.callRow.label}>
      <div className="call-info">
        <span role={p.announce ? "status" : undefined} className={`call-net ${p.status.tone}`} title={p.status.full}>
          <i aria-hidden="true" />
          <span className="call-net-text">{p.status.text}</span>
        </span>
        <button type="button" className="call-room" title={copy.shell.callRow.backToCall}
          aria-label={`${copy.shell.callRow.backToCall}: ${p.room}`}
          onClick={p.onBackToCall}>
          {p.room}
        </button>
      </div>
      {p.share.kind === "live" ? (
        <MenuButton
          label={copy.stage.dock.sharing}
          icon="screen"
          iconOnly
          className="btn icon-btn live"
          items={SHARE_MENU}
          onSelect={p.onShareAction}
        />
      ) : (
        <button
          type="button"
          className="btn icon-btn"
          title={p.share.label}
          aria-label={p.share.label}
          disabled={p.share.disabled}
          onClick={() => p.onShareAction("start")}
        >
          <Icon name="screen" />
        </button>
      )}
      <MenuButton
        label={`${copy.voiceSettings.noise}: ${NOISE[p.noiseMode].label}`}
        icon="noise"
        iconOnly
        className="btn icon-btn"
        items={noiseMenuItems(p.noiseMode)}
        onSelect={p.onNoiseMode}
      />
      <button
        type="button"
        className="btn icon-btn call-leave"
        title={copy.stage.dock.leaveLabel}
        aria-label={copy.stage.dock.leaveLabel}
        onClick={p.onLeave}
      >
        <Icon name="leave" />
      </button>
    </div>
  );
}
