import { connect } from "@lancedb/lancedb";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { elasticRequest } from "@/Services/Query/Search/ElasticClient";
import { sqliteProjectionFingerprint, sourceManifestSchema } from "@/Services/Query/Search/ProjectionFingerprint";
import {
  aliasNameSchema,
  checkedBulk,
  countSchema,
  createSpool,
  embeddingSettingsSchema,
  experimentMapping,
  fileSha256,
  indexNameSchema,
  manifestSchema,
  openSnapshot,
  projectedDocuments,
  sha256,
  vectorBytes,
  verifyAndPublishProjection,
  type ProjectionDocument,
} from "./es-projection";

const args = parseArgs({
  options: {
    snapshot: { type: "string" },
    index: { type: "string" },
    manifest: { type: "string" },
    alias: { type: "string" },
    "export-only": { type: "boolean", default: false },
  },
}).values;
if (args.snapshot === undefined || args.index === undefined || args.manifest === undefined) {
  throw new Error(
    "Usage: tsx scripts/es-backfill.ts --snapshot <frozen-data-dir> --index citemine-es-experiment-<generation> --manifest <new.json> [--alias citemine-es-experiment] [--export-only]",
  );
}
const snapshotPath = resolve(args.snapshot);
const manifestPath = resolve(args.manifest);
const index = indexNameSchema.parse(args.index);
const alias = args.alias === undefined ? undefined : aliasNameSchema.parse(args.alias);
if (existsSync(manifestPath) || existsSync(`${manifestPath}.pending`))
  throw new Error("Manifest already exists; use a new generation");
mkdirSync(dirname(manifestPath), { recursive: true });
const spoolPath = `${manifestPath}.spool.sqlite`;
const source = openSnapshot(snapshotPath);
const spool = createSpool(spoolPath);
const controller = new AbortController();
process.once("SIGINT", () =>
  controller.abort(new Error("Backfill interrupted; unpublished index and export retained")),
);
process.once("SIGTERM", () =>
  controller.abort(new Error("Backfill terminated; unpublished index and export retained")),
);
const signal = controller.signal;
const started = Date.now();
const acknowledgedSchema = z.object({ acknowledged: z.literal(true) });

