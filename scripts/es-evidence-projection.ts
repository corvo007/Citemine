import type Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { elasticRequest } from "@/Services/Query/Search/ElasticClient";
import { embeddingConfigSchema } from "@/Types/Settings";
import {
  createEmbeddingIdentity,
  embeddingIdentityFingerprint,
  embeddingIdentitySchema,
} from "@/Lib/EmbeddingIdentity";
import {
  authoritativeEvidenceViewSchema,
  evaluateEvidenceView,
  evidenceViewEvaluationSchema,
  EVIDENCE_POLICY_VERSION,
  EVIDENCE_BODY_VERSION,
  EVIDENCE_POLICY_SOURCE_FILES,
} from "@/Lib/EvidenceViewPolicy";
import {
  baseDocumentSchema,
  documentSchema,
  experimentMapping,
  manifestSchema,
  sha256,
  type ProjectionDocument,
} from "./es-projection";

export const EVIDENCE_ALIAS = "citemine-es-experiment-evidence-v2";
export const indexStateSchema = z.object({
  uuid: z.string().min(1),
  documents: z.number().int(),
  deleted: z.number().int(),
  index_total: z.number().int(),
  delete_total: z.number().int(),
});
export const evidenceFieldsSchema = z.object({
  body: z.string(),
  body_hash: z.string().length(64),
  body_source: evidenceViewEvaluationSchema.shape.bodySource,
  body_reason: evidenceViewEvaluationSchema.shape.bodyReason,
  evidence_eligible: z.boolean(),
  runtime_eligible: z.boolean(),
  eligibility_reason: evidenceViewEvaluationSchema.shape.reason,
  runtime_reason: evidenceViewEvaluationSchema.shape.runtimeReason,
});
export const evidenceDocumentSchema = documentSchema.extend(evidenceFieldsSchema.shape).strict();
export type EvidenceDocument = z.infer<typeof evidenceDocumentSchema>;
export const policyIdentitySchema = z.object({
  policy_version: z.number().int(),
  body_version: z.number().int(),
  mapping_version: z.literal(2),
  source_files: z.array(z.object({ path: z.string(), sha256: z.string().length(64) })),
  sha256: z.string().length(64),
});

export function currentEvidencePolicy() {
  const base = {
    policy_version: EVIDENCE_POLICY_VERSION,
    body_version: EVIDENCE_BODY_VERSION,
    mapping_version: 2,
    source_files: [...EVIDENCE_POLICY_SOURCE_FILES]
      .sort()
      .map((path) => ({ path, sha256: sha256(readFileSync(path)) })),
  };
  return policyIdentitySchema.parse({ ...base, sha256: sha256(JSON.stringify(base)) });
}

export function assertEvidencePolicy(expected: z.infer<typeof policyIdentitySchema>): void {
  if (JSON.stringify(currentEvidencePolicy()) !== JSON.stringify(policyIdentitySchema.parse(expected)))
    throw new Error("Evidence policy source or version changed during the experiment");
}

export const evidenceManifestSchema = manifestSchema
  .extend({
    index: z.string().regex(/^citemine-es-experiment-evidence-v2-[a-z0-9-]+$/),
    source_manifest: manifestSchema.shape.source_manifest.extend({ projection_version: z.literal(2) }),
    policy: policyIdentitySchema,
    completed_embedding_fingerprint: z.string().length(64),
    baseline_manifest_sha256: z.string().length(64),
    baseline_index: z.string(),
    mapping_sha256: z.string().length(64).nullable(),
    index_state: indexStateSchema.nullable(),
    projection_code_sha256: z.string().length(64),
    published_alias: z.literal(EVIDENCE_ALIAS).optional(),
  })
  .strict();
export type EvidenceManifest = z.infer<typeof evidenceManifestSchema>;

export function projectionImplementationHash(): string {
  return sha256(
    JSON.stringify(
      ["scripts/es-projection.ts", "scripts/es-evidence-projection.ts", "scripts/es-evidence-backfill.ts"].map(
        (path) => ({ path, sha256: sha256(readFileSync(path)) }),
      ),
    ),
  );
}

export async function readEvidenceIndexState(index: string, signal?: AbortSignal) {
  const settings = z
    .record(z.string(), z.object({ settings: z.record(z.string(), z.string()) }))
    .parse(await elasticRequest(`/${index}/_settings?flat_settings=true`, { signal }));
  if (settings[index]?.settings["index.blocks.write"] !== "true")
    throw new Error("Evidence index must remain write-blocked");
  const stats = z
    .object({
      indices: z.record(
        z.string(),
        z.object({
          primaries: z.object({
            docs: z.object({ count: z.number(), deleted: z.number() }),
            indexing: z.object({ index_total: z.number(), delete_total: z.number() }),
          }),
        }),
      ),
    })
    .parse(await elasticRequest(`/${index}/_stats/docs,indexing`, { signal }));
  const state = stats.indices[index]?.primaries;
  return indexStateSchema.parse({
    uuid: settings[index]?.settings["index.uuid"],
    documents: state?.docs.count,
    deleted: state?.docs.deleted,
    index_total: state?.indexing.index_total,
    delete_total: state?.indexing.delete_total,
  });
}

