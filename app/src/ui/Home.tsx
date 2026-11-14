import { useEffect, useState, type ReactNode } from "react";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { AWAY_GRACE_MS, type HomeRoom, type HomeView } from "./home-model";
import { Logo } from "./Logo";

export type HomeProps = {
  view: HomeView;
  onJoin(channelId: number): void;
  onOpenAdmin(): void;
};

/** The stage out of a call: where everyone is. */
export function Home({ view, onJoin, onOpenAdmin }: HomeProps) {
  if (view.kind === "loading") return null;
  if (view.kind === "away") return <HomeAwayAfterGrace rooms={view.rooms} />;
  if (view.kind === "no-rooms") {
    return (
      <HomeLayout>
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
    <HomeLayout>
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

/** False until `ms` have passed since the component mounted. */
function useElapsed(ms: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return elapsed;
}

// Mounted only while away (`connecting` and `offline` are one kind), so the grace counts from the moment the home lost
// its connection or opened without one, and a reconnect resets it.
function HomeAwayAfterGrace({ rooms }: { rooms: HomeRoom[] | null }) {
  return useElapsed(AWAY_GRACE_MS) ? <HomeAway rooms={rooms} /> : null;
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
      {rooms !== null && (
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

function HomeLayout({ children }: { children: ReactNode }) {
  return (
    <div className="home">
      <div className="home-text">{children}</div>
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
