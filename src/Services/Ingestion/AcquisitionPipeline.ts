import pMap from "p-map";
import { fullTextStep } from "@/Services/Ingestion/Steps/FullTextStep";
import { downloadStep } from "@/Services/Ingestion/Steps/DownloadStep";
import {
  enrichMissingWorkMetadata,
  findExistingWork,
  findCrossLibraryContent,
  getWorkFileLocation,
} from "@/Services/Ingestion/IngestionRepository";
import { db } from "@/DB/Client";
import { libraryWorks } from "@/DB/Schema";
import { hasContentFile, contentPath } from "@/Services/Ingestion/ContentStore";
import { computeTitleFingerprint } from "@/Services/Ingestion/WorkIdentity";
import { retainAbstractOnly } from "@/Services/Ingestion/MetadataOnly";
import { Semaphore } from "@/Lib/Semaphore";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import type { PipelineItem, AcquisitionTraceEntry } from "@/Services/Ingestion/IngestionPipeline";
import type { NormalizedPaper, IngestionMetadata } from "@/Types/Retrieval";
import type {
  FullTextGlobalConfig,
  FullTextProviderConfig,
  PdfSourceProviderConfig,
  DownloadProviderConfig,
} from "@/Types/Settings";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import type { PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { existsSync, mkdirSync } from "node:fs";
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
  onlineDir: string;
  tracer?: Tracer;
  funnel?: PaperFunnel;
  paperTidMap?: Map<string, number>;
}

export interface AcquisitionStats {
  acquired: number;
  skipped: number;
  fallback: number;
}

/**
 * Acquire papers: fulltext → cross-lib reuse → PDF download → metadata fallback.
 *
 * Key design: streaming — onAcquired fires as soon as each paper is obtained,
 * so downstream ingestion (OCR/embed) can start while other papers are still
 * being acquired. No batch boundary between acquisition and ingestion.
 */
