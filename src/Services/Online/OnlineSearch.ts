import pMap from "p-map";
import { streamSearchProviders, normalizeS2Paper, type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { batchLookupJournalQuality } from "@/Services/Online/JournalQuality";
import { getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { llmFilterPapers, scoreByKeywords } from "@/Services/Online/OnlineFilter";
import { resolvePdfUrl } from "@/Services/Online/PdfSourceDispatch";
import { headCheckPdfUrl } from "@/Providers/Download/FetchDownload";
import { downloadPdf } from "@/Services/Ingestion/DownloadDispatch";
import { computeTitleFingerprint } from "@/Services/Ingestion/Ingestion";
import { runIngestionPipeline, type PipelineItem } from "@/Services/Ingestion/IngestionPipeline";
import { findExistingWork } from "@/Services/Ingestion/IngestionRepository";
import { hasContentFile, contentPath } from "@/Services/Ingestion/ContentStore";
import { tryExtractFullText } from "@/Providers/FullText";
import { getSettings } from "@/Services/Settings";
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import type { QueryPlan, QueryFilters, MetadataFallback, OnlineSearchResult } from "@/Types/Query";
import type {
  PdfSourceProviderConfig,
  DownloadProviderConfig,
  OnlineSearchConfig,
  LlmProvider,
} from "@/Types/Settings";
import type { SseWriter } from "@/Lib/SSE";
import { mkdirSync, existsSync } from "node:fs";

const METADATA_FALLBACK_MIN = 5;
/** Max time to wait for all search providers before proceeding with what we have */
const SEARCH_DEADLINE_MS = 10_000;

/**
 * Online pipeline:
 *   All search providers run in parallel (hard deadline) → LLM filter → Download+Ingest pipeline
 */
export async function onlineSearch(
  plan: QueryPlan,
  _filters: QueryFilters | undefined,
  write: SseWriter,
  libraryId: string,
  signal?: AbortSignal,
  onlineConfig?: OnlineSearchConfig,
  classifierConfig?: LlmProvider,
): Promise<OnlineSearchResult> {
  const config = onlineConfig ?? getSettings().onlineSearch;
  const classifier = classifierConfig ?? getSettings().llm.classifier;
  const TARGET_INGESTED = config.targetIngested;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  const onlineDir = "data/papers/online";
  if (!existsSync(onlineDir)) mkdirSync(onlineDir, { recursive: true });

  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();
  const metadataFallbacks: MetadataFallback[] = [];
  const ingested: string[] = [];
  const downloadSem = new Semaphore(config.initialConcurrency);

  // Paper queue: search results stream in
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);

  // ① Stream search results into queue
  if (signal != null && signal.aborted) return { ingested: [], metadataFallbacks: [] };
  const t0 = Date.now();
  write("status", { step: "online_search", detail: "Searching academic databases" });
  const pushPromises: Promise<boolean>[] = [];
  const searchStream = streamSearchProviders(config.searchProviders, plan, fetchLimit, (papers, providerName) => {
    const novel = dedup(papers, seenDoi, seenTitle);
    write("status", { step: "online_search", detail: `${providerName}: +${novel.length} papers` });
    for (const p of novel) pushPromises.push(paperQueue.push(p));
  });

  /** Close queue and settle all pending pushes */
  const closeQueue = async (): Promise<void> => {
    paperQueue.close();
    await Promise.allSettled(pushPromises);
  };

  // ② Wait for all providers OR hard deadline — whichever comes first
  await Promise.race([searchStream.done, sleep(SEARCH_DEADLINE_MS)]);
  await closeQueue();
  const tSearch = Date.now() - t0;
  write("status", {
    step: "online_search",
    detail: `Search complete: ${searchStream.resolved}/${searchStream.total} providers (${(tSearch / 1000).toFixed(1)}s)`,
  });

  // ③ Drain all results, add S2 recommendations, then LLM filter
  const allPapers = paperQueue.drain(paperQueue.length);

  // S2 recommendations on top-cited papers
  const tRec = Date.now();
  const s2Seeds = allPapers
    .filter((p): p is typeof p & { s2Id: string } => p.s2Id != null)
    .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
    .slice(0, 5)
    .map((p) => p.s2Id);
  if (s2Seeds.length > 0) {
    try {
      const s2Config = config.searchProviders.find((p) => p.provider === "semantic_scholar");
      const s2Key = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;
      const recs = await getS2Recommendations(s2Seeds, [], 20, s2Key);
      const novel = dedup(recs.map(normalizeS2Paper), seenDoi, seenTitle);
      allPapers.push(...novel);
      if (novel.length > 0)
        write("status", {
          step: "online_search",
          detail: `+${novel.length} from S2 recommendations (${((Date.now() - tRec) / 1000).toFixed(1)}s)`,
        });
    } catch (err) {
      console.warn(`[Search] S2 recommendations failed: ${err}`);
    }
  }

  if (signal != null && signal.aborted) return { ingested: [], metadataFallbacks: [] };
  const tFilter = Date.now();
  write("status", { step: "online_search", detail: `LLM filtering ${allPapers.length} results` });
  const ranked = allPapers.length > 0 ? await llmFilterPapers(allPapers, plan, classifier, config.llmSelectCount) : [];
  write("status", {
    step: "downloading",
    detail: `Pipeline: ${ranked.length} papers selected (filter ${((Date.now() - tFilter) / 1000).toFixed(1)}s)`,
  });

  // ④ Download + fulltext extraction → collect pipeline items
  const pipelineItems: PipelineItem[] = [];

  await pMap(
    ranked,
    async (paper: NormalizedPaper) => {
      if (signal != null && signal.aborted) return;

      // DB dedup: DOI or title fingerprint (within current library)
      const fp = computeTitleFingerprint(paper.title, paper.authors, paper.year);
      if (findExistingWork(paper.doi ?? null, fp, libraryId) != null) return;

      const workId = `online-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const metadata = {
        title: paper.title,
        doi: paper.doi ?? undefined,
        authors: paper.authors,
        year: paper.year ?? undefined,
        journal: paper.journal ?? undefined,
      };
      const paperStart = Date.now();
      const progress = (_step: string, status: string): void => {
        const elapsed = ((Date.now() - paperStart) / 1000).toFixed(1);
        write("status", {
          step: "paper_progress",
          detail: { title: paper.title.slice(0, 60), stage: status, elapsedS: elapsed },
        });
      };

      // ── Full-text extraction (before PDF download) ──
      if (config.fullText.enabled) {
        try {
          progress("fulltext", "fulltext");
          const fullText = await tryExtractFullText(paper, config.fullText, config.fullTextProviders);
          if (fullText != null) {
            pipelineItems.push({
              input: { workId, pdfPath: "", sourceMode: "online", metadata },
              fullText,
              onProgress: progress,
            });
            return; // Skip PDF path
          }
        } catch (err) {
          console.warn(`[Pipeline] FullText failed for "${paper.title.slice(0, 50)}": ${(err as Error).message}`);
        }
      }

      // ── PDF fallback: resolve URL + download ──
      // Cross-library reuse: if another library already has this PDF, skip download
      let crossLibPath: string | null = null;
      if (paper.doi != null) {
        const crossLib = db
          .select({ contentHash: works.contentHash })
          .from(works)
          .where(eq(works.doi, paper.doi))
          .get();
        if (crossLib?.contentHash != null && hasContentFile(crossLib.contentHash)) {
          crossLibPath = contentPath(crossLib.contentHash);
          console.log(`[Online] Cross-library reuse: DOI=${paper.doi} (hash=${crossLib.contentHash.slice(0, 12)})`);
        }
      }

      if (crossLibPath != null) {
        // Content-addressed file exists — skip download, go straight to ingestion
        pipelineItems.push({
          input: { workId, pdfPath: crossLibPath, sourceMode: "online", metadata },
          onProgress: progress,
        });
        return;
      }

      let pdfUrl: string | null;
      try {
        pdfUrl = await resolvePdfUrl(paper, config.pdfSourceProviders, headCheckPdfUrl, signal);
      } catch (err) {
        console.warn(`[Download] PDF resolve failed for "${paper.title.slice(0, 50)}": ${(err as Error).message}`);
        collectFallback(metadataFallbacks, paper, plan);
        return;
      }
      if (pdfUrl == null || pdfUrl.length === 0) {
        collectFallback(metadataFallbacks, paper, plan);
        return;
      }

      const savePath = `${onlineDir}/${workId}.pdf`;
      try {
        await downloadSem.acquire();
        if (signal != null && signal.aborted) return;
        progress("downloading", "downloading");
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
        pipelineItems.push({
          input: { workId, pdfPath: savePath, sourceMode: "online", metadata: { ...metadata, pdfUrl } },
          onProgress: progress,
        });
      } catch (err) {
        collectFallback(metadataFallbacks, paper, plan);
        console.warn(`[Download] FAIL "${paper.title.slice(0, 50)}": ${(err as Error).message}`);
      } finally {
        downloadSem.release();
      }
    },
    { concurrency: 50, stopOnError: false },
  );

  // ⑤ Ingest pipeline: OCR → SQLite → batched embedding → cleanup
  const pipelineResults = await runIngestionPipeline(pipelineItems, {
    concurrency: config.initialConcurrency,
    maxConcurrency: config.maxConcurrency,
    stallThresholdMs: config.stallThresholdMs,
    libraryId,
    signal,
    targetIngested: TARGET_INGESTED,
    onIngested: (workId) => {
      ingested.push(workId);
      write("status", { step: "downloading", detail: `Ingested ${ingested.length}/${TARGET_INGESTED}` });
    },
  });

  // Collect failed papers for metadata fallback (papers that entered pipeline but failed)
  const failedWorkIds = new Set(pipelineResults.filter((r) => r.status === "failed").map((r) => r.workId));
  for (const item of pipelineItems) {
    if (failedWorkIds.has(item.input.workId)) {
      const paper = ranked.find((p) => item.input.metadata?.title === p.title);
      if (paper != null) collectFallback(metadataFallbacks, paper, plan);
    }
  }

  write("status", { step: "downloading", detail: `Ingested ${ingested.length}/${TARGET_INGESTED} papers` });

  metadataFallbacks.sort((a, b) => a.rank - b.rank);
  const fallbackCap = Math.max(METADATA_FALLBACK_MIN, TARGET_INGESTED + (TARGET_INGESTED - ingested.length));
  return { ingested, metadataFallbacks: metadataFallbacks.slice(0, fallbackCap) };
}

// ─── Streaming dedup ───

export function dedup(papers: NormalizedPaper[], seenDoi: Set<string>, seenTitle: Set<string>): NormalizedPaper[] {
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

// ─── Lightweight search+ingest for Deep Research tools ───

/**
 * Search academic databases and ingest results into a specific library.
 * Simplified version of `onlineSearch` for DR agent tools:
 * - Takes raw query strings (not QueryPlan)
 * - Skips LLM filter (agent already decided what to search)
 * - Reports progress via callback instead of SSE
 */
export async function searchAndIngestPapers(
  queries: string[],
  libraryId: string,
  onProgress?: (detail: string) => void,
  signal?: AbortSignal,
): Promise<{ ingested: string[]; paperCount: number }> {
  const config = getSettings().onlineSearch;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  const onlineDir = "data/papers/online";
  if (!existsSync(onlineDir)) mkdirSync(onlineDir, { recursive: true });

  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();
  const downloadSem = new Semaphore(config.initialConcurrency);

  // ① Search
  onProgress?.("Searching academic databases");
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);
  const pushPromises: Promise<boolean>[] = [];

  // Build minimal QueryPlan for search providers
  const plan: QueryPlan = {
    originalQuestion: queries[0] ?? "",
    cleanedQuestion: queries[0] ?? "",
    rewrites: queries,
    keyphrases: queries,
    keywords: [],
    queryIntent: "survey",
  };

  const searchStream = streamSearchProviders(config.searchProviders, plan, fetchLimit, (papers) => {
    const novel = dedup(papers, seenDoi, seenTitle);
    for (const p of novel) pushPromises.push(paperQueue.push(p));
  });

  await Promise.race([searchStream.done, sleep(SEARCH_DEADLINE_MS)]);
  paperQueue.close();
  await Promise.allSettled(pushPromises);

  const allPapers = paperQueue.drain(paperQueue.length);
  onProgress?.(`Found ${allPapers.length} papers`);

  if (signal?.aborted) return { ingested: [], paperCount: allPapers.length };

  // Enrich with journal quality (same as SearchDispatch does for normal online search)
  const journalNames = allPapers.map((p) => p.journal).filter((j): j is string => j != null);
  if (journalNames.length > 0) {
    const qualityMap = await batchLookupJournalQuality(journalNames, getSettings().journalQuality);
    for (const paper of allPapers) {
      if (paper.journal != null) paper.quality = qualityMap.get(paper.journal.toLowerCase().trim());
    }
  }

  // ② Download + fulltext (no LLM filter — agent already decided)
  const pipelineItems: PipelineItem[] = [];

  await pMap(
    allPapers,
    async (paper: NormalizedPaper) => {
      if (signal?.aborted) return;

      const fp = computeTitleFingerprint(paper.title, paper.authors, paper.year);
      if (findExistingWork(paper.doi ?? null, fp, libraryId) != null) return;

      const workId = `dr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const metadata = {
        title: paper.title,
        doi: paper.doi ?? undefined,
        authors: paper.authors,
        year: paper.year ?? undefined,
        journal: paper.journal ?? undefined,
      };

      // Full-text extraction first
      if (config.fullText.enabled) {
        try {
          const fullText = await tryExtractFullText(paper, config.fullText, config.fullTextProviders);
          if (fullText != null) {
            pipelineItems.push({ input: { workId, pdfPath: "", sourceMode: "online", metadata }, fullText });
            return;
          }
        } catch {
          // Fall through to PDF
        }
      }

      // Cross-library reuse
      if (paper.doi != null) {
        const crossLib = db
          .select({ contentHash: works.contentHash })
          .from(works)
          .where(eq(works.doi, paper.doi))
          .get();
        if (crossLib?.contentHash != null && hasContentFile(crossLib.contentHash)) {
          pipelineItems.push({
            input: { workId, pdfPath: contentPath(crossLib.contentHash), sourceMode: "online", metadata },
          });
          return;
        }
      }

      // PDF download
      let pdfUrl: string | null;
      try {
        pdfUrl = await resolvePdfUrl(paper, config.pdfSourceProviders, headCheckPdfUrl, signal);
      } catch {
        return;
      }
      if (pdfUrl == null || pdfUrl.length === 0) return;

      const savePath = `${onlineDir}/${workId}.pdf`;
      try {
        await downloadSem.acquire();
        if (signal?.aborted) return;
        const downloaded = await tryDownloadPdf(
          paper,
          pdfUrl,
          config.pdfSourceProviders,
          config.downloadProviders,
          savePath,
          signal,
        );
        if (downloaded) {
          pipelineItems.push({
            input: { workId, pdfPath: savePath, sourceMode: "online", metadata: { ...metadata, pdfUrl } },
          });
        }
      } catch {
        // Skip failed downloads
      } finally {
        downloadSem.release();
      }
    },
    { concurrency: 50, stopOnError: false },
  );

  // ③ Ingest
  const ingested: string[] = [];
  onProgress?.(`Ingesting ${pipelineItems.length} papers`);

  await runIngestionPipeline(pipelineItems, {
    concurrency: config.initialConcurrency,
    maxConcurrency: config.maxConcurrency,
    stallThresholdMs: config.stallThresholdMs,
    libraryId,
    signal,
    onIngested: (workId) => {
      ingested.push(workId);
      onProgress?.(`Ingested ${ingested.length}/${pipelineItems.length}`);
    },
  });

  return { ingested, paperCount: allPapers.length };
}
