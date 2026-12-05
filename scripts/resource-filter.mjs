/**
 * Which files under resources/ a build copies: all of them. The local models are not in resources/; the app downloads
 * the files resources/local-models.json names (src/Lib/LocalModels). macOS Finder files are left out.
 */
export function shipsResource(source) {
  return !source.replace(/\\/g, "/").endsWith("/.DS_Store");
}
