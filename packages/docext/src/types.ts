export interface NativeDetection {
  label: string;
  labelId: number;
  score: number;
  box: [number, number, number, number];
  readOrder?: number;
}

export interface NativeBBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface TableStructureResult {
  rows: NativeBBox[];
  cols: NativeBBox[];
  headers: NativeBBox[];
  projectedRowHeaders: NativeBBox[];
  spanningCells: NativeBBox[];
}

export interface DecodedImage {
  rgbBuffer: Buffer;
  width: number;
  height: number;
}

/** ONNX Runtime execution providers a session can ask for. */
export type ExecutionProvider = "cpu" | "coreml" | "dml" | "webgpu";

export type TensorType = "float32" | "int32" | "int64";

/** A tensor crossing the addon boundary: row-major data and its dimensions. */
export type NativeTensor =
  | { type: "float32"; data: Float32Array; dims: number[] }
  | { type: "int32"; data: Int32Array; dims: number[] }
  | { type: "int64"; data: BigInt64Array; dims: number[] };

export interface SessionInfo {
  id: number;
  inputNames: string[];
  outputNames: string[];
}

export interface NativeTextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  chars: Array<{
    text: string;
    x: number;
    y: number;
    w: number;
    h: number;
    originX: number;
    originY: number;
    size: number;
  }>;
  direction: { x: number; y: number };
  writingMode: number;
  font?: { name: string; family: string; size: number; weight: string; style: string };
}

export interface NativeBlockLine {
  text: string;
  bbox: { x1: number; y1: number; x2: number; y2: number };
  chars: NativeTextLine["chars"];
  direction: NativeTextLine["direction"];
  writingMode: number;
  font?: { name: string; family: string; size: number; weight: string; style: string };
}

export interface NativeBlock {
  bbox: { x1: number; y1: number; x2: number; y2: number };
  lines: NativeBlockLine[];
}

export interface NativePageData {
  rgbBuffer: Buffer;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
  textLines: NativeTextLine[];
  blocks: NativeBlock[];
  links: Array<{ bbox: NativeBBox; uri: string }>;
  /** Characters corrected by the glyph map on this page. */
  remappedGlyphs: number;
  /** Boxes (PDF coordinates) of characters from symbol fonts no table knows: "5" may stand for "=". */
  suspectGlyphs: NativeBBox[];
}

/** 8-bit coverage, row-major, `width * height` bytes; left/top place it relative to the glyph origin (y down). */
export interface GlyphBitmap {
  width: number;
  height: number;
  left: number;
  top: number;
  data: Buffer;
}

/** A reference font's glyph: its bitmap, outline fingerprint and what its glyph name says. */
export interface ReferenceGlyph extends GlyphBitmap {
  fingerprint: string;
  glyphName: string;
  /** Unicode for the glyph name by the Adobe Glyph List, or 0. */
  nameUnicode: number;
}

export interface GlyphInfo {
  fontName: string;
  gid: number;
  glyphName: string;
  /** Unicode the PDF claims for the glyph; -1 none, -2 inconsistent across uses. */
  unicode: number;
  /** Raw character code (CID for CJK fonts). */
  code: number;
  /** The glyph stands for several characters (a ligature such as "fi"). */
  ligature: boolean;
  count: number;
  /** Outline fingerprint; empty for glyphs without an outline (Type 3, bitmap fonts). */
  fingerprint: string;
  /** Code point from the glyph map (by fingerprint, else by glyph name), or -1. */
  mapped: number;
  bitmap: GlyphBitmap | null;
  /** Where the glyph is drawn: page-space origins as extractPage's characters report them, with the claim there. */
  placements: Array<{ x: number; y: number; unicode: number }>;
}

/** Glyph repair rules applied by extractPage, consulted in this order (see glyph-encodings.ts). */
export interface GlyphRules {
  /** Verified outline fingerprint → the text the glyph shows (several characters for a ligature). */
  fingerprints: ReadonlyArray<readonly [fingerprint: string, text: string]>;
  /** Glyph names that identify a symbol in any font. */
  names: ReadonlyArray<readonly [glyphName: string, codePoint: number]>;
  /** Glyph names that identify a code point or a ligature's letters only in fonts matching `fonts` (name after the subset tag). */
  scopedNames: ReadonlyArray<{
    fonts: string;
    names: ReadonlyArray<readonly [glyphName: string, shown: number | string]>;
  }>;
  /** Fixed encodings of font families whose name starts with `prefix`: character code → code point. */
  encodings: ReadonlyArray<{ prefix: string; encoding: ReadonlyArray<readonly [code: number, codePoint: number]> }>;
  /** Fonts (name pattern) whose unrecognized glyphs are reported in suspectGlyphs; "" turns it off. */
  suspectFonts: string;
}

