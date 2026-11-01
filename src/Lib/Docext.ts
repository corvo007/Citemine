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
 * docext is loaded only on the local extraction thread (Providers/OCR/LocalExtractorThread.ts):
 * its calls are synchronous, and the addon's models and MuPDF context are one per process.
 */

import type * as Docext from "@citemine/docext";

export type DocextModule = typeof Docext;

let mod: DocextModule | null = null;

/** Load docext once (dynamic import → ESM; works under the CJS SEA bundle too). */
export async function loadDocext(): Promise<DocextModule> {
  return (mod ??= await import("@citemine/docext"));
}

/** Synchronous access — valid only after loadDocext() has resolved. */
export function docext(): DocextModule {
  if (mod == null) throw new Error("docext accessed before loadDocext()");
  return mod;
}
