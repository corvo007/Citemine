import Database from "better-sqlite3";
import { connect } from "@lancedb/lancedb";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { z } from "zod";
import { elasticRequest } from "@/Services/Query/Search/ElasticClient";
import { objectTypeSchema, sourceModeSchema, viewTypeSchema } from "@/Types/Retrieval";
import { sqliteProjectionFingerprint } from "@/Services/Query/Search/ProjectionFingerprint";

export const DIMENSIONS = 4096;
export const indexNameSchema = z.string().regex(/^citemine-es-experiment-[a-z0-9-]+$/);
export const aliasNameSchema = z.string().regex(/^citemine-es-experiment(?:-[a-z0-9-]+)?$/);
export const embeddingSettingsSchema = z.object({
  active_embedding_table: z.string().min(1),
  embedded_with_model: z.string().min(1),
  embedded_with_dimensions: z.literal(DIMENSIONS),
});
export const baseDocumentSchema = z.object({
  view_id: z.string().min(1),
  object_id: z.string().min(1),
  work_id: z.string().min(1),
  object_type: objectTypeSchema,
  view_type: viewTypeSchema,
  content: z.string(),
  page_num: z.number().int().nullable(),
  caption: z.string().nullable(),
  source_mode: sourceModeSchema,
  library_ids: z.array(z.string()),
  title: z.string().nullable(),
  year: z.number().int().nullable(),
  citation_count: z.number().int().nullable(),
  source_quality: z.number().int().nullable(),
  is_retracted: z.boolean(),
  language: z.string().nullable(),
  paper_type: z.string().nullable(),
  journal: z.string().nullable(),
});
export const vectorPartSchema = z.object({
  part_id: z.string().min(1),
  vector_hash: z.string().length(64),
  vector: z.array(z.number()).length(DIMENSIONS),
});
export const documentSchema = baseDocumentSchema.extend({
  content_hash: z.string().length(64),
  projection_hash: z.string().length(64),
  vector_parts: z.array(vectorPartSchema),
});
export type BaseDocument = z.infer<typeof baseDocumentSchema>;
export type ProjectionDocument = z.infer<typeof documentSchema>;

export function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function fileSha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export function openSnapshot(path: string): Database.Database {
  const fullPath = resolve(path);
  if (!existsSync(join(fullPath, "app.db")) || !existsSync(join(fullPath, "lancedb"))) {
    throw new Error("Snapshot must contain app.db and lancedb; create an explicit frozen snapshot first");
  }
  // Never import DB/Client or Seed here: both can mutate application data on import.
  const db = new Database(join(fullPath, "app.db"), { readonly: true, fileMustExist: true });
  db.pragma("query_only = ON");
  return db;
}

export function createSpool(path: string): Database.Database {
  if (existsSync(path)) throw new Error(`Refusing to overwrite existing spool: ${path}`);
  const db = new Database(path);
  db.pragma("journal_mode = DELETE");
  db.pragma("cache_size = -32768");
  db.exec(`CREATE TABLE vectors (
    view_id TEXT NOT NULL, part_id TEXT NOT NULL, vector_hash TEXT NOT NULL,
    vector BLOB NOT NULL, PRIMARY KEY(view_id, part_id)
  ) WITHOUT ROWID;
  CREATE TABLE documents (
    view_id TEXT PRIMARY KEY, projection_hash TEXT NOT NULL, document_json TEXT NOT NULL,
    vector_count INTEGER NOT NULL
  ) WITHOUT ROWID;`);
  return db;
}

export function vectorBytes(values: ArrayLike<number>, label: string): Buffer {
  if (values.length !== DIMENSIONS)
    throw new Error(`${label}: vector dimension ${values.length}, expected ${DIMENSIONS}`);
  const buffer = Buffer.allocUnsafe(DIMENSIONS * 4);
  let nonzero = false;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value === undefined || !Number.isFinite(value)) throw new Error(`${label}: nonfinite vector component ${i}`);
    const float = Math.fround(value);
    if (!Number.isFinite(float)) throw new Error(`${label}: component ${i} overflows float32`);
    if (float !== 0) nonzero = true;
    buffer.writeFloatLE(float, i * 4);
  }
  if (!nonzero) throw new Error(`${label}: zero vector cannot use cosine similarity`);
  return buffer;
}

