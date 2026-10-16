import Database from "better-sqlite3";
import { connect } from "@lancedb/lancedb";
import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { elasticRequest } from "@/Services/Query/Search/ElasticClient";
import {
  assertProjectionSnapshot,
  checkedBulk,
  fileSha256,
  manifestSchema,
  openSnapshot,
  projectedDocuments,
  sha256,
  verifyProjectionWithCodec,
} from "./es-projection";
import {
  EVIDENCE_ALIAS,
  assertEvidencePolicy,
  completedEmbeddingFingerprint,
  createEvidenceProjector,
  currentEvidencePolicy,
  evidenceManifestSchema,
  evidenceMapping,
  evidenceMappingHash,
  evidenceProjectionHash,
  type EvidenceDocument,
  projectionImplementationHash,
  readEvidenceIndexState,
} from "./es-evidence-projection";

const args = parseArgs({
  options: {
    baseline: { type: "string" },
    snapshot: { type: "string" },
    index: { type: "string" },
    manifest: { type: "string" },
    "export-only": { type: "boolean", default: false },
  },
}).values;
const baselinePath = resolve(z.string().parse(args.baseline));
const manifestPath = resolve(z.string().parse(args.manifest));
const snapshotPath = resolve(z.string().parse(args.snapshot));
const index = evidenceManifestSchema.shape.index.parse(args.index);
const baseline = manifestSchema.parse(JSON.parse(readFileSync(baselinePath, "utf8")));
if (baseline.verified_at === undefined || baseline.published_alias === undefined)
  throw new Error("A fully verified, published baseline manifest is required");
if (snapshotPath === resolve(baseline.snapshot_path)) throw new Error("Use a dedicated experiment clone");
if (existsSync(manifestPath) || existsSync(`${manifestPath}.pending`)) throw new Error("Use a new manifest generation");
const spoolPath = `${manifestPath}.spool.sqlite`;
mkdirSync(dirname(manifestPath), { recursive: true });
const controller = new AbortController();
process.once("SIGINT", () => controller.abort(new Error("Evidence backfill interrupted; unpublished export retained")));
process.once("SIGTERM", () => controller.abort(new Error("Evidence backfill terminated; unpublished export retained")));
const signal = controller.signal;
const ack = z.object({ acknowledged: z.literal(true) });
const aliasesSchema = z.array(z.object({ alias: z.string(), index: z.string() }));
const aliases = async () =>
  aliasesSchema
    .parse(await elasticRequest("/_cat/aliases?format=json", { signal }))
    .sort((a, b) => `${a.alias}/${a.index}`.localeCompare(`${b.alias}/${b.index}`));
const started = Date.now();

await assertProjectionSnapshot(baseline);
await assertProjectionSnapshot({ ...baseline, snapshot_path: snapshotPath });
const oldAliases = args["export-only"] ? [] : await aliases();
if (oldAliases.some((item) => item.alias === EVIDENCE_ALIAS))
  throw new Error("Evidence alias already exists; refusing replacement");
