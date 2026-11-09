import { describe, expect, it } from "vitest";
import type { Invite, User } from "@api/index";
import { copy } from "../copy";
import {
  AdminApi,
  adminErrorText,
  channelNameError,
  inviteExpiryText,
  inviteUsesText,
  parseInviteForm,
  splitUsers,
  type AdminTransport,
} from "./admin-model";

const user = (id: number, username: string, opts: Partial<User> = {}): User => ({
  id,
  username,
  is_admin: false,
  disabled: false,
  ...opts,
});
const invite = (o: Partial<Invite> = {}): Invite => ({
  code: "ABCDEFGHJK",
  created_at: 0,
  expires_at: 0,
  max_uses: 1,
  uses: 0,
  ...o,
});

describe("splitUsers", () => {
  it("separates active and disabled; admins first, then by name", () => {
    const { active, disabled } = splitUsers([
      user(1, "rafa"),
      user(2, "joao", { is_admin: true }),
      user(3, "caio", { disabled: true }),
      user(4, "bia"),
      user(5, "ana", { disabled: true }),
    ]);
    expect(active.map((u) => u.username)).toEqual(["joao", "bia", "rafa"]);
    expect(disabled.map((u) => u.username)).toEqual(["ana", "caio"]);
  });

  it("is empty for no users", () => {
    expect(splitUsers([])).toEqual({ active: [], disabled: [] });
  });
});

describe("inviteUsesText", () => {
  it("uses singular only for a single-use invite", () => {
    expect(inviteUsesText(invite({ uses: 0, max_uses: 1 }))).toBe("0 de 1 uso");
    expect(inviteUsesText(invite({ uses: 2, max_uses: 5 }))).toBe("2 de 5 usos");
  });
});

describe("inviteExpiryText", () => {
  const now = 1_000_000;
  const at = (seconds: number) => invite({ expires_at: now + seconds });

  it("shows hours under two days, rounding up", () => {
    expect(inviteExpiryText(at(3600), now)).toBe("vence em 1 hora");
    expect(inviteExpiryText(at(1), now)).toBe("vence em 1 hora");
    expect(inviteExpiryText(at(36 * 3600), now)).toBe("vence em 36 horas");
    expect(inviteExpiryText(at(47 * 3600 + 1), now)).toBe("vence em 2 dias");
    expect(inviteExpiryText(at(47 * 3600), now)).toBe("vence em 47 horas");
  });

  it("shows whole days from two days on (a fresh 7-day invite is 7 days)", () => {
    expect(inviteExpiryText(at(168 * 3600), now)).toBe("vence em 7 dias");
    expect(inviteExpiryText(at(168 * 3600 - 5), now)).toBe("vence em 7 dias");
    expect(inviteExpiryText(at(49 * 3600), now)).toBe("vence em 2 dias");
  });

  it("is expired at or past the deadline", () => {
    expect(inviteExpiryText(at(0), now)).toBe(copy.admin.invites.expired);
    expect(inviteExpiryText(at(-10), now)).toBe(copy.admin.invites.expired);
  });
});

describe("parseInviteForm", () => {
  it("accepts integers in range", () => {
    expect(parseInviteForm({ uses: "1", hours: "168" })).toEqual({
      ok: true,
      req: { max_uses: 1, expires_in_hours: 168 },
    });
    expect(parseInviteForm({ uses: " 50 ", hours: "720" })).toEqual({
      ok: true,
      req: { max_uses: 50, expires_in_hours: 720 },
    });
  });

  it("rejects uses outside 1..=50 or not an integer", () => {
    for (const uses of ["0", "51", "", "2.5", "abc", "-1", "1e1"]) {
      expect(parseInviteForm({ uses, hours: "24" })).toEqual({ ok: false, error: copy.admin.invites.invalidUses });
    }
  });

  it("rejects hours outside 1..=720 or not an integer", () => {
    for (const hours of ["0", "721", "", "1.5", "x"]) {
      expect(parseInviteForm({ uses: "1", hours })).toEqual({ ok: false, error: copy.admin.invites.invalidHours });
    }
  });
});

describe("channelNameError", () => {
  it("accepts 1..40 characters after trimming", () => {
    expect(channelNameError("Geral")).toBeNull();
    expect(channelNameError("  Jogando  ")).toBeNull();
    expect(channelNameError("é".repeat(40))).toBeNull();
  });

  it("rejects empty, too long and control characters", () => {
    expect(channelNameError("   ")).toBe(copy.admin.channels.missingName);
    expect(channelNameError("a".repeat(41))).toBe(copy.admin.channels.tooLong);
    expect(channelNameError("a\tb")).toBe(copy.errors.byCode.invalid_name);
  });
});

