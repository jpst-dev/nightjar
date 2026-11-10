/** The longest a `Definir tecla` capture waits for a key. */
export const CAPTURE_MAX_MS = 30_000;

/**
 * Ends a waiting `Definir tecla` capture that should not go on: the window got hidden (the X to
 * the tray keeps the dialog mounted, and the capture keeps both hooks installed) or
 * `CAPTURE_MAX_MS` passed. `watchHidden` is `watchWindowHidden`. `onExpire` runs at most once;
 * the returned stop (the capture answered or was abandoned) ends the watch and the timer.
 */
export function limitCapture(
  watchHidden: (cb: (hidden: boolean) => void) => () => void,
  onExpire: () => void,
): () => void {
  let ended = false;
  let unwatch: () => void = () => {};
  const stop = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    unwatch();
  };
  const expire = () => {
    if (ended) return;
    stop();
    onExpire();
  };
  const timer = setTimeout(expire, CAPTURE_MAX_MS);
  unwatch = watchHidden((hidden) => {
    if (hidden) expire();
  });
  // A watch that called back at once already ended it.
  if (ended) unwatch();
  return stop;
}
