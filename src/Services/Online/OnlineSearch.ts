import {
  streamSearchProviders,
  enrichPapers,
  dedup,
  deduplicateByDoi,
  applyMetadataFiltersWithRelaxation,
  normalizeS2Paper,
  type NormalizedPaper,
} from "@/Services/Online/SearchDispatch";
import { getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { llmFilterPapers, scoreByKeywords } from "@/Services/Online/OnlineFilter";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import { ingestSingleItem, runEmbedFlusher } from "@/Services/Ingestion/IngestionPipeline";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import { createProgressReporter, type ProgressReporter } from "@/Lib/ProgressReporter";
import type { QueryPlan, QueryFilters, MetadataFallback, OnlineSearchResult } from "@/Types/Query";
import type { OnlineSearchConfig, LlmProvider } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/SSE";
import {
  SEARCH_DEADLINE_MS,
  EMBED_FLUSH_SIZE,
  ACQUISITION_CONCURRENCY,
  ONLINE_DIR,
  sleep,
} from "@/Lib/PipelineConstants";

const METADATA_FALLBACK_MIN = 5;

/**
 * Online pipeline:
 *   Search providers → enrich → filter → acquire (streaming) → ingest → embed
 */
export async function onlineSearch(
  plan: QueryPlan,
  filters: QueryFilters | undefined,
  write: SseWriter,
  libraryId: string,
  signal?: AbortSignal,
  onlineConfig?: OnlineSearchConfig,
  classifierConfig?: LlmProvider,
): Promise<OnlineSearchResult> {
  const config = onlineConfig ?? getSettings().onlineSearch;
  const classifier = classifierConfig ?? getSettings().llm.classifier;
  const TARGET_INGESTED = config.targetIngested;

  // Create progress reporter with SSE writer
  const progress = createProgressReporter({
    sseWriter: write,
    sseLevel: "paper",
  });

  // ① Search + enrich + filter → ranked papers
  const ranked = await searchAndRank(plan, filters, config, classifier, write, signal, progress);
  if (ranked.length === 0 || signal?.aborted) return { ingested: [], metadataFallbacks: [] };

  // ② Streaming acquire → ingest (no batch boundary)
  const settings = getSettings();
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(EMBED_FLUSH_SIZE * 3);
  const embedDone = runEmbedFlusher(embedQueue, settings.embedding);
  const metadataFallbacks: MetadataFallback[] = [];
  const ingested: string[] = [];
  let ingestedCount = 0;

  const acqConfig: AcquisitionConfig = {
    fullText: config.fullText,
    fullTextProviders: config.fullTextProviders,
    pdfSourceProviders: config.pdfSourceProviders,
    downloadProviders: config.downloadProviders,
    fulltextConcurrency: config.initialConcurrency,
    downloadConcurrency: config.initialConcurrency,
    pMapConcurrency: ACQUISITION_CONCURRENCY,
    onlineDir: ONLINE_DIR,
  };

  progress.stage("acquisition", "start", `${ranked.length} papers to acquire`);

  await acquirePapers(
    ranked,
    libraryId,
    acqConfig,
    async (item) => {
      if (ingestedCount >= TARGET_INGESTED) return;
      const result = await ingestSingleItem(item, { ocrSem, embedQueue, libraryId, signal, progress });
      if (result.status === "ingested" || result.status === "duplicate") {
        ingestedCount++;
        ingested.push(result.workId);
      } else if (result.status === "failed") {
        const paper = ranked.find((p) => item.input.metadata?.title === p.title);
        if (paper != null) collectFallback(metadataFallbacks, paper, plan);
      }
    },
    (paper) => collectFallback(metadataFallbacks, paper, plan),
    signal,
  );

  embedQueue.close();
  let embedFailed = false;
  try {
    await embedDone;
  } catch (err) {
    embedFailed = true;
    console.error(`[Pipeline] Embed flusher failed: ${(err as Error).message}`);
  }

  progress.stage(
    "acquisition",
    "done",
    `Ingested ${ingested.length}/${TARGET_INGESTED} papers${embedFailed ? " (⚠ embedding failed)" : ""}`,
  );
  metadataFallbacks.sort((a, b) => a.rank - b.rank);
  const fallbackCap = Math.max(METADATA_FALLBACK_MIN, TARGET_INGESTED + (TARGET_INGESTED - ingested.length));
  return { ingested, metadataFallbacks: metadataFallbacks.slice(0, fallbackCap), embedFailed };
}

// ─── Search + Rank (extracted from onlineSearch) ───

async function searchAndRank(
  plan: QueryPlan,
  filters: QueryFilters | undefined,
  config: OnlineSearchConfig,
  classifier: LlmProvider,
  _write: SseWriter,
  signal?: AbortSignal,
  progress?: ProgressReporter,
): Promise<NormalizedPaper[]> {
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);
  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();

  if (signal?.aborted) return [];
  const t0 = Date.now();
  progress?.stage("search", "start", "Searching academic databases");

  // Stream search results
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);
  const pushPromises: Promise<boolean>[] = [];
  const searchStream = streamSearchProviders(config.searchProviders, plan, fetchLimit, (papers, providerName) => {
    const novel = dedup(papers, seenDoi, seenTitle);
    progress?.provider(providerName, "done", `+${novel.length} papers`);
    for (const p of novel) pushPromises.push(paperQueue.push(p));
  });

  await Promise.race([searchStream.done, sleep(SEARCH_DEADLINE_MS)]);
  paperQueue.close();
  await Promise.allSettled(pushPromises);
  const tSearch = Date.now() - t0;
  progress?.stage(
    "search",
    "progress",
    `Search complete: ${searchStream.resolved}/${searchStream.total} providers (${(tSearch / 1000).toFixed(1)}s)`,
  );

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
        progress?.provider(
          "s2_recommendations",
          "done",
          `+${novel.length} papers (${((Date.now() - tRec) / 1000).toFixed(1)}s)`,
        );
    } catch (err) {
      console.warn(`[Search] S2 recommendations failed: ${err}`);
    }
  }

  if (signal?.aborted) return [];

  const dedupedPapers = deduplicateByDoi(allPapers);
  await enrichPapers(dedupedPapers, config.searchProviders);

  const filteredPapers =
    filters !== undefined
      ? applyMetadataFiltersWithRelaxation(dedupedPapers, filters, (msg) => progress?.stage("search", "progress", msg))
      : dedupedPapers;

  const tFilter = Date.now();
  progress?.stage("filter", "start", `LLM filtering ${filteredPapers.length} results`);
  const ranked =
    filteredPapers.length > 0 ? await llmFilterPapers(filteredPapers, plan, classifier, config.llmSelectCount) : [];
  progress?.stage(
    "filter",
    "done",
    `${ranked.length} papers selected (filter ${((Date.now() - tFilter) / 1000).toFixed(1)}s)`,
  );

  return ranked;
}

// ─── Helpers ───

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