export function completedEmbeddingFingerprint(source: Database.Database): string {
  const settings = z
    .object({ active_embedding_table: z.string(), payload: z.string() })
    .parse(source.prepare("SELECT active_embedding_table, payload FROM settings WHERE id = 1").get());
  const runtime = z
    .object({ embedding: embeddingConfigSchema, retrieval: z.object({ skipImages: z.boolean() }) })
    .parse(JSON.parse(settings.payload));
  const row = z
    .object({ identity_json: z.string(), fingerprint: z.string() })
    .parse(
      source
        .prepare("SELECT identity_json, fingerprint FROM embedding_provenance WHERE table_name = ?")
        .get(settings.active_embedding_table),
    );
  const stored = embeddingIdentityFingerprint(embeddingIdentitySchema.parse(JSON.parse(row.identity_json)));
  const configured = embeddingIdentityFingerprint(
    createEmbeddingIdentity(runtime.embedding, runtime.retrieval.skipImages),
  );
  if (stored !== row.fingerprint || stored !== configured) throw new Error("Completed vector identity is incompatible");
  return stored;
}

export function evidenceProjectionHash(
  doc: EvidenceDocument,
  parts: { part_id: string; vector_hash: string }[],
): string {
  return sha256(
    JSON.stringify({
      ...baseDocumentSchema.parse(doc),
      ...evidenceFieldsSchema.parse(doc),
      vector_parts: parts,
    }),
  );
}

export function evidenceMapping() {
  const mapping = experimentMapping();
  const keyword = { type: "keyword" };
  return {
    ...mapping,
    mappings: {
      ...mapping.mappings,
      properties: {
        ...mapping.mappings.properties,
        body: { type: "text", analyzer: "standard" },
        body_hash: keyword,
        body_source: keyword,
        body_reason: keyword,
        evidence_eligible: { type: "boolean" },
        runtime_eligible: { type: "boolean" },
        eligibility_reason: keyword,
        runtime_reason: keyword,
      },
    },
  };
}

const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;
export function canonicalJson(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] ?? null)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

export async function evidenceMappingHash(index: string, signal?: AbortSignal): Promise<string> {
  const response = z
    .record(
      z.string(),
      z.object({
        mappings: z.object({
          dynamic: z.string(),
          properties: z.record(z.string(), jsonSchema),
        }),
      }),
    )
    .parse(await elasticRequest(`/${index}/_mapping`, { signal }));
  const mapping = response[index]?.mappings;
  if (mapping === undefined) throw new Error("Concrete index mapping missing");
  function matches(actual: Json, expected: Json): boolean {
    if (expected !== null && typeof expected === "object" && !Array.isArray(expected))
      return (
        actual !== null &&
        typeof actual === "object" &&
        !Array.isArray(actual) &&
        Object.entries(expected).every(([key, value]) => key in actual && matches(actual[key] ?? null, value))
      );
    return canonicalJson(actual) === canonicalJson(expected);
  }
  if (!matches(mapping, jsonSchema.parse(evidenceMapping().mappings)))
    throw new Error("Actual ES mapping differs from the experiment contract");
  return sha256(canonicalJson(mapping));
}

export function createEvidenceProjector(source: Database.Database) {
  const read = source.prepare(`SELECT rv.id AS viewId, rv.object_id AS objectId, rv.work_id AS workId,
    COALESCE(rv.object_type, eo.object_type) AS objectType, rv.view_type AS viewType, rv.content,
    w.title, eo.caption, CASE WHEN json_valid(eo.raw_payload) THEN
      CASE WHEN json_type(eo.raw_payload, '$.content') = 'text'
        THEN json_extract(eo.raw_payload, '$.content') END END AS body
    FROM retrieval_views rv JOIN evidence_objects eo ON eo.id = rv.object_id AND eo.work_id = rv.work_id
    JOIN works w ON w.id = rv.work_id WHERE rv.id = ?`);
  function fields(document: ProjectionDocument) {
    const row = authoritativeEvidenceViewSchema.parse(read.get(document.view_id));
    const result = evaluateEvidenceView(
      {
        viewId: document.view_id,
        objectId: document.object_id,
        workId: document.work_id,
        objectType: document.object_type,
        viewType: document.view_type,
        content: document.content,
        caption: document.caption,
      },
      row,
    );
    return evidenceFieldsSchema.parse({
      body: result.body,
      body_hash: result.bodyHash,
      body_source: result.bodySource,
      body_reason: result.bodyReason,
      evidence_eligible: result.eligible,
      eligibility_reason: result.reason,
      runtime_eligible: result.runtimeEligible,
      runtime_reason: result.runtimeReason,
    });
  }
  return {
    project(document: ProjectionDocument): EvidenceDocument {
      const result = evidenceDocumentSchema.parse({ ...document, ...fields(document) });
      result.projection_hash = evidenceProjectionHash(
        result,
        result.vector_parts.map(({ part_id, vector_hash }) => ({ part_id, vector_hash })),
      );
      return result;
    },
    parse(value: unknown): EvidenceDocument {
      const document = evidenceDocumentSchema.parse(value);
      if (JSON.stringify(evidenceFieldsSchema.parse(document)) !== JSON.stringify(fields(document)))
        throw new Error(`Evidence fields differ from source evaluation: ${document.view_id}`);
      return document;
    },
  };
}
