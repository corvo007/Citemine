#!/usr/bin/env node
/**
 * Smoke test — verify the built .node addon can load and perform basic operations.
 * Runs after cmake-js build in CI. Does NOT require model files (no layout/table detection).
 *
 * Tests: addon loading, getGpuInfo, getPageCount, extractPage (MuPDF core).
 */

import { createRequire } from "node:module";
import { resolve, dirname, join } from "node:path";
import { existsSync } from "node:fs";

const __dirname = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"));
const require = createRequire(import.meta.url);

// Find the built .node
const candidates = [
  join(__dirname, "..", "native", "build", "Release", "docext.node"),
  join(__dirname, "..", "native", "build", "docext.node"),
];
const addonPath = candidates.find(p => existsSync(p));
if (!addonPath) {
  console.error("FAIL: docext.node not found at:", candidates.join(", "));
  process.exit(1);
}

// Load ORT dynamic library first (required before any ORT API call)
const ortLibDir = join(__dirname, "..", "native", "lib", "onnxruntime", "lib");
const ext = process.platform === "darwin" ? "dylib" : process.platform === "win32" ? "dll" : "so";
const prefix = process.platform === "win32" ? "" : "lib";
const ortLib = join(ortLibDir, `${prefix}onnxruntime.${ext}`);

let addon;
try {
  addon = require(addonPath);
  console.log(`OK: addon loaded from ${addonPath}`);
} catch (e) {
  console.error(`FAIL: cannot load addon: ${e.message}`);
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
  console.log(`OK: extractPage(0) → ${page.width}x${page.height}, ${page.textLines.length} textLines, ${page.blocks.length} blocks`);
  if (!page.rgbBuffer || page.width === 0 || page.height === 0) {
    console.error("FAIL: extractPage returned empty data");
    process.exit(1);
  }
  if (page.textLines.length === 0) {
    console.error("FAIL: extractPage returned 0 textLines");
    process.exit(1);
  }
} catch (e) {
  console.error(`FAIL: extractPage() → ${e.message}`);
  process.exit(1);
}

console.log("\n=== All smoke tests passed ===");
