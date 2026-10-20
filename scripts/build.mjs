/**
 * scripts/build.mjs — esbuild bundler for the CiteMine backend (L1/L2 packaging).
 *
 * Produces a single dist/citemine.js (ESM, Node 22) — one entry that dispatches
 * to CLI / daemon / MCP by role (see src/Entry.ts) — with the four native addons
 * kept external (dlopen needs real files on disk — they cannot be bundled), plus
 * a copy of resources/ beside it so resolveResource() finds them.
 *
 * Run:  node scripts/build.mjs        (or `yarn build`)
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

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outdir = join(root, "dist");

// Native addons (node-gyp + napi-rs) plus their per-platform subpackages.
// Kept external; resolved from dist/node_modules at runtime (copied in L2).
const NATIVE = ["better-sqlite3", "@lancedb/lancedb", "impit", "@citemine/docext"];

// Optional browser automation — lazy `import("patchright")` in Lib/Browser.ts,
// never reached by the core search/DR pipeline. Not shipped in the core zip;
// the dynamic import degrades to API-only when the package is absent. Kept
// external so esbuild does not pull patchright's Chromium/bidi deps into the bundle.
const OPTIONAL = ["patchright", "patchright-core", "playwright", "playwright-core"];

const external = [...NATIVE, ...NATIVE.map((n) => `${n}-*`), ...OPTIONAL];

rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });
stageLocalDocext(join(outdir, "node_modules"));

await build({
  // Single entry — Entry.ts dispatches to CLI/daemon/MCP by role. With one entry
  // and no splitting, esbuild inlines the dynamic imports into one citemine.js.
  entryPoints: { citemine: join(root, "src/Entry.ts") },
  outdir,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  tsconfig: join(root, "tsconfig.json"),
  define: { __CITEMINE_PACKAGED__: "true" },
  // Fold the __CITEMINE_PACKAGED__ ternaries and drop the dead dev branches
  // (e.g. the tsx/esm daemon spawn) without mangling identifiers.
  minifySyntax: true,
  external,
  // Shim require() for any dynamic CJS require left in bundled deps.
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
  legalComments: "none",
  logLevel: "info",
});

// Bundle resources beside the entries so resolveResource() finds them in packaged mode.
cpSync(join(root, "resources"), join(outdir, "resources"), { recursive: true });

console.log("Build complete → dist/citemine.js + dist/resources/ + matching docext runtime");
