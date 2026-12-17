/**
 * scripts/check-release-tag.mjs — a release tag must name the version the build is made from.
 *
 *   node scripts/check-release-tag.mjs <tag>      (the tag defaults to $GITHUB_REF_NAME)
 *
 * The installers' names, the update feeds (latest*.yml) and the SEA's --version all come from
 * package.json, while the GitHub Release and its prerelease flag come from the tag. A tag pushed
 * before the version was bumped would publish old files under a new name, and electron-updater, which
 * reads the version from latest*.yml, would never offer the update.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tag = (process.argv[2] ?? process.env.GITHUB_REF_NAME ?? "").trim();
if (tag === "") {
  console.error("Usage: node scripts/check-release-tag.mjs <tag>");
  process.exit(2);
}

const versionOf = (file) => JSON.parse(readFileSync(join(root, file), "utf8")).version;
const versions = {
  "package.json": versionOf("package.json"),
  "desktop/package.json": versionOf("desktop/package.json"),
};

const mismatches = Object.entries(versions).filter(([, version]) => tag !== `v${version}`);
if (mismatches.length > 0) {
  for (const [file, version] of mismatches)
    console.error(`Tag ${tag} does not match ${file} version ${version} (expected v${version}).`);
  process.exit(1);
}
console.log(`Tag ${tag} matches package.json and desktop/package.json.`);
