import { currentLogBindings } from "@/Lib/Logger";
import { pathCoarseFeatures } from "@/Lib/Telemetry/Sanitize";

/**
 * In-memory per-run telemetry accumulator (Lib/ layer only).
 *
 * Replaces high-volume per-step / per-call Mixpanel events (`pipeline_step`, `dr_event`,
 * `llm_call`, `embedding_call`, `rerank_call`, `ocr_call`) with a single end-of-run summary emitted
 * in `query_completed`, `follow_up_completed`, and `papers_ingested`, plus an ordered `stage_trace`
 * (`stage:status:ms`) and `last_stage` for reconstructing pipeline flow and diagnosing stalls.
 */

const MAX_TRACKED_RUNS = 100;
const MAX_STAGE_TRACE = 60;
const MAX_DEGRADATIONS = 20;
const PARALLEL_STAGES = new Set(["explaining"]);

interface LlmStats {
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  ttftSumMs: number;
  ttftCount: number;
}

interface EmbeddingStats {
  calls: number;
  errors: number;
  texts: number;
  tokens: number;
}

interface RerankStats {
  calls: number;
  errors: number;
  docs: number;
  topScore: number | null;
  batchMedians: number[];
}

interface OcrStats {
  calls: number;
  errors: number;
  pages: number;
  totalMs: number;
  tablesFallback: number;
  pathHasNonAscii: boolean;
  pathOver260: boolean;
  lastSentryEventId: string | null;
}

interface FunnelStats {
  localHits: number | null;
  onlineCandidates: number | null;
  acquiredPapers: number | null;
  ingestedOk: number | null;
  ingestedFailed: number | null;
}

interface DrStats {
  rounds: number;
  subquestions: number;
  citations: number | null;
  toolCounts: Map<string, number>;
}

interface RunMetricsState {
  currentStage: { name: string; startedAt: number } | null;
  parallelStages: Map<string, number>;
  lastStage: string | null;
  firstEvidenceMs: number | null;
  stageTrace: string[];
  degradations: Set<string>;
  llm: LlmStats;
  embedding: EmbeddingStats;
  rerank: RerankStats;
  ocr: OcrStats;
  funnel: FunnelStats;
  dr: DrStats;
  domain: string | null;
  subfield: string | null;
  queryIntent: string | null;
  sourceLanguage: string | null;
  hasFilters: boolean;
}

const runs = new Map<string, RunMetricsState>();

function createEmptyRun(): RunMetricsState {
  return {
    currentStage: null,
    parallelStages: new Map(),
    lastStage: null,
    firstEvidenceMs: null,
    stageTrace: [],
    degradations: new Set(),
    llm: { calls: 0, errors: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, ttftSumMs: 0, ttftCount: 0 },
    embedding: { calls: 0, errors: 0, texts: 0, tokens: 0 },
    rerank: { calls: 0, errors: 0, docs: 0, topScore: null, batchMedians: [] },
    ocr: {
      calls: 0,
      errors: 0,
      pages: 0,
      totalMs: 0,
      tablesFallback: 0,
      pathHasNonAscii: false,
      pathOver260: false,
      lastSentryEventId: null,
    },
    funnel: { localHits: null, onlineCandidates: null, acquiredPapers: null, ingestedOk: null, ingestedFailed: null },
    dr: { rounds: 0, subquestions: 0, citations: null, toolCounts: new Map() },
    domain: null,
    subfield: null,
    queryIntent: null,
    sourceLanguage: null,
    hasFilters: false,
  };
}

function evictOverflow(): void {
  while (runs.size > MAX_TRACKED_RUNS) {
    const oldest = runs.keys().next().value;
    if (oldest == null) break;
    runs.delete(oldest);
  }
}

function ensureRun(runId: string): RunMetricsState {
  const existing = runs.get(runId);
  if (existing != null) return existing;
  const created = createEmptyRun();
  runs.set(runId, created);
  evictOverflow();
  return created;
}

