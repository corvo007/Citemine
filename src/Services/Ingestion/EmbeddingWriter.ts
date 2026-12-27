import { db, sqlite } from "@/DB/Client";
import { getLanceDb, invalidateLanceTableCache } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { createEmbeddingProvider } from "@/Providers/Embedding/Factory";
import { getSettings, isReindexRequired } from "@/Services/Settings";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { InternalError, TimeoutError } from "@/Lib/Errors/ApiError";
import type { EmbeddingRecord, PendingEmbedding } from "@/Types/Retrieval";
import { inArray } from "drizzle-orm";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { log } from "@/Lib/Logger";
import { ok, fail, type Result } from "@/Lib/Result";
import { lanceInFilter } from "@/Lib/Vector/LanceFilter";
import { z } from "zod";

const visualMetaSchema = z.object({ imagePath: z.string().optional() }).passthrough();
import { getWriteTableName, getReadTableName } from "@/Lib/Vector/EmbeddingTableRouter";
import { PID, TID_BACKGROUND, type Tracer } from "@/Lib/Pipeline/Tracer";
import { Index, type IndexConfig, type Table } from "@lancedb/lancedb";
import { createEmbeddingIdentity } from "@/Lib/Models/EmbeddingIdentity";
import type { EmbeddingConfig } from "@/Types/Settings";
import {
  assertEmbeddingWriteCompatible,
  assertEmbeddingConfigUnchanged,
  recordCompletedEmbeddingIdentity,
} from "@/Services/Ingestion/EmbeddingProvenance";

/**
 * Global LanceDB write lock. LanceDB add/delete/createIndex/optimize are not transactional —
 * concurrent mutations to the same table can corrupt the native index.
 */
const lanceWriteLock = new Semaphore(1);
const LANCE_LOCK_TIMEOUT_MS = 30_000;

/**
 * Serialize all LanceDB mutations (mergeInsert, delete, createIndex, optimize, dropTable).
 * Distinguishes internal lock timeout (TimeoutError) from caller cancellation (AbortError).
 */
export async function withLanceWriteLock<T>(
  fn: () => Promise<T>,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? LANCE_LOCK_TIMEOUT_MS;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const lockSignal = opts.signal != null ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;
  try {
    await lanceWriteLock.acquire(lockSignal);
  } catch (err) {
    if (opts.signal?.aborted === true) throw err;
    if (timeoutSignal.aborted) throw new TimeoutError(`Timed out waiting ${timeoutMs}ms for LanceDB write lock`);
    throw err;
  }
  try {
    opts.signal?.throwIfAborted();
    return await fn();
  } finally {
    lanceWriteLock.release();
  }
}

/**
 * Whether a text view yields at least one non-empty chunk for embedding.
 * Matches the filter in batchEmbedChunk (vLLM rejects whitespace/pipe/dash-only strings).
 */
export function hasEmbeddableText(text: string): boolean {
  return text.trim().length > 0 && text.replace(/[|\s\-]/g, "").length > 0;
}

/**
 * Embed a batch of candidates and write to LanceDB.
 * Handles candidates from multiple papers (mixed workIds).
 * Does not update works.embedding_status; callers promote a work to "ready" only after every
 * expected view of that work has been written (EmbedRun / direct callers).
 */
