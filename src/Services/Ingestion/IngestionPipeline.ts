import pMap from "p-map";
import {
  batchEmbedChunk,
  cleanupFailedWork,
  cleanupLanceDbForWorks,
  type PendingEmbedding,
} from "@/Services/Ingestion/Ingestion";
import { getWorkEmbeddingStatus } from "@/Services/Ingestion/IngestionRepository";
import { updateAcquisitionMetadata } from "@/Services/Ingestion/IngestionRepository";
import { discardStagedPdf } from "@/Services/Ingestion/ContentStore";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { ingestStep } from "@/Services/Ingestion/Steps/IngestStep";
import { fullTextIngestStep } from "@/Services/Ingestion/Steps/FullTextIngestStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import type { IngestionInput } from "@/Types/Retrieval";
import type { ExtractedFullText } from "@/Providers/FullText/Types";
import type { ProgressReporter, ProgressText } from "@/Lib/Pipeline/ProgressReporter";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID, TID_BACKGROUND } from "@/Lib/Pipeline/Tracer";
import type { PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { log } from "@/Lib/Logger";

const STALL_CHECK_MS = 5_000;

/** Single step in the acquisition fallback chain */
export interface AcquisitionTraceEntry {
  provider: string; // 'fulltext:pmc' | 'fulltext:unpaywall' | 'cross_library' | 'download:fetch' | ...
  success: boolean;
  error?: string;
  /** Classified failure category (see Lib/ErrorClassifier) — set only on failures. */
  category?: string;
  durationMs?: number;
}

/** Input for a single paper ingestion */
export interface PipelineItem {
  input: IngestionInput;
  onProgress?: (step: string, status: string) => void;
  /** Pre-extracted full text — skip download+OCR if present */
  fullText?: ExtractedFullText;
  /** How content was acquired (set by AcquisitionPipeline) */
  fulltextSource?: "html_api" | "pdf_ocr" | "cross_library";
  /** Provider fallback trace (set by AcquisitionPipeline) */
  acquisitionTrace?: AcquisitionTraceEntry[];
}

/** Result for a single paper */
export interface PipelineResult {
  workId: string;
  /** cancelled: stopped before it was complete; whatever it had written is rolled back. */
  status: "ingested" | "duplicate" | "failed" | "skipped" | "abstract-only" | "cancelled";
  contentHash?: string;
  error?: string;
  timings?: { ingestMs: number };
  /** Title as stored; local uploads only know it after ingestion. */
  title?: string;
}

/** Pipeline config (derived from settings, can be overridden) */
export interface PipelineConfig {
  concurrency: number;
  maxConcurrency: number;
  stallThresholdMs: number;
  /** The library ingested papers are tagged with; there is no current library to fall back on. */
  libraryId: string;
  signal?: AbortSignal;
  /** Separate download concurrency (default: same as OCR concurrency) */
  downloadConcurrency?: number;
  /** Max successful ingestions before stopping (for online search quota) */
  targetIngested?: number;
  /** Callback when a paper is successfully ingested */
  onIngested?: (workId: string) => void;
  /** Callback for metadata fallback collection (papers that failed download/ingest) */
  onMetadataFallback?: (paper: { title: string; abstract: string | null }) => void;
  /** Progress reporter for paper-level tracking */
  progress?: ProgressReporter;
  tracer?: Tracer;
}

/**
 * Unified ingestion pipeline. Accepts pre-downloaded PDFs with metadata.
 * Handles: hash dedup → OCR → projection → SQLite → batched embedding.
 *
 * Used by both local upload (Papers route) and online search (OnlineSearch).
 * All items enter simultaneously; ocrSem controls OCR concurrency;
 * BoundedQueue provides embed backpressure.
 */
export async function runIngestionPipeline(
  items: PipelineItem[],
  config: Partial<PipelineConfig> & Pick<PipelineConfig, "libraryId">,
): Promise<PipelineResult[]> {
  if (items.length === 0) return [];

  const settings = getSettings();
  const { onlineSearch } = settings;
  const concurrency = config?.concurrency ?? onlineSearch.initialConcurrency;
  const maxConcurrency = config?.maxConcurrency ?? onlineSearch.maxConcurrency;
  const stallThresholdMs = config?.stallThresholdMs ?? onlineSearch.stallThresholdMs;

  const embedBatchSize = settings.embedding.batchSize ?? 64;
  const ocrSem = new Semaphore(concurrency);
  const downloadSem = config?.downloadConcurrency != null ? new Semaphore(config.downloadConcurrency) : null;
  const embedQueue = new BoundedQueue<PendingEmbedding>(embedBatchSize * 3);
  const embedDone = runEmbedFlusher(embedQueue, embedBatchSize);

  let lastProgressTime = Date.now();
  let ingestedCount = 0;
  const stopped = () => config.signal?.aborted === true; // read afresh: a stop lands while items await
  const downloadedFiles: { workId: string; path: string; contentHash?: string }[] = [];

  // Stall detector — expands OCR concurrency when all workers are blocked
  const stallDetector = setInterval(() => {
    if (ocrSem.max >= maxConcurrency) return;
    if (Date.now() - lastProgressTime >= stallThresholdMs) {
      ocrSem.resize(ocrSem.max + 1);
      lastProgressTime = Date.now();
      config?.tracer?.event("stall_ocr", { pid: PID.INGESTION, attrs: { newConcurrency: ocrSem.max } });
      log.info({ module: "Pipeline" }, `Stall → OCR concurrency expanded to ${ocrSem.max}`);
    }
  }, STALL_CHECK_MS);

  const results = await pMap(
    items,
    async (item): Promise<PipelineResult> => {
      // Quota check: skip remaining items once target reached
      if (config?.targetIngested != null && ingestedCount >= config.targetIngested) {
        config.tracer?.event("quota_reached", {
          pid: PID.INGESTION,
          attrs: { target: config.targetIngested, current: ingestedCount },
        });
        return { workId: item.input.workId, status: "skipped", error: "quota_reached" };
      }
      if (stopped()) return { workId: item.input.workId, status: "cancelled" };

      // Reserve slot BEFORE await to prevent TOCTOU race under concurrent pMap workers.
      // In Node.js single-threaded event loop, check+increment is atomic as long as
      // there's no await between them.
      let reserved = false;
      if (config?.targetIngested != null) {
        ingestedCount++;
        reserved = true;
      }

      try {
        const ingestResult = await runSingleItem(item, {
          ocrSem,
          downloadSem,
          embedQueue,
          libraryId: config.libraryId,
          signal: config?.signal,
          progress: config?.progress,
        });
        lastProgressTime = Date.now();

        if (ingestResult.status === "duplicate") {
          if (reserved) ingestedCount--;
          return ingestResult;
        }

        if (ingestResult.status === "ingested") {
          config?.onIngested?.(ingestResult.workId);
        } else if (reserved) {
          ingestedCount--; // Release reservation on non-ingested outcome
        }

        // Track downloaded files for cleanup
        if (item.fullText == null && ingestResult.status !== "abstract-only") {
          downloadedFiles.push({
            workId: item.input.workId,
            path: item.input.pdfPath,
            contentHash: ingestResult.contentHash,
          });
        }

        return ingestResult;
      } catch (err) {
        if (reserved) ingestedCount--; // Release reservation on failure
        lastProgressTime = Date.now();
        // Track downloaded files for cleanup even on failure
        if (item.fullText == null) {
          downloadedFiles.push({ workId: item.input.workId, path: item.input.pdfPath });
        }
        const status = stopped() ? "cancelled" : "failed";
        return { workId: item.input.workId, status, error: (err as Error).message };
      }
    },
    { concurrency: Math.min(items.length, 50), stopOnError: false },
  );

  clearInterval(stallDetector);
  // A stop ends the run here too: steps in flight were cancelled, and the vectors already queued are
  // still written, so each paper is either complete or rolled back below with the cancelled ones.
  embedQueue.close();

  let embedFailed = false;
  try {
    const embedStats = await embedDone;
    config?.progress?.report({
      level: "stage",
      stage: "embedding",
      status: "done",
      code: "embedding_done",
      message: `Embedding: ${embedStats.totalEmbeddings} vectors in ${embedStats.batches} batches`,
      metrics: { vectors: embedStats.totalEmbeddings, batches: embedStats.batches },
    });
  } catch (err) {
    embedFailed = true;
    config?.progress?.report({
      level: "stage",
      stage: "embedding",
      status: "failed",
      code: "embedding_failed",
      message: `Embedding failed`,
      error: (err as Error).message,
    });
  }

  // Cleanup: iterate ALL results (path-independent), not just downloadedFiles.
  // Works already marked "ready" by earlier successful embed chunks survive.
  const succeeded = new Set(results.filter((r) => r.status === "ingested").map((r) => r.workId));
  const duplicates = new Set(results.filter((r) => r.status === "duplicate").map((r) => r.workId));
  const failedWorkIds: string[] = [];

  if (embedFailed) {
    for (const r of results) {
      if (r.status !== "ingested") continue;
      const status = getWorkEmbeddingStatus(r.workId);
      if (status !== "ready") failedWorkIds.push(r.workId);
    }
  } else {
    for (const { workId } of downloadedFiles) {
      if (!duplicates.has(workId) && !succeeded.has(workId)) failedWorkIds.push(workId);
    }
  }

  if (failedWorkIds.length > 0) {
    await cleanupLanceDbForWorks(failedWorkIds);
  }

  const failedSet = new Set(failedWorkIds);
  for (const { workId, path, contentHash } of downloadedFiles) {
    if (failedSet.has(workId)) cleanupFailedWork(workId, path, contentHash);
  }
  const downloadedWorkIds = new Set(downloadedFiles.map((d) => d.workId));
  for (const id of failedWorkIds) {
    if (!downloadedWorkIds.has(id)) cleanupFailedWork(id);
  }

  for (const r of results) {
    if (r.status === "ingested" && failedSet.has(r.workId)) r.status = "failed";
  }
  // Ingestion moves a PDF into the store first thing: one still staged was never ingested
  // (stopped or skipped before it started, or failed before hashing)
  for (const item of items) discardStagedPdf(item.input.pdfPath);

  return results;
}

// ─── Embed flusher ───

export interface EmbedFlusherStats {
  totalEmbeddings: number;
  batches: number;
}

/** Background embed flusher — drains queue in batches, writes to LanceDB */
export async function runEmbedFlusher(
  queue: BoundedQueue<PendingEmbedding>,
  flushSize: number,
  tracer?: Tracer,
): Promise<EmbedFlusherStats> {
  let total = 0;
  let batches = 0;
  while (!queue.isClosed || queue.length > 0) {
    const batch = await queue.waitForDrain(flushSize);
    if (batch.length === 0) continue;
    const flushSpan = tracer?.startSpan("embed_flush", {
      kind: "embedding",
      pid: PID.INGESTION,
      tid: TID_BACKGROUND,
      attrs: { batchSize: batch.length, batchIndex: batches },
    });
    try {
      await batchEmbedChunk(batch, tracer);
      flushSpan?.end();
    } catch (err) {
      flushSpan?.setStatus("error");
      flushSpan?.end();
      tracer?.event("embed_flusher_error", { pid: PID.INGESTION, attrs: { error: (err as Error).message } });
      log.error({ module: "Pipeline" }, `Embed flusher error, closing queue: ${(err as Error).message}`);
      queue.close();
      throw err;
    }
    total += batch.length;
    batches++;
  }
  return { totalEmbeddings: total, batches };
}

// ─── Single item processor (fulltext vs PDF+OCR branching) ───

interface ItemContext {
  ocrSem: Semaphore;
  downloadSem: Semaphore | null;
  embedQueue: BoundedQueue<PendingEmbedding>;
  libraryId: string;
  signal?: AbortSignal;
  progress?: ProgressReporter;
  tracer?: Tracer;
  funnel?: PaperFunnel;
  paperTidMap?: Map<string, number>;
}

async function runSingleItem(item: PipelineItem, ctx: ItemContext): Promise<PipelineResult> {
  const { input, fullText } = item;

  if (fullText != null) {
    return runFullTextPath(input, fullText, ctx, item.fulltextSource, item.acquisitionTrace);
  }
  return runPdfOcrPath(item, ctx);
}

/**
 * Single-item ingestion entry point for streaming use.
 * Called by OnlineSearch via AcquisitionPipeline's onAcquired callback.
 */
export async function ingestSingleItem(
  item: PipelineItem,
  ctx: {
    ocrSem: Semaphore;
    embedQueue: BoundedQueue<PendingEmbedding>;
    libraryId: string;
    signal?: AbortSignal;
    progress?: ProgressReporter;
    tracer?: Tracer;
    funnel?: PaperFunnel;
    paperTidMap?: Map<string, number>;
  },
): Promise<PipelineResult> {
  return runSingleItem(item, {
    ocrSem: ctx.ocrSem,
    downloadSem: null,
    embedQueue: ctx.embedQueue,
    libraryId: ctx.libraryId,
    signal: ctx.signal,
    progress: ctx.progress,
    tracer: ctx.tracer,
    funnel: ctx.funnel,
    paperTidMap: ctx.paperTidMap,
  });
}

async function runFullTextPath(
  input: IngestionInput,
  fullText: ExtractedFullText,
  ctx: ItemContext,
  fulltextSource?: PipelineItem["fulltextSource"],
  acquisitionTrace?: AcquisitionTraceEntry[],
): Promise<PipelineResult> {
  const title = input.metadata?.title;
  ctx.progress?.paper(
    input.workId,
    "fulltext",
    "start",
    { code: "fulltext_extracting", message: "Extracting content from full text" },
    title,
  );

  const tid = ctx.paperTidMap?.get(input.workId) ?? 0;
  const stepCtx: StepContext = {
    paperId: input.workId,
    libraryId: ctx.libraryId,
    signal: ctx.signal,
    tracer: ctx.tracer,
    tracerPid: PID.INGESTION,
    tracerTid: tid,
    onProgress: (stepName, status) => {
      ctx.progress?.paper(input.workId, stepName, mapStepStatus(status), stepText(stepName, status), title);
    },
  };

  try {
    const result = await fullTextIngestStep.run(
      {
        workId: input.workId,
        fullText,
        sourceMode: input.sourceMode,
        metadata: { ...input.metadata, sourceUrl: fullText.sourceUrl },
      },
      stepCtx,
    );

    if (result.output.abstractOnly === true) {
      ctx.progress?.paper(input.workId, "fulltext", "done", ABSTRACT_ONLY_TEXT, title);
      return { workId: result.output.workId, status: "abstract-only", contentHash: result.output.contentHash };
    }

    if (result.output.isDuplicate) {
      ctx.funnel?.recordIngestDuplicate(input.workId);
      ctx.progress?.paper(input.workId, "fulltext", "done", DUPLICATE_TEXT, title);
      return { workId: result.output.workId, status: "duplicate", contentHash: result.output.contentHash };
    }

    const ingestEndWall = Date.now();
    const chunkTexts = result.output.pendingEmbeddings.map((e) => e.text);
    const totalChars = chunkTexts.reduce((sum, t) => sum + t.length, 0);
    emitIngestionPhaseSpans(ctx, input.workId, result.output.timings, ingestEndWall, {
      sqlite: {
        chunk_count: result.output.objectCount,
        avg_chunk_chars: chunkTexts.length > 0 ? Math.round(totalChars / chunkTexts.length) : 0,
        rows_written: result.output.objectCount,
      },
    });
    const eqSpan = ctx.tracer?.startSpan("embed_enqueue", {
      kind: "tool",
      pid: PID.INGESTION,
      tid,
      attrs: { pendingCount: result.output.pendingEmbeddings.length },
    });
    try {
      await pushAllEmbeddings(ctx, result.output.pendingEmbeddings);
    } catch (err) {
      eqSpan?.setStatus("error");
      throw err;
    } finally {
      eqSpan?.end();
    }
    updateAcquisitionMetadata(result.output.workId, fulltextSource ?? "html_api", acquisitionTrace);
    ctx.funnel?.recordIngestion(result.output.workId, result.output.objectCount);
    ctx.progress?.paper(input.workId, "fulltext", "done", INGESTED_TEXT, title);
    return {
      workId: result.output.workId,
      status: "ingested",
      contentHash: result.output.contentHash,
      timings: { ingestMs: result.durationMs },
    };
  } catch (err) {
    ctx.funnel?.recordIngestFailure(input.workId);
    if (ctx.signal?.aborted === true) ctx.progress?.paper(input.workId, "fulltext", "done", CANCELLED_TEXT, title);
    else ctx.progress?.paper(input.workId, "fulltext", "failed", ingestFailedText(err), title);
    throw err;
  }
}

async function runPdfOcrPath(item: PipelineItem, ctx: ItemContext): Promise<PipelineResult> {
  const title = item.input.metadata?.title;
  ctx.progress?.paper(
    item.input.workId,
    "pdf_ocr",
    "start",
    { code: "pdf_ocr", message: "Processing PDF with OCR" },
    title,
  );

  const tid = ctx.paperTidMap?.get(item.input.workId) ?? 0;
  const stepCtx: StepContext = {
    paperId: item.input.workId,
    semaphores: { ingest: ctx.ocrSem },
    onProgress: (stepName, status) => {
      ctx.progress?.paper(item.input.workId, stepName, mapStepStatus(status), stepText(stepName, status), title);
    },
    libraryId: ctx.libraryId,
    signal: ctx.signal,
    tracer: ctx.tracer,
    tracerPid: PID.INGESTION,
    tracerTid: tid,
  };

  try {
    const result = await ingestStep.run(
      {
        workId: item.input.workId,
        filePath: item.input.pdfPath,
        sourceMode: item.input.sourceMode,
        metadata: item.input.metadata,
      },
      stepCtx,
    );

    if (result.output.abstractOnly === true) {
      ctx.progress?.paper(item.input.workId, "pdf_ocr", "done", ABSTRACT_ONLY_TEXT, title);
      return { workId: result.output.workId, status: "abstract-only", contentHash: result.output.contentHash };
    }

    if (result.output.isDuplicate) {
      ctx.funnel?.recordIngestDuplicate(item.input.workId);
      ctx.progress?.paper(item.input.workId, "pdf_ocr", "done", DUPLICATE_TEXT, title);
      return { workId: result.output.workId, status: "duplicate", contentHash: result.output.contentHash };
    }

    const ingestEndWall = Date.now();
    const pdfChunkTexts = result.output.pendingEmbeddings.map((e) => e.text);
    const pdfTotalChars = pdfChunkTexts.reduce((sum, t) => sum + t.length, 0);
    const pdfChunkCount = result.output.pendingEmbeddings.length;
    emitIngestionPhaseSpans(ctx, item.input.workId, result.output.timings, ingestEndWall, {
      sqlite: {
        chunk_count: pdfChunkCount,
        avg_chunk_chars: pdfChunkCount > 0 ? Math.round(pdfTotalChars / pdfChunkCount) : 0,
        rows_written: pdfChunkCount,
      },
    });
    const eqSpan = ctx.tracer?.startSpan("embed_enqueue", {
      kind: "tool",
      pid: PID.INGESTION,
      tid,
      attrs: { pendingCount: result.output.pendingEmbeddings.length },
    });
    try {
      await pushAllEmbeddings(ctx, result.output.pendingEmbeddings);
    } catch (err) {
      eqSpan?.setStatus("error");
      throw err;
    } finally {
      eqSpan?.end();
    }
    updateAcquisitionMetadata(result.output.workId, item.fulltextSource ?? "pdf_ocr", item.acquisitionTrace);
    ctx.funnel?.recordIngestion(result.output.workId, result.output.objectCount);
    const storedTitle = result.output.title ?? item.input.metadata?.title;
    ctx.progress?.paper(item.input.workId, "pdf_ocr", "done", INGESTED_TEXT, storedTitle ?? title);
    return {
      workId: result.output.workId,
      status: "ingested",
      title: storedTitle,
      contentHash: result.output.contentHash,
      timings: { ingestMs: result.durationMs },
    };
  } catch (err) {
    ctx.funnel?.recordIngestFailure(item.input.workId);
    if (ctx.signal?.aborted === true) ctx.progress?.paper(item.input.workId, "pdf_ocr", "done", CANCELLED_TEXT, title);
    else ctx.progress?.paper(item.input.workId, "pdf_ocr", "failed", ingestFailedText(err), title);
    throw err;
  }
}

/** Queue a paper's vectors; a stop that cuts the push short leaves the paper incomplete, so it fails. */
async function pushAllEmbeddings(ctx: ItemContext, pending: PendingEmbedding[]): Promise<void> {
  const pushed = await ctx.embedQueue.pushBatch(pending, ctx.signal);
  if (pushed < pending.length) throw new Error(`Stopped after queueing ${pushed} of ${pending.length} vectors`);
}

/** Reconstruct per-phase ingestion spans from post-hoc timing data. */
function emitIngestionPhaseSpans(
  ctx: ItemContext,
  workId: string,
  timings: Record<string, number> | undefined,
  anchorWallMs?: number,
  phaseAttrs?: Record<string, Record<string, unknown>>,
): void {
  if (ctx.tracer == null || timings == null) return;
  const tid = ctx.paperTidMap?.get(workId) ?? 0;
  const sumMs = Object.values(timings).reduce((a, b) => a + b, 0);
  let wallOffset = (anchorWallMs ?? Date.now()) - sumMs;
  for (const [phase, ms] of Object.entries(timings)) {
    const extra = phaseAttrs?.[phase] ?? {};
    ctx.tracer.addCompletedSpan(phase, wallOffset, ms, {
      kind: "tool",
      pid: PID.INGESTION,
      tid,
      attrs: { workId, durationMs: ms, ...extra },
    });
    wallOffset += ms;
  }
}

/** Map BaseStep status to ProgressReporter status */
function mapStepStatus(status: "waiting" | "processing" | "done" | "failed"): "start" | "progress" | "done" | "failed" {
  return status === "waiting" || status === "processing" ? "progress" : status;
}

// ─── Per-paper progress lines (the client words them from `code`) ───

const STEP_CODES = {
  waiting: "step_waiting",
  processing: "step_processing",
  done: "step_done",
  failed: "step_failed",
} as const;

function stepText(stepName: string, status: keyof typeof STEP_CODES): ProgressText {
  return { code: STEP_CODES[status], message: `${stepName}: ${status}` };
}

const ABSTRACT_ONLY_TEXT: ProgressText = { code: "abstract_only", message: "abstract-only: no body; indexing skipped" };
const DUPLICATE_TEXT: ProgressText = { code: "duplicate", message: "Duplicate detected, skipped" };
const INGESTED_TEXT: ProgressText = { code: "ingested", message: "Ingestion complete" };
const CANCELLED_TEXT: ProgressText = { code: "ingest_cancelled", message: "Stopped before ingestion completed" };

function ingestFailedText(err: unknown): ProgressText {
  return {
    code: "ingest_failed",
    message: "Ingestion failed",
    error: err instanceof Error ? err.message : String(err),
  };
}
