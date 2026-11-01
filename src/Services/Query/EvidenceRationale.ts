/**
 * Why each passage of a list-only search bears on the question (docs/plans/2026-10-31-list-only-quick-search.md).
 * Layer 1 is the planner's retrieval concepts, matched in the client. Layer 2: the question's aspects
 * come from one call beside retrieval; then the top passages go to the model five at a time, all
 * batches at once, and each passage keeps the span the model picked only when the passage holds it.
 */

import { jsonrepair } from "jsonrepair";
import { z } from "zod";
import { ProviderError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";
import { locateQuote, tableRowsAt, withinTitle } from "@/Lib/QuoteLocator";
import { withRetry } from "@/Lib/Retry";
import { AbortError, type PipelineContext } from "@/Lib/Pipeline/PipelineContext";
import { PID } from "@/Lib/Pipeline/Tracer";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { streamChat } from "@/Providers/LLM";
import type { TokenUsage } from "@/Providers/LLM/Types";
import {
  listPassagesToExplain,
  saveEvidenceRationales,
  setQueryAspects,
  setQueryConcepts,
  setQueryRationaleNotice,
} from "@/Services/Query/QueryRepository";
import type { EvidenceConcepts, EvidenceRationale, EvidenceRationaleNotice } from "@/Types/EvidenceRationale";
import type { LlmProvider } from "@/Types/Settings";

/** How many of a run's passages are explained, in rank order (user, 10-31). */
export const EXPLAINED_PASSAGES = 100;
const BATCH_SIZE = 5;
const MAX_ASPECTS = 4;
const CALL_TIMEOUT_MS = 60_000;

const ASPECTS_SYSTEM = `List the aspects of the research question that a source passage could address: 2 to 4 short labels, in the question's language, each naming one thing the question asks about.
Reply with JSON only, in this shape: {"aspects":["label"]}`;

const EXPLAIN_SYSTEM = `You annotate source passages for a researcher who scans a list of evidence.
For each numbered passage, say how it bears on the research question:
- aspects: the listed aspects it addresses (copy their labels; an empty list when it addresses none)
- relevance: "direct" when it states something that answers an aspect, "partial" when it gives related context, "none" otherwise
- quote: the shortest span that shows this, copied character for character from the passage (one sentence or clause; for a table, the data row that shows it); empty when relevance is none
Reply with JSON only, in this shape: {"items":[{"n":1,"aspects":["label"],"relevance":"direct","quote":"span"}]}`;

const aspectsReplySchema = z.object({ aspects: z.array(z.string()).catch([]) }).passthrough();
const explainReplySchema = z
  .object({
    items: z
      .array(
        z
          .object({
            n: z.coerce.number().int(),
            aspects: z.array(z.string()).catch([]),
            relevance: z.enum(["direct", "partial", "none"]).catch("none"),
            quote: z.string().catch(""),
          })
          .passthrough(),
      )
      .catch([]),
  })
  .passthrough();

/** Whether the summarizer can be called; without a model (or its provider's address and key) the run skips its explanations. */
export function canExplain(config: LlmProvider | undefined): config is LlmProvider {
  return config != null && config.apiKey.length > 0 && config.baseUrl.length > 0;
}

/** One JSON reply from the model, retried once unless the run was cancelled or the provider is rate limiting. */
async function callForJson<T>(
  schema: z.ZodType<T>,
  system: string,
  user: string,
  config: LlmProvider,
  label: string,
  signal: AbortSignal | undefined,
  onUsage: (usage: TokenUsage) => void,
): Promise<T> {
  return withRetry(
    async () => {
      const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS);
      let text = "";
      let finishReason = "";
      for await (const chunk of streamChat(
        system,
        user,
        config,
        signal != null ? AbortSignal.any([signal, timeout]) : timeout,
        onUsage,
        (reason) => {
          finishReason = reason;
        },
      )) {
        text += chunk;
      }
      if (text.trim().length === 0) {
        throw new ProviderError(
          `${label}: the model returned no text (finish_reason=${finishReason})`,
          config.provider,
        );
      }
      // A cut-off reply still parses after repair; its last items are lost.
      if (finishReason === "length") log.warn({ module: "EvidenceRationale" }, `${label}: reply cut off by max_tokens`);
      return schema.parse(JSON.parse(jsonrepair(text.replace(/^```(?:json)?|```$/gmu, ""))));
    },
    {
      attempts: 2,
      baseDelayMs: 500,
      label,
      signal,
      shouldRetry: (err) => err.name !== "AbortError" && !("code" in err && err.code === "RATE_LIMITED"),
    },
  );
}