export async function batchEmbedChunk(
  embeddings: PendingEmbedding[],
  tracer?: Tracer,
  signal?: AbortSignal,
  reindex?: { config: EmbeddingConfig; skipImages: boolean; tableName: string },
): Promise<void> {
  const settings = getSettings();
  const config = reindex?.config ?? settings.embedding;
  const skipImages = reindex?.skipImages ?? settings.retrieval.skipImages;
  const identity = createEmbeddingIdentity(config, skipImages);
  const tableName = reindex?.tableName ?? getWriteTableName();
  assertEmbeddingConfigUnchanged(settings.embedding, settings.retrieval.skipImages, identity);
  if (reindex == null && tableName !== getReadTableName()) {
    throw new InternalError("Embedding rebuild is active; wait for it to finish before adding new vectors.");
  }
  if (reindex != null && (tableName === getReadTableName() || tableName !== getWriteTableName())) {
    throw new InternalError("Reindex writes must target the active shadow table.");
  }
  if (reindex == null) await assertEmbeddingWriteCompatible(config, skipImages, tableName);
  const provider = createEmbeddingProvider(config);
  const maxChars = config.maxInputChars;

  // Separate visual embeddings from text embeddings
  const textEmbeddings = embeddings.filter((e) => e.viewType !== "visual_embedding");
  const visualEmbeddings = embeddings.filter((e) => e.viewType === "visual_embedding");

  const expanded: { emb: PendingEmbedding; text: string }[] = [];
  for (const emb of textEmbeddings) {
    if (!hasEmbeddableText(emb.text)) continue;
    for (const text of chunkText(emb.text, maxChars)) {
      if (!hasEmbeddableText(text)) continue;
      expanded.push({ emb, text });
    }
  }

  const allRecords: EmbeddingRecord[] = [];

  // Embed all texts in one call — provider handles batching + concurrency internally
  if (expanded.length > 0) {
    const embedSpan = tracer?.startSpan("embed_api", {
      kind: "embedding",
      pid: PID.INGESTION,
      tid: TID_BACKGROUND,
      attrs: { textCount: expanded.length, model: config.model, batch_size: config.batchSize },
    });
    let vectors: number[][];
    try {
      vectors = await provider.embedBatch(
        expanded.map((e) => e.text),
        "document",
        signal,
        (usage) => embedSpan?.setAttr("input_tokens", usage.inputTokens),
      );
    } catch (err) {
      embedSpan?.setStatus("error");
      throw err;
    } finally {
      embedSpan?.end();
    }

    if (vectors.length !== expanded.length) {
      throw new InternalError(`Embedding count mismatch: expected ${expanded.length}, got ${vectors.length}`);
    }

    for (let j = 0; j < expanded.length; j++) {
      const item = expanded[j];
      const vector = vectors[j];
      if (item === undefined || vector === undefined) {
        throw new InternalError(`Embedding batch mismatch at index ${j}`);
      }
      allRecords.push({
        id: item.emb.viewId,
        vector,
        objectId: item.emb.objectId,
        workId: item.emb.workId,
        viewType: item.emb.viewType,
        objectType: item.emb.objectType,
        pageNum: item.emb.pageNum,
        caption: item.emb.caption,
        sourceMode: item.emb.sourceMode,
      });
    }
  }

  // Visual embeddings — skip entirely when:
  // - skipImages setting is on (user opted out of image processing)
  // - embedding provider doesn't support multimodal (no point embedding images)
  // Text embeddings via caption_text/keywords views are sufficient for text-based retrieval.
  if (visualEmbeddings.length > 0 && !skipImages && !provider.supportsVisual) {
    log.info(
      { module: "Embed" },
      `Skipping ${visualEmbeddings.length} visual embeddings — model does not support multimodal. Caption text is still embedded.`,
    );
  }
  if (visualEmbeddings.length > 0 && !skipImages && provider.supportsVisual) {
    const visualResults = await Promise.allSettled(
      visualEmbeddings.map(async (emb) => {
        const meta = emb.metadata != null ? visualMetaSchema.parse(JSON.parse(emb.metadata)) : null;
        const imagePath = meta?.imagePath;
        if (imagePath == null) throw new InternalError("Visual embedding is enabled but its image path is missing.");

        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const vector = await provider.embedVisual!(emb.text, imagePath, signal);
        return {
          id: emb.viewId,
          vector,
          objectId: emb.objectId,
          workId: emb.workId,
          viewType: emb.viewType,
          objectType: emb.objectType,
          pageNum: emb.pageNum,
          caption: emb.caption,
          sourceMode: emb.sourceMode,
        };
      }),
    );
    signal?.throwIfAborted();
    for (const result of visualResults) {
      if (result.status === "fulfilled" && result.value != null) {
        allRecords.push(result.value);
      } else if (result.status === "rejected") {
        throw result.reason;
      }
    }
  }

  // Guard: filter out records whose works were deleted (e.g. library deleted mid-pipeline).
  // Check SQLite — if the work row is gone, skip LanceDB write for those records.
  const liveWorkIds = new Set(
    db
      .select({ id: works.id })
      .from(works)
      .where(inArray(works.id, [...new Set(allRecords.map((r) => r.workId))]))
      .all()
      .map((r) => r.id),
  );
  const liveRecords = allRecords.filter((r) => liveWorkIds.has(r.workId));
  if (liveRecords.length === 0) return;
  if (liveRecords.length < allRecords.length) {
    log.warn({ module: "Embed" }, `Skipped ${allRecords.length - liveRecords.length} records for deleted works`);
  }

  // Global LanceDB write lock — prevents concurrent index corruption.
  // 30s timeout: under high concurrency (20+ DR agents), LanceDB index rebuilds
  // can stall; an unbounded acquire() would deadlock the entire pipeline.
  await withLanceWriteLock(
    async () => {
      const currentSettings = getSettings();
      assertEmbeddingConfigUnchanged(currentSettings.embedding, currentSettings.retrieval.skipImages, identity);
      if (getWriteTableName() !== tableName) {
        throw new InternalError("Embedding write target changed; retry indexing.");
      }
      const initializeIdentity =
        reindex == null && (await assertEmbeddingWriteCompatible(config, skipImages, tableName));
      for (const record of liveRecords) {
        if (record.vector.length !== config.dimensions || record.vector.some((value) => !Number.isFinite(value))) {
          throw new InternalError("Embedding provider returned invalid dimensions or non-finite values.");
        }
      }
      const lanceSpan = tracer?.startSpan("lance_write", {
        kind: "tool",
        pid: PID.INGESTION,
        tid: TID_BACKGROUND,
        attrs: { vectors_written: liveRecords.length },
      });
      try {
        await withRetry(
          async () => {
            const lanceDb = await getLanceDb();
            const tableNames = await lanceDb.tableNames();
            if (tableNames.includes(tableName)) {
              // Note: upgraded installations may have a nullable `libraryId` column in the
              // Arrow schema from the pre-Library-as-Tag era. New records intentionally omit
              // it (library membership is now tracked via SQLite library_works). Arrow/Lance
              // handles missing nullable columns gracefully — they default to null.
              const table = await lanceDb.openTable(tableName);
              await table
                .mergeInsert("id")
                .whenMatchedUpdateAll()
                .whenNotMatchedInsertAll()
                .execute(liveRecords.map((r) => ({ ...r })));
            } else {
              await lanceDb.createTable(
                tableName,
                liveRecords.map((r) => ({ ...r })),
              );
            }
            invalidateLanceTableCache(tableName);
          },
          { label: "LanceDB write", signal },
        );
      } catch (err) {
        lanceSpan?.setStatus("error");
        throw err;
      } finally {
        lanceSpan?.end();
      }

      if (initializeIdentity) {
        // A crash before this commit leaves provenance unknown, requiring a rebuild.
        sqlite.transaction(() => {
          recordCompletedEmbeddingIdentity(tableName, identity);
          const latest = getSettings();
          assertEmbeddingConfigUnchanged(latest.embedding, latest.retrieval.skipImages, identity);
          sqlite
            .prepare(
              "UPDATE settings SET reindex_required = 0, embedded_with_model = ?, embedded_with_dimensions = ? WHERE id = 1",
            )
            .run(config.model, config.dimensions);
        })();
      }
    },
    { signal },
  );

  if (reindex == null) {
    maybeRebuildIndex().catch((err) =>
      log.warn({ module: "Embed" }, `Background index rebuild failed: ${(err as Error).message}`),
    );
  }
}

