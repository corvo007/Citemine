/**
 * Native addon lifecycle manager — PPV3 (ORT+DML) + TATR (NCNN+Vulkan) + MuPDF + image ops.
 * All image APIs use raw RGB buffers (no PNG round-trip).
 * Singleton. Init once, reuse across pages. Dispose on shutdown.
 */

import type {
  NativeDetection,
  NativeBBox,
  TableStructureResult,
  DecodedImage,
  GpuInfo,
  NativePageData,
  NativeTextLine,
  NativeBlock,
  NativeBlockLine,
} from "../../../native/index";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { log } from "@/Lib/Logger";

export type {
  NativeDetection,
  NativeBBox,
  TableStructureResult,
  GpuInfo,
  NativePageData,
  NativeTextLine,
  NativeBlock,
  NativeBlockLine,
  DecodedImage,
};

interface NativeAddon {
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
  dispose(): void;
  getGpuInfo(): GpuInfo;
}

let addon: NativeAddon | null = null;
let initPromise: Promise<void> | null = null;

function resolveModelDir(): string {
  if (process.env["CITEMINE_MODELS_DIR"] != null) return process.env["CITEMINE_MODELS_DIR"];
  const devPath = join(process.cwd(), "models");
  if (existsSync(devPath)) return devPath;
  const resourcePath = join(process.cwd(), "resources", "models");
  if (existsSync(resourcePath)) return resourcePath;
  return devPath;
}

function resolveAddonPath(): string {
  const candidates = [
    join(process.cwd(), "native", "build", "Release", "citemine_native.node"),
    join(process.cwd(), "native", "build", "citemine_native.node"),
    join(process.cwd(), "resources", "native", "citemine_native.node"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(`Native addon not found. Tried: ${candidates.join(", ")}`);
}

function resolveOrtDllPath(): string {
  const ext = process.platform === "darwin" ? "dylib" : process.platform === "win32" ? "dll" : "so";
  const prefix = process.platform === "win32" ? "" : "lib";
  const candidates = [
    join(process.cwd(), "native", "lib", "onnxruntime", "lib", `${prefix}onnxruntime.${ext}`),
    join(process.cwd(), "resources", "ort", `${prefix}onnxruntime.${ext}`),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(`onnxruntime.dll not found. Tried: ${candidates.join(", ")}`);
}

function loadAddon(): NativeAddon {
  const addonPath = resolveAddonPath();
  const nodeRequire = createRequire(import.meta.url);
  const mod = nodeRequire(addonPath) as NativeAddon;
  log.info({ module: "NativeAddon" }, `Loaded from ${addonPath}`);
  return mod;
}

export async function initNativeModels(): Promise<void> {
  if (initPromise != null) return initPromise;
  const p = (async () => {
    addon = loadAddon();
    const modelDir = resolveModelDir();

    const gpuInfo = addon.getGpuInfo();
    const forceCpu = process.env["CITEMINE_FORCE_CPU"] === "1";
    const useVulkan = !forceCpu && gpuInfo.vulkanGpuCount > 0;
    log.info({ module: "NativeAddon" }, `Vulkan GPUs: ${gpuInfo.vulkanGpuCount}${forceCpu ? " (forced CPU)" : ""}`);

    addon.initTatr(
      join(modelDir, "tatr-structure", "model_merged.ncnn.param"),
      join(modelDir, "tatr-structure", "model_merged.ncnn.bin"),
      useVulkan,
    );
    log.info({ module: "NativeAddon" }, `TATR loaded (Vulkan: ${useVulkan})`);

    addon.initLayout(join(modelDir, "pp_doclayoutv3.onnx"), resolveOrtDllPath(), !forceCpu);
    log.info({ module: "NativeAddon" }, `PPV3 loaded (DML: ${!forceCpu})`);
  })();
  initPromise = p;
  p.catch(() => {
    addon = null;
    initPromise = null;
  });
  return p;
}

export async function detectLayout(
  rgbBuffer: Buffer,
  width: number,
  height: number,
  threshold: number,
): Promise<NativeDetection[]> {
  if (addon == null) throw new Error("Native addon not initialized");
  return addon.detectLayout(rgbBuffer, width, height, threshold);
}

export async function detectTableFromPage(
  rgbBuffer: Buffer,
  pageW: number,
  pageH: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): Promise<TableStructureResult> {
  if (addon == null) throw new Error("Native addon not initialized");
  return addon.detectTableFromPage(rgbBuffer, pageW, pageH, x1, y1, x2, y2);
}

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
  if (addon == null) throw new Error("Native addon not initialized");
  return addon.cropAndSavePng(rgbBuffer, pageW, pageH, x1, y1, x2, y2, filePath);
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
  if (addon == null) throw new Error("Native addon not initialized");
  return addon.cropRotateRgb(rgbBuffer, pageW, pageH, x1, y1, x2, y2, rotateCW);
}

export function extractImages(
  pdfPath: string,
  pageNum: number,
  outDir: string,
  prefix: string,
  minDim: number,
  jpegQuality?: number,
): Array<{ filePath: string; width: number; height: number; bbox: NativeBBox }> {
  if (addon == null) throw new Error("Native addon not initialized");
  return addon.extractImages(pdfPath, pageNum, outDir, prefix, minDim, jpegQuality);
}

export function getPageCount(pdfPath: string): number {
  if (addon == null) throw new Error("Native addon not initialized");
  return addon.getPageCount(pdfPath);
}

export function extractPage(pdfPath: string, pageNum: number, zoom: number): NativePageData {
  if (addon == null) throw new Error("Native addon not initialized");
  return addon.extractPage(pdfPath, pageNum, zoom);
}

export function disposeNativeModels(): void {
  if (addon != null) {
    addon.dispose();
    addon = null;
    initPromise = null;
    log.info({ module: "NativeAddon" }, "Disposed");
  }
}