/**
 * Starts splitting the question into aspects and saves them when they arrive. Never rejects: without
 * aspects the passages are still explained, only without aspect labels.
 */
export function startQuestionAspects(
  queryId: string,
  question: string,
  config: LlmProvider,
  write: SseWriter,
  signal: AbortSignal | undefined,
  onUsage: (usage: TokenUsage) => void,
): Promise<string[]> {
  return callForJson(aspectsReplySchema, ASPECTS_SYSTEM, question, config, "question aspects", signal, onUsage)
    .then((reply) => {
      const labels = reply.aspects.map((label) => label.trim());
      const aspects = [...new Set(labels.filter((label) => label.length > 0))].slice(0, MAX_ASPECTS);
      setQueryAspects(queryId, aspects);
      void write("evidence_aspects", { aspects });
      return aspects;
    })
    .catch((err: unknown) => {
      if (signal?.aborted !== true) {
        log.warn({ module: "EvidenceRationale" }, `Question aspects failed, explaining without them: ${String(err)}`);
      }
      return [];
    });
}

interface Passage {
  contextId: string;
  title: string | null;
  text: string;
}

/** The model's reading of one passage, with its span replaced by the passage's own text for it. */
function checkedRationale(
  item: z.infer<typeof explainReplySchema>["items"][number],
  passage: Passage,
  aspects: readonly string[],
): EvidenceRationale {
  if (item.relevance === "none") return { aspects: [], relevance: "none", quote: null, quoteHeader: null };
  const byLabel = new Map(aspects.map((aspect) => [aspect.toLowerCase(), aspect]));
  const named = item.aspects.flatMap((label) => byLabel.get(label.trim().toLowerCase()) ?? []);
  const found = locateQuote(item.quote, passage.text);
  // A span that only repeats the paper's title shows nothing about the passage.
  const quote = found != null && !withinTitle(found.text, passage.title) ? found : null;
  const table = quote != null ? tableRowsAt(passage.text, quote.start, quote.end) : null;
  return {
    aspects: [...new Set(named)],
    relevance: item.relevance,
    quote: table?.rows ?? quote?.text ?? null,
    quoteHeader: table?.header ?? null,
  };
}

async function explainBatch(
  question: string,
  aspects: readonly string[],
  passages: readonly Passage[],
  config: LlmProvider,
  signal: AbortSignal | undefined,
  onUsage: (usage: TokenUsage) => void,
): Promise<Array<{ contextId: string; rationale: EvidenceRationale }>> {
  const blocks = passages
    .map((passage, index) => `[${index + 1}] ${passage.title ?? ""}\n${passage.text}`)
    .join("\n\n");
  const user = `Research question: ${question}\nAspects: ${aspects.map((aspect) => `"${aspect}"`).join(", ")}\n\nPassages:\n\n${blocks}`;
  const reply = await callForJson(
    explainReplySchema,
    EXPLAIN_SYSTEM,
    user,
    config,
    "evidence rationale",
    signal,
    onUsage,
  );
  return passages.flatMap((passage, index) => {
    const item = reply.items.find((candidate) => candidate.n === index + 1);
    return item == null ? [] : [{ contextId: passage.contextId, rationale: checkedRationale(item, passage, aspects) }];
  });
}

export interface ExplainOutcome {
  passages: number;
  explained: number;
  quoted: number;
  /** Passages whose batch failed after its retry. */
  failed: number;
  error: string | null;
}

/**
 * Explains the run's first passages (already saved), saving and sending each batch as it lands.
 * A failed batch costs only its own passages; a cancelled run throws.
 */
