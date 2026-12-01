#!/usr/bin/env node
/**
 * Smoke test — verify the built .node addon can load and perform basic operations.
 * Runs after cmake-js build in CI. Does NOT require model files (no layout/table detection).
 *
 * Tests: API version, glyph rule validation, getPageCount, extractPage and character/link contracts.
 */

import { createRequire } from "node:module";
import { resolve, dirname, join } from "node:path";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"));
const require = createRequire(import.meta.url);

// Child process for the Windows ORT check: the library stays loaded until its process exits, and
// Windows cannot delete a loaded DLL. Prints the error initLayout throws, or "no error".
if (process.argv[2] === "--load-ort") {
  const [addonFile, dir] = process.argv.slice(3);
  try {
    require(addonFile).initLayout(join(dir, "缺失.onnx"), join(dir, "onnxruntime.dll"), false);
    console.log("no error");
  } catch (e) {
    console.log(e.message);
  }
  process.exit(0);
}

// Find the built .node
const candidates = [
  join(__dirname, "..", "native", "build", "Release", "docext.node"),
  join(__dirname, "..", "native", "build", "docext.node"),
];
const addonPath = candidates.find((p) => existsSync(p));
if (!addonPath) {
  console.error("FAIL: docext.node not found at:", candidates.join(", "));
  process.exit(1);
}

let addon;
try {
  addon = require(addonPath);
  if (addon.getApiVersion?.() !== 5) throw new Error("Expected native API v5");
  console.log(`OK: addon loaded from ${addonPath}`);
} catch (e) {
  console.error(`FAIL: cannot load addon: ${e.message}`);
  process.exit(1);
}

// Glyph rules: malformed rules are rejected whole, valid ones accepted
const rules = {
  fingerprints: [["0123456789abcdef", "ti"]],
  names: [["H9262", 0x3bc]],
  scopedNames: [{ fonts: "^AdvP", names: [["onequarter", 0x3d]] }],
  encodings: [{ prefix: "Symbol", encoding: [[0x71, 0x3b8]] }],
  suspectFonts: "^MTSY",
};
try {
  let rejected = false;
  try {
    addon.configureGlyphs({ ...rules, suspectFonts: "(" });
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("accepted an invalid suspectFonts pattern");
  addon.configureGlyphs(rules);
  console.log("OK: configureGlyphs validates and accepts rules");
} catch (e) {
  console.error(`FAIL: configureGlyphs() → ${e.message}`);
  process.exit(1);
}

// Test 1: getPageCount
const pdfPath = resolve(__dirname, "..", "test", "sample.pdf").replace(/\\/g, "/");
if (!existsSync(pdfPath)) {
  console.error(`FAIL: test PDF not found at ${pdfPath}`);
  process.exit(1);
}

try {
  const count = addon.getPageCount(pdfPath);
  console.log(`OK: getPageCount("sample.pdf") → ${count} pages`);
  if (count === 0) {
    console.error("FAIL: getPageCount returned 0");
    process.exit(1);
  }
} catch (e) {
  console.error(`FAIL: getPageCount() → ${e.message}`);
  process.exit(1);
}

// Test 3: extractPage (render page 0)
try {
  const page = addon.extractPage(pdfPath, 0, 1.0);
  console.log(
    `OK: extractPage(0) → ${page.width}x${page.height}, ${page.textLines.length} textLines, ${page.blocks.length} blocks`,
  );
  if (!page.rgbBuffer || page.width === 0 || page.height === 0) {
    console.error("FAIL: extractPage returned empty data");
    process.exit(1);
  }
  if (page.textLines.length === 0) {
    console.error("FAIL: extractPage returned 0 textLines");
    process.exit(1);
  }
  if (!Array.isArray(page.links)) throw new Error("Missing page.links");
  if (!Number.isInteger(page.remappedGlyphs) || !Array.isArray(page.suspectGlyphs)) {
    throw new Error("Missing glyph repair fields");
  }
  for (const line of [...page.textLines, ...page.blocks.flatMap((block) => block.lines)]) {
    if (!Array.isArray(line.chars) || line.chars.map((char) => char.text).join("") !== line.text) {
      throw new Error("Character text does not reconstruct its line");
    }
    if (!Number.isFinite(line.direction?.x) || !Number.isFinite(line.direction?.y)) {
      throw new Error("Missing finite line direction");
    }
    for (const char of line.chars) {
      if (![char.x, char.y, char.w, char.h, char.originX, char.originY, char.size].every(Number.isFinite)) {
        throw new Error("Invalid character geometry");
      }
    }
  }
  console.log("OK: character geometry, directions, links and glyph repair contract");
} catch (e) {
  console.error(`FAIL: extractPage() → ${e.message}`);
  process.exit(1);
}

// Non-ASCII paths, such as a Chinese user name in the per-user install directory: on Windows a
// narrow file API reads its path in the system code page and cannot open them.
const unicodeDir = mkdtempSync(join(tmpdir(), "docext-路径-"));
try {
  const pdfCopy = join(unicodeDir, "样例.pdf");
  copyFileSync(pdfPath, pdfCopy);
  if (addon.getPageCount(pdfCopy) === 0) throw new Error("getPageCount returned 0");
  // The smallest ncnn network: one input layer and no weights.
  const param = join(unicodeDir, "网络.param");
  const bin = join(unicodeDir, "网络.bin");
  writeFileSync(param, "7767517\n1 1\nInput in0 0 1 in0\n");
  writeFileSync(bin, "");
  addon.initTatr(param, bin, false);
  if (process.platform === "win32") {
    const ortLib = join(dirname(require.resolve("onnxruntime-node/package.json")), "bin", "napi-v6", "win32", process.arch);
    for (const name of readdirSync(ortLib).filter((file) => file.endsWith(".dll"))) {
      copyFileSync(join(ortLib, name), join(unicodeDir, name));
    }
    // The model is missing on purpose: an error from loading it means the library itself loaded.
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--load-ort", addonPath, unicodeDir], {
      encoding: "utf8",
    });
    const message = child.stdout.trim();
    if (!message.startsWith("ORT init failed")) {
      // A native crash leaves both streams empty; its exit code (e.g. 0xC06D007E) says why.
      const exit = child.status == null ? `signal ${child.signal}` : `exit 0x${(child.status >>> 0).toString(16)}`;
      throw new Error(`ORT library (${exit}): ${message || child.stderr}`);
    }
  }
  console.log("OK: PDF, ncnn network and (Windows) ORT library open from a non-ASCII path");
} catch (e) {
  console.error(`FAIL: non-ASCII path → ${e.message}`);
  process.exit(1);
}

addon.dispose();
rmSync(unicodeDir, { recursive: true });
console.log("\n=== All smoke tests passed ===");
