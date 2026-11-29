/**
 * scripts/build.mjs — esbuild bundler for the CiteMine backend (L1/L2 packaging).
 *
 * Produces dist/citemine.js (ESM, Node 22) — one entry that dispatches to CLI /
 * daemon / MCP by role (see src/Entry.ts) — and the two threads it starts,
 * dist/local-extractor-worker.js (local PDF extraction) and dist/discourse-worker.js
 * (sentence labelling), with the five native addons
 * kept external (dlopen needs real files on disk — they cannot be bundled), as is
 * jsdom (it reads its own files beside its sources), plus a copy of resources/
 * beside it so resolveResource() finds them.
 *
 * Run:  yarn build (frontend + backend), or yarn build:backend (API/CLI/MCP only).
 *       --release builds into dist-release/ for package.mjs: a release bundle keeps
 *       its data in the system app-data directory, while dist/ (which the MCP runs)
 *       keeps using the repository's data/.
 * Test: node dist/citemine.js --help
 *
 * The L2 packaging step (separate) copies a pruned node_modules + a Node runtime
 * into dist/ and zips it. This script also stages the matching local docext runtime.
 */

import { build } from "esbuild";
import { rmSync, mkdirSync, cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageLocalDocext } from "./stage-docext.mjs";
import { stageFrontend } from "./stage-frontend.mjs";
import { shipsResource } from "./resource-filter.mjs";
import { buildMetadataDefines } from "./build-meta.mjs";
import { sourceMapsWanted, uploadSourceMaps } from "./sourcemaps.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const release = process.argv.includes("--release");
const outName = release ? "dist-release" : "dist";
const outdir = join(root, outName);

// Native addons (node-gyp + napi-rs) plus their per-platform subpackages.
// Kept external; resolved from dist/node_modules at runtime (copied in L2).
const NATIVE = ["better-sqlite3", "@lancedb/lancedb", "impit", "@citemine/docext", "onnxruntime-node"];

// Pure JS that reads its own files at load time by path, which a bundle cannot keep:
// jsdom loads browser/default-stylesheet.css via __dirname (Lib/Report/Mermaid's DOM shim).
// Kept external and shipped like the natives (package.mjs / build-sea.mjs).
const READS_OWN_FILES = ["jsdom"];

// Packages left out of the bundle on purpose (none at the moment).
const OPTIONAL = [];

const external = [...NATIVE, ...NATIVE.map((n) => `${n}-*`), ...READS_OWN_FILES, ...OPTIONAL];

rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });
stageLocalDocext(join(outdir, "node_modules"));

await build({
  // Entry.ts dispatches to CLI/daemon/MCP by role; without splitting, esbuild inlines its dynamic
  // imports into one citemine.js. The other entries are the threads it starts from the files beside it:
  // local PDF extraction (Providers/OCR/LocalExtractorThread.ts) and sentence labelling
  // (Providers/Discourse/DiscourseThread.ts).
  entryPoints: {
    citemine: join(root, "src/Entry.ts"),
    "local-extractor-worker": join(root, "src/Providers/OCR/LocalExtractorWorker.ts"),
    "discourse-worker": join(root, "src/Providers/Discourse/DiscourseWorker.ts"),
  },
  outdir,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  tsconfig: join(root, "tsconfig.json"),
  define: { __CITEMINE_PACKAGED__: "true", __CITEMINE_RELEASE__: String(release), ...buildMetadataDefines() },
  // Fold the __CITEMINE_PACKAGED__ ternaries and drop the dead dev branches
  // (e.g. the tsx/esm daemon spawn) without mangling identifiers.
  minifySyntax: true,
  // Maps for crash reports, uploaded to Sentry and deleted below (release CI only).
  sourcemap: sourceMapsWanted() ? "external" : false,
  external,
  // Shim require() for any dynamic CJS require left in bundled deps.
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
  legalComments: "none",
  logLevel: "info",
});

uploadSourceMaps([outdir]);

// Bundle resources beside the entries so resolveResource() finds them in packaged mode.
cpSync(join(root, "resources"), join(outdir, "resources"), { recursive: true, filter: (src) => shipsResource(src) });
if (!process.argv.includes("--backend-only")) stageFrontend(join(outdir, "resources"));

console.log(`Build complete → ${outName}/citemine.js + ${outName}/resources/ + matching docext runtime`);
