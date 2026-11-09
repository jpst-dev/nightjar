// Minimal Chrome DevTools Protocol client (no dependencies; Node 22+ global WebSocket/fetch).
//
//   node scripts/cdp.mjs <port> [--target <url substring>] eval "<js>"
//   node scripts/cdp.mjs <port> [--target <url substring>] click "<css selector>"
//   node scripts/cdp.mjs <port> [--target <url substring>] screenshot <out.png>
//   node scripts/cdp.mjs <port> [--target <url substring>] wait "<js returning truthy>" [timeoutMs]
//   node scripts/cdp.mjs <port> [--target <url substring>] move <x> <y>
//   node scripts/cdp.mjs <port> targets
//
// Target = first http(s)/file `page` target of the port (or the first whose url contains --target).
import { writeFile } from "node:fs/promises";

const argv = process.argv.slice(2);
const port = argv.shift();
let targetFilter = null;
const ti = argv.indexOf("--target");
if (ti >= 0) {
  targetFilter = argv[ti + 1];
  argv.splice(ti, 2);
}
const [cmd, ...args] = argv;

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
if (!port || !cmd) fail("usage: cdp.mjs <port> [--target <substr>] eval|click|screenshot|wait|move|targets ...");

const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
if (cmd === "targets") {
  console.log(JSON.stringify(targets.map((t) => ({ type: t.type, title: t.title, url: t.url })), null, 2));
  process.exit(0);
}
const pages = targets.filter((t) => t.type === "page" && (!targetFilter || t.url.includes(targetFilter)));
// Edge may open browser-internal pages (sync dialog etc.) first: prefer a real http(s)/file page.
const target = pages.find((t) => /^(https?|file|tauri):/.test(t.url)) ?? pages[0];
if (!target) fail(`no page target on port ${port}` + (targetFilter ? ` matching "${targetFilter}"` : ""));

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = () => rej(new Error("websocket error"));
});
let nextId = 1;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
  }
};
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

// Evaluates JS in the page; awaits promises; returns the JSON-serializable value.
// userGesture:true so getDisplayMedia and friends are allowed from eval too.
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(d.exception?.description ?? d.text);
  }
  return r.result.value;
}

async function mouse(type, x, y, extra = {}) {
  await send("Input.dispatchMouseEvent", { type, x, y, ...extra });
}

try {
  if (cmd === "eval") {
    const v = await evaluate(args[0]);
    console.log(JSON.stringify(v === undefined ? null : v));
  } else if (cmd === "click") {
    const sel = JSON.stringify(args[0]);
    const pt = await evaluate(`(() => {
      const el = document.querySelector(${sel});
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!pt) throw new Error(`selector not found: ${args[0]}`);
    await mouse("mouseMoved", pt.x, pt.y);
    await mouse("mousePressed", pt.x, pt.y, { button: "left", buttons: 1, clickCount: 1 });
    await mouse("mouseReleased", pt.x, pt.y, { button: "left", buttons: 0, clickCount: 1 });
    console.log(JSON.stringify({ clicked: args[0], x: pt.x, y: pt.y }));
  } else if (cmd === "move") {
    await mouse("mouseMoved", Number(args[0]), Number(args[1]));
    console.log("moved");
  } else if (cmd === "screenshot") {
    if (!args[0]) throw new Error("screenshot needs an output path");
    const r = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(args[0], Buffer.from(r.data, "base64"));
    console.log(args[0]);
  } else if (cmd === "wait") {
    const timeout = Number(args[1] ?? 10000);
    const t0 = Date.now();
    for (;;) {
      let v = null;
      try {
        v = await evaluate(args[0]);
      } catch {
        /* not ready yet */
      }
      if (v) {
        console.log(JSON.stringify(v));
        break;
      }
      if (Date.now() - t0 > timeout) throw new Error(`wait timed out after ${timeout} ms`);
      await new Promise((r) => setTimeout(r, 200));
    }
  } else {
    throw new Error(`unknown command: ${cmd}`);
  }
} catch (e) {
  console.error(String(e.message ?? e));
  ws.close();
  process.exit(1);
}
ws.close();
