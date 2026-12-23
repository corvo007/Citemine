/**
 * scripts/build-sea.mjs — Node SEA single-exe build (L3).
 *
 * SEA's main script must be CommonJS (no top-level await). This produces a CJS
 * bundle, embeds it into a copy of the Node binary via the blob + postject flow,
 * and stages the exe beside resources/ + a pruned node_modules (the 4 native
 * addons and jsdom resolve from there at runtime via createRequire(__filename), which
 * in a SEA equals process.execPath → node_modules next to the exe).
 *
 * The .node files still sit on disk beside the exe (dlopen) — SEA only merges
 * node.exe + citemine.js + launcher into one citemine(.exe).
 *
 * The local models are not packaged: the app downloads them on first use (src/Lib/LocalModels).
 * Run on each OS (CI matrix) for its target.
 *
 * NOTE: the native dep-walker below mirrors scripts/package.mjs — keep in sync.
 */

import { build } from "esbuild";
import {
  rmSync,
  mkdirSync,
  cpSync,
  copyFileSync,
  chmodSync,
  writeFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, execSync } from "node:child_process";
import { stageLocalDocext, verifyDocextRuntime } from "./stage-docext.mjs";
import { stageFrontend } from "./stage-frontend.mjs";
import { shipsPackageFile, shipsResource } from "./resource-filter.mjs";
import { buildMetadataDefines } from "./build-meta.mjs";
import { sourceMapsWanted, uploadSourceMaps } from "./sourcemaps.mjs";
import { applyWindowsManifest, verifyWindowsManifest } from "./win-manifest.mjs";

const buildMeta = buildMetadataDefines();

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";
const target = `${process.platform}-${process.arch}`;
const outRoot = join(root, "release-sea");
const stage = join(outRoot, "citemine");
const work = join(root, "dist-sea"); // bundle + blob scratch

const NATIVE = ["better-sqlite3", "@lancedb/lancedb", "impit", "@citemine/docext"];
// External because it reads its own files at load time (see build.mjs); shipped with the natives.
const READS_OWN_FILES = ["jsdom"];
const OPTIONAL = [];
const external = [...NATIVE, ...NATIVE.map((n) => `${n}-*`), ...READS_OWN_FILES, ...OPTIONAL];

// ── native dep closure (mirror of package.mjs) ───────────────────────────────
const pkgDir = (name) => join(nm, ...name.split("/"));
function collectDeps() {
  const readPkg = (name) => {
    const p = join(pkgDir(name), "package.json");
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
  };
  const collected = new Set();
  const queue = [...NATIVE, ...READS_OWN_FILES];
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
    for (const extra of [...Object.keys(pkg.optionalDependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]) {
      if (existsSync(join(pkgDir(extra), "package.json"))) next[extra] = "*";
    }
    for (const d of Object.keys(next)) if (!collected.has(d)) queue.push(d);
  }
  return collected;
}

function dirSizeMB(p) {
  if (!existsSync(p)) return 0;
  let bytes = 0;
  const walk = (d) => {
    const st = statSync(d);
    if (!st.isDirectory()) return void (bytes += st.size);
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else bytes += statSync(join(d, e.name)).size;
    }
  };
  walk(p);
  return Math.round(bytes / 1e6);
}

// On Windows without VC++ Redistributable installed, Node's uv_dlopen uses
// LOAD_WITH_ALTERED_SEARCH_PATH (searching the .node dir, System32, and PATH,
// NOT the exe dir), so impit and @lancedb/lancedb fail to find VCRUNTIME140.dll.
// Prepend the bundled @citemine/docext-win32-x64 dir (which ships the 5 VC++ CRT DLLs)
// to PATH before any native require() executes.
const WIN_CRT_PATH_BANNER =
  "if(process.platform==='win32'){const __p=require('node:path'),__d=__p.join(__p.dirname(process.execPath),'node_modules','@citemine','docext-win32-x64');if(!(process.env.PATH||'').toLowerCase().includes(__d.toLowerCase()))process.env.PATH=__d+';'+(process.env.PATH||'');}";

