/**
 * Build-time globals.
 *
 * `__CITEMINE_PACKAGED__` is injected by the esbuild build (`scripts/build.mjs`)
 * via `define`. It is `true` in the bundled distribution and `undefined` under
 * tsx (dev). Always guard reads with `typeof __CITEMINE_PACKAGED__ !== "undefined"`
 * so the identifier never throws a ReferenceError in dev, where it is not declared
 * at runtime.
 */
declare const __CITEMINE_PACKAGED__: boolean | undefined;
