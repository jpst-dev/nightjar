// Scans a file with Microsoft Defender before a release is published (release tooling, plan 5a).
// CLI: node defender-scan.mjs <file>
//   exit 0 clean; 3 threat found; 4 the scan failed; 5 Defender's command-line tool is not there.
// The scan never remediates (-DisableRemediation): nothing is moved or deleted. Cloud lookups follow the
// machine's Defender settings, so the verdict matches what a download on this PC would get.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Reads MpCmdRun's output. Exit code 2 means both "threat found" and "failed", so the text decides;
 * anything that is not clearly clean or clearly a detection is an error.
 */
export function parseScan(output, exitCode) {
  const text = String(output ?? "");
  const names = [...text.matchAll(/^\s*Threat\s*:\s*(\S+)\s*$/gm)].map((m) => m[1]);
  if (names.length > 0) return { verdict: "threat", names };
  if (exitCode === 0 && /found no threats\./.test(text)) return { verdict: "clean" };
  return { verdict: "error", detail: text.trim() };
}

function mpCmdRun() {
  return join(process.env.ProgramFiles ?? "C:\\Program Files", "Windows Defender", "MpCmdRun.exe");
}

function main(argv) {
  const file = argv[0];
  if (!file || !existsSync(file)) throw new Error(`usage: node defender-scan.mjs <existing file> (got ${JSON.stringify(file)})`);
  const tool = mpCmdRun();
  if (!existsSync(tool)) {
    console.log(`defender-scan: ${tool} not found; nothing scanned`);
    return 5;
  }
  let output = "";
  let code = 0;
  try {
    output = execFileSync(tool, ["-Scan", "-ScanType", "3", "-File", resolve(file), "-DisableRemediation"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    output = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    code = typeof err.status === "number" ? err.status : 1;
  }
  const result = parseScan(output, code);
  if (result.verdict === "clean") {
    console.log("defender-scan: no threats found");
    return 0;
  }
  if (result.verdict === "threat") {
    console.log(`defender-scan: THREAT ${result.names.join(", ")}`);
    return 3;
  }
  console.log(`defender-scan: the scan failed (exit code ${code}): ${result.detail}`);
  return 4;
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    console.error(`defender-scan: ${err.message}`);
    process.exit(1);
  }
}
