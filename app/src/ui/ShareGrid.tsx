import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RemoteVideoTrack } from "livekit-client";
import { copy } from "../copy";
import { Icon } from "./icons";
import { SharePlayer } from "./SharePlayer";
import { PIP_GRACE_MS, pipPhase, type ShareCard } from "./shell-model";

export type ShareGridProps = {
  cards: ShareCard[];
  tracks: Map<number, RemoteVideoTrack>;
  /** The app window is minimized/hidden: the self-preview stops drawing. */
  windowHidden: boolean;
  /** My own capture track (self-preview), if sharing. */
  previewTrack: MediaStreamTrack | null;
  getShareVolume(userId: number): number;
  onShareVolume(userId: number, pct: number): void;
  onWatch(userId: number): void;
  onUnwatch(userId: number): void;
  onFocus(userId: number): void;
  /** The share shown in Document PiP (null = none). */
  detachedId: number | null;
  onDetach(userId: number | null): void;
  onStats(userId: number): void;
};

const PIP_SIZE = { width: 960, height: 540 };

/** Copies the app's styles into the PiP document (same tokens and classes as the main window). */
function copyStyles(from: Document, to: Document) {
  for (const sheet of Array.from(from.styleSheets)) {
    try {
      const style = to.createElement("style");
      style.textContent = Array.from(sheet.cssRules, (r) => r.cssText).join("\n");
      to.head.append(style);
    } catch {
      // Cross-origin sheet: link it instead.
      if (sheet.href) {
        const link = to.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet.href;
        to.head.append(link);
      }
    }
  }
}

/**
 * One Document PiP window at a time. `open` must run inside the click handler (the API needs the
 * user activation). The previous window is closed first rather than relying on Chromium's
 * implicit replace; `pagehide` (the user closing it) reports `onDetach(null)`.
 */
function usePip(onDetach: (id: number | null) => void) {
  const [win, setWin] = useState<Window | null>(null);
  const cur = useRef<Window | null>(null);
  const report = useRef(onDetach);
  report.current = onDetach;

  // `reset`: also clear the detached id, so it never stays stale (not when a new window replaces
  // this one: `open` sets the new id itself).
  const close = useCallback((reset = true) => {
    const w = cur.current;
    cur.current = null;
    setWin(null);
    if (w && !w.closed) w.close();
    if (reset && w) report.current(null);
  }, []);

  const open = useCallback(
    (id: number) => {
      const api = window.documentPictureInPicture;
      if (!api) return;
      close(false);
      api
        .requestWindow(PIP_SIZE)
        .then((w) => {
          copyStyles(document, w.document);
          w.document.documentElement.classList.add("pip-doc");
          w.document.title = "Pátio";
          w.addEventListener("pagehide", () => {
            if (cur.current !== w) return; // closed by us (replace / stop)
            cur.current = null;
            setWin(null);
            report.current(null);
          });
          cur.current = w;
          setWin(w);
          report.current(id);
        })
        .catch((e: unknown) => {
          console.warn("Document PiP failed", e);
          report.current(null);
        });
    },
    [close],
  );

  // Unmounted (e.g. the admin page replaces the stage): the PiP closes and nothing stays
  // detached, so a minimized window does not keep that share's video subscribed.
  useEffect(() => () => close(), [close]);
  return { win, open, close };
}

