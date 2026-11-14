import type { ReactNode } from "react";
import type { RemoteVideoTrack } from "livekit-client";
import { copy } from "../copy";
import { Banner } from "./Banner";
import { Home } from "./Home";
import type { HomeView } from "./home-model";
import { Icon } from "./icons";
import { noticeOffersMicSettings } from "./listen-only";
import { MenuButton } from "./Menu";
import { MicSettingsButton } from "./MicSettingsButton";
import { Perch } from "./Perch";
import type { OpenPerson } from "./person-menu-model";
import { ShareGrid } from "./ShareGrid";
import { SHARE_MENU, stageMeta, type DockShare, type ShareCard, type Tile, type Tone } from "./shell-model";
import { DeafenButton, MicButton, type ShownAudio } from "./Sidebar";

export type StageProps = {
  inCall: boolean;
  /** Channel of the current call; null when not in one (or the channel is unknown). */
  channelName: string | null;
  status: { text: string; tone: Tone };
  tiles: Tile[];
  error: string | null;
  /** Why the call dropped without being asked to (until the next join). */
  dropText: string | null;
  /** The app is going back to the room after a drop: the banner text and its "Cancelar". */
  rejoin?: { text: string; onCancel: () => void } | null;
  /** Non-error note (e.g. the saved mic was gone and the default is in use). */
  notice: string | null;
  /** The update notice (`UpdateNotice`), after the note; null when there is none. */
  updateNotice: ReactNode | null;
  audio: ShownAudio;
  /** Receiving is blocked (server deafen): "Assistir" is disabled. */
  receiveBlocked?: boolean;
  /** Push-to-talk key name while push-to-talk is on (the mic pill says to hold it); else null. */
  pttKey: string | null;
  /** The person whose menu the perch opened; null when none. */
  openPersonId: number | null;
  onOpenPerson: OpenPerson;
  onToggleMute(): void;
  onToggleDeafen(): void;
  onLeave(): void;
  share: DockShare;
  onShareAction(action: "start" | "swap" | "stats" | "stop"): void;
  /** Shown names of the people watching my share (empty: none, or the share is not live). */
  viewerNames: readonly string[];
  /** Asked for audio but the picker gave none: the share runs video-only. */
  shareAudioMissing: boolean;
  onRestartShare(): void;
  /** Sharers (me included) and watched people who stopped sharing. */
  shareCards: ShareCard[];
  /** Subscribed share video per user id. */
  shareTracks: Map<number, RemoteVideoTrack>;
  windowHidden: boolean;
  /** My own capture track (self-preview thumbnail). */
  previewTrack: MediaStreamTrack | null;
  getShareVolume(userId: number): number;
  /** Stored outside React; the player's slider keeps its own state (and follows `getShareVolume` on a redraw). */
  onShareVolume(userId: number, pct: number): void;
  onWatch(userId: number): void;
  onUnwatch(userId: number): void;
  onFocusShare(userId: number): void;
  /** The share in video picture-in-picture (null = none). */
  detachedId: number | null;
  onDetach(userId: number | null): void;
  /** Opens the diagnostics panel: a watched share (user id) or my own (null). */
  onStats(userId: number | null): void;
  /** What the stage shows out of a call. */
  home: HomeView;
  /**
   * A chat that takes the stage: its band in place of the head (out of a call the room's band; in a call my call's
   * band, and no dock), its view in place of the home or the perch.
   */
  chat: { label: string; band: ReactNode; view: ReactNode } | null;
  /** While watching a share: my call's band in place of the head and the dock, the chat in a panel beside the video. */
  panel: { label: string; band: ReactNode; view: ReactNode } | null;
  /** In a call with the chat minimized: my room's chat button, in the head's top-right corner. */
  corner: ReactNode | null;
  /** The "Pessoas" button, before the corner in the head; null/absent = none (a server without presence). */
  peopleToggle?: ReactNode;
  /** The people column in the call's split (while watching a share), after the chat panel's slot. */
  peopleSplit?: ReactNode;
  onJoin(channelId: number): void;
  onOpenAdmin(): void;
  onOpenSettings(): void;
};

