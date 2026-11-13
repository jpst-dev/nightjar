// Sets the app version in the four files that carry it (release tooling, plan 5a).
// CLI (from app/): node scripts/release/set-version.mjs <version> [--current <version>]
// The new version must be higher than app/package.json's and, when given, than --current
// (the last release tag). Edits only the version fields; every other byte stays.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parse(version) {
  const m = SEMVER.exec(String(version));
  if (!m) throw new Error(`not an x.y.z version: ${JSON.stringify(version)}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isHigher(next, current) {
  const a = parse(next);
  const b = parse(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// Replaces exactly one match of `pattern` (groups 1 and 2 around the old value).
function replaceOnce(text, pattern, version, what) {
  const matches = text.match(new RegExp(pattern.source, pattern.flags.replace("g", "") + "g")) ?? [];
  if (matches.length !== 1) throw new Error(`${what}: expected one version field, found ${matches.length}`);
  return text.replace(pattern, (_all, before, after) => `${before}${version}${after}`);
}

// Top-level "version" of a JSON file indented with two spaces.
const TOP_LEVEL_VERSION = /^( {2}"version": ")[^"\r\n]*(")/m;

function checkJson(before, after, version, paths, what) {
  const a = JSON.parse(before);
  const b = JSON.parse(after);
  for (const path of paths) {
    let target = a;
    for (const key of path.slice(0, -1)) target = target[key];
    target[path.at(-1)] = version;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: more than the version changed`);
}

export function setPackageJson(text, version) {
  parse(version);
  const out = replaceOnce(text, TOP_LEVEL_VERSION, version, "package.json");
  checkJson(text, out, version, [["version"]], "package.json");
  return out;
}

export function setPackageLock(text, version) {
  parse(version);
  let out = replaceOnce(text, TOP_LEVEL_VERSION, version, "package-lock.json (root)");
  // packages[""]: its own "version" comes before any nested object ("dependencies").
  out = replaceOnce(out, /("packages": \{\s*"": \{[^{}]*?"version": ")[^"\r\n]*(")/, version, 'package-lock.json (packages[""])');
  checkJson(text, out, version, [["version"], ["packages", "", "version"]], "package-lock.json");
  return out;
}

export function setTauriConf(text, version) {
  parse(version);
  const out = replaceOnce(text, TOP_LEVEL_VERSION, version, "tauri.conf.json");
  checkJson(text, out, version, [["version"]], "tauri.conf.json");
  return out;
}

export function setCargoToml(text, version) {
  parse(version);
  const start = text.search(/^\[package\][ \t]*\r?$/m);
  if (start < 0) throw new Error("Cargo.toml: no [package] section");
  const rest = text.slice(start + "[package]".length);
  const next = rest.search(/^\[/m);
  const end = next < 0 ? text.length : start + "[package]".length + next;
  const section = text.slice(start, end);
  const changed = replaceOnce(section, /^(version = ")[^"\r\n]*(")/m, version, "Cargo.toml [package]");
  return text.slice(0, start) + changed + text.slice(end);
}

function main(argv) {
  const version = argv[0];
  const at = argv.indexOf("--current");
  const current = at >= 0 ? argv[at + 1] : undefined;
  if (!version || (at >= 0 && !current)) {
    throw new Error("usage: node set-version.mjs <version> [--current <version>]");
  }
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const files = [
    ["package.json", setPackageJson],
    ["package-lock.json", setPackageLock],
    [join("src-tauri", "tauri.conf.json"), setTauriConf],
    [join("src-tauri", "Cargo.toml"), setCargoToml],
  ];
  const pkgVersion = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).version;
  if (!isHigher(version, pkgVersion)) throw new Error(`${version} is not higher than app/package.json's ${pkgVersion}`);
  if (current !== undefined && !isHigher(version, current)) {
    throw new Error(`${version} is not higher than the last release ${current}`);
  }
  // Compute every new text first, so a failure leaves no file half-changed.
  const updates = files.map(([rel, set]) => {
    const path = join(appDir, rel);
    return [rel, path, set(readFileSync(path, "utf8"), version)];
  });
  for (const [rel, path, text] of updates) {
    writeFileSync(path, text);
    console.log(`set-version: app/${rel.replaceAll("\\", "/")} -> ${version}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`set-version: ${err.message}`);
    process.exit(1);
  }
}
