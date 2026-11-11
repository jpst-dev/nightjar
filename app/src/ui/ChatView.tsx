import type { Message, User } from "@api/index";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChatSession, ChatSnapshot } from "../chat/session";
import { rows, type ChatList } from "../chat/timeline";
import { copy } from "../copy";
import { messageFor } from "../lib/errors";
import { ChatComposer } from "./ChatComposer";
import { ChatDeleteDialog } from "./ChatDeleteDialog";
import { ChatMessage } from "./ChatMessage";

/** Within this many pixels of the bottom the list counts as at its end. */
const END_SLACK_PX = 16;
/** Within this many pixels of an edge the next page loads. */
const EDGE_PX = 200;
/** Space left above the "Novas mensagens" line when a chat opens there. */
const UNREAD_MARGIN_PX = 40;

export type ScrollMetrics = { scrollTop: number; scrollHeight: number; clientHeight: number };
/** A row's key and its top, relative to the scroller's visible top. */
export type Anchor = { key: string; offset: number };

export function isAtBottom(m: ScrollMetrics): boolean {
  return m.scrollHeight - m.scrollTop - m.clientHeight <= END_SLACK_PX;
}

/** Where a chat opens: the unread line near the top (`unreadTop` is its offset in the content), else the end. */
export function initialScrollTop(v: { unreadTop: number | null; scrollHeight: number; clientHeight: number }): number {
  const end = Math.max(0, v.scrollHeight - v.clientHeight);
  return v.unreadTop === null ? end : Math.max(0, Math.min(v.unreadTop - UNREAD_MARGIN_PX, end));
}

/** The pages to ask for at this scroll position: one direction at a time, only while there is more. */
export function edgeLoads(
  m: ScrollMetrics,
  list: Pick<ChatList, "hasOlder" | "hasNewer">,
  loading: Pick<ChatSnapshot, "loadingOlder" | "loadingNewer">,
): { older: boolean; newer: boolean } {
  return {
    older: m.scrollTop <= EDGE_PX && list.hasOlder && !loading.loadingOlder,
    newer: m.scrollHeight - m.scrollTop - m.clientHeight <= EDGE_PX && list.hasNewer && !loading.loadingNewer,
  };
}

/** The first row still visible (its bottom below the scroller's top); offsets relative to that top. */
export function pickAnchor(items: { key: string; top: number; bottom: number }[]): Anchor | null {
  const row = items.find((r) => r.bottom > 0);
  return row ? { key: row.key, offset: row.top } : null;
}

/** The scroll position that puts the anchor row back at the offset it had. */
export function restoredScrollTop(scrollTop: number, before: number, after: number): number {
  return scrollTop + (after - before);
}

/** The newest loaded id, reported while the chat is active and scrolled to its end. */
export function seenId(list: ChatList, active: boolean, atBottom: boolean): number | null {
  const last = list.messages[list.messages.length - 1];
  return active && atBottom && last ? last.id : null;
}

function metricsOf(el: HTMLElement): ScrollMetrics {
  return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
}

function rowElements(el: HTMLElement): HTMLElement[] {
  return [...el.querySelectorAll<HTMLElement>("[data-key]")];
}

function captureAnchor(el: HTMLElement): Anchor | null {
  const top = el.getBoundingClientRect().top;
  const items: { key: string; top: number; bottom: number }[] = [];
  for (const row of rowElements(el)) {
    const r = row.getBoundingClientRect();
    items.push({ key: row.dataset.key!, top: r.top - top, bottom: r.bottom - top });
    if (r.bottom - top > 0) break;
  }
  return pickAnchor(items);
}

function anchorOffset(el: HTMLElement, key: string): number | null {
  const row = rowElements(el).find((r) => r.dataset.key === key);
  return row ? row.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
}

type ViewState = {
  /** The channel the scroll was placed for on open; null until a list is ready. */
  positionedFor: number | null;
  /** At the end of the whole chat: new messages keep it there. */
  follow: boolean;
  /** I sent: go to the end, also while the end is still being reloaded. */
  wantEnd: boolean;
  anchor: Anchor | null;
  seen: number | null;
};

export type ChatViewProps = {
  session: ChatSession;
  snapshot: ChatSnapshot;
  /** The room's name. */
  place: string;
  users: Map<number, User>;
  me: User;
  /** The newest loaded id, while `active` and at the end. */
  onSeen(id: number): void;
  active: boolean;
  variant: "stage" | "panel";
};

const noop = () => {};
const noSave = async () => null;

