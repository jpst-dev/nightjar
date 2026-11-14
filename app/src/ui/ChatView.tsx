import type { Message, User } from "@api/index";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import type { ChatSession, ChatSnapshot, SendImagesResult } from "../chat/session";
import { rows, type ChatList, type Row } from "../chat/timeline";
import { copy } from "../copy";
import { messageFor } from "../lib/errors";
import { charCount, ChatComposer, MAX_CHARS, type MentionRequest } from "./ChatComposer";
import { ChatDeleteDialog } from "./ChatDeleteDialog";
import { imageSrc } from "./ChatImage";
import { photoUrl } from "../state/people";
import { ChatImageViewer, viewerOpenFor } from "./ChatImageViewer";
import { ChatMessage, type ChatMessageProps } from "./ChatMessage";
import { draggingFiles, type DragLike } from "./file-drag";

export type { DragLike } from "./file-drag";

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

const nearTop = (m: ScrollMetrics) => m.scrollTop <= EDGE_PX;
const nearEnd = (m: ScrollMetrics) => m.scrollHeight - m.scrollTop - m.clientHeight <= EDGE_PX;

/** Edges whose last page failed: no new request there until the list has left that edge's zone. */
export type EdgeBlocked = { older: boolean; newer: boolean };
export type LoadView = Pick<ChatSnapshot, "list" | "loadingOlder" | "loadingNewer">;
const NOT_BLOCKED: EdgeBlocked = { older: false, newer: false };

/**
 * The blocked edges after a change from `prev` to `next`: a load whose flag went true to false with the list
 * unchanged failed, and blocks its edge; a blocked edge re-arms once the position is outside its 200 px zone.
 */
export function nextBlocked(blocked: EdgeBlocked, prev: LoadView, next: LoadView, m: ScrollMetrics): EdgeBlocked {
  const failed = (was: boolean, is: boolean) => was && !is && prev.list === next.list;
  return {
    older: (blocked.older || failed(prev.loadingOlder, next.loadingOlder)) && nearTop(m),
    newer: (blocked.newer || failed(prev.loadingNewer, next.loadingNewer)) && nearEnd(m),
  };
}

/** The pages to ask for at this scroll position: one at a time per edge, while there is more and not blocked. */
export function edgeLoads(
  m: ScrollMetrics,
  list: Pick<ChatList, "hasOlder" | "hasNewer">,
  loading: Pick<ChatSnapshot, "loadingOlder" | "loadingNewer">,
  blocked: EdgeBlocked = NOT_BLOCKED,
): { older: boolean; newer: boolean } {
  return {
    older: nearTop(m) && list.hasOlder && !loading.loadingOlder && !blocked.older,
    newer: nearEnd(m) && list.hasNewer && !loading.loadingNewer && !blocked.newer,
  };
}

export type FocusTarget = { kind: "row"; key: string } | { kind: "composer" };

/**
 * Where the focus goes when a message's editor or delete dialog closes. `keys` are the focusable rows in order
 * (as they were when it opened). Kept: that row. Deleted: the next row, else the previous, else the composer.
 */
export function focusAfterClose(key: string, keys: string[], deleted: boolean): FocusTarget {
  const i = keys.indexOf(key);
  if (i === -1) return { kind: "composer" };
  const target = deleted ? (keys[i + 1] ?? keys[i - 1]) : key;
  return target === undefined ? { kind: "composer" } : { kind: "row", key: target };
}

/**
 * The focus target when an edit of message `id` ends: only when that editor is the open one. Esc may have closed
 * it while the save was in flight; the save's answer then aims at nothing.
 */
export function editCloseFocus(editingId: number | null, id: number, keys: string[]): FocusTarget | null {
  return editingId === id ? focusAfterClose(`m:${id}`, keys, false) : null;
}

/**
 * The message list's one Tab stop among the focusable rows `keys` (in order): the last row focused in this chat
 * while it is still listed, else the newest. Null: no rows.
 */
export function tabStopKey(keys: string[], lastFocused: string | null): string | null {
  if (lastFocused !== null && keys.includes(lastFocused)) return lastFocused;
  return keys[keys.length - 1] ?? null;
}

/**
 * Where a key pressed on the focused row `current` moves the focus: ArrowUp/ArrowDown to the previous/next row,
 * Home/End to the first/last loaded row. Null: not a move (another key, an arrow past an end, a row not listed).
 */