export function projectionHash(base: BaseDocument, parts: { part_id: string; vector_hash: string }[]): string {
  // Explicit schema order and sorted parts make the hash independent of JSON object key order.
  return sha256(JSON.stringify({ ...baseDocumentSchema.parse(base), vector_parts: parts }));
}

const viewRowSchema = baseDocumentSchema.omit({ library_ids: true, is_retracted: true }).extend({
  is_retracted: z.number().int().nullable(),
  object_work_id: z.string(),
});
const libraryRowSchema = z.object({ library_id: z.string() });
const vectorSpoolSchema = z.object({ part_id: z.string(), vector_hash: z.string(), vector: z.instanceof(Buffer) });

export function* projectedDocuments(
  source: Database.Database,
  spool: Database.Database,
): Generator<ProjectionDocument> {
  const libraries = source.prepare("SELECT library_id FROM library_works WHERE work_id = ? ORDER BY library_id");
  const vectors = spool.prepare("SELECT part_id, vector_hash, vector FROM vectors WHERE view_id = ? ORDER BY part_id");
  const views = source.prepare(`SELECT
    rv.id AS view_id, rv.object_id, rv.work_id, COALESCE(rv.object_type, eo.object_type) AS object_type,
    rv.view_type, rv.content, rv.page_num, eo.caption, eo.work_id AS object_work_id,
    w.source_mode, w.title, w.year, w.citation_count, w.source_quality, w.is_retracted,
    w.language, w.paper_type, w.journal
    FROM retrieval_views rv JOIN evidence_objects eo ON eo.id = rv.object_id
    JOIN works w ON w.id = rv.work_id ORDER BY rv.id`);
  let previousId = "";
  for (const raw of views.iterate()) {
    const row = viewRowSchema.parse(raw);
    if (row.view_id <= previousId) throw new Error(`Duplicate or unordered view ID: ${row.view_id}`);
    previousId = row.view_id;
    if (row.work_id !== row.object_work_id) throw new Error(`View/object work mismatch: ${row.view_id}`);
    const base = baseDocumentSchema.parse({
      ...row,
      is_retracted: row.is_retracted === 1,
      library_ids: libraries.all(row.work_id).map((value) => libraryRowSchema.parse(value).library_id),
    });
    const parts = vectors.all(row.view_id).map((rawPart) => {
      const part = vectorSpoolSchema.parse(rawPart);
      if (part.vector.length !== DIMENSIONS * 4) throw new Error(`Invalid spooled vector: ${row.view_id}`);
      const values = Array.from({ length: DIMENSIONS }, (_, i) => part.vector.readFloatLE(i * 4));
      return { part_id: part.part_id, vector_hash: part.vector_hash, vector: values };
    });
    yield documentSchema.parse({
      ...base,
      content_hash: sha256(base.content),
      projection_hash: projectionHash(
        base,
        parts.map(({ part_id, vector_hash }) => ({ part_id, vector_hash })),
      ),
      vector_parts: parts,
    });
  }
}

export function experimentMapping() {
  const keyword = { type: "keyword" };
  return {
    settings: {
      number_of_shards: 1,
      number_of_replicas: 0,
      refresh_interval: "-1",
      "index.mapping.exclude_source_vectors": false,
    },
    mappings: {
      dynamic: "strict",
      properties: {
        view_id: keyword,
        object_id: keyword,
        work_id: keyword,
        object_type: keyword,
        view_type: keyword,
        content: { type: "text", analyzer: "standard" },
        page_num: { type: "integer" },
        caption: { type: "text", index: false },
        source_mode: keyword,
        library_ids: keyword,
        title: { type: "text", analyzer: "standard" },
        year: { type: "integer" },
        citation_count: { type: "integer" },
        source_quality: { type: "integer" },
        is_retracted: { type: "boolean" },
        language: keyword,
        paper_type: keyword,
        journal: keyword,
        content_hash: keyword,
        projection_hash: keyword,
        vector_parts: {
          type: "nested",
          properties: {
            part_id: keyword,
            vector_hash: keyword,
            vector: {
              type: "dense_vector",
              dims: DIMENSIONS,
              similarity: "cosine",
              index: true,
              index_options: { type: "int8_hnsw" },
            },
          },
        },
      },
    },
  };
}

