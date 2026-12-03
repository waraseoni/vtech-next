import fs from "node:fs";
import path from "node:path";

/**
 * Build-size budget gate (PERF audit Wave 3, 1 Dec 2026).
 *
 * Inputs:
 * - `build.log` — CI me `npm run build 2>&1 | tee build.log` se banti hai.
 * - `.next/static/chunks` — client JS ka total.
 * - `.next/build-manifest.json` — root main files (boot graph / RootClient).
 *
 * Budgets current production build ke actual numbers + headroom par set hain:
 * - Serwist precache: 7495 KiB actual -> 8192 KiB cap (Sentry 507KB excluded)
 * - Total client chunks: 7.28 MB actual -> 8.5 MB cap
 * - Root main files: 434.6 KB actual -> 512 KB cap
 *
 * Override (temporary investigation ke liye): MAX_PRECACHE_KIB,
 * MAX_CHUNKS_BYTES, MAX_ROOT_MAIN_BYTES.
 */

const BUILD_LOG = process.env.BUILD_LOG || "build.log";
const CHUNKS_DIR = path.join(".next", "static", "chunks");
const MANIFEST = path.join(".next", "build-manifest.json");

const BUDGET = {
  precacheKiB: Number(process.env.MAX_PRECACHE_KIB || 8192),
  chunksBytes: Number(process.env.MAX_CHUNKS_BYTES || 8.5 * 1024 * 1024),
  rootMainBytes: Number(process.env.MAX_ROOT_MAIN_BYTES || 512 * 1024),
};

let failed = false;

function report(name, actual, budget, format) {
  const ok = actual != null && actual <= budget;
  if (!ok) failed = true;
  const left = actual == null ? "n/a" : format(actual);
  console.log(
    `${name.padEnd(28)} ${left.padStart(12)}  budget <= ${format(budget).padStart(10)}  ${
      ok ? "PASS" : "FAIL"
    }`
  );
}

function walkJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJsFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

function readPrecache() {
  const logs = [BUILD_LOG, "build.log"]
    .filter((f, i, arr) => arr.indexOf(f) === i)
    .filter((f) => fs.existsSync(f));
  if (logs.length === 0) {
    console.error(`FAIL: build log nahi mili (${BUILD_LOG}) ? pehle build chalao.`);
    process.exit(1);
  }
  const patterns = [
    /\(serwist\)\s+(\d+)\s+precache entries\s+\(([\d.]+)\s*(KiB|MiB)\)/gi,
    /(\d+)\s+precache entries\s+\(([\d.]+)\s*(KiB|MiB)\)/gi,
  ];
  for (const file of logs) {
    const log = fs.readFileSync(file, "utf8");
    for (const re2 of patterns) {
      const matches = [...log.matchAll(re2)];
      if (matches.length === 0) continue;
      const last = matches[matches.length - 1];
      const value = Number(last[2]);
      const unit = String(last[3]).toLowerCase();
      const kib = unit === "mib" ? value * 1024 : value;
      return { entries: Number(last[1]), kib };
    }
  }
  console.warn(
    `WARN: ${logs.join(", ")} me Serwist precache line nahi mili ? precache budget skip.`
  );
  return null;
}

function readChunks() {
  if (!fs.existsSync(CHUNKS_DIR)) {
    console.error(`FAIL: ${CHUNKS_DIR} nahi mila — pehle build chalao.`);
    process.exit(1);
  }
  return walkJsFiles(CHUNKS_DIR).reduce((sum, file) => sum + fs.statSync(file).size, 0);
}

function readRootMain() {
  if (!fs.existsSync(MANIFEST)) {
    console.error(`FAIL: ${MANIFEST} nahi mila — pehle build chalao.`);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const files = manifest.rootMainFiles || [];
  if (files.length === 0) {
    console.error("FAIL: build-manifest.json me rootMainFiles khaali hai.");
    process.exit(1);
  }
  return files.reduce((sum, file) => sum + fs.statSync(path.join(".next", file)).size, 0);
}

const precache = readPrecache();
const chunks = readChunks();
const rootMain = readRootMain();

console.log("");
console.log("build-size budget");
console.log("-".repeat(72));
if (precache) {
  report("Serwist precache", precache.kib, BUDGET.precacheKiB, (v) => `${v.toFixed(0)} KiB`);
  console.log(`  (${precache.entries} entries)`);
} else {
  console.log("Serwist precache             SKIP (line not found in build log)");
}
report(
  "Total client chunks",
  chunks,
  BUDGET.chunksBytes,
  (v) => `${(v / 1024 / 1024).toFixed(2)} MB`
);
report("Root main files", rootMain, BUDGET.rootMainBytes, (v) => `${(v / 1024).toFixed(1)} KB`);
console.log("-".repeat(72));
console.log(failed ? "RESULT: FAIL" : "RESULT: ALL PASS");
process.exit(failed ? 1 : 0);
