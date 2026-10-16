import { z } from "zod";

export const querySchema = z.object({
  id: z.string(),
  category: z.string(),
  text: z.string(),
  phrases: z.array(z.string()),
  entities: z.array(z.string()),
  criterion: z.string(),
  libraryIds: z.array(z.string()).optional(),
  workIds: z.array(z.string()).optional(),
  knownWorkIds: z.array(z.string()).default([]),
  expectEmpty: z.boolean().default(false),
});
export type BenchQuery = z.infer<typeof querySchema>;
export const fixtureSchema = z.object({ version: z.number(), description: z.string(), queries: z.array(querySchema) });
export const vectorCacheSchema = z.object({
  modelFingerprint: z.string(),
  embeddingIdentityFingerprint: z.string().optional(),
  embeddingPolicyHash: z.string().optional(),
  model: z.string(),
  dimensions: z.number(),
  createdAt: z.string(),
  queries: z.array(z.object({ queryId: z.string(), text: z.string(), vector: z.array(z.number().finite()) })),
});
export const hitSchema = z.object({
  viewId: z.string(),
  objectId: z.string(),
  workId: z.string(),
  content: z.string(),
  pageNum: z.number().nullable(),
  score: z.number(),
});
export type BenchHit = z.infer<typeof hitSchema>;
export const runSchema = z.object({
  queryId: z.string(),
  system: z.string(),
  repetition: z.number(),
  milliseconds: z.number(),
  hits: z.array(hitSchema),
  scopeViolations: z.number(),
  error: z.string().optional(),
});
export type BenchRun = z.infer<typeof runSchema>;
export const qrelSchema = z.object({
  queryId: z.string(),
  objectId: z.string(),
  grade: z.number().int().min(0).max(2),
  rationale: z.string().min(1),
  assessor: z.string().min(1),
});
export const qrelsSchema = z.object({
  version: z.number(),
  status: z.string(),
  poolSha256: z.string().regex(/^[a-f0-9]{64}$/),
  resultSha256: z.string().regex(/^[a-f0-9]{64}$/),
  fixtureHash: z.string().regex(/^[a-f0-9]{64}$/),
  judgments: z.array(qrelSchema),
});
export type Qrel = z.infer<typeof qrelSchema>;
export const resultSchema = z.object({
  metadata: z
    .object({
      fixtureHash: z.string(),
      modelFingerprint: z.string(),
      topK: z.number(),
      candidateLimit: z.number(),
      repetitions: z.number(),
      warmups: z.number(),
      seed: z.number(),
      createdAt: z.string(),
      dataDir: z.string(),
      esIndex: z.string(),
      gitRevision: z.string(),
      rrfK: z.number(),
      ftsWeight: z.number(),
      annWeight: z.number(),
      timingScope: z.string(),
    })
    .passthrough(),
  queries: z.array(querySchema),
  runs: z.array(runSchema),
});
export type BenchResult = z.infer<typeof resultSchema>;
