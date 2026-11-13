// Writes the updater manifest (latest.json) for a release (release tooling, plan 5a).
// CLI: node latest-json.mjs --version X.Y.Z --sig <installer.sig> --url <https url> --out <latest.json>
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const RFC3339_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function latestJson({ version, signature, url, pubDate }) {
  if (!SEMVER.test(String(version))) throw new Error(`not an x.y.z version: ${JSON.stringify(version)}`);
  const sig = String(signature ?? "").trim();
  if (!sig) throw new Error("empty signature");
  if (!/^https:\/\/[^\s/]+\/\S+$/.test(String(url))) throw new Error(`not an https url: ${JSON.stringify(url)}`);
  if (!RFC3339_UTC.test(String(pubDate))) throw new Error(`pub_date is not RFC 3339 UTC: ${JSON.stringify(pubDate)}`);
  return {
    version,
    pub_date: pubDate,
    platforms: { "windows-x86_64": { signature: sig, url } },
  };
}

export function readSignature(path) {
  return readFileSync(path, "utf8").trim();
}

// Now, in RFC 3339 UTC without milliseconds.
function now() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function main(argv) {
  const arg = (name) => {
    const at = argv.indexOf(`--${name}`);
    const value = at >= 0 ? argv[at + 1] : undefined;
    if (!value) throw new Error("usage: node latest-json.mjs --version X.Y.Z --sig <file.sig> --url <url> --out <latest.json>");
    return value;
  };
  const manifest = latestJson({
    version: arg("version"),
    signature: readSignature(arg("sig")),
    url: arg("url"),
    pubDate: now(),
  });
  const out = arg("out");
  writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`latest-json: wrote ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`latest-json: ${err.message}`);
    process.exit(1);
  }
}