copyFileSync(baseline.spool_path, spoolPath, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
const source = openSnapshot(snapshotPath);
const guardSource = openSnapshot(snapshotPath);
const originalSpool = new Database(baseline.spool_path, { readonly: true, fileMustExist: true });
const spool = new Database(spoolPath, { fileMustExist: true });
const policy = currentEvidencePolicy();
const implementationHash = projectionImplementationHash();
const fingerprint = completedEmbeddingFingerprint(source);
const sourceVersion = guardSource.pragma("data_version", { simple: true });
const connection = await connect(join(snapshotPath, "lancedb"));
const table = await connection.openTable(baseline.source_manifest.embedding_table);
async function unchanged() {
  signal.throwIfAborted();
  assertEvidencePolicy(policy);
  if (projectionImplementationHash() !== implementationHash) throw new Error("Projection code changed during backfill");
  if (
    guardSource.pragma("data_version", { simple: true }) !== sourceVersion ||
    completedEmbeddingFingerprint(guardSource) !== fingerprint
  )
    throw new Error("Experiment source changed during backfill");
  await table.checkoutLatest();
  if ((await table.version()) !== baseline.source_manifest.lance_version) throw new Error("Lance version changed");
}
try {
  const vectorDigest = createHash("sha256");
  const vectorRow = z.object({
    view_id: z.string(),
    part_id: z.string(),
    vector_hash: z.string(),
    vector: z.instanceof(Buffer),
  });
  let vectors = 0;
  for (const raw of spool
    .prepare("SELECT view_id, part_id, vector_hash, vector FROM vectors ORDER BY view_id, part_id")
    .iterate()) {
    signal.throwIfAborted();
    const row = vectorRow.parse(raw);
    if (row.vector.length !== 4096 * 4 || sha256(row.vector) !== row.vector_hash)
      throw new Error(`Invalid baseline vector ${row.view_id}`);
    vectorDigest.update(`${row.view_id}\t${row.part_id}\t${row.vector_hash}\n`);
    vectors++;
  }
  if (
    vectors !== baseline.source_manifest.lance_row_count ||
    vectorDigest.digest("hex") !== baseline.vector_rows_sha256
  )
    throw new Error("Copied baseline vector digest/count mismatch");
  spool.exec("DELETE FROM documents");
  if (!args["export-only"])
    ack.parse(await elasticRequest(`/${index}`, { method: "PUT", body: evidenceMapping(), signal }));
  const mappingHash = args["export-only"] ? null : await evidenceMappingHash(index, signal);
  const projector = createEvidenceProjector(source);
  const insert = spool.prepare(
    "INSERT INTO documents(view_id,projection_hash,document_json,vector_count) VALUES(?,?,?,?)",
  );
  const oldDocument = originalSpool.prepare("SELECT projection_hash FROM documents WHERE view_id = ?");
  const oldDocumentSchema = z.object({ projection_hash: z.string() });
  const digest = createHash("sha256"),
    baselineDigest = createHash("sha256");
  let parents = 0,
    missing = 0,
    multiple = 0,
    bytes = 0;
  let batch: EvidenceDocument[] = [];
  const distribution: Record<string, number> = {};
  const count = (key: string) => {
    distribution[key] = (distribution[key] ?? 0) + 1;
  };
  async function flush() {
    await unchanged();
    if (!args["export-only"]) await checkedBulk(index, batch, signal);
    spool.transaction(() => {
      for (const document of batch) {
        const { vector_parts, ...base } = document;
        insert.run(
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
    bytes = 0;
  }
  for (const old of projectedDocuments(source, spool)) {
    signal.throwIfAborted();
    if (oldDocumentSchema.parse(oldDocument.get(old.view_id)).projection_hash !== old.projection_hash)
      throw new Error(`Source projection differs from verified baseline: ${old.view_id}`);
    baselineDigest.update(`${old.view_id}\t${old.projection_hash}\n`);
    const doc = projector.project(old),
      size = Buffer.byteLength(JSON.stringify(doc));
    if (batch.length > 0 && (batch.length >= 64 || bytes + size > 6 * 1024 * 1024)) await flush();
    batch.push(doc);
    bytes += size;
    digest.update(`${doc.view_id}\t${doc.projection_hash}\n`);
    parents++;
    if (doc.vector_parts.length === 0) missing++;
    if (doc.vector_parts.length > 1) multiple++;
    count(`body_source:${doc.body_source}`);
    count(`body_reason:${doc.body_reason}`);
    count(`eligibility:${doc.eligibility_reason}`);
    if (doc.evidence_eligible && !doc.runtime_eligible) count(`eligible_runtime_rejected:${doc.eligibility_reason}`);
    if (parents % 4096 === 0)
      console.log(JSON.stringify({ stage: "evidence-index", views: parents, elapsed_ms: Date.now() - started }));
  }
  await flush();
  if (parents !== baseline.source_manifest.view_count || baselineDigest.digest("hex") !== baseline.projected_sha256)
    throw new Error("Source baseline projection digest/count mismatch");
  await assertProjectionSnapshot({ ...baseline, snapshot_path: snapshotPath });
  const manifest = evidenceManifestSchema.parse({
    ...baseline,
    index,
    snapshot_path: snapshotPath,
    spool_path: spoolPath,
    source_manifest: { ...baseline.source_manifest, projection_version: 2 },
    policy,
    completed_embedding_fingerprint: fingerprint,
    baseline_manifest_sha256: await fileSha256(baselinePath),
    baseline_index: baseline.index,
    mapping_sha256: mappingHash,
    projected_sha256: digest.digest("hex"),
    index_state: null,
    projection_code_sha256: implementationHash,
    missing_vector_views: missing,
    multiple_vector_views: multiple,
    created_at: new Date().toISOString(),
    published_alias: undefined,
    verified_at: undefined,
  });
  writeFileSync(`${manifestPath}.pending`, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  writeFileSync(`${manifestPath}.distribution.json`, JSON.stringify(distribution, null, 2) + "\n", { flag: "wx" });
  if (args["export-only"]) {
    console.log(JSON.stringify({ stage: "evidence-export-only", views: parents, vectors }));
  } else {
    ack.parse(
      await elasticRequest(`/${index}/_settings`, { method: "PUT", signal, body: { index: { "blocks.write": true } } }),
    );
    await elasticRequest(`/${index}/_refresh`, { method: "POST", signal });
    const proof = await verifyProjectionWithCodec(
      manifest,
      { parse: projector.parse, hash: evidenceProjectionHash },
      signal,
    );
    await unchanged();
    await assertProjectionSnapshot(manifest);
    if ((await evidenceMappingHash(index, signal)) !== manifest.mapping_sha256)
      throw new Error("Mapping changed during backfill");
    const publishedState = await readEvidenceIndexState(index, signal);
    if (publishedState.documents !== parents + vectors) throw new Error("Physical index document count mismatch");
    if (JSON.stringify(await aliases()) !== JSON.stringify(oldAliases))
      throw new Error("Alias state changed during build");
    ack.parse(
      await elasticRequest(`/${index}/_mapping`, {
        method: "PUT",
        signal,
        body: {
          _meta: {
            source_manifest: manifest.source_manifest,
            evidence_policy: policy,
            completed_embedding_fingerprint: fingerprint,
            vector_rows_sha256: manifest.vector_rows_sha256,
            projected_sha256: manifest.projected_sha256,
          },
        },
      }),
    );
    ack.parse(
      await elasticRequest(`/${index}/_settings`, {
        method: "PUT",
        signal,
        body: { index: { refresh_interval: "1s" } },
      }),
    );
    ack.parse(
      await elasticRequest("/_aliases", {
        method: "POST",
        signal,
        body: {
          actions: [{ add: { index, alias: EVIDENCE_ALIAS } }],
        },
      }),
    );
    const after = await aliases();
    if (
      after.filter((item) => item.alias === EVIDENCE_ALIAS).length !== 1 ||
      after.find((item) => item.alias === EVIDENCE_ALIAS)?.index !== index ||
      JSON.stringify(after.filter((item) => item.alias !== EVIDENCE_ALIAS)) !== JSON.stringify(oldAliases)
    )
      throw new Error("Publication altered an unrelated alias or failed");
    const completed = evidenceManifestSchema.parse({
      ...manifest,
      verified_at: proof.verified_at,
      published_alias: EVIDENCE_ALIAS,
      index_state: publishedState,
    });
    if (JSON.stringify(await readEvidenceIndexState(index, signal)) !== JSON.stringify(publishedState))
      throw new Error("Index state changed during publication");
    writeFileSync(
      `${manifestPath}.verification.json`,
      JSON.stringify(
        { ...proof, source_fields_recomputed: true, old_aliases: oldAliases, new_aliases: after, distribution },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    writeFileSync(`${manifestPath}.pending`, JSON.stringify(completed, null, 2) + "\n");
    renameSync(`${manifestPath}.pending`, manifestPath);
    console.log(
      JSON.stringify({
        stage: "evidence-complete",
        manifest: manifestPath,
        views: parents,
        vectors,
        elapsed_ms: Date.now() - started,
      }),
    );
  }
} finally {
  source.close();
  guardSource.close();
  originalSpool.close();
  spool.close();
}
