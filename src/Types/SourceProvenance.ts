import { z } from "zod";

export const sourceHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const sourceBlockSchema = z
  .object({
    nodePath: z.string().min(1),
    nodeId: z.string().nullable(),
    kind: z.enum(["paragraph", "table"]),
    order: z.array(z.number().int().nonnegative()).min(1),
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
  })
  .strict();
export const sourceParentSchema = z
  .object({
    id: sourceHashSchema,
    sectionPath: z.string().min(1),
    sectionId: z.string().nullable(),
    run: z.number().int().positive(),
    heading: z.string(),
    body: z.string().min(1),
    bodySha256: sourceHashSchema,
    blocks: z.array(sourceBlockSchema).min(1),
  })
  .strict();
const sourceSnapshotV1Schema = z
  .object({
    version: z.literal(1),
    format: z.literal("jats"),
    offsetUnit: z.literal("utf16"),
    sourceSha256: sourceHashSchema,
    sourceText: z.string().min(1),
    parents: z.array(sourceParentSchema),
  })
  .strict();
const sourceParentV2Schema = sourceParentSchema.extend({
  blocks: z.array(sourceBlockSchema.extend({ kind: z.enum(["paragraph", "table", "figure_caption"]) })).min(1),
});
const sourceSnapshotV2Schema = sourceSnapshotV1Schema.extend({
  version: z.literal(2),
  parents: z.array(sourceParentV2Schema),
});
const sourceSnapshotV3Schema = sourceSnapshotV2Schema.extend({ version: z.literal(3) });
export const sourceSnapshotSchema = z.discriminatedUnion("version", [
  sourceSnapshotV1Schema,
  sourceSnapshotV2Schema,
  sourceSnapshotV3Schema,
]);
export type SourceSnapshot = z.infer<typeof sourceSnapshotSchema>;
export type SourceParent = z.infer<typeof sourceParentV2Schema>;
const childSourceSpanV1Schema = z
  .object({
    version: z.literal(1),
    offsetUnit: z.literal("utf16"),
    sourceSha256: sourceHashSchema,
    snapshotSha256: sourceHashSchema,
    parentId: sourceHashSchema,
    parentSha256: sourceHashSchema,
    childSha256: sourceHashSchema,
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    nodePaths: z.array(z.string().min(1)).min(1),
  })
  .strict();
const sourceSegmentSchema = z
  .object({
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    childStart: z.number().int().nonnegative(),
    childEnd: z.number().int().positive(),
    nodePath: z.string().min(1),
  })
  .strict();
const childSourceSpanV2Schema = childSourceSpanV1Schema.omit({ start: true, end: true, nodePaths: true }).extend({
  version: z.literal(2),
  segments: z.array(sourceSegmentSchema).min(1),
});
export const childSourceSpanSchema = z.discriminatedUnion("version", [
  childSourceSpanV1Schema,
  childSourceSpanV2Schema,
  childSourceSpanV2Schema.extend({ version: z.literal(3) }),
]);
export type ChildSourceSpan = z.infer<typeof childSourceSpanSchema>;
