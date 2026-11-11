import { describe, expect, it, vi } from "vitest";
import type { StorageLike } from "./settings";
import { LAYOUT_KEY, migrateToServerStorage, serverStorage } from "./server-storage";

/** `failing` keys throw on setItem; `garbled` keys store something else without throwing. */
type FakeStorage = StorageLike & { map: Map<string, string>; failing: Set<string>; garbled: Set<string> };

function fakeStorage(failKey?: string): FakeStorage {
  const map = new Map<string, string>();
  const failing = new Set<string>(failKey === undefined ? [] : [failKey]);
  const garbled = new Set<string>();
  return {
    map,
    failing,
    garbled,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      if (failing.has(k)) throw new Error("QuotaExceededError");
      map.set(k, garbled.has(k) ? `${v}?` : v);
    },
    removeItem: (k) => void map.delete(k),
  };
}

const A = "https://a.ts.net";
const B = "https://b.ts.net";
const session = (serverUrl: string) => JSON.stringify({ serverUrl, token: "t", userId: 1 });

/** A storage as plan 3 left it: a session on server A and all three per-person keys. */
function legacy(failKey?: string): FakeStorage {
  const s = fakeStorage(failKey);
  s.setItem("session.v1", session(A));
  s.setItem("volumes.v1", JSON.stringify({ "5": 30 }));
  s.setItem("share-volumes.v1", JSON.stringify({ "5": 80 }));
  s.setItem("share-prefs.v1", JSON.stringify({ "2": { fps: 60, contentHint: "motion", includeAudio: true } }));
  return s;
}

describe("serverStorage", () => {
  it("keys are prefixed and isolated per server", () => {
    const s = fakeStorage();
    const a = serverStorage(s, A);
    const b = serverStorage(s, "https://b.ts.net");
    a.setItem("volumes.v1", "x");
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe("x");
    expect(a.getItem("volumes.v1")).toBe("x");
    expect(b.getItem("volumes.v1")).toBeNull();
    expect(s.getItem("volumes.v1")).toBeNull();
    a.removeItem("volumes.v1");
    expect(a.getItem("volumes.v1")).toBeNull();
    expect(s.map.size).toBe(0);
  });

  it("same_origin_written_differently_shares_keys", () => {
    const s = fakeStorage();
    serverStorage(s, "https://Host.ts.net/").setItem("volumes.v1", "v");
    expect(serverStorage(s, "https://host.ts.net").getItem("volumes.v1")).toBe("v");
  });
});

