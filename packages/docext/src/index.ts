import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { loadAddon, resolveCrashHandlerPath, resolveOrtLibraryPath } from "./loader.js";
import type {
  NativeAddon,
  NativeDetection,
  NativeBBox,
  TableStructureResult,
  DecodedImage,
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
  ExecutionProvider,
  TensorType,
  NativeTensor,
  SessionInfo,
} from "./types.js";
import { FONT_ENCODINGS, GLYPH_NAMES, SCOPED_GLYPH_NAMES, SUSPECT_FONTS } from "./glyph-encodings.js";
import { GLYPH_MAP } from "./glyph-map.js";

export type {
  NativeDetection,
  NativeBBox,
  TableStructureResult,
  DecodedImage,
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
  ExecutionProvider,
  TensorType,
  NativeTensor,
  SessionInfo,
};

let addon: NativeAddon | null = null;
let initPromise: Promise<void> | null = null;
export const NATIVE_API_VERSION = 6;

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

/**
 * The addon with ONNX Runtime loaded for this thread; every thread that runs a model calls this (once
 * per thread). Cleared wherever the addon's dispose() unregisters the thread.
 */
let runtimeAddon: NativeAddon | null = null;
function withRuntime(): NativeAddon {
  if (runtimeAddon != null) return runtimeAddon;
  const loaded = addon ?? crashAddon ?? loadAddon();
  if (typeof loaded.getApiVersion !== "function" || loaded.getApiVersion() !== NATIVE_API_VERSION) {
    throw new Error(
      `@citemine/docext requires native API v${NATIVE_API_VERSION}. Rebuild or install matching platform binaries.`,
    );
  }
  loaded.initOnnxRuntime(resolveOrtLibraryPath());
  runtimeAddon = loaded;
  return loaded;
}

export async function init(options: InitOptions): Promise<void> {
  if (initPromise != null) return initPromise;

  const p = (async () => {
    const loaded = withRuntime();
    const { modelDir, forceCpu = false, cacheDir } = options;

    try {
      loaded.initLayout(join(modelDir, "pp_doclayoutv3.onnx"), !forceCpu, cacheDir?.layout);
      loaded.initTatr(join(modelDir, "tatr_structure.onnx"), !forceCpu, cacheDir?.table);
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
      } finally {
        // dispose() unregistered this thread from ONNX Runtime: a retry loads it again.
        runtimeAddon = null;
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

/** Release this thread's models, sessions and (when no other thread uses it) ONNX Runtime. */
export function dispose(): void {
  const loaded = addon ?? runtimeAddon;
  if (loaded != null) {
    loaded.dispose();
    addon = null;
    runtimeAddon = null;
    initPromise = null;
  }
}

// ── ONNX sessions the host owns (sentence classifier and the like) ──

/**
 * Open an ONNX model on this thread. Needs no init(); ONNX Runtime is loaded on first use. Close it
 * with releaseSession; a session left open is released when the thread ends.
 */
export function createSession(
  modelPath: string,
  options: { provider: ExecutionProvider; threads: number; freeDimensions?: Record<string, number> },
): SessionInfo {
  return withRuntime().createSession(modelPath, options);
}

/** Run a session with named inputs; resolves with the named outputs. Runs off the calling thread. */
export function runSession(
  id: number,
  inputs: Record<string, NativeTensor>,
  outputNames: string[],
): Promise<Record<string, NativeTensor>> {
  return withRuntime().runSession(id, inputs, outputNames);
}

export function releaseSession(id: number): void {
  withRuntime().releaseSession(id);
}

// ── Native crash reporting (sentry-native, native backend) ──

let crashAddon: NativeAddon | null = null;

/**
 * Start native crash reporting for this process: on a native crash anywhere in it, sentry-crash walks
 * the stacks and uploads the event to `options.dsn` right then (no minidump). Needs no models and no
 * init(); once per process, later calls only give consent again. False when this runtime has no crash
 * reporting (before 0.5.1) or sentry-crash could not start; sentry-native writes the reason to stderr.
 */
export function startCrashReporting(options: Omit<CrashReportingOptions, "handlerPath">): boolean {
  crashAddon ??= addon ?? loadAddon();
  if (crashAddon.initCrashReporting == null) return false;
  return crashAddon.initCrashReporting({ ...options, handlerPath: resolveCrashHandlerPath() });
}

/** Uploads on or off; sentry-crash keeps running. A no-op before startCrashReporting. */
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
 * The CPU features, the GPUs ONNX Runtime sees and the backends the layout and table models run on,
 * for diagnostics. Needs no init(); before it the backends are null and, before ONNX Runtime is
 * loaded, the GPU list is empty.
 */
export function getSystemInfo(): NativeSystemInfo {
  const loaded = addon ?? (crashAddon ??= loadAddon());
  return loaded.getSystemInfo();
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

// ── Table structure (TATR on ONNX Runtime, async) ──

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