const bulkItemSchema = z.object({
  create: z.object({ _id: z.string(), status: z.number(), error: z.unknown().optional() }),
});
const bulkResponseSchema = z.object({ errors: z.boolean(), items: z.array(bulkItemSchema) });

export async function checkedBulk(index: string, documents: ProjectionDocument[], signal?: AbortSignal): Promise<void> {
  if (documents.length === 0) return;
  const body = documents
    .map((doc) => `${JSON.stringify({ create: { _index: index, _id: doc.view_id } })}\n${JSON.stringify(doc)}\n`)
    .join("");
  const response = bulkResponseSchema.parse(
    await elasticRequest("/_bulk", { method: "POST", body, contentType: "application/x-ndjson", signal }),
  );
  if (response.items.length !== documents.length)
    throw new Error(`Bulk returned ${response.items.length} items for ${documents.length} documents`);
  for (const [i, item] of response.items.entries()) {
    if (item.create._id !== documents[i]?.view_id || item.create.status !== 201 || item.create.error !== undefined) {
      throw new Error(`Bulk create failed at item ${i}: ${JSON.stringify(item.create)}`);
    }
  }
  if (response.errors) throw new Error("Bulk reported errors despite successful item statuses");
}

export const countSchema = z.object({ count: z.number().int().nonnegative() });
export const manifestSchema = z.object({
  format_version: z.literal(1),
  index: indexNameSchema,
  snapshot_path: z.string(),
  sqlite_sha256: z.string().length(64),
  spool_path: z.string(),
  source_manifest: z.object({
    projection_version: z.literal(1),
    status: z.literal("verified"),
    sqlite_fingerprint: z.string().length(64),
    embedding_table: z.string(),
    embedding_model: z.string(),
    embedding_dimensions: z.literal(DIMENSIONS),
    lance_version: z.number().int(),
    lance_row_count: z.number().int(),
    view_count: z.number().int(),
  }),
  projected_sha256: z.string().length(64),
  vector_rows_sha256: z.string().length(64),
  missing_vector_views: z.number().int(),
  multiple_vector_views: z.number().int(),
  created_at: z.string(),
  verified_at: z.string().optional(),
  published_alias: z.string().optional(),
});
export type ProjectionManifest = z.infer<typeof manifestSchema>;

/** Shared verification needs the source binding, not a particular projection codec. */
export const verificationManifestSchema = manifestSchema.extend({
  source_manifest: manifestSchema.shape.source_manifest.omit({ projection_version: true }),
});
export type VerificationManifest = z.infer<typeof verificationManifestSchema>;

const searchResponseSchema = z.object({
  timed_out: z.boolean(),
  _shards: z.object({ failed: z.number().int() }),
  pit_id: z.string().optional(),
  hits: z.object({
    hits: z.array(
      z.object({ _id: z.string(), _source: z.unknown(), sort: z.array(z.union([z.string(), z.number()])) }),
    ),
  }),
});

export async function verifyProjection(manifest: ProjectionManifest, signal?: AbortSignal) {
  return verifyProjectionWithCodec(
    manifest,
    {
      parse: (value) => documentSchema.parse(value),
      hash: (doc, parts) => projectionHash(baseDocumentSchema.parse(doc), parts),
    },
    signal,
  );
}

