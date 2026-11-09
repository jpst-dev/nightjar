// View models and REST calls for the admin page (pure / transport-injected).
import type { Channel, CreateInviteRequest, Invite, User } from "@api/index";
import { copy } from "../copy";
import type { Api } from "../lib/api";
import { messageFor, type AppError } from "../lib/errors";

export type AdminTransport = Pick<Api, "get" | "post" | "patch" | "del">;

/** Same limits as the backend (channels.rs / invites.rs). */
export const MAX_CHANNEL_NAME = 40;
export const INVITE_USES = { min: 1, max: 50 } as const;
export const INVITE_HOURS = { min: 1, max: 720 } as const;

const byName = (a: User, b: User) => a.username.localeCompare(b.username);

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

/** Hours (rounded up) under two days, whole days from then on. */
export function inviteExpiryText(inv: Invite, nowSec: number): string {
  const left = inv.expires_at - nowSec;
  if (left <= 0) return copy.admin.invites.expired;
  const hours = Math.ceil(left / 3600);
  if (hours < 48) return copy.admin.invites.expiresInHours(hours);
  return copy.admin.invites.expiresInDays(Math.floor(hours / 24));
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

/**
 * Admin REST calls. Channels and users refresh through WS events (the store); invites
 * have no events, so mutating calls return the refetched list.
 */
export class AdminApi {
  constructor(private readonly api: AdminTransport) {}

  createChannel(name: string): Promise<Channel> {
    return this.api.post<Channel>("/api/channels", { kind: "voice", name: name.trim() });
  }

  renameChannel(id: number, name: string): Promise<Channel> {
    return this.api.patch<Channel>(`/api/channels/${id}`, { name: name.trim() });
  }

  deleteChannel(id: number): Promise<void> {
    return this.api.del(`/api/channels/${id}`);
  }

  listInvites(): Promise<Invite[]> {
    return this.api.get<Invite[]>("/api/invites");
  }

  async createInvite(req: CreateInviteRequest): Promise<Invite[]> {
    await this.api.post<Invite>("/api/invites", req);
    return this.listInvites();
  }

  async revokeInvite(code: string): Promise<Invite[]> {
    await this.api.del(`/api/invites/${encodeURIComponent(code)}`);
    return this.listInvites();
  }

  async disableUser(id: number): Promise<void> {
    await this.api.post<void>(`/api/users/${id}/disable`);
  }

  async enableUser(id: number): Promise<void> {
    await this.api.post<void>(`/api/users/${id}/enable`);
  }
}
