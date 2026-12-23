import pMap from "p-map";
import { cleanupFailedWork, type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import { cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter";
import {
  hasActiveEmbeddingRun,
  startEmbedRun,
  type EmbedFlusherStats,
  type EmbedRun,
} from "@/Services/Ingestion/EmbedFlusher";
import { getWorkEmbeddingStatus, updateAcquisitionMetadata } from "@/Services/Ingestion/IngestionRepository";
import { discardStagedPdf } from "@/Services/Ingestion/ContentStore";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import type { Result } from "@/Lib/Result";
import { ingestStep } from "@/Services/Ingestion/Steps/IngestStep";
import { fullTextIngestStep } from "@/Services/Ingestion/Steps/FullTextIngestStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import type { IngestionInput } from "@/Types/Retrieval";
import type { ExtractedFullText } from "@/Providers/FullText/Types";
import type { ProgressReporter, ProgressText } from "@/Lib/Pipeline/ProgressReporter";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import type { PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { isUnreadablePdf } from "@/Providers/OCR/Types";
import { log } from "@/Lib/Logger";
import { errorText } from "@/Lib/Errors/ErrorContext";

const STALL_CHECK_MS = 5_000;

/** Single step in the acquisition fallback chain */
export interface AcquisitionTraceEntry {
  provider: string; // 'fulltext:pmc' | 'fulltext:unpaywall' | 'cross_library' | 'download:fetch' | ...
  success: boolean;
  error?: string;
  /** Classified failure category (see Lib/Errors/ErrorClassifier) — set only on failures. */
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
  /** What progress lines call the paper until it has a title: an upload's file name. */
  label?: string;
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
 * Used by local upload (Papers route), the browser connector and Zotero import.
 * Items enter as they arrive: an array all at once, an async iterable each as it is yielded (Zotero
 * import hands over each PDF once copied); results follow the order they arrived in. An iterable must
 * not throw (its producer counts its own failures): the run's cleanup comes after it ends. ocrSem
 * controls OCR concurrency; BoundedQueue provides embed backpressure.
 */
export async function runIngestionPipeline(
  items: readonly PipelineItem[] | AsyncIterable<PipelineItem>,
  config: Partial<PipelineConfig> & Pick<PipelineConfig, "libraryId">,
): Promise<PipelineResult[]> {
  const settings = getSettings();
  const { onlineSearch } = settings;
  const concurrency = config?.concurrency ?? onlineSearch.initialConcurrency;
  const maxConcurrency = config?.maxConcurrency ?? onlineSearch.maxConcurrency;
  const stallThresholdMs = config?.stallThresholdMs ?? onlineSearch.stallThresholdMs;

  const embedBatchSize = settings.embedding.batchSize ?? 64;
  const ocrSem = new Semaphore(concurrency);
  const downloadSem = config?.downloadConcurrency != null ? new Semaphore(config.downloadConcurrency) : null;
  const embedRun = startEmbedRun({ flushSize: embedBatchSize });

  let lastProgressTime = Date.now();
  const stopped = () => config.signal?.aborted === true; // read afresh: a stop lands while items await
  const downloadedFiles: { workId: string; path: string; contentHash?: string }[] = [];
  const arrived: PipelineItem[] = []; // results[i] is arrived[i]'s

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

  let results: PipelineResult[] = [];
  let finished!: FinishIngestionRunResult;
  try {
    results = await pMap(
      items,
      async (item, index): Promise<PipelineResult> => {
        arrived[index] = item;
        if (stopped()) return { workId: item.input.workId, status: "cancelled" };

        let resolvedWorkId = item.input.workId;
        try {
          const ingestResult = await runSingleItem(item, {
            ocrSem,
            downloadSem,
            embedRun,
            libraryId: config.libraryId,
            signal: config?.signal,
            progress: config?.progress,
            onWorkResolved: (id) => {
              resolvedWorkId = id;
            },
          });
          lastProgressTime = Date.now();

          if (ingestResult.status === "duplicate") return ingestResult;
          if (ingestResult.status === "ingested") config?.onIngested?.(ingestResult.workId);

          // Track downloaded files for cleanup
          if (item.fullText == null && ingestResult.status !== "abstract-only") {
            downloadedFiles.push({
              workId: ingestResult.workId,
              path: item.input.pdfPath,
              contentHash: ingestResult.contentHash,
            });
          }

          return ingestResult;
        } catch (err) {
          lastProgressTime = Date.now();
          // Track downloaded files for cleanup even on failure (using real upgraded id if written)
          if (item.fullText == null) {
            downloadedFiles.push({ workId: resolvedWorkId, path: item.input.pdfPath });
          }
          const status = stopped() ? "cancelled" : "failed";
          return { workId: resolvedWorkId, status, error: (err as Error).message };
        }
      },
      { concurrency: 50, stopOnError: false },
    );
  } finally {
    clearInterval(stallDetector);
    // A stop ends the run here too: steps in flight were cancelled, and the vectors already queued are
    // still written, so each paper is either complete or rolled back below with the cancelled ones.
    finished = await finishIngestionRun(
      embedRun,
      results.filter((r) => r.status !== "duplicate").map((r) => r.workId),
    );
  }

  const { embed, incomplete } = finished;
  if (arrived.length === 0) return results;
  if (embed.ok) {
    config?.progress?.report({
      level: "stage",
      stage: "embedding",
      status: "done",
      code: "embedding_done",
      message: `Embedding: ${embed.data.totalEmbeddings} vectors in ${embed.data.batches} batches`,
      metrics: { vectors: embed.data.totalEmbeddings, batches: embed.data.batches },
    });
  } else {
    config?.progress?.report({
      level: "stage",
      stage: "embedding",
      status: "failed",
      code: "embedding_failed",
      message: `Embedding failed`,
      error: embed.error.message,
    });
  }

  // Cleanup: iterate ALL results (path-independent), not just downloadedFiles. Works whose vectors
  // all landed are already "ready"; any other work written here was withdrawn (or kept for startup
  // cleanup if vector deletion failed) by finishIngestionRun above.
  const succeeded = new Set(results.filter((r) => r.status === "ingested").map((r) => r.workId));
  const duplicates = new Set(results.filter((r) => r.status === "duplicate").map((r) => r.workId));
  const failedSet = new Set(incomplete);
  // Downloads that never became a work: their files go too.
  const failedDownloads = downloadedFiles.filter(
    ({ workId }) => !duplicates.has(workId) && !succeeded.has(workId) && !failedSet.has(workId),
  );
  for (const { workId, path, contentHash } of failedDownloads) {
    cleanupFailedWork(workId, path, contentHash);
    failedSet.add(workId);
  }

  if (failedSet.size > 0) {
    // Papers whose vectors were never written were rolled back above. Their result and their line in the
    // task's log (which said "ingested") carry why, so uploads, imports and the connector can show it.
    const reason = embed.ok
      ? "Stopped before all its vectors were written"
      : `Embedding failed: ${embed.error.message}`;
    for (const [i, r] of results.entries()) {
      if (r.status !== "ingested" || !failedSet.has(r.workId)) continue;
      r.status = "failed";
      r.error = reason;
      const input = arrived[i]?.input;
      const title = r.title ?? input?.metadata?.title ?? arrived[i]?.label;
      config.progress?.paper(input?.workId ?? r.workId, "embedding", "failed", ingestFailedText(reason), title);
    }
  }
  // Ingestion moves a PDF into the store first thing: one still staged was never ingested
  // (stopped or skipped before it started, or failed before hashing)
  for (const item of arrived) discardStagedPdf(item.input.pdfPath);

  return results;
}

export interface FinishIngestionRunResult {
  embed: Result<EmbedFlusherStats>;
  /** Pending works whose vectors, rows and stored files were withdrawn now. */
  withdrawn: string[];
  /** Pending works whose vectors could not be deleted; kept for startup cleanup. */
  keptForStartup: string[];
  /** Every incomplete work (withdrawn + keptForStartup): callers must not treat them as ingested. */
  incomplete: string[];
}

/**
 * Unified ingestion run finalizer: close the embed queue, wait for the flusher to drain, and
 * withdraw every work attempted or enqueued by this run that did not reach "ready".
 * Shared by runIngestionPipeline, IngestPapers, and OnlineSearch.
 */
export async function finishIngestionRun(
  embedRun: EmbedRun,
  attemptedWorkIds?: Iterable<string>,
): Promise<FinishIngestionRunResult> {
  const embed = await embedRun.close();
  const candidates = new Set<string>(embedRun.enqueuedWorkIds());
  if (attemptedWorkIds != null) {
    for (const id of attemptedWorkIds) candidates.add(id);
  }
  const { withdrawn, keptForStartup } = await withdrawUnembeddedWorks(candidates);
  return { embed, withdrawn, keptForStartup, incomplete: [...withdrawn, ...keptForStartup] };
}

/**
 * After a run's vector queue has drained, a work it wrote that is still "pending" never gets the rest
 * of its vectors: withdraw it now, rows and stored files with it. Left in place it stayed searchable
 * until the next start removed it as a crash leftover, taking the evidence of runs that had cited it
 * (11-09 RLHF run, docs/plans/2026-11-09-pending-works-after-embedding-failure.md). When their
 * vectors cannot be deleted they are kept for the startup cleanup and reported in `keptForStartup`.
 */
async function withdrawUnembeddedWorks(
  workIds: Iterable<string>,
): Promise<{ withdrawn: string[]; keptForStartup: string[] }> {
  const pending = [...new Set(workIds)].filter(
    (id) => getWorkEmbeddingStatus(id) === "pending" && !hasActiveEmbeddingRun(id),
  );
  if (pending.length === 0) return { withdrawn: [], keptForStartup: [] };
  const vectors = await cleanupLanceDbForWorks(pending);
  if (!vectors.ok) {
    log.warn(
      { module: "Pipeline" },
      `Kept ${pending.length} works without all their vectors for the next start: ${vectors.error.message}`,
    );
    return { withdrawn: [], keptForStartup: pending };
  }
  for (const id of pending) cleanupFailedWork(id);
  log.warn({ module: "Pipeline" }, `Withdrew ${pending.length} works whose vectors were not all written`);
  return { withdrawn: pending, keptForStartup: [] };
}

// ─── Single item processor (fulltext vs PDF+OCR branching) ───

interface ItemContext {
  ocrSem: Semaphore;
  downloadSem: Semaphore | null;
  embedRun: EmbedRun;
  libraryId: string;
  signal?: AbortSignal;
  progress?: ProgressReporter;
  tracer?: Tracer;
  funnel?: PaperFunnel;
  paperTidMap?: Map<string, number>;
  /** Called once a non-duplicate, non-abstract work row is written, with its actual persisted workId. */
  onWorkResolved?: (workId: string) => void;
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
 * Called by OnlineSearch and IngestPapers via AcquisitionPipeline's onAcquired callback.
 */
export async function ingestSingleItem(
  item: PipelineItem,
  ctx: {
    ocrSem: Semaphore;
    embedRun: EmbedRun;
    libraryId: string;
    signal?: AbortSignal;
    progress?: ProgressReporter;
    tracer?: Tracer;
    funnel?: PaperFunnel;
    paperTidMap?: Map<string, number>;
    onWorkResolved?: (workId: string) => void;
  },
): Promise<PipelineResult> {
  return runSingleItem(item, {
    ocrSem: ctx.ocrSem,
    downloadSem: null,
    embedRun: ctx.embedRun,
    libraryId: ctx.libraryId,
    signal: ctx.signal,
    progress: ctx.progress,
    tracer: ctx.tracer,
    funnel: ctx.funnel,
    paperTidMap: ctx.paperTidMap,
    onWorkResolved: ctx.onWorkResolved,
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

    ctx.onWorkResolved?.(result.output.workId);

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
      await pushAllEmbeddings(ctx, result.output.workId, result.output.pendingEmbeddings);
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
  const title = item.input.metadata?.title ?? item.label;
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

    ctx.onWorkResolved?.(result.output.workId);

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
      await pushAllEmbeddings(ctx, result.output.workId, result.output.pendingEmbeddings);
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
async function pushAllEmbeddings(ctx: ItemContext, workId: string, pending: PendingEmbedding[]): Promise<void> {
  await ctx.embedRun.enqueue(workId, pending, ctx.signal);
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
    code: isUnreadablePdf(err) ? "pdf_unreadable" : "ingest_failed",
    message: "Ingestion failed",
    error: errorText(err),
  };
}
