import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";

export const sourceManifestSchema = z.object({
  projection_version: z.literal(1),
  status: z.literal("verified"),
  sqlite_fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  embedding_table: z.string().min(1),
  embedding_model: z.string().min(1),
  embedding_dimensions: z.number().int().positive(),
  lance_version: z.number().int().nonnegative(),
  lance_row_count: z.number().int().nonnegative(),
  view_count: z.number().int().nonnegative(),
});
export type SourceManifest = z.infer<typeof sourceManifestSchema>;

const embeddingIdentitySchema = z.object({
  embedding_table: z.string(),
  embedding_model: z.string().nullable(),
  embedding_dimensions: z.number().nullable(),
  payload: z.string(),
});
const embeddingPayloadSchema = z.object({
  embedding: z.object({
    provider: z.string(),
    baseUrl: z.string(),
    model: z.string(),
    dimensions: z.number(),
    maxInputChars: z.number().optional(),
  }),
});

/** Credentials and unrelated query/settings writes never enter the source identity. */
export function readProjectionEmbeddingIdentity(database: Database.Database) {
  const row = embeddingIdentitySchema.parse(
    database
      .prepare(
        `
    SELECT active_embedding_table AS embedding_table, embedded_with_model AS embedding_model,
      embedded_with_dimensions AS embedding_dimensions, payload FROM settings WHERE id = 1
  `,
      )
      .get(),
  );
  const { embedding } = embeddingPayloadSchema.parse(JSON.parse(row.payload));
  return { ...row, payload: undefined, query_embedding: embedding };
}

const scalarRowSchema = z.array(z.union([z.string(), z.number(), z.null()]));
const projectionQueries = [
  `SELECT id, work_id, object_id, object_type, view_type, content, page_num, metadata
     FROM retrieval_views ORDER BY id`,
  `SELECT id, work_id, object_type, caption, page_num, source_page, raw_payload
     FROM evidence_objects ORDER BY id`,
  `SELECT id, title, doi, authors, year, journal, citation_count, source_quality, is_retracted,
     source_mode, language, paper_type, embedding_status FROM works ORDER BY id`,
  `SELECT library_id, work_id FROM library_works ORDER BY library_id, work_id`,
  `SELECT journal_name, quality_tier, impact_factor, sci_quartile, is_warned
     FROM journal_quality_cache ORDER BY journal_name`,
];

/** Exact, ordered snapshot of source records; deliberately excludes query history. */
export function sqliteProjectionFingerprint(database: Database.Database): string {
  return database.transaction(() => {
    const hash = createHash("sha256");
    hash.update("citemine-es-projection-v1\n");
    for (const query of projectionQueries) {
      hash.update(query);
      hash.update("\n");
      for (const row of database.prepare(query).raw().iterate()) {
        hash.update(JSON.stringify(scalarRowSchema.parse(row)));
        hash.update("\n");
      }
    }
    hash.update(JSON.stringify(readProjectionEmbeddingIdentity(database)));
    return hash.digest("hex");
  })();
}
