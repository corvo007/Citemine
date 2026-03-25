/* eslint-disable @typescript-eslint/no-non-null-assertion -- TypedArray pixel loops, indices guaranteed in-range */
/**
 * Image preprocessing for ONNX model inference.
 * Uses sharp for high-performance resize + raw buffer extraction.
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";

/** Convert raw RGB HWC uint8 buffer to Float32 CHW tensor, normalized ÷255. */
function hwcToChw(rawRgb: Buffer, width: number, height: number): Float32Array {
  const channels = 3;
  const pixelCount = width * height;
  const float32 = new Float32Array(channels * pixelCount);
  for (let c = 0; c < channels; c++) {
    const channelOffset = c * pixelCount;
    for (let i = 0; i < pixelCount; i++) {
      float32[channelOffset + i] = rawRgb[i * channels + c]! / 255.0;
    }
  }
  return float32;
}

// ── Layout Heron (RT-DETR v2) ────────────────────────────────

export interface LayoutInput {
  imageTensor: ort.Tensor;
  origSizesTensor: ort.Tensor;
  origWidth: number;
  origHeight: number;
}

/**
 * Preprocess a PNG buffer for Layout Heron ONNX.
 * RT-DETR v2: resize to 640×640, ÷255 normalization only (no ImageNet mean/std).
 */
export async function preprocessForLayout(pngBuffer: Buffer): Promise<LayoutInput> {
  const meta = await sharp(pngBuffer).metadata();
  const origWidth = meta.width ?? 0;
  const origHeight = meta.height ?? 0;

  const rawBuf = await sharp(pngBuffer).resize(640, 640, { fit: "fill" }).removeAlpha().raw().toBuffer();

  const float32 = hwcToChw(rawBuf, 640, 640);
  const imageTensor = new ort.Tensor("float32", float32, [1, 3, 640, 640]);
  const origSizesTensor = new ort.Tensor("int64", BigInt64Array.from([BigInt(origHeight), BigInt(origWidth)]), [1, 2]);

  return { imageTensor, origSizesTensor, origWidth, origHeight };
}

/**
 * Preprocess multiple pages for batch Layout inference.
 * Returns a single [N, 3, 640, 640] tensor + [N, 2] orig_sizes.
 */
export async function preprocessBatchForLayout(pngBuffers: Buffer[]): Promise<{
  batchTensor: ort.Tensor;
  origSizesTensor: ort.Tensor;
  origDims: Array<{ width: number; height: number }>;
}> {
  const N = pngBuffers.length;
  const batchFloat = new Float32Array(N * 3 * 640 * 640);
  const origSizes = new BigInt64Array(N * 2);
  const origDims: Array<{ width: number; height: number }> = [];

  for (let b = 0; b < N; b++) {
    const meta = await sharp(pngBuffers[b]!).metadata();
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    origDims.push({ width: w, height: h });
    origSizes[b * 2] = BigInt(h);
    origSizes[b * 2 + 1] = BigInt(w);

    const rawBuf = await sharp(pngBuffers[b]!).resize(640, 640, { fit: "fill" }).removeAlpha().raw().toBuffer();
    const singleFloat = hwcToChw(rawBuf, 640, 640);
    batchFloat.set(singleFloat, b * 3 * 640 * 640);
  }

  return {
    batchTensor: new ort.Tensor("float32", batchFloat, [N, 3, 640, 640]),
    origSizesTensor: new ort.Tensor("int64", origSizes, [N, 2]),
    origDims,
  };
}

// ── TableFormer ──────────────────────────────────────────────

export interface BBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

// ── OpenCV-compatible bilinear resize ────────────────────────

/** TableFormer normalization constants (from tm_config.json) */
const TF_MEAN = [0.94247851, 0.94254675, 0.94292611] as const;
const TF_STD = [0.17910956, 0.17940403, 0.17931663] as const;

/**
 * Bilinear resize matching OpenCV INTER_LINEAR exactly.
 *
 * OpenCV coordinate mapping:
 *   src_x = (dst_x + 0.5) * (src_w / dst_w) - 0.5
 *   src_y = (dst_y + 0.5) * (src_h / dst_h) - 0.5
 * Then clamp to [0, src-1] and bilinear interpolate from 4 neighbors.
 *
 * @param src  Float32Array in HWC layout, shape [srcH, srcW, 3]
 * @param srcH Source height
 * @param srcW Source width
 * @param dstH Destination height
 * @param dstW Destination width
 */
