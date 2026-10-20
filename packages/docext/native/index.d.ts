/**
 * CiteMine native addon — PPV3 (ORT+DML) + TATR (NCNN+Vulkan) + MuPDF + image ops.
 * All image APIs use raw RGB buffers (no PNG round-trip).
 */

export interface NativeDetection {
  label: string;
  labelId: number;
  score: number;
  box: [number, number, number, number];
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
  font?: { name: string; family: string; size: number; weight: string; style: string };
}

export interface NativeBlockLine {
  text: string;
  bbox: { x1: number; y1: number; x2: number; y2: number };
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
}

export function initLayout(modelPath: string, ortDllPath: string, useGpu?: boolean): void;
export function initTatr(paramPath: string, binPath: string, useVulkan: boolean): void;

/** Run PPV3 layout detection on raw RGB pixels. */
export function detectLayout(rgbBuffer: Buffer, width: number, height: number, threshold: number): Promise<NativeDetection[]>;

/** Run TATR on a table region. Crops from raw RGB page internally. */
export function detectTableFromPage(
  rgbBuffer: Buffer, pageW: number, pageH: number,
  x1: number, y1: number, x2: number, y2: number,
): Promise<TableStructureResult>;

/** Crop from raw RGB and save as PNG file. Sync. */
export function cropAndSavePng(
  rgbBuffer: Buffer, pageW: number, pageH: number,
  x1: number, y1: number, x2: number, y2: number,
  filePath: string,
): boolean;

/** Crop + rotate from raw RGB. Returns raw RGB. Sync.
 * @param rotateCW 0 or 90 degrees clockwise. */
export function cropRotateRgb(
  rgbBuffer: Buffer, pageW: number, pageH: number,
  x1: number, y1: number, x2: number, y2: number,
  rotateCW: number,
): DecodedImage;

export function getPageCount(pdfPath: string): number;

/** Render page + extract text. Returns raw RGB (no PNG). Sync. */
export function extractPage(pdfPath: string, pageNum: number, zoom: number): NativePageData;

/** Extract embedded images from a PDF page. Saves as JPEG. Sync.
 * @param minDim Minimum width/height to include (filters logos/icons)
 * @param jpegQuality JPEG quality 1-100 (default 85) */
export function extractImages(
  pdfPath: string, pageNum: number, outDir: string, prefix: string,
  minDim: number, jpegQuality?: number,
): Array<{ filePath: string; width: number; height: number; bbox: NativeBBox }>;

export function dispose(): void;
export function getGpuInfo(): GpuInfo;
