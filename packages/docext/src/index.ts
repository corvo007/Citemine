import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { loadAddon, resolveCrashHandlerPath, resolveOrtDllPath } from "./loader.js";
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
  GlyphRules,
  ReferenceGlyph,
  CrashReportingOptions,
  NativeSystemInfo,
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
  GlyphRules,
  ReferenceGlyph,
  CrashReportingOptions,
  NativeSystemInfo,
};

let addon: NativeAddon | null = null;
let initPromise: Promise<void> | null = null;
export const NATIVE_API_VERSION = 5;

/** glyph_classes.json: the model's class strings, its acceptance threshold and softmax temperature. */
function parseGlyphClasses(
  value: unknown,
  path: string,
): { classes: string[]; threshold: number; temperature: number } {
  if (
    typeof value === "object" &&
    value !== null &&
    "classes" in value &&
    "threshold" in value &&
    "temperature" in value
  ) {
    const { classes, threshold, temperature } = value;
    if (
      Array.isArray(classes) &&
      classes.length > 0 &&
      classes.every((item): item is string => typeof item === "string") &&
      typeof threshold === "number" &&
      typeof temperature === "number"
    ) {
      return { classes, threshold, temperature };
    }
  }
  throw new Error(`${path} must hold { classes: string[], threshold: number, temperature: number }`);
}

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

    const { modelDir, forceCpu = false, cacheDir } = options;
    const useVulkan = !forceCpu && loaded.getGpuInfo().vulkanGpuCount > 0;

    // TATR before PPV3 — TATR triggers Vulkan instance creation in NCNN
    try {
      loaded.initTatr(
        join(modelDir, "tatr-structure", "model_merged.ncnn.param"),
        join(modelDir, "tatr-structure", "model_merged.ncnn.bin"),
        useVulkan,
      );

      loaded.initLayout(join(modelDir, "pp_doclayoutv3.onnx"), resolveOrtDllPath(), !forceCpu, cacheDir);
      loaded.configureGlyphs({
        fingerprints: GLYPH_MAP.map((entry) => [
          entry.fingerprint,
          "text" in entry ? entry.text : String.fromCodePoint(entry.codePoint),
        ]),
        names: GLYPH_NAMES,
        scopedNames: SCOPED_GLYPH_NAMES,
        encodings: FONT_ENCODINGS,
        suspectFonts: SUSPECT_FONTS,
      });

      // The classifier for glyphs no rule names is optional: without its files those glyphs stay
      // flagged, as before it existed. Files that are present but unusable fail the init.
      const glyphModelPath = join(modelDir, "glyph_cnn.onnx");
      const glyphClassesPath = join(modelDir, "glyph_classes.json");
      if (existsSync(glyphModelPath) && existsSync(glyphClassesPath)) {
        const meta = parseGlyphClasses(JSON.parse(readFileSync(glyphClassesPath, "utf-8")), glyphClassesPath);
        loaded.initGlyphModel(glyphModelPath, meta.classes, meta.threshold, meta.temperature);
      } else {
        console.warn(`@citemine/docext: no glyph classifier in ${modelDir}; unmapped glyphs stay flagged.`);
      }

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

// ── Native crash reporting (sentry-native, crashpad) ──

let crashAddon: NativeAddon | null = null;

/**
 * Install crashpad for this process: a native crash anywhere in it is written as a minidump by
 * crashpad_handler and uploaded to `options.dsn`. Needs no models and no init(); once per process,
 * later calls only give consent again. False when this runtime has no crash reporting (before 0.5.1)
 * or crashpad could not start; sentry-native writes the reason to stderr.
 */
export function startCrashReporting(options: Omit<CrashReportingOptions, "handlerPath">): boolean {
  crashAddon ??= addon ?? loadAddon();
  if (crashAddon.initCrashReporting == null) return false;
  return crashAddon.initCrashReporting({ ...options, handlerPath: resolveCrashHandlerPath() });
}

/** Uploads on or off; crashpad stays installed. A no-op before startCrashReporting. */
export function setCrashConsent(enabled: boolean): void {
  crashAddon?.setCrashConsent?.(enabled);
}

/** Tags later native crash reports carry (backends, GPU). A no-op before startCrashReporting. */
export function setCrashTags(tags: Record<string, string>): void {
  crashAddon?.setCrashTags?.(tags);
}

/**
 * Overwrite the named environment variables' values where the process received them (macOS, Linux:
 * the main thread's stack, which a minidump captures; deleting from process.env leaves those bytes).
 * Call before removing or replacing the variables. Returns how many values were zeroed; null when
 * this runtime cannot (before 0.5.1).
 */
export function scrubEnvironmentValues(names: string[]): number | null {
  crashAddon ??= addon ?? loadAddon();
  return crashAddon.scrubEnvironmentValues?.(names) ?? null;
}

/**
 * The CPU features, Vulkan devices and the backends the layout and table models run on, for
 * diagnostics; null when this runtime cannot say (before 0.5.1). Needs no init(); before it the
 * backends are null.
 */
export function getSystemInfo(): NativeSystemInfo | null {
  const loaded = addon ?? (crashAddon ??= loadAddon());
  return loaded.getSystemInfo?.() ?? null;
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