describe("adminErrorText", () => {
  it("maps api codes through messageFor", () => {
    expect(adminErrorText({ kind: "api", status: 409, code: "cannot_disable_admin" })).toBe(
      "Admins não podem ser desativados.",
    );
    expect(adminErrorText({ kind: "api", status: 400, code: "invalid_invite_params" })).toBe(
      copy.errors.byCode.invalid_invite_params,
    );
    expect(adminErrorText({ kind: "unreachable" })).toBe(copy.connection.unreachable);
  });

  it("falls back to the unknown message for non-app errors", () => {
    expect(adminErrorText(new Error("boom"))).toBe(copy.errors.unknown("unknown"));
  });
});

type Call = [method: string, path: string, body?: unknown];

function fakeTransport(responses: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const reply = (method: string, path: string) => Promise.resolve(responses[`${method} ${path}`]);
  const t: AdminTransport = {
    get: <T,>(path: string) => {
      calls.push(["GET", path]);
      return reply("GET", path) as Promise<T>;
    },
    post: <T,>(path: string, body?: unknown) => {
      calls.push(body === undefined ? ["POST", path] : ["POST", path, body]);
      return reply("POST", path) as Promise<T>;
    },
    patch: <T,>(path: string, body: unknown) => {
      calls.push(["PATCH", path, body]);
      return reply("PATCH", path) as Promise<T>;
    },
    del: async (path: string) => {
      calls.push(["DELETE", path]);
    },
  };
  return { t, calls };
}

describe("AdminApi", () => {
  it("creates a voice channel with the trimmed name", async () => {
    const { t, calls } = fakeTransport();
    await new AdminApi(t).createChannel("  Geral ");
    expect(calls).toEqual([["POST", "/api/channels", { kind: "voice", name: "Geral" }]]);
  });

  it("renames and deletes channels by id", async () => {
    const { t, calls } = fakeTransport();
    const a = new AdminApi(t);
    await a.renameChannel(7, " Novo ");
    await a.deleteChannel(7);
    expect(calls).toEqual([
      ["PATCH", "/api/channels/7", { name: "Novo" }],
      ["DELETE", "/api/channels/7"],
    ]);
  });

  it("lists invites", async () => {
    const list = [invite()];
    const { t, calls } = fakeTransport({ "GET /api/invites": list });
    expect(await new AdminApi(t).listInvites()).toEqual(list);
    expect(calls).toEqual([["GET", "/api/invites"]]);
  });

  it("refetches the invite list after creating one", async () => {
    const list = [invite({ code: "NEWCODE234" })];
    const { t, calls } = fakeTransport({ "GET /api/invites": list });
    const got = await new AdminApi(t).createInvite({ max_uses: 3, expires_in_hours: 24 });
    expect(got).toEqual(list);
    expect(calls).toEqual([
      ["POST", "/api/invites", { max_uses: 3, expires_in_hours: 24 }],
      ["GET", "/api/invites"],
    ]);
  });

  it("refetches the invite list after revoking one (code is path-encoded)", async () => {
    const { t, calls } = fakeTransport({ "GET /api/invites": [] });
    expect(await new AdminApi(t).revokeInvite("AB/CD")).toEqual([]);
    expect(calls).toEqual([
      ["DELETE", "/api/invites/AB%2FCD"],
      ["GET", "/api/invites"],
    ]);
  });

  it("disables and enables users without a body", async () => {
    const { t, calls } = fakeTransport();
    const a = new AdminApi(t);
    await a.disableUser(4);
    await a.enableUser(4);
    expect(calls).toEqual([
      ["POST", "/api/users/4/disable"],
      ["POST", "/api/users/4/enable"],
    ]);
  });

  it("propagates api errors (e.g. 409 cannot_disable_admin)", async () => {
    const err = { kind: "api", status: 409, code: "cannot_disable_admin" };
    const t: AdminTransport = {
      get: () => Promise.reject(err),
      post: () => Promise.reject(err),
      patch: () => Promise.reject(err),
      del: () => Promise.reject(err),
    };
    await expect(new AdminApi(t).disableUser(1)).rejects.toEqual(err);
  });
});
