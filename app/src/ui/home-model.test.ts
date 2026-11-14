import { describe, expect, it, vi } from "vitest";
import type { TimerLike } from "../lib/ws";
import { countWord, createAwayGrace, homeChannels, homeView, namesLine, withoutMe, type HomeRoom, type HomeView } from "./home-model";
import type { SidebarChannel } from "./shell-model";

const room = (id: number, name: string, people: string[] = []): SidebarChannel => ({
  id,
  name,
  here: false,
  people: people.map((person, i) => ({
    id: id * 100 + i,
    name: person,
    photo: null,
    screenSharing: false,
    speaking: false,
    micMuted: false,
    deafened: false,
    serverMuted: false, serverDeafened: false, localMuted: false,
  })),
  mentions: 0,
  muted: false,
  unread: false,
});

function rooms(view: HomeView): Extract<HomeView, { kind: "rooms" }> {
  if (view.kind !== "rooms") throw new Error(`expected rooms, got ${view.kind}`);
  return view;
}

describe("homeView", () => {
  it("no state yet is loading", () => {
    expect(homeView(null, true)).toEqual({ kind: "loading" });
    expect(homeView(null, false)).toEqual({ kind: "loading" });
  });

  it("no room", () => {
    expect(homeView([], false)).toEqual({ kind: "no-rooms", isAdmin: false });
    expect(homeView([], true)).toEqual({ kind: "no-rooms", isAdmin: true });
  });

  it("nobody anywhere", () => {
    const view = rooms(homeView([room(1, "Geral"), room(2, "Jogatina")], false));
    expect(view.headline).toBe("Ninguém em chamada agora");
    expect(view.line).toBeNull();
    expect(view.primary.id).toBe(1);
    expect(view.others.map((r) => r.id)).toEqual([2]);
  });

  it("the fullest room leads", () => {
    const view = rooms(
      homeView(
        [
          room(1, "Madrugada", ["duda"]),
          room(2, "Sala principal", ["bia", "leo.k", "marina"]),
          room(3, "Jogatina", ["ana", "caio"]),
        ],
        false,
      ),
    );
    expect(view.primary.id).toBe(2);
    expect(view.headline).toBe("Três pessoas em Sala principal");
    expect(view.line).toBe("bia, leo.k e marina estão conversando agora.");
    expect(view.others.map((r) => r.id)).toEqual([1, 3]);
  });

  it("a tie goes by list order", () => {
    const view = rooms(homeView([room(1, "A", ["ana", "bia"]), room(2, "B", ["caio", "duda"])], false));
    expect(view.primary.id).toBe(1);
  });

  it("one person", () => {
    const view = rooms(homeView([room(1, "Madrugada", ["duda"])], false));
    expect(view.headline).toBe("Uma pessoa em Madrugada");
    expect(view.line).toBe("duda está lá agora.");
  });

  it("two people", () => {
    const view = rooms(homeView([room(1, "Jogatina", ["ana", "bia"])], false));
    expect(view.headline).toBe("Duas pessoas em Jogatina");
    expect(view.line).toBe("ana e bia estão conversando agora.");
  });

  it("more than three names", () => {
    const view = rooms(homeView([room(1, "Jogatina", ["ana", "bia", "caio", "duda", "edu"])], false));
    expect(view.line).toBe("ana, bia, caio e mais 2 estão conversando agora.");
  });

  it("seven and more use digits", () => {
    const view = rooms(homeView([room(1, "Jogatina", ["a", "b", "c", "d", "e", "f", "g"])], false));
    expect(view.headline).toBe("7 pessoas em Jogatina");
  });

  it("long names pass through whole", () => {
    const longRoom = "R".repeat(40);
    const longUser = "u".repeat(32);
    const view = rooms(homeView([room(1, longRoom, [longUser])], false));
    expect(view.headline).toBe(`Uma pessoa em ${longRoom}`);
    expect(view.line).toBe(`${longUser} está lá agora.`);
    expect(view.primary.name).toBe(longRoom);
    expect(view.primary.people[0]!.name).toBe(longUser);
  });

  it("a room carries only who is in it", () => {
    const view = rooms(homeView([room(1, "Geral", ["ana"])], false));
    expect(view.primary).toEqual({ id: 1, name: "Geral", people: [{ id: 100, name: "ana", photo: null }] });
  });
});

describe("homeChannels", () => {
  const channels = [room(1, "Geral", ["ana"])];

  it("online passes the channels through", () => {
    expect(homeChannels("online", channels)).toBe(channels);
  });

  it("online with no state yet stays null", () => {
    expect(homeChannels("online", null)).toBeNull();
  });

  it("connecting is away, with the last-known list as is", () => {
    expect(homeChannels("connecting", channels)).toEqual({ kind: "away", status: "connecting", last: channels });
    expect(homeChannels("connecting", null)).toEqual({ kind: "away", status: "connecting", last: null });
  });

  it("offline is away, with the last-known list as is", () => {
    expect(homeChannels("offline", channels)).toEqual({ kind: "away", status: "offline", last: channels });
    expect(homeChannels("offline", [])).toEqual({ kind: "away", status: "offline", last: [] });
  });
});

