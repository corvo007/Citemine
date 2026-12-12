/**
 * Windows PE application manifest helper for the SEA executable (`citemine.exe`).
 *
 * Node 22's stock `node.exe` does not embed `<longPathAware>true</longPathAware>` or
 * `<activeCodePage>UTF-8</activeCodePage>`. Native addons (docext / better-sqlite3 / lancedb)
 * inherit these process-level settings from the host `.exe` manifest, not from their own DLLs.
 *
 * We merge our overlay manifest into `citemine.exe` via Windows SDK `mt.exe` BEFORE `postject`
 * injects `NODE_SEA_BLOB`, and re-read it AFTER `postject` to confirm the RT_MANIFEST resource
 * survived PE resource rewriting intact.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const DEFAULT_KITS_BIN_ROOT = "C:\\Program Files (x86)\\Windows Kits\\10\\bin";

/**
 * Compares dotted numeric Windows SDK version folder names (e.g. `10.0.22621.0` vs `10.0.19041.0`).
 * Returns positive if `a > b`, negative if `a < b`, 0 if equal.
 */
export function compareSdkVersionDirs(a, b) {
  const pa = a.split(".").map((s) => Number.parseInt(s, 10));
  const pb = b.split(".").map((s) => Number.parseInt(s, 10));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = Number.isFinite(pa[i]) ? pa[i] : 0;
    const nb = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (na !== nb) return na - nb;
  }
  return 0;
}

/**
 * Locates Windows SDK `mt.exe`: checks PATH via `where mt.exe` first, then scans
 * `C:\Program Files (x86)\Windows Kits\10\bin\*\x64\mt.exe` in descending version order.
 */
export function findWindowsMtExe(options = {}) {
  const exec = options.execFileSync ?? execFileSync;
  const kitsBinRoot = options.kitsBinRoot ?? DEFAULT_KITS_BIN_ROOT;
  const exists = options.existsSync ?? existsSync;
  const readdir = options.readdirSync ?? readdirSync;

  try {
    const out = exec("where", ["mt.exe"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const first = String(out)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && exists(line));
    if (first != null) return first;
  } catch {
    // Fall through to Windows Kits scan.
  }

  if (!exists(kitsBinRoot)) return null;
  const versions = readdir(kitsBinRoot)
    .filter((entry) => /^\d+(\.\d+)+$/.test(entry))
    .sort((a, b) => compareSdkVersionDirs(b, a));
  for (const version of versions) {
    const candidate = join(kitsBinRoot, version, "x64", "mt.exe");
    if (exists(candidate)) return candidate;
  }
  return null;
}

/** Checks that a manifest XML string declares both `longPathAware=true` and `activeCodePage=UTF-8`. */
export function hasExpectedManifestSettings(xml) {
  const hasLongPath = /<longPathAware\b[^>]*>\s*true\s*<\/longPathAware>/i.test(xml);
  const hasUtf8 = /<activeCodePage\b[^>]*>\s*UTF-8\s*<\/activeCodePage>/i.test(xml);
  return hasLongPath && hasUtf8;
}

/**
 * Merges `manifestPath` into `exePath`'s RT_MANIFEST (#1) resource using `mt.exe`.
 * Throws in CI if `mt.exe` is missing; warns and skips on local developer machines without Windows SDK.
 */
export function applyWindowsManifest(exePath, manifestPath, workDir, options = {}) {
  const exec = options.execFileSync ?? execFileSync;
  const exists = options.existsSync ?? existsSync;
  const readFile = options.readFileSync ?? readFileSync;
  const rm = options.rmSync ?? rmSync;
  const isCi = options.isCi ?? Boolean(process.env.CI);
  const mtExe = options.mtExe !== undefined ? options.mtExe : findWindowsMtExe(options);

  if (mtExe == null) {
    if (isCi) {
      throw new Error("Windows SDK mt.exe not found in CI; cannot embed longPathAware / UTF-8 manifest into citemine.exe");
    }
    console.warn("⚠ Windows SDK mt.exe not found; skipping citemine.exe manifest merge (local dev build)");
    return { applied: false, reason: "mt.exe not found" };
  }

  const existingManifest = join(workDir, "existing.win.manifest");
  rm(existingManifest, { force: true });

  let hasExisting = false;
  try {
    exec(mtExe, ["-nologo", `-inputresource:${exePath};#1`, `-out:${existingManifest}`], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    hasExisting = exists(existingManifest) && readFile(existingManifest, "utf8").trim().length > 0;
  } catch {
    hasExisting = false;
  }

  const mergeArgs = hasExisting
    ? ["-nologo", "-manifest", existingManifest, manifestPath, `-outputresource:${exePath};#1`]
    : ["-nologo", "-manifest", manifestPath, `-outputresource:${exePath};#1`];
  exec(mtExe, mergeArgs, { stdio: "inherit" });
  return { applied: true, mtExe, mergedExisting: hasExisting };
}

/**
 * Reads back `exePath`'s embedded RT_MANIFEST (#1) and asserts `longPathAware` + `activeCodePage: UTF-8`.
 */
export function verifyWindowsManifest(exePath, workDir, options = {}) {
  const exec = options.execFileSync ?? execFileSync;
  const readFile = options.readFileSync ?? readFileSync;
  const rm = options.rmSync ?? rmSync;
  const mtExe = options.mtExe !== undefined ? options.mtExe : findWindowsMtExe(options);

  if (mtExe == null) {
    throw new Error("Windows SDK mt.exe not found; cannot verify citemine.exe manifest");
  }

  const extracted = join(workDir, "verified.win.manifest");
  rm(extracted, { force: true });
  exec(mtExe, ["-nologo", `-inputresource:${exePath};#1`, `-out:${extracted}`], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const xml = readFile(extracted, "utf8");
  if (!hasExpectedManifestSettings(xml)) {
    throw new Error(
      `Embedded manifest in ${exePath} is missing longPathAware=true or activeCodePage=UTF-8 after postject`,
    );
  }
  return xml;
}
