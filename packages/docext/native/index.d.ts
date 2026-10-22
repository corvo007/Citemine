/**
 * CiteMine native addon — PPV3 (ORT+DML) + TATR (NCNN+Vulkan) + MuPDF + image ops.
 * All image APIs use raw RGB buffers (no PNG round-trip).
 */

import type { NativeDetection, NativeBBox, TableStructureResult, DecodedImage, GpuInfo } from "../dist/types.js";
export type { NativeDetection, NativeBBox, TableStructureResult, DecodedImage, GpuInfo } from "../dist/types.js";

import type { NativePageData, GlyphInfo, ReferenceGlyph } from "../dist/types.js";
export type {
  NativeTextLine,
  NativeBlockLine,
  NativeBlock,
  NativePageData,
  GlyphInfo,
  GlyphBitmap,
  ReferenceGlyph,
} from "../dist/types.js";

export function getApiVersion(): number;

export function initLayout(modelPath: string, ortDllPath: string, useGpu?: boolean): void;
export function initTatr(paramPath: string, binPath: string, useVulkan: boolean): void;

/** Run PPV3 layout detection on raw RGB pixels. */
export function detectLayout(
  rgbBuffer: Buffer,
  width: number,
  height: number,
  threshold: number,
): Promise<NativeDetection[]>;

/** Run TATR on a table region. Crops from raw RGB page internally. */
export function detectTableFromPage(
  rgbBuffer: Buffer,
  pageW: number,
  pageH: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): Promise<TableStructureResult>;

/** Crop from raw RGB and save as PNG file. Sync. */
export function cropAndSavePng(
  rgbBuffer: Buffer,
  pageW: number,
  pageH: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  filePath: string,
): boolean;

/** Crop + rotate from raw RGB. Returns raw RGB. Sync.
 * @param rotateCW 0 or 90 degrees clockwise. */
export function cropRotateRgb(
  rgbBuffer: Buffer,
  pageW: number,
  pageH: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rotateCW: number,
): DecodedImage;

export function getPageCount(pdfPath: string): number;

/** Render page + extract text. Returns raw RGB (no PNG). Sync. */
export function extractPage(pdfPath: string, pageNum: number, zoom: number): NativePageData;

/** Extract embedded images from a PDF page. Saves as JPEG. Sync.
 * @param minDim Minimum width/height to include (filters logos/icons)
 * @param jpegQuality JPEG quality 1-100 (default 85) */
export function extractImages(
  pdfPath: string,
  pageNum: number,
  outDir: string,
  prefix: string,
  minDim: number,
  jpegQuality?: number,
): Array<{ filePath: string; width: number; height: number; bbox: NativeBBox }>;

/** Replace the outline fingerprint → replacement text table applied by extractPage (several characters for a ligature). */
export function setGlyphMap(fingerprints: string[], texts: string[]): void;

/** Replace the glyph name → code point table (TeX size variants resolve through their base name). */
export function setGlyphNames(names: string[], codePoints: number[]): void;

/** Replace family encodings: in fonts whose name starts with prefixes[i], character code codes[i] shows targets[i]. */
export function setFontEncodings(prefixes: string[], codes: number[], targets: number[]): void;

/** Font name pattern (after the subset tag) whose unknown glyphs are reported in suspectGlyphs; "" turns it off. */
export function setSuspectFonts(pattern: string): void;

/** Replace font-scoped glyph names: in fonts matching patterns[i], a glyph named names[i] shows codePoints[i]. */
export function setScopedGlyphNames(patterns: string[], names: string[], codePoints: number[]): void;

/** Unique glyphs on a page with fingerprints, claimed Unicode and optional coverage bitmaps. */
export function inspectGlyphs(pdfPath: string, pageNum: number, renderSize: number): GlyphInfo[];

/** Render a character from a base-14 font, "noto-math"/"noto-symbol1"/"noto-symbol2" or a font file ("path#index"). */
export function renderFontGlyph(source: string, codePoint: number, size: number): ReferenceGlyph | null;

/** Outline fingerprint per code point of a reference font ("path#index" for collections). */
export function fontFingerprints(source: string, codePoints: number[]): string[];

export function dispose(): void;
export function getGpuInfo(): GpuInfo;
