/**
 * scripts/package.mjs — L2 "解压即用" packaging for the CiteMine backend.
 *
 * Stages a self-contained folder (and optionally a zip) that runs without any
 * Node install:
 *
 *   citemine/
 *     node.exe                 ← the Node runtime (copied from this process)
 *     citemine.js              ← single esbuild bundle (CLI/daemon/MCP dispatched by role)
 *     resources/               ← doi-prefixes, model_capabilities, english-words [, models]
 *     node_modules/            ← the 4 native addons + jsdom + their runtime transitive deps
 *     citemine.cmd             ← launcher: node.exe citemine.js %*
 *
 * Native addons stay external in the bundle (dlopen needs real files); their JS
 * wrappers `require()` non-native deps (apache-arrow, bindings, …) at runtime, so
 * we copy the installed runtime dep tree rather than just the four packages.
 *
 * Flags:
 *   --no-models   omit resources/models (130MB OCR model → core-only zip)
 *   --zip         also produce release/citemine-win32-x64.zip (PowerShell)
 *   --out <dir>   staging root (default: release)
 *
 * Run: node scripts/package.mjs            (staging folder, with models, no zip)
 *      node scripts/package.mjs --zip      (+ final zip)
 */

import {
  existsSync,
  readFileSync,
  cpSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  chmodSync,
  statSync,
  readdirSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import { stageLocalDocext } from "./stage-docext.mjs";
import { shipsOnHost } from "./native-copy.mjs";
import { shipsResource } from "./resource-filter.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
// A release bundle (data in the system app-data directory), kept apart from the dev dist/.
const dist = join(root, "dist-release");

// Build for the host platform/arch — run on each OS (CI matrix) to cover all
// targets. The buildable set is bounded by @lancedb/lancedb's native binaries,
// which have NO darwin-x64 (Intel Mac is unsupported upstream), so the supported
// targets are: win32-x64, darwin-arm64, linux-x64.
const isWin = process.platform === "win32";
const target = `${process.platform}-${process.arch}`;

const argv = process.argv.slice(2);
const withModels = !argv.includes("--no-models");
const doZip = argv.includes("--zip");
const outArg = argv.indexOf("--out");
const outRoot = outArg >= 0 ? argv[outArg + 1] : join(root, "release");
const stage = join(outRoot, "citemine");

const NATIVE = ["better-sqlite3", "@lancedb/lancedb", "impit", "@citemine/docext", "onnxruntime-node"];
// External in the bundle because it reads its own files at load time (see build.mjs).
const READS_OWN_FILES = ["jsdom"];

// ── dep walking (offline, from installed node_modules) ───────────────────────

const pkgDir = (name) => join(nm, ...name.split("/"));
const readPkg = (name) => {
  const p = join(pkgDir(name), "package.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
};

/** BFS over dependencies + installed optionalDependencies (platform binaries). */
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

console.log("→ building release bundle (node scripts/build.mjs --release)…");
execSync("node scripts/build.mjs --release", { cwd: root, stdio: "inherit" });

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
  filter: (src) => shipsResource(src, withModels),
});

// 3. Node runtime (platform-specific binary; unix needs +x)
const nodeBin = isWin ? "node.exe" : "node";
copyFileSync(process.execPath, join(stage, nodeBin));
if (!isWin) chmodSync(join(stage, nodeBin), 0o755);

// 4. pruned node_modules (native addons + jsdom + runtime transitive deps)
const deps = collectDeps([...NATIVE, ...READS_OWN_FILES]);
console.log(`→ copying ${deps.size} runtime packages into node_modules`);
for (const name of deps) {
  cpSync(pkgDir(name), join(stage, "node_modules", ...name.split("/")), {
    recursive: true,
    verbatimSymlinks: true,
    filter: shipsOnHost,
  });
}
// Override the installed wrapper/binary together after the dependency copy.
stageLocalDocext(join(stage, "node_modules"));

// 5. launcher (cmd on Windows, sh elsewhere)
const launcher = isWin ? "citemine.cmd" : "citemine";
if (isWin) {
  writeFileSync(join(stage, launcher), `@echo off\r\n"%~dp0node.exe" "%~dp0citemine.js" %*\r\n`);
} else {
  const sh = join(stage, launcher);
  writeFileSync(sh, `#!/bin/sh\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexec "$DIR/node" "$DIR/citemine.js" "$@"\n`);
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
    `Web UI: ${isWin ? launcher : "./" + launcher} serve, then open http://127.0.0.1:3000`,
    "Data uses CITEMINE_DATA_DIR or the system application-data directory.",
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
