/**
 * Bundle scripts/resume-dr.ts into one file for a writing replay on a rented GPU (Colab / Kaggle),
 * so the container needs Node plus the native packages only, not the whole checkout.
 * Plan: docs/plans/2026-12-06-small-model-writing-and-inference-test.md.
 *
 * Usage: node scripts/experiment-writer-bundle.mjs <outDir>
 * Then on the container: cd <outDir> && npm install && node resume-dr.mjs --help
 */
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { shipsResource } from "./resource-filter.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.argv[2];
if (outDir == null) throw new Error("Usage: node scripts/experiment-writer-bundle.mjs <outDir>");
const out = resolve(outDir);

// Same externals as scripts/build.mjs: native addons cannot be bundled, jsdom reads its own files.
const EXTERNAL = ["better-sqlite3", "@lancedb/lancedb", "impit", "@citemine/docext", "jsdom"];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: { "resume-dr": join(root, "scripts/resume-dr.ts") },
  outdir: out,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  tsconfig: join(root, "tsconfig.json"),
  // Packaged mode: resolveResource() looks beside the entry, where resources/ is copied below.
  define: { __CITEMINE_PACKAGED__: "true", __CITEMINE_RELEASE__: "false" },
  minifySyntax: true,
  external: [...EXTERNAL, ...EXTERNAL.map((name) => `${name}-*`)],
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
  legalComments: "none",
  logLevel: "warning",
});

cpSync(join(root, "resources"), join(out, "resources"), { recursive: true, filter: shipsResource });

// Pin the natives to the versions installed here, so the container runs what was tested locally.
const installed = (name) => JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf-8")).version;
writeFileSync(
  join(out, "package.json"),
  `${JSON.stringify(
    {
      name: "citemine-writer-replay",
      private: true,
      type: "module",
      dependencies: Object.fromEntries(EXTERNAL.map((name) => [name, installed(name)])),
    },
    null,
    2,
  )}\n`,
);
console.log(`Bundled → ${out}/resume-dr.mjs (+ resources/, package.json)`);
