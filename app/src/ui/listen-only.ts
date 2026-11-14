// Listen-only (no Mic in the call): what a mic click and a device change do. Pure, so Shell only wires it.
import { copy } from "../copy";
import { retryAudio, type Audio } from "../voice/call-state";
import { AUTO_RETRY_MS, autoRetries, type MicProblem } from "../voice/mic-problem";
import { effectiveAudio, type ServerBlock } from "../voice/moderation";
import type { CallStatus } from "../voice/room";
import { listenOnlyNotice } from "./shell-model";

/** What the stage notice does after a retry. */
export type NoticeUpdate = { kind: "keep" } | { kind: "set"; text: string } | { kind: "clearListenOnly" };

const LISTEN_ONLY_TEXTS: readonly string[] = Object.values(copy.stage.listenOnly);

/** The notice after `u`: "clearListenOnly" clears only a listen-only text (another notice stays). */
export function applyNotice(current: string | null, u: NoticeUpdate): string | null {
  if (u.kind === "set") return u.text;
  if (u.kind === "clearListenOnly") return current !== null && LISTEN_ONLY_TEXTS.includes(current) ? null : current;
  return current;
}

/**
 * Every mic control's click: a server lock wins ("none"); with a Mic it is the mute toggle; listen-only it retries,
 * but only in a connected call (a click while connecting or reconnecting does nothing and says nothing).
 */
export function micClickAction(s: { locked: boolean; problem: MicProblem | null; status: CallStatus }): "none" | "toggle" | "retry" {
  if (s.locked) return "none";
  if (s.problem === null) return "toggle";
  return s.status === "connected" ? "retry" : "none";
}

/** A click retry means "turn my mic on" (never an undeafen): my state as it starts, and the mute it asks for. */
export function clickRetryStart(a: Audio, b: ServerBlock): { next: Audio; muted: boolean } {
  const next = retryAudio(a);
  return { next, muted: effectiveAudio(next, b).micMuted };
}

/**
 * A finished click retry. Failure: my state goes back to `prev` (only if nothing changed it since the click) and the
 * notice says the new cause (nothing when the call it was for is gone). Success: an open mic clears the listen-only
 * notice; a mic that ends muted (deafened, server-muted) says so. `open`: play "unmute".
 */
export function clickRetryDone(r: {
  ok: boolean;
  prev: Audio;
  next: Audio;
  current: Audio;
  problem: MicProblem | null;
  block: ServerBlock;
}): { audio: Audio | null; notice: NoticeUpdate; open: boolean } {
  if (!r.ok) {
    return {
      audio: r.current === r.next ? r.prev : null,
      notice: r.problem ? { kind: "set", text: listenOnlyNotice(r.problem) } : { kind: "keep" },
      open: false,
    };
  }
  const open = !effectiveAudio(r.current, r.block).micMuted;
  return { audio: null, notice: open ? { kind: "clearListenOnly" } : { kind: "set", text: copy.stage.listenOnly.backMuted }, open };
}

/**
 * Applies a finished click retry (`clickRetryDone`) through Shell's setters. A reverted state is also pushed to the
 * Call: a switch or move may have adopted the Mic with the retry's mute.
 */
export function finishClickRetry(
  r: Parameters<typeof clickRetryDone>[0] & { run: Promise<boolean> },
  io: {
    setAudio(a: Audio): void;
    pushAudio(a: Audio): void;
    setNotice(u: NoticeUpdate): void;
    sound(run: Promise<boolean>, open: boolean): void;
  },
): void {
  const done = clickRetryDone(r);
  if (done.audio) {
    io.setAudio(done.audio);
    io.pushAudio(done.audio);
  }
  io.sound(r.run, done.open);
  io.setNotice(done.notice);
}

/** The device-change retry runs in a connected call whose mic may come back by itself (never "blocked"). */
export function autoRetryActive(status: CallStatus, problem: MicProblem | null): boolean {
  return status === "connected" && problem !== null && autoRetries(problem);
}

/** A finished automatic retry: my own mute choice is kept; a failure stays quiet. */
export function autoRetryDone(ok: boolean, current: Audio, b: ServerBlock): { notice: NoticeUpdate; open: boolean } {
  if (!ok) return { notice: { kind: "keep" }, open: false };
  const open = !effectiveAudio(current, b).micMuted;
  return { notice: { kind: "set", text: open ? copy.stage.listenOnly.back : copy.stage.listenOnly.backMuted }, open };
}

/** Windows fires several `devicechange` per plug: one `retry`, `delayMs` after the last event. */
export function createDeviceRetry(retry: () => void, delayMs = AUTO_RETRY_MS): { event(): void; dispose(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    event() {
      clear();
      timer = setTimeout(() => {
        timer = null;
        retry();
      }, delayMs);
    },
    dispose: clear,
  };
}

/** "unmute" once per retry with an open mic, even when a click and a device change share one retry. */
export function createRetrySound(play: () => void): (run: Promise<boolean>, open: boolean) => void {
  let last: Promise<boolean> | null = null;
  return (run, open) => {
    if (!open || last === run) return;
    last = run;
    play();
  };
}
