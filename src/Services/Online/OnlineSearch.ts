import pMap from "p-map";
import { streamSearchProviders, type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { llmFilterPapers, scoreByKeywords } from "@/Services/Online/OnlineFilter";
import { resolvePdfUrl } from "@/Services/Online/PdfSourceDispatch";
import { headCheckPdfUrl } from "@/Providers/Download/FetchDownload";
import { downloadPdf } from "@/Services/Ingestion/DownloadDispatch";
import {
  ingestPaperCore,
  ingestFromFullText,
  computeTitleFingerprint,
  batchEmbedChunk,
  cleanupFailedWork,
  cleanupLanceDbForWorks,
  type PendingEmbedding,
} from "@/Services/Ingestion/Ingestion";
import { tryExtractFullText } from "@/Providers/FullText";
import { getSettings } from "@/Services/Settings";
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import type { QueryPlan, QueryFilters, MetadataFallback, OnlineSearchResult } from "@/Types/Query";
import type {
  PdfSourceProviderConfig,
  DownloadProviderConfig,
  OnlineSearchConfig,
  LlmProvider,
  EmbeddingConfig,
} from "@/Types/Settings";
import type { SseWriter } from "@/Lib/SSE";
import { mkdirSync, existsSync, unlinkSync } from "node:fs";
import { eq, and } from "drizzle-orm";

const METADATA_FALLBACK_MIN = 5;
const LLM_FILTER_DELAY_MS = 10_000;
const EMBED_FLUSH_SIZE = 64;

/**
 * Streaming online pipeline:
 *   Search providers stream results → LLM filter (after short wait) → Download+Ingest pipeline
 *   Late search results merge into the pipeline (bypass LLM filter, go through dedup + download)
 */
export async function onlineSearch(
  plan: QueryPlan,
  _filters: QueryFilters | undefined,
  write: SseWriter,
  libraryId: string,
  signal?: AbortSignal,
  onlineConfig?: OnlineSearchConfig,
  classifierConfig?: LlmProvider,
  embeddingConfig?: EmbeddingConfig,
): Promise<OnlineSearchResult> {
  const config = onlineConfig ?? getSettings().onlineSearch;
  const classifier = classifierConfig ?? getSettings().llm.classifier;
  const embeddingCfg = embeddingConfig ?? getSettings().embedding;
  const TARGET_INGESTED = config.targetIngested;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  const onlineDir = "data/papers/online";
  if (!existsSync(onlineDir)) mkdirSync(onlineDir, { recursive: true });

  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();
  const metadataFallbacks: MetadataFallback[] = [];
  const ingested: string[] = [];
  const downloadSem = new Semaphore(config.initialConcurrency);

  // Atomic ingestion quota: decremented synchronously at commit point.
  // Early checks (ingested.length >= TARGET) are best-effort to skip unnecessary work,
  // but the quota gate ensures we never exceed targetIngested even under 50-concurrency pMap.
  let ingestQuota = TARGET_INGESTED;

  // Paper queue: search results stream in, download pipeline reads out
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);

  // ① Stream search results into queue
  if (signal != null && signal.aborted) return { ingested: [], metadataFallbacks: [] };
  write("status", { step: "online_search", detail: "Searching academic databases" });
  const pushPromises: Promise<boolean>[] = [];
  const searchStream = streamSearchProviders(config.searchProviders, plan, fetchLimit, (papers, providerName) => {
    const novel = dedup(papers, seenDoi, seenTitle);
    write("status", { step: "online_search", detail: `${providerName}: +${novel.length} papers` });
    for (const p of novel) pushPromises.push(paperQueue.push(p));
  });

  /** Close queue and settle all pending pushes (prevents deadlock on abort/early exit) */
  const closeQueue = async (): Promise<void> => {
    paperQueue.close();
    await Promise.allSettled(pushPromises);
  };

  // ② After short wait, run LLM filter on accumulated papers, then feed them into pipeline first
  await sleep(Math.min(LLM_FILTER_DELAY_MS, 3000));

  // Drain what we have so far for LLM filtering
  const earlyPapers = paperQueue.drain(paperQueue.length);
  write("status", { step: "online_search", detail: `LLM filtering ${earlyPapers.length} early results` });

  // S2 recommendations on early papers
  const s2Seeds = earlyPapers
    .filter((p): p is typeof p & { s2Id: string } => p.s2Id != null)
    .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
    .slice(0, 5)
    .map((p) => p.s2Id);
  if (s2Seeds.length > 0) {
    try {
      const { getS2Recommendations } = await import("@/Providers/Search/SemanticScholar");
      const { normalizeS2Paper } = await import("@/Services/Online/SearchDispatch");
      const s2Config = config.searchProviders.find((p) => p.provider === "semantic_scholar");
      const s2Key = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;
      const recs = await getS2Recommendations(s2Seeds, [], 20, s2Key);
      const novel = dedup(recs.map(normalizeS2Paper), seenDoi, seenTitle);
      earlyPapers.push(...novel);
      if (novel.length > 0)
        write("status", { step: "online_search", detail: `+${novel.length} from S2 recommendations` });
    } catch (err) {
      console.warn(`[Search] S2 recommendations failed: ${err}`);
    }
  }

  // LLM filter on early batch
  if (signal != null && signal.aborted) {
    await closeQueue();
    return { ingested: [], metadataFallbacks: [] };
  }
  const ranked =
    earlyPapers.length > 0 ? await llmFilterPapers(earlyPapers, plan, classifier, config.llmSelectCount) : [];
  write("status", { step: "downloading", detail: `Pipeline: ${ranked.length} filtered + late arrivals streaming` });

  // ③ Wait for all search to complete, then drain late arrivals
  await searchStream.done;
  // Close queue FIRST to unblock any push() waiting for space, then settle
  await closeQueue();
  write("status", {
    step: "online_search",
    detail: `Search complete: ${searchStream.resolved}/${searchStream.total} providers`,
  });

  const MIN_KEYWORD_SCORE = 2;
  const latePapers = paperQueue.drain(paperQueue.length);
  const latePassed = latePapers.filter((p) => scoreByKeywords(p, plan) >= MIN_KEYWORD_SCORE);
  if (latePassed.length > 0) {
    write("status", {
      step: "downloading",
      detail: `+${latePassed.length} late papers (${latePapers.length - latePassed.length} filtered)`,
    });
  }

  // Freeze candidates: LLM-filtered first, then keyword-filtered late arrivals
  const allCandidates = [...ranked, ...latePassed];

  // ④ Download + Ingest with shared concurrency control
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(EMBED_FLUSH_SIZE * 3);
  const embedDone = runEmbedFlusher(embedQueue, embeddingCfg);
  const duplicateIds = new Set<string>();

  // Stall detector — expands OCR semaphore when all workers are blocked
  let lastProgressTime = Date.now();
  const stallDetector = setInterval(() => {
    if (ingested.length >= TARGET_INGESTED) return;
    if (ocrSem.max >= config.maxConcurrency) return;
    if (Date.now() - lastProgressTime >= config.stallThresholdMs) {
      ocrSem.max++;
      ocrSem.release();
      lastProgressTime = Date.now();
      console.log(`[Pipeline] Stall → OCR concurrency expanded to ${ocrSem.max}`);
    }
  }, 5_000);

  const downloadedFiles: { workId: string; path: string }[] = [];

  await pMap(
    allCandidates,
    async (paper: NormalizedPaper) => {
      if (ingested.length >= TARGET_INGESTED) return;
      if (signal != null && signal.aborted) return;

      // DB dedup: DOI or title fingerprint (within current library)
      if (paper.doi != null) {
        const existing = db
          .select({ id: works.id })
          .from(works)
          .where(and(eq(works.doi, paper.doi), eq(works.libraryId, libraryId)))
          .get();
        if (existing != null) return;
      }
      const fp = computeTitleFingerprint(paper.title, paper.authors, paper.year);
      if (fp != null) {
        const existing = db
          .select({ id: works.id })
          .from(works)
          .where(and(eq(works.titleFingerprint, fp), eq(works.libraryId, libraryId)))
          .get();
        if (existing != null) return;
      }

      // ── Full-text extraction (before PDF download) ──
      const workId = `online-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (config.fullText.enabled) {
        try {
          write("status", { step: "paper_progress", detail: { title: paper.title.slice(0, 60), stage: "fulltext" } });
          const fullText = await tryExtractFullText(paper, config.fullText, config.fullTextProviders);

          if (fullText != null) {
            const result = await ingestFromFullText(
              {
                workId,
                content: fullText,
                sourceMode: "online",
                metadata: {
                  title: paper.title,
                  doi: paper.doi ?? undefined,
                  authors: paper.authors,
                  year: paper.year ?? undefined,
                  journal: paper.journal ?? undefined,
                  sourceUrl: fullText.sourceUrl,
                },
              },
              libraryId,
            );
            lastProgressTime = Date.now();

            if (result.isDuplicate) {
              duplicateIds.add(workId);
              return;
            }

            if (ingestQuota <= 0) return;
            ingestQuota--;
            ingested.push(workId);
            for (const emb of result.pendingEmbeddings) embedQueue.push(emb);
            write("evidence", { workId, objectCount: result.objectCount, fullTextAvailable: true });
            console.log(
              `[Pipeline] FullText ingested: "${paper.title.slice(0, 50)}" (${result.objectCount} objects, ` +
                Object.entries(result.timings)
                  .map(([k, v]) => `${k}=${v}ms`)
                  .join(" ") +
                ")",
            );
            return; // Skip PDF path
          }
        } catch (err) {
          console.warn(`[Pipeline] FullText failed for "${paper.title.slice(0, 50)}": ${(err as Error).message}`);
          // Fall through to PDF path
        }
      }

      // ── PDF fallback path (existing logic) ──

      // Resolve URL (no semaphore) — isolate provider exceptions per paper
      let pdfUrl: string | null;
      try {
        pdfUrl = await resolvePdfUrl(paper, config.pdfSourceProviders, headCheckPdfUrl, signal);
      } catch (err) {
        console.warn(
          `[Download] PDF source resolve failed for "${paper.title.slice(0, 50)}": ${(err as Error).message}`,
        );
        collectFallback(metadataFallbacks, paper, plan);
        return;
      }
      if (pdfUrl == null || pdfUrl.length === 0) {
        collectFallback(metadataFallbacks, paper, plan);
        return;
      }

      // Download (downloadSem)
      const savePath = `${onlineDir}/${workId}.pdf`;
      try {
        await downloadSem.acquire();
        if (signal != null && signal.aborted) return;
        if (ingested.length >= TARGET_INGESTED) return;
        write("status", { step: "paper_progress", detail: { title: paper.title.slice(0, 60), stage: "downloading" } });
        const downloaded = await tryDownloadPdf(
          paper,
          pdfUrl,
          config.pdfSourceProviders,
          config.downloadProviders,
          savePath,
          signal,
        );
        if (!downloaded) {
          collectFallback(metadataFallbacks, paper, plan);
          return;
        }
        downloadedFiles.push({ workId, path: savePath });
      } catch (err) {
        collectFallback(metadataFallbacks, paper, plan);
        console.warn(`[Download] FAIL "${paper.title.slice(0, 50)}": ${(err as Error).message}`);
        return;
      } finally {
        downloadSem.release();
      }

      // OCR + SQLite (ocrSem — always released via finally)
      try {
        await ocrSem.acquire();
        if (signal != null && signal.aborted) return;
        if (ingested.length >= TARGET_INGESTED) return;
        write("status", { step: "paper_progress", detail: { title: paper.title.slice(0, 60), stage: "ocr" } });

        const result = await ingestPaperCore(
          {
            workId,
            pdfPath: savePath,
            sourceMode: "online",
            metadata: {
              title: paper.title,
              doi: paper.doi ?? undefined,
              authors: paper.authors,
              year: paper.year ?? undefined,
              journal: paper.journal ?? undefined,
              pdfUrl,
            },
          },
          undefined,
          libraryId,
        );
        lastProgressTime = Date.now();

        if (result.isDuplicate) {
          duplicateIds.add(workId);
          try {
            unlinkSync(savePath);
          } catch {
            /* file may not exist */
          }
          return;
        }

        // Atomic quota gate: synchronous decrement ensures no over-ingestion.
        // Earlier length checks are best-effort; this is the true commit point.
        if (ingestQuota <= 0) return;
        ingestQuota--;

        // Push embeddings to shared queue (backpressure)
        await embedQueue.pushBatch(result.pendingEmbeddings);
        ingested.push(workId);
        console.log(`[Pipeline] Ingested "${paper.title.slice(0, 50)}" [${ingested.length}/${TARGET_INGESTED}]`);
        write("status", { step: "paper_progress", detail: { title: paper.title.slice(0, 60), stage: "ingested" } });
      } catch (err) {
        lastProgressTime = Date.now();
        collectFallback(metadataFallbacks, paper, plan);
        console.warn(`[Ingest] FAIL "${paper.title.slice(0, 50)}": ${(err as Error).message}`);
      } finally {
        ocrSem.release();
      }
    },
    { concurrency: 50, stopOnError: false },
  );

  clearInterval(stallDetector);
  embedQueue.close();

  let embedFailed = false;
  try {
    await embedDone;
  } catch (err) {
    embedFailed = true;
    console.error(`[OnlineSearch] Embed flusher failed: ${(err as Error).message}`);
  }

  // Cleanup failed downloads (skip duplicates — their files belong to the original work).
  // When embed flusher failed, only clean works still in "pending" status — works already
  // marked "ready" by earlier successful embed chunks should be preserved.
  const ingestedSet = new Set(ingested);
  const failedWorkIds: string[] = [];
  for (const { workId } of downloadedFiles) {
    if (duplicateIds.has(workId)) continue;
    if (embedFailed) {
      // Only clean works that weren't already marked ready by prior successful chunks
      const work = db.select({ status: works.embeddingStatus }).from(works).where(eq(works.id, workId)).get();
      if (work != null && work.status !== "ready") failedWorkIds.push(workId);
    } else if (!ingestedSet.has(workId)) {
      failedWorkIds.push(workId);
    }
  }

  // Clean orphan LanceDB vectors BEFORE deleting SQLite rows (need viewIds for lookup)
  if (embedFailed && failedWorkIds.length > 0) {
    await cleanupLanceDbForWorks(failedWorkIds);
  }

  const failedSet = new Set(failedWorkIds);
  for (const { workId, path } of downloadedFiles) {
    if (failedSet.has(workId)) cleanupFailedWork(workId, path);
  }

  if (embedFailed) {
    // Remove only the failed workIds from ingested list; keep works that are already "ready"
    const surviving = ingested.filter((id) => !failedSet.has(id));
    ingested.length = 0;
    ingested.push(...surviving);
  }

  write("status", { step: "downloading", detail: `Ingested ${ingested.length}/${TARGET_INGESTED} papers` });

  metadataFallbacks.sort((a, b) => a.rank - b.rank);
  const fallbackCap = Math.max(METADATA_FALLBACK_MIN, TARGET_INGESTED + (TARGET_INGESTED - ingested.length));
  return { ingested, metadataFallbacks: metadataFallbacks.slice(0, fallbackCap) };
}

// ─── Streaming dedup ───

function dedup(papers: NormalizedPaper[], seenDoi: Set<string>, seenTitle: Set<string>): NormalizedPaper[] {
  const novel: NormalizedPaper[] = [];
  for (const p of papers) {
    if (p.doi != null) {
      if (seenDoi.has(p.doi)) continue;
      seenDoi.add(p.doi);
    } else {
      const norm = p.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      if (norm.length > 0 && seenTitle.has(norm)) continue;
      if (norm.length > 0) seenTitle.add(norm);
    }
    novel.push(p);
  }
  return novel;
}

// ─── Embed flusher (event-driven, shared across all papers) ───

async function runEmbedFlusher(queue: BoundedQueue<PendingEmbedding>, embeddingConfig: EmbeddingConfig): Promise<void> {
  let total = 0;
  while (!queue.isClosed || queue.length > 0) {
    const batch = await queue.waitForDrain(EMBED_FLUSH_SIZE);
    if (batch.length === 0) continue;
    try {
      await batchEmbedChunk(batch, embeddingConfig);
    } catch (err) {
      console.error(`[Pipeline] Embed flusher error, closing queue: ${(err as Error).message}`);
      queue.close();
      throw err;
    }
    total += batch.length;
  }
  if (total > 0) console.log(`[Pipeline] Embed complete: ${total} total`);
}

// ─── Helpers ───

/** Try primary URL, then DOI-based fallback if primary was a direct pdfUrl */
async function tryDownloadPdf(
  paper: NormalizedPaper,
  initialUrl: string,
  pdfSourceProviders: PdfSourceProviderConfig[],
  downloadProviders: DownloadProviderConfig[],
  savePath: string,
  signal?: AbortSignal,
): Promise<boolean> {
  // Attempt 1: the initially resolved URL
  try {
    await downloadPdf(initialUrl, savePath, downloadProviders, signal);
    return true;
  } catch (err) {
    console.warn(`[Download] Primary URL failed: ${(err as Error).message}`);
  }

  // Attempt 2: if initial was a direct pdfUrl and we have DOI, try DOI-based providers
  if (paper.pdfUrl != null && paper.pdfUrl === initialUrl && paper.doi != null) {
    const doiUrl = await resolvePdfUrl({ pdfUrl: null, doi: paper.doi }, pdfSourceProviders, headCheckPdfUrl, signal);
    if (doiUrl != null && doiUrl !== initialUrl) {
      try {
        await downloadPdf(doiUrl, savePath, downloadProviders, signal);
        return true;
      } catch {
        // DOI fallback also failed
      }
    }
  }

  return false;
}

function collectFallback(pool: MetadataFallback[], paper: NormalizedPaper, plan?: QueryPlan): void {
  if (paper.abstract == null || paper.abstract.length === 0) return;
  pool.push({
    title: paper.title,
    abstract: paper.abstract,
    authors: paper.authors,
    year: paper.year,
    journal: paper.journal,
    doi: paper.doi,
    rank: pool.length + 1,
    keywordScore: plan != null ? scoreByKeywords(paper, plan) : 0,
    qualityTier: paper.quality?.tier ?? null,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