// ── 1. CJS bundle ────────────────────────────────────────────────────────────
verifyDocextRuntime();
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
// Maps for crash reports, uploaded to Sentry and deleted before the blob (release CI only).
const sourceMaps = sourceMapsWanted() ? "external" : false;
console.log("→ esbuild CJS bundle…");
await build({
  entryPoints: { citemine: join(root, "src/Entry.ts") },
  outdir: work,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  tsconfig: join(root, "tsconfig.json"),
  define: { __CITEMINE_PACKAGED__: "true", __CITEMINE_RELEASE__: "true", __CITEMINE_SEA__: "true", ...buildMeta },
  minifySyntax: true, // DCE the non-SEA branches (import.meta.dirname etc.)
  sourcemap: sourceMaps,
  external,
  // SEA has no file-based require() — rebind to createRequire so external natives
  // resolve from node_modules next to the exe (__filename === process.execPath).
  banner: { js: "require=require('node:module').createRequire(__filename);" + WIN_CRT_PATH_BANNER },
  legalComments: "none",
  // import.meta refs in Paths/DaemonClient/Seed live in the non-SEA branches this
  // CJS build never executes at runtime (the __CITEMINE_SEA__ branch uses
  // process.execPath instead). Silence the expected empty-import-meta warning.
  logOverride: { "empty-import-meta": "silent" },
  logLevel: "info",
});

// The local PDF extraction thread (src/Providers/OCR/LocalExtractorThread.ts). A SEA has no file
// for a worker to load, so its bundle rides in the blob as an asset and runs as eval code, where
// __filename is "[worker eval]": its require is rebound to the exe instead (same node_modules).
console.log("→ esbuild CJS bundle of the local extraction thread…");
await build({
  entryPoints: { "local-extractor-worker": join(root, "src/Providers/OCR/LocalExtractorWorker.ts") },
  outdir: work,
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  tsconfig: join(root, "tsconfig.json"),
  define: { __CITEMINE_PACKAGED__: "true", __CITEMINE_RELEASE__: "true", __CITEMINE_SEA__: "true", ...buildMeta },
  minifySyntax: true,
  sourcemap: sourceMaps,
  external,
  banner: { js: "require=require('node:module').createRequire(process.execPath);" + WIN_CRT_PATH_BANNER },
  legalComments: "none",
  logOverride: { "empty-import-meta": "silent" },
  logLevel: "info",
});

// The sentence-labelling thread (src/Providers/Discourse/DiscourseThread.ts), carried the same way. Eval code
// runs as a script, where a top-level declaration becomes a global: this bundle has a function named
// `process` (zod's) and nothing of its own that mentions the global, so esbuild leaves the name alone and
// it would replace the global `process` that docext's loader reads its platform from. The bundle is
// therefore wrapped in a function.
console.log("→ esbuild CJS bundle of the sentence-labelling thread…");
await build({
  entryPoints: { "discourse-worker": join(root, "src/Providers/Discourse/DiscourseWorker.ts") },
  outdir: work,
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  tsconfig: join(root, "tsconfig.json"),
  define: { __CITEMINE_PACKAGED__: "true", __CITEMINE_RELEASE__: "true", __CITEMINE_SEA__: "true", ...buildMeta },
  minifySyntax: true,
  sourcemap: sourceMaps,
  external,
  banner: { js: "(()=>{require=require('node:module').createRequire(process.execPath);" + WIN_CRT_PATH_BANNER },
  footer: { js: "})();" },
  legalComments: "none",
  logOverride: { "empty-import-meta": "silent" },
  logLevel: "info",
});

// Before the blob embeds the bundles: the debug IDs are written into them.
uploadSourceMaps([work]);
// Drop SENTRY_AUTH_TOKEN before invoking sea-config, postject, codesign, or packaging tools.
delete process.env.SENTRY_AUTH_TOKEN;

// ── 2. blob ──────────────────────────────────────────────────────────────────
const seaConfig = {
  main: join(work, "citemine.js"),
  output: join(work, "sea-prep.blob"),
  disableExperimentalSEAWarning: true,
  // Native crash reporting's signal handler would otherwise take V8's WebAssembly bounds traps for
  // crashes (src/Lib/Native/CrashReporting.ts); bounds are then checked in code instead.
  execArgv: ["--disable-wasm-trap-handler"],
  useCodeCache: false, // cross-platform safety (code cache is platform-specific)
  useSnapshot: false,
  // Names read by LocalExtractorThread.ts and DiscourseThread.ts (SEA_WORKER_ASSET).
  assets: {
    "local-extractor-worker.cjs": join(work, "local-extractor-worker.cjs"),
    "discourse-worker.cjs": join(work, "discourse-worker.cjs"),
  },
};
writeFileSync(join(work, "sea-config.json"), JSON.stringify(seaConfig));
console.log("→ generating SEA blob…");
execSync(`"${process.execPath}" --experimental-sea-config "${join(work, "sea-config.json")}"`, {
  cwd: root,
  stdio: "inherit",
});