export async function acquirePapers(
  papers: NormalizedPaper[],
  libraryId: string,
  config: AcquisitionConfig,
  onAcquired: (item: PipelineItem) => void | Promise<void>,
  onFallback?: (paper: NormalizedPaper, reason: string) => void,
  signal?: AbortSignal,
  onSkipped?: (workId: string) => void,
): Promise<AcquisitionStats> {
  if (!existsSync(config.onlineDir)) mkdirSync(config.onlineDir, { recursive: true });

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

  await pMap(
    papers,
    async (paper) => {
      if (signal?.aborted === true) return;

      try {
        await processPaper(paper, libraryId, config, semaphores, stats, onAcquired, onFallback, signal, onSkipped);
        lastDownloadProgress = Date.now();
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        const errMsg = (err as Error).message;
        log.error({ module: "Acquisition" }, `Unexpected error for "${paper.title.slice(0, 50)}": ${errMsg}`);
        onFallback?.(paper, errMsg);
        stats.fallback++;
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

async function processPaper(
  paper: NormalizedPaper,
  libraryId: string,
  config: AcquisitionConfig,
  semaphores: Record<string, Semaphore>,
  stats: AcquisitionStats,
  onAcquired: (item: PipelineItem) => void | Promise<void>,
  onFallback?: (paper: NormalizedPaper, reason: string) => void,
  signal?: AbortSignal,
  onSkipped?: (workId: string) => void,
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
  const existingMatch = findExistingWork(paper.doi ?? null, fp);
  const existingWorkId = existingMatch?.id ?? null;
  if (existingWorkId != null && config.fresh !== true) {
    const metadata = buildMetadata(paper);
    // Both match modes already reuse the same global work. Enrichment only fills missing/placeholder
    // fields and never overwrites trusted values, so withholding it on an exact title+first-author
    // fingerprint would permanently preserve "Unknown" metadata on the reused work.
    const enrichedFields = enrichMissingWorkMetadata(existingWorkId, metadata);
    db.insert(libraryWorks).values({ libraryId, workId: existingWorkId }).onConflictDoNothing().run();
    dedupSpan?.setAttr("result", "skip_tagged");
    dedupSpan?.setAttr("matched_by", existingMatch?.matchedBy);
    dedupSpan?.setAttr("metadata_enriched", enrichedFields);
    dedupSpan?.end();
    config.tracer?.event("paper_skipped_dedup", {
      pid: PID.ACQUISITION,
      tid: dedupTid,
      attrs: { doi: paper.doi, fingerprint: fp, matchedBy: existingMatch?.matchedBy, metadataEnriched: enrichedFields },
    });
    config.funnel?.recordAcquisition(paper, "db_skipped");
    stats.skipped++;
    // Count toward quota: call onAcquired so the caller counts this paper toward targetIngested.
    // The ingestion pipeline will fast-dedup via content hash and return isDuplicate: true.
    const existingFileLoc = getWorkFileLocation(existingWorkId);
    if (existingFileLoc != null) {
      // fileLocation is a URL for fulltext-ingested papers (no local PDF exists).
      // These are already fully ingested with content + embeddings — skip re-ingestion
      // to avoid ENOENT from trying to read a URL as a file path.
      const isUrl = existingFileLoc.startsWith("http://") || existingFileLoc.startsWith("https://");
      if (isUrl) {
        stats.acquired++;
        onSkipped?.(existingWorkId);
        return;
      }
      await onAcquired({
        input: { workId: existingWorkId, pdfPath: existingFileLoc, sourceMode: "online", metadata },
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
    const metadata = buildMetadata(paper);
    const ctx = buildStepCtx(workId, libraryId, semaphores, signal, tracer, tid);
    const trace: AcquisitionTraceEntry[] = [];

    // 2. FullText extraction (via BaseStep — has semaphore + abort + timing)
    if (config.fullText.enabled) {
      const ftStart = Date.now();
      const ftResult = await fullTextStep.run(
        { paper, globalConfig: config.fullText, providers: config.fullTextProviders },
        ctx,
      );
      const ftMs = Date.now() - ftStart;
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
      trace.push({ provider: "fulltext", success: false, durationMs: ftMs, category: "no_fulltext" });
      tracer
        ?.addCompletedSpan("fulltext", ftStart, ftMs, {
          kind: "tool",
          pid: PID.ACQUISITION,
          tid,
          attrs: { paperId: workId, success: false },
        })
        .setStatus("error");
    }

    // 3. Cross-library reuse (via Repository — no direct db.*) — skipped in fresh mode
    if (paper.doi != null && config.fresh !== true) {
      const crossLib = findCrossLibraryContent(paper.doi);
      if (crossLib != null && hasContentFile(crossLib.contentHash)) {
        log.debug(
          { module: "Acquisition" },
          `Cross-library reuse: DOI=${paper.doi} (hash=${crossLib.contentHash.slice(0, 12)})`,
        );
        trace.push({ provider: "cross_library", success: true });
        config.funnel?.recordAcquisition(paper, "success");
        tracer?.addCompletedSpan("cross_library", Date.now(), 0, {
          kind: "tool",
          pid: PID.ACQUISITION,
          tid,
          attrs: { doi: paper.doi, success: true },
        });
        await onAcquired({
          input: { workId, pdfPath: contentPath(crossLib.contentHash), sourceMode: "online", metadata },
          fulltextSource: "cross_library",
          acquisitionTrace: trace,
        });
        stats.acquired++;
        return;
      }
    }

    // 4. PDF download (via BaseStep — has semaphore + abort + timing)
    const savePath = `${config.onlineDir}/${workId}.pdf`;
    const dlStart = Date.now();
    const dlResult = await downloadStep.run(
      {
        paper,
        savePath,
        pdfSourceProviders: config.pdfSourceProviders,
        downloadProviders: config.downloadProviders,
        acquisitionMode: config.acquisitionMode,
      },
      ctx,
    );
    const dlMs = Date.now() - dlStart;

    if (dlResult.output != null) {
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
      await onAcquired({
        input: {
          workId,
          pdfPath: dlResult.output.pdfPath,
          sourceMode: "online",
          metadata: browserHtml ? metadata : { ...metadata, pdfUrl: savePath },
        },
        fullText: browserHtml,
        fulltextSource: browserHtml ? "html_api" : "pdf_ocr",
        acquisitionTrace: trace,
      });
      stats.acquired++;
      return;
    }
    trace.push({
      provider: "download",
      success: false,
      durationMs: dlMs,
      error: "all_providers_failed",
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

    // 5. Metadata fallback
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
    onFallback?.(paper, `abstract-only: ${retained.workId}; ${failDetail || "all_providers_failed"}`);
    stats.fallback++;
  }); // end runWithLogContext
}

// ─── Helpers ───

function buildMetadata(paper: NormalizedPaper): IngestionMetadata {
  return {
    title: paper.title,
    doi: paper.doi ?? undefined,
    authors: paper.authors,
    year: paper.year ?? undefined,
    journal: paper.journal ?? undefined,
    abstract: paper.abstract ?? undefined,
    citationCount: paper.citationCount ?? undefined,
    isRetracted: paper.isRetracted || undefined,
    s2Id: paper.s2Id,
    landingPageUrl: paper.landingPageUrl ?? undefined,
    publisherDomain: paper.publisherDomain ?? undefined,
    volume: paper.volume ?? undefined,
    issue: paper.issue ?? undefined,
    pages: paper.pages ?? undefined,
    paperType: paper.paperType ?? undefined,
    isOpenAccess: paper.isOpenAccess ?? undefined,
    publisher: paper.publisher ?? undefined,
    pmid: paper.pmid ?? undefined,
    pmcid: paper.pmcid ?? undefined,
    arxivId: paper.arxivId ?? undefined,
    primaryCategory: paper.primaryCategory ?? undefined,
    impactFactor: paper.quality?.impactFactor ?? undefined,
    sciQuartile: paper.quality?.sciQuartile ?? undefined,
    language: paper.language ?? undefined,
    sources: paper.sources != null && paper.sources.length > 0 ? paper.sources : undefined,
  };
}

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