export function Stage(p: StageProps) {
  const watching = p.shareCards.some((c) => c.watched);
  // A watched person who stopped sharing is a placeholder: it does not make a screen live.
  const watchingLive = p.shareCards.some((c) => c.watched && c.sharing);
  const liveShares = p.shareCards.filter((c) => c.sharing).length;
  const meta = stageMeta(p.tiles.length, liveShares, watchingLive);
  const band = p.chat?.band ?? p.panel?.band ?? null;

  return (
    <main className="stage" aria-label={p.chat?.label ?? p.channelName ?? copy.shell.outOfCall}>
      {band === null && (!p.inCall || !watching) && <div className="stars" />}
      {band !== null ? (
        band
      ) : (
        <header className={`stage-head${p.inCall ? " in-call" : ""}`}>
          {p.channelName !== null && <h2>{p.channelName}</h2>}
          {p.inCall && meta !== null && <span className="stage-meta">{meta}</span>}
          <span role="status" className={`net ${p.status.tone}`}>
            <i aria-hidden="true" />
            {p.status.text}
          </span>
          <span className="grow" />
          {p.peopleToggle}
          {p.inCall && p.corner}
        </header>
      )}

      <div className={`stage-body${p.chat !== null ? " with-chat" : ""}`}>
        {p.error && (
          <div className="stage-banner">
            <Banner text={p.error} />
          </div>
        )}
        {p.dropText && (
          <div className="stage-banner">
            <Banner text={p.dropText} />
          </div>
        )}
        {p.rejoin && (
          <div className="stage-banner">
            <Banner
              tone="info"
              text={p.rejoin.text}
              action={
                <button type="button" className="btn" onClick={p.rejoin.onCancel}>
                  {copy.stage.rejoin.cancel}
                </button>
              }
            />
          </div>
        )}
        {p.notice && (
          <div className="stage-banner">
            <Banner
              tone="info"
              text={p.notice}
              action={noticeOffersMicSettings(p.notice) ? <MicSettingsButton /> : undefined}
            />
          </div>
        )}
        {p.updateNotice !== null && <div className="stage-banner">{p.updateNotice}</div>}
        {p.shareAudioMissing && (
          <div className="stage-banner">
            <Banner
              tone="info"
              text={copy.share.audioMissing}
              action={
                <button type="button" className="btn" onClick={p.onRestartShare}>
                  {copy.share.restart}
                </button>
              }
            />
          </div>
        )}
        {p.chat !== null ? (
          p.chat.view
        ) : !p.inCall ? (
          <Home view={p.home} onJoin={p.onJoin} onOpenAdmin={p.onOpenAdmin} onOpenSettings={p.onOpenSettings} />
        ) : (
          // The split is there in every in-call state, so the panel opening or closing never remounts a player.
          <div className={`call-split${watching ? " watching" : ""}${p.panel !== null ? " with-panel" : ""}${p.peopleSplit ? " with-people" : ""}`}>
            <div className={`call-area${watching ? " watching" : p.shareCards.length > 0 ? " railed" : ""}`}>
              <ShareGrid
                cards={p.shareCards}
                tracks={p.shareTracks}
                windowHidden={p.windowHidden}
                previewTrack={p.previewTrack}
                getShareVolume={p.getShareVolume}
                onShareVolume={p.onShareVolume}
                onWatch={p.onWatch}
                receiveBlocked={p.receiveBlocked === true}
                onUnwatch={p.onUnwatch}
                onFocus={p.onFocusShare}
                detachedId={p.detachedId}
                onDetach={p.onDetach}
                onStats={p.onStats}
              />
              <div className="perch-place">
                <Perch
                  tiles={p.tiles}
                  openPersonId={p.openPersonId}
                  onOpenPerson={p.onOpenPerson}
                  windowHidden={p.windowHidden}
                  strip={watching}
                />
              </div>
            </div>
            {p.panel !== null && (
              <aside className="chat-panel" aria-label={p.panel.label}>
                {p.panel.view}
              </aside>
            )}
            {p.peopleSplit}
          </div>
        )}
      </div>

      {p.inCall && band === null && (
        <div className="dock">
          <MicButton
            audio={p.audio}
            onClick={p.onToggleMute}
            className="btn dock-mic"
            label={
              p.audio.micMissing && !p.audio.micLocked
                ? copy.stage.dock.noMic
                : p.pttKey && !p.audio.micMuted
                  ? copy.stage.dock.pttHint(p.pttKey)
                  : copy.stage.dock.mic
            }
          />
          <DeafenButton
            audio={p.audio}
            onClick={p.onToggleDeafen}
            className="btn"
            label={copy.stage.dock.audio}
          />
          {p.share.kind === "live" ? (
            <MenuButton
              label={copy.stage.dock.sharing}
              icon="screen"
              className="btn live"
              items={SHARE_MENU}
              onSelect={p.onShareAction}
            />
          ) : (
            <button
              type="button"
              className="btn"
              disabled={p.share.disabled}
              onClick={() => p.onShareAction("start")}
            >
              <Icon name="screen" />
              {p.share.label}
            </button>
          )}
          {p.share.kind === "live" && p.viewerNames.length > 0 && (
            <span
              className="viewers"
              title={copy.stage.dock.viewers(p.viewerNames.join(", "))}
              aria-label={copy.stage.dock.viewers(p.viewerNames.join(", "))}
            >
              <Icon name="eye" />
              {p.viewerNames.length}
            </span>
          )}
          <span className="dock-sep" aria-hidden="true" />
          <button type="button" className="btn leave" aria-label={copy.stage.dock.leaveLabel} onClick={p.onLeave}>
            <Icon name="leave" />
            {copy.stage.dock.leave}
          </button>
        </div>
      )}
    </main>
  );
}
