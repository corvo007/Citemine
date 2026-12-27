// Builds app/fonts/DisplaySC.woff2: Noto Serif SC at one weight, holding only the characters the Chinese
// landing-page titles use. Run `yarn fonts` after editing a title in components/Home/Copy/Zh.ts;
// `yarn fonts --check` (part of `yarn types:check`) fails when the committed font is out of date.
// Needs a Node that runs TypeScript files directly (22.18 or later).
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";
import { zh } from "../components/Home/Copy/Zh.ts";

const WEIGHT = 600;
const SOURCE = {
  url: "https://raw.githubusercontent.com/google/fonts/2e61f4355afd22b801791b0df176065082423b87/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf",
  sha256: "050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9",
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cached = join(root, "node_modules/.cache/display-font/NotoSerifSC.ttf");
const fontPath = join(root, "app/fonts/DisplaySC.woff2");
const charsPath = join(root, "app/fonts/DisplaySC.chars.txt");

/** Every string stored under a key named `title` or ending in `Title`. */
function titles(value, key = "") {
  if (typeof value === "string") return key === "title" || key.endsWith("Title") ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((item) => titles(item, key));
  if (value != null && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => titles(v, k));
  return [];
}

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

const chars = [...new Set(titles(zh).join(""))].sort().join("");

if (process.argv.includes("--check")) {
  const committed = await readFile(charsPath, "utf8").catch(() => "");
  if (committed !== chars) {
    console.error("app/fonts/DisplaySC.woff2 is out of date with the Chinese titles. Run `yarn fonts`.");
    process.exit(1);
  }
} else {
  const subset = await subsetFont(await sourceFont(), chars, {
    targetFormat: "woff2",
    variationAxes: { wght: WEIGHT },
  });
  await writeFile(fontPath, subset);
  await writeFile(charsPath, chars);
  console.log(`${chars.length} characters, ${(subset.length / 1024).toFixed(1)} KB`);
}
