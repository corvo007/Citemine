import { db } from "@/DB/Client";
import { queries, queryFilters, works } from "@/DB/Schema";
import { planQuery } from "@/Services/Query/QueryPlanner";
import {
  localRetrieval,
  ftsSearch,
  annSearch,
  fillContent,
  applyFiltersWithRelaxation,
} from "@/Services/Query/LocalRetrieval";
import { rrfFuse } from "@/Lib/RRF";
import { rerank } from "@/Services/Query/Reranker";
import { fuseCandidates, bestViewPerObject } from "@/Services/Query/CandidateFusion";
import { onlineSearch } from "@/Services/Online/OnlineSearch";
import { loadDocMetadata, persistAndStreamEvidence } from "@/Services/Query/EvidenceBuilder";
import { streamChat } from "@/Providers/LLM";
import { buildSystemPrompt, buildUserPrompt, type SearchContext } from "@/Services/Query/AnswerPrompt";
import { getSettings } from "@/Services/Settings";
import { preflightCheck } from "@/Services/Preflight";
import type { CandidateEvidence, MetadataFallback, QueryFilters, QueryProgress } from "@/Types/Query";
import { queryFiltersSchema } from "@/Types/Query";
import { type SseWriter, SSE_WRITE_ERROR } from "@/Lib/SSE";
import { eq, count } from "drizzle-orm";

/** In-memory progress tracking */
const progressMap = new Map<string, QueryProgress>();

export function getProgress(queryId: string): QueryProgress | undefined {
  return progressMap.get(queryId);
}

