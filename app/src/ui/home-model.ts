// View model of the out-of-call screen (pure; Home only renders it).
import { copy } from "../copy";
import type { ConnectionStatus } from "../lib/ws";
import type { SidebarChannel } from "./shell-model";

export type HomeRoom = { id: number; name: string; people: { id: number; name: string; photo: string | null }[] };
export type HomeView =
  | { kind: "loading" }
  | { kind: "no-rooms"; isAdmin: boolean }
  | { kind: "rooms"; headline: string; line: string | null; primary: HomeRoom; others: HomeRoom[] }
  | { kind: "away"; rooms: HomeRoom[] | null };

/** No connection (`connecting` or `offline`): `last` is the server state the app still holds, or null. */
export type HomeAway = { kind: "away"; last: SidebarChannel[] | null };

/** The away state shows only after the connection has been missing this long: a fast start or a blip never flashes. */
export const AWAY_GRACE_MS = 2000;

const COUNT_WORDS: readonly string[] = ["Uma", "Duas", "Três", "Quatro", "Cinco", "Seis"];

export function countWord(n: number): string {
  return COUNT_WORDS[n - 1] ?? String(n);
}

export function namesLine(names: string[]): string {
  if (names.length === 1) return `${names[0]} está lá agora.`;
  const shown = names.length > 3 ? [...names.slice(0, 3), `mais ${names.length - 3}`] : names;
  return `${shown.slice(0, -1).join(", ")} e ${shown.at(-1)} estão conversando agora.`;
}

function headline(room: HomeRoom): string {
  const n = room.people.length;
  if (n === 0) return copy.home.nobody;
  return `${countWord(n)} ${n === 1 ? "pessoa" : "pessoas"} em ${room.name}`;
}

/**
 * A dropped connection keeps the last-known server state: only `online` may show it live. `connecting` and `offline`
 * are one away state (the reconnect loop flips between them), carrying that state for a read-only list.
 */
export function homeChannels(
  status: ConnectionStatus,
  channels: SidebarChannel[] | null,
): SidebarChannel[] | HomeAway | null {
  return status === "online" ? channels : { kind: "away", last: channels };
}

function homeRooms(channels: SidebarChannel[]): HomeRoom[] {
  return channels.map((ch) => ({
    id: ch.id,
    name: ch.name,
    people: ch.people.map((p) => ({ id: p.id, name: p.name, photo: p.photo })),
  }));
}

/** `channels` is null when there is nothing to show yet: see `homeChannels`. */
export function homeView(channels: SidebarChannel[] | HomeAway | null, isAdmin: boolean): HomeView {
  if (channels === null) return { kind: "loading" };
  if (!Array.isArray(channels)) {
    const last = channels.last;
    return { kind: "away", rooms: last !== null && last.length > 0 ? homeRooms(last) : null };
  }
  const rooms = homeRooms(channels);
  const [first] = rooms;
  if (!first) return { kind: "no-rooms", isAdmin };
  const primary = rooms.reduce((best, r) => (r.people.length > best.people.length ? r : best), first);
  return {
    kind: "rooms",
    headline: headline(primary),
    line: primary.people.length > 0 ? namesLine(primary.people.map((p) => p.name)) : null,
    primary,
    others: rooms.filter((r) => r !== primary),
  };
}
