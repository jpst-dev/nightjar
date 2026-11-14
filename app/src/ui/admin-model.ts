// View models and REST calls for the admin page (pure / transport-injected).
import type { Channel, CreateInviteRequest, Invite, ResetPasswordResponse, User } from "@api/index";
import { copy } from "../copy";
import type { Api } from "../lib/api";
import { shownName } from "../state/people";
import { messageFor, type AppError } from "../lib/errors";

export type AdminTransport = Pick<Api, "get" | "post" | "patch" | "del">;

/** Same limits as the backend (channels.rs / invites.rs). */
export const MAX_CHANNEL_NAME = 40;
export const INVITE_USES = { min: 1, max: 50 } as const;
export const INVITE_HOURS = { min: 1, max: 720 } as const;
/** The form's prefill: one person, a week (the same as `invite_default_hours` in config.example.toml). */
export const INVITE_DEFAULTS = { uses: 1, hours: 168 } as const;

/** A new array, newest first (ties by code), so a just-created invite sits right under the form. */
export function invitesNewestFirst(list: Invite[]): Invite[] {
  return [...list].sort((a, b) => b.created_at - a.created_at || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

const byName = (a: User, b: User) => shownName(a).localeCompare(shownName(b));

/** Active users (admins first, then by name) and the "Desativados" list (by name). */
export function splitUsers(users: Iterable<User>): { active: User[]; disabled: User[] } {
  const active: User[] = [];
  const disabled: User[] = [];
  for (const u of users) (u.disabled ? disabled : active).push(u);
  active.sort((a, b) => Number(b.is_admin) - Number(a.is_admin) || byName(a, b));
  disabled.sort(byName);
  return { active, disabled };
}

export function inviteUsesText(inv: Invite): string {
  return copy.admin.invites.usesText(inv.uses, inv.max_uses);
}

/** Hours (rounded up) under two days; "2 dias e N h" for 48-71 h; from 72 h whole days, rounded to the nearest. */
export function inviteExpiryText(inv: Invite, nowSec: number): string {
  const left = inv.expires_at - nowSec;
  if (left <= 0) return copy.admin.invites.expired;
  const hours = Math.ceil(left / 3600);
  if (hours < 48) return copy.admin.invites.expiresInHours(hours);
  if (hours < 72) {
    const extra = hours - 48;
    return extra === 0 ? copy.admin.invites.expiresInDays(2) : copy.admin.invites.expiresInDaysHours(2, extra);
  }
  return copy.admin.invites.expiresInDays(Math.round(hours / 24));
}

export type InviteForm = { uses: string; hours: string };
export type InviteFormResult = { ok: true; req: CreateInviteRequest } | { ok: false; error: string };

function intIn(raw: string, range: { min: number; max: number }): number | null {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= range.min && n <= range.max ? n : null;
}

export function parseInviteForm(f: InviteForm): InviteFormResult {
  const uses = intIn(f.uses, INVITE_USES);
  if (uses === null) return { ok: false, error: copy.admin.invites.invalidUses };
  const hours = intIn(f.hours, INVITE_HOURS);
  if (hours === null) return { ok: false, error: copy.admin.invites.invalidHours };
  return { ok: true, req: { max_uses: uses, expires_in_hours: hours } };
}

/** Client-side mirror of the backend rule: trimmed, 1..40 chars, no control characters. */
export function channelNameError(name: string): string | null {
  const t = name.trim();
  const chars = [...t];
  if (chars.length === 0) return copy.admin.channels.missingName;
  if (chars.length > MAX_CHANNEL_NAME) return copy.admin.channels.tooLong;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(t)) return copy.errors.byCode.invalid_name!;
  return null;
}

function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "kind" in e;
}

export function adminErrorText(e: unknown): string {
  return isAppError(e) ? messageFor(e) : copy.errors.unknown("unknown");
}

/** A profile photo or server icon upload: a 413 is the server's 256 KiB limit (the chat's 25 MB text would mislead). */
export function imageUploadErrorText(e: unknown): string {
  return isAppError(e) && e.kind === "api" && e.code === "upload_too_large"
    ? copy.profile.errors.uploadTooLarge
    : adminErrorText(e);
}

/**
 * A password reset's error: an older server has no route (404/405; an unknown id is not told
 * apart, since the list comes from the store and users are never deleted).
 */
export function resetPasswordErrorText(e: unknown): string {
  const t = copy.admin.users;
  if (isAppError(e) && e.kind === "api") {
    if (e.status === 404 || e.status === 405) return t.resetServerTooOld;
    if (e.code === "cannot_reset_admin") return t.resetAdminCannot;
    if (e.code === "user_disabled") return t.resetDisabled;
  }
  return adminErrorText(e);
}

/** A confirm row open on a user: "Desativar" or "Redefinir senha". */
export type UserConfirm = { kind: "disable" | "reset"; id: number };
/** The one-time reset result; it lives only in this state and is dropped on "Fechar". */
export type ResetResult = { id: number; name: string; password: string };
/** The users card's rows state: at most one confirm row, at most one shown password. */
export type UsersPanel = { confirm: UserConfirm | null; result: ResetResult | null; copied: boolean };
export type UsersPanelEvent =
  | { type: "ask"; kind: UserConfirm["kind"]; id: number }
  | { type: "cancel" }
  | { type: "disabled" }
  | { type: "reset_done"; id: number; name: string; password: string }
  | { type: "close_result" }
  | { type: "copied" }
  | { type: "copy_expired" }
  /** The active users' ids after a store change. */
  | { type: "active"; ids: number[] };

