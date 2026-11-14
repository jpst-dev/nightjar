// View model of the out-of-call screen (pure; Home only renders it).
import { copy } from "../copy";
import type { ConnectionStatus, TimerLike } from "../lib/ws";
import type { SidebarChannel } from "./shell-model";

export type HomeRoom = { id: number; name: string; people: { id: number; name: string; photo: string | null }[] };
export type HomeView =
  | { kind: "loading" }
  | { kind: "no-rooms"; isAdmin: boolean }
  | { kind: "rooms"; headline: string; line: string | null; primary: HomeRoom; others: HomeRoom[] }
  /** `rooms` is null when the app has no server state yet (a cold start). */
  | { kind: "away"; status: AwayStatus; rooms: HomeRoom[] | null };

export type AwayStatus = Exclude<ConnectionStatus, "online">;
/** No connection: `last` is the server state the app still holds, or null. */
export type HomeAway = { kind: "away"; status: AwayStatus; last: SidebarChannel[] | null };

/** The away state shows only after the connection has been missing this long: a fast start or a blip never flashes. */
export const AWAY_GRACE_MS = 2000;

const defaultTimers: TimerLike = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export type AwayGrace = {
  /** The connection status and whether the app holds a last-known room list. */
  update(status: ConnectionStatus, known: boolean): void;
  /** Whether the away state is on screen. */
  shown(): boolean;
  dispose(): void;
};

/**
 * When the home shows the away state: once the connection has been missing for `AWAY_GRACE_MS` in a row (from the
 * first non-online status; `connecting`/`offline` flips do not restart it), and only with a last-known list or after a
 * try has failed. A cold start that is still connecting keeps the empty stage while the head says "Conectando...".
 * A reconnect resets everything. `onChange` runs when `shown()` changes.
 */
export function createAwayGrace(onChange: () => void, timers: TimerLike = defaultTimers): AwayGrace {
  let timer: unknown = null;
  let elapsed = false;
  let failed = false;
  let known = false;
  const shown = () => elapsed && (failed || known);
  const clear = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  };
  return {
    update(status, nextKnown) {
      const before = shown();
      known = nextKnown;
      if (status === "online") {
        clear();
        elapsed = false;
        failed = false;
      } else {
        if (status === "offline") failed = true;
        if (timer === null && !elapsed) {
          timer = timers.setTimeout(() => {
            timer = null;
            const was = shown();
            elapsed = true;
            if (shown() !== was) onChange();
          }, AWAY_GRACE_MS);
        }
      }
      if (shown() !== before) onChange();
    },
    shown,
    dispose: clear,
  };
}

/** My own row, stale after I left a call while offline, does not belong in the away list. */
export function withoutMe(rooms: HomeRoom[] | null, meId: number | null): HomeRoom[] | null {
  if (rooms === null || meId === null) return rooms;
  return rooms.map((r) => ({ ...r, people: r.people.filter((p) => p.id !== meId) }));
}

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
  return status === "online" ? channels : { kind: "away", status, last: channels };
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
    return { kind: "away", status: channels.status, rooms: channels.last === null ? null : homeRooms(channels.last) };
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
