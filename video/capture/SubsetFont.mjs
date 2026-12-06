// Builds assets/fonts/DisplaySC.woff2: Noto Serif SC at one weight, holding only the characters the
// Chinese captions use. Run `yarn fonts` after editing any zh="…" in src/Promo; `yarn fonts --check`
// (part of `yarn types:check`) fails when the committed font is out of date. The same approach as
// website/scripts/subset-display-font.mjs, reading the captions out of the scene files.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";

const WEIGHT = 500;
const SOURCE = {
  url: "https://raw.githubusercontent.com/google/fonts/2e61f4355afd22b801791b0df176065082423b87/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf",
  sha256: "050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9",
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cached = join(root, "node_modules/.cache/display-font/NotoSerifSC.ttf");
const fontPath = join(root, "assets/fonts/DisplaySC.woff2");
const charsPath = join(root, "assets/fonts/DisplaySC.chars.txt");

async function sourceFont() {
  const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");
  const onDisk = await readFile(cached).catch(() => null);
  if (onDisk != null && digest(onDisk) === SOURCE.sha256) return onDisk;
  const response = await fetch(SOURCE.url);
  if (!response.ok) throw new Error(`Downloading ${SOURCE.url} failed: ${response.status}`);
  const downloaded = Buffer.from(await response.arrayBuffer());
  if (digest(downloaded) !== SOURCE.sha256) throw new Error(`${SOURCE.url} does not match the pinned checksum`);
  await mkdir(dirname(cached), { recursive: true });
  await writeFile(cached, downloaded);
  return downloaded;
}

/** Every zh="…" or zh: "…" in the scene files. */
const sceneDir = join(root, "src/Promo");
const sources = await Promise.all(
  (await readdir(sceneDir)).filter((name) => name.endsWith(".tsx")).map((name) => readFile(join(sceneDir, name), "utf8")),
);
const captions = sources.flatMap((text) => [...text.matchAll(/\bzh\s*[=:]\s*"([^"]*)"/gu)].map((match) => match[1]));
const chars = [...new Set(captions.join(""))].sort().join("");

if (process.argv.includes("--check")) {
  if (chars.length === 0) {
    console.log("No Chinese captions in src/Promo; DisplaySC.woff2 check skipped");
    process.exit(0);
  }
  const committed = await readFile(charsPath, "utf8").catch(() => "");
  if (committed !== chars) {
    console.error("assets/fonts/DisplaySC.woff2 is out of date with the Chinese captions. Run `yarn fonts`.");
    process.exit(1);
  }
  console.log(`DisplaySC.woff2 matches ${chars.length} characters`);
} else {
  if (chars.length === 0) {
    console.log("No Chinese captions in src/Promo; keeping existing DisplaySC.woff2");
    process.exit(0);
  }
  const subset = await subsetFont(await sourceFont(), chars, {
    targetFormat: "woff2",
    variationAxes: { wght: WEIGHT },
  });
  await writeFile(fontPath, subset);
  await writeFile(charsPath, chars);
  console.log(`${chars.length} characters, ${(subset.length / 1024).toFixed(1)} KB`);
}
