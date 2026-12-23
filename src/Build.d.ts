/**
 * Build-time globals.
 *
 * Injected by the esbuild builds (`scripts/build.mjs`, `scripts/build-sea.mjs`)
 * via `define`. Both are `undefined` under tsx (dev). Always guard reads with
 * `typeof X !== "undefined"` so the identifiers never throw a ReferenceError in
 * dev, where they are not declared at runtime.
 *
 * - `__CITEMINE_PACKAGED__`: any esbuild bundle (the repo's dist/, the L2 zip or SEA).
 * - `__CITEMINE_RELEASE__`: a release build for users (L2 zip, Docker image, SEA,
 *   desktop), as opposed to the repo's dist/ bundle that dev tools such as the MCP run.
 * - `__CITEMINE_SEA__`: the CJS SEA single-exe build specifically (script is
 *   embedded; resources + node_modules sit next to process.execPath).
 * - `__CITEMINE_COMMIT_HASH__`: short Git commit SHA injected at build time (empty string when unavailable).
 * - `__CITEMINE_BUILD_TIME__`: ISO-8601 UTC build timestamp injected at build time.
 * - `__CITEMINE_SENTRY_DSN__` / `__CITEMINE_MIXPANEL_TOKEN__`: telemetry keys, injected only when the build
 *   environment has CITEMINE_SENTRY_DSN / CITEMINE_MIXPANEL_TOKEN (official release CI); empty otherwise.
 */
declare const __CITEMINE_PACKAGED__: boolean | undefined;
declare const __CITEMINE_RELEASE__: boolean | undefined;
declare const __CITEMINE_SEA__: boolean | undefined;
declare const __CITEMINE_COMMIT_HASH__: string | undefined;
declare const __CITEMINE_BUILD_TIME__: string | undefined;
declare const __CITEMINE_SENTRY_DSN__: string | undefined;
declare const __CITEMINE_MIXPANEL_TOKEN__: string | undefined;
declare const __CITEMINE_RUN_COLLECTOR_URL__: string | undefined;
