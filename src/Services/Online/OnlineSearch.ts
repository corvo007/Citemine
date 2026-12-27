import { type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { searchOnly } from "@/Services/Online/CandidateSearch";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import {
  finishIngestionRun,
  ingestSingleItem,
  type FinishIngestionRunResult,
} from "@/Services/Ingestion/IngestionPipeline";
import { findExistingWork } from "@/Services/Ingestion/IngestionRepository";
import { startEmbedRun } from "@/Services/Ingestion/EmbedFlusher";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { RankedQuota } from "@/Lib/Pipeline/RankedQuota";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type {
  LiteraturePreference,
  QueryPlan,
  QueryFilters,
  MetadataFallback,
  OnlineSearchResult,
  TailAbstract,
} from "@/Types/Query";
import type { OnlineSearchConfig } from "@/Types/ProviderSettings";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { ACQUISITION_CONCURRENCY } from "@/Lib/Pipeline/PipelineConstants";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import type { PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { domainToSources } from "@/Lib/ProviderRouting/DomainProviderMatrix";
import { log } from "@/Lib/Logger";
import { abstractSourceKey, metadataFallbackFromPaper } from "@/Lib/Evidence/AbstractEvidence";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";

const METADATA_FALLBACK_MIN = 5;
/**
 * How long a candidate still downloading holds back lower-ranked ones. 11-07 simulated-user runs
 * (30 searches, 10 candidates each, all started together): successful downloads took 3.1 s median,
 * 6.8 s p90, 19.1 s at most; failures ran to 68.6 s.
 */
const RANK_WAIT_MS = 20_000;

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
  funnel?: PaperFunnel,
  opts?: { fresh?: boolean; preference?: LiteraturePreference },
): Promise<OnlineSearchResult> {
  const config = onlineConfig ?? getSettings().onlineSearch;
  const TARGET_INGESTED = config.targetIngested;

  // Create progress reporter with SSE writer
  const progress = createProgressReporter({
    sseWriter: write,
    sseLevel: "paper",
  });

  const paperTidMap = new Map<string, number>();

  // ① Search + enrich + rank → the relevance track's top papers, and the co-cited works
  const { ranked, coCited, tail } = await searchOnly(plan, {
    progress,
    signal,
    maxResults: config.topCandidates,
    sources: domainToSources(plan.domain),
    filters,
    tracer,
    funnel,
    preference: opts?.preference,
  });
  if ((ranked.length === 0 && coCited.length === 0) || signal?.aborted === true)
    return { ingested: [], metadataFallbacks: [], abstractTail: [] };
  /** Both tracks, relevance first: a candidate's rank is its place here, and in its track for `ranked`. */
  const candidates = [...ranked, ...coCited];
  const rankOf = (paper: NormalizedPaper): number => candidates.indexOf(paper);

  // ② Streaming acquire → ingest (no batch boundary)
  const embedBatchSize = getSettings().embedding.batchSize ?? 64;
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedRun = startEmbedRun({ flushSize: embedBatchSize, tracer });
  const metadataFallbacks: MetadataFallback[] = [];
  let ingested: string[] = [];
  /** Every work this run tried to ingest, with its candidate: a work left without its vectors is withdrawn. */
  const attempted = new Map<string, NormalizedPaper>();
  /**
   * The candidate behind each work that is full text for this answer, by the work id ingestion or
   * reuse reports: a duplicate comes back under the id of the work already stored, not the id it was
   * given, so a candidate found by that id only had its abstract added as well (11-10 d08).
   */
  const fullTextOf = new Map<string, NormalizedPaper>();

  // The relevance track's quota stops its remaining acquisitions once its best-ranked papers in play
  // are ingested. The co-cited track has none: each of its few works is tried, and none waits on it.
  const quotaAc = new AbortController();
  const relevanceSignal = signal != null ? AbortSignal.any([signal, quotaAc.signal]) : quotaAc.signal;
  const quota = new RankedQuota(ranked.length, TARGET_INGESTED, RANK_WAIT_MS, () => quotaAc.abort(), signal);

  const acqConfig: AcquisitionConfig = {
    fullText: config.fullText,
    fullTextProviders: config.fullTextProviders,
    pdfSourceProviders: config.pdfSourceProviders,
    downloadProviders: config.downloadProviders,
    acquisitionMode: config.acquisitionMode,
    fresh: opts?.fresh,
    // One publisher request per candidate, all started together: 6 slots for 10 candidates made 90 of
    // them wait a median 1.9 s in the 11-07 runs. OCR keeps its own, smaller limit (ocrSem).
    fulltextConcurrency: Math.max(config.initialConcurrency, candidates.length),
    downloadConcurrency: config.initialConcurrency,
    pMapConcurrency: ACQUISITION_CONCURRENCY,
    tracer,
    funnel,
    paperTidMap,
  };

  progress.stage("acquisition", "start", `${ranked.length} papers to acquire, and ${coCited.length} co-cited`);

  // Log ranked candidates for debugging online search quality
  for (const [i, p] of candidates.entries()) {
    log.debug(
      { module: "OnlineSearch" },
      `candidate #${i + 1}${i >= ranked.length ? " (co-cited)" : ""}: ${p.doi ?? "no-doi"} | ${p.quality?.sciQuartile ?? "?"} | citations=${p.citationCount ?? 0} | ${p.title.slice(0, 60)}`,
    );
  }

  /** One track's acquisition; `trackQuota` is the relevance track's, null for the co-cited one. */
  const acquireTrack = (papers: NormalizedPaper[], trackQuota: RankedQuota | null, trackSignal?: AbortSignal) =>
    acquirePapers(
      papers,
      libraryId,
      { ...acqConfig, onSettled: (paper) => trackQuota?.dropped(rankOf(paper)) },
      async (item, paper) => {
        const rank = rankOf(paper);
        if (trackQuota != null && !(await trackQuota.admit(rank))) {
          funnel?.overrideAcquisitionByWorkId(item.input.workId, "quota_skipped");
          return;
        }
        try {
          const result = await ingestSingleItem(item, {
            ocrSem,
            embedRun,
            libraryId,
            signal,
            progress,
            tracer,
            funnel,
            paperTidMap,
            onWorkResolved: (workId) => {
              attempted.set(workId, paper);
            },
          });
          if (result.status === "ingested") {
            attempted.set(result.workId, paper);
            ingested.push(result.workId);
            fullTextOf.set(result.workId, paper);
            trackQuota?.ingested(rank);
          } else if (result.status === "duplicate") {
            ingested.push(result.workId);
            fullTextOf.set(result.workId, paper);
            trackQuota?.ingested(rank);
          } else {
            trackQuota?.dropped(rank);
            if (result.status === "failed" || result.status === "abstract-only")
              collectFallback(metadataFallbacks, paper, rank);
          }
        } catch (err) {
          trackQuota?.dropped(rank);
          if (err instanceof Error && err.name === "AbortError") throw err;
          log.warn({ module: "OnlineSearch" }, `Ingestion failed: ${err instanceof Error ? err.message : err}`);
        }
      },
      (paper, reason) => {
        log.warn({ module: "OnlineSearch" }, `Paper fallback: "${paper.title.slice(0, 60)}" — ${reason}`);
        collectFallback(metadataFallbacks, paper, rankOf(paper));
      },
      trackSignal,
      // Its full text is in the library: it is full text for this answer and counts toward the target.
      // Without this, a work whose text came from a publisher page was dropped unread (11-10 review).
      (workId, paper) => {
        fullTextOf.set(workId, paper);
        ingested.push(workId);
        trackQuota?.ingested(rankOf(paper));
      },
    );
  let finished!: FinishIngestionRunResult;
  try {
    await Promise.all([acquireTrack(ranked, quota, relevanceSignal), acquireTrack(coCited, null, signal)]);
  } finally {
    quota.close();
    finished = await finishIngestionRun(embedRun, attempted.keys());
  }

  const { embed, incomplete } = finished;
  const embedFailed = !embed.ok;
  // A paper written without all its vectors is withdrawn, not left searchable until the next start
  // deletes it (11-09); the run cites its abstract instead, as for any paper that failed to ingest.
  const incompleteSet = new Set(incomplete);
  if (incompleteSet.size > 0) {
    ingested = ingested.filter((workId) => !incompleteSet.has(workId));
    for (const workId of incompleteSet) {
      const paper = attempted.get(workId);
      if (paper != null) collectFallback(metadataFallbacks, paper, rankOf(paper));
      progress.paper(
        workId,
        "embedding",
        "failed",
        { code: "vectors_withdrawn", message: "Its vectors were not all written; withdrawn" },
        paper?.title,
      );
    }
  }
  if (embed.ok) {
    progress.report({
      level: "stage",
      stage: "embedding",
      status: "done",
      code: "embedding_done",
      message: `Embedding: ${embed.data.totalEmbeddings} vectors in ${embed.data.batches} batches`,
      metrics: { vectors: embed.data.totalEmbeddings, batches: embed.data.batches },
    });
  } else {
    progress.report({
      level: "stage",
      stage: "embedding",
      status: "failed",
      code: "embedding_failed",
      message: `Embedding failed`,
      error: embed.error.message,
    });
  }

  const fullText = new Set(ingested.flatMap((workId) => fullTextOf.get(workId) ?? []));
  const relevanceIngested = ranked.filter((paper) => fullText.has(paper)).length;
  const coCitedIngested = coCited.filter((paper) => fullText.has(paper)).length;
  progress.report({
    level: "stage",
    stage: "acquisition",
    status: "done",
    message: `Ingested ${relevanceIngested}/${TARGET_INGESTED} papers from ${ranked.length} candidates, and ${coCitedIngested}/${coCited.length} co-cited${embedFailed ? " (⚠ embedding failed)" : ""}`,
    metrics: {
      candidates: ranked.length,
      ingested: relevanceIngested,
      coCited: coCited.length,
      coCitedIngested,
      fallback: metadataFallbacks.length,
      embedFailed,
    },
  });

  if (funnel != null) {
    emitIngestEvent(tracer, funnel, candidates.length, ingested.length, metadataFallbacks.length);
  }

  // Every candidate that did not become full text brings its abstract, the ones the quota stopped
  // included: once the target was met they were dropped unread, their abstracts already in hand (11-10).
  const withAbstract = new Set(metadataFallbacks.map(abstractSourceKey));
  for (const paper of candidates) {
    if (!fullText.has(paper) && !withAbstract.has(abstractSourceKey(paper)))
      collectFallback(metadataFallbacks, paper, rankOf(paper));
  }

  metadataFallbacks.sort((a, b) => a.rank - b.rank);
  const fallbackCap =
    Math.max(METADATA_FALLBACK_MIN, TARGET_INGESTED + (TARGET_INGESTED - relevanceIngested)) + coCited.length;
  return {
    ingested,
    metadataFallbacks: metadataFallbacks.slice(0, fallbackCap),
    abstractTail: tailAbstracts(tail, candidates.length),
    embedFailed,
  };
}

/**
 * Candidates past the acquisition list, by their abstracts, ranked after every candidate (0-based
 * `after`); each carries the stored work it matches, so the listing can skip a paper whose passages it shows.
 */
function tailAbstracts(tail: NormalizedPaper[], after: number): TailAbstract[] {
  return tail.flatMap((paper, i) => {
    const abstract = metadataFallbackFromPaper(paper, after + i + 1);
    if (abstract == null) return [];
    const stored = findExistingWork(paper.doi ?? null, computeTitleFingerprint(paper.title, paper.authors));
    return [{ abstract, workId: stored?.id ?? null }];
  });
}

function emitIngestEvent(
  tracer: Tracer | undefined,
  funnel: PaperFunnel,
  attempted: number,
  succeeded: number,
  fallback: number,
): void {
  if (tracer == null) return;
  // Aggregate per-provider acquisition outcomes from funnel entries
  const succeededByProvider: Record<string, number> = {};
  const failedByProvider: Record<string, number> = {};
  const failureCategories: Record<string, number> = {};
  for (const entry of funnel.list()) {
    if (entry.acquisitionStatus === "success") {
      for (const s of entry.sources) succeededByProvider[s] = (succeededByProvider[s] ?? 0) + 1;
    } else if (entry.acquisitionStatus === "failed") {
      for (const s of entry.sources) failedByProvider[s] = (failedByProvider[s] ?? 0) + 1;
      const cat = entry.acquisitionErrorCategory ?? "unknown";
      failureCategories[cat] = (failureCategories[cat] ?? 0) + 1;
    }
  }
  tracer.event("provenance:ingest", {
    pid: PID.PIPELINE,
    attrs: {
      attempted,
      succeeded,
      failed: attempted - succeeded,
      fallback,
      succeededByProviderMultiCount: succeededByProvider,
      failedByProviderMultiCount: failedByProvider,
      failureCategories,
    },
  });
}

// ─── Helpers ───

/** Adds the paper's abstract as evidence, ranked where the paper was among the candidates (0-based). */
function collectFallback(pool: MetadataFallback[], paper: NormalizedPaper, rank: number): void {
  const fallback = metadataFallbackFromPaper(paper, rank + 1);
  if (fallback != null) pool.push(fallback);
}
