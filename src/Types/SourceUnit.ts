import { z } from "zod";
import { sourceHashSchema } from "@/Types/SourceProvenance";
import { contentRegionSchema } from "@/Types/Retrieval";

/** A complete supported source run within a section, stored as its own evidence object. */
export const sourceUnitSchema = z
  .object({
    version: z.literal(1),
    kind: z.literal("source_parent"),
    snapshotVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    sourceSha256: sourceHashSchema,
    snapshotSha256: sourceHashSchema,
    parentId: sourceHashSchema,
    bodySha256: sourceHashSchema,
  })
  .strict();
export type SourceUnit = z.infer<typeof sourceUnitSchema>;

/** Explicit experimental opt-in; the limit includes title and heading prefixes. */
export const objectProjectionOptionsSchema = z
  .object({
    sourceParentMaxViewChars: z.number().int().positive().optional(),
  })
  .strict();
export type ObjectProjectionOptions = z.infer<typeof objectProjectionOptionsSchema>;

export const sourceProjectionRegionSchema = z.object({
  region: contentRegionSchema,
  sourceUnit: sourceUnitSchema.optional(),
});
export type SourceProjectionRegion = z.infer<typeof sourceProjectionRegionSchema>;