export interface InitOptions {
  modelDir: string;
  forceCpu?: boolean;
  /**
   * Where each model's compiled form is kept between processes (CoreML; about 7 s of the layout
   * model's load). Name each after its model file's content: the runtime reuses whatever is there.
   */
  cacheDir?: { layout: string; table: string };
}

export interface NativeAddon {
  getApiVersion(): number;
  initOnnxRuntime(libraryPath: string): void;
  createSession(
    modelPath: string,
    options: { provider: ExecutionProvider; threads: number; freeDimensions?: Record<string, number> },
  ): SessionInfo;
  runSession(
    id: number,
    inputs: Record<string, NativeTensor>,
    outputNames: string[],
  ): Promise<Record<string, NativeTensor>>;
  releaseSession(id: number): void;
  initLayout(modelPath: string, useGpu: boolean, cacheDir?: string): void;
  initTatr(modelPath: string, useGpu: boolean, cacheDir?: string): void;
  initGlyphModel(modelPath: string, classes: string[], threshold: number, temperature: number): void;
  detectLayout(rgbBuffer: Buffer, width: number, height: number, threshold: number): Promise<NativeDetection[]>;
  detectTableFromPage(
    rgbBuffer: Buffer,
    pageW: number,
    pageH: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): Promise<TableStructureResult>;
  cropAndSavePng(
    rgbBuffer: Buffer,
    pageW: number,
    pageH: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    filePath: string,
  ): boolean;
  cropRotateRgb(
    rgbBuffer: Buffer,
    pageW: number,
    pageH: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    rotateCW: number,
  ): DecodedImage;
  getPageCount(pdfPath: string): number;
  extractPage(pdfPath: string, pageNum: number, zoom: number): NativePageData;
  extractImages(
    pdfPath: string,
    pageNum: number,
    outDir: string,
    prefix: string,
    minDim: number,
    jpegQuality?: number,
  ): Array<{ filePath: string; width: number; height: number; bbox: NativeBBox }>;
  configureGlyphs(rules: GlyphRules): void;
  inspectGlyphs(pdfPath: string, pageNum: number, renderSize: number): GlyphInfo[];
  renderFontGlyph(source: string, codePoint: number, size: number): ReferenceGlyph | null;
  fontFingerprints(source: string, codePoints: number[]): string[];
  dispose(): void;
  getSystemInfo(): NativeSystemInfo;
  /** Absent in runtimes before 0.5.1. */
  initCrashReporting?(options: CrashReportingOptions): boolean;
  setCrashConsent?(enabled: boolean): void;
  setCrashTags?(tags: Record<string, string>): void;
  scrubEnvironmentValues?(names: string[]): number;
}

/** What the addon sees of this machine and what it runs on (getSystemInfo). */
export interface NativeSystemInfo {
  /** CPU features this process can use: x86 (avx, fma, f16c, avx2, avxVnni, avx512, avx512Vnni) or ARM ones. */
  cpu: { count: number } & Record<string, number | boolean>;
  /** GPUs and NPUs ONNX Runtime sees; empty before it is loaded. */
  gpus: Array<{ name: string; vendor: string; vendorId: number; deviceId: number; type: "gpu" | "npu" }>;
  /** "CoreML", "DML" or "CPU" once the layout model is loaded. */
  layoutBackend: string | null;
  /** Why the GPU provider was refused, when the layout model fell back to the CPU. */
  layoutFallbackReason: string | null;
  /** "CoreML", "DML" or "CPU" once the table model is loaded. */
  tableBackend: string | null;
  tableFallbackReason: string | null;
  ortVersion: string | null;
}

/** Native crash reporting (sentry-native, native backend): where crash reports go and what they carry. */
export interface CrashReportingOptions {
  dsn: string;
  /** sentry-native's database: consent, the run's scope and breadcrumbs, the stacks of a crash. */
  databasePath: string;
  /** sentry-crash(.exe); resolveCrashHandlerPath() finds the one shipped beside the addon. */
  handlerPath: string;
  release: string;
  environment?: string;
  userId?: string;
  tags?: Record<string, string>;
}
