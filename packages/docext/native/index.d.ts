/**
 * CiteMine native addon — ONNX Runtime (PP-DocLayoutV3, TATR, glyph classifier, host sessions) + MuPDF + image ops.
 * All image APIs use raw RGB buffers (no PNG round-trip).
 */

import type {
  NativeDetection,
  NativeBBox,
  TableStructureResult,
  DecodedImage,
  ExecutionProvider,
  NativeTensor,
  SessionInfo,
  NativeSystemInfo,
} from "../dist/types.js";
export type {
  NativeDetection,
  NativeBBox,
  TableStructureResult,
  DecodedImage,
  ExecutionProvider,
  NativeTensor,
  SessionInfo,
  NativeSystemInfo,
} from "../dist/types.js";

import type { NativePageData, GlyphInfo, GlyphRules, ReferenceGlyph } from "../dist/types.js";
export type {
  NativeTextLine,
  NativeBlockLine,
  NativeBlock,
  NativePageData,
  GlyphInfo,
  GlyphBitmap,
  GlyphRules,
  ReferenceGlyph,
} from "../dist/types.js";

export function getApiVersion(): number;

/** Open the ONNX Runtime library (shipped beside the addon) and create the process's environment. */
export function initOnnxRuntime(libraryPath: string): void;
export function createSession(
  modelPath: string,
  options: { provider: ExecutionProvider; threads: number; freeDimensions?: Record<string, number> },
): SessionInfo;
export function runSession(
  id: number,
  inputs: Record<string, NativeTensor>,
  outputNames: string[],
): Promise<Record<string, NativeTensor>>;
export function releaseSession(id: number): void;
export function initLayout(modelPath: string, useGpu: boolean, cacheDir?: string): void;
export function initTatr(modelPath: string, useGpu: boolean, cacheDir?: string): void;
export function initGlyphModel(modelPath: string, classes: string[], threshold: number, temperature: number): void;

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

/** Validate and replace the glyph repair rules extractPage applies. */
export function configureGlyphs(rules: GlyphRules): void;

/** Unique glyphs on a page with fingerprints, claimed Unicode, placements and optional coverage bitmaps. */
export function inspectGlyphs(pdfPath: string, pageNum: number, renderSize: number): GlyphInfo[];

/** Render a character from a base-14 font, "noto-math"/"noto-symbol1"/"noto-symbol2" or a font file ("path#index"). */
export function renderFontGlyph(source: string, codePoint: number, size: number): ReferenceGlyph | null;

/** Outline fingerprint per code point of a reference font ("path#index" for collections). */
export function fontFingerprints(source: string, codePoints: number[]): string[];

export function dispose(): void;
export function initCrashReporting(options: {
  dsn: string;
  databasePath: string;
  handlerPath: string;
  release: string;
  environment?: string;
  userId?: string;
  tags?: Record<string, string>;
}): boolean;
export function setCrashConsent(enabled: boolean): void;
export function setCrashTags(tags: Record<string, string>): void;
export function scrubEnvironmentValues(names: string[]): number;
export function getSystemInfo(): NativeSystemInfo;