export function rovingKey(keys: string[], current: string, key: string): string | null {
  const i = keys.indexOf(current);
  if (i === -1) return null;
  switch (key) {
    case "ArrowUp":
      return keys[i - 1] ?? null;
    case "ArrowDown":
      return keys[i + 1] ?? null;
    case "Home":
      return keys[0]!;
    case "End":
      return keys[keys.length - 1]!;
    default:
      return null;
  }
}

/** Where the focus is when a pending target is applied: <body>, the composer, the rest of the chat, or outside. */
export type FocusPlace = "none" | "composer" | "chat" | "elsewhere";

/** A pending focus target moves the focus only from nowhere or from inside the chat, never from the composer or outside. */
export function mayRestoreFocus(place: FocusPlace): boolean {
  return place === "none" || place === "chat";
}

function focusPlace(root: HTMLElement | null, composer: HTMLElement | null): FocusPlace {
  const active = document.activeElement;
  if (!active || active === document.body) return "none";
  if (active === composer) return "composer";
  return root?.contains(active) ? "chat" : "elsewhere";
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

/** At the end of the whole chat: scrolled to the bottom with no newer page left to load. */
export function atEndOf(bottom: boolean, list: ChatList): boolean {
  return bottom && !list.hasNewer;
}

/**
 * What a file drag over the chat does: "send" (a copy), "blocked" (the delete dialog is open, or it is over an
 * edit field: no drop), "not-ready" (no copy cursor; a drop that still arrives gets the composer's notice).
 */
export type DropMode = "send" | "blocked" | "not-ready";

export function dropMode(v: { ready: boolean; dialogOpen: boolean; inEditBox: boolean }): DropMode {
  if (v.dialogOpen || v.inEditBox) return "blocked";
  return v.ready ? "send" : "not-ready";
}

/** The drag is over a message's edit field (any element inside it). */
export function insideEditBox(target: EventTarget | null): boolean {
  const el = target as Partial<Pick<Element, "closest">> | null;
  return typeof el?.closest === "function" && el.closest(".chat-editbox") !== null;
}

/**
 * A file drag over the chat: taken (so the webview never opens the file), with the copy cursor only when it can
 * send. Other drags (text, a link) are left alone.
 */
export function allowFileDrag(e: DragLike, mode: DropMode): void {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = mode === "send" ? "copy" : "none";
}

/** Files dropped on the chat go to `onImages` (the session refuses the ones that are not images, with the reason). */
export function dropImages(e: DragLike, mode: DropMode, onImages: (files: File[]) => void): void {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  const files = Array.from(e.dataTransfer!.files);
  if (mode !== "blocked" && files.length > 0) onImages(files);
}

/** The text that goes with the first image (D2): the trimmed draft; null when it is over the limit (it stays). */
export function draftForImages(draft: string): string | null {
  return charCount(draft) > MAX_CHARS ? null : draft.trim();
}

/** What an image send needs from ChatView, read at each step (the chat may change while the session measures). */
export type ImageSendView = {
  ready(): boolean;
  /** The draft as it is now. */
  draft(): string;
  send(files: File[], text: string): Promise<SendImagesResult>;
  clearDraft(): void;
  notice(text: string | null): void;
  /** The list follows its end for the new rows; off again when nothing was sent. */
  following(on: boolean): void;
};

/**
 * Picked, pasted or dropped images: one message per image, the draft with the first (D2). The draft's text rides
 * with one send at a time: a send that starts while another still carries it goes without text. The draft clears
 * once something was sent with it, unless it changed meanwhile; a send that sent nothing leaves it for the next.
 * Not ready: nothing is sent, and the composer says why.
 */
export function createImageSends(view: () => ImageSendView): (files: File[]) => Promise<void> {
  let carried: string | null = null;
  return async (files) => {
    const v = view();
    if (!v.ready()) {
      v.notice(copy.chat.image.notReady);
      return;
    }
    if (files.length === 0) return;
    v.notice(null);
    const taken = v.draft();
    const own = carried === null ? draftForImages(taken) : null;
    if (own) carried = own;
    v.following(true);
    try {
      const result = await v.send(files, own ?? "");
      const now = view();
      if (result.sent === 0) now.following(false);
      if (result.sent > 0 && own !== null && now.draft() === taken) now.clearDraft();
      if (result.refusal) now.notice(result.refusal);
    } finally {
      if (own) carried = null;
    }
  };
}

/** What a row's buttons do, by message id or client id: ChatView's latest handlers. */
export type RowHandlers = {
  edit(id: number): void;
  saveEdit(id: number, text: string): Promise<string | null>;
  endEdit(id: number): void;
  openDelete(id: number): void;
  openImage(id: number): void;
  retry(clientId: string): void;
  discard(clientId: string): void;
  cancel(clientId: string): void;
};
export type RowCallbacks = Pick<
  ChatMessageProps,
  "onEdit" | "onEditSave" | "onEditCancel" | "onDelete" | "onOpenImage" | "onRetry" | "onDiscard" | "onCancel"
>;
type MessageOrPending = Extract<Row, { kind: "message" | "pending" }>;

const noop = () => {};
const noSave = async () => null;

/**
 * One set of callbacks per row key, made once and kept while the row is listed, so a memoized row gets the same
 * functions on every render; each one calls the handlers `handlers()` returns at that moment.
 */
export function createRowCallbacks(handlers: () => RowHandlers): {
  get(row: MessageOrPending): RowCallbacks;
  /** Forgets the rows whose key is not in `keys`. */
  keep(keys: Iterable<string>): void;
} {
  const cache = new Map<string, RowCallbacks>();
  const make = (row: MessageOrPending): RowCallbacks => {
    if (row.kind === "message") {
      const id = row.message.id;
      return {
        onEdit: () => handlers().edit(id),
        onEditSave: (text) => handlers().saveEdit(id, text),
        onEditCancel: () => handlers().endEdit(id),
        onDelete: () => handlers().openDelete(id),
        onOpenImage: () => handlers().openImage(id),
        onRetry: noop,
        onDiscard: noop,
        onCancel: noop,
      };
    }
    const clientId = row.pending.clientId;
    return {
      onEdit: noop,
      onEditSave: noSave,
      onEditCancel: noop,
      onDelete: noop,
      onOpenImage: noop,
      onRetry: () => handlers().retry(clientId),
      onDiscard: () => handlers().discard(clientId),
      onCancel: () => handlers().cancel(clientId),
    };
  };
  return {
    get(row) {
      let callbacks = cache.get(row.key);
      if (!callbacks) {
        callbacks = make(row);
        cache.set(row.key, callbacks);
      }
      return callbacks;
    },
    keep(keys) {
      const listed = new Set(keys);
      for (const key of cache.keys()) if (!listed.has(key)) cache.delete(key);
    },
  };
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
  /** The last value given to `onAtEnd`; null until the first settle reports one. */
  atEnd: boolean | null;
  blocked: EdgeBlocked;
  /** The load flags and list the last settle saw, to tell a failed page. */
  lastLoad: LoadView | null;
};

export type ChatViewProps = {
  session: ChatSession;
  snapshot: ChatSnapshot;
  /** Where the chat is, for the composer: the room's name, or "#name" for a text channel (`chatHeading`). */
  place: string;
  /** The delete dialog's text (`chatHeading`): "na sala" or "no canal". */
  deleteBody: string;
  users: Map<number, User>;
  me: User;
  /** In a call in any room: "na chamada" in the composer's `@` list. */
  inCall(id: number): boolean;
  /** The newest loaded id, while `active` and at the end. */
  onSeen(id: number): void;
  /** Whether the list is at the end of the whole chat, reported when it changes. */
  onAtEnd?(atEnd: boolean): void;
  active: boolean;
  variant: "stage" | "panel";
  /** Prefixes the path of a message's image. */
  serverUrl: string;
  /** The window is minimized or in the tray (the signal `chatActive` uses): no image is drawn meanwhile. */
  windowHidden: boolean;
  /** The clock for the day labels; pass a stable function (the rows are memoized on it). */
  now?: () => Date;
  /**
   * Asked after each render with whether the list is ready: true puts the cursor in the composer (a chat opened
   * with the pointer, once). Without it the focus rules stay as they are.
   */
  takeComposerFocus?: (channelId: number, ready: boolean) => boolean;
  /** "Mencionar" from the person menu, for the composer. */
  mention?: MentionRequest;
};

const systemNow = () => new Date();

/**
 * A room's chat: the message list with its scrolling, the composer and the delete dialog. Files dropped anywhere on
 * it are sent as images.
 */
export function ChatView(props: ChatViewProps) {
  const { session, snapshot, place, users, me, onSeen, active, variant, now = systemNow, takeComposerFocus } = props;
  const { serverUrl, windowHidden, onAtEnd, deleteBody, inCall } = props;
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
  const [viewingId, setViewingId] = useState<number | null>(null);
  const viewRef = useRef<{ id: number; keys: string[] } | null>(null);
  /** The last refused image's reason, until the next send or keystroke. */
  const [notice, setNotice] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const view = useRef<ViewState>({
    positionedFor: null,
    follow: true,
    wantEnd: false,
    anchor: null,
    seen: null,
    atEnd: null,
    blocked: NOT_BLOCKED,
    lastLoad: null,
  });
  const latest = useRef({ snapshot, active, onSeen, onAtEnd, session });
  latest.current = { snapshot, active, onSeen, onAtEnd, session };
  /** The message being deleted and the focusable rows when its dialog opened. */
  const deleteRef = useRef<{ id: number; keys: string[] } | null>(null);
  /** Where the focus goes after the next render (an editor or the delete dialog just closed); used or dropped then. */
  const focusRef = useRef<FocusTarget | null>(null);
  const editingRef = useRef(editingId);
  editingRef.current = editingId;

  const rowList = useMemo(() => (list ? rows(list, me.id, now()) : []), [list, me.id, now]);
  const focusKeys = useMemo(
    () => rowList.filter((r) => r.kind === "message" || r.kind === "pending").map((r) => r.key),
    [rowList],
  );
  /** The row focused last, with its chat: the list's Tab stop while it is listed. */
  const [focused, setFocused] = useState<{ channelId: number | null; key: string } | null>(null);
  const stopKey = tabStopKey(focusKeys, focused?.channelId === channelId ? focused.key : null);
  const authorOf = (id: number): User | undefined => users.get(id) ?? (id === me.id ? me : undefined);
  // Stored mentions are styled by the active users' current names; kept per users list (the rows are memoized).
  const nameOf = useCallback(
    (id: number): string | null => {
      const user = users.get(id) ?? (id === me.id ? me : undefined);
      return user && !user.disabled ? user.username : null;
    },
    [users, me],
  );
  const pickerUsers = useMemo(() => [...users.values()], [users]);

  /** After any move: whether it follows the end, the anchor, the pages at the edges and the read report. */
  const settle = useCallback(() => {
    const el = scrollRef.current;
    const { snapshot: s, active: isActive, onSeen: seen, onAtEnd: reportEnd, session: chat } = latest.current;
    if (!el || !s.list || s.status !== "ready") return;
    const v = view.current;
    const m = metricsOf(el);
    const bottom = isAtBottom(m);
    if (!bottom || !s.list.hasNewer) v.wantEnd = false;
    const atEnd = atEndOf(bottom, s.list);
    v.follow = atEnd;
    v.anchor = captureAnchor(el);
    const load: LoadView = { list: s.list, loadingOlder: s.loadingOlder, loadingNewer: s.loadingNewer };
    v.blocked = nextBlocked(v.blocked, v.lastLoad ?? load, load, m);
    v.lastLoad = load;
    const loads = edgeLoads(m, s.list, s, v.blocked);
    if (loads.older) void chat.loadOlder();
    if (loads.newer) void chat.loadNewer();
    const id = seenId(s.list, isActive, bottom);
    if (id !== null && id !== v.seen) {
      v.seen = id;
      seen(id);
    }
    if (atEnd !== v.atEnd) {
      v.atEnd = atEnd;
      reportEnd?.(atEnd);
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
      v.blocked = NOT_BLOCKED;
      v.lastLoad = null;
      const line = el.querySelector<HTMLElement>(".chat-new");
      const unreadTop = line
        ? line.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
        : null;
      el.scrollTop = initialScrollTop({ unreadTop, ...metricsOf(el) });
    } else {
      hold(el);
    }
    settle();
    // The load flags are deps so that a settle sees each load end (a failed one changes nothing else).
  }, [list, status, active, snapshot.loadingOlder, snapshot.loadingNewer, hold, settle]);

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
    setNotice(null);
    session.send(text);
    setDraft("");
  };
  // Image sends read this render's chat through a ref: one sender per chat, so the draft rides with one send.
  const imageViewRef = useRef<ImageSendView | null>(null);
  imageViewRef.current = {
    ready: () => ready && channelId !== null,
    draft: () => (channelId === null ? "" : session.draft(channelId)),
    send: (files, text) => session.sendImages(files, text),
    clearDraft: () => setDraft(""),
    notice: setNotice,
    following: (on) => {
      view.current.wantEnd = on;
    },
  };
  const [sendImages] = useState(() => createImageSends(() => imageViewRef.current!));
  // The "wait for the chat" notice goes once the chat is ready.
  useEffect(() => {
    if (ready) setNotice((n) => (n === copy.chat.image.notReady ? null : n));
  }, [ready]);
  const modeOf = (target: EventTarget | null): DropMode =>
    dropMode({ ready, dialogOpen: deletingId !== null || viewingId !== null, inEditBox: insideEditBox(target) });
  const endEdit = (id: number) => {
    const target = editCloseFocus(editingRef.current, id, focusKeys);
    if (!target) return;
    focusRef.current = target;
    editingRef.current = null;
    setEditingId(null);
  };
  const saveEdit = async (id: number, text: string): Promise<string | null> => {
    const error = await session.edit(id, text);
    if (error) return messageFor(error);
    endEdit(id);
    return null;
  };
  const openDelete = (id: number) => {
    deleteRef.current = { id, keys: focusKeys };
    setDeletingId(id);
  };
  const endDelete = useCallback((deleted: boolean) => {
    const d = deleteRef.current;
    if (!d) return;
    deleteRef.current = null;
    focusRef.current = focusAfterClose(`m:${d.id}`, d.keys, deleted);
    setDeletingId(null);
  }, []);
  const cancelDelete = useCallback(() => endDelete(false), [endDelete]);
  const confirmDelete = async (id: number): Promise<string | null> => {
    const error = await session.remove(id);
    if (error) return messageFor(error);
    if (deleteRef.current?.id === id) endDelete(true);
    return null;
  };

  const openViewer = (id: number) => {
    viewRef.current = { id, keys: focusKeys };
    setViewingId(id);
  };
  const endView = useCallback((deleted: boolean) => {
    const v = viewRef.current;
    if (!v) return;
    viewRef.current = null;
    focusRef.current = focusAfterClose(`m:${v.id}`, v.keys, deleted);
    setViewingId(null);
  }, []);
  const closeViewer = useCallback(() => endView(false), [endView]);
  const viewing = viewerOpenFor(list?.messages ?? [], viewingId);
  // Deleted elsewhere (or gone in a reload) while it was open: closed as deleted, the focus back in the chat.
  const viewerVanished = viewingId !== null && viewing === undefined;
  useEffect(() => {
    if (viewerVanished) endView(true);
  }, [viewerVanished, endView]);

  const deleting: Message | undefined =
    deletingId === null ? undefined : list?.messages.find((m) => m.id === deletingId);
  // Deleted elsewhere (or gone in a reload) while its dialog was open: closed as deleted.
  const vanished = deletingId !== null && deleting === undefined;
  useEffect(() => {
    if (vanished) endDelete(true);
  }, [vanished, endDelete]);

  // The rows' callbacks call these through a ref: one set per row, so the memoized rows skip unrelated renders.
  const handlersRef = useRef<RowHandlers | null>(null);
  handlersRef.current = {
    edit: setEditingId,
    saveEdit,
    endEdit,
    openDelete,
    openImage: openViewer,
    retry: (clientId) => session.retry(clientId),
    discard: (clientId) => session.discard(clientId),
    cancel: (clientId) => session.cancel(clientId),
  };
  const [rowCallbacks] = useState(() => createRowCallbacks(() => handlersRef.current!));
  useEffect(() => rowCallbacks.keep(rowList.map((r) => r.key)), [rowCallbacks, rowList]);

  // A chat opened with the pointer: the cursor goes to the composer once the list is ready (Shell decides).
  useEffect(() => {
    if (channelId !== null && takeComposerFocus?.(channelId, ready)) composerRef.current?.focus();
  });

  // Focus anywhere in a row (Tab, an arrow, a click, a focus put back) makes that row the Tab stop.
  const onRowFocus = (e: FocusEvent<HTMLDivElement>) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset.key;
    if (key === undefined || !focusKeys.includes(key)) return;
    setFocused((f) => (f?.channelId === channelId && f.key === key ? f : { channelId, key }));
  };
  // The arrows, Home and End move between rows only from a row itself: not from its edit field or its buttons.
  const onRowKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const key = (e.target as HTMLElement).dataset.key;
    const next = key === undefined ? null : rovingKey(focusKeys, key, e.key);
    const scroller = scrollRef.current;
    if (next === null || !scroller) return;
    e.preventDefault();
    const row = rowElements(scroller).find((r) => r.dataset.key === next);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };

  // ChatView puts the focus back, not the part that closed: the dialog's opener ("Apagar") is hidden by then.
  useEffect(() => {
    const target = focusRef.current;
    focusRef.current = null;
    if (!target || !mayRestoreFocus(focusPlace(rootRef.current, composerRef.current))) return;
    const scroller = scrollRef.current;
    const row =
      target.kind === "row" && scroller ? rowElements(scroller).find((r) => r.dataset.key === target.key) : undefined;
    (row ?? composerRef.current)?.focus();
  });

  return (
    <div
      ref={rootRef}
      className={`chat-view ${variant}`}
      onDragEnter={(e) => allowFileDrag(e, modeOf(e.target))}
      onDragOver={(e) => allowFileDrag(e, modeOf(e.target))}
      onDrop={(e) => dropImages(e, modeOf(e.target), (files) => void sendImages(files))}
    >
      {ready ? (
        <div className="chat-scroll" ref={scrollRef} onScroll={settle}>
          <div className="chat-list" ref={listRef} onFocus={onRowFocus} onKeyDown={onRowKey}>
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
                      meId={me.id}
                      nameOf={nameOf}
                      mine={mine}
                      canDelete={mine || me.is_admin}
                      editing={editingId === m.id}
                      tabStop={row.key === stopKey}
                      serverUrl={serverUrl}
                      imagesHidden={windowHidden}
                      {...rowCallbacks.get(row)}
                    />
                  );
                }
                case "pending":
                  return (
                    <ChatMessage
                      key={row.key}
                      row={row}
                      author={me}
                      meId={me.id}
                      nameOf={nameOf}
                      mine
                      canDelete={false}
                      editing={false}
                      tabStop={row.key === stopKey}
                      serverUrl={serverUrl}
                      imagesHidden={windowHidden}
                      {...rowCallbacks.get(row)}
                    />
                  );
              }
            })}
          </div>
        </div>
      ) : (
        <p className="chat-state" role={status === "error" ? "alert" : undefined}>
          {status === "error" ? (
            <span>
              {copy.chat.loadFailed}{" "}
              <button type="button" className="chat-textbtn" onClick={() => void session.retryOpen()}>
                {copy.chat.retry}
              </button>
            </span>
          ) : (
            copy.chat.loading
          )}
        </p>
      )}
      <ChatComposer
        place={place}
        draft={draft}
        onDraft={(text) => {
          setNotice(null);
          setDraft(text);
        }}
        onSend={send}
        onImages={(files) => void sendImages(files)}
        notice={notice}
        disabled={!ready}
        inputRef={composerRef}
        users={pickerUsers}
        meId={me.id}
        serverUrl={serverUrl}
        inCall={inCall}
        mention={props.mention}
      />
      {deleting && (
        <ChatDeleteDialog
          message={deleting}
          author={authorOf(deleting.author_id)}
          deleteBody={deleteBody}
          serverUrl={serverUrl}
          imagesHidden={windowHidden}
          onCancel={cancelDelete}
          onConfirm={() => confirmDelete(deleting.id)}
        />
      )}
      {viewing?.image && (
        <ChatImageViewer
          src={imageSrc(serverUrl, viewing.image)}
          width={viewing.image.width}
          height={viewing.image.height}
          author={authorOf(viewing.author_id)}
          authorId={viewing.author_id}
          photo={photoUrl(serverUrl, authorOf(viewing.author_id)?.avatar)}
          at={viewing.created_at}
          hidden={windowHidden}
          onClose={closeViewer}
        />
      )}
    </div>
  );
}