/** Watched shares in a grid: the focused one large, the rest (and unwatched cards) in a side rail. */
export function ShareGrid(p: ShareGridProps) {
  const pip = usePip(p.onDetach);
  const canDetach = typeof window !== "undefined" && !!window.documentPictureInPicture;
  const detached = p.cards.find((c) => c.id === p.detachedId && c.watched && !c.isMe);
  // The PiP keeps the name while the card is gone for a moment (my own reconnect).
  const pipName = useRef("");
  if (detached) pipName.current = detached.name;
  const phase = pipPhase(p.detachedId, detached);
  const { close: closePip } = pip;
  // Unwatched / left the call: the PiP goes away now. The share gone (a republish, a
  // reconnect): it waits PIP_GRACE_MS, then goes away unless the share came back.
  useEffect(() => {
    if (phase === "close") closePip();
    if (phase !== "grace") return;
    const t = setTimeout(() => closePip(), PIP_GRACE_MS);
    return () => clearTimeout(t);
  }, [phase, closePip]);
  const watched = p.cards.filter((c) => c.watched);
  const main = watched.find((c) => c.focused) ?? watched[0] ?? null;
  const rail = p.cards.filter((c) => c !== main);

  const render = (c: ShareCard, compact: boolean) => {
    if (c.isMe) return <SelfCard key={c.id} track={p.previewTrack} hidden={p.windowHidden} />;
    if (!c.watched) return <ShareTeaser key={c.id} card={c} onWatch={() => p.onWatch(c.id)} />;
    if (c.id === p.detachedId && pip.win) {
      return <DetachedCard key={c.id} card={c} onBack={() => p.onDetach(null)} />;
    }
    if (!c.sharing) {
      return <StoppedCard key={c.id} name={c.name} action={copy.share.unwatch} onAction={() => p.onUnwatch(c.id)} />;
    }
    return (
      <SharePlayer
        key={c.id}
        name={c.name}
        track={p.tracks.get(c.id) ?? null}
        compact={compact}
        audio={c.audio}
        initialVolume={p.getShareVolume(c.id)}
        onVolume={(pct) => p.onShareVolume(c.id, pct)}
        onFocus={() => p.onFocus(c.id)}
        onUnwatch={() => p.onUnwatch(c.id)}
        onDetach={canDetach ? () => pip.open(c.id) : undefined}
        onStats={() => p.onStats(c.id)}
      />
    );
  };

  const portal =
    phase !== "close" && pip.win
      ? createPortal(
          detached && phase === "show" ? (
            <SharePlayer
              name={detached.name}
              track={p.tracks.get(detached.id) ?? null}
              compact={false}
              audio={detached.audio}
              initialVolume={p.getShareVolume(detached.id)}
              onVolume={(pct) => p.onShareVolume(detached.id, pct)}
              onFocus={() => {}}
              onUnwatch={() => {}}
              onBack={() => p.onDetach(null)}
            />
          ) : (
            <StoppedCard name={pipName.current} pip action={copy.share.bringBack} onAction={() => p.onDetach(null)} />
          ),
          pip.win.document.body,
        )
      : null;

  // My own full reconnect empties the cards: the open PiP still shows its StoppedCard meanwhile.
  if (p.cards.length === 0) return portal;

  if (main === null) {
    return (
      <div className="share-grid cards-only">
        {p.cards.map((c) => render(c, false))}
        {portal}
      </div>
    );
  }
  return (
    <div className={`share-grid${rail.length === 0 ? " solo" : ""}`}>
      <div className="share-main">{render(main, false)}</div>
      {rail.length > 0 && <div className="share-rail">{rail.map((c) => render(c, true))}</div>}
      {portal}
    </div>
  );
}

function DetachedCard({ card, onBack }: { card: ShareCard; onBack(): void }) {
  return (
    <div className="share-card detached">
      {card.sharing && (
        <span className="live-mark">
          <Icon name="screen" size={13} />
          {copy.share.live}
        </span>
      )}
      <span className="nm">{card.name}</span>
      <span className="detached-note">{copy.share.detached}</span>
      <button type="button" className="pill" onClick={onBack}>
        {copy.share.bringBack}
      </button>
    </div>
  );
}

function ShareTeaser({ card, onWatch }: { card: ShareCard; onWatch(): void }) {
  return (
    <div className="share-card">
      <span className="live-mark">
        <Icon name="screen" size={13} />
        {copy.share.live}
      </span>
      <span className="nm">{card.name}</span>
      <button type="button" className="btn watch" onClick={onWatch}>
        {copy.share.watch}
      </button>
    </div>
  );
}

/** A watched share that is not live; `pip`: shown inside the Document PiP window. */
function StoppedCard(p: { name: string; pip?: boolean; action: string; onAction(): void }) {
  return (
    <div className={`share-card stopped${p.pip ? " pip" : ""}`}>
      <span className="stopped-icon">
        <Icon name="screen" size={20} />
      </span>
      <span className="nm">{copy.share.stopped(p.name)}</span>
      <button type="button" className="pill" onClick={p.onAction}>
        {p.action}
      </button>
    </div>
  );
}

/** My own share: a small thumbnail of the local capture (drawn only, never encoded again). */
function SelfCard({ track, hidden }: { track: MediaStreamTrack | null; hidden: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !track || hidden) return;
    el.srcObject = new MediaStream([track]);
    return () => {
      el.srcObject = null;
    };
  }, [track, hidden]);
  return (
    <div className="share-card self">
      <span className="live-mark">
        <Icon name="screen" size={13} />
        {copy.share.live}
      </span>
      <span className="nm">{copy.share.youSharing}</span>
      {track && <video ref={ref} className="self-preview" autoPlay playsInline muted aria-hidden="true" />}
    </div>
  );
}
