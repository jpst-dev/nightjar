// Throwaway spike. See ../README.md.
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const appWindow = getCurrentWindow();
const logEl = document.getElementById("log") as HTMLPreElement;
const mainVideo = document.getElementById("main-video") as HTMLVideoElement;

let stream: MediaStream | null = null;
// Frames presented per target (requestVideoFrameCallback), sampled once per second.
const frames: Record<string, number> = {};
const targets: Record<string, HTMLVideoElement> = {};

function log(msg: string) {
  const line = `${new Date().toISOString()} ${msg}`;
  logEl.textContent += line + "\n";
  logEl.scrollTop = logEl.scrollHeight;
  invoke("log_line", { line }).catch(() => {});
}

function errText(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

function meter(name: string, video: HTMLVideoElement) {
  targets[name] = video;
  frames[name] = 0;
  const loop = () => {
    frames[name]++;
    video.requestVideoFrameCallback(loop);
  };
  video.requestVideoFrameCallback(loop);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Logs fps per target once per second for `secs` seconds. */
async function sampleFps(label: string, secs: number) {
  for (let i = 0; i < secs; i++) {
    const before = { ...frames };
    const t0 = performance.now();
    await sleep(1000);
    const dt = (performance.now() - t0) / 1000;
    const parts = Object.keys(frames).map((k) => `${k}=${((frames[k] - (before[k] ?? 0)) / dt).toFixed(1)}`);
    log(`fps [${label}] dt=${dt.toFixed(2)}s ${parts.join(" ")} srcTicks=${srcTicks} vis=${document.visibilityState}`);
  }
}

function logInfo() {
  const w = window as any;
  log(`ua=${navigator.userAgent}`);
  log(
    `api: documentPictureInPicture=${"documentPictureInPicture" in w} ` +
      `pictureInPictureEnabled=${document.pictureInPictureEnabled} ` +
      `fullscreenEnabled=${document.fullscreenEnabled} ` +
      `rVFC=${"requestVideoFrameCallback" in HTMLVideoElement.prototype}`,
  );
  log(`screen=${screen.width}x${screen.height} avail=${screen.availWidth}x${screen.availHeight} dpr=${devicePixelRatio}`);
}

// ---- sources ----

async function useScreen() {
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    setStream(s, "screen");
  } catch (e) {
    log(`screen source failed: ${errText(e)}`);
  }
}

// Canvas painted on ticks from a worker: worker timers are not throttled like page
// timers when the page is hidden, so the source keeps producing (srcTicks shows it).
let srcTicks = 0;
function useCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d")!;
  const worker = new Worker(
    URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 33);"], { type: "text/javascript" })),
  );
  worker.onmessage = () => {
    srcTicks++;
    const t = performance.now() / 1000;
    ctx.fillStyle = `hsl(${(t * 60) % 360} 60% 30%)`;
    ctx.fillRect(0, 0, 1280, 720);
    ctx.fillStyle = "#fff";
    ctx.font = "64px monospace";
    ctx.fillText(`tick ${srcTicks}  ${t.toFixed(2)}s`, 80, 360);
    ctx.fillRect(((t * 400) % 1280) | 0, 600, 60, 60);
  };
  setStream(canvas.captureStream(30), "canvas");
}

function setStream(s: MediaStream, kind: string) {
  stream = s;
  mainVideo.srcObject = s;
  const st = s.getVideoTracks()[0]?.getSettings();
  log(`source=${kind} settings=${JSON.stringify(st)}`);
  if (!targets.main) meter("main", mainVideo);
  s.getVideoTracks()[0]?.addEventListener("ended", () => log(`source track ended`));
}

function needStream(): MediaStream | null {
  if (!stream) log("no source yet: pick one in step 1");
  return stream;
}

// ---- pop-out paths ----

async function fullscreen() {
  try {
    await mainVideo.requestFullscreen();
  } catch (e) {
    log(`fullscreen failed: ${errText(e)}`);
  }
}

document.addEventListener("fullscreenchange", async () => {
  const fs = await appWindow.isFullscreen().catch((e) => `err ${e}`);
  const outer = await appWindow.outerSize().catch(() => null);
  log(
    `fullscreenchange element=${document.fullscreenElement?.id ?? "none"} ` +
      `inner=${innerWidth}x${innerHeight} screen=${screen.width}x${screen.height} ` +
      `tauriIsFullscreen=${fs} outer=${outer ? `${outer.width}x${outer.height}` : "?"}`,
  );
});

async function pipVideo() {
  if (!needStream()) return;
  try {
    const pw = await mainVideo.requestPictureInPicture();
    log(`video PiP opened ${pw.width}x${pw.height}`);
    pw.addEventListener("resize", () => log(`video PiP resize ${pw.width}x${pw.height}`));
  } catch (e) {
    log(`video PiP failed: ${errText(e)}`);
  }
}
mainVideo.addEventListener("leavepictureinpicture", () => log("video PiP closed"));

