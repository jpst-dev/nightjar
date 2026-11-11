// Rasterizes the chosen logo (Poleiro, palette B) to PNG and packs the Windows .ico files.
// It draws each SVG on a canvas in headless Edge (the same rasterizer the previews used) and reads
// the PNGs back from the dumped page. No dependency. Usage: node tools/icons.mjs
// Output: icons/ (nothing is copied into the app; that is a step for the app's own plan).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as L from "./logos.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "icons");
const c = L.COLORWAYS.crepusculo;

const EDGE = [process.env.EDGE, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"].find(
  (p) => p && existsSync(p),
);
if (!EDGE) throw new Error("msedge.exe not found; set EDGE to its path");

// Each size gets the drawing made for it (see logos.mjs: 16 px, 20-40 px, 48 px and up).
const APP = [16, 20, 24, 32, 40, 48, 64, 128, 256, 512];
const TRAY = [16, 20, 24, 32];
const jobs = [];
for (const px of APP) jobs.push({ name: `app-${px}`, px, svg: L.tile("f1", c, { id: `a${px}`, px }) });
for (const s of L.TRAY_STATES) for (const px of TRAY) jobs.push({ name: `tray-${s.id}-${px}`, px, svg: L.tray("f1", c, s.id, { id: `t${s.id}${px}`, px }) });

const page = join(tmpdir(), `nightjar-icons-${process.pid}.html`);
writeFileSync(
  page,
  `<!doctype html><meta charset="utf-8"><body><script>
const jobs = ${JSON.stringify(jobs)};
(async () => {
  const res = {};
  for (const j of jobs) {
    const im = new Image();
    await new Promise((ok, bad) => { im.onload = ok; im.onerror = bad; im.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(j.svg); });
    const cv = document.createElement("canvas");
    cv.width = cv.height = j.px;
    cv.getContext("2d").drawImage(im, 0, 0, j.px, j.px);
    res[j.name] = cv.toDataURL("image/png").split(",")[1];
  }
  document.body.textContent = "@@" + JSON.stringify(res) + "@@";
})();
</script>`,
);
// A temporary profile with sync and implicit sign-in off: never the user's own Edge profile or account.
const profile = mkdtempSync(join(tmpdir(), "nightjar-icons-edge-"));
let dom;
try {
  dom = execFileSync(
    EDGE,
    [
      "--headless=new",
      `--user-data-dir=${profile}`,
      "--disable-sync",
      "--disable-features=msImplicitSignin",
      "--disable-gpu",
      "--virtual-time-budget=15000",
      "--dump-dom",
      pathToFileURL(page).href,
    ],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
} finally {
  rmSync(page, { force: true });
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
const m = dom.match(/@@(\{.*\})@@/s);
if (!m) throw new Error("the page did not return the rasters");
const b64 = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
const png = Object.fromEntries(Object.entries(b64).map(([k, v]) => [k, Buffer.from(v, "base64")]));
for (const j of jobs) {
  const p = png[j.name];
  // PNG signature, then IHDR width and height at bytes 16 and 20.
  if (!p || p.readUInt32BE(0) !== 0x89504e47 || p.readUInt32BE(16) !== j.px || p.readUInt32BE(20) !== j.px) throw new Error(`bad raster for ${j.name}`);
}

/** .ico with PNG-encoded layers (what `tauri icon` writes too). 256 is stored as 0 in the entry. */
function ico(layers) {
  const head = Buffer.alloc(6 + 16 * layers.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(layers.length, 4);
  let off = head.length;
  layers.forEach(({ px, buf }, i) => {
    const e = 6 + 16 * i;
    head[e] = px >= 256 ? 0 : px;
    head[e + 1] = px >= 256 ? 0 : px;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(buf.length, e + 8);
    head.writeUInt32LE(off, e + 12);
    off += buf.length;
  });
  return Buffer.concat([head, ...layers.map((l) => l.buf)]);
}
const layers = (prefix, sizes) => sizes.map((px) => ({ px, buf: png[`${prefix}-${px}`] }));

mkdirSync(join(out, "png"), { recursive: true });
for (const [name, buf] of Object.entries(png)) writeFileSync(join(out, "png", `${name}.png`), buf);
// Named as app/src-tauri/icons expects them.
writeFileSync(join(out, "icon.ico"), ico(layers("app", [16, 20, 24, 32, 40, 48, 64, 256])));
writeFileSync(join(out, "32x32.png"), png["app-32"]);
writeFileSync(join(out, "128x128.png"), png["app-128"]);
writeFileSync(join(out, "128x128@2x.png"), png["app-256"]);
writeFileSync(join(out, "icon.png"), png["app-512"]);
for (const s of L.TRAY_STATES) writeFileSync(join(out, `tray-${s.id}.ico`), ico(layers(`tray-${s.id}`, TRAY)));
console.log(`icons: ${jobs.length} png, 4 ico -> ${out}`);
