import { z } from "zod";
import { sqlite, getLanceDb } from "@/DB/Client";
import {
  elasticRequest,
  getElasticConfig,
  isElasticBackend,
  ElasticSearchError,
} from "@/Services/Query/Search/ElasticClient";
import {
  readProjectionEmbeddingIdentity,
  sourceManifestSchema,
  sqliteProjectionFingerprint,
} from "@/Services/Query/Search/ProjectionFingerprint";

const mappingSchema = z.record(
  z.string(),
  z.object({
    mappings: z.object({ _meta: z.object({ source_manifest: sourceManifestSchema }) }),
  }),
);
const changesSchema = z.object({ changes: z.number() });
let cached = { key: "", fingerprint: "" };

export function assertCorpusMutationSupported(operation: string): void {
  if (isElasticBackend()) {
    throw new ElasticSearchError(
      `${operation} changes the research corpus. The Elasticsearch experiment uses a frozen snapshot; use the legacy backend for corpus changes and rebuild the projection afterwards.`,
    );
  }
}

/** Frozen experiment: reject source/model/Lance changes until a verified re-backfill. */
export async function assertElasticProjectionFresh(signal?: AbortSignal): Promise<string> {
  if (!isElasticBackend()) return "legacy";
  signal?.throwIfAborted();
  const { index, url } = getElasticConfig();
  const mapping = mappingSchema.parse(await elasticRequest(`/${index}/_mapping`, { signal }));
  const entries = Object.values(mapping);
  if (entries.length !== 1 || entries[0] === undefined)
    throw new ElasticSearchError("ES read alias must resolve to one verified index");
  const manifest = entries[0].mappings._meta.source_manifest;
  const identity = readProjectionEmbeddingIdentity(sqlite);
  if (
    identity.embedding_table !== manifest.embedding_table ||
    identity.embedding_model !== manifest.embedding_model ||
    identity.embedding_dimensions !== manifest.embedding_dimensions ||
    identity.query_embedding.model !== manifest.embedding_model ||
    identity.query_embedding.dimensions !== manifest.embedding_dimensions
  ) {
    throw new ElasticSearchError("ES projection embedding identity is stale; rebuild the experimental index");
  }
  const lance = await getLanceDb();
  const table = await lance.openTable(identity.embedding_table);
  const version = await table.version();
  if (version !== manifest.lance_version)
    throw new ElasticSearchError("ES projection vector snapshot is stale; rebuild the experimental index");
  const changes = changesSchema.parse(sqlite.prepare("SELECT total_changes() AS changes").get()).changes;
  const dataVersion = z.number().parse(sqlite.pragma("data_version", { simple: true }));
  const key = `${dataVersion}:${changes}:${sqlite.inTransaction}`;
  // Rollback does not change total_changes/data_version: never cache uncommitted source state.
  if (!sqlite.inTransaction && cached.key !== key) cached = { key, fingerprint: sqliteProjectionFingerprint(sqlite) };
  const fingerprint = sqlite.inTransaction ? sqliteProjectionFingerprint(sqlite) : cached.fingerprint;
  signal?.throwIfAborted();
  if (fingerprint !== manifest.sqlite_fingerprint) {
    cached = { key: "", fingerprint: "" };
    throw new ElasticSearchError(
      "ES projection source snapshot is stale; rebuild after ingestion, edits, or library membership changes",
    );
  }
  return `elasticsearch:${url}:${Object.keys(mapping)[0]}:${manifest.sqlite_fingerprint}:${version}`;
}

export async function withFreshElasticProjection<T>(search: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    const identity = await assertElasticProjectionFresh(signal);
    const result = await search();
    if ((await assertElasticProjectionFresh(signal)) !== identity) {
      throw new ElasticSearchError("ES projection generation changed during retrieval; retry the query");
    }
    return result;
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof ElasticSearchError || (cause instanceof Error && cause.name === "AbortError")) throw cause;
    throw new ElasticSearchError("Elasticsearch projection could not be verified or searched", false, { cause });
  }
}