export async function explainEvidence(input: {
  queryId: string;
  question: string;
  aspects: readonly string[];
  config: LlmProvider;
  write: SseWriter;
  signal: AbortSignal | undefined;
  onUsage: (usage: TokenUsage) => void;
}): Promise<ExplainOutcome> {
  const passages = listPassagesToExplain(input.queryId, EXPLAINED_PASSAGES);
  const batches = Array.from({ length: Math.ceil(passages.length / BATCH_SIZE) }, (_, i) =>
    passages.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE),
  );
  const settled = await Promise.allSettled(
    batches.map(async (batch) => {
      const items = await explainBatch(input.question, input.aspects, batch, input.config, input.signal, input.onUsage);
      saveEvidenceRationales(input.queryId, items);
      void input.write("evidence_rationale", { items });
      return items;
    }),
  );
  if (input.signal?.aborted === true) throw new AbortError();
  const outcome: ExplainOutcome = { passages: passages.length, explained: 0, quoted: 0, failed: 0, error: null };
  for (const [index, result] of settled.entries()) {
    if (result.status === "fulfilled") {
      outcome.explained += result.value.length;
      outcome.quoted += result.value.filter((item) => item.rationale.quote != null).length;
    } else {
      outcome.failed += batches[index]?.length ?? 0;
      outcome.error ??= result.reason instanceof Error ? result.reason.message : String(result.reason);
      log.warn({ module: "EvidenceRationale" }, `Explaining a batch failed: ${String(result.reason)}`);
    }
  }
  return outcome;
}

/** A list-only run's explanations: started before retrieval, fed the plan, run once its passages are saved. */
export interface RunRationale {
  /** Saves and sends the retrieval concepts the client matches in each passage. */
  useConcepts(concepts: EvidenceConcepts): void;
  /** Explains the saved passages; a model that cannot be called or a failed batch is a notice, not a failure. */
  explain(pipeline: PipelineContext, passageCount: number): Promise<void>;
}

/**
 * Saves the notice with the run and sends it for the top of the evidence list, where a reopened run
 * shows it too; the run log keeps it beside the stage it hit.
 */
function notify(pipeline: PipelineContext, queryId: string, write: SseWriter, notice: EvidenceRationaleNotice): void {
  log.warn({ module: "EvidenceRationale" }, notice.message);
  setQueryRationaleNotice(queryId, notice);
  void write("evidence_rationale_notice", notice);
  pipeline.progress.stage(
    "degradation",
    "progress",
    notice.code === "evidence_rationale_failed"
      ? {
          code: notice.code,
          message: notice.message,
          metrics: { count: notice.count },
          ...(notice.error != null ? { error: notice.error } : {}),
        }
      : notice,
  );
}

export function startRunRationale(input: {
  queryId: string;
  question: string;
  /** The summarizer role; absent when no model is chosen for it. */
  config: LlmProvider | undefined;
  write: SseWriter;
  signal: AbortSignal | undefined;
}): RunRationale {
  const tokens = { input: 0, output: 0 };
  const countTokens = (usage: TokenUsage) => {
    tokens.input += usage.inputTokens;
    tokens.output += usage.outputTokens;
  };
  const config = canExplain(input.config) ? input.config : null;
  const aspects =
    config != null
      ? startQuestionAspects(input.queryId, input.question, config, input.write, input.signal, countTokens)
      : null;
  return {
    useConcepts(concepts) {
      setQueryConcepts(input.queryId, concepts);
      void input.write("evidence_concepts", { concepts });
    },
    async explain(pipeline, passageCount) {
      if (config == null || aspects == null) {
        notify(pipeline, input.queryId, input.write, {
          code: "evidence_rationale_unavailable",
          message: "No summarizer model configured; passages are listed without explanations",
        });
        return;
      }
      pipeline.checkAbort();
      const count = Math.min(EXPLAINED_PASSAGES, passageCount);
      pipeline.progress.stage("explaining", "start", {
        code: "explaining",
        message: `Explaining why ${count} passages are relevant`,
        metrics: { count },
      });
      const span = pipeline.tracer.startSpan("explaining", { kind: "llm", pid: PID.PIPELINE, tid: 1 });
      pipeline.startTimer("explaining");
      span.setAttr("model", config.model);
      try {
        const outcome = await explainEvidence({ ...input, config, aspects: await aspects, onUsage: countTokens });
        span.setAttr("passages", outcome.passages);
        span.setAttr("explained", outcome.explained);
        span.setAttr("quoted", outcome.quoted);
        span.setAttr("failed", outcome.failed);
        if (outcome.failed > 0) {
          span.setStatus("degraded");
          notify(pipeline, input.queryId, input.write, {
            code: "evidence_rationale_failed",
            message: `Could not explain ${outcome.failed} of ${outcome.passages} passages`,
            count: outcome.failed,
            error: outcome.error,
          });
        }
      } finally {
        pipeline.stopTimer("explaining");
        span.setAttr("input_tokens", tokens.input);
        span.setAttr("output_tokens", tokens.output);
        span.end();
      }
    },
  };
}
