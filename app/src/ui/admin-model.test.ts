import { describe, expect, it } from "vitest";
import type { Invite, User } from "@api/index";
import { copy } from "../copy";
import {
  AdminApi,
  adminErrorText,
  applyInviteChange,
  channelNameError,
  imageUploadErrorText,
  INVITE_DEFAULTS,
  INVITE_HOURS,
  INVITE_USES,
  inviteExpiryText,
  invitesNewestFirst,
  inviteUsesText,
  nextTypedName,
  parseInviteForm,
  copyResetPassword,
  resetPasswordErrorText,
  splitUsers,
  USERS_PANEL_IDLE,
  usersPanel,
  type UsersPanel,
  type AdminTransport,
} from "./admin-model";

const user = (id: number, username: string, opts: Partial<User> = {}): User => ({
  id,
  username,
  is_admin: false,
  server_muted: false,
  server_deafened: false,
  disabled: false,
  display_name: null,
  avatar: null,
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

describe("invite list and defaults", () => {
  it("invites newest first", () => {
    const list = [invite({ created_at: 1, code: "B" }), invite({ created_at: 3, code: "A" }), invite({ created_at: 3, code: "C" })];
    const before = list.map((i) => i.code);
    expect(invitesNewestFirst(list).map((i) => i.code)).toEqual(["A", "C", "B"]);
    expect(list.map((i) => i.code)).toEqual(before);
  });
  it("defaults sit within the form limits", () => {
    expect(INVITE_DEFAULTS.uses).toBeGreaterThanOrEqual(INVITE_USES.min);
    expect(INVITE_DEFAULTS.uses).toBeLessThanOrEqual(INVITE_USES.max);
    expect(INVITE_DEFAULTS.hours).toBeGreaterThanOrEqual(INVITE_HOURS.min);
    expect(INVITE_DEFAULTS.hours).toBeLessThanOrEqual(INVITE_HOURS.max);
    expect(INVITE_DEFAULTS).toEqual({ uses: 1, hours: 168 });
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

  it("invite_expiry_48_to_71_hours", () => {
    expect(inviteExpiryText(at(48 * 3600), now)).toBe("vence em 2 dias");
    expect(inviteExpiryText(at(49 * 3600), now)).toBe("vence em 2 dias e 1 h");
    expect(inviteExpiryText(at(59 * 3600), now)).toBe("vence em 2 dias e 11 h");
    expect(inviteExpiryText(at(60 * 3600), now)).toBe("vence em 2 dias e 12 h");
    expect(inviteExpiryText(at(71 * 3600), now)).toBe("vence em 2 dias e 23 h");
  });

  it("rounds days to the nearest from 72 h on", () => {
    expect(inviteExpiryText(at(72 * 3600), now)).toBe("vence em 3 dias");
    expect(inviteExpiryText(at(83 * 3600), now)).toBe("vence em 3 dias");
    expect(inviteExpiryText(at(84 * 3600), now)).toBe("vence em 4 dias");
  });

  it("shows whole days from two days on (a fresh 7-day invite is 7 days)", () => {
    expect(inviteExpiryText(at(168 * 3600), now)).toBe("vence em 7 dias");
    expect(inviteExpiryText(at(168 * 3600 - 5), now)).toBe("vence em 7 dias");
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

  it("counts code points like the backend, not UTF-16 units (emoji)", () => {
    // 40 emoji are 80 UTF-16 units but 40 code points: valid. The input has no maxLength.
    expect(channelNameError("😀".repeat(40))).toBeNull();
    expect(channelNameError("😀".repeat(41))).toBe(copy.admin.channels.tooLong);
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
  it("create_channel_sends_the_kind", async () => {
    const { t, calls } = fakeTransport();
    await new AdminApi(t).createChannel("text", "  geral ");
    await new AdminApi(t).createChannel("voice", "  Geral ");
    expect(calls).toEqual([
      ["POST", "/api/channels", { kind: "text", name: "geral" }],
      ["POST", "/api/channels", { kind: "voice", name: "Geral" }],
    ]);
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
    expect(got).toEqual({ list, added: null, removed: null, error: null });
    expect(calls).toEqual([
      ["POST", "/api/invites", { max_uses: 3, expires_in_hours: 24 }],
      ["GET", "/api/invites"],
    ]);
  });

  it("refetches the invite list after revoking one (code is path-encoded)", async () => {
    const { t, calls } = fakeTransport({ "GET /api/invites": [] });
    expect(await new AdminApi(t).revokeInvite("AB/CD")).toEqual({ list: [], added: null, removed: null, error: null });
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

describe("invite changes that fail", () => {
  const notFound = { kind: "api", status: 404, code: "not_found" };
  const unreachable = { kind: "unreachable" };

  function transport(o: { post?: () => Promise<unknown>; del?: () => Promise<void>; get?: () => Promise<unknown> }) {
    const calls: string[] = [];
    const t: AdminTransport = {
      get: <T,>(p: string) => {
        calls.push(`GET ${p}`);
        return (o.get ?? (async () => []))() as Promise<T>;
      },
      post: <T,>(p: string) => {
        calls.push(`POST ${p}`);
        return (o.post ?? (async () => undefined))() as Promise<T>;
      },
      patch: () => Promise.reject(new Error("unused")),
      del: (p: string) => {
        calls.push(`DELETE ${p}`);
        return (o.del ?? (async () => {}))();
      },
    };
    return { t, calls };
  }

  it("a failed create still refetches the list", async () => {
    const list = [invite({ code: "OTHER" })];
    const { t, calls } = transport({ post: () => Promise.reject(unreachable), get: async () => list });
    const r = await new AdminApi(t).createInvite({ max_uses: 1, expires_in_hours: 1 });
    expect(calls).toEqual(["POST /api/invites", "GET /api/invites"]);
    expect(r).toEqual({ list, added: null, removed: null, error: unreachable });
  });

  it("create ok + refetch failed keeps the created invite (no duplicate on retry)", async () => {
    const created = invite({ code: "NEW" });
    const { t } = transport({ post: async () => created, get: () => Promise.reject(unreachable) });
    const r = await new AdminApi(t).createInvite({ max_uses: 1, expires_in_hours: 1 });
    expect(r).toEqual({ list: null, added: created, removed: null, error: unreachable });
    const prev = [invite({ code: "OLD" })];
    expect(applyInviteChange(prev, r)!.map((i) => i.code)).toEqual(["OLD", "NEW"]);
  });

  it("revoke 404 is a success: refetched, the stale row disappears, no error", async () => {
    const { t, calls } = transport({ del: () => Promise.reject(notFound), get: async () => [] });
    const r = await new AdminApi(t).revokeInvite("GONE");
    expect(calls).toEqual(["DELETE /api/invites/GONE", "GET /api/invites"]);
    expect(applyInviteChange([invite({ code: "GONE" })], r)).toEqual([]);
    expect(r.error).toBeNull();
  });

  it("revoke 404 with the refetch failing drops the row and reports only the refetch", async () => {
    const { t } = transport({ del: () => Promise.reject(notFound), get: () => Promise.reject(unreachable) });
    const r = await new AdminApi(t).revokeInvite("GONE");
    const prev = [invite({ code: "GONE" }), invite({ code: "KEEP" })];
    expect(applyInviteChange(prev, r)!.map((i) => i.code)).toEqual(["KEEP"]);
    expect(r.error).toEqual(unreachable);
  });

  it("a failed revoke that is not a 404 keeps the row when the refetch fails", async () => {
    const { t } = transport({ del: () => Promise.reject(unreachable), get: () => Promise.reject(unreachable) });
    const r = await new AdminApi(t).revokeInvite("X");
    expect(applyInviteChange([invite({ code: "X" })], r)!.map((i) => i.code)).toEqual(["X"]);
    expect(r.error).toEqual(unreachable);
  });

  it("applyInviteChange does not add an invite twice", () => {
    const created = invite({ code: "NEW" });
    expect(applyInviteChange([created], { list: null, added: created, removed: null, error: null })).toEqual([created]);
  });
});

describe("imageUploadErrorText", () => {
  it("names_the_server_limit_on_a_413", () => {
    expect(imageUploadErrorText({ kind: "api", status: 413, code: "upload_too_large" })).toBe(
      copy.profile.errors.uploadTooLarge,
    );
  });

  it("falls_back_to_the_admin_text_otherwise", () => {
    const other = { kind: "api", status: 415, code: "unsupported_media_type" };
    expect(imageUploadErrorText(other)).toBe(adminErrorText(other));
    expect(imageUploadErrorText(new Error("boom"))).toBe(adminErrorText(new Error("boom")));
  });
});

describe("nextTypedName", () => {
  it("an_untouched_field_follows_the_server", () => {
    expect(nextTypedName("Os Amigos", "Os Amigos", "Ninho")).toBe("Ninho");
  });

  it("a_half_typed_name_is_kept", () => {
    expect(nextTypedName("Os Ami", "Os Amigos", "Ninho")).toBe("Os Ami");
  });

  it("an_echo_before_my_save_returns_keeps_the_untrimmed_text", () => {
    // The server broadcasts before it answers: the field still has the spaces, which the save's own end trims.
    expect(nextTypedName(" Ninho ", "Os Amigos", "Ninho")).toBe(" Ninho ");
  });
});

describe("password reset (audit A1)", () => {
  it("posts without a body and returns the temporary password", async () => {
    const { t, calls } = fakeTransport({
      "POST /api/users/4/reset-password": { temporary_password: "Abc123def456GHI7" },
    });
    expect(await new AdminApi(t).resetPassword(4)).toBe("Abc123def456GHI7");
    expect(calls).toEqual([["POST", "/api/users/4/reset-password"]]);
  });

  it("an older server (404 or 405) is told to update", () => {
    for (const status of [404, 405]) {
      const code = status === 404 ? "not_found" : "method_not_allowed";
      expect(resetPasswordErrorText({ kind: "api", status, code })).toBe(
        "O servidor ainda não tem essa opção. Atualize o servidor.",
      );
    }
  });

  it("names the refusals", () => {
    expect(resetPasswordErrorText({ kind: "api", status: 409, code: "cannot_reset_admin" })).toBe(
      "A senha de um admin não pode ser redefinida por aqui.",
    );
    expect(resetPasswordErrorText({ kind: "api", status: 409, code: "user_disabled" })).toBe(
      "Reative a pessoa antes de redefinir a senha.",
    );
  });

  it("other errors read like the rest of the page", () => {
    const e = { kind: "api", status: 403, code: "forbidden" };
    expect(resetPasswordErrorText(e)).toBe(adminErrorText(e));
    expect(resetPasswordErrorText({ kind: "unreachable" })).toBe(adminErrorText({ kind: "unreachable" }));
  });
});

describe("users card panel (confirm rows and the one-time reset result)", () => {
  const shown: UsersPanel = {
    confirm: null,
    result: { id: 2, name: "Bia", password: "Abc123def456GHI7" },
    copied: true,
  };

  it("ask opens a confirm row", () => {
    expect(usersPanel(USERS_PANEL_IDLE, { type: "ask", kind: "reset", id: 2 })).toEqual({
      confirm: { kind: "reset", id: 2 },
      result: null,
      copied: false,
    });
  });

  it("another row's confirm drops the shown password", () => {
    const next = usersPanel(shown, { type: "ask", kind: "disable", id: 3 });
    expect(next.result).toBeNull();
    expect(next.copied).toBe(false);
    expect(next.confirm).toEqual({ kind: "disable", id: 3 });
  });

  it("cancel and a done disable close the confirm", () => {
    const asked = usersPanel(USERS_PANEL_IDLE, { type: "ask", kind: "disable", id: 3 });
    expect(usersPanel(asked, { type: "cancel" })).toEqual(USERS_PANEL_IDLE);
    expect(usersPanel(asked, { type: "disabled" })).toEqual(USERS_PANEL_IDLE);
  });

  it("a done reset closes the confirm and shows the result", () => {
    const asked = usersPanel(USERS_PANEL_IDLE, { type: "ask", kind: "reset", id: 2 });
    expect(usersPanel(asked, { type: "reset_done", id: 2, name: "Bia", password: "Abc123def456GHI7" })).toEqual({
      confirm: null,
      result: { id: 2, name: "Bia", password: "Abc123def456GHI7" },
      copied: false,
    });
  });

  it("Fechar drops the password", () => {
    expect(usersPanel(shown, { type: "close_result" })).toEqual(USERS_PANEL_IDLE);
  });

  it("Copiado shows after a copy and goes back after the timer", () => {
    const fresh = { ...shown, copied: false };
    expect(usersPanel(fresh, { type: "copied" }).copied).toBe(true);
    expect(usersPanel(shown, { type: "copy_expired" }).copied).toBe(false);
  });

  it("the result is dropped when its person leaves the active list (disabled meanwhile)", () => {
    expect(usersPanel(shown, { type: "active", ids: [1, 3] })).toEqual(USERS_PANEL_IDLE);
  });

  it("a confirm on someone who left the active list closes too", () => {
    const asked = usersPanel(USERS_PANEL_IDLE, { type: "ask", kind: "reset", id: 2 });
    expect(usersPanel(asked, { type: "active", ids: [1] })).toEqual(USERS_PANEL_IDLE);
  });

  it("an unchanged active list keeps the same state object (no re-render)", () => {
    expect(usersPanel(shown, { type: "active", ids: [1, 2] })).toBe(shown);
    expect(usersPanel(USERS_PANEL_IDLE, { type: "active", ids: [] })).toBe(USERS_PANEL_IDLE);
  });
});

describe("copying the temporary password", () => {
  it("writes the password and reports no error", async () => {
    const written: string[] = [];
    expect(await copyResetPassword("Abc123", async (t) => void written.push(t))).toBeNull();
    expect(written).toEqual(["Abc123"]);
  });

  it("a refused clipboard reads the copy-failure text", async () => {
    expect(await copyResetPassword("Abc123", () => Promise.reject(new Error("denied")))).toBe(
      "Não foi possível copiar. Selecione a senha e use Ctrl+C.",
    );
  });
});
