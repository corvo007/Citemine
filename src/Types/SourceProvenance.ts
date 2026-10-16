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
export const sourceSnapshotSchema = z
  .object({
    version: z.literal(1),
    format: z.literal("jats"),
    offsetUnit: z.literal("utf16"),
    sourceSha256: sourceHashSchema,
    sourceText: z.string().min(1),
    parents: z.array(sourceParentSchema),
  })
  .strict();
export type SourceSnapshot = z.infer<typeof sourceSnapshotSchema>;
export type SourceParent = z.infer<typeof sourceParentSchema>;
export const childSourceSpanSchema = z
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
export type ChildSourceSpan = z.infer<typeof childSourceSpanSchema>;
