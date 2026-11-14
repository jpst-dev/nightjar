import type { ReactNode } from "react";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import type { HomeRoom, HomeView } from "./home-model";
import { Logo } from "./Logo";

export type HomeProps = {
  view: HomeView;
  onJoin(channelId: number): void;
  onOpenAdmin(): void;
};

/** The stage out of a call: where everyone is. */
export function Home({ view, onJoin, onOpenAdmin }: HomeProps) {
  if (view.kind === "loading" || view.kind === "away") return null;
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

function RoomRow({ room, onJoin }: { room: HomeRoom; onJoin(channelId: number): void }) {
  return (
    <li className="home-room">
      <span className="name">{room.name}</span>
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
      <button type="button" className="btn" aria-label={copy.shell.join(room.name)} onClick={() => onJoin(room.id)}>
        {copy.home.join}
      </button>
    </li>
  );
}