/** Execute a local-mode query (Phase 5 extends to online/hybrid) */
export async function executeQuery(
  queryId: string,
  question: string,
  searchMode: "local" | "online" | "hybrid",
  filters: QueryFilters | undefined,
  customPrompt: string | undefined,
  write: SseWriter,
  libraryId: string,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const timings: Record<string, number> = {};

  // progress is initialized outside try so the catch can always update it
  const progress: QueryProgress = {
    queryId,
    status: "searching",
    step: "init",
    startedAt,
    timings,
  };
  progressMap.set(queryId, progress);

  try {
    // Snapshot settings once — entire pipeline sees the same config
    const settings = getSettings();

    // Preflight: fail fast if required providers are missing/disabled
    preflightCheck(settings, searchMode);

    // Persist query record (status=searching) — row already exists with status "queued" from route
    db.update(queries).set({ status: "searching" }).where(eq(queries.id, queryId)).run();

    if (filters !== undefined) {
      db.insert(queryFilters)
        .values({
          queryId,
          minYear: filters.minYear,
          maxYear: filters.maxYear,
          minCitationCount: filters.minCitationCount,
          minSourceQuality: filters.minSourceQuality,
          minImpactFactor: filters.minImpactFactor,
          maxSciQuartile: filters.maxSciQuartile,
          excludeWarned: filters.excludeWarned === true ? 1 : 0,
          excludeRetracted: filters.excludeRetracted === true ? 1 : 0,
        })
        .run();
    }

    // ① Planning + Early Retrieval (overlapped)
    // Start FTS+ANN with original question immediately while LLM generates rewrites
    if (signal != null && signal.aborted) throw new AbortError();
    write("status", { step: "planning", detail: "Analyzing question", elapsedMs: elapsed(startedAt) });
    const t0 = Date.now();
    const { retrieval: retrievalConfig } = settings;
    const limit = retrievalConfig.maxCandidates;

    const notifyDegradation = (msg: string): void => {
      write("status", { step: "degradation", detail: msg, elapsedMs: elapsed(startedAt) });
    };

    // Launch early retrieval during planning (local/hybrid only)
    let earlyAnnPromise: Promise<CandidateEvidence[]> | null = null;
    let earlyFts: CandidateEvidence[] = [];
    if (searchMode !== "online") {
      earlyAnnPromise = annSearch([question], limit, libraryId, settings.embedding, signal).catch((err) => {
        // Re-throw abort errors — don't mask cancellation as degradation
        if (signal != null && signal.aborted) throw err;
        console.warn(`[Retrieval] Early ANN failed: ${(err as Error).message}`);
        notifyDegradation(`Early ANN search failed, using FTS-only results`);
        return [] as CandidateEvidence[];
      });
      try {
        earlyFts = ftsSearch([question], limit, libraryId);
      } catch (err) {
        console.warn(`[Retrieval] Early FTS failed: ${(err as Error).message}`);
        notifyDegradation("Early FTS search failed, using ANN-only results");
      }
    }

    const plan = await planQuery(question, settings.llm.planner, signal);
    timings["planning"] = Date.now() - t0;

    // Merge user-specified filters with planner-suggested filters (stricter wins)
    const mergedFilters = mergeFilters(filters, plan.suggestedFilters);

    // ② Expanded Retrieval + merge with early results
    let localCandidates: CandidateEvidence[] = [];
    if (searchMode !== "online") {
      if (signal != null && signal.aborted) throw new AbortError();
      write("status", { step: "retrieval", detail: "Searching local library", elapsedMs: elapsed(startedAt) });
      progress.step = "retrieval";
      const t1 = Date.now();

      const earlyAnn = earlyAnnPromise !== null ? await earlyAnnPromise : [];
      if (signal != null && signal.aborted) throw new AbortError();
      const [expandedFtsResult, expandedAnnResult] = await Promise.allSettled([
        Promise.resolve(ftsSearch(plan.keyphrases, limit, libraryId)),
        annSearch(plan.rewrites, limit, libraryId, settings.embedding, signal),
      ]);

      const { ftsWeight, annWeight } = retrievalConfig;
      const lists: CandidateEvidence[][] = [earlyFts, earlyAnn];
      const weights: number[] = [ftsWeight, annWeight];
      if (expandedFtsResult.status === "fulfilled") {
        lists.push(expandedFtsResult.value);
        weights.push(ftsWeight);
      }
      if (expandedAnnResult.status === "fulfilled") {
        lists.push(expandedAnnResult.value);
        weights.push(annWeight);
      } else {
        console.warn(`[Retrieval] Expanded ANN failed: ${expandedAnnResult.reason}`);
      }

      const fused = rrfFuse(lists, retrievalConfig.rrfK, weights);
      await fillContent(fused);
      const withContent = fused.filter((c) => c.content.length > 0);
      localCandidates =
        mergedFilters !== undefined
          ? applyFiltersWithRelaxation(withContent, mergedFilters, notifyDegradation)
          : withContent;
      timings["retrieval"] = Date.now() - t1;
    }

    // ②b Online Search — search + download + ingest new papers
    let metadataFallbacks: MetadataFallback[] = [];
    if (searchMode === "online" || searchMode === "hybrid") {
      if (signal != null && signal.aborted) throw new AbortError();
      write("status", { step: "online_search", detail: "Searching online databases", elapsedMs: elapsed(startedAt) });
      progress.step = "online_search";
      const tOnline = Date.now();
      const onlineResult = await onlineSearch(
        plan,
        mergedFilters,
        write,
        libraryId,
        signal,
        settings.onlineSearch,
        settings.llm.classifier,
        settings.embedding,
      );
      metadataFallbacks = onlineResult.metadataFallbacks;
      timings["online_search"] = Date.now() - tOnline;

      // Re-retrieve from corpus (includes both previously ingested and newly added papers)
      write("status", { step: "retrieval", detail: "Re-searching expanded library", elapsedMs: elapsed(startedAt) });
      const t1b = Date.now();
      const expandedCandidates = await localRetrieval(
        plan,
        mergedFilters,
        notifyDegradation,
        libraryId,
        settings.retrieval,
        settings.embedding,
        signal,
      );
      timings["retrieval_expanded"] = Date.now() - t1b;
      localCandidates = expandedCandidates;
    }

    // ③ Rerank
    if (signal != null && signal.aborted) throw new AbortError();
    const dedupedCandidates = bestViewPerObject(localCandidates);
    write("status", {
      step: "reranking",
      detail: `Reranking ${dedupedCandidates.length} candidates`,
      elapsedMs: elapsed(startedAt),
    });
    progress.step = "reranking";
    const t2 = Date.now();
    const reranked = await rerank(question, dedupedCandidates, settings.reranker, signal);
    timings["reranking"] = Date.now() - t2;

    // ④ Fuse
    const topK = fuseCandidates(reranked);

    // ⑤ Build evidence + SSE push
    write("status", { step: "evidence", detail: "Building evidence", elapsedMs: elapsed(startedAt) });
    progress.step = "evidence";

    const docMeta = loadDocMetadata(topK);
    const MIN_KEYWORD_SCORE = 3;
    const MAX_QUALITY_TIER = 2;
    const worthyFallbacks = metadataFallbacks.filter(
      (fb) => fb.keywordScore >= MIN_KEYWORD_SCORE || (fb.qualityTier != null && fb.qualityTier <= MAX_QUALITY_TIER),
    );
    persistAndStreamEvidence(queryId, topK, docMeta, worthyFallbacks, write);

    // ⑥ Answer generation (streaming)
    if (signal != null && signal.aborted) throw new AbortError();
    write("status", { step: "answering", detail: "Generating answer", elapsedMs: elapsed(startedAt) });
    progress.step = "answering";
    progress.status = "answering";
    db.update(queries).set({ status: "answering" }).where(eq(queries.id, queryId)).run();

    const t3 = Date.now();
    const systemPrompt = buildSystemPrompt(customPrompt);
    const searchContext: SearchContext = {
      searchMode,
      filters: mergedFilters,
      localPaperCount: db.select({ n: count() }).from(works).where(eq(works.libraryId, libraryId)).get()?.n ?? 0,
    };
    const userPrompt = buildUserPrompt(topK, plan, docMeta, worthyFallbacks, searchContext);

    let fullAnswer = "";
    // Compose client abort signal with a server-side answer timeout (5 min watchdog).
    // Prevents query from staying in "answering" forever if LLM stream stalls.
    const ANSWER_TIMEOUT_MS = 5 * 60 * 1000;
    const answerSignal =
      signal != null
        ? AbortSignal.any([signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)])
        : AbortSignal.timeout(ANSWER_TIMEOUT_MS);
    for await (const delta of streamChat(systemPrompt, userPrompt, settings.llm.answer, answerSignal)) {
      fullAnswer += delta;
      write("answer_delta", { text: delta });
    }
    timings["answering"] = Date.now() - t3;

    // If stream ended because of abort (not natural completion), don't persist truncated answer
    if (signal != null && signal.aborted) throw new AbortError();

    write("answer", { text: fullAnswer });
    db.update(queries).set({ answer: fullAnswer }).where(eq(queries.id, queryId)).run();

    // Finalize
    timings["total"] = Date.now() - startedAt;
    db.update(queries)
      .set({
        status: "done",
        timings: JSON.stringify(timings),
        duration: timings["total"] / 1000,
        candidateTrace: JSON.stringify(
          topK.map((c) => ({
            objectId: c.objectId,
            strategy: c.strategy,
            rrfScore: c.rrfScore,
            rerankScore: c.rerankScore,
          })),
        ),
        completedAt: new Date().toISOString(),
      })
      .where(eq(queries.id, queryId))
      .run();

    progress.status = "done";
  } catch (err) {
    if (err instanceof AbortError || (signal != null && signal.aborted)) {
      // Distinguish SSE write failure from user cancellation
      const isSseError = signal != null && signal.reason === SSE_WRITE_ERROR;
      const status = isSseError ? "error" : "cancelled";
      const errorMessage = isSseError ? "SSE connection lost" : undefined;
      db.update(queries).set({ status, errorMessage }).where(eq(queries.id, queryId)).run();
      progress.status = status;
      return; // don't re-throw — SSE handler will close cleanly
    }
    const message = err instanceof Error ? err.message : "Unknown error";
    db.update(queries).set({ status: "error", errorMessage: message }).where(eq(queries.id, queryId)).run();

    progress.status = "error";
    throw err; // Let SSE handler send error event
  } finally {
    setTimeout(() => progressMap.delete(queryId), 60_000);
  }
}

