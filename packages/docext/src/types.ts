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

export interface GpuInfo {
  vulkanGpuCount: number;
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
}

export interface InitOptions {
  modelDir: string;
  forceCpu?: boolean;
}

export interface NativeAddon {
  getApiVersion(): number;
  initLayout(modelPath: string, ortDllPath: string, useGpu?: boolean): void;
  initTatr(paramPath: string, binPath: string, useVulkan: boolean): void;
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
  setGlyphMap(fingerprints: string[], texts: string[]): void;
  setGlyphNames(names: string[], codePoints: number[]): void;
  setFontEncodings(prefixes: string[], codes: number[], targets: number[]): void;
  setSuspectFonts(pattern: string): void;
  setScopedGlyphNames(patterns: string[], names: string[], codePoints: number[]): void;
  inspectGlyphs(pdfPath: string, pageNum: number, renderSize: number): GlyphInfo[];
  renderFontGlyph(source: string, codePoint: number, size: number): ReferenceGlyph | null;
  fontFingerprints(source: string, codePoints: number[]): string[];
  dispose(): void;
  getGpuInfo(): GpuInfo;
}
