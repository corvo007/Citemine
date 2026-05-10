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

export interface InitOptions {
  modelDir: string;
  forceCpu?: boolean;
}

export interface NativeAddon {
  initLayout(modelPath: string, ortDllPath: string, useGpu?: boolean): void;
  initTatr(paramPath: string, binPath: string, useVulkan: boolean): void;
  detectLayout(rgbBuffer: Buffer, width: number, height: number, threshold: number): Promise<NativeDetection[]>;
  detectTableFromPage(
    rgbBuffer: Buffer, pageW: number, pageH: number,
    x1: number, y1: number, x2: number, y2: number,
  ): Promise<TableStructureResult>;
  cropAndSavePng(
    rgbBuffer: Buffer, pageW: number, pageH: number,
    x1: number, y1: number, x2: number, y2: number,
    filePath: string,
  ): boolean;
  cropRotateRgb(
    rgbBuffer: Buffer, pageW: number, pageH: number,
    x1: number, y1: number, x2: number, y2: number,
    rotateCW: number,
  ): DecodedImage;
  getPageCount(pdfPath: string): number;
  extractPage(pdfPath: string, pageNum: number, zoom: number): NativePageData;
  extractImages(
    pdfPath: string, pageNum: number, outDir: string, prefix: string,
    minDim: number, jpegQuality?: number,
  ): Array<{ filePath: string; width: number; height: number; bbox: NativeBBox }>;
  dispose(): void;
  getGpuInfo(): GpuInfo;
}
