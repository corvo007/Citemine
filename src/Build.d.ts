/**
 * Build-time globals.
 *
 * Injected by the esbuild builds (`scripts/build.mjs`, `scripts/build-sea.mjs`)
 * via `define`. Both are `undefined` under tsx (dev). Always guard reads with
 * `typeof X !== "undefined"` so the identifiers never throw a ReferenceError in
 * dev, where they are not declared at runtime.
 *
 * - `__CITEMINE_PACKAGED__`: bundled distribution (L2 zip or SEA).
 * - `__CITEMINE_SEA__`: the CJS SEA single-exe build specifically (script is
 *   embedded; resources + node_modules sit next to process.execPath).
 */
declare const __CITEMINE_PACKAGED__: boolean | undefined;
declare const __CITEMINE_SEA__: boolean | undefined;
