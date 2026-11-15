// Listen-only (no Mic in the call): what a mic click and a device change do. Pure, so Shell only wires it.
import { copy } from "../copy";
import { retryAudio, type Audio } from "../voice/call-state";
import { AUTO_RETRY_MS, autoRetries, type MicProblem } from "../voice/mic-problem";
import { effectiveAudio, type ServerBlock } from "../voice/moderation";
import type { CallStatus } from "../voice/room";
import { listenOnlyNotice } from "./shell-model";

/** What the stage notice does after a retry. */
export type NoticeUpdate = { kind: "keep" } | { kind: "set"; text: string } | { kind: "clearListenOnly" };

const lo = copy.stage.listenOnly;
const LISTEN_ONLY_TEXTS: readonly string[] = [
  lo.missing,
  lo.blocked,
  lo.failed,
  lo.lost,
  lo.back,
  lo.backMuted,
  ...Object.values(lo.still),
  ...Object.values(lo.locked),
];

/** Each listen-only text that tells to click the mic, and the same cause without it (shown while server-muted). */
const LOCKED_TEXT = new Map<string, string>([
  [lo.missing, lo.locked.missing],
  [lo.blocked, lo.locked.blocked],
  [lo.failed, lo.locked.failed],
  [lo.lost, lo.locked.lost],
  [lo.still.missing, lo.locked.missing],
  [lo.still.blocked, lo.locked.blocked],
  [lo.still.failed, lo.locked.failed],
]);

/** The notice as shown: while the server locks the mic, no "clique no microfone" (the click does nothing then). */
export function noticeForLock(n: string | null, locked: boolean): string | null {
  return locked && n !== null ? (LOCKED_TEXT.get(n) ?? n) : n;
}

/** The notice texts that offer "Abrir configurações do Windows": the three "blocked" ones only. */
const MIC_SETTINGS_TEXTS: readonly string[] = [lo.blocked, lo.still.blocked, lo.locked.blocked];

/** Whether the stage notice `n` offers the Windows microphone settings button. */
export function noticeOffersMicSettings(n: string | null): boolean {
  return n !== null && MIC_SETTINGS_TEXTS.includes(n);
}

/** How long the success texts ("Microfone conectado...", the chosen mic back) stay before they clear by themselves. */
export const NOTICE_CLEAR_MS = 5000;

/** `NOTICE_CLEAR_MS` for a notice that clears by itself (the success texts), else null (it stays). */
export function noticeClearMs(n: string | null): number | null {
  return n === lo.back || n === lo.backMuted || n === copy.voiceSettings.deviceBack ? NOTICE_CLEAR_MS : null;
}

/** A new mic choice (a pick): the "…até ele voltar" fallback notice no longer applies; any other notice stays. */
export function dropDeviceGone(n: string | null): string | null {
  return n === copy.voiceSettings.deviceGone ? null : n;
}

/** The notice after `u`:"clearListenOnly" clears only a listen-only text (another notice stays). */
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
 * notice says the cause: "Ainda sem microfone..." when it is the one from before the click (`before`), so the banner
 * changes; nothing when the call it was for is gone. Success: an open mic clears the listen-only notice; a mic that ends
 * muted (deafened, server-muted) says so. `open`: play "unmute".
 */
export function clickRetryDone(r: {
  ok: boolean;
  before: MicProblem | null;
  prev: Audio;
  next: Audio;
  current: Audio;
  problem: MicProblem | null;
  block: ServerBlock;
}): { audio: Audio | null; notice: NoticeUpdate; open: boolean } {
  if (!r.ok) {
    return {
      audio: r.current === r.next ? r.prev : null,
      notice: r.problem
        ? { kind: "set", text: r.problem === r.before ? lo.still[r.problem] : listenOnlyNotice(r.problem) }
        : { kind: "keep" },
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
