import { db, sqlite, getLanceDb } from "@/DB/Client";
import { settings } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { batchEmbedChunk, acquireIndexBuildLock, releaseIndexBuildLock } from "@/Services/Ingestion/EmbeddingWriter";
import { Index } from "@lancedb/lancedb";
import { getSettings, isReindexRequired } from "@/Services/Settings";
import { invalidateProviders } from "@/Services/ProviderInstances";
import {
  getShadowTableName,
  switchWriteToShadow,
  initFromDb,
  rollback,
  dropShadowTable,
  getReadTableName,
} from "@/Lib/EmbeddingTableRouter";
import { getRunningTaskIds } from "@/Lib/Pipeline/TaskRegistry";
import { isTracingEnabled, createTracer, nullTracer, writeTraceFiles, PID } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { PendingEmbedding } from "@/Types/Retrieval";
import * as arrow from "apache-arrow";
import { z } from "zod";
import {
  createEmbeddingIdentity,
  embeddingIdentitySchema,
  embeddingIdentityFingerprint,
} from "@/Lib/EmbeddingIdentity";
import {
  ensureEmbeddingProvenanceSchema,
  recordCompletedEmbeddingIdentity,
  forgetEmbeddingIdentity,
  assertEmbeddingConfigUnchanged,
} from "@/Services/Ingestion/EmbeddingProvenance";

const SQL_BATCH_SIZE = 500;

const reindexCheckpointSchema = z.object({
  shadowTable: z.string(),
  lastProcessedRowId: z.number(),
  totalViews: z.number(),
  processedCount: z.number(),
  failedIds: z
    .array(z.string())
    .default([])
    .transform((ids) => [...new Set(ids)]),
  startedAt: z.string(),
  model: z.string().optional(),
  dimensions: z.number().optional(),
  identity: z.unknown().transform((value) => {
    const parsed = embeddingIdentitySchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  }), // Unsupported old identities are discarded through the normal restart path.
});
type ReindexCheckpoint = z.infer<typeof reindexCheckpointSchema>;

function getCheckpoint(): ReindexCheckpoint | null {
  const row = db.select({ cp: settings.reindexCheckpoint }).from(settings).where(eq(settings.id, 1)).get();
  if (row?.cp == null) return null;
  return reindexCheckpointSchema.parse(JSON.parse(row.cp));
}

function saveCheckpoint(cp: ReindexCheckpoint): void {
  db.update(settings)
    .set({ reindexCheckpoint: JSON.stringify(cp) })
    .where(eq(settings.id, 1))
    .run();
}

function clearCheckpoint(): void {
  db.update(settings).set({ reindexCheckpoint: null }).where(eq(settings.id, 1)).run();
}

async function createShadowTable(shadowName: string, dimensions: number): Promise<void> {
  const lanceDb = await getLanceDb();
  const schema = new arrow.Schema([
    new arrow.Field("id", new arrow.Utf8(), false),
    new arrow.Field(
      "vector",
      new arrow.FixedSizeList(dimensions, new arrow.Field("item", new arrow.Float32(), true)),
      false,
    ),
    new arrow.Field("objectId", new arrow.Utf8(), false),
    new arrow.Field("workId", new arrow.Utf8(), false),
    new arrow.Field("viewType", new arrow.Utf8(), false),
    new arrow.Field("objectType", new arrow.Utf8(), false),
    new arrow.Field("pageNum", new arrow.Int32(), true),
    new arrow.Field("caption", new arrow.Utf8(), true),
    new arrow.Field("sourceMode", new arrow.Utf8(), false),
  ]);
  await lanceDb.createEmptyTable(shadowName, schema);
}

interface BatchRow extends PendingEmbedding {
  rowid: number;
}

let _batchQuery: ReturnType<typeof sqlite.prepare<[number], BatchRow>> | null = null;
let _countQuery: ReturnType<typeof sqlite.prepare<[], { n: number }>> | null = null;

function getBatchQuery() {
  return (_batchQuery ??= sqlite.prepare<[number], BatchRow>(`
    SELECT rv.rowid AS rowid,
           rv.id AS viewId, rv.object_id AS objectId, rv.work_id AS workId,
           w.source_mode AS sourceMode,
           rv.content AS text, rv.view_type AS viewType,
           COALESCE(rv.object_type, 'text') AS objectType,
           COALESCE(rv.page_num, 1) AS pageNum,
           COALESCE(eo.caption, '') AS caption,
           rv.metadata
    FROM retrieval_views rv
    INNER JOIN works w ON rv.work_id = w.id
    INNER JOIN evidence_objects eo ON rv.object_id = eo.id
    WHERE rv.rowid > ?
    ORDER BY rv.rowid
    LIMIT ${SQL_BATCH_SIZE}
  `));
}

