/**
 * electron-builder afterAllArtifactBuild hook: recompress each macOS dmg from UDZO (zlib) to ULMO (LZMA).
 *
 * electron-builder 26 offers ULMO only from 27 on (app-builder-lib scheme.json, 12-05), so the image is converted
 * after it is written. Measured on macOS arm64 (12-05): 252 → 186 MB; mounting and copying the app 5 → 21 s.
 * ULMO needs macOS 10.15, the app itself 13.0 (LSMinimumSystemVersion). The dmg is not signed (the .app inside is,
 * and stays byte for byte), and macOS updates read the zip, so only the dmg's blockmap, written for the UDZO image,
 * no longer matches; it is removed.
 */
import { execFileSync } from "node:child_process";
import { renameSync, rmSync, statSync } from "node:fs";

const megabytes = (path) => (statSync(path).size / 1048576).toFixed(1);

export default async function convertDmgs(result) {
  for (const path of result.artifactPaths.filter((artifact) => artifact.endsWith(".dmg"))) {
    const before = megabytes(path);
    const converted = `${path.slice(0, -".dmg".length)}.ulmo.dmg`;
    rmSync(converted, { force: true });
    execFileSync("hdiutil", ["convert", path, "-format", "ULMO", "-o", converted, "-quiet"], { stdio: "inherit" });
    renameSync(converted, path);
    rmSync(`${path}.blockmap`, { force: true });
    console.log(`  • dmg recompressed to ULMO  ${before} → ${megabytes(path)} MB  ${path}`);
  }
  // Nothing new to publish: the dmg was replaced in place.
  return [];
}