// Minimum rows before LanceDB builds an HNSW-SQ vector index (IVF training needs >= 256)
const MIN_INDEX_ROWS = 256;
// Trigger background HNSW rebuild when >20% of rows are unindexed (new writes since last build)
const UNINDEXED_RATIO_THRESHOLD = 0.2;
let _indexBuildPromise: Promise<void> | null = null;
let _releaseIndexBuild: (() => void) | null = null;

export function acquireIndexBuildLock(): boolean {
  if (_indexBuildPromise != null) return false;
  const deferred = Promise.withResolvers<void>();
  _indexBuildPromise = deferred.promise;
  _releaseIndexBuild = deferred.resolve;
  return true;
}

export function releaseIndexBuildLock(): void {
  const release = _releaseIndexBuild;
  _indexBuildPromise = null;
  _releaseIndexBuild = null;
  release?.();
}

/** Wait until any in-flight index build finishes and acquire the index build lock. */
export async function waitAndAcquireIndexBuildLock(signal?: AbortSignal): Promise<boolean> {
  while (_indexBuildPromise != null) {
    if (signal?.aborted === true) return false;
    const current = _indexBuildPromise;
    if (signal == null) {
      await current;
    } else {
      await new Promise<void>((resolve) => {
        const done = () => {
          signal.removeEventListener("abort", done);
          resolve();
        };
        signal.addEventListener("abort", done, { once: true });
        void current.finally(done);
      });
    }
  }
  return signal?.aborted === true ? false : acquireIndexBuildLock();
}

