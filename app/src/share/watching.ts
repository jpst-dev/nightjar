/**
 * Which shares I watch, keyed by user id (never track sid: a republish changes the sid, the
 * person stays watched). Nothing is subscribed until "Assistir" is clicked.
 */
export type Watch = {
  /** In the order of the clicks. */
  watched: number[];
  focused: number | null;
  /** The share in video picture-in-picture; it stays subscribed while the window is hidden. */
  detached: number | null;
};

export type ShareSubscription = { video: boolean; audio: boolean };

export const NO_WATCH: Watch = { watched: [], focused: null, detached: null };

/** Adds `id` (if new) and focuses it. */
export function watch(w: Watch, id: number): Watch {
  const watched = w.watched.includes(id) ? w.watched : [...w.watched, id];
  return { ...w, watched, focused: id };
}

/** Focus moves to the first remaining; `detached` is cleared if it was `id`. */
export function unwatch(w: Watch, id: number): Watch {
  if (!w.watched.includes(id)) return w;
  return keep(w, w.watched.filter((x) => x !== id));
}

export function focus(w: Watch, id: number): Watch {
  return w.watched.includes(id) && w.focused !== id ? { ...w, focused: id } : w;
}

export function detach(w: Watch, id: number | null): Watch {
  if (id !== null && !w.watched.includes(id)) return w;
  return w.detached === id ? w : { ...w, detached: id };
}

/**
 * Drops the people who left the call. Someone who stops sharing stays watched (and keeps
 * focus/detach): when they share again (or a republish lands) it is subscribed at once.
 */
export function prune(w: Watch, inCallIds: Set<number>): Watch {
  const watched = w.watched.filter((id) => inCallIds.has(id));
  return watched.length === w.watched.length ? w : keep(w, watched);
}

function keep(w: Watch, watched: number[]): Watch {
  if (watched.length === 0) return NO_WATCH;
  const focused = w.focused !== null && watched.includes(w.focused) ? w.focused : watched[0]!;
  const detached = w.detached !== null && watched.includes(w.detached) ? w.detached : null;
  return { watched, focused, detached };
}

/**
 * Per watched person: audio always; video unless the window is hidden (minimized/hidden
 * windows unsubscribe video — WebView2 stays `visible`), except the detached share.
 * Anyone missing from the map gets nothing.
 */
export function desiredSubscriptions(w: Watch, hidden: boolean): Map<number, ShareSubscription> {
  const out = new Map<number, ShareSubscription>();
  for (const id of w.watched) out.set(id, { video: !hidden || id === w.detached, audio: true });
  return out;
}
