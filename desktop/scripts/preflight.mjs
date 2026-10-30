import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const desktop = join(import.meta.dirname, "..");
const bundle = join(desktop, "..", "release-sea", "citemine");
const binary = join(bundle, process.platform === "win32" ? "citemine.exe" : "citemine");
const version = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")).version;
// The root package.json is the single version source; the shell's copy only feeds electron-builder / app.getVersion().
const rootVersion = JSON.parse(readFileSync(join(desktop, "..", "package.json"), "utf8")).version;
if (version !== rootVersion) {
  throw new Error(`desktop/package.json version ${version} must equal the root package.json version ${rootVersion}`);
}
if (!existsSync(join(bundle, "resources", "frontend", "index.html"))) {
  throw new Error("Build the SEA with its hosted frontend first: yarn build:sea");
}
const actual = execFileSync(binary, ["--version"], { encoding: "utf8" }).trim();
if (actual !== version) throw new Error(`SEA ${actual} does not match desktop ${version}; rebuild it: yarn build:sea`);
mkdirSync(join(desktop, "build"), { recursive: true });
await sharp(join(desktop, "..", "frontend", "public", "favicon.svg"), { density: 1536 })
  .resize(1024, 1024)
  .png()
  .toFile(join(desktop, "build", "icon.png"));
console.log(`Desktop preflight OK: SEA ${actual}, ${process.platform}-${process.arch}`);