async function buildIndexSafe(
  table: Table,
  tableName: string,
  column: "vector" | "workId",
  moduleName: "DB" | "Embed",
): Promise<boolean> {
  const label = column === "vector" ? "HNSW-SQ vector" : "BTree scalar";
  log.info({ module: moduleName }, `Building ${label} index on ${column} for '${tableName}'...`);
  try {
    if (column === "vector") {
      await table.createIndex("vector", { config: Index.hnswSq({ distanceType: "cosine" }), replace: true });
    } else {
      await table.createIndex("workId", { replace: true });
    }
    log.info({ module: moduleName }, `${label} index built successfully on '${tableName}'`);
    return true;
  } catch (err) {
    log.warn({ module: moduleName }, `${label} index build failed: ${(err as Error).message}`);
    return false;
  }
}

/**
 * Build whichever of the HNSW-SQ vector index and workId BTree scalar index the table lacks,
 * once the table has at least MIN_INDEX_ROWS rows. Lists indices once (listing costs ~250 ms
 * on a table with many delta segments) and serializes actual index creation under lanceWriteLock.
 */
export async function ensureMissingTableIndexes(
  table: Table,
  tableName: string,
  moduleName: "DB" | "Embed",
): Promise<{ builtAny: boolean; existingVectorIndex: IndexConfig | undefined }> {
  const indices = await table.listIndices();
  const existingVectorIndex = indices.find((idx) => idx.columns.includes("vector"));
  const hasWorkIdIndex = indices.some((idx) => idx.columns.includes("workId"));
  if (existingVectorIndex != null && hasWorkIdIndex) return { builtAny: false, existingVectorIndex };
  if ((await table.countRows()) < MIN_INDEX_ROWS) return { builtAny: false, existingVectorIndex };

  return withLanceWriteLock(
    async () => {
      const lanceDb = await getLanceDb();
      if (!(await lanceDb.tableNames()).includes(tableName)) {
        return { builtAny: false, existingVectorIndex: undefined };
      }
      const lockedTable = await lanceDb.openTable(tableName);
      const freshIndices = await lockedTable.listIndices();
      const freshVectorIndex = freshIndices.find((idx) => idx.columns.includes("vector"));
      const freshHasWorkId = freshIndices.some((idx) => idx.columns.includes("workId"));
      if ((freshVectorIndex != null && freshHasWorkId) || (await lockedTable.countRows()) < MIN_INDEX_ROWS) {
        return { builtAny: false, existingVectorIndex: freshVectorIndex };
      }
      let builtAny = false;
      if (freshVectorIndex == null)
        builtAny = (await buildIndexSafe(lockedTable, tableName, "vector", moduleName)) || builtAny;
      if (!freshHasWorkId) builtAny = (await buildIndexSafe(lockedTable, tableName, "workId", moduleName)) || builtAny;
      if (builtAny) invalidateLanceTableCache(tableName);
      return { builtAny, existingVectorIndex: freshVectorIndex };
    },
    { timeoutMs: 60_000 },
  );
}

