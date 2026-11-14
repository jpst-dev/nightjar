import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { copy } from "../copy";
import type { ConnectionStatus } from "../lib/ws";
import { loadSession } from "../settings/settings";
import { Avatar } from "./Avatar";
import { Banner } from "./Banner";
import { createAwayGrace, withoutMe, type HomeRoom, type HomeView } from "./home-model";
import { Logo } from "./Logo";
import { dismissMicNudge, shouldShowMicNudge } from "./mic-nudge";

export type HomeProps = {
  view: HomeView;
  onJoin(channelId: number): void;
  onOpenAdmin(): void;
  /** Opens Configurações (it opens on "Voz e áudio"). */
  onOpenSettings(): void;
};

/** The stage out of a call: where everyone is. */
export function Home({ view, onJoin, onOpenAdmin, onOpenSettings }: HomeProps) {
  const away = view.kind === "away";
  const awayShown = useAwayGrace(away ? view.status : "online", away && view.rooms !== null);
  if (view.kind === "loading") return null;
  if (view.kind === "away") return awayShown ? <HomeAway rooms={withoutMe(view.rooms, savedUserId())} /> : null;
  const nudge = <MicNudge onOpenSettings={onOpenSettings} />;
  if (view.kind === "no-rooms") {
    return (
      <HomeLayout nudge={nudge}>
        <h1>{copy.home.noRooms}</h1>
        {view.isAdmin ? (
          <button type="button" className="btn btn-primary home-main" onClick={onOpenAdmin}>
            {copy.home.createRoom}
          </button>
        ) : (
          <p>{copy.home.askAdmin}</p>
        )}
      </HomeLayout>
    );
  }
  return (
    <HomeLayout nudge={nudge}>
      <h1>{view.headline}</h1>
      {view.line !== null && <p>{view.line}</p>}
      <button type="button" className="btn btn-primary home-main" onClick={() => onJoin(view.primary.id)}>
        {copy.shell.join(view.primary.name)}
      </button>
      {view.others.length > 0 && (
        <ul className="home-rooms">
          {view.others.map((room) => (
            <RoomRow key={room.id} room={room} onJoin={onJoin} />
          ))}
        </ul>
      )}
    </HomeLayout>
  );
}

/** `createAwayGrace` for the life of the home (the rules live there). */
function useAwayGrace(status: ConnectionStatus, known: boolean): boolean {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [grace] = useState(() => createAwayGrace(rerender));
  useEffect(() => grace.update(status, known), [grace, status, known]);
  useEffect(() => () => grace.dispose(), [grace]);
  return grace.shown();
}

// Shell does not hand the home my id (D2 stays out of `Shell.tsx`); the saved session is the signed-in user.
function savedUserId(): number | null {
  try {
    return loadSession(window.localStorage)?.userId ?? null;
  } catch {
    return null;
  }
}

/**
 * No connection: what to check, and the last known rooms, read-only. Nothing is focusable and nothing is a live
 * region: the stage head is already the status line.
 */
export function HomeAway({ rooms }: { rooms: HomeRoom[] | null }) {
  return (
    <HomeLayout>
      <h1>{copy.home.away.title}</h1>
      <p>{copy.home.away.hint}</p>
      {rooms !== null && rooms.length > 0 && (
        <>
          <p className="home-caption">{copy.home.away.lastList}</p>
          <ul className="home-rooms stale">
            {rooms.map((room) => (
              <li key={room.id} className="home-room">
                <span className="name">{room.name}</span>
                <RoomWho room={room} />
              </li>
            ))}
          </ul>
        </>
      )}
    </HomeLayout>
  );
}

function storageOrNull(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * One-time pointer to "Testar microfone" after the first login on this PC (`mic-nudge.ts`).
 * Starts nothing by itself; either button ends it for good. "Agora não" hands the focus to the
 * home's main button, so it never falls to the page.
 */
export function MicNudge({ onOpenSettings, initiallyShown }: { onOpenSettings(): void; initiallyShown?: boolean }) {
  const [shown, setShown] = useState(() => {
    if (initiallyShown !== undefined) return initiallyShown;
    const s = storageOrNull();
    return s !== null && shouldShowMicNudge(s);
  });
  const ref = useRef<HTMLDivElement>(null);
  if (!shown) return null;
  const end = () => {
    const s = storageOrNull();
    if (s !== null) dismissMicNudge(s);
    setShown(false);
  };
  return (
    <div className="home-nudge" ref={ref}>
      <Banner
        tone="info"
        text={copy.home.micNudge.text}
        action={
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                end();
                onOpenSettings();
              }}
            >
              {copy.home.micNudge.open}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                const main = ref.current?.closest(".home-text")?.querySelector<HTMLElement>(".home-main");
                end();
                main?.focus();
              }}
            >
              {copy.home.micNudge.dismiss}
            </button>
          </>
        }
      />
    </div>
  );
}

function HomeLayout({ children, nudge }: { children: ReactNode; nudge?: ReactNode }) {
  return (
    <div className="home">
      <div className="home-text">
        {nudge}
        {children}
      </div>
      <span className="home-logo">
        <Logo variant="symbol" size={230} />
      </span>
    </div>
  );
}

function RoomWho({ room }: { room: HomeRoom }) {
  return (
    <span className="who">
      {room.people.length === 0
        ? copy.home.empty
        : room.people.map((p) => (
            <span key={p.id} className="home-person">
              <Avatar id={p.id} name={p.name} size="sm" photo={p.photo} />
              {p.name}
            </span>
          ))}
    </span>
  );
}

function RoomRow({ room, onJoin }: { room: HomeRoom; onJoin(channelId: number): void }) {
  return (
    <li className="home-room">
      <span className="name">{room.name}</span>
      <RoomWho room={room} />
      <button type="button" className="btn" aria-label={copy.shell.join(room.name)} onClick={() => onJoin(room.id)}>
        {copy.home.join}
      </button>
    </li>
  );
}
