/**
 * The installed discourse model: its directory and manifest. Without a model that meets the contract
 * (docs/plans/2026-11-14-discourse-label-usage.md §4.2) sentence labelling is off and nothing else is affected.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { localModelsLocation } from "@/Lib/LocalModels/Manifest";
import { log } from "@/Lib/Logger";
import { localModelsInstalled } from "@/Lib/LocalModels/Download";
import { DISCOURSE_MODEL_FILE, DISCOURSE_TOKENIZER_FILE } from "@/Providers/Discourse/DiscourseProtocol";
import {
  DISCOURSE_FUNCTIONS,
  FILTERABLE_DISCOURSE_FUNCTIONS,
  discourseManifestSchema,
  type DiscourseManifest,
} from "@/Types/Discourse";

export interface DiscourseModel {
  dir: string;
  manifest: DiscourseManifest;
}

let cached: DiscourseModel | null | undefined;

/** The directory a model is read from: `discourse/` where every local model is (Lib/LocalModels/Manifest). */
export function discourseModelDir(): string {
  return join(localModelsLocation().dir, "discourse");
}

/** The model in a directory when it meets the contract, else null with the reason logged. */
export function readDiscourseModel(dir: string): DiscourseModel | null {
  const manifestPath = join(dir, "manifest.json");
  if (!existsSync(manifestPath)) {
    log.warn({ module: "Discourse", dir }, "No discourse model is installed; sentences are not labelled");
    return null;
  }
  const missing = [DISCOURSE_MODEL_FILE, DISCOURSE_TOKENIZER_FILE].filter((file) => !existsSync(join(dir, file)));
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (err) {
    log.error(
      { module: "Discourse", dir, err: err instanceof Error ? err.message : String(err) },
      "The discourse model manifest could not be parsed; sentences are not labelled",
    );
    return null;
  }
  const parsed = discourseManifestSchema.safeParse(rawManifest);
  const sameLabels =
    parsed.success &&
    parsed.data.labels.length === DISCOURSE_FUNCTIONS.length &&
    parsed.data.labels.every((label, i) => label === DISCOURSE_FUNCTIONS[i]);
  if (!parsed.success || !sameLabels || missing.length > 0) {
    log.error(
      {
        module: "Discourse",
        dir,
        missing,
        issues: parsed.success ? undefined : parsed.error.issues,
        labels: parsed.success ? parsed.data.labels : undefined,
      },
      "The discourse model does not meet the contract this build expects; sentences are not labelled",
    );
    return null;
  }
  const unaccepted = FILTERABLE_DISCOURSE_FUNCTIONS.filter((fn) => !parsed.data.highlightByDefault.includes(fn));
  if (unaccepted.length > 0) {
    log.warn(
      { module: "Discourse", version: parsed.data.version, unaccepted },
      "Search can narrow passages to sentence functions whose precision this model did not pass",
    );
  }
  return { dir, manifest: parsed.data };
}

/**
 * The model this process labels with, or null when none is usable. Read once, except while a download into the
 * data directory has not delivered it yet: that is read again until it arrives.
 */
export function discourseModel(): DiscourseModel | null {
  if (cached === undefined) {
    if (!localModelsInstalled("discourse")) return null;
    cached = readDiscourseModel(discourseModelDir());
  }
  return cached;
}

/** Drop the cached manifest after a corrupted discourse model triggers re-download. */
export function invalidateDiscourseModelCache(): void {
  cached = undefined;
}