try {
  const settings = embeddingSettingsSchema.parse(
    source
      .prepare(
        "SELECT active_embedding_table, embedded_with_model, embedded_with_dimensions FROM settings WHERE id = 1",
      )
      .get(),
  );
  const sourceFingerprint = sqliteProjectionFingerprint(source);
  const sqliteHash = await fileSha256(join(snapshotPath, "app.db"));
  const expectedViews = countSchema.parse(source.prepare("SELECT count(*) AS count FROM retrieval_views").get()).count;
  const connection = await connect(join(snapshotPath, "lancedb"));
  const table = await connection.openTable(settings.active_embedding_table);
  const version = await table.version();
  await table.checkout(version); // A pinned historical table is read-only in LanceDB.
  const expectedVectors = await table.countRows();
  const identities = source.prepare("SELECT work_id, object_id, view_type FROM retrieval_views WHERE id = ?");
  const identitySchema = z.object({ work_id: z.string(), object_id: z.string(), view_type: z.string() });
  const vectorRowSchema = z.object({
    id: z.string().min(1),
    workId: z.string().min(1),
    objectId: z.string().min(1),
    viewType: z.string(),
    // Arrow can be loaded through both ESM and CJS; its Vector constructors then differ.
    // Validate the iterable's actual numeric contents instead of constructor identity.
    vector: z
      .custom<Iterable<unknown>>(
        (value) =>
          typeof value === "object" &&
          value !== null &&
          Symbol.iterator in value &&
          typeof value[Symbol.iterator] === "function",
      )
      .transform((value) => Array.from(value))
      .pipe(z.array(z.number().finite()).length(4096)),
    _rowid: z.union([z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), z.bigint().nonnegative()]),
  });
  const insertVector = spool.prepare("INSERT INTO vectors(view_id,part_id,vector_hash,vector) VALUES(?,?,?,?)");
  let vectorCount = 0;
  console.log(
    JSON.stringify({
      stage: "export",
      index,
      source_views: expectedViews,
      source_vectors: expectedVectors,
      lance_version: version,
    }),
  );
  for await (const batch of table.query().select(["id", "workId", "objectId", "viewType", "vector"]).withRowId()) {
    signal.throwIfAborted();
    spool.transaction(() => {
      for (const raw of batch) {
        const row = vectorRowSchema.parse(raw);
        const identity = identitySchema.parse(identities.get(row.id));
        if (
          row.workId !== identity.work_id ||
          row.objectId !== identity.object_id ||
          row.viewType !== identity.view_type
        ) {
          throw new Error(`Lance vector identity mismatch or orphan: ${row.id}`);
        }
        const bytes = vectorBytes(row.vector, row.id);
        insertVector.run(row.id, `row-${String(row._rowid).padStart(20, "0")}`, sha256(bytes), bytes);
        vectorCount++;
      }
    })();
    if (vectorCount % 10000 < batch.numRows) console.log(JSON.stringify({ stage: "export", vectors: vectorCount }));
  }
  if (vectorCount !== expectedVectors)
    throw new Error(`Lance stream count mismatch: ${vectorCount} != ${expectedVectors}`);
  const vectorHash = createHash("sha256");
  const vectorDigestSchema = z.object({ view_id: z.string(), part_id: z.string(), vector_hash: z.string() });
  for (const raw of spool
    .prepare("SELECT view_id, part_id, vector_hash FROM vectors ORDER BY view_id, part_id")
    .iterate()) {
    const row = vectorDigestSchema.parse(raw);
    vectorHash.update(`${row.view_id}\t${row.part_id}\t${row.vector_hash}\n`);
  }

  // CREATE only: an existing generation is never deleted or overwritten.
  if (!args["export-only"])
    acknowledgedSchema.parse(await elasticRequest(`/${index}`, { method: "PUT", body: experimentMapping(), signal }));
  const insertDocument = spool.prepare(
    "INSERT INTO documents(view_id,projection_hash,document_json,vector_count) VALUES(?,?,?,?)",
  );
  const projectionDigest = createHash("sha256");
  let parents = 0;
  let missingVectors = 0;
  let multipleVectors = 0;
  let batch: ProjectionDocument[] = [];
  let batchBytes = 0;
  const flush = async () => {
    signal.throwIfAborted();
    if (!args["export-only"]) await checkedBulk(index, batch, signal);
    spool.transaction(() => {
      for (const document of batch) {
        const { vector_parts, ...base } = document;
        insertDocument.run(
          document.view_id,
          document.projection_hash,
          JSON.stringify({
            ...base,
            vector_parts: vector_parts.map(({ part_id, vector_hash }) => ({ part_id, vector_hash })),
          }),
          vector_parts.length,
        );
      }
    })();
    batch = [];
    batchBytes = 0;
  };
  for (const document of projectedDocuments(source, spool)) {
    signal.throwIfAborted();
    const bytes = Buffer.byteLength(JSON.stringify(document));
    if (batch.length > 0 && (batch.length >= 64 || batchBytes + bytes > 6 * 1024 * 1024)) await flush();
    batch.push(document);
    batchBytes += bytes;
    projectionDigest.update(`${document.view_id}\t${document.projection_hash}\n`);
    parents++;
    if (document.vector_parts.length === 0) missingVectors++;
    if (document.vector_parts.length > 1) multipleVectors++;
    if (parents % 4096 === 0)
      console.log(
        JSON.stringify({
          stage: args["export-only"] ? "project" : "index",
          views: parents,
          elapsed_seconds: (Date.now() - started) / 1000,
        }),
      );
  }
  await flush();
  if (parents !== expectedViews) throw new Error(`Projection JOIN lost views: ${parents} != ${expectedViews}`);
  if (
    sourceFingerprint !== sqliteProjectionFingerprint(source) ||
    sqliteHash !== (await fileSha256(join(snapshotPath, "app.db")))
  )
    throw new Error("SQLite snapshot changed during backfill");
  const latest = await connection.openTable(settings.active_embedding_table);
  if ((await latest.version()) !== version) throw new Error("Lance snapshot changed during backfill");
  const sourceManifest = sourceManifestSchema.parse({
    projection_version: 1,
    status: "verified",
    sqlite_fingerprint: sourceFingerprint,
    embedding_table: settings.active_embedding_table,
    embedding_model: settings.embedded_with_model,
    embedding_dimensions: settings.embedded_with_dimensions,
    lance_version: version,
    lance_row_count: expectedVectors,
    view_count: expectedViews,
  });
  const manifest = manifestSchema.parse({
    format_version: 1,
    index,
    snapshot_path: snapshotPath,
    sqlite_sha256: sqliteHash,
    spool_path: spoolPath,
    source_manifest: sourceManifest,
    projected_sha256: projectionDigest.digest("hex"),
    vector_rows_sha256: vectorHash.digest("hex"),
    missing_vector_views: missingVectors,
    multiple_vector_views: multipleVectors,
    created_at: new Date().toISOString(),
  });
  writeFileSync(`${manifestPath}.pending`, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  if (args["export-only"]) {
    console.log(
      JSON.stringify({
        stage: "export_complete_unpublished",
        pending_manifest: `${manifestPath}.pending`,
        views: parents,
        vectors: vectorCount,
      }),
    );
  } else {
    const { completed, proof } = await verifyAndPublishProjection(manifest, alias, signal);
    writeFileSync(`${manifestPath}.verification.json`, `${JSON.stringify(proof, null, 2)}\n`, { flag: "wx" });
    writeFileSync(`${manifestPath}.pending`, `${JSON.stringify(completed, null, 2)}\n`);
    renameSync(`${manifestPath}.pending`, manifestPath);
    console.log(
      JSON.stringify({
        stage: "complete",
        manifest: manifestPath,
        proof,
        elapsed_seconds: (Date.now() - started) / 1000,
      }),
    );
  }
} finally {
  source.close();
  spool.close();
}
