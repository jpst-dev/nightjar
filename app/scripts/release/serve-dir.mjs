// Static file server for the updater's end-to-end check (plan 5a, update-check.ps1): serves one folder on
// 127.0.0.1 only and logs one line per request. Node built-ins only.
// CLI: node serve-dir.mjs <dir> <port> [delayMs]
// delayMs holds every answer back (default 0), so the launch screen's phases stay on screen long enough to be read.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";

const TYPES = { ".json": "application/json", ".exe": "application/octet-stream", ".sig": "text/plain" };

const [dirArg, portArg, delayArg = "0"] = process.argv.slice(2);
const port = Number(portArg);
const delayMs = Number(delayArg);
if (!dirArg || !Number.isInteger(port) || port <= 0 || port > 65535 || !Number.isInteger(delayMs) || delayMs < 0) {
  console.error("usage: node serve-dir.mjs <dir> <port> [delayMs]");
  process.exit(1);
}
const root = resolve(dirArg);

function log(req, status, bytes) {
  console.log(`${new Date().toISOString()} ${req.method} ${req.url} ${status} ${bytes}`);
}

// The file under root for a request path, or null (outside root, not a file, a bad escape).
function fileFor(url) {
  let path;
  try {
    path = decodeURIComponent(new URL(url, "http://127.0.0.1").pathname);
  } catch {
    return null;
  }
  const file = resolve(root, "." + path);
  if (file !== root && !file.startsWith(root + sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

const server = createServer((req, res) => {
  setTimeout(() => answer(req, res), delayMs);
});

function answer(req, res) {
  const file = req.method === "GET" || req.method === "HEAD" ? fileFor(req.url) : null;
  if (!file) {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("not found");
    log(req, 404, 0);
    return;
  }
  const size = statSync(file).size;
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": size,
    "Cache-Control": "no-store",
  });
  if (req.method === "HEAD") {
    res.end();
    log(req, 200, 0);
    return;
  }
  createReadStream(file).pipe(res);
  log(req, 200, size);
}

server.listen(port, "127.0.0.1", () => console.log(`serve-dir: ${root} on http://127.0.0.1:${port}/, delay ${delayMs} ms`));