describe("homeView while away", () => {
  it("keeps every room in list order, with who was there", () => {
    const view = homeView(
      { kind: "away", status: "offline", last: [room(1, "Geral"), room(2, "Jogatina", ["ana", "bia"])] },
      true,
    );
    expect(view).toEqual({
      kind: "away",
      status: "offline",
      rooms: [
        { id: 1, name: "Geral", people: [] },
        {
          id: 2,
          name: "Jogatina",
          people: [
            { id: 200, name: "ana", photo: null },
            { id: 201, name: "bia", photo: null },
          ],
        },
      ],
    });
  });

  it("no state yet is null rooms; a known empty list stays empty", () => {
    expect(homeView({ kind: "away", status: "connecting", last: null }, false)).toEqual({
      kind: "away",
      status: "connecting",
      rooms: null,
    });
    expect(homeView({ kind: "away", status: "offline", last: [] }, true)).toEqual({
      kind: "away",
      status: "offline",
      rooms: [],
    });
  });
});

describe("withoutMe", () => {
  const rooms: HomeRoom[] = [
    { id: 1, name: "Geral", people: [{ id: 5, name: "eu", photo: null }, { id: 6, name: "ana", photo: null }] },
    { id: 2, name: "Jogatina", people: [] },
  ];

  it("drops me from every room (a stale self after leaving while offline)", () => {
    expect(withoutMe(rooms, 5)).toEqual([
      { id: 1, name: "Geral", people: [{ id: 6, name: "ana", photo: null }] },
      { id: 2, name: "Jogatina", people: [] },
    ]);
  });

  it("no id or no list passes through", () => {
    expect(withoutMe(rooms, null)).toBe(rooms);
    expect(withoutMe(null, 5)).toBeNull();
  });
});

function fakeTimers() {
  let nextId = 1;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const timers: TimerLike = {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      pending.delete(id as number);
    },
  };
  return {
    timers,
    pending,
    delays: () => [...pending.values()].map((p) => p.ms),
    fire() {
      const [id, t] = [...pending.entries()][0]!;
      pending.delete(id);
      t.fn();
    },
  };
}

describe("createAwayGrace", () => {
  function setup() {
    const t = fakeTimers();
    const onChange = vi.fn();
    return { t, onChange, grace: createAwayGrace(onChange, t.timers) };
  }

  it("a drop with a known list shows the away state after 2 s", () => {
    const { t, onChange, grace } = setup();
    grace.update("offline", true);
    expect(grace.shown()).toBe(false);
    expect(t.delays()).toEqual([2000]);
    t.fire();
    expect(grace.shown()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("connecting with a known list also shows it after 2 s", () => {
    const { t, grace } = setup();
    grace.update("connecting", true);
    t.fire();
    expect(grace.shown()).toBe(true);
  });

  it("connecting and offline flips do not restart the grace", () => {
    const { t, grace } = setup();
    grace.update("offline", true);
    grace.update("connecting", true);
    grace.update("offline", true);
    grace.update("connecting", true);
    expect(t.pending.size).toBe(1);
    t.fire();
    expect(grace.shown()).toBe(true);
    grace.update("offline", true);
    expect(t.pending.size).toBe(0);
    expect(grace.shown()).toBe(true);
  });

  it("a reconnect before the grace ends shows nothing and resets it", () => {
    const { t, onChange, grace } = setup();
    grace.update("offline", true);
    grace.update("online", true);
    expect(t.pending.size).toBe(0);
    grace.update("offline", true);
    expect(t.delays()).toEqual([2000]);
    expect(grace.shown()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a reconnect hides it", () => {
    const { t, onChange, grace } = setup();
    grace.update("offline", true);
    t.fire();
    grace.update("online", true);
    expect(grace.shown()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("a cold start still connecting keeps the empty stage", () => {
    const { t, onChange, grace } = setup();
    grace.update("connecting", false);
    t.fire();
    expect(grace.shown()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a cold start shows it once a try failed, and keeps it through the next tries", () => {
    const { t, onChange, grace } = setup();
    grace.update("connecting", false);
    grace.update("offline", false);
    expect(grace.shown()).toBe(false);
    t.fire();
    expect(grace.shown()).toBe(true);
    grace.update("connecting", false);
    expect(grace.shown()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("a failure after the grace shows it at once", () => {
    const { t, onChange, grace } = setup();
    grace.update("connecting", false);
    t.fire();
    grace.update("offline", false);
    expect(grace.shown()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("a reconnect forgets the failure", () => {
    const { t, grace } = setup();
    grace.update("offline", false);
    t.fire();
    grace.update("online", true);
    grace.update("connecting", false);
    t.fire();
    expect(grace.shown()).toBe(false);
  });

  it("dispose drops the timer", () => {
    const { t, grace } = setup();
    grace.update("offline", true);
    grace.dispose();
    expect(t.pending.size).toBe(0);
  });
});

describe("countWord", () => {
  it("writes one to six out, then digits", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 12].map(countWord)).toEqual([
      "Uma",
      "Duas",
      "Três",
      "Quatro",
      "Cinco",
      "Seis",
      "7",
      "12",
    ]);
  });
});

describe("namesLine", () => {
  it("one name is someone there; more are talking", () => {
    expect(namesLine(["duda"])).toBe("duda está lá agora.");
    expect(namesLine(["ana", "bia"])).toBe("ana e bia estão conversando agora.");
    expect(namesLine(["ana", "bia", "caio"])).toBe("ana, bia e caio estão conversando agora.");
    expect(namesLine(["ana", "bia", "caio", "duda"])).toBe("ana, bia, caio e mais 1 estão conversando agora.");
  });
});
