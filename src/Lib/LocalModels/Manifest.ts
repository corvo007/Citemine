/** The local-model manifest, where the models are read from, and where each file lives locally and remotely. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDataDir, resolveResource } from "@/Lib/Paths";
import {
  localModelManifestSchema,
  type LocalModelFile,
  type LocalModelGroup,
  type LocalModelManifest,
  type LocalModelsStatus,
} from "@/Types/LocalModels";

/** Hugging Face first, then the hf-mirror.com mirror (same URL layout); HF_ENDPOINT replaces both. */
const DEFAULT_ENDPOINTS = ["https://huggingface.co", "https://hf-mirror.com"];

let cached: LocalModelManifest | undefined;

/** resources/local-models.json, validated once. A broken manifest is a build defect: it throws. */
export function localModelManifest(): LocalModelManifest {
  cached ??= localModelManifestSchema.parse(JSON.parse(readFileSync(resolveResource("local-models.json"), "utf8")));
  return cached;
}

export interface LocalModelsLocation {
  dir: string;
  source: LocalModelsStatus["source"];
}

/**
 * Where every thread reads the models from: CITEMINE_MODELS_DIR, else the models the build ships
 * (resources/models in development and in an offline package), else the copy downloaded into the data directory.
 */
export function localModelsLocation(): LocalModelsLocation {
  const override = process.env["CITEMINE_MODELS_DIR"];
  if (override != null && override.length > 0) return { dir: override, source: "override" };
  const bundled = resolveResource("models");
  if (existsSync(bundled)) return { dir: bundled, source: "bundled" };
  return { dir: join(resolveDataDir(), "models"), source: "downloaded" };
}

export function modelEndpoints(): string[] {
  const custom = process.env["HF_ENDPOINT"];
  return custom != null && custom.trim().length > 0 ? [custom.trim().replace(/\/+$/, "")] : DEFAULT_ENDPOINTS;
}

export function filesOf(manifest: LocalModelManifest, group: LocalModelGroup): LocalModelFile[] {
  return manifest.files.filter((file) => file.group === group);
}

/** The download order: what the PDF extractor needs first, the labelling model (used only after ingestion) last. */
export function downloadOrder(manifest: LocalModelManifest): LocalModelFile[] {
  return [...filesOf(manifest, "extraction"), ...filesOf(manifest, "discourse")];
}

/** A file's address on a Hugging Face–compatible host, pinned to the manifest's revision. */
export function modelFileUrl(endpoint: string, manifest: LocalModelManifest, file: LocalModelFile): string {
  const path = file.path.split("/").map(encodeURIComponent).join("/");
  return `${endpoint}/${manifest.repo}/resolve/${manifest.revision}/${path}`;
}

export function modelFilePath(dir: string, file: LocalModelFile): string {
  return join(dir, ...file.path.split("/"));
}
