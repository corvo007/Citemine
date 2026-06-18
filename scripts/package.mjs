/**
 * scripts/package.mjs — L2 "解压即用" packaging for the CiteMine backend.
 *
 * Stages a self-contained folder (and optionally a zip) that runs without any
 * Node install:
 *
 *   citemine/
 *     node.exe                 ← the Node runtime (copied from this process)
 *     cli.js daemon.js mcp.js  ← esbuild bundles (+ shared chunks)
 *     resources/               ← doi-prefixes, model_capabilities, english-words [, models]
 *     node_modules/            ← the 4 native addons + their runtime transitive deps
 *     citemine.cmd             ← launcher: node.exe cli.js %*
 *
 * Native addons stay external in the bundle (dlopen needs real files); their JS
 * wrappers `require()` non-native deps (apache-arrow, bindings, …) at runtime, so
 * we copy the installed runtime dep tree rather than just the four packages.
 *
 * Flags:
 *   --no-models           omit resources/models (130MB OCR model → core-only zip)
 *   --zip                 also produce release/citemine-<target>.{zip,tar.gz}
 *   --out <dir>           staging root (default: release)
 *   --target <os-arch>    cross-build target (default: host), e.g. darwin-x64
 *   --node-binary <path>  Node runtime to bundle (default: this process; set for cross-builds)
 *
 * Run: node scripts/package.mjs            (staging folder, with models, no zip)
 *      node scripts/package.mjs --zip      (+ final archive)
 */

