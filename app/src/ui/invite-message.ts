// The message "Copiar convite" puts on the clipboard (spec "N1"): everything a new friend needs in one paste.
import type { Invite } from "@api/Invite";
import { copy } from "../copy";
import { RELEASES_URL } from "../update/releases";

export const GUIDE_URL = "https://github.com/jpst-dev/nightjar-releases#readme";
export const TAILSCALE_URL = "https://tailscale.com/download";

/**
 * What the friend types in "Endereço do servidor": for https the host with its port (the login
 * field adds https:// by itself); any other origin (the http test stack) goes in whole.
 */
export function inviteAddress(serverUrl: string): string {
  let url: URL;
  try {
    url = new URL(serverUrl);
  } catch {
    return serverUrl;
  }
  return url.protocol === "https:" ? url.host : url.origin;
}

/** How many people the invite still lets in. */
export function invitePeople(inv: Invite): number {
  return Math.max(0, inv.max_uses - inv.uses);
}

/** `dd/mm às hh:mm`, 24 h; `timeZone` undefined = the admin's local zone (tests pass a fixed one). */
export function inviteDeadline(expiresAtSec: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).formatToParts(new Date(expiresAtSec * 1000));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("day")}/${part("month")} às ${part("hour")}:${part("minute")}`;
}

export type CopyOutcome = "copied" | "expired" | "failed";

/**
 * "Copiar convite": re-checks the deadline at click time (the row may have expired while the page
 * was open), then writes the message.
 */
export async function copyInviteMessage(
  input: { serverUrl: string; serverName: string | null; invite: Invite },
  nowSec: number,
  write: (text: string) => Promise<void>,
  timeZone?: string,
): Promise<CopyOutcome> {
  if (input.invite.expires_at <= nowSec) return "expired";
  try {
    await write(buildInviteMessage(input, timeZone));
    return "copied";
  } catch {
    return "failed";
  }
}

export function buildInviteMessage(
  input: { serverUrl: string; serverName: string | null; invite: Invite },
  timeZone?: string,
): string {
  return copy.admin.invites.message({
    serverName: input.serverName,
    address: inviteAddress(input.serverUrl),
    code: input.invite.code,
    people: invitePeople(input.invite),
    until: inviteDeadline(input.invite.expires_at, timeZone),
    download: RELEASES_URL,
    guide: GUIDE_URL,
    tailscale: TAILSCALE_URL,
  });
}
