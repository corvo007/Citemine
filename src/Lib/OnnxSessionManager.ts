/**
 * ONNX model singleton manager.
 * Loads Layout Heron + TableFormer encoder/decoder on first use, caches globally.
 * All sessions share the same CPU execution provider with 4 intra-op threads.
 */

import * as ort from "onnxruntime-node";
import { existsSync } from "node:fs";
import { join } from "node:path";

const SESSION_OPTIONS: ort.InferenceSession.SessionOptions = {
  // GPU auto-detection: ORT tries each EP in order, skips unavailable ones.
  // Windows: DirectML (any GPU via DX12)
  // Linux x64: CUDA (NVIDIA)
  // macOS: CoreML (Apple Neural Engine + GPU, requires custom ORT build)
  // Fallback: CPU (always available)
  executionProviders: ["dml", "cuda", "coreml", "cpu"],
  graphOptimizationLevel: "all",
  intraOpNumThreads: 4,
};

/** TableFormer encoder — CPU only (DML has operator issues with this specific model). */
const TABLE_ENCODER_OPTIONS: ort.InferenceSession.SessionOptions = {
  executionProviders: ["cpu"],
  graphOptimizationLevel: "all",
  intraOpNumThreads: 4,
};

/**
 * TableFormer decoder — DML-compatible (Split ops pre-folded into constants).
 * Decoder is the bottleneck (autoregressive loop), so GPU acceleration here matters most.
 */
const TABLE_DECODER_OPTIONS: ort.InferenceSession.SessionOptions = {
  executionProviders: ["dml", "cuda", "coreml", "cpu"],
  graphOptimizationLevel: "all",
  intraOpNumThreads: 4,
};

// ── Model Paths ─────────────────────────────────────────────

function resolveModelDir(): string {
  // 1. CITEMINE_MODELS_DIR env var (explicit override)
  if (process.env["CITEMINE_MODELS_DIR"] != null) return process.env["CITEMINE_MODELS_DIR"];
  // 2. models/ in project root (development)
  const devPath = join(process.cwd(), "models");
  if (existsSync(devPath)) return devPath;
  // 3. resources/models/ (Electron packaged)
  const resourcePath = join(process.cwd(), "resources", "models");
  if (existsSync(resourcePath)) return resourcePath;
  return devPath; // fallback, will fail on load if not present
}

function resolveHfCache(repo: string, snapshot: string, filename: string): string {
  const home = process.env["USERPROFILE"] ?? process.env["HOME"] ?? ".";
  return join(
    home,
    ".cache",
    "huggingface",
    "hub",
    `models--${repo.replace("/", "--")}`,
    "snapshots",
    snapshot,
    filename,
  );
}

// Layout model: prefer local models/ dir, fallback to HF cache
function layoutModelPath(): string {
  const modelDir = resolveModelDir();
  const local = join(modelDir, "layout_heron.onnx");
  if (existsSync(local)) return local;
  // HF cache fallback
  return resolveHfCache(
    "docling-project/docling-layout-heron-onnx",
    "0bc952a13f24af60d595c08350cd069f563cb735",
    "model.onnx",
  );
}

function tatrModelPath(): string {
  const modelDir = resolveModelDir();
  const local = join(modelDir, "tatr-structure", "model.onnx");
  if (existsSync(local)) return local;
  return local;
}

let tatrSession: ort.InferenceSession | null = null;

export async function getTatrSession(): Promise<ort.InferenceSession> {
  if (tatrSession != null) return tatrSession;
  const path = tatrModelPath();
  if (!existsSync(path)) throw new Error(`TATR model not found: ${path}`);
  tatrSession = await ort.InferenceSession.create(path, TABLE_ENCODER_OPTIONS); // CPU — DML Reshape incompatible
  console.log(`[OnnxSessionManager] TATR table structure model loaded from ${path}`);
  return tatrSession;
}

function tableEncoderPath(): string {
  const modelDir = resolveModelDir();
  const local = join(modelDir, "tableformer_full_encoder.onnx");
  if (existsSync(local)) return local;
  return join(modelDir, "tableformer_full_encoder.onnx"); // must exist
}

function tableDecoderFirstPath(): string {
  const modelDir = resolveModelDir();
  return join(modelDir, "tableformer_decoder_first.onnx");
}

function tableDecoderNextPath(): string {
  const modelDir = resolveModelDir();
  return join(modelDir, "tableformer_decoder_next.onnx");
}

// ── Singleton Sessions ──────────────────────────────────────

let layoutSession: ort.InferenceSession | null = null;
let tableEncoderSession: ort.InferenceSession | null = null;
let tableDecoderFirstSession: ort.InferenceSession | null = null;
let tableDecoderNextSession: ort.InferenceSession | null = null;

export async function getLayoutSession(): Promise<ort.InferenceSession> {
  if (layoutSession != null) return layoutSession;
  const path = layoutModelPath();
  if (!existsSync(path)) throw new Error(`Layout ONNX model not found: ${path}`);
  layoutSession = await ort.InferenceSession.create(path, SESSION_OPTIONS);
  console.log(`[OnnxSessionManager] Layout model loaded from ${path}`);
  return layoutSession;
}

export async function getTableEncoderSession(): Promise<ort.InferenceSession> {
  if (tableEncoderSession != null) return tableEncoderSession;
  const path = tableEncoderPath();
  if (!existsSync(path)) throw new Error(`TableFormer encoder ONNX not found: ${path}`);
  tableEncoderSession = await ort.InferenceSession.create(path, TABLE_ENCODER_OPTIONS);
  console.log(`[OnnxSessionManager] TableFormer encoder loaded from ${path}`);
  return tableEncoderSession;
}

export async function getTableDecoderFirstSession(): Promise<ort.InferenceSession> {
  if (tableDecoderFirstSession != null) return tableDecoderFirstSession;
  const path = tableDecoderFirstPath();
  if (!existsSync(path)) throw new Error(`TableFormer decoder-first ONNX not found: ${path}`);
  tableDecoderFirstSession = await ort.InferenceSession.create(path, TABLE_DECODER_OPTIONS);
  console.log(`[OnnxSessionManager] TableFormer decoder-first loaded from ${path}`);
  return tableDecoderFirstSession;
}

export async function getTableDecoderNextSession(): Promise<ort.InferenceSession> {
  if (tableDecoderNextSession != null) return tableDecoderNextSession;
  const path = tableDecoderNextPath();
  if (!existsSync(path)) throw new Error(`TableFormer decoder-next ONNX not found: ${path}`);
  tableDecoderNextSession = await ort.InferenceSession.create(path, TABLE_DECODER_OPTIONS);
  console.log(`[OnnxSessionManager] TableFormer decoder-next loaded from ${path}`);
  return tableDecoderNextSession;
}

/** Preload all models (call at app startup for faster first request). */
export async function preloadModels(): Promise<void> {
  await Promise.all([
    getLayoutSession(),
    getTableEncoderSession(),
    getTableDecoderFirstSession(),
    getTableDecoderNextSession(),
  ]);
}

/** Release all sessions (for graceful shutdown / testing). */
export function disposeModels(): void {
  layoutSession = null;
  tatrSession = null;
  tableEncoderSession = null;
  tableDecoderFirstSession = null;
  tableDecoderNextSession = null;
}