describe("migrateToServerStorage", () => {
  it("first start copies under the session's origin and deletes nothing", () => {
    const s = legacy();
    migrateToServerStorage(s);
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(`srv:${A}:share-volumes.v1`)).toBe(JSON.stringify({ "5": 80 }));
    expect(s.getItem("volumes.v1")).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem("share-volumes.v1")).not.toBeNull();
    expect(s.getItem("share-prefs.v1")).not.toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBe(`copied:${A}`);
  });

  it("second start deletes the old keys once the copies are there", () => {
    const s = legacy();
    migrateToServerStorage(s);
    migrateToServerStorage(s);
    expect(s.getItem("volumes.v1")).toBeNull();
    expect(s.getItem("share-volumes.v1")).toBeNull();
    expect(s.getItem("share-prefs.v1")).toBeNull();
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(LAYOUT_KEY)).toBe("2");
  });

  it("second_start_recopies_a_lost_copy_and_keeps_old_keys", () => {
    const s = legacy();
    migrateToServerStorage(s);
    s.removeItem(`srv:${A}:volumes.v1`); // the write was lost when the process was killed
    migrateToServerStorage(s);
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem("volumes.v1")).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem("share-volumes.v1")).not.toBeNull();
    expect(s.getItem("share-prefs.v1")).not.toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBe(`copied:${A}`);
    migrateToServerStorage(s);
    expect(s.getItem("volumes.v1")).toBeNull();
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(LAYOUT_KEY)).toBe("2");
  });

  it("migration falls back to settings.v1.serverUrl", () => {
    const s = fakeStorage();
    s.setItem("settings.v1", JSON.stringify({ serverUrl: "https://b.ts.net" }));
    s.setItem("volumes.v1", JSON.stringify({ "5": 30 }));
    migrateToServerStorage(s);
    expect(s.getItem("srv:https://b.ts.net:volumes.v1")).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(LAYOUT_KEY)).toBe(`copied:${B}`);
  });

  it("migration without any server drops the old keys", () => {
    const s = fakeStorage();
    s.setItem("volumes.v1", JSON.stringify({ "5": 30 }));
    s.setItem("share-volumes.v1", JSON.stringify({ "5": 80 }));
    s.setItem("share-prefs.v1", JSON.stringify({}));
    migrateToServerStorage(s);
    expect(s.getItem("volumes.v1")).toBeNull();
    expect(s.getItem("share-volumes.v1")).toBeNull();
    expect(s.getItem("share-prefs.v1")).toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBe("2");
    expect([...s.map.keys()]).toEqual([LAYOUT_KEY]);
  });

  it("migration is a no-op once marked", () => {
    const s = fakeStorage();
    s.setItem("session.v1", session(A));
    s.setItem(LAYOUT_KEY, "2");
    s.setItem("volumes.v1", JSON.stringify({ "5": 30 }));
    migrateToServerStorage(s);
    expect(s.getItem("volumes.v1")).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBe("2");
  });

  it("migration_rerun_after_partial_copy_keeps_values", () => {
    const s = legacy();
    s.setItem(`srv:${A}:volumes.v1`, JSON.stringify({ "5": 120 })); // newer value, set after the copy
    migrateToServerStorage(s);
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 120 }));
    expect(s.getItem("volumes.v1")).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(LAYOUT_KEY)).toBe(`copied:${A}`);
  });

  it("migration_keeps_old_keys_when_a_write_fails", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = legacy(`srv:${A}:share-volumes.v1`);
    expect(() => migrateToServerStorage(s)).not.toThrow();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    expect(s.getItem("volumes.v1")).not.toBeNull();
    expect(s.getItem("share-volumes.v1")).not.toBeNull();
    expect(s.getItem("share-prefs.v1")).not.toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBeNull();
  });

  it("later_starts_finish_on_the_recorded_origin_after_a_server_change", () => {
    const s = legacy();
    migrateToServerStorage(s);
    s.setItem("session.v1", session(B)); // logged in to another server before the second start
    migrateToServerStorage(s);
    migrateToServerStorage(s);
    expect([...s.map.keys()].filter((k) => k.startsWith(`srv:${B}:`))).toEqual([]);
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(`srv:${A}:share-volumes.v1`)).toBe(JSON.stringify({ "5": 80 }));
    expect(s.getItem(`srv:${A}:share-prefs.v1`)).not.toBeNull();
    for (const key of ["volumes.v1", "share-volumes.v1", "share-prefs.v1"]) expect(s.getItem(key)).toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBe("2");
  });

  it("later_start_finishes_on_the_recorded_origin_without_a_saved_server", () => {
    const s = legacy();
    migrateToServerStorage(s);
    s.removeItem("session.v1"); // logged out, and no settings.v1 either
    migrateToServerStorage(s);
    expect(s.getItem("volumes.v1")).toBeNull();
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(LAYOUT_KEY)).toBe("2");
  });

  it("later_start_without_a_saved_server_recopies_a_lost_copy_and_keeps_old_keys", () => {
    const s = legacy();
    migrateToServerStorage(s);
    s.removeItem(`srv:${A}:volumes.v1`); // a lost write
    s.removeItem("session.v1"); // logged out, and no settings.v1 either
    migrateToServerStorage(s);
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem("volumes.v1")).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem("share-volumes.v1")).not.toBeNull();
    expect(s.getItem("share-prefs.v1")).not.toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBe(`copied:${A}`);
    migrateToServerStorage(s);
    expect(s.getItem("volumes.v1")).toBeNull();
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(LAYOUT_KEY)).toBe("2");
  });

  it("a_bare_copied_marker_starts_over", () => {
    const s = legacy();
    s.setItem(LAYOUT_KEY, "copied");
    migrateToServerStorage(s);
    expect(s.getItem("volumes.v1")).not.toBeNull();
    expect(s.getItem(`srv:${A}:volumes.v1`)).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem(LAYOUT_KEY)).toBe(`copied:${A}`);
  });

  it("migration_keeps_old_keys_when_a_read_back_differs", () => {
    const s = legacy();
    s.garbled.add(`srv:${A}:volumes.v1`);
    migrateToServerStorage(s);
    expect(s.getItem("volumes.v1")).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem("share-volumes.v1")).not.toBeNull();
    expect(s.getItem("share-prefs.v1")).not.toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBeNull();
  });

  it("a_failed_recopy_on_a_later_start_keeps_old_keys_and_the_marker", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = legacy();
    migrateToServerStorage(s);
    s.removeItem(`srv:${A}:volumes.v1`); // a lost write
    s.failing.add(`srv:${A}:volumes.v1`);
    expect(() => migrateToServerStorage(s)).not.toThrow();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    expect(s.getItem("volumes.v1")).toBe(JSON.stringify({ "5": 30 }));
    expect(s.getItem("share-volumes.v1")).not.toBeNull();
    expect(s.getItem("share-prefs.v1")).not.toBeNull();
    expect(s.getItem(LAYOUT_KEY)).toBe(`copied:${A}`);
  });

  it("share-prefs keep the user id inside the server prefix", () => {
    const s = legacy();
    const prefs = JSON.stringify({ "2": { fps: 60, contentHint: "motion", includeAudio: true } });
    migrateToServerStorage(s);
    migrateToServerStorage(s);
    expect(serverStorage(s, A).getItem("share-prefs.v1")).toBe(prefs);
    expect(s.getItem("share-prefs.v1")).toBeNull();
  });
});