import { existsSync, readFileSync, cpSync, mkdirSync, rmSync, writeFileSync, copyFileSync, chmodSync, statSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const dist = join(root, "dist");

const argv = process.argv.slice(2);
const withModels = !argv.includes("--no-models");
const doZip = argv.includes("--zip");
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const outRoot = arg("--out") ?? join(root, "release");
const stage = join(outRoot, "citemine");

// Target platform/arch — defaults to the host. Override with --target (plus
// --node-binary for the matching Node runtime) to cross-build, e.g. assemble a
// darwin-x64 package on an Apple-Silicon runner. JS bundle + resources are
// platform-agnostic; only the Node binary and native .node files differ. The
// buildable set is bounded by @citemine/docext's prebuilds: win32-x64,
// darwin-arm64, darwin-x64, linux-x64 (docext loads at daemon boot).
const target = arg("--target") ?? `${process.platform}-${process.arch}`;
const dashIdx = target.indexOf("-");
const targetOs = target.slice(0, dashIdx); // "win32" | "darwin" | "linux"
const targetArch = target.slice(dashIdx + 1); // "x64" | "arm64"
const isWin = targetOs === "win32";
const nodeSrc = arg("--node-binary") ?? process.execPath;

const NATIVE = ["better-sqlite3", "@lancedb/lancedb", "impit", "@citemine/docext"];

// ── dep walking (offline, from installed node_modules) ───────────────────────

const pkgDir = (name) => join(nm, ...name.split("/"));
const readPkg = (name) => {
  const p = join(pkgDir(name), "package.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
};

/** Whether a package's os/cpu constraints (if any) match the build target. */
function matchesTarget(pkg) {
  const ok = (field, val) => {
    const arr = pkg[field];
    if (!Array.isArray(arr) || arr.length === 0) return true; // unconstrained
    const neg = arr.filter((x) => x.startsWith("!")).map((x) => x.slice(1));
    if (neg.length > 0) return !neg.includes(val);
    return arr.includes(val);
  };
  return ok("os", targetOs) && ok("cpu", targetArch);
}

/**
 * BFS over dependencies + installed optional/peer deps, filtered to the target
 * os/cpu. The filter matters for cross-builds where both the host and target
 * platform subpackages are present (e.g. lancedb arm64 + x64) — we ship only the
 * target's. For native builds only the host subpackage is installed, so it's a
 * no-op there.
 */
function collectDeps(seeds) {
  const collected = new Set();
  const queue = [...seeds];
  while (queue.length > 0) {
    const name = queue.shift();
    if (collected.has(name)) continue;
    const pkg = readPkg(name);
    if (pkg == null) {
      console.warn(`  ! not found in node_modules (skipped): ${name}`);
      continue;
    }
    if (!matchesTarget(pkg)) continue; // platform binary for another os/cpu — skip
    collected.add(name);
    const next = { ...(pkg.dependencies ?? {}) };
    // optionalDependencies: only the matched-OS platform binary is installed.
    // peerDependencies: native wrappers expect the host to provide these at
    // runtime (e.g. @lancedb/lancedb `require("apache-arrow")`). Include both,
    // gated on being actually installed so we never over-pull absent peers.
    for (const extra of [...Object.keys(pkg.optionalDependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]) {
      if (existsSync(join(pkgDir(extra), "package.json"))) next[extra] = "*";
    }
    for (const d of Object.keys(next)) if (!collected.has(d)) queue.push(d);
  }
  return collected;
}

// ── size helper ──────────────────────────────────────────────────────────────

function dirSizeMB(p) {
  if (!existsSync(p)) return 0;
  let bytes = 0;
  const walk = (d) => {
    const st = statSync(d);
    if (!st.isDirectory()) {
      bytes += st.size;
      return;
    }
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else bytes += statSync(join(d, e.name)).size;
    }
  };
  walk(p);
  return Math.round(bytes / 1e6);
}

// ── stage ──────────────────────────────────────────────────────────────────

console.log("→ building bundle (node scripts/build.mjs)…");
execSync("node scripts/build.mjs", { cwd: root, stdio: "inherit" });

console.log(`→ staging into ${stage}`);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// 1. bundles (all .js: entries + shared chunks)
for (const f of readdirSync(dist)) {
  if (f.endsWith(".js")) copyFileSync(join(dist, f), join(stage, f));
}

// 2. resources (optionally minus the heavy OCR model)
cpSync(join(dist, "resources"), join(stage, "resources"), {
  recursive: true,
  filter: (src) => withModels || !src.replace(/\\/g, "/").includes("/resources/models"),
});

// 3. Node runtime (platform-specific binary; unix needs +x). nodeSrc is the host
// node by default, or a cross-target binary passed via --node-binary.
const nodeBin = isWin ? "node.exe" : "node";
copyFileSync(nodeSrc, join(stage, nodeBin));
if (!isWin) chmodSync(join(stage, nodeBin), 0o755);

// 4. pruned node_modules (native addons + runtime transitive deps)
const deps = collectDeps(NATIVE);
console.log(`→ copying ${deps.size} runtime packages into node_modules`);
for (const name of deps) {
  cpSync(pkgDir(name), join(stage, "node_modules", ...name.split("/")), { recursive: true });
}

// 5. launcher (cmd on Windows, sh elsewhere)
const launcher = isWin ? "citemine.cmd" : "citemine";
if (isWin) {
  writeFileSync(join(stage, launcher), `@echo off\r\n"%~dp0node.exe" "%~dp0cli.js" %*\r\n`);
} else {
  const sh = join(stage, launcher);
  writeFileSync(sh, `#!/bin/sh\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexec "$DIR/node" "$DIR/cli.js" "$@"\n`);
  chmodSync(sh, 0o755);
}
const setKey = isWin ? "set CITEMINE_API_KEY=sk-..." : "export CITEMINE_API_KEY=sk-...";
writeFileSync(
  join(stage, "README.txt"),
  [
    `CiteMine (${target}) — self-contained build.`,
    "",
    "Run from this folder:",
    `  ${isWin ? launcher : "./" + launcher} search "metformin AMPK"`,
    `  ${isWin ? launcher : "./" + launcher} library list`,
    "",
    "First set your API key (SiliconFlow covers LLM + embedding + reranker):",
    `  ${setKey}`,
    "",
    "Data is written to a 'data' folder next to where you run the command.",
    withModels ? "" : "NOTE: local OCR models omitted (--no-models). Local PDF layout extraction unavailable.",
  ].join("\n"),
);

// ── summary ──────────────────────────────────────────────────────────────────

console.log("\nStaged:");
console.log(`  ${nodeBin.padEnd(15)} ${dirSizeMB(join(stage, nodeBin)) || "<1"} MB`);
console.log(`  bundles         ${readdirSync(stage).filter((f) => f.endsWith(".js")).length} files`);
console.log(`  resources       ${dirSizeMB(join(stage, "resources"))} MB${withModels ? "" : " (no models)"}`);
console.log(`  node_modules    ${dirSizeMB(join(stage, "node_modules"))} MB (${deps.size} packages)`);
console.log(`  total           ${dirSizeMB(stage)} MB → ${stage}`);

if (doZip) {
  // Windows → .zip (bsdtar, Compress-Archive fallback). Unix → .tar.gz (preserves +x).
  const archive = join(outRoot, `citemine-${target}.${isWin ? "zip" : "tar.gz"}`);
  console.log(`\n→ archiving → ${archive}`);
  rmSync(archive, { force: true });
  if (isWin) {
    const winTar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
    if (existsSync(winTar)) {
      // Windows bsdtar (libarchive) — far faster than Compress-Archive on the
      // many-small-files node_modules. `-C outRoot citemine` keeps the top folder.
      execSync(`"${winTar}" -a -c -f "${archive}" -C "${outRoot}" citemine`, { cwd: root, stdio: "inherit" });
    } else {
      execSync(
        `powershell -NoProfile -Command "Compress-Archive -Path '${stage}' -DestinationPath '${archive}' -CompressionLevel Optimal"`,
        { cwd: root, stdio: "inherit" },
      );
    }
  } else {
    execSync(`tar -czf "${archive}" -C "${outRoot}" citemine`, { cwd: root, stdio: "inherit" });
  }
  console.log(`  archive         ${dirSizeMB(archive) || "<1"} MB`);
}

console.log("\nDone.");