async function maybeRebuildIndex(): Promise<void> {
  if (!acquireIndexBuildLock()) return;
  // 5-min timeout: if the rebuild hangs (corrupted index, extreme I/O),
  // release the lock so future rebuilds aren't permanently blocked.
  const REBUILD_TIMEOUT_MS = 300_000;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("HNSW rebuild timed out")), REBUILD_TIMEOUT_MS);
    timer.unref();
  });
  try {
    await Promise.race([doRebuildIndex(), timeout]);
  } catch (err) {
    log.warn({ module: "Embed" }, `Background index rebuild failed: ${(err as Error).message}`);
  } finally {
    if (timer != null) clearTimeout(timer);
    releaseIndexBuildLock();
  }
}

async function doRebuildIndex(): Promise<void> {
  if (isReindexRequired()) return;
  const tableName = getWriteTableName();
  if (tableName !== getReadTableName()) return;
  const lanceDb = await getLanceDb();
  const tableNames = await lanceDb.tableNames();
  if (!tableNames.includes(tableName)) return;

  const table = await lanceDb.openTable(tableName);
  const { builtAny, existingVectorIndex } = await ensureMissingTableIndexes(table, tableName, "Embed");
  if (builtAny) invalidateLanceTableCache(tableName);
  if (existingVectorIndex == null) return;

  const stats = await table.indexStats(existingVectorIndex.name);
  if (stats == null) return;
  const total = stats.numIndexedRows + stats.numUnindexedRows;
  if (total === 0 || stats.numUnindexedRows / total < UNINDEXED_RATIO_THRESHOLD) return;

  log.info(
    { module: "Embed" },
    `${stats.numUnindexedRows}/${total} unindexed (${((stats.numUnindexedRows / total) * 100).toFixed(0)}%) — rebuilding HNSW index in background`,
  );
  await withLanceWriteLock(
    async () => {
      if (isReindexRequired() || getWriteTableName() !== getReadTableName() || getWriteTableName() !== tableName)
        return;
      const lockedDb = await getLanceDb();
      if (!(await lockedDb.tableNames()).includes(tableName)) return;
      const lockedTable = await lockedDb.openTable(tableName);
      await lockedTable.createIndex("vector", { config: Index.hnswSq({ distanceType: "cosine" }), replace: true });
      invalidateLanceTableCache(tableName);
    },
    { timeoutMs: 60_000 },
  );
  log.info({ module: "Embed" }, "Background HNSW index rebuild complete");
}

/**
 * Delete every vector of these works (by workId, which has a BTree index) from the active table and,
 * during a reindex, the shadow table. Callers delete vectors before rows, so a vector never outlives
 * its work: a search over every library reads the table unfiltered. A failure is returned (and
 * logged) for the caller to keep the rows, or go on: the startup sweep catches vectors left behind.
 */
export async function cleanupLanceDbForWorks(workIds: string[]): Promise<Result<void>> {
  if (workIds.length === 0) return ok(undefined);

  // Acquire lanceWriteLock inside try — lock timeout or failure must return Result.fail, not throw.
  try {
    await withLanceWriteLock(async () => {
      const lanceDb = await getLanceDb();
      const tableNames = await lanceDb.tableNames();
      const tablesToClean = [getReadTableName(), getWriteTableName()].filter(
        (t, i, arr) => tableNames.includes(t) && arr.indexOf(t) === i,
      );
      for (const tblName of tablesToClean) {
        const table = await lanceDb.openTable(tblName);
        for (let i = 0; i < workIds.length; i += 500) {
          await table.delete(lanceInFilter("workId", workIds.slice(i, i + 500)));
        }
        invalidateLanceTableCache(tblName);
      }
    });
    log.info({ module: "Embed" }, `Deleted the LanceDB vectors of ${workIds.length} works`);
    return ok(undefined);
  } catch (err) {
    log.warn({ module: "Embed" }, `LanceDB vector cleanup failed: ${(err as Error).message}`);
    return fail(err instanceof Error ? err : new Error(String(err)));
  }
}

