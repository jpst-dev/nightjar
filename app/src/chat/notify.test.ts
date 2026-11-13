import { describe, expect, it } from "vitest";
import type { Channel, Message } from "@api/index";
import { createNotifier, shouldNotify, toastText, type NotifyContext } from "./notify";

const message = (over: Partial<Message> = {}): Message => ({
  id: 1,
  channel_id: 7,
  author_id: 2,
  client_id: "c",
  body: "oi @ana",
  created_at: 0,
  edited_at: null,
  mentions: [1],
  mentions_everyone: false,
  ...over,
});

const ctx = (over: Partial<NotifyContext> = {}): NotifyContext => ({
  meId: 1,
  muted: new Set(),
  known: () => true,
  windowFocused: false,
  visibleChatId: null,
  dnd: false,
  ...over,
});

describe("shouldNotify", () => {
  it("notifies_when_unfocused", () => {
    expect(shouldNotify(message(), ctx())).toBe(true);
    expect(shouldNotify(message({ mentions: [], mentions_everyone: true }), ctx())).toBe(true);
    expect(shouldNotify(message(), ctx({ visibleChatId: 7 }))).toBe(true);
  });

  it("no_toast_while_dnd", () => {
    expect(shouldNotify(message(), ctx())).toBe(true);
    expect(shouldNotify(message(), ctx({ dnd: true }))).toBe(false);
  });

  it("notifies_when_focused_but_another_chat_is_visible", () => {
    expect(shouldNotify(message(), ctx({ windowFocused: true, visibleChatId: 8 }))).toBe(true);
    expect(shouldNotify(message(), ctx({ windowFocused: true, visibleChatId: null }))).toBe(true);
  });

  it("no_toast_when_focused_and_that_chat_visible", () => {
    expect(shouldNotify(message(), ctx({ windowFocused: true, visibleChatId: 7 }))).toBe(false);
  });

  it("no_toast_without_a_mention_of_me", () => {
    expect(shouldNotify(message({ mentions: [3] }), ctx())).toBe(false);
  });

  it("own_message_never_notifies", () => {
    expect(shouldNotify(message({ author_id: 1 }), ctx())).toBe(false);
    expect(shouldNotify(message({ author_id: 1, mentions: [], mentions_everyone: true }), ctx())).toBe(false);
  });

  it("muted_channel_never_notifies", () => {
    const muted = ctx({ muted: new Set([7]) });
    expect(shouldNotify(message(), muted)).toBe(false);
    expect(shouldNotify(message({ mentions: [], mentions_everyone: true }), muted)).toBe(false);
  });

  it("unknown_channel_never_notifies", () => {
    expect(shouldNotify(message(), ctx({ known: () => false }))).toBe(false);
  });
});

const text: Channel = { id: 7, kind: "text", name: "geral", position: 1 };
const room: Channel = { id: 8, kind: "voice", name: "Sala principal", position: 2 };

describe("createNotifier", () => {
  it("same_message_notifies_once", () => {
    const shown: number[] = [];
    const n = createNotifier((channelId) => shown.push(channelId));
    n.onMessage(message({ id: 1 }), ctx(), "bia", text);
    n.onMessage(message({ id: 1 }), ctx(), "bia", text);
    expect(shown).toEqual([7]);
    for (let id = 2; id <= 202; id++) n.onMessage(message({ id }), ctx(), "bia", text);
    expect(shown).toHaveLength(202);
    n.onMessage(message({ id: 1 }), ctx(), "bia", text);
    expect(shown).toHaveLength(203);
  });

  it("first_id_is_still_deduped_after_199_others", () => {
    const shown: number[] = [];
    const n = createNotifier((channelId) => shown.push(channelId));
    n.onMessage(message({ id: 1 }), ctx(), "bia", text);
    for (let id = 2; id <= 200; id++) n.onMessage(message({ id }), ctx(), "bia", text);
    expect(shown).toHaveLength(200);
    n.onMessage(message({ id: 1 }), ctx(), "bia", text);
    expect(shown).toHaveLength(200);
  });

  it("passes_the_toast_text_and_skips_what_should_not_notify", () => {
    const calls: [number, { title: string; body: string }][] = [];
    const n = createNotifier((channelId, t) => calls.push([channelId, t]));
    n.onMessage(message({ id: 1, author_id: 1 }), ctx(), "ana", text);
    n.onMessage(message({ id: 2 }), ctx(), "bia", text);
    expect(calls).toEqual([[7, { title: "bia em #geral", body: "oi @ana" }]]);
  });
});

describe("toastText", () => {
  it("toast_text", () => {
    expect(toastText(message(), "bia", text)).toEqual({ title: "bia em #geral", body: "oi @ana" });
    expect(toastText(message(), "bia", room).title).toBe("bia em Sala principal");
    expect(toastText(message({ body: "a \n\n  b\tc  " }), "bia", text).body).toBe("a b c");
    const long = "é".repeat(141);
    expect(toastText(message({ body: long }), "bia", text).body).toBe("é".repeat(140) + "…");
    const exact = "é".repeat(140);
    expect(toastText(message({ body: exact }), "bia", text).body).toBe(exact);
    // Counted as Unicode scalar values, not UTF-16 units.
    const emoji = "😀".repeat(141);
    expect(toastText(message({ body: emoji }), "bia", text).body).toBe("😀".repeat(140) + "…");
    expect(toastText(message({ body: "" }), "bia", text).body).toBe("Enviou uma imagem");
    expect(toastText(message({ body: "  \n " }), "bia", text).body).toBe("Enviou uma imagem");
  });
});
