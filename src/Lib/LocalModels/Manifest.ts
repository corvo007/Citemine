/** The local-model manifest, where the models are read from, and where each file lives locally and remotely. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDataDir, resolveResource } from "@/Lib/Paths";
import {
  localModelManifestSchema,
  type LocalModelFile,
  type LocalModelGroup,
  type LocalModelManifest,
  type LocalModelsStatus,
} from "@/Types/LocalModels";

/** Hugging Face first, then ModelScope (fast China CDN) when configured, then hf-mirror.com; HF_ENDPOINT replaces all. */
const HF_ENDPOINT_DEFAULT = "https://huggingface.co";
const MODELSCOPE_ENDPOINT = "https://modelscope.cn";
const HF_MIRROR_ENDPOINT = "https://hf-mirror.com";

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
 * Where every thread reads the models from: the directory CITEMINE_MODELS_DIR names (never written), else the
 * copy downloaded into the data directory, in development (the repository's data/) as in a release.
 */
export function localModelsLocation(): LocalModelsLocation {
  const override = process.env["CITEMINE_MODELS_DIR"];
  if (override != null && override.length > 0) return { dir: override, source: "override" };
  return { dir: join(resolveDataDir(), "models"), source: "downloaded" };
}

export function modelEndpoints(manifest?: LocalModelManifest): string[] {
  const custom = process.env["HF_ENDPOINT"];
  if (custom != null && custom.trim().length > 0) return [custom.trim().replace(/\/+$/, "")];
  const resolved = manifest ?? localModelManifest();
  return resolved.modelscope != null
    ? [HF_ENDPOINT_DEFAULT, MODELSCOPE_ENDPOINT, HF_MIRROR_ENDPOINT]
    : [HF_ENDPOINT_DEFAULT, HF_MIRROR_ENDPOINT];
}

export function filesOf(manifest: LocalModelManifest, group: LocalModelGroup): LocalModelFile[] {
  return manifest.files.filter((file) => file.group === group);
}

/** The download order: what the PDF extractor needs first, the labelling model (used only after ingestion) last. */
export function downloadOrder(manifest: LocalModelManifest): LocalModelFile[] {
  return [...filesOf(manifest, "extraction"), ...filesOf(manifest, "discourse")];
}

/** A file's address on Hugging Face, ModelScope, or a Hugging Face–compatible host, pinned to the manifest's revision. */
export function modelFileUrl(endpoint: string, manifest: LocalModelManifest, file: LocalModelFile): string {
  const path = file.path.split("/").map(encodeURIComponent).join("/");
  if (manifest.modelscope != null && new URL(endpoint).host === "modelscope.cn") {
    return `${endpoint}/models/${manifest.modelscope.repo}/resolve/${manifest.modelscope.revision}/${path}`;
  }
  return `${endpoint}/${manifest.repo}/resolve/${manifest.revision}/${path}`;
}

export function modelFilePath(dir: string, file: LocalModelFile): string {
  return join(dir, ...file.path.split("/"));
}
