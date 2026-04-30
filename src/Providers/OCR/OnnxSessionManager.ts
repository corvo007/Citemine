/**
 * ONNX model singleton manager.
 * Loads DocLayout-YOLO + TATR + SLANet on first use, caches globally.
 * Uses promise-based locking to prevent concurrent duplicate loading.
 */

import * as ort from "onnxruntime-node";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { log } from "@/Lib/Logger";

// Suppress ONNX Runtime warnings (EP not available, shape mismatch, etc.)
ort.env.logLevel = "error";

const GPU_SESSION_OPTIONS: ort.InferenceSession.SessionOptions = {
  // GPU auto-detection: ORT tries each EP in order, skips unavailable ones.
  executionProviders: ["dml", "cuda", "coreml", "cpu"],
  graphOptimizationLevel: "all",
  intraOpNumThreads: 4,
};

/** TATR uses CPU — DML has Reshape operator incompatibility with this model. */
const CPU_SESSION_OPTIONS: ort.InferenceSession.SessionOptions = {
  executionProviders: ["cpu"],
  graphOptimizationLevel: "all",
  intraOpNumThreads: 4,
};

// ── Model Paths ─────────────────────────────────────────────

function resolveModelDir(): string {
  if (process.env["CITEMINE_MODELS_DIR"] != null) return process.env["CITEMINE_MODELS_DIR"];
  const devPath = join(process.cwd(), "models");
  if (existsSync(devPath)) return devPath;
  const resourcePath = join(process.cwd(), "resources", "models");
  if (existsSync(resourcePath)) return resourcePath;
  return devPath;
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

function layoutModelPath(): string {
  const modelDir = resolveModelDir();
  // DocLayout-YOLO (YOLOv10) — replaced Layout Heron (RT-DETR v2)
  const yolo = join(modelDir, "doclayout_yolo_docstructbench.onnx");
  if (existsSync(yolo)) return yolo;
  // Legacy fallback
  const heron = join(modelDir, "layout_heron.onnx");
  if (existsSync(heron)) return heron;
  return resolveHfCache(
    "docling-project/docling-layout-heron-onnx",
    "0bc952a13f24af60d595c08350cd069f563cb735",
    "model.onnx",
  );
}

function tatrModelPath(): string {
  return join(resolveModelDir(), "tatr-structure", "model.onnx");
}

function slanetModelPath(): string {
  return join(resolveModelDir(), "slanet-plus.onnx");
}

// ── Promise-based singleton sessions (race-condition safe) ──

let layoutPromise: Promise<ort.InferenceSession> | null = null;
let tatrPromise: Promise<ort.InferenceSession> | null = null;
let slanetPromise: Promise<ort.InferenceSession> | null = null;

async function loadSession(
  path: string,
  options: ort.InferenceSession.SessionOptions,
  label: string,
): Promise<ort.InferenceSession> {
  if (!existsSync(path)) throw new Error(`${label} ONNX model not found: ${path}`);
  const session = await ort.InferenceSession.create(path, options);
  log.info({ module: "Onnx" }, `${label} loaded from ${path}`);
  return session;
}

export function getLayoutSession(): Promise<ort.InferenceSession> {
  if (layoutPromise == null) {
    const p = loadSession(layoutModelPath(), GPU_SESSION_OPTIONS, "DocLayout-YOLO");
    layoutPromise = p;
    p.catch(() => {
      if (layoutPromise === p) layoutPromise = null;
    });
  }
  return layoutPromise;
}

export function getTatrSession(): Promise<ort.InferenceSession> {
  if (tatrPromise == null) {
    const p = loadSession(tatrModelPath(), CPU_SESSION_OPTIONS, "TATR table structure");
    tatrPromise = p;
    p.catch(() => {
      if (tatrPromise === p) tatrPromise = null;
    });
  }
  return tatrPromise;
}

export function getSlanetSession(): Promise<ort.InferenceSession> {
  if (slanetPromise == null) {
    const p = loadSession(slanetModelPath(), CPU_SESSION_OPTIONS, "SLANet+ table structure");
    slanetPromise = p;
    p.catch(() => {
      if (slanetPromise === p) slanetPromise = null;
    });
  }
  return slanetPromise;
}

/** Preload layout + table models. Pass "tatr" to load TATR instead of SLANet. */
export async function preloadModels(tableRecognizer: "slanet" | "tatr" = "slanet"): Promise<void> {
  await Promise.all([getLayoutSession(), tableRecognizer === "tatr" ? getTatrSession() : getSlanetSession()]);
}

/** Release all sessions (for graceful shutdown / testing). */
export async function disposeModels(): Promise<void> {
  const sessions: ort.InferenceSession[] = [];
  if (layoutPromise != null) {
    try {
      sessions.push(await layoutPromise);
    } catch {
      /* already failed */
    }
  }
  if (tatrPromise != null) {
    try {
      sessions.push(await tatrPromise);
    } catch {
      /* already failed */
    }
  }
  if (slanetPromise != null) {
    try {
      sessions.push(await slanetPromise);
    } catch {
      /* already failed */
    }
  }
  for (const s of sessions) {
    try {
      await s.release();
    } catch {
      /* best effort */
    }
  }
  layoutPromise = null;
  tatrPromise = null;
  slanetPromise = null;
}