export async function verifyProjectionWithCodec<T extends ProjectionDocument>(
  manifest: VerificationManifest,
  codec: {
    parse: (value: unknown) => T;
    hash: (document: T, parts: Pick<z.infer<typeof vectorPartSchema>, "part_id" | "vector_hash">[]) => string;
  },
  signal?: AbortSignal,
) {
  const spool = new Database(manifest.spool_path, { readonly: true, fileMustExist: true });
  const expected = spool.prepare("SELECT projection_hash, vector_count FROM documents WHERE view_id = ?");
  const originalVector = spool.prepare(
    "SELECT part_id, vector_hash, vector FROM vectors WHERE view_id = ? AND part_id = ?",
  );
  const expectedSchema = z.object({ projection_hash: z.string(), vector_count: z.number().int() });
  let pit = z
    .object({ id: z.string() })
    .parse(await elasticRequest(`/${manifest.index}/_pit?keep_alive=5m`, { method: "POST", signal })).id;
  let after: (string | number)[] | undefined;
  let parentCount = 0;
  let vectorCount = 0;
  let signedZeroNormalizedComponents = 0;
  let signedZeroNormalizedVectors = 0;
  let lastId = "";
  const totalHash = createHash("sha256");
  try {
    for (;;) {
      const response = searchResponseSchema.parse(
        await elasticRequest("/_search", {
          method: "POST",
          signal,
          body: {
            size: 64,
            pit: { id: pit, keep_alive: "5m" },
            sort: [{ view_id: "asc" }],
            ...(after === undefined ? {} : { search_after: after }),
            track_total_hits: false,
            query: { match_all: {} },
          },
        }),
      );
      if (response.timed_out || response._shards.failed !== 0)
        throw new Error("Incomplete Elasticsearch verification response");
      if (response.pit_id !== undefined) pit = response.pit_id;
      if (response.hits.hits.length === 0) break;
      for (const hit of response.hits.hits) {
        const doc = codec.parse(hit._source);
        if (hit._id !== doc.view_id || doc.view_id <= lastId)
          throw new Error(`Duplicate, unordered or mismatched ES view: ${hit._id}`);
        lastId = doc.view_id;
        const expectedRow = expectedSchema.parse(expected.get(doc.view_id));
        if (doc.content_hash !== sha256(doc.content)) throw new Error(`Content hash mismatch: ${doc.view_id}`);
        const parts = [...doc.vector_parts].sort((a, b) => a.part_id.localeCompare(b.part_id));
        const uniquePartIds = new Set(parts.map((part) => part.part_id));
        if (uniquePartIds.size !== parts.length) throw new Error(`Duplicate vector part: ${doc.view_id}`);
        for (const part of parts) {
          const actualBytes = vectorBytes(part.vector, `${doc.view_id}/${part.part_id}`);
          if (sha256(actualBytes) !== part.vector_hash) {
            const original = vectorSpoolSchema.parse(originalVector.get(doc.view_id, part.part_id));
            if (
              original.vector_hash !== part.vector_hash ||
              sha256(original.vector) !== part.vector_hash ||
              original.vector.length !== actualBytes.length
            ) {
              throw new Error(`Original vector provenance mismatch: ${doc.view_id}/${part.part_id}`);
            }
            // JSON.stringify(-0) is 0. Permit only the zero sign bit to change;
            // every nonzero float32 bit and the original stored byte hash remain exact.
            let normalized = 0;
            for (let offset = 0; offset < actualBytes.length; offset += 4) {
              if (original.vector.readUInt32LE(offset) === actualBytes.readUInt32LE(offset)) continue;
              if (original.vector.readFloatLE(offset) !== 0 || actualBytes.readFloatLE(offset) !== 0) {
                throw new Error(`Vector bytes mismatch: ${doc.view_id}/${part.part_id} component ${offset / 4}`);
              }
              normalized++;
            }
            signedZeroNormalizedComponents += normalized;
            signedZeroNormalizedVectors++;
          }
        }
        const actualHash = codec.hash(
          doc,
          parts.map(({ part_id, vector_hash }) => ({ part_id, vector_hash })),
        );
        if (
          doc.projection_hash !== actualHash ||
          actualHash !== expectedRow.projection_hash ||
          parts.length !== expectedRow.vector_count
        )
          throw new Error(`Projection mismatch: ${doc.view_id}`);
        totalHash.update(`${doc.view_id}\t${actualHash}\n`);
        parentCount++;
        vectorCount += parts.length;
      }
      after = response.hits.hits.at(-1)?.sort;
      if (parentCount % 4096 === 0)
        console.log(JSON.stringify({ stage: "verify", views: parentCount, vectors: vectorCount }));
    }
    const count = countSchema.parse(await elasticRequest(`/${manifest.index}/_count`, { signal })).count;
    const nested = z.object({ aggregations: z.object({ vectors: z.object({ doc_count: z.number().int() }) }) }).parse(
      await elasticRequest(`/${manifest.index}/_search`, {
        method: "POST",
        body: { size: 0, aggs: { vectors: { nested: { path: "vector_parts" } } } },
        signal,
      }),
    ).aggregations.vectors.doc_count;
    if (
      count !== parentCount ||
      parentCount !== manifest.source_manifest.view_count ||
      nested !== vectorCount ||
      vectorCount !== manifest.source_manifest.lance_row_count
    )
      throw new Error(
        `Count mismatch: ${JSON.stringify({ count, parentCount, nested, vectorCount, expected: manifest.source_manifest })}`,
      );
    const projectedHash = totalHash.digest("hex");
    if (projectedHash !== manifest.projected_sha256) throw new Error("Whole-projection SHA256 mismatch");
    return {
      verified_at: new Date().toISOString(),
      parent_count: parentCount,
      nested_vector_count: vectorCount,
      projected_sha256: projectedHash,
      full_vector_source_verified: true,
      vector_comparison:
        "Exact float32 bytes except signed zero; original byte hashes retained in spool and projection metadata",
      signed_zero_normalized_components: signedZeroNormalizedComponents,
      signed_zero_normalized_vectors: signedZeroNormalizedVectors,
    };
  } finally {
    spool.close();
    await elasticRequest("/_pit", { method: "DELETE", body: { id: pit } });
  }
}

