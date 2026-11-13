import type { PresenceState } from "@api/index";
import { copy } from "../copy";
import type { ServerState } from "../state/reducer";

/** What a mark or a menu can show: a person's state, or my own chosen "invisible". */
export type ShownState = PresenceState | "invisible";

export type PersonRow = { id: number; name: string; shown: ShownState; line: string | null };

/** My own shown state: "invisible" when I chose it, else what the server shows for me (online by default). */
export function myShown(s: ServerState): ShownState {
  if (s.myStatus === "invisible") return "invisible";
  return s.online.get(s.me.id) ?? "online";
}

/** The people column: enabled users only, split into Online and Offline, each sorted by name (pt-BR). */
export function peopleColumn(s: ServerState): { online: PersonRow[]; offline: PersonRow[] } {
  const roomOf = new Map<number, string>();
  for (const [channelId, members] of s.presence) {
    const name = s.channels.get(channelId)?.name;
    if (name === undefined) continue;
    for (const userId of members.keys()) roomOf.set(userId, name);
  }
  const online: PersonRow[] = [];
  const offline: PersonRow[] = [];
  for (const u of s.users.values()) {
    if (u.disabled) continue;
    const shown: ShownState = u.id === s.me.id ? myShown(s) : (s.online.get(u.id) ?? "offline");
    const isOnline = shown === "online" || shown === "away" || shown === "dnd";
    let line: string | null = null;
    if (isOnline) {
      const room = roomOf.get(u.id);
      if (room !== undefined) line = copy.people.inRoom(room);
      else if (shown === "away" || shown === "dnd") line = copy.status[shown];
    } else if (shown === "invisible") {
      line = copy.status.invisible;
    }
    (isOnline ? online : offline).push({ id: u.id, name: u.username, shown, line });
  }
  const byName = (a: PersonRow, b: PersonRow) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
  return { online: online.sort(byName), offline: offline.sort(byName) };
}
