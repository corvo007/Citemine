import { join } from "node:path";
import { loadAddon, resolveOrtDllPath } from "./loader.js";
import type {
  NativeAddon,
  NativeDetection,
  NativeBBox,
  TableStructureResult,
  DecodedImage,
  GpuInfo,
  NativePageData,
  NativeTextLine,
  NativeBlock,
  NativeBlockLine,
  InitOptions,
  GlyphInfo,
  GlyphBitmap,
  ReferenceGlyph,
} from "./types.js";
import { FONT_ENCODINGS, GLYPH_NAMES, SCOPED_GLYPH_NAMES, SUSPECT_FONTS } from "./glyph-encodings.js";
import { GLYPH_MAP } from "./glyph-map.js";

export type {
  NativeDetection,
  NativeBBox,
  TableStructureResult,
  DecodedImage,
  GpuInfo,
  NativePageData,
  NativeTextLine,
  NativeBlock,
  NativeBlockLine,
  InitOptions,
  GlyphInfo,
  GlyphBitmap,
  ReferenceGlyph,
};

let addon: NativeAddon | null = null;
let initPromise: Promise<void> | null = null;
export const NATIVE_API_VERSION = 3;

function ensureInit(): NativeAddon {
  if (addon == null) throw new Error("@citemine/docext not initialized. Call init() first.");
  return addon;
}

export async function init(options: InitOptions): Promise<void> {
  if (initPromise != null) return initPromise;

  const p = (async () => {
    const loaded = loadAddon();
    if (typeof loaded.getApiVersion !== "function" || loaded.getApiVersion() !== NATIVE_API_VERSION) {
      throw new Error(
        `@citemine/docext requires native API v${NATIVE_API_VERSION}. Rebuild or install matching platform binaries.`,
      );
    }

    const { modelDir, forceCpu = false } = options;
    const useVulkan = !forceCpu && loaded.getGpuInfo().vulkanGpuCount > 0;

    // TATR before PPV3 — TATR triggers Vulkan instance creation in NCNN
    try {
      loaded.initTatr(
        join(modelDir, "tatr-structure", "model_merged.ncnn.param"),
        join(modelDir, "tatr-structure", "model_merged.ncnn.bin"),
        useVulkan,
      );

      loaded.initLayout(join(modelDir, "pp_doclayoutv3.onnx"), resolveOrtDllPath(), !forceCpu);
      loaded.setGlyphMap(
        GLYPH_MAP.map((entry) => entry.fingerprint),
        GLYPH_MAP.map((entry) => ("text" in entry ? entry.text : String.fromCodePoint(entry.codePoint))),
      );
      loaded.setGlyphNames(
        GLYPH_NAMES.map(([name]) => name),
        GLYPH_NAMES.map(([, codePoint]) => codePoint),
      );
      const rows = FONT_ENCODINGS.flatMap(({ prefix, encoding }) =>
        encoding.map(([code, codePoint]) => [prefix, code, codePoint] as const),
      );
      loaded.setFontEncodings(
        rows.map(([prefix]) => prefix),
        rows.map(([, claimed]) => claimed),
        rows.map(([, , codePoint]) => codePoint),
      );
      const scoped = SCOPED_GLYPH_NAMES.flatMap(({ fonts, names }) =>
        names.map(([name, codePoint]) => [fonts, name, codePoint] as const),
      );
      loaded.setScopedGlyphNames(
        scoped.map(([fonts]) => fonts),
        scoped.map(([, name]) => name),
        scoped.map(([, , codePoint]) => codePoint),
      );
      loaded.setSuspectFonts(SUSPECT_FONTS);
      addon = loaded;
    } catch (error) {
      try {
        loaded.dispose();
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], "Native initialization and cleanup failed");
      }
      throw error;
    }
  })();

  initPromise = p;
  p.catch(() => {
    addon = null;
    initPromise = null;
  });
  return p;
}

export function dispose(): void {
  if (addon != null) {
    addon.dispose();
    addon = null;
    initPromise = null;
  }
}

export function getGpuInfo(): GpuInfo {
  return ensureInit().getGpuInfo();
}

// ── PDF operations (MuPDF, sync) ──

export function getPageCount(pdfPath: string): number {
  return ensureInit().getPageCount(pdfPath);
}

export function extractPage(pdfPath: string, pageNum: number, zoom: number): NativePageData {
  return ensureInit().extractPage(pdfPath, pageNum, zoom);
}

/** Unique glyphs on a page with outline fingerprints, for auditing and extending the glyph map. */
export function inspectGlyphs(pdfPath: string, pageNum: number, renderSize: number): GlyphInfo[] {
  return ensureInit().inspectGlyphs(pdfPath, pageNum, renderSize);
}

/**
 * Render a reference character from a built-in font or a font file ("path#index" for collections);
 * null when the font lacks it.
 */
export function renderFontGlyph(source: string, codePoint: number, size: number): ReferenceGlyph | null {
  return ensureInit().renderFontGlyph(source, codePoint, size);
}

/** Outline fingerprint per code point of a reference font; "" where the font lacks the character. */
export function fontFingerprints(source: string, codePoints: number[]): string[] {
  return ensureInit().fontFingerprints(source, codePoints);
}

export function extractImages(
  pdfPath: string,
  pageNum: number,
  outDir: string,
  prefix: string,
  minDim: number,
  jpegQuality?: number,
): Array<{ filePath: string; width: number; height: number; bbox: NativeBBox }> {
  return ensureInit().extractImages(pdfPath, pageNum, outDir, prefix, minDim, jpegQuality);
}

// ── Layout detection (PPV3 ORT+DML, async) ──

export async function detectLayout(
  rgbBuffer: Buffer,
  width: number,
  height: number,
  threshold: number,
): Promise<NativeDetection[]> {
  return ensureInit().detectLayout(rgbBuffer, width, height, threshold);
}

// ── Table structure (TATR NCNN+Vulkan, async) ──

export async function detectTableFromPage(
  rgbBuffer: Buffer,
  pageW: number,
  pageH: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): Promise<TableStructureResult> {
  return ensureInit().detectTableFromPage(rgbBuffer, pageW, pageH, x1, y1, x2, y2);
}

// ── Image operations (STB, sync) ──

export function cropAndSavePng(
  rgbBuffer: Buffer,
  pageW: number,
  pageH: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  filePath: string,
): boolean {
  return ensureInit().cropAndSavePng(rgbBuffer, pageW, pageH, x1, y1, x2, y2, filePath);
}

export function cropRotateRgb(
  rgbBuffer: Buffer,
  pageW: number,
  pageH: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rotateCW: number,
): DecodedImage {
  return ensureInit().cropRotateRgb(rgbBuffer, pageW, pageH, x1, y1, x2, y2, rotateCW);
}
