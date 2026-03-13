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
import { fuseCandidates } from "@/Services/Query/CandidateFusion";
import { onlineSearch } from "@/Services/Online/OnlineSearch";
import { loadDocMetadata, persistAndStreamEvidence } from "@/Services/Query/EvidenceBuilder";
import { streamChat } from "@/Providers/LLM";
import { buildSystemPrompt, buildUserPrompt, type SearchContext } from "@/Services/Query/AnswerPrompt";
import { getSettings } from "@/Services/Settings";
import { preflightCheck } from "@/Services/Preflight";
import type { CandidateEvidence, MetadataFallback, QueryFilters, QueryProgress, SseEventType } from "@/Types/Query";
import { eq, count } from "drizzle-orm";

export type SseWriter = (event: SseEventType, data: unknown) => void;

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
): Promise<void> {
  const startedAt = Date.now();
  const timings: Record<string, number> = {};

  // Preflight: fail fast if required providers are missing/disabled
  preflightCheck(getSettings(), searchMode);

  const progress: QueryProgress = {
    queryId,
    status: "searching",
    step: "planning",
    startedAt,
    timings,
  };
  progressMap.set(queryId, progress);

  // Persist query record (status=searching)
  db.insert(queries).values({ id: queryId, question, searchMode, status: "searching" }).run();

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

  try {
    // ① Planning + Early Retrieval (overlapped)
    // Start FTS+ANN with original question immediately while LLM generates rewrites
    write("status", { step: "planning", detail: "Analyzing question", elapsedMs: elapsed(startedAt) });
    const t0 = Date.now();
    const { retrieval: retrievalConfig } = getSettings();
    const limit = retrievalConfig.maxCandidates;

    const notifyDegradation = (msg: string): void => {
      write("status", { step: "degradation", detail: msg, elapsedMs: elapsed(startedAt) });
    };

    // Launch early retrieval during planning (local/hybrid only)
    let earlyAnnPromise: Promise<CandidateEvidence[]> | null = null;
    let earlyFts: CandidateEvidence[] = [];
    if (searchMode !== "online") {
      earlyAnnPromise = annSearch([question], limit).catch((err) => {
        console.warn(`[Retrieval] Early ANN failed: ${(err as Error).message}`);
        notifyDegradation(`Early ANN search failed, using FTS-only results`);
        return [] as CandidateEvidence[];
      });
      earlyFts = ftsSearch([question], limit);
    }

    const plan = await planQuery(question);
    timings["planning"] = Date.now() - t0;

    // Merge user-specified filters with planner-suggested filters (stricter wins)
    const mergedFilters = mergeFilters(filters, plan.suggestedFilters);

    // ② Expanded Retrieval + merge with early results
    let localCandidates: CandidateEvidence[] = [];
    if (searchMode !== "online") {
      write("status", { step: "retrieval", detail: "Searching local library", elapsedMs: elapsed(startedAt) });
      progress.step = "retrieval";
      const t1 = Date.now();

      const earlyAnn = earlyAnnPromise !== null ? await earlyAnnPromise : [];
      const [expandedFtsResult, expandedAnnResult] = await Promise.allSettled([
        Promise.resolve(ftsSearch(plan.keyphrases, limit)),
        annSearch(plan.rewrites, limit),
      ]);

      const lists: CandidateEvidence[][] = [earlyFts, earlyAnn];
      if (expandedFtsResult.status === "fulfilled") lists.push(expandedFtsResult.value);
      if (expandedAnnResult.status === "fulfilled") {
        lists.push(expandedAnnResult.value);
      } else {
        console.warn(`[Retrieval] Expanded ANN failed: ${expandedAnnResult.reason}`);
      }

      const fused = rrfFuse(lists, retrievalConfig.rrfK);
      await fillContent(fused);
      localCandidates =
        mergedFilters !== undefined ? applyFiltersWithRelaxation(fused, mergedFilters, notifyDegradation) : fused;
      timings["retrieval"] = Date.now() - t1;
    }

    // ②b Online Search — search + download + ingest new papers
    let metadataFallbacks: MetadataFallback[] = [];
    if (searchMode === "online" || searchMode === "hybrid") {
      write("status", { step: "online_search", detail: "Searching online databases", elapsedMs: elapsed(startedAt) });
      progress.step = "online_search";
      const tOnline = Date.now();
      const onlineResult = await onlineSearch(plan, mergedFilters, write);
      metadataFallbacks = onlineResult.metadataFallbacks;
      timings["online_search"] = Date.now() - tOnline;

      // Re-retrieve from expanded corpus if any papers were ingested
      if (onlineResult.ingested.length > 0) {
        write("status", { step: "retrieval", detail: "Re-searching expanded library", elapsedMs: elapsed(startedAt) });
        const t1b = Date.now();
        const expandedCandidates = await localRetrieval(plan, mergedFilters, notifyDegradation);
        timings["retrieval_expanded"] = Date.now() - t1b;
        localCandidates = expandedCandidates;
      }
    }

    // ③ Rerank
    write("status", {
      step: "reranking",
      detail: `Reranking ${localCandidates.length} candidates`,
      elapsedMs: elapsed(startedAt),
    });
    progress.step = "reranking";
    const t2 = Date.now();
    const reranked = await rerank(question, localCandidates);
    timings["reranking"] = Date.now() - t2;

    // ④ Fuse
    const topK = fuseCandidates(reranked);

    // ⑤ Build evidence + SSE push
    write("status", { step: "evidence", detail: "Building evidence", elapsedMs: elapsed(startedAt) });
    progress.step = "evidence";

    const docMeta = loadDocMetadata(topK);
    persistAndStreamEvidence(queryId, topK, docMeta, metadataFallbacks, write);

    // ⑥ Answer generation (streaming)
    write("status", { step: "answering", detail: "Generating answer", elapsedMs: elapsed(startedAt) });
    progress.step = "answering";
    progress.status = "answering";
    db.update(queries).set({ status: "answering" }).where(eq(queries.id, queryId)).run();

    const t3 = Date.now();
    const systemPrompt = buildSystemPrompt(customPrompt);
    const searchContext: SearchContext = {
      searchMode,
      filters: mergedFilters,
      localPaperCount: db.select({ n: count() }).from(works).get()?.n ?? 0,
    };
    const userPrompt = buildUserPrompt(topK, plan, docMeta, metadataFallbacks, searchContext);

    let fullAnswer = "";
    for await (const delta of streamChat(systemPrompt, userPrompt, getSettings().llm.answer)) {
      fullAnswer += delta;
      write("answer_delta", { text: delta });
    }
    timings["answering"] = Date.now() - t3;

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

  return {
    minYear: max(user.minYear, suggested.minYear),
    maxYear: min(user.maxYear, suggested.maxYear),
    minCitationCount: max(user.minCitationCount, suggested.minCitationCount),
    minSourceQuality: min(user.minSourceQuality, suggested.minSourceQuality), // lower tier = stricter
    minImpactFactor: max(user.minImpactFactor, suggested.minImpactFactor),
    maxSciQuartile: stricterQuartile(user.maxSciQuartile, suggested.maxSciQuartile),
    excludeWarned: user.excludeWarned === true || suggested.excludeWarned === true || undefined,
    excludeRetracted: user.excludeRetracted === true || suggested.excludeRetracted === true || undefined,
  };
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