function getCountQuery() {
  return (_countQuery ??= sqlite.prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM retrieval_views`));
}

function queryBatch(afterRowId: number): BatchRow[] {
  return getBatchQuery().all(afterRowId) as BatchRow[];
}

export async function runReindex(write: SseWriter, signal: AbortSignal): Promise<void> {
  if (!isReindexRequired()) {
    write("error", { message: "No reindex required — vector provenance matches the embedding configuration." });
    return;
  }

  const runningIds = getRunningTaskIds();
  const conflicting = [...runningIds].filter(
    (id) => id !== "reindex" && (id.startsWith("upload") || id.startsWith("q-") || id.startsWith("zotero")),
  );
  if (conflicting.length > 0) {
    write("error", {
      message: `Cannot start reindex while ingestion tasks are running: ${conflicting.join(", ")}. Wait for them to finish first.`,
    });
    return;
  }

  const initialSettings = getSettings();
  const embeddingConfig = initialSettings.embedding;
  const skipImages = initialSettings.retrieval.skipImages;
  const identity = createEmbeddingIdentity(embeddingConfig, skipImages);
  ensureEmbeddingProvenanceSchema();
  const traceId = `reindex-${Date.now()}`;
  const tracer = isTracingEnabled() ? createTracer(traceId) : nullTracer;
  const rootSpan = tracer.startSpan("reindex", { kind: "chain", pid: PID.INGESTION, tid: 1 });

  const shadowName = getShadowTableName();
  const oldTable = getReadTableName();

  // ── Phase 1: PREPARE ──
  write("status", { step: "prepare", detail: "Preparing reindex..." });
  log.info({ module: "Reindex" }, `Starting reindex: shadow=${shadowName}, dimensions=${embeddingConfig.dimensions}`);

  let checkpoint = getCheckpoint();
  if (checkpoint != null && checkpoint.shadowTable !== shadowName) {
    // Only drop if it's not the current active table (safety: post-cutover crash recovery)
    if (checkpoint.shadowTable !== oldTable) {
      log.warn({ module: "Reindex" }, "Stale checkpoint from a different shadow table — cleaning up");
      await dropShadowTable(checkpoint.shadowTable);
    }
    clearCheckpoint();
    checkpoint = null;
  }

  if (checkpoint == null) {
    // Fresh start: create shadow table
    const lanceDb = await getLanceDb();
    const names = await lanceDb.tableNames();
    if (names.includes(shadowName)) {
      await lanceDb.dropTable(shadowName);
    }
    forgetEmbeddingIdentity(shadowName);
    await createShadowTable(shadowName, embeddingConfig.dimensions);

    const totalViews = getCountQuery().get()?.n ?? 0;
    checkpoint = {
      shadowTable: shadowName,
      lastProcessedRowId: 0,
      totalViews,
      processedCount: 0,
      failedIds: [],
      startedAt: new Date().toISOString(),
      model: embeddingConfig.model,
      dimensions: embeddingConfig.dimensions,
      identity,
    };
    saveCheckpoint(checkpoint);
  } else if (
    checkpoint.identity == null ||
    embeddingIdentityFingerprint(checkpoint.identity) !== embeddingIdentityFingerprint(identity)
  ) {
    log.warn(
      { module: "Reindex" },
      "Checkpoint embedding provenance is missing or incompatible — discard before restarting",
    );
    await dropShadowTable(checkpoint.shadowTable);
    clearCheckpoint();
    write("error", {
      message: "Checkpoint embedding identity is missing or changed. It was discarded; please restart reindex.",
    });
    return;
  } else {
    saveCheckpoint(checkpoint); // Persist de-duplicated pending IDs from older checkpoints before any retry.
    write("status", {
      step: "prepare",
      detail: `Resuming from checkpoint: ${checkpoint.processedCount}/${checkpoint.totalViews} processed`,
    });
    log.info(
      { module: "Reindex" },
      `Resuming reindex from checkpoint: ${checkpoint.processedCount}/${checkpoint.totalViews}`,
    );
  }

  // ── Phase 2: SWITCH WRITES ──
  write("status", { step: "switch", detail: "Routing new writes to shadow table..." });
  invalidateProviders();
  switchWriteToShadow();

  try {
    // ── Phase 3: BACKFILL ──
    write("status", { step: "backfill", detail: "Re-embedding all text..." });
    const startTime = Date.now();
    const reEmbedSpan = tracer.startSpan("re_embed", {
      kind: "chain",
      pid: PID.INGESTION,
      tid: 1,
      attrs: { total_chunks: checkpoint.totalViews },
    });
    let lastProgressReport = 0;
    let lastProgressCount = checkpoint.processedCount;
    let lastProgressTime = startTime;
    let consecutiveFailures = 0;
    const MAX_CONSECUTIVE_FAILURES = 3;

    try {
      while (true) {
        if (signal.aborted) throw new DOMException("Reindex cancelled", "AbortError");

        const batch = queryBatch(checkpoint.lastProcessedRowId);
        if (batch.length === 0) break;

        let failureMessage: string | null = null;
        try {
          await batchEmbedChunk(batch, tracer, signal, { config: embeddingConfig, skipImages, tableName: shadowName });
          const completedIds = new Set(batch.map((item) => item.viewId));
          checkpoint.failedIds = checkpoint.failedIds.filter((id) => !completedIds.has(id));
          consecutiveFailures = 0;
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") throw err;
          consecutiveFailures++;
          failureMessage = err instanceof Error ? err.message : String(err);
          log.warn(
            { module: "Reindex" },
            `Batch failed (${consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}): ${failureMessage}`,
          );
          checkpoint.failedIds = [...new Set([...checkpoint.failedIds, ...batch.map((item) => item.viewId)])];
        }

        const lastRow = batch[batch.length - 1];
        if (lastRow != null) checkpoint.lastProcessedRowId = lastRow.rowid;
        checkpoint.processedCount += batch.length;
        saveCheckpoint(checkpoint);
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES && failureMessage != null) {
          const msg = `Reindex aborted: ${MAX_CONSECUTIVE_FAILURES} consecutive batch failures. Last error: ${failureMessage}`;
          log.error({ module: "Reindex" }, msg);
          write("error", { message: msg });
          reEmbedSpan.setStatus("error");
          rollback();
          return;
        }

        const now = Date.now();
        if (now - lastProgressReport > 500) {
          const windowElapsed = (now - lastProgressTime) / 1000;
          const windowCount = checkpoint.processedCount - lastProgressCount;
          const speed = windowElapsed > 0 ? windowCount / windowElapsed : 0;
          lastProgressReport = now;
          lastProgressTime = now;
          lastProgressCount = checkpoint.processedCount;
          const remaining = checkpoint.totalViews - checkpoint.processedCount;
          const eta = speed > 0 ? Math.round(remaining / speed) : 0;
          write("progress", {
            phase: "backfill",
            processed: checkpoint.processedCount,
            failed: checkpoint.failedIds.length,
            total: checkpoint.totalViews,
            speed: `${Math.round(speed)} chunks/s`,
            eta: eta > 60 ? `${Math.floor(eta / 60)}m ${eta % 60}s` : `${eta}s`,
          });
        }
      }
      reEmbedSpan.setAttr("batches_sent", Math.ceil(checkpoint.processedCount / SQL_BATCH_SIZE));
      reEmbedSpan.setAttr("total_vectors", checkpoint.processedCount);
    } finally {
      reEmbedSpan.end();
    }

    // ── Phase 4: RECONCILIATION ──
    if (signal.aborted) throw new DOMException("Reindex cancelled", "AbortError");

    // Retry failed IDs (one round) using direct WHERE id IN (...) query
    if (checkpoint.failedIds.length > 0) {
      write("status", { step: "reconciliation", detail: `Retrying ${checkpoint.failedIds.length} failed items...` });
      log.info({ module: "Reindex" }, `Retrying ${checkpoint.failedIds.length} failed items`);
      const RETRY_BATCH = 200;
      // Iterate a stable snapshot while successful batches leave the persisted pending queue.
      const retryIds = [...checkpoint.failedIds];
      for (let i = 0; i < retryIds.length; i += RETRY_BATCH) {
        if (signal.aborted) throw new DOMException("Reindex cancelled", "AbortError");
        const ids = retryIds.slice(i, i + RETRY_BATCH);
        const placeholders = ids.map(() => "?").join(",");
        const retryRows = sqlite
          .prepare<string[], BatchRow>(
            `SELECT rv.rowid AS rowid,
                  rv.id AS viewId, rv.object_id AS objectId, rv.work_id AS workId,
                  w.source_mode AS sourceMode,
                  rv.content AS text, rv.view_type AS viewType,
                  COALESCE(rv.object_type, 'text') AS objectType,
                  COALESCE(rv.page_num, 1) AS pageNum,
                  COALESCE(eo.caption, '') AS caption,
                  rv.metadata
           FROM retrieval_views rv
           INNER JOIN works w ON rv.work_id = w.id
           INNER JOIN evidence_objects eo ON rv.object_id = eo.id
           WHERE rv.id IN (${placeholders})`,
          )
          .all(...ids) as BatchRow[];
        if (retryRows.length === 0) continue;
        try {
          await batchEmbedChunk(retryRows, tracer, signal, {
            config: embeddingConfig,
            skipImages,
            tableName: shadowName,
          });
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") throw err;
          log.warn(
            { module: "Reindex" },
            `Retry batch failed (${retryRows.length} items still pending): ${(err as Error).message}`,
          );
          continue;
        }
        const completedIds = new Set(retryRows.map((item) => item.viewId));
        checkpoint.failedIds = checkpoint.failedIds.filter((id) => !completedIds.has(id));
        saveCheckpoint(checkpoint);
      }
    }

    // ── Phase 5: CUTOVER ──
    if (signal.aborted) throw new DOMException("Reindex cancelled", "AbortError");

    // A completed identity must never attest to a partially failed rebuild.
    if (checkpoint.failedIds.length > 0) {
      const msg = `Reindex aborted before cutover: ${checkpoint.failedIds.length}/${checkpoint.totalViews} items remain unresolved. Checkpoint preserved; retry before publishing vectors.`;
      log.error({ module: "Reindex" }, msg);
      write("error", { message: msg });
      rollback();
      return;
    }
    const currentSettings = getSettings();
    assertEmbeddingConfigUnchanged(currentSettings.embedding, currentSettings.retrieval.skipImages, identity);

    write("status", { step: "cutover", detail: "Switching to new embeddings..." });

    sqlite.transaction(() => {
      recordCompletedEmbeddingIdentity(shadowName, identity);
      db.update(settings)
        .set({
          activeEmbeddingTable: shadowName,
          reindexRequired: 0,
          embeddedWithModel: identity.model,
          embeddedWithDimensions: identity.dimensions,
          reindexCheckpoint: null,
        })
        .where(eq(settings.id, 1))
        .run();
    })();
    initFromDb();
    // Old table cleanup is best-effort — cutover is already committed above.
    // A leftover table wastes disk but causes no correctness issue.
    try {
      await dropShadowTable(oldTable);
    } catch (dropErr) {
      log.warn({ module: "Reindex" }, `Failed to drop old table '${oldTable}': ${(dropErr as Error).message}`);
    }

    // ── Phase 6: BUILD VECTOR INDEX (non-blocking — queries work during build) ──
    write("status", {
      step: "indexing",
      detail: "Building HNSW vector index (queries available, speed improves when done)...",
    });
    const indexStart = Date.now();
    const hnswSpan = tracer.startSpan("hnsw_rebuild", {
      kind: "tool",
      pid: PID.INGESTION,
      tid: 1,
      attrs: { vector_count: checkpoint.processedCount },
    });
    acquireIndexBuildLock(); // force acquire — Phase 6 takes priority
    try {
      const lanceDb = await getLanceDb();
      const activeTable = await lanceDb.openTable(getReadTableName());
      await activeTable.createIndex("vector", {
        config: Index.hnswSq({ distanceType: "cosine" }),
        replace: true,
      });
      await activeTable.createIndex("workId", { replace: true });
      hnswSpan.setAttr("build_time_ms", Date.now() - indexStart);
      log.info(
        { module: "Reindex" },
        `HNSW-SQ vector + workId scalar indexes built in ${((Date.now() - indexStart) / 1000).toFixed(1)}s`,
      );
    } catch (indexErr) {
      hnswSpan.setStatus("error");
      log.warn(
        { module: "Reindex" },
        `Vector index build failed (search still works, just slower): ${(indexErr as Error).message}`,
      );
      write("status", {
        step: "indexing",
        detail: `Index build failed: ${(indexErr as Error).message}. Search will use brute-force.`,
      });
    } finally {
      hnswSpan.end();
      releaseIndexBuildLock();
    }

    const sessionDuration = Math.round((Date.now() - startTime) / 1000);
    const sessionStr =
      sessionDuration > 60 ? `${Math.floor(sessionDuration / 60)}m ${sessionDuration % 60}s` : `${sessionDuration}s`;

    log.info(
      { module: "Reindex" },
      `Reindex complete: ${checkpoint.processedCount} chunks, ${checkpoint.failedIds.length} failed, ${sessionStr}`,
    );
    write("reindex_result", {
      processed: checkpoint.processedCount,
      failed: checkpoint.failedIds.length,
      duration: sessionStr,
    });
    rootSpan.setAttr("total_chunks", checkpoint.processedCount);
    rootSpan.setAttr("failed_count", checkpoint.failedIds.length);
    rootSpan.end();
    writeTraceFiles(traceId, tracer);
  } catch (err) {
    rootSpan.setStatus("error");
    rootSpan.end();
    writeTraceFiles(traceId, tracer);
    // Rollback on failure: restore write target to the active read table
    rollback();
    if (err instanceof Error && err.name === "AbortError") {
      log.info({ module: "Reindex" }, "Reindex cancelled by user — checkpoint preserved for resume");
      write("status", { step: "cancelled", detail: "Reindex cancelled. Resume with `citemine reindex`." });
    } else {
      log.error({ module: "Reindex" }, `Reindex failed: ${(err as Error).message}`);
      throw err;
    }
  }
}