function elapsed(startedAt: number): number {
  return Date.now() - startedAt;
}

/** Merge user-specified filters with planner-suggested filters. Stricter value wins. */
function mergeFilters(user: QueryFilters | undefined, suggested: QueryFilters | undefined): QueryFilters | undefined {
  if (suggested === undefined) return user;
  if (user === undefined) return suggested;

  return queryFiltersSchema.parse({
    minYear: max(user.minYear, suggested.minYear),
    maxYear: min(user.maxYear, suggested.maxYear),
    minCitationCount: max(user.minCitationCount, suggested.minCitationCount),
    minSourceQuality: min(user.minSourceQuality, suggested.minSourceQuality), // lower tier = stricter
    minImpactFactor: max(user.minImpactFactor, suggested.minImpactFactor),
    maxSciQuartile: stricterQuartile(user.maxSciQuartile, suggested.maxSciQuartile),
    excludeWarned: user.excludeWarned === true || suggested.excludeWarned === true,
    excludeRetracted: user.excludeRetracted === true || suggested.excludeRetracted === true,
  });
}

function max(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

function min(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function stricterQuartile(
  a: "Q1" | "Q2" | "Q3" | "Q4" | undefined,
  b: "Q1" | "Q2" | "Q3" | "Q4" | undefined,
): "Q1" | "Q2" | "Q3" | "Q4" | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a <= b ? a : b; // "Q1" < "Q2" lexically, and stricter
}

class AbortError extends Error {
  constructor() {
    super("Query aborted by client");
    this.name = "AbortError";
  }
}