export async function assertProjectionSnapshot(manifest: VerificationManifest): Promise<void> {
  const source = openSnapshot(manifest.snapshot_path);
  try {
    if (
      (await fileSha256(join(manifest.snapshot_path, "app.db"))) !== manifest.sqlite_sha256 ||
      sqliteProjectionFingerprint(source) !== manifest.source_manifest.sqlite_fingerprint
    ) {
      throw new Error("SQLite snapshot identity changed; projection cannot be published");
    }
    const connection = await connect(join(manifest.snapshot_path, "lancedb"));
    const table = await connection.openTable(manifest.source_manifest.embedding_table);
    if (
      (await table.version()) !== manifest.source_manifest.lance_version ||
      (await table.countRows()) !== manifest.source_manifest.lance_row_count
    ) {
      throw new Error("Lance snapshot identity changed; projection cannot be published");
    }
  } finally {
    source.close();
  }
}

/** Initial backfill and recovery share the same full verification/publication gate. */
export async function verifyAndPublishProjection(
  manifest: ProjectionManifest,
  requestedAlias?: string,
  signal?: AbortSignal,
) {
  const alias = requestedAlias === undefined ? undefined : aliasNameSchema.parse(requestedAlias);
  await assertProjectionSnapshot(manifest);
  await elasticRequest(`/${manifest.index}/_refresh`, { method: "POST", signal });
  const proof = await verifyProjection(manifest, signal);
  await assertProjectionSnapshot(manifest);
  signal?.throwIfAborted();
  const acknowledged = z.object({ acknowledged: z.literal(true) });
  acknowledged.parse(
    await elasticRequest(`/${manifest.index}/_mapping`, {
      method: "PUT",
      body: { _meta: { source_manifest: manifest.source_manifest } },
      signal,
    }),
  );
  acknowledged.parse(
    await elasticRequest(`/${manifest.index}/_settings`, {
      method: "PUT",
      body: { index: { refresh_interval: "1s" } },
      signal,
    }),
  );
  if (alias !== undefined) {
    const aliasesSchema = z.array(z.object({ alias: z.string(), index: z.string() }));
    const oldAliases = aliasesSchema.parse(await elasticRequest(`/_cat/aliases/${alias}?format=json`, { signal }));
    const actions = [
      ...oldAliases.map((old) => ({ remove: { index: old.index, alias, must_exist: true } })),
      { add: { index: manifest.index, alias } },
    ];
    z.object({ acknowledged: z.literal(true), errors: z.literal(false).optional() }).parse(
      await elasticRequest("/_aliases", { method: "POST", body: { actions }, signal }),
    );
    const current = aliasesSchema.parse(await elasticRequest(`/_cat/aliases/${alias}?format=json`, { signal }));
    if (current.length !== 1 || current[0]?.index !== manifest.index)
      throw new Error("Alias publication verification failed");
  }
  return {
    completed: manifestSchema.parse({
      ...manifest,
      verified_at: proof.verified_at,
      ...(alias === undefined ? {} : { published_alias: alias }),
    }),
    proof,
  };
}
