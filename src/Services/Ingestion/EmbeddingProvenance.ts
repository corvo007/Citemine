import { z } from "zod";
import { sqlite, getLanceDb } from "@/DB/Client";
import { getReadTableName } from "@/Lib/EmbeddingTableRouter";
import { ConflictError } from "@/Lib/ApiError";
import {
  createEmbeddingIdentity,
  embeddingIdentitySchema,
  embeddingIdentityFingerprint,
  type EmbeddingIdentity,
} from "@/Lib/EmbeddingIdentity";
import type { EmbeddingConfig } from "@/Types/Settings";

/** Additive migration only; existing vectors deliberately receive no identity. */
export function ensureEmbeddingProvenanceSchema(): void {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS embedding_provenance (
    table_name TEXT PRIMARY KEY,
    identity_json TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    completed_at TEXT NOT NULL
  )`);
}

const provenanceRowSchema = z.object({ identity_json: z.string(), fingerprint: z.string() });

export function readCompletedEmbeddingIdentity(tableName = getReadTableName()): EmbeddingIdentity | null {
  const exists = sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'embedding_provenance'")
    .get();
  if (exists == null) return null; // Frozen legacy snapshots remain readable without migration.
  const raw = sqlite
    .prepare("SELECT identity_json, fingerprint FROM embedding_provenance WHERE table_name = ?")
    .get(tableName);
  if (raw == null) return null;
  const row = provenanceRowSchema.safeParse(raw);
  if (!row.success) return null;
  try {
    const identity = embeddingIdentitySchema.parse(JSON.parse(row.data.identity_json));
    return embeddingIdentityFingerprint(identity) === row.data.fingerprint ? identity : null;
  } catch {
    return null;
  }
}

export function getEmbeddingCompatibility(
  config: EmbeddingConfig,
  skipImages: boolean,
  tableName = getReadTableName(),
) {
  const completed = readCompletedEmbeddingIdentity(tableName);
  const current = createEmbeddingIdentity(config, skipImages);
  const fingerprint = embeddingIdentityFingerprint(current);
  const completedFingerprint = completed == null ? null : embeddingIdentityFingerprint(completed);
  return {
    compatible: completedFingerprint === fingerprint,
    fingerprint,
    completedFingerprint,
    reason:
      completed == null
        ? "Embedding provenance is missing or unverified; run citemine reindex before vector search."
        : "Embedding configuration differs from the completed vector index; run citemine reindex.",
  };
}

/** Only call after successful writes into an empty new table, or a completed shadow rebuild. */
export function recordCompletedEmbeddingIdentity(tableName: string, identity: EmbeddingIdentity): void {
  sqlite
    .prepare(
      `INSERT INTO embedding_provenance(table_name, identity_json, fingerprint, completed_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(table_name) DO UPDATE SET
    identity_json = excluded.identity_json, fingerprint = excluded.fingerprint, completed_at = excluded.completed_at`,
    )
    .run(
      tableName,
      JSON.stringify(embeddingIdentitySchema.parse(identity)),
      embeddingIdentityFingerprint(identity),
      new Date().toISOString(),
    );
}

export function forgetEmbeddingIdentity(tableName: string): void {
  sqlite.prepare("DELETE FROM embedding_provenance WHERE table_name = ?").run(tableName);
}

/** An unknown nonempty table must never be relabelled or mixed with new embeddings. */
export async function assertEmbeddingWriteCompatible(
  config: EmbeddingConfig,
  skipImages: boolean,
  tableName: string,
): Promise<boolean> {
  const compatibility = getEmbeddingCompatibility(config, skipImages, tableName);
  if (compatibility.compatible) return false;
  const lance = await getLanceDb();
  const names = await lance.tableNames();
  const empty = !names.includes(tableName) || (await (await lance.openTable(tableName)).countRows()) === 0;
  if (!empty) throw new ConflictError(compatibility.reason);
  const migrated = sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'embedding_provenance'")
    .get();
  if (migrated == null)
    throw new ConflictError(
      "Embedding provenance migration is required before writing vectors; initialize the database first.",
    );
  return true;
}

export function assertEmbeddingConfigUnchanged(
  config: EmbeddingConfig,
  skipImages: boolean,
  identity: EmbeddingIdentity,
): void {
  if (
    embeddingIdentityFingerprint(createEmbeddingIdentity(config, skipImages)) !== embeddingIdentityFingerprint(identity)
  ) {
    throw new ConflictError(
      "Embedding configuration changed during indexing; retry with one consistent configuration.",
    );
  }
}

/** Pin the text encoder and completed index identity before crossing any async boundary. */
export function captureEmbeddingRead(config: EmbeddingConfig, skipImages: boolean) {
  const tableName = getReadTableName();
  const compatibility = getEmbeddingCompatibility(config, skipImages, tableName);
  if (!compatibility.compatible) throw new ConflictError(compatibility.reason);
  return { config, tableName, identity: createEmbeddingIdentity(config, skipImages) };
}

export function assertEmbeddingReadUnchanged(
  snapshot: ReturnType<typeof captureEmbeddingRead>,
  currentConfig: EmbeddingConfig,
  skipImages: boolean,
): void {
  assertEmbeddingConfigUnchanged(currentConfig, skipImages, snapshot.identity);
  const completed = readCompletedEmbeddingIdentity(snapshot.tableName);
  if (
    getReadTableName() !== snapshot.tableName ||
    completed == null ||
    embeddingIdentityFingerprint(completed) !== embeddingIdentityFingerprint(snapshot.identity)
  ) {
    throw new ConflictError("Completed embedding index changed during retrieval; retry the query.");
  }
}
