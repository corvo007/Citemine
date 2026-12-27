import pMap from "p-map";
import { fullTextStep, type FullTextOutput } from "@/Services/Ingestion/Steps/FullTextStep";
import { downloadStep, type DownloadOutput } from "@/Services/Ingestion/Steps/DownloadStep";
import { raceFullTextAndPdf } from "@/Services/Ingestion/AcquisitionRace";
import {
  enrichMissingWorkMetadata,
  findExistingWork,
  findReusableFullTextByDoi,
  getWorkFileLocation,
} from "@/Services/Ingestion/IngestionRepository";
import { db } from "@/DB/Client";
import { libraryWorks } from "@/DB/Schema";
import { fromStoredLocation, STAGING_DIRS, discardStagedPdf } from "@/Services/Ingestion/ContentStore";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";
import { retainAbstractOnly } from "@/Services/Ingestion/MetadataOnly";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import type { StepContext, StepResult } from "@/Lib/Pipeline/BaseStep";
import type { ProviderAttempt } from "@/Lib/Pipeline/ProviderAttempt";
import type { PipelineItem, AcquisitionTraceEntry } from "@/Services/Ingestion/IngestionPipeline";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { paperToIngestionMetadata } from "@/Lib/Paper/PaperMetadata";
import type {
  FullTextGlobalConfig,
  FullTextProviderConfig,
  PdfSourceProviderConfig,
  DownloadProviderConfig,
} from "@/Types/ProviderSettings";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import type { PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { log, runWithLogContext } from "@/Lib/Logger";

export interface AcquisitionConfig {
  fullText: FullTextGlobalConfig;
  fullTextProviders: FullTextProviderConfig[];
  pdfSourceProviders: PdfSourceProviderConfig[];
  downloadProviders: DownloadProviderConfig[];
  acquisitionMode?: "fallback" | "race";
  /** Dev: skip dedup, re-acquire existing papers for end-to-end benchmarking. */
  fresh?: boolean;
  fulltextConcurrency: number;
  downloadConcurrency: number;
  pMapConcurrency: number;
  tracer?: Tracer;
  funnel?: PaperFunnel;
  paperTidMap?: Map<string, number>;
  /** Called once per paper when its acquisition is over, whatever the outcome (after `onAcquired` returns). */
  onSettled?: (paper: NormalizedPaper) => void;
}

export interface AcquisitionStats {
  acquired: number;
  skipped: number;
  fallback: number;
}

/**
 * Acquire papers: stored work (local, orphans included) → fulltext → PDF download → metadata fallback.
 *
 * Key design: streaming — onAcquired fires as soon as each paper is obtained,
 * so downstream ingestion (OCR/embed) can start while other papers are still
 * being acquired. No batch boundary between acquisition and ingestion.
 * onAcquired settles once it has ingested the item or given up on it: a downloaded PDF still
 * staged then is removed.
 */
export async function acquirePapers(
  papers: NormalizedPaper[],
  libraryId: string,
  config: AcquisitionConfig,
  onAcquired: (item: PipelineItem, paper: NormalizedPaper) => void | Promise<void>,
  onFallback?: (paper: NormalizedPaper, reason: string, retainedWorkId?: string) => void,
  signal?: AbortSignal,
  onSkipped?: (workId: string, paper: NormalizedPaper) => void,
): Promise<AcquisitionStats> {
  if (!existsSync(STAGING_DIRS.online)) mkdirSync(STAGING_DIRS.online, { recursive: true });

  const stats: AcquisitionStats = { acquired: 0, skipped: 0, fallback: 0 };
  const fulltextSem = new Semaphore(config.fulltextConcurrency);
  const downloadSem = new Semaphore(config.downloadConcurrency);
  const semaphores: Record<string, Semaphore> = { fulltext: fulltextSem, download: downloadSem };

  // Stall detector for download semaphore (mirrors IngestionPipeline pattern)
  let lastDownloadProgress = Date.now();
  const maxDownloadConcurrency = config.downloadConcurrency * 3;
  const downloadStallDetector = setInterval(() => {
    if (downloadSem.max >= maxDownloadConcurrency) return;
    if (Date.now() - lastDownloadProgress >= 15_000) {
      downloadSem.resize(downloadSem.max + 1);
      lastDownloadProgress = Date.now();
      config.tracer?.event("stall_detected", { pid: PID.ACQUISITION, attrs: { newConcurrency: downloadSem.max } });
      log.info({ module: "Acquisition" }, `Download stall → concurrency expanded to ${downloadSem.max}`);
    }
  }, 5_000);

  // Every paper whose full text is already indexed is reused before any download: a quota that stops
  // the downloads once it is met used to leave such papers unread, and their abstracts stood in for
  // text the library had (11-10: seven abstracts in ten quick searches).
  const toAcquire =
    onSkipped != null && config.fresh !== true
      ? papers.filter((paper) => !reuseIndexedWork(paper, libraryId, config, stats, onSkipped))
      : papers;

  await pMap(
    toAcquire,
    async (paper) => {
      try {
        if (signal?.aborted === true) return;
        const acquired = (item: PipelineItem) => onAcquired(item, paper);
        await processPaper(paper, libraryId, config, semaphores, stats, acquired, onFallback, signal, onSkipped);
        lastDownloadProgress = Date.now();
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        const errMsg = (err as Error).message;
        log.error({ module: "Acquisition" }, `Unexpected error for "${paper.title.slice(0, 50)}": ${errMsg}`);
        onFallback?.(paper, errMsg);
        stats.fallback++;
      } finally {
        config.onSettled?.(paper);
      }
    },
    { concurrency: config.pMapConcurrency, stopOnError: false },
  );

  clearInterval(downloadStallDetector);
  return stats;
}

/** Monotonic counter for workId uniqueness — guarantees no collision under concurrent pMap. */
let workIdCounter = 0;

// ─── Per-paper processing ───

/**
 * A work already stored stands for the paper: it is tagged into this library and the paper's metadata
 * fills what the stored record lacks. Enrichment only fills missing or placeholder fields and never
 * overwrites trusted values, so withholding it on an exact title + first-author fingerprint would keep
 * "Unknown" metadata on the reused work for good.
 */
function tagExistingWork(
  match: { id: string; matchedBy: string },
  paper: NormalizedPaper,
  libraryId: string,
  config: AcquisitionConfig,
  stats: AcquisitionStats,
  tid: number,
): {
  metadata: ReturnType<typeof paperToIngestionMetadata>;
  enrichedFields: ReturnType<typeof enrichMissingWorkMetadata>;
} {
  const metadata = paperToIngestionMetadata(paper);
  const enrichedFields = enrichMissingWorkMetadata(match.id, metadata);
  db.insert(libraryWorks).values({ libraryId, workId: match.id }).onConflictDoNothing().run();
  config.tracer?.event("paper_skipped_dedup", {
    pid: PID.ACQUISITION,
    tid,
    attrs: { doi: paper.doi, matchedBy: match.matchedBy, metadataEnriched: enrichedFields },
  });
  config.funnel?.recordAcquisition(paper, "db_skipped");
  stats.skipped++;
  return { metadata, enrichedFields };
}

/**
 * Whether the paper's full text is already indexed and needs no download: a publisher page stored as
 * text, or a work with indexed text under the same DOI. Then it is tagged and handed to `onSkipped`.
 */
function reuseIndexedWork(
  paper: NormalizedPaper,
  libraryId: string,
  config: AcquisitionConfig,
  stats: AcquisitionStats,
  onSkipped: (workId: string, paper: NormalizedPaper) => void,
): boolean {
  const match = findExistingWork(paper.doi ?? null, computeTitleFingerprint(paper.title, paper.authors), {
    includeOrphans: true,
  });
  if (match == null) return false;
  const fileLocation = getWorkFileLocation(match.id);
  if (fileLocation == null) return false;
  const isUrl = fileLocation.startsWith("http://") || fileLocation.startsWith("https://");
  const reusableText = paper.doi != null && findReusableFullTextByDoi(paper.doi)?.id === match.id;
  if (!isUrl && !reusableText) return false;
  tagExistingWork(match, paper, libraryId, config, stats, 0);
  stats.acquired++;
  onSkipped(match.id, paper);
  return true;
}

async function processPaper(
  paper: NormalizedPaper,
  libraryId: string,
  config: AcquisitionConfig,
  semaphores: Record<string, Semaphore>,
  stats: AcquisitionStats,
  onAcquired: (item: PipelineItem) => void | Promise<void>,
  onFallback?: (paper: NormalizedPaper, reason: string, retainedWorkId?: string) => void,
  signal?: AbortSignal,
  onSkipped?: (workId: string, paper: NormalizedPaper) => void,
): Promise<void> {
  // 1. DB dedup (skipped in fresh mode — re-acquire for benchmarking)
  const dedupTid = config.tracer?.allocateTid(PID.ACQUISITION, paper.title.slice(0, 60)) ?? 0;
  const dedupSpan = config.tracer?.startSpan("dedup_check", {
    kind: "tool",
    pid: PID.ACQUISITION,
    tid: dedupTid,
    attrs: { doi: paper.doi, fresh: config.fresh ?? false },
  });
  const fp = computeTitleFingerprint(paper.title, paper.authors);
  // Orphans count: a paper removed from every library this run is still stored, and comes back without a fetch.
  const existingMatch = findExistingWork(paper.doi ?? null, fp, { includeOrphans: true });
  const existingWorkId = existingMatch?.id ?? null;
  if (existingMatch != null && existingWorkId != null && config.fresh !== true) {
    const { metadata, enrichedFields } = tagExistingWork(existingMatch, paper, libraryId, config, stats, dedupTid);
    dedupSpan?.setAttr("result", "skip_tagged");
    dedupSpan?.setAttr("matched_by", existingMatch.matchedBy);
    dedupSpan?.setAttr("metadata_enriched", enrichedFields);
    dedupSpan?.end();
    // Count toward quota: call onAcquired so the caller counts this paper toward targetIngested.
    // The ingestion pipeline will fast-dedup via content hash and return isDuplicate: true.
    const existingFileLoc = getWorkFileLocation(existingWorkId);
    if (existingFileLoc != null) {
      // Reuse indexed text without reopening its source PDF when the caller handles reuse.
      // The original file may be unavailable while the indexed evidence remains usable.
      const reusableText =
        onSkipped != null && paper.doi != null && findReusableFullTextByDoi(paper.doi)?.id === existingWorkId;
      const isUrl = existingFileLoc.startsWith("http://") || existingFileLoc.startsWith("https://");
      if (isUrl || reusableText) {
        stats.acquired++;
        onSkipped?.(existingWorkId, paper);
        return;
      }
      await onAcquired({
        input: {
          workId: existingWorkId,
          pdfPath: fromStoredLocation(existingFileLoc) ?? existingFileLoc,
          sourceMode: "online",
          metadata,
        },
        fulltextSource: "cross_library",
        acquisitionTrace: [{ provider: "dedup_tag", success: true }],
      });
      stats.acquired++;
    }
    return;
  }
  dedupSpan?.setAttr("result", existingWorkId != null ? "fresh_reacquire" : "new");
  dedupSpan?.end();

  const workId = `online-${Date.now()}-${(workIdCounter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const paperId = paper.doi ?? workId;
  const tracer = config.tracer;
  const tid = dedupTid;
  config.paperTidMap?.set(workId, tid);
  config.funnel?.bindWorkId(workId, paper);

  // Bind paperId to all downstream log calls via ALS
  return runWithLogContext({ paperId }, async () => {
    const metadata = paperToIngestionMetadata(paper);
    const ctx = buildStepCtx(workId, libraryId, semaphores, signal, tracer, tid);
    const trace: AcquisitionTraceEntry[] = [];
    const savePath = join(STAGING_DIRS.online, `${workId}.pdf`);
    const overlapPdf = config.fullText.enabled && config.fullText.fallbackToPdf && config.acquisitionMode === "race";

    let ftStart = 0;
    let ftMs = 0;
    const ftAttempts: ProviderAttempt[] = [];
    let ftResult: StepResult<FullTextOutput | null> | null = null;
    let dlStart = 0;
    let dlMs = 0;
    let dlResult: StepResult<DownloadOutput | null> | null = null;

    if (overlapPdf) {
      const raced = await raceFullTextAndPdf({
        paper,
        workId,
        libraryId,
        savePath,
        fullText: config.fullText,
        fullTextProviders: config.fullTextProviders,
        pdfSourceProviders: config.pdfSourceProviders,
        downloadProviders: config.downloadProviders,
        acquisitionMode: config.acquisitionMode,
        semaphores,
        ftAttempts,
        signal,
        tracer,
        tid,
      });
      ({ ftStart, ftResult, ftMs, dlStart, dlResult, dlMs } = raced);
    } else if (config.fullText.enabled) {
      // 2. FullText extraction (via BaseStep — has semaphore + abort + timing)
      ftStart = Date.now();
      ftResult = await fullTextStep.run(
        { paper, globalConfig: config.fullText, providers: config.fullTextProviders, attempts: ftAttempts },
        ctx,
      );
      ftMs = Date.now() - ftStart;
    }

    if (ftResult != null) {
      if (ftResult.output != null) {
        const src = normalizeProviderUrl(ftResult.output.fullText.sourceUrl);
        trace.push({ provider: `fulltext:${src}`, success: true, durationMs: ftMs });
        config.funnel?.recordAcquisition(paper, "success");
        tracer?.addCompletedSpan("fulltext", ftStart, ftMs, {
          kind: "tool",
          pid: PID.ACQUISITION,
          tid,
          attrs: {
            paperId: workId,
            success: true,
            source: src,
            output_chars: ftResult.output.fullText.sections.reduce((sum, s) => sum + s.text.length, 0),
          },
        });
        await onAcquired({
          input: { workId, pdfPath: "", sourceMode: "online", metadata },
          fullText: ftResult.output.fullText,
          fulltextSource: "html_api",
          acquisitionTrace: trace,
        });
        stats.acquired++;
        return;
      }
      for (const a of ftAttempts) if (!a.success) trace.push({ ...a, provider: `fulltext:${a.provider}` });
      trace.push({
        provider: "fulltext",
        success: false,
        durationMs: ftMs,
        category: "no_fulltext",
        ...(ftResult.error != null ? { error: ftResult.error } : {}),
      });
      tracer
        ?.addCompletedSpan("fulltext", ftStart, ftMs, {
          kind: "tool",
          pid: PID.ACQUISITION,
          tid,
          attrs: { paperId: workId, success: false },
        })
        .setStatus("error");
    }

    // 3. PDF download (via BaseStep — has semaphore + abort + timing). The PDF is staged until
    // ingestion moves it into the store; one a stop or a failure leaves staged is removed.
    if (dlResult == null && (!config.fullText.enabled || config.fullText.fallbackToPdf)) {
      dlStart = Date.now();
      dlResult = await downloadStep
        .run(
          {
            paper,
            savePath,
            pdfSourceProviders: config.pdfSourceProviders,
            downloadProviders: config.downloadProviders,
            acquisitionMode: config.acquisitionMode,
          },
          ctx,
        )
        .catch((err: unknown) => {
          discardStagedPdf(savePath); // a stop can land after the file is written
          throw err;
        });
      dlMs = Date.now() - dlStart;
    }

    if (dlResult?.output != null) {
      const dlProvider = dlResult.output.provider ?? "download";
      if (dlResult.output.resolveAttempts != null) {
        for (const a of dlResult.output.resolveAttempts) {
          if (!a.success)
            trace.push({
              provider: `resolve:${a.provider}`,
              success: false,
              error: a.error,
              category: a.category,
              durationMs: a.durationMs,
            });
        }
      }
      if (dlResult.output.downloadAttempts != null) {
        for (const a of dlResult.output.downloadAttempts) {
          if (!a.success)
            trace.push({
              provider: `dl:${a.provider}`,
              success: false,
              error: a.error,
              category: a.category,
              durationMs: a.durationMs,
            });
        }
      }
      const browserHtml = dlResult.output.fullText;
      trace.push({
        provider: `${browserHtml ? "fulltext" : "download"}:${dlProvider}`,
        success: true,
        durationMs: dlMs,
      });
      config.funnel?.recordAcquisition(paper, "success");
      tracer?.addCompletedSpan("download", dlStart, dlMs, {
        kind: "tool",
        pid: PID.ACQUISITION,
        tid,
        attrs: {
          paperId: workId,
          success: true,
          providers_attempted: trace.map((t) => t.provider),
          provider_succeeded: dlProvider,
        },
      });
      try {
        await onAcquired({
          input: {
            workId,
            pdfPath: dlResult.output.pdfPath,
            sourceMode: "online",
            metadata,
          },
          fullText: browserHtml,
          fulltextSource: browserHtml ? "html_api" : "pdf_ocr",
          acquisitionTrace: trace,
        });
      } finally {
        // Ingestion moves the PDF into the store first thing: one still staged was never ingested
        // (the caller's quota was met, a stop, or a failure before hashing)
        discardStagedPdf(savePath);
      }
      stats.acquired++;
      return;
    }
    // A step that threw fell back to null: its error is the record, not "every provider failed".
    if (dlResult != null) {
      trace.push({
        provider: "download",
        success: false,
        durationMs: dlMs,
        error: dlResult.error ?? "all_providers_failed",
        category: "all_providers_failed",
      });
      tracer
        ?.addCompletedSpan("download", dlStart, dlMs, {
          kind: "tool",
          pid: PID.ACQUISITION,
          tid,
          attrs: {
            paperId: workId,
            success: false,
            error: "all_providers_failed",
            providers_attempted: trace.map((t) => t.provider),
          },
        })
        .setStatus("error");
    }

    // 4. Metadata fallback
    tracer?.event("paper_fallback_metadata", {
      pid: PID.ACQUISITION,
      tid,
      attrs: { paperId: workId, title: paper.title.slice(0, 60) },
    });
    const failures = trace.filter((t) => !t.success);
    const lastFailure = failures.at(-1);
    const failDetail = failures.map((t) => `${t.provider}:${t.category ?? "?"}`).join(", ");
    const retained = retainAbstractOnly(
      { workId, pdfPath: paper.landingPageUrl ?? "", sourceMode: "online", metadata },
      libraryId,
      null,
      {
        bodyPresent: false,
        reason: failDetail || "all_providers_failed",
        bodyChars: 0,
        bodyWords: 0,
        abstract: paper.abstract ?? "",
        title: paper.title,
      },
    );
    config.funnel?.recordAcquisition(paper, "failed", {
      category: lastFailure?.category ?? "all_providers_failed",
      detail: failDetail,
    });
    onFallback?.(paper, failDetail || "all_providers_failed", retained.workId);
    stats.fallback++;
  }); // end runWithLogContext
}

// ─── Helpers ───

function normalizeProviderUrl(url: string | undefined): string {
  if (url == null || url.length === 0) return "unknown";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url.length > 40 ? url.slice(0, 40) : url;
  }
}

function buildStepCtx(
  workId: string,
  libraryId: string,
  semaphores: Record<string, Semaphore>,
  signal?: AbortSignal,
  tracer?: Tracer,
  tid?: number,
): StepContext {
  return { paperId: workId, libraryId, semaphores, signal, tracer, tracerPid: PID.ACQUISITION, tracerTid: tid };
}