function resizeBilinearOpenCV(src: Float32Array, srcH: number, srcW: number, dstH: number, dstW: number): Float32Array {
  const channels = 3;
  const dst = new Float32Array(dstH * dstW * channels);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let dy = 0; dy < dstH; dy++) {
    const sy = Math.max(0, Math.min((dy + 0.5) * scaleY - 0.5, srcH - 1));
    const y0 = Math.min(Math.floor(sy), srcH - 1);
    const y1 = Math.min(y0 + 1, srcH - 1);
    const fy = sy - y0;

    for (let dx = 0; dx < dstW; dx++) {
      const sx = Math.max(0, Math.min((dx + 0.5) * scaleX - 0.5, srcW - 1));
      const x0 = Math.min(Math.floor(sx), srcW - 1);
      const x1 = Math.min(x0 + 1, srcW - 1);
      const fx = sx - x0;

      const w00 = (1 - fy) * (1 - fx);
      const w01 = (1 - fy) * fx;
      const w10 = fy * (1 - fx);
      const w11 = fy * fx;

      const i00 = (y0 * srcW + x0) * channels;
      const i01 = (y0 * srcW + x1) * channels;
      const i10 = (y1 * srcW + x0) * channels;
      const i11 = (y1 * srcW + x1) * channels;
      const oDst = (dy * dstW + dx) * channels;

      for (let c = 0; c < channels; c++) {
        dst[oDst + c] = w00 * src[i00 + c]! + w01 * src[i01 + c]! + w10 * src[i10 + c]! + w11 * src[i11 + c]!;
      }
    }
  }
  return dst;
}

/**
 * Preprocess a table region for TableFormer ONNX.
 *
 * Exact reproduction of original Python TFPredictor._prepare_image:
 *   1. Crop table region
 *   2. Normalize raw uint8: (pixel - 255*mean) / std
 *   3. Resize to 448×448 using OpenCV-compatible bilinear interpolation
 *   4. Transpose HWC → CWH (2,1,0) — matches original code
 *   5. Divide by 255.0
 */
export async function preprocessForTable(pngBuffer: Buffer, cropBox: BBox): Promise<ort.Tensor> {
  // Clamp bbox to image boundaries
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width ?? 1;
  const imgH = meta.height ?? 1;
  const left = Math.max(0, Math.min(Math.round(cropBox.x1), imgW - 1));
  const top = Math.max(0, Math.min(Math.round(cropBox.y1), imgH - 1));
  const width = Math.max(1, Math.min(Math.round(cropBox.x2) - left, imgW - left));
  const height = Math.max(1, Math.min(Math.round(cropBox.y2) - top, imgH - top));

  // Step 1: Crop to raw uint8 RGB (HWC)
  const croppedRaw = await sharp(pngBuffer).extract({ left, top, width, height }).removeAlpha().raw().toBuffer();

  // Step 2: Normalize (pixel - 255*mean) / std on raw uint8
  const cropPixels = width * height;
  const normalizedHwc = new Float32Array(cropPixels * 3);
  for (let i = 0; i < cropPixels; i++) {
    for (let c = 0; c < 3; c++) {
      normalizedHwc[i * 3 + c] = (croppedRaw[i * 3 + c]! - 255.0 * TF_MEAN[c]!) / TF_STD[c]!;
    }
  }

  // Step 3: Resize using OpenCV-compatible bilinear interpolation
  const resizedHwc = resizeBilinearOpenCV(normalizedHwc, height, width, 448, 448);

  // Step 4: Transpose HWC → CWH (2,1,0) — channels, width, height
  const cwh = new Float32Array(3 * 448 * 448);
  for (let c = 0; c < 3; c++) {
    for (let w = 0; w < 448; w++) {
      for (let h = 0; h < 448; h++) {
        cwh[c * 448 * 448 + w * 448 + h] = resizedHwc[(h * 448 + w) * 3 + c]!;
      }
    }
  }

  // Step 5: Divide by 255.0
  for (let i = 0; i < cwh.length; i++) {
    cwh[i]! /= 255.0;
  }

  return new ort.Tensor("float32", cwh, [1, 3, 448, 448]);
}