/**
 * List every view id stored in a LanceDB embedding table (default: active read table).
 * Returns null if the table does not exist. Reads only the `id` Arrow column (~100 ms for 190k rows).
 */
export async function listVectorIds(tableName = getReadTableName()): Promise<Set<string> | null> {
  const lanceDb = await getLanceDb();
  const tableNames = await lanceDb.tableNames();
  if (!tableNames.includes(tableName)) return null;
  const table = await lanceDb.openTable(tableName);
  const arrow = await table.query().select(["id"]).toArrow();
  const col = arrow.getChild("id");
  const ids = new Set<string>();
  if (col == null) return ids;
  for (let i = 0; i < col.length; i++) {
    const val: unknown = col.get(i);
    if (typeof val === "string") ids.add(val);
  }
  return ids;
}

/**
 * Split text into chunks respecting sentence boundaries.
 * Uses Intl.Segmenter (V8 native, zero deps, Chinese+English) with two post-processing layers:
 *   1. Abbreviation merge — known academic abbreviations (Dr., Fig., U.S., etc.) don't break sentences
 *   2. Short fragment merge — fragments < 40 chars join neighbors (catches unknown abbreviations)
 * Falls back to character-level split for single sentences exceeding maxChars.
 */
function chunkText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];

  const sentences = splitSentences(text);

  // Greedy merge sentences into chunks up to maxChars
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    // Single sentence exceeds limit — fallback to word-boundary split
    if (sentence.length > maxChars) {
      if (current.length > 0) {
        chunks.push(current);
        current = "";
      }
      let pos = 0;
      while (pos < sentence.length) {
        let end = pos + maxChars;
        if (end < sentence.length) {
          // Walk back to last space/CJK boundary to avoid mid-word cuts
          const lastSpace = sentence.lastIndexOf(" ", end);
          if (lastSpace > pos) end = lastSpace;
        }
        chunks.push(sentence.slice(pos, end).trim());
        pos = end;
        // Skip leading space after a word-boundary split
        while (pos < sentence.length && sentence[pos] === " ") pos++;
      }
      continue;
    }
    if (current.length + sentence.length > maxChars && current.length > 0) {
      chunks.push(current);
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current.length > 0) chunks.push(current);

  return chunks;
}

// ── Sentence splitting with academic abbreviation handling ──

const ABBREV_RE =
  /^(?:Dr|Prof|Mr|Mrs|Ms|Jr|Sr|St|Fig|Figs|Tab|Eq|Ref|Refs|Sec|Vol|No|vs|etc|cf|Dept|Univ|Gen|Gov|Rev|Approx)\.$/;
const ACRONYM_RE = /^[A-Z]\.(?:[A-Z]\.)*$/; // U.S., U.K., A.M.
const MIN_SENTENCE_LEN = 40;
const sentenceSegmenter = new Intl.Segmenter("en", { granularity: "sentence" });

function splitSentences(text: string): string[] {
  const segmenter = sentenceSegmenter;
  const raw = [...segmenter.segment(text)].map((s) => s.segment);

  // Phase 1: merge known abbreviation false positives
  const abbrevMerged: string[] = [];
  let buf = "";
  for (const s of raw) {
    buf += s;
    const trimmed = buf.trimEnd();
    const lastWord = trimmed.split(/\s+/).pop() ?? "";
    if (ABBREV_RE.test(lastWord) || ACRONYM_RE.test(lastWord)) continue; // keep buffering
    abbrevMerged.push(buf);
    buf = "";
  }
  if (buf.length > 0) {
    if (abbrevMerged.length > 0) abbrevMerged[abbrevMerged.length - 1] += buf;
    else abbrevMerged.push(buf);
  }

  // Phase 2: merge short fragments (< MIN_SENTENCE_LEN chars) into adjacent sentence
  const result: string[] = [];
  for (const s of abbrevMerged) {
    if (
      result.length > 0 &&
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      (s.trim().length < MIN_SENTENCE_LEN || result[result.length - 1]!.trim().length < MIN_SENTENCE_LEN)
    ) {
      result[result.length - 1] += s;
    } else {
      result.push(s);
    }
  }
  return result;
}