/** Resolve the active query or background task ID from pino ALS bindings, or null if outside a tracked task. */
export function activeRunId(): string | null {
  const scope = currentLogBindings();
  const queryId = scope["queryId"];
  if (typeof queryId === "string" && queryId.length > 0) return queryId;
  const taskId = scope["taskId"];
  if (typeof taskId === "string" && taskId.length > 0) return taskId;
  return null;
}

/** Initialize or reset in-memory accumulators when a run starts or restarts (regenerate / resume). */
export function initRunMetrics(runId: string): void {
  runs.set(runId, createEmptyRun());
  evictOverflow();
}

function pushStageTrace(state: RunMetricsState, entry: string, terminal = false): void {
  if (state.stageTrace.length >= MAX_STAGE_TRACE) {
    if (terminal) state.stageTrace[MAX_STAGE_TRACE - 1] = entry;
    return;
  }
  state.stageTrace.push(entry);
}

/** Record a stage transition or explicit stage completion/failure for ordered `stage_trace` reconstruction. */
export function recordRunStage(runId: string, stage: string, status: string, code?: string): void {
  const state = ensureRun(runId);
  const now = Date.now();
  if (stage === "degradation") {
    if (code != null && code.length > 0 && state.degradations.size < MAX_DEGRADATIONS) {
      state.degradations.add(code);
    }
    return;
  }
  if (PARALLEL_STAGES.has(stage)) {
    if (status === "done" || status === "failed") {
      const startedAt = state.parallelStages.get(stage);
      state.parallelStages.delete(stage);
      const elapsed = startedAt != null ? Math.max(0, now - startedAt) : 0;
      pushStageTrace(state, `${stage}:${status === "failed" ? "failed" : "ok"}:${elapsed}`);
      if (status === "done" && state.currentStage == null) state.lastStage = stage;
      else state.lastStage ??= stage;
    } else {
      if (!state.parallelStages.has(stage)) state.parallelStages.set(stage, now);
      if (state.currentStage == null && state.lastStage == null) state.lastStage = stage;
    }
    return;
  }
  if (status === "failed") {
    if (state.currentStage != null && state.currentStage.name === stage) {
      pushStageTrace(state, `${stage}:failed:${Math.max(0, now - state.currentStage.startedAt)}`);
      state.currentStage = null;
    } else {
      if (state.currentStage != null) {
        pushStageTrace(state, `${state.currentStage.name}:ok:${Math.max(0, now - state.currentStage.startedAt)}`);
        state.currentStage = null;
      }
      pushStageTrace(state, `${stage}:failed:0`);
    }
    state.lastStage = stage;
    return;
  }
  if (status === "done") {
    if (state.currentStage != null && state.currentStage.name === stage) {
      pushStageTrace(state, `${stage}:ok:${Math.max(0, now - state.currentStage.startedAt)}`);
      state.currentStage = null;
    } else if (state.currentStage == null) {
      pushStageTrace(state, `${stage}:ok:0`);
    }
    state.lastStage = stage;
    return;
  }
  // status === "start" | "progress": close any earlier open stage with a different name and open this one.
  if (state.currentStage != null) {
    if (state.currentStage.name === stage) return;
    pushStageTrace(state, `${state.currentStage.name}:ok:${Math.max(0, now - state.currentStage.startedAt)}`);
  }
  state.currentStage = { name: stage, startedAt: now };
  state.lastStage = stage;
}

export function recordRunFunnel(
  runId: string,
  patch: Partial<{
    localHits: number;
    onlineCandidates: number;
    acquiredPapers: number;
    ingestedOk: number;
    ingestedFailed: number;
  }>,
): void {
  const state = ensureRun(runId);
  if (patch.localHits != null) state.funnel.localHits = patch.localHits;
  if (patch.onlineCandidates != null) state.funnel.onlineCandidates = patch.onlineCandidates;
  if (patch.acquiredPapers != null) state.funnel.acquiredPapers = patch.acquiredPapers;
  if (patch.ingestedOk != null) state.funnel.ingestedOk = patch.ingestedOk;
  if (patch.ingestedFailed != null) state.funnel.ingestedFailed = patch.ingestedFailed;
}