// ── 3. stage: exe + resources + node_modules ─────────────────────────────────
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

const exe = join(stage, isWin ? "citemine.exe" : "citemine");
copyFileSync(process.execPath, exe);
// Package managers can ship a read-only executable; postject must write this copy.
chmodSync(exe, 0o755);

if (isMac) execSync(`codesign --remove-signature "${exe}"`, { stdio: "inherit" });

let winManifestApplied = false;
if (isWin) {
  console.log("→ merging Windows longPathAware / UTF-8 manifest…");
  const manifestResult = applyWindowsManifest(exe, join(root, "scripts", "citemine.win.manifest"), work);
  winManifestApplied = manifestResult.applied;
}

const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";
// postject is a devDependency (lockfile-pinned): the release environment's secrets never reach a package
// resolved from the registry at build time.
const postject = [join(nm, "postject", "dist", "cli.js"), exe, "NODE_SEA_BLOB", join(work, "sea-prep.blob")];
postject.push("--sentinel-fuse", FUSE);
if (isMac) postject.push("--macho-segment-name", "NODE_SEA");
console.log("→ injecting blob (postject)…");
execFileSync(process.execPath, postject, { cwd: root, stdio: "inherit" });

if (isWin && winManifestApplied) {
  console.log("→ verifying Windows manifest survived postject…");
  verifyWindowsManifest(exe, work);
}

if (isMac) execSync(`codesign --sign - "${exe}"`, { stdio: "inherit" });

// resources beside the exe
cpSync(join(root, "resources"), join(stage, "resources"), { recursive: true, filter: shipsResource });

stageFrontend(join(stage, "resources"));

// pruned node_modules (native addons + runtime transitive deps)
const deps = collectDeps();
console.log(`→ copying ${deps.size} runtime packages into node_modules`);
for (const name of deps)
  cpSync(pkgDir(name), join(stage, "node_modules", ...name.split("/")), {
    recursive: true,
    verbatimSymlinks: true,
    filter: shipsPackageFile,
  });
// SEA does not run build.mjs; stage the same wrapper/binary contract here too.
stageLocalDocext(join(stage, "node_modules"));

writeFileSync(
  join(stage, "README.txt"),
  [
    `CiteMine (${target}) — single-executable build (SEA).`,
    "",
    `Run:  ${isWin ? "citemine.exe" : "./citemine"} search "metformin AMPK"`,
    "First set your API key:  " + (isWin ? "set CITEMINE_API_KEY=sk-..." : "export CITEMINE_API_KEY=sk-..."),
    "",
    "The .node native addons live in ./node_modules beside the exe (dlopen needs real files).",
    `Web UI: ${isWin ? "citemine.exe" : "./citemine"} serve, then open http://127.0.0.1:3000`,
    "Data uses CITEMINE_DATA_DIR or the system application-data directory.",
  ].join("\n"),
);

console.log("\nSEA package:");
console.log(`  exe             ${dirSizeMB(exe) || "<1"} MB → ${exe}`);
console.log(`  resources       ${dirSizeMB(join(stage, "resources"))} MB (models download on first use)`);
console.log(`  node_modules    ${dirSizeMB(join(stage, "node_modules"))} MB (${deps.size} packages)`);
console.log(`  total           ${dirSizeMB(stage)} MB → ${stage}`);

if (process.argv.includes("--zip")) {
  const archive = join(outRoot, `citemine-${target}.${isWin ? "zip" : "tar.gz"}`);
  console.log(`\n→ archiving → ${archive}`);
  rmSync(archive, { force: true });
  if (isWin) {
    const winTar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
    execSync(`"${winTar}" -a -c -f "${archive}" -C "${outRoot}" citemine`, { cwd: root, stdio: "inherit" });
  } else {
    execSync(`tar -czf "${archive}" -C "${outRoot}" citemine`, { cwd: root, stdio: "inherit" });
  }
  console.log(`  archive         ${dirSizeMB(archive) || "<1"} MB`);
}
