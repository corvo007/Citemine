import pMap from "p-map";
import { streamSearchProviders, type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { llmFilterPapers, scoreByKeywords } from "@/Services/Online/OnlineFilter";
import { resolvePdfUrl } from "@/Services/Online/PdfSourceDispatch";
import { headCheckPdfUrl } from "@/Providers/Download/FetchDownload";
import { downloadPdf } from "@/Services/Ingestion/DownloadDispatch";
import {
  ingestPaperCore,
  batchEmbedChunk,
  cleanupFailedWork,
  type PendingEmbedding,
} from "@/Services/Ingestion/Ingestion";
import { getSettings } from "@/Services/Settings";
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import type { QueryPlan, QueryFilters, MetadataFallback, OnlineSearchResult } from "@/Types/Query";
import type { PdfSourceProviderConfig, DownloadProviderConfig } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/SSE";
import { mkdirSync, existsSync } from "node:fs";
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
): Promise<OnlineSearchResult> {
  const settings = getSettings();
  const { onlineSearch: config } = settings;
  const TARGET_INGESTED = config.targetIngested;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  const onlineDir = "data/papers/online";
  if (!existsSync(onlineDir)) mkdirSync(onlineDir, { recursive: true });

  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();
  const metadataFallbacks: MetadataFallback[] = [];
  const ingested: string[] = [];
  const downloadSem = new Semaphore(config.initialConcurrency);

  // Paper queue: search results stream in, download pipeline reads out
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);

  // ① Stream search results into queue
  write("status", { step: "online_search", detail: "Searching academic databases" });
  const pushPromises: Promise<boolean>[] = [];
  const searchStream = streamSearchProviders(config.searchProviders, plan, fetchLimit, (papers, providerName) => {
    const novel = dedup(papers, seenDoi, seenTitle);
    write("status", { step: "online_search", detail: `${providerName}: +${novel.length} papers` });
    for (const p of novel) pushPromises.push(paperQueue.push(p));
  });

  // ② After short wait, run LLM filter on accumulated papers, then feed them into pipeline first
  await sleep(Math.min(LLM_FILTER_DELAY_MS, 3000));

  // Drain what we have so far for LLM filtering
  const earlyPapers = paperQueue.drain(paperQueue.length);
  write("status", { step: "online_search", detail: `LLM filtering ${earlyPapers.length} early results` });

  // S2 recommendations on early papers
  const s2Seeds = earlyPapers
    .filter((p) => p.s2Id != null)
    .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
    .slice(0, 5)
    .map((p) => p.s2Id!);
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
  const ranked =
    earlyPapers.length > 0
      ? await llmFilterPapers(earlyPapers, plan, settings.llm.classifier, config.llmSelectCount)
      : [];
  write("status", { step: "downloading", detail: `Pipeline: ${ranked.length} filtered + late arrivals streaming` });

  // ③ Wait for all search to complete, then drain late arrivals
  await searchStream.done;
  await Promise.allSettled(pushPromises); // ensure all queued pushes resolve before closing
  paperQueue.close();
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
  const embedDone = runEmbedFlusher(embedQueue);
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

      // DOI dedup against DB (within current library)
      if (paper.doi != null) {
        const existing = db
          .select({ id: works.id })
          .from(works)
          .where(and(eq(works.doi, paper.doi), eq(works.libraryId, libraryId)))
          .get();
        if (existing != null) return;
      }

      // Resolve URL (no semaphore)
      const pdfUrl = await resolvePdfUrl(paper, config.pdfSourceProviders, headCheckPdfUrl);
      if (pdfUrl == null || pdfUrl.length === 0) {
        collectFallback(metadataFallbacks, paper, plan);
        return;
      }

      // Download (downloadSem) — try primary URL, then DOI fallback if primary was a direct pdfUrl
      const workId = `online-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const savePath = `${onlineDir}/${workId}.pdf`;
      try {
        await downloadSem.acquire();
        if (ingested.length >= TARGET_INGESTED) return;
        write("status", { step: "paper_progress", detail: { title: paper.title.slice(0, 60), stage: "downloading" } });
        const downloaded = await tryDownloadPdf(
          paper,
          pdfUrl,
          config.pdfSourceProviders,
          config.downloadProviders,
          savePath,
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

      // OCR + SQLite (ocrSem)
      try {
        await ocrSem.acquire();
        if (ingested.length >= TARGET_INGESTED) {
          ocrSem.release();
          return;
        }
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
        ocrSem.release();

        if (result.isDuplicate) {
          duplicateIds.add(workId);
          return;
        }

        // Push embeddings to shared queue (backpressure)
        await embedQueue.pushBatch(result.pendingEmbeddings);
        ingested.push(workId);
        console.log(`[Pipeline] Ingested "${paper.title.slice(0, 50)}" [${ingested.length}/${TARGET_INGESTED}]`);
        write("status", { step: "paper_progress", detail: { title: paper.title.slice(0, 60), stage: "ingested" } });
      } catch (err) {
        ocrSem.release();
        lastProgressTime = Date.now();
        collectFallback(metadataFallbacks, paper, plan);
        console.warn(`[Ingest] FAIL "${paper.title.slice(0, 50)}": ${(err as Error).message}`);
      }
    },
    { concurrency: 50, stopOnError: false },
  );

  clearInterval(stallDetector);
  embedQueue.close();
  await embedDone;

  // Cleanup failed downloads (skip duplicates — their files belong to the original work)
  const ingestedSet = new Set(ingested);
  for (const { workId, path } of downloadedFiles) {
    if (!ingestedSet.has(workId) && !duplicateIds.has(workId)) {
      cleanupFailedWork(workId, path);
    }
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

async function runEmbedFlusher(queue: BoundedQueue<PendingEmbedding>): Promise<void> {
  let total = 0;
  while (!queue.isClosed || queue.length > 0) {
    const batch = await queue.waitForDrain(EMBED_FLUSH_SIZE);
    if (batch.length === 0) continue;
    try {
      await batchEmbedChunk(batch);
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
): Promise<boolean> {
  // Attempt 1: the initially resolved URL
  try {
    await downloadPdf(initialUrl, savePath, downloadProviders);
    return true;
  } catch (err) {
    console.warn(`[Download] Primary URL failed: ${(err as Error).message}`);
  }

  // Attempt 2: if initial was a direct pdfUrl and we have DOI, try DOI-based providers
  if (paper.pdfUrl != null && paper.pdfUrl === initialUrl && paper.doi != null) {
    const doiUrl = await resolvePdfUrl({ pdfUrl: null, doi: paper.doi }, pdfSourceProviders, headCheckPdfUrl);
    if (doiUrl != null && doiUrl !== initialUrl) {
      try {
        await downloadPdf(doiUrl, savePath, downloadProviders);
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