export function recordRunLlm(
  runId: string,
  sample: {
    durationMs: number;
    firstTokenMs: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    cachedInputTokens: number | null;
    ok: boolean;
    cancelled: boolean;
  },
): void {
  const state = ensureRun(runId);
  state.llm.calls++;
  if (!sample.ok && !sample.cancelled) state.llm.errors++;
  if (sample.inputTokens != null) state.llm.inputTokens += sample.inputTokens;
  if (sample.outputTokens != null) state.llm.outputTokens += sample.outputTokens;
  if (sample.cachedInputTokens != null) state.llm.cachedTokens += sample.cachedInputTokens;
  if (sample.firstTokenMs != null && Number.isFinite(sample.firstTokenMs)) {
    state.llm.ttftSumMs += Math.max(0, sample.firstTokenMs);
    state.llm.ttftCount++;
  }
}

export function recordRunEmbedding(
  runId: string,
  sample: { durationMs: number; texts: number; tokens: number | null; ok: boolean },
): void {
  const state = ensureRun(runId);
  state.embedding.calls++;
  if (!sample.ok) state.embedding.errors++;
  state.embedding.texts += sample.texts;
  if (sample.tokens != null) state.embedding.tokens += sample.tokens;
}

export function recordRunRerank(
  runId: string,
  sample: {
    durationMs: number;
    docs: number;
    topScore: number | null;
    medianScore: number | null;
    above05: number;
    ok: boolean;
  },
): void {
  const state = ensureRun(runId);
  state.rerank.calls++;
  if (!sample.ok) state.rerank.errors++;
  state.rerank.docs += sample.docs;
  if (sample.topScore != null) {
    state.rerank.topScore =
      state.rerank.topScore == null ? sample.topScore : Math.max(state.rerank.topScore, sample.topScore);
  }
  if (sample.medianScore != null) {
    state.rerank.batchMedians.push(sample.medianScore);
  }
}

/** Record coarse non-identifying features of an ingested or uploaded filename/path. */
export function recordRunPath(runId: string, targetPath: string): void {
  const state = ensureRun(runId);
  const pathFeatures = pathCoarseFeatures(targetPath);
  if (pathFeatures.hasNonAscii) state.ocr.pathHasNonAscii = true;
  if (pathFeatures.over260) state.ocr.pathOver260 = true;
}

/** Record latency until the first evidence batch is persisted/streamed for `< 5s` SLO tracking. */
export function recordRunFirstEvidence(runId: string, ms: number): void {
  const state = ensureRun(runId);
  if (state.firstEvidenceMs == null && Number.isFinite(ms)) {
    state.firstEvidenceMs = Math.max(0, Math.round(ms));
  }
}

export function recordRunOcr(
  runId: string,
  sample: {
    durationMs: number;
    pages: number | null;
    ok: boolean;
    pathHasNonAscii: boolean;
    pathOver260: boolean;
    tablesFallback?: number;
    sentryEventId?: string | null;
  },
): void {
  const state = ensureRun(runId);
  state.ocr.calls++;
  if (!sample.ok) state.ocr.errors++;
  if (sample.pages != null) state.ocr.pages += sample.pages;
  state.ocr.totalMs += Math.max(0, Math.round(sample.durationMs));
  if (sample.tablesFallback != null && sample.tablesFallback > 0) state.ocr.tablesFallback += sample.tablesFallback;
  if (sample.pathHasNonAscii) state.ocr.pathHasNonAscii = true;
  if (sample.pathOver260) state.ocr.pathOver260 = true;
  if (sample.sentryEventId != null && sample.sentryEventId.length > 0) {
    state.ocr.lastSentryEventId = sample.sentryEventId;
  }
}

const DR_NON_STAGE_PHASES = new Set([
  "stats",
  "revision_dispositions",
  "revision_discarded",
  "writing_boxes_done",
  "writing_abstract_done",
  "writing_availability_done",
]);

