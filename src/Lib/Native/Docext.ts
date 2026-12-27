/**
 * Docext — lazy ESM loader for @citemine/docext.
 *
 * docext is a pure-ESM package (`type: module`, only an `import` export, plus an
 * import.meta.url-based native loader). A static import becomes `require()` in the
 * CJS SEA bundle and fails with ERR_PACKAGE_PATH_NOT_EXPORTED. Loading it via
 * dynamic import() works in BOTH ESM and CJS, so all docext access funnels here.
 *
 * loadDocext() must be awaited once (at the OCR entry point) before the
 * synchronous docext() accessor is used by downstream (possibly sync) helpers.
 * The extraction models and MuPDF live on the local extraction thread (Providers/OCR/LocalExtractorThread.ts):
 * its calls are synchronous, and those are one per process. The sentence-labelling thread uses only
 * docext's ONNX sessions (Providers/Discourse/DiscourseInference.ts).
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type * as Docext from "@citemine/docext";

export type DocextModule = typeof Docext;

let mod: DocextModule | null = null;

const docextPackageSchema = z.object({ exports: z.object({ ".": z.object({ import: z.string() }) }) });

/**
 * In a SEA, import() of a bare name resolves against the current directory (the code has no file),
 * so a CLI or MCP launched elsewhere could not find docext: import the entry its package.json
 * declares, from the node_modules beside the exe.
 */
async function importBesideExe(): Promise<DocextModule> {
  const dir = join(dirname(process.execPath), "node_modules", "@citemine", "docext");
  const pkg = docextPackageSchema.parse(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")));
  const loaded: DocextModule = await import(pathToFileURL(join(dir, pkg.exports["."].import)).href);
  return loaded;
}

/** Load docext once (dynamic import → ESM; works under the CJS SEA bundle too). */
export async function loadDocext(): Promise<DocextModule> {
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) return (mod ??= await importBesideExe());
  return (mod ??= await import("@citemine/docext"));
}

/** Synchronous access — valid only after loadDocext() has resolved. */
export function docext(): DocextModule {
  if (mod == null) throw new Error("docext accessed before loadDocext()");
  return mod;
}
