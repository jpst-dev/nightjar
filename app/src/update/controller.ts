// The updater while the app is open: the check every 6 h, "check now", and one install at a time.
// The Rust side keeps one update and, once downloaded, its bytes; a check replaces the kept update (the
// bytes stay only for the same release), and an install that comes back has used them up. So `ready`
// tracks whether the bytes are surely there (false after any check), and an install without them
// downloads first.
import { createStore } from "../state/store";
import { RECHECK_MS, type Offer, type UpdateNative } from "./launch";
import { NOTICE_IDLE, reduceNotice, type NoticeEvent, type NoticeState } from "./notice";
import type { Tried } from "./tried";

/** `installing`: an install is under way ("Atualizar agora" on the update-required screen waits). */
export type UpdateInfo = { enabled: boolean; version: string; notice: NoticeState; installing: boolean };
/** "download-failed": the check found a version but its download failed; the notice offers it as tried. */
export type CheckResult = "offer" | "latest" | "failed" | "download-failed";
export type UpdateController = {
  get(): UpdateInfo;
  subscribe(fn: () => void): () => void;
  /** Called once with the launch result; starts the 6 h timer when enabled. When the launch hit a limit
   *  (a slow connection), one check runs at once in the background. */
  start(r: { enabled: boolean; version: string; offer: Offer | null; limitHit?: boolean }): void;
  /** Check + download now ("Procurar atualização", "Atualizar agora"). */
  checkNow(): Promise<CheckResult>;
  dispatch(e: NoticeEvent): void; // runs the install when the reducer asks for it
  stop(): void;
};

export function createUpdateController(deps: {
  native: UpdateNative;
  saveTried(t: Tried): void;
  now(): number;
  afterLeave(fn: () => Promise<void>): Promise<void>; // runAfterLeave
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(h: unknown): void;
}): UpdateController {
  const { native } = deps;
  const store = createStore<UpdateInfo>({ enabled: false, version: "", notice: NOTICE_IDLE, installing: false });
  let timer: unknown = null;
  let checking: Promise<CheckResult> | null = null;
  let installing = false;
  /** The Rust side holds the downloaded bytes of the current offer. */
  let ready = false;

  const notice = () => store.get().notice;

  function apply(e: NoticeEvent): boolean {
    const r = reduceNotice(notice(), e);
    if (r.state !== notice()) store.set({ ...store.get(), notice: r.state });
    return r.install;
  }

  function setInstalling(v: boolean): void {
    installing = v;
    store.set({ ...store.get(), installing: v });
  }

  async function runCheck(): Promise<CheckResult> {
    let found: string | null;
    try {
      found = await native.check();
    } catch (e) {
      // The kept update (and its bytes) stay as they were.
      console.warn("update: check failed", e);
      return "failed";
    }
    ready = false;
    if (found === null) return "latest";
    const offer = notice().offer;
    if (offer !== null && offer.version === found) {
      // No second download now (an install downloads first). Shown again only after "Depois": a tick
      // never re-nags a visible notice nor dismisses the in-call question.
      const s = notice();
      if (s.postponed && !s.confirming) apply({ type: "offer", offer });
      return "offer";
    }
    try {
      await native.download();
    } catch (e) {
      console.warn("update: download failed", e);
      // The check worked: offer it as tried, so "Baixar o instalador" shows (an install downloads first).
      // Nothing is saved: an attempt is recorded only right before an install.
      apply({ type: "offer", offer: { version: found, tried: true } });
      return "download-failed";
    }
    ready = true;
    apply({ type: "offer", offer: { version: found, tried: false } });
    return "offer";
  }

  function checkNow(): Promise<CheckResult> {
    // An install is under way: a check now would drop the bytes it is about to use.
    if (installing) return Promise.resolve("offer");
    if (checking) return checking;
    const p = runCheck().finally(() => {
      if (checking === p) checking = null;
    });
    checking = p;
    return p;
  }

  async function install(): Promise<void> {
    // A check in flight could replace the kept update: let it finish, then install what it left.
    if (checking) await checking;
    let offer = notice().offer;
    if (offer === null) return;
    if (!ready) {
      let got: string;
      try {
        got = await native.download();
      } catch (e) {
        console.warn("update: download failed", e);
        apply({ type: "failed" });
        return;
      }
      // The Rust side kept a newer release than the notice showed (a check found it): that one installs.
      if (got !== offer.version) {
        offer = { version: got, tried: true };
        apply({ type: "offer", offer });
      }
    }
    deps.saveTried({ version: offer.version, at: deps.now() });
    // Whatever happens, the install uses the bytes up.
    ready = false;
    await native.install();
    // Only reached when the install did not happen.
    apply({ type: "failed" });
  }

  function runInstall(): void {
    if (installing) return;
    setInstalling(true);
    deps
      .afterLeave(install)
      .catch((e: unknown) => {
        console.warn("update: install failed", e);
        apply({ type: "failed" });
      })
      .finally(() => {
        setInstalling(false);
      });
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    start(r) {
      store.set({ ...store.get(), enabled: r.enabled, version: r.version });
      if (r.offer !== null) apply({ type: "offer", offer: r.offer });
      if (!r.enabled) return;
      if (r.limitHit === true) void checkNow();
      if (timer !== null) return;
      timer = deps.setInterval(() => void checkNow(), RECHECK_MS);
    },
    checkNow,
    dispatch(e) {
      if (apply(e)) runInstall();
    },
    stop() {
      if (timer === null) return;
      deps.clearInterval(timer);
      timer = null;
    },
  };
}