async function pipDoc() {
  const s = needStream();
  if (!s) return;
  const dpip = (window as any).documentPictureInPicture;
  if (!dpip) {
    log("Document PiP: API not present");
    return;
  }
  try {
    const pw: Window = await dpip.requestWindow({ width: 640, height: 360 });
    log(`Document PiP opened ${pw.innerWidth}x${pw.innerHeight}`);
    mountVideo(pw, s, "docpip");
    pw.addEventListener("resize", () => log(`Document PiP resize ${pw.innerWidth}x${pw.innerHeight}`));
    pw.addEventListener("pagehide", () => {
      log("Document PiP closed");
      delete targets.docpip;
      delete frames.docpip;
    });
  } catch (e) {
    log(`Document PiP failed: ${errText(e)}`);
  }
}

function mountVideo(w: Window, s: MediaStream, name: string) {
  const d = w.document;
  d.body.style.cssText = "margin:0;background:#000";
  const v = d.createElement("video");
  v.autoplay = true;
  v.muted = true;
  v.playsInline = true;
  v.style.cssText = "width:100vw;height:100vh;object-fit:contain";
  d.body.replaceChildren(v);
  v.srcObject = s;
  v.play().then(
    () => log(`${name}: play() ok`),
    (e) => log(`${name}: play() failed: ${errText(e)}`),
  );
  meter(name, v);
  d.addEventListener("visibilitychange", () => log(`${name} visibility=${d.visibilityState}`));
}

async function popup(kind: "default" | "tauri") {
  const s = needStream();
  if (!s) return;
  const name = `popup-${kind}`;
  const url = kind === "tauri" ? "about:blank#tauri" : "about:blank";
  let w: Window | null = null;
  try {
    w = window.open(url, name, "popup,width=800,height=450");
  } catch (e) {
    log(`${name}: window.open threw: ${errText(e)}`);
    return;
  }
  if (!w) {
    log(`${name}: window.open returned null (blocked?)`);
    return;
  }
  let openerOk: string;
  try {
    openerOk = String(w.opener === window);
  } catch (e) {
    openerOk = `err ${errText(e)}`;
  }
  log(`${name}: window.open returned a window; opener===window: ${openerOk}`);
  // A Tauri-created webview may replace its initial document once it loads, so mount
  // now and again after load if the video is gone.
  const tryMount = (when: string) => {
    try {
      if (!w!.document.querySelector("video")) {
        mountVideo(w!, s, name);
        log(`${name}: mounted (${when})`);
      }
    } catch (e) {
      log(`${name}: mount failed (${when}): ${errText(e)}`);
    }
  };
  tryMount("immediate");
  w.addEventListener("load", () => tryMount("load"));
  await sleep(1500);
  tryMount("after 1.5s");
  w.addEventListener("pagehide", () => {
    log(`${name} closed`);
    delete targets[name];
    delete frames[name];
  });
}

// ---- main-window tests ----

async function testMainGone(mode: "minimize" | "hide") {
  log(`test ${mode}: baseline`);
  await sampleFps(`${mode} baseline`, 2);
  try {
    if (mode === "minimize") await appWindow.minimize();
    else await appWindow.hide();
  } catch (e) {
    log(`test ${mode}: ${mode}() failed: ${errText(e)}`);
    return;
  }
  log(`test ${mode}: main ${mode}d`);
  await sampleFps(`${mode} gone`, 6);
  try {
    if (mode === "minimize") await appWindow.unminimize();
    else await appWindow.show();
    await appWindow.setFocus();
  } catch (e) {
    log(`test ${mode}: restore failed: ${errText(e)}`);
  }
  log(`test ${mode}: main restored`);
  await sampleFps(`${mode} restored`, 2);
}

document.addEventListener("visibilitychange", () => log(`main visibility=${document.visibilityState}`));

const on = (id: string, f: () => unknown) => document.getElementById(id)!.addEventListener("click", () => void f());
on("src-screen", useScreen);
on("src-canvas", useCanvas);
on("fullscreen", fullscreen);
on("pip-video", pipVideo);
on("pip-doc", pipDoc);
on("popup-default", () => popup("default"));
on("popup-tauri", () => popup("tauri"));
on("test-minimize", () => testMainGone("minimize"));
on("test-hide", () => testMainGone("hide"));
on("fps5", () => sampleFps("manual", 5));
on("mark", () => log("---- mark ----"));

// Autorun (no user gesture): shows which APIs need one, and runs the minimize/hide
// tests on whatever opened. Enabled by the env var VITE_SPIKE_AUTORUN=1.
async function autorun() {
  log("autorun: start (no user activation)");
  useCanvas();
  await sleep(1000);
  await fullscreen();
  await sleep(1000);
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  await pipVideo();
  await pipDoc();
  await popup("default");
  await popup("tauri");
  await sleep(1500);
  await testMainGone("minimize");
  await testMainGone("hide");
  log("autorun: done");
}

logInfo();
if (import.meta.env.VITE_SPIKE_AUTORUN === "1") void autorun();
