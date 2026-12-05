/**
 * Which files a build copies. Under resources/: all of them; the local models are not there, the app downloads the
 * files resources/local-models.json names (src/Lib/LocalModels). macOS Finder files are left out everywhere.
 */
export function shipsResource(source) {
  return !source.replace(/\\/g, "/").endsWith("/.DS_Store");
}

/** better-sqlite3's own build inputs: the SQLite amalgamation (9.7 MB) and its C++ sources. It loads build/Release. */
const BUILD_SOURCES = /\/node_modules\/better-sqlite3\/(deps|src)(\/|$)/;
/**
 * Files no package reads at run time: source maps, TypeScript declarations, and prose (LICENSE files stay). Prose is
 * matched by its extension too: jsdom's lib/generated/idl/History.js is code named like a changelog.
 */
const NOT_READ_AT_RUN_TIME = /(\.map|\.d\.ts|\.d\.cts|\.d\.mts|\/(README|CHANGELOG|HISTORY)(\.(md|markdown|txt))?)$/i;

/**
 * Which files of a runtime package go into node_modules. Measured on the macOS SEA (12-05): 25 MB on disk,
 * about 3 MB compressed. scripts/smoke.mjs and yarn test:desktop check that no package missed one.
 */
export function shipsPackageFile(source) {
  const path = source.replace(/\\/g, "/");
  return shipsResource(path) && !BUILD_SOURCES.test(path) && !NOT_READ_AT_RUN_TIME.test(path);
}
