import { describe, expect, it } from "vitest";
import type { Channel, PresenceState, User, UserStatus } from "@api/index";
import type { ServerState } from "../state/reducer";
import { myShown, peopleColumn } from "./people-model";

const user = (id: number, username: string, disabled = false): User => ({ id, username, is_admin: false, server_muted: false, server_deafened: false, disabled, display_name: null, avatar: null });
const room: Channel = { id: 1, kind: "voice", name: "Geral", position: 0 };

function state(over: {
  users?: User[];
  online?: [number, PresenceState][];
  myStatus?: UserStatus | null;
  inRoom?: number[];
}): ServerState {
  const users = [user(1, "Me"), ...(over.users ?? [])];
  return {
    me: users[0]!,
    users: new Map(users.map((u) => [u.id, u] as const)),
    channels: new Map([[room.id, room]]),
    presence: new Map([[room.id, new Map((over.inRoom ?? []).map((id) => [id, { screenSharing: false }] as const))]]),
    online: new Map(over.online ?? []),
    myStatus: over.myStatus ?? null,
  } as unknown as ServerState;
}

const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe("peopleColumn", () => {
  it("groups online/away/dnd as online", () => {
    const s = state({
      users: [user(2, "Ana"), user(3, "Bia"), user(4, "Caio"), user(5, "Duda")],
      online: [[2, "online"], [3, "away"], [4, "dnd"]],
    });
    const c = peopleColumn(s);
    expect(names(c.online)).toEqual(["Ana", "Bia", "Caio", "Me"]);
    expect(names(c.offline)).toEqual(["Duda"]);
  });

  it("absent from online map is offline", () => {
    const c = peopleColumn(state({ users: [user(2, "Ana")] }));
    expect(c.offline.find((r) => r.id === 2)?.shown).toBe("offline");
  });

  it("sorts by name, pt-BR, ignoring case and accents", () => {
    const s = state({
      users: [user(2, "zeca"), user(3, "Álvaro"), user(4, "bia"), user(5, "Ana")],
      online: [[2, "online"], [3, "online"], [4, "online"], [5, "online"]],
    });
    expect(names(peopleColumn(s).online)).toEqual(["Álvaro", "Ana", "bia", "Me", "zeca"]);
  });

  it("room line wins over the state line", () => {
    const s = state({ users: [user(2, "Ana")], online: [[2, "away"]], inRoom: [2] });
    expect(peopleColumn(s).online.find((r) => r.id === 2)?.line).toBe("na Geral");
  });

  it("state line for away and dnd, none for online", () => {
    const s = state({
      users: [user(2, "Ana"), user(3, "Bia"), user(4, "Caio")],
      online: [[2, "away"], [3, "dnd"], [4, "online"]],
    });
    const rows = peopleColumn(s).online;
    expect(rows.find((r) => r.id === 2)?.line).toBe("Ausente");
    expect(rows.find((r) => r.id === 3)?.line).toBe("Não perturbe");
    expect(rows.find((r) => r.id === 4)?.line).toBeNull();
  });

  it("offline row never shows the room", () => {
    const s = state({ users: [user(2, "Ana")], inRoom: [2] });
    const row = peopleColumn(s).offline.find((r) => r.id === 2);
    expect(row?.line).toBeNull();
  });

  it('me invisible sits in offline with "Invisível"', () => {
    const s = state({ myStatus: "invisible", online: [[1, "online"]] });
    const c = peopleColumn(s);
    expect(c.online).toEqual([]);
    expect(c.offline).toEqual([{ id: 1, name: "Me", login: "Me", photo: null, shown: "invisible", line: "Invisível", serverMuted: false, serverDeafened: false, localMuted: false }]);
  });

  it("disabled users never listed", () => {
    const s = state({ users: [user(2, "Ana", true)], online: [[2, "online"]] });
    const c = peopleColumn(s);
    expect([...c.online, ...c.offline].some((r) => r.id === 2)).toBe(false);
  });
});

describe("myShown", () => {
  it("follows myStatus then online map", () => {
    expect(myShown(state({ myStatus: "invisible", online: [[1, "away"]] }))).toBe("invisible");
    expect(myShown(state({ online: [[1, "away"]] }))).toBe("away");
    expect(myShown(state({}))).toBe("online");
  });
});

describe("peopleColumn names", () => {
  it("shows the display name, orders by it, and keeps the login and photo", () => {
    const named = { ...user(2, "zed"), display_name: "Ana", avatar: "a.webp" };
    const s = state({ users: [named, user(3, "bia")], online: [[2, "online"], [3, "online"]] });
    const rows = peopleColumn(s, "http://h").online;
    expect(rows.map((r) => r.name)).toEqual(["Ana", "bia", "Me"]);
    expect(rows[0]).toMatchObject({ login: "zed", photo: "http://h/files/a.webp" });
    expect(rows[1]!.photo).toBeNull();
  });
});

describe("peopleColumn server flags", () => {
  it("carries each person's server mute and server deafen", () => {
    const s = state({
      users: [{ ...user(2, "Ana"), server_muted: true }, { ...user(3, "Bia"), server_deafened: true }],
      online: [[2, "online"], [3, "online"]],
    });
    const rows = peopleColumn(s).online;
    expect(rows.find((r) => r.id === 2)).toMatchObject({ serverMuted: true, serverDeafened: false });
    expect(rows.find((r) => r.id === 3)).toMatchObject({ serverMuted: false, serverDeafened: true });
    expect(rows.find((r) => r.id === 1)).toMatchObject({ serverMuted: false, serverDeafened: false });
  });

  it("marks the people I muted for myself", () => {
    const s = state({ users: [user(2, "Ana"), user(3, "Bia")], online: [[2, "online"], [3, "online"]] });
    const rows = peopleColumn(s, "", (id) => id === 3).online;
    expect(rows.find((r) => r.id === 3)?.localMuted).toBe(true);
    expect(rows.find((r) => r.id === 2)?.localMuted).toBe(false);
  });
});
