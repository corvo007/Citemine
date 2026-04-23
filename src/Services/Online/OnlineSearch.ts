import { type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { scoreByKeywords } from "@/Services/Online/OnlineFilter";
import { searchOnly } from "@/Services/Library/Operations";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import { ingestSingleItem, runEmbedFlusher } from "@/Services/Ingestion/IngestionPipeline";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { QueryPlan, QueryFilters, MetadataFallback, OnlineSearchResult } from "@/Types/Query";
import type { OnlineSearchConfig } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { ACQUISITION_CONCURRENCY, ONLINE_DIR } from "@/Lib/Pipeline/PipelineConstants";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";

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
  tracer?: Tracer,
): Promise<OnlineSearchResult> {
  const config = onlineConfig ?? getSettings().onlineSearch;
  const TARGET_INGESTED = config.targetIngested;

  // Create progress reporter with SSE writer
  const progress = createProgressReporter({
    sseWriter: write,
    sseLevel: "paper",
  });

  const paperTidMap = new Map<string, number>();

  // ① Search + enrich + rank → top papers
  const ranked = await searchOnly(plan, {
    progress,
    signal,
    maxResults: config.topCandidates,
    filters,
    s2Recommendations: true,
    tracer,
  });
  if (ranked.length === 0 || signal?.aborted === true) return { ingested: [], metadataFallbacks: [] };

  // ② Streaming acquire → ingest (no batch boundary)
  const embedBatchSize = getSettings().embedding.batchSize ?? 64;
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(embedBatchSize * 3);
  const embedDone = runEmbedFlusher(embedQueue, embedBatchSize, tracer);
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
    tracer,
    paperTidMap,
  };

  progress.stage("acquisition", "start", `${ranked.length} papers to acquire`);

  // Log ranked candidates for debugging online search quality
  for (const [i, p] of ranked.entries()) {
    log.debug(
      { module: "OnlineSearch" },
      `candidate #${i + 1}: ${p.doi ?? "no-doi"} | ${p.quality?.sciQuartile ?? "?"} | citations=${p.citationCount ?? 0} | ${p.title.slice(0, 60)}`,
    );
  }

  await acquirePapers(
    ranked,
    libraryId,
    acqConfig,
    async (item) => {
      if (ingestedCount >= TARGET_INGESTED) return;
      // Reserve slot BEFORE await to prevent TOCTOU race under concurrent workers
      ingestedCount++;
      try {
        const result = await ingestSingleItem(item, {
          ocrSem,
          embedQueue,
          libraryId,
          signal,
          progress,
          tracer,
          paperTidMap,
        });
        if (result.status === "ingested" || result.status === "duplicate") {
          ingested.push(result.workId);
        } else {
          ingestedCount--; // Release reservation on non-ingested outcome
          if (result.status === "failed") {
            const paper = ranked.find((p) => item.input.metadata?.title === p.title);
            if (paper != null) collectFallback(metadataFallbacks, paper, plan);
          }
        }
      } catch (err) {
        ingestedCount--; // Release reservation on thrown error
        log.warn({ module: "OnlineSearch" }, `Ingestion failed: ${err instanceof Error ? err.message : err}`);
      }
    },
    (paper) => collectFallback(metadataFallbacks, paper, plan),
    signal,
  );

  embedQueue.close();
  let embedFailed = false;
  try {
    const embedStats = await embedDone;
    progress.report({
      level: "stage",
      stage: "embedding",
      status: "done",
      message: `Embedding: ${embedStats.totalEmbeddings} vectors in ${embedStats.batches} batches`,
      metrics: { totalEmbeddings: embedStats.totalEmbeddings, batches: embedStats.batches },
    });
  } catch (err) {
    embedFailed = true;
    progress.report({
      level: "stage",
      stage: "embedding",
      status: "failed",
      message: `Embedding failed`,
      error: (err as Error).message,
    });
  }

  progress.report({
    level: "stage",
    stage: "acquisition",
    status: "done",
    message: `Ingested ${ingested.length}/${TARGET_INGESTED} papers from ${ranked.length} candidates${embedFailed ? " (⚠ embedding failed)" : ""}`,
    metrics: { candidates: ranked.length, ingested: ingested.length, fallback: metadataFallbacks.length, embedFailed },
  });
  metadataFallbacks.sort((a, b) => a.rank - b.rank);
  const fallbackCap = Math.max(METADATA_FALLBACK_MIN, TARGET_INGESTED + (TARGET_INGESTED - ingested.length));
  return { ingested, metadataFallbacks: metadataFallbacks.slice(0, fallbackCap), embedFailed };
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