export const USERS_PANEL_IDLE: UsersPanel = { confirm: null, result: null, copied: false };

/**
 * The users card's transitions. Any confirm drops a shown password; so does "Fechar" and its
 * person leaving the active list (disabled meanwhile). Unchanged input returns the same object.
 */
export function usersPanel(s: UsersPanel, ev: UsersPanelEvent): UsersPanel {
  switch (ev.type) {
    case "ask":
      return { confirm: { kind: ev.kind, id: ev.id }, result: null, copied: false };
    case "cancel":
    case "disabled":
      return { ...s, confirm: null };
    case "reset_done":
      return { confirm: null, result: { id: ev.id, name: ev.name, password: ev.password }, copied: false };
    case "close_result":
      return { ...s, result: null, copied: false };
    case "copied":
      return s.result === null ? s : { ...s, copied: true };
    case "copy_expired":
      return s.copied ? { ...s, copied: false } : s;
    case "active": {
      const ids = new Set(ev.ids);
      const dropConfirm = s.confirm !== null && !ids.has(s.confirm.id);
      const dropResult = s.result !== null && !ids.has(s.result.id);
      if (!dropConfirm && !dropResult) return s;
      return {
        confirm: dropConfirm ? null : s.confirm,
        result: dropResult ? null : s.result,
        copied: dropResult ? false : s.copied,
      };
    }
  }
}

/** Writes the temporary password (only on the "Copiar" click); null when copied, else the failure text. */
export async function copyResetPassword(password: string, write: (text: string) => Promise<void>): Promise<string | null> {
  try {
    await write(password);
    return null;
  } catch {
    return copy.admin.users.resetCopyFailed;
  }
}

/** The server-name field after a `server_updated`: it follows the server only while nobody has edited it. */
export function nextTypedName(typed: string, prevServer: string, nextServer: string): string {
  return typed === prevServer ? nextServer : typed;
}

/**
 * Outcome of an invite change. The list is refetched even when the change failed; when
 * that refetch fails too, `added`/`removed` say what is known to have happened.
 */
export type InviteChange = {
  list: Invite[] | null;
  added: Invite | null;
  removed: string | null;
  /** The change's error (or the refetch's when only that failed); null on success. */
  error: unknown;
};

/** The list to show after `c`, starting from what was shown. */
export function applyInviteChange(prev: Invite[] | null, c: InviteChange): Invite[] | null {
  if (c.list) return c.list;
  let next = prev ?? [];
  if (c.removed !== null) next = next.filter((i) => i.code !== c.removed);
  if (c.added && !next.some((i) => i.code === c.added!.code)) next = [...next, c.added];
  return prev === null && next.length === 0 ? null : next;
}

function isNotFound(e: unknown): boolean {
  return isAppError(e) && e.kind === "api" && e.status === 404;
}

/**
 * Admin REST calls. Channels and users refresh through WS events (the store); invites
 * have no events, so mutating calls refetch the list (also after a failure).
 */
export class AdminApi {
  constructor(private readonly api: AdminTransport) {}

  createChannel(kind: "voice" | "text", name: string): Promise<Channel> {
    return this.api.post<Channel>("/api/channels", { kind, name: name.trim() });
  }

  renameChannel(id: number, name: string): Promise<Channel> {
    return this.api.patch<Channel>(`/api/channels/${id}`, { name: name.trim() });
  }

  deleteChannel(id: number): Promise<void> {
    return this.api.del(`/api/channels/${id}`);
  }

  /** Removes a person's photo (`204`); the list follows `user_updated`. */
  removeAvatar(id: number): Promise<void> {
    return this.api.del(`/api/users/${id}/avatar`);
  }

  /** Removes a person's display name (`204`); the list follows `user_updated`. */
  removeDisplayName(id: number): Promise<void> {
    return this.api.del(`/api/users/${id}/display-name`);
  }

  listInvites(): Promise<Invite[]> {
    return this.api.get<Invite[]>("/api/invites");
  }

  async createInvite(req: CreateInviteRequest): Promise<InviteChange> {
    let added: Invite | null = null;
    let error: unknown = null;
    try {
      added = (await this.api.post<Invite>("/api/invites", req)) ?? null;
    } catch (e) {
      error = e;
    }
    return this.refetch(added, null, error);
  }

  async revokeInvite(code: string): Promise<InviteChange> {
    let removed: string | null = code;
    let error: unknown = null;
    try {
      await this.api.del(`/api/invites/${encodeURIComponent(code)}`);
    } catch (e) {
      // 404: already gone, which is what revoking wanted (idempotent, no error).
      if (!isNotFound(e)) {
        error = e;
        removed = null;
      }
    }
    return this.refetch(null, removed, error);
  }

  private async refetch(added: Invite | null, removed: string | null, error: unknown): Promise<InviteChange> {
    try {
      return { list: await this.listInvites(), added: null, removed: null, error };
    } catch (e) {
      return { list: null, added, removed, error: error ?? e };
    }
  }

  async disableUser(id: number): Promise<void> {
    await this.api.post<void>(`/api/users/${id}/disable`);
  }

  async enableUser(id: number): Promise<void> {
    await this.api.post<void>(`/api/users/${id}/enable`);
  }

  /** Resets a member's password; the temporary password is shown once and kept nowhere else. */
  async resetPassword(id: number): Promise<string> {
    const res = await this.api.post<ResetPasswordResponse>(`/api/users/${id}/reset-password`);
    return res.temporary_password;
  }
}