function readFiniteNumber(data: Record<string, unknown>, key: string): number | null {
  const value = data[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function recordRunDrEvent(runId: string, eventType: string, data: Record<string, unknown> | null): void {
  const state = ensureRun(runId);
  if (data == null) return;
  if (eventType === "dr_progress") {
    const phase = data["phase"];
    if (typeof phase === "string" && phase.length > 0 && !DR_NON_STAGE_PHASES.has(phase)) {
      recordRunStage(runId, phase, "start");
    }
    const round = readFiniteNumber(data, "round");
    if (round != null) state.dr.rounds = Math.max(state.dr.rounds, round);
  } else if (eventType === "dr_role_handoff") {
    const round = readFiniteNumber(data, "round");
    if (round != null) state.dr.rounds = Math.max(state.dr.rounds, round);
  } else if (eventType === "dr_decomposed") {
    const subQuestions = data["subQuestions"];
    if (Array.isArray(subQuestions)) {
      state.dr.subquestions = Math.max(state.dr.subquestions, subQuestions.length);
    }
  } else if (eventType === "dr_agent_tool") {
    const tool = data["tool"];
    if (typeof tool === "string" && tool.length > 0) {
      state.dr.toolCounts.set(tool, (state.dr.toolCounts.get(tool) ?? 0) + 1);
    }
  } else if (eventType === "dr_evidence_audit") {
    const citationKeys = [
      "citedPapers",
      "citedClinicalTrials",
      "citedFdaLabels",
      "citedFdaSafetySnapshots",
      "citedDatabaseRecords",
    ] as const;
    let total = 0;
    let seen = false;
    for (const key of citationKeys) {
      const value = readFiniteNumber(data, key);
      if (value != null) {
        total += value;
        seen = true;
      }
    }
    if (seen) state.dr.citations = total;
  }
}

export function recordRunPlan(
  runId: string,
  info: {
    domain?: string;
    subfield?: string | null;
    queryIntent?: string;
    sourceLanguage?: string;
    hasFilters?: boolean;
  },
): void {
  const state = ensureRun(runId);
  if (info.domain != null && info.domain.length > 0) state.domain = info.domain;
  if (info.subfield != null && info.subfield.length > 0) state.subfield = info.subfield;
  if (info.queryIntent != null && info.queryIntent.length > 0) state.queryIntent = info.queryIntent;
  if (info.sourceLanguage != null && info.sourceLanguage.length > 0) state.sourceLanguage = info.sourceLanguage;
  if (info.hasFilters != null) state.hasFilters = info.hasFilters;
}

export interface RunMetricsSummary {
  last_stage: string | null;
  ms_first_evidence: number | null;
  stage_trace: string[];
  degradations: string[];
  local_hits: number | null;
  online_candidates: number | null;
  acquired_papers: number | null;
  ingested_ok: number | null;
  ingested_failed: number | null;
  llm_calls: number;
  llm_errors: number;
  llm_input_tokens: number;
  llm_output_tokens: number;
  llm_cached_tokens: number;
  llm_avg_ttft_ms: number | null;
  embedding_calls: number;
  embedding_errors: number;
  embedding_texts: number;
  embedding_tokens: number;
  rerank_calls: number;
  rerank_errors: number;
  rerank_docs: number;
  rerank_top_score: number | null;
  rerank_median_score: number | null;
  ocr_calls: number;
  ocr_errors: number;
  ocr_pages: number;
  ocr_total_ms: number;
  ocr_tables_fallback: number;
  ocr_sentry_event_id: string | null;
  path_has_non_ascii: boolean;
  path_over_260: boolean;
  dr_rounds: number;
  dr_subquestions: number;
  dr_tool_counts: string[];
  dr_citations: number | null;
  domain: string | null;
  subfield: string | null;
  query_intent: string | null;
  source_language: string | null;
  has_filters: boolean;
}

/** Finalize and remove a run's in-memory accumulators, returning flat Mixpanel-safe summary fields. */
export function takeRunMetrics(runId: string, finalOutcome: "ok" | "error" | "cancelled" = "ok"): RunMetricsSummary {
  const state = runs.get(runId);
  if (state == null) {
    return {
      last_stage: null,
      ms_first_evidence: null,
      stage_trace: [],
      degradations: [],
      local_hits: null,
      online_candidates: null,
      acquired_papers: null,
      ingested_ok: null,
      ingested_failed: null,
      llm_calls: 0,
      llm_errors: 0,
      llm_input_tokens: 0,
      llm_output_tokens: 0,
      llm_cached_tokens: 0,
      llm_avg_ttft_ms: null,
      embedding_calls: 0,
      embedding_errors: 0,
      embedding_texts: 0,
      embedding_tokens: 0,
      rerank_calls: 0,
      rerank_errors: 0,
      rerank_docs: 0,
      rerank_top_score: null,
      rerank_median_score: null,
      ocr_calls: 0,
      ocr_errors: 0,
      ocr_pages: 0,
      ocr_total_ms: 0,
      ocr_tables_fallback: 0,
      ocr_sentry_event_id: null,
      path_has_non_ascii: false,
      path_over_260: false,
      dr_rounds: 0,
      dr_subquestions: 0,
      dr_tool_counts: [],
      dr_citations: null,
      domain: null,
      subfield: null,
      query_intent: null,
      source_language: null,
      has_filters: false,
    };
  }
  runs.delete(runId);
  const hadActiveMainStage = state.currentStage != null;
  if (state.currentStage != null) {
    const elapsed = Math.max(0, Date.now() - state.currentStage.startedAt);
    pushStageTrace(state, `${state.currentStage.name}:${finalOutcome}:${elapsed}`, true);
    state.lastStage = state.currentStage.name;
    state.currentStage = null;
  }
  const parallelOutcome = finalOutcome === "error" && hadActiveMainStage ? "cancelled" : finalOutcome;
  for (const [pStage, startedAt] of state.parallelStages) {
    const elapsed = Math.max(0, Date.now() - startedAt);
    pushStageTrace(state, `${pStage}:${parallelOutcome}:${elapsed}`, true);
    state.lastStage ??= pStage;
  }
  state.parallelStages.clear();

  let rerankMedianScore: number | null = null;
  if (state.rerank.batchMedians.length > 0) {
    const sorted = [...state.rerank.batchMedians].sort((a, b) => a - b);
    rerankMedianScore = sorted[Math.floor(sorted.length / 2)] ?? null;
  }
  return {
    last_stage: state.lastStage,
    ms_first_evidence: state.firstEvidenceMs,
    stage_trace: state.stageTrace,
    degradations: [...state.degradations],
    local_hits: state.funnel.localHits,
    online_candidates: state.funnel.onlineCandidates,
    acquired_papers: state.funnel.acquiredPapers,
    ingested_ok: state.funnel.ingestedOk,
    ingested_failed: state.funnel.ingestedFailed,
    llm_calls: state.llm.calls,
    llm_errors: state.llm.errors,
    llm_input_tokens: state.llm.inputTokens,
    llm_output_tokens: state.llm.outputTokens,
    llm_cached_tokens: state.llm.cachedTokens,
    llm_avg_ttft_ms: state.llm.ttftCount > 0 ? Math.round(state.llm.ttftSumMs / state.llm.ttftCount) : null,
    embedding_calls: state.embedding.calls,
    embedding_errors: state.embedding.errors,
    embedding_texts: state.embedding.texts,
    embedding_tokens: state.embedding.tokens,
    rerank_calls: state.rerank.calls,
    rerank_errors: state.rerank.errors,
    rerank_docs: state.rerank.docs,
    rerank_top_score: state.rerank.topScore,
    rerank_median_score: rerankMedianScore,
    ocr_calls: state.ocr.calls,
    ocr_errors: state.ocr.errors,
    ocr_pages: state.ocr.pages,
    ocr_total_ms: state.ocr.totalMs,
    ocr_tables_fallback: state.ocr.tablesFallback,
    ocr_sentry_event_id: state.ocr.lastSentryEventId,
    path_has_non_ascii: state.ocr.pathHasNonAscii,
    path_over_260: state.ocr.pathOver260,
    dr_rounds: state.dr.rounds,
    dr_subquestions: state.dr.subquestions,
    dr_tool_counts: [...state.dr.toolCounts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([tool, count]) => `${tool}:${count}`),
    dr_citations: state.dr.citations,
    domain: state.domain,
    subfield: state.subfield,
    query_intent: state.queryIntent,
    source_language: state.sourceLanguage,
    has_filters: state.hasFilters,
  };
}