/** A room's chat: the message list with its scrolling, the composer and the delete dialog. */
export function ChatView({ session, snapshot, place, users, me, onSeen, active, variant }: ChatViewProps) {
  const { list, status, channelId } = snapshot;
  const ready = status === "ready" && list !== null;

  const [draftState, setDraftState] = useState<{ channelId: number | null; text: string }>({
    channelId: null,
    text: "",
  });
  const draft =
    draftState.channelId === channelId ? draftState.text : channelId === null ? "" : session.draft(channelId);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const view = useRef<ViewState>({ positionedFor: null, follow: true, wantEnd: false, anchor: null, seen: null });
  const latest = useRef({ snapshot, active, onSeen, session });
  latest.current = { snapshot, active, onSeen, session };

  const rowList = useMemo(() => (list ? rows(list, me.id, new Date()) : []), [list, me.id]);
  const authorOf = (id: number): User | undefined => users.get(id) ?? (id === me.id ? me : undefined);

  /** After any move: whether it follows the end, the anchor, the pages at the edges and the read report. */
  const settle = useCallback(() => {
    const el = scrollRef.current;
    const { snapshot: s, active: isActive, onSeen: seen, session: chat } = latest.current;
    if (!el || !s.list || s.status !== "ready") return;
    const v = view.current;
    const m = metricsOf(el);
    const bottom = isAtBottom(m);
    if (!bottom || !s.list.hasNewer) v.wantEnd = false;
    v.follow = bottom && !s.list.hasNewer;
    v.anchor = captureAnchor(el);
    const loads = edgeLoads(m, s.list, s);
    if (loads.older) void chat.loadOlder();
    if (loads.newer) void chat.loadNewer();
    const id = seenId(s.list, isActive, bottom);
    if (id !== null && id !== v.seen) {
      v.seen = id;
      seen(id);
    }
  }, []);

  /** Keeps the end, or the first visible row, in place across a change of the content or the size. */
  const hold = useCallback((el: HTMLElement) => {
    const v = view.current;
    if (v.wantEnd || v.follow) {
      el.scrollTop = el.scrollHeight;
    } else if (v.anchor) {
      const offset = anchorOffset(el, v.anchor.key);
      if (offset !== null) el.scrollTop = restoredScrollTop(el.scrollTop, v.anchor.offset, offset);
    }
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const v = view.current;
    if (!el || !list || status !== "ready") {
      v.positionedFor = null;
      return;
    }
    if (v.positionedFor !== list.channelId) {
      v.positionedFor = list.channelId;
      v.wantEnd = false;
      v.seen = null;
      const line = el.querySelector<HTMLElement>(".chat-new");
      const unreadTop = line
        ? line.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
        : null;
      el.scrollTop = initialScrollTop({ unreadTop, ...metricsOf(el) });
    } else {
      hold(el);
    }
    settle();
  }, [list, status, active, hold, settle]);

  // The composer growing, the panel resizing, a row growing: keep the same place.
  useEffect(() => {
    const el = scrollRef.current;
    if (!ready || !el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      hold(el);
      settle();
    });
    observer.observe(el);
    if (listRef.current) observer.observe(listRef.current);
    return () => observer.disconnect();
  }, [ready, hold, settle]);

  const setDraft = (text: string) => {
    if (channelId === null) return;
    session.setDraft(channelId, text);
    setDraftState({ channelId, text });
  };
  const send = (text: string) => {
    if (!ready) return;
    view.current.wantEnd = true;
    session.send(text);
    setDraft("");
  };
  const cancelEdit = useCallback(() => setEditingId(null), []);
  const cancelDelete = useCallback(() => setDeletingId(null), []);
  const saveEdit = async (id: number, text: string): Promise<string | null> => {
    const error = await session.edit(id, text);
    if (error) return messageFor(error);
    setEditingId((current) => (current === id ? null : current));
    return null;
  };
  const confirmDelete = async (id: number): Promise<string | null> => {
    const error = await session.remove(id);
    if (error) return messageFor(error);
    setDeletingId((current) => (current === id ? null : current));
    return null;
  };

  const deleting: Message | undefined =
    deletingId === null ? undefined : list?.messages.find((m) => m.id === deletingId);

  return (
    <div className={`chat-view ${variant}`}>
      {ready ? (
        <div className="chat-scroll" ref={scrollRef} onScroll={settle}>
          <div className="chat-list" ref={listRef}>
            {snapshot.loadingOlder && <p className="chat-more">{copy.chat.loading}</p>}
            {rowList.length === 0 && <p className="chat-state">{copy.chat.empty}</p>}
            {rowList.map((row) => {
              switch (row.kind) {
                case "day":
                  return (
                    <div key={row.key} className="chat-day" data-key={row.key}>
                      <span>{row.label}</span>
                    </div>
                  );
                case "unread":
                  return (
                    <div key={row.key} className="chat-new" data-key={row.key} role="separator">
                      <span>{copy.chat.newMessages}</span>
                    </div>
                  );
                case "message": {
                  const m = row.message;
                  const mine = m.author_id === me.id;
                  return (
                    <ChatMessage
                      key={row.key}
                      row={row}
                      author={authorOf(m.author_id)}
                      mine={mine}
                      canDelete={mine || me.is_admin}
                      editing={editingId === m.id}
                      onEdit={() => setEditingId(m.id)}
                      onEditSave={(text) => saveEdit(m.id, text)}
                      onEditCancel={cancelEdit}
                      onDelete={() => setDeletingId(m.id)}
                      onRetry={noop}
                      onDiscard={noop}
                    />
                  );
                }
                case "pending": {
                  const clientId = row.pending.clientId;
                  return (
                    <ChatMessage
                      key={row.key}
                      row={row}
                      author={me}
                      mine
                      canDelete={false}
                      editing={false}
                      onEdit={noop}
                      onEditSave={noSave}
                      onEditCancel={noop}
                      onDelete={noop}
                      onRetry={() => session.retry(clientId)}
                      onDiscard={() => session.discard(clientId)}
                    />
                  );
                }
              }
            })}
          </div>
        </div>
      ) : (
        <p className="chat-state" role={status === "error" ? "alert" : undefined}>
          {status === "error" ? copy.chat.loadFailed : copy.chat.loading}
        </p>
      )}
      <ChatComposer place={place} draft={draft} onDraft={setDraft} onSend={send} disabled={!ready} />
      {deleting && (
        <ChatDeleteDialog
          message={deleting}
          author={authorOf(deleting.author_id)}
          onCancel={cancelDelete}
          onConfirm={() => confirmDelete(deleting.id)}
        />
      )}
    </div>
  );
}
