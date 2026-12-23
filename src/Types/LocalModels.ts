/**
 * The models that run on this computer (PDF layout, tables, glyphs, sentence labels): the manifest that names
 * them in the source tree and the download state the settings page, onboarding and upload panel show.
 */
import { z } from "zod";

/** Which feature a file belongs to: the PDF extractor needs every `extraction` file, labelling every `discourse` one. */
export const localModelGroupSchema = z.enum(["extraction", "discourse"]);
export type LocalModelGroup = z.infer<typeof localModelGroupSchema>;

/** resources/local-models.json: the Hugging Face revision (and optional ModelScope mirror) plus each file's size and SHA-256. */
export const localModelManifestSchema = z.object({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  modelscope: z
    .object({
      repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
      revision: z.string().regex(/^[0-9a-f]{40}$/),
    })
    .optional(),
  files: z
    .array(
      z.object({
        path: z.string().regex(/^[\w.-]+(\/[\w.-]+)*$/),
        bytes: z.number().int().positive(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        group: localModelGroupSchema,
      }),
    )
    .min(1),
});
export type LocalModelManifest = z.infer<typeof localModelManifestSchema>;
export type LocalModelFile = LocalModelManifest["files"][number];

export const localModelsStatusSchema = z.object({
  /**
   * `downloaded`: kept in the data directory, downloaded when missing; `override`: CITEMINE_MODELS_DIR names the
   * directory, which is never written (an offline host, a model under test).
   */
  source: z.enum(["downloaded", "override"]),
  dir: z.string(),
  state: z.enum(["missing", "downloading", "ready", "failed"]),
  /** Every file the PDF extractor needs is in place. */
  extractionReady: z.boolean(),
  discourseReady: z.boolean(),
  totalBytes: z.number().int().nonnegative(),
  receivedBytes: z.number().int().nonnegative(),
  /** The host the running or last download used. */
  endpoint: z.string().nullable(),
  /** Why the last download stopped; null while none failed. */
  error: z.string().nullable(),
});
export type LocalModelsStatus = z.infer<typeof localModelsStatusSchema>;

/** POST /api/local-models: start the download, or retry it after a failure. */
export const localModelsActionSchema = z.object({ action: z.literal("download") }).strict();
