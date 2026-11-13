// When a mention raises a Windows notification (plan 4d, D9) and what it says (D10). Pure; the toast itself
// is shown by `show`, which the caller wires to Rust.

import type { Channel, Message } from "@api/index";
import { copy } from "../copy";
import { mentionsMe } from "./mentions";

export type NotifyContext = {
  meId: number;
  muted: Set<number>;
  /** Whether the app knows the channel. */
  known: (channelId: number) => boolean;
  windowFocused: boolean;
  /** The chat visible on screen (stage, band or panel; not hidden or covered), or null. */
  visibleChatId: number | null;
  /** My status is "Não perturbe": no toasts. */
  dnd: boolean;
};

const BODY_MAX_CHARS = 140;
const REMEMBERED_IDS = 200;

/**
 * A new message notifies when someone else mentions me (directly or with `@todos`) in a known channel that is
 * not muted, while my status is not "Não perturbe", and the window has no focus or that chat is not the visible one.
 */
export function shouldNotify(m: Message, ctx: NotifyContext): boolean {
  if (ctx.dnd) return false;
  if (!ctx.known(m.channel_id) || ctx.muted.has(m.channel_id)) return false;
  if (!mentionsMe(m, ctx.meId)) return false;
  return !ctx.windowFocused || ctx.visibleChatId !== m.channel_id;
}

/** "{author} em #{channel}" for a text channel, "{author} em {room}" for a room; the body is one line, cut at 140. */
export function toastText(m: Message, author: string, channel: Channel): { title: string; body: string } {
  const title =
    channel.kind === "text" ? copy.notify.inText(author, channel.name) : copy.notify.inRoom(author, channel.name);
  const text = m.body.replace(/\s+/g, " ").trim();
  if (text === "") return { title, body: copy.notify.image };
  const chars = [...text];
  return { title, body: chars.length > BODY_MAX_CHARS ? `${chars.slice(0, BODY_MAX_CHARS).join("")}…` : text };
}

/** Shows at most one toast per message id, remembering the last 200 ids seen (the overlap after a reconnect). */
export function createNotifier(show: (channelId: number, t: { title: string; body: string }) => void): {
  onMessage(m: Message, ctx: NotifyContext, author: string, channel: Channel): void;
} {
  const seen = new Set<number>();
  return {
    onMessage(m, ctx, author, channel) {
      if (seen.has(m.id)) return;
      seen.add(m.id);
      if (seen.size > REMEMBERED_IDS) seen.delete(seen.values().next().value!);
      if (shouldNotify(m, ctx)) show(m.channel_id, toastText(m, author, channel));
    },
  };
}
