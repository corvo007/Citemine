/**
 * Experiment (2026-10-31): can each passage of a list-only search say why it is relevant, and at what
 * speed and cost? Reads finished quick searches (no retrieval) and writes a JSON report.
 *
 * Layer 1, no model: which of the planner's retrieval concepts the passage contains.
 * Layer 2, a model picks for each passage the aspects of the question it covers and one span copied
 * from it that shows this; code keeps a span only if it is found in the passage. Variants: each model
 * entry given (default: the answer role's), all passages in one call or batches of 5 in parallel,
 * thinking off as for quick-search roles.
 *
 * Usage:
 *   npx tsx scripts/experiment-evidence-rationale.ts --out <report.json> [--top 20] [--models id,id] <queryId>...
 * Set CITEMINE_DATA_DIR when running outside the checkout that owns the data. Read-only on the database.
 */

import { writeFileSync } from "node:fs";
import { asc, eq } from "drizzle-orm";
import { jsonrepair } from "jsonrepair";
import { z } from "zod";
import { db } from "@/DB/Client";
import { contexts, queries } from "@/DB/Schema";
import { initLogger } from "@/Lib/Logger";
import { getModelCapabilities } from "@/Lib/Models/ModelCapabilities";
import { streamChat } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { resolveModel, type LlmProvider } from "@/Types/Settings";

await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });

const args = process.argv.slice(2);
const flag = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args.splice(at, 2)[1] : undefined;
};
const out = flag("--out");
const top = Number(flag("--top") ?? "20");
const modelIds = flag("--models")
  ?.split(",")
  .filter((id) => id.length > 0);
const queryIds = args;
if (out == null || queryIds.length === 0) throw new Error("Usage: --out <report.json> [--top 20] <queryId>...");

interface Passage {
  n: number;
  contextId: string;
  title: string;
  strategy: string | null;
  rerankScore: number | null;
  text: string;
}

const fold = (text: string) => text.replace(/\s+/gu, " ").trim().toLowerCase();

// ── Layer 1: retrieval concepts found in the passage ──

const nativeSchema = z.array(z.array(z.string())).catch([]);

function conceptGroups(plan: Awaited<ReturnType<typeof planQuery>>): string[][] {
  const concepts = plan.retrievalConcepts ?? [];
  const native = nativeSchema.parse(plan.nativeRetrievalConcepts ?? []);
  return concepts.map((terms, index) => [...terms, ...(native[index] ?? [])]);
}

function conceptHits(text: string, groups: string[][]): boolean[] {
  const folded = fold(text);
  return groups.map((terms) => terms.some((term) => folded.includes(fold(term))));
}

// ── Layer 2: the model picks aspects and a span; code verifies the span ──

const SYSTEM = `You annotate source passages for a researcher who scans a list of evidence.
For each numbered passage, say how it bears on the research question:
- aspects: the listed aspects it addresses (copy their labels; an empty list when it addresses none)
- relevance: "direct" when it states something that answers an aspect, "partial" when it gives related context, "none" otherwise
- quote: the shortest span that shows this, copied character for character from the passage (one sentence or clause); empty when relevance is none
Reply with JSON only, in this shape: {"items":[{"n":1,"aspects":["label"],"relevance":"direct","quote":"span"}]}`;

const itemSchema = z
  .object({
    n: z.coerce.number().int(),
    aspects: z.array(z.string()).catch([]),
    relevance: z.enum(["direct", "partial", "none"]).catch("none"),
    quote: z.string().catch(""),
  })
  .passthrough();
const replySchema = z.object({ items: z.array(itemSchema).catch([]) }).passthrough();

const ASPECTS_SYSTEM = `List the aspects of the research question that a source passage could address: 2 to 4 short labels, in the question's language, each naming one thing the question asks about.
Reply with JSON only, in this shape: {"aspects":["label"]}`;

/** The question's aspects, once per question (shared by every variant); the planner's concepts are entities, not aspects. */
async function questionAspects(config: LlmProvider, question: string): Promise<{ aspects: string[]; ms: number }> {
  const started = Date.now();
  let text = "";
  for await (const chunk of streamChat(ASPECTS_SYSTEM, question, config, AbortSignal.timeout(60_000))) text += chunk;
  const parsed = z
    .object({ aspects: z.array(z.string()).catch([]) })
    .passthrough()
    .safeParse(JSON.parse(jsonrepair(text.replace(/^```(?:json)?|```$/gmu, ""))));
  return { aspects: parsed.success ? parsed.data.aspects : [], ms: Date.now() - started };
}

function userMessage(question: string, aspects: string[], passages: Passage[]): string {
  const blocks = passages.map((p) => `[${p.n}] ${p.title}\n${p.text}`).join("\n\n");
  return `Research question: ${question}\nAspects: ${aspects.map((a) => `"${a}"`).join(", ")}\n\nPassages:\n\n${blocks}`;
}

interface CallResult {
  ms: number;
  firstTokenMs: number | null;
  inputTokens: number;
  outputTokens: number;
  finishReason: string;
  items: z.infer<typeof itemSchema>[];
  parseError: string | null;
}

async function annotate(
  config: LlmProvider,
  question: string,
  aspects: string[],
  passages: Passage[],
): Promise<CallResult> {
  const started = Date.now();
  let firstTokenMs: number | null = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let finishReason = "";
  let text = "";
  for await (const chunk of streamChat(
    SYSTEM,
    userMessage(question, aspects, passages),
    config,
    AbortSignal.timeout(300_000),
    (usage) => {
      inputTokens = usage.inputTokens;
      outputTokens = usage.outputTokens;
    },
    (reason) => {
      finishReason = reason;
    },
  )) {
    firstTokenMs ??= Date.now() - started;
    text += chunk;
  }
  const parsed = replySchema.safeParse(
    (() => {
      try {
        return JSON.parse(jsonrepair(text.replace(/^```(?:json)?|```$/gmu, "")));
      } catch (error) {
        return { parseFailure: String(error) };
      }
    })(),
  );
  return {
    ms: Date.now() - started,
    firstTokenMs,
    inputTokens,
    outputTokens,
    finishReason,
    items: parsed.success ? parsed.data.items : [],
    parseError: parsed.success ? null : parsed.error.message,
  };
}

/** Where a quoted span sits in the passage: exactly, after folding case and whitespace, or not at all. */
function verify(quote: string, passage: string): "exact" | "folded" | "missing" {
  if (quote.trim().length === 0) return "missing";
  if (passage.includes(quote.trim())) return "exact";
  return fold(passage).includes(fold(quote)) ? "folded" : "missing";
}

// ── Run ──

const settings = getSettings();
const roles: Array<[string, LlmProvider]> =
  modelIds == null
    ? [["answer role", settings.llm.answer]]
    : modelIds.map((id) => [id, { ...resolveModel(settings.llmProviders, id), thinkingDefault: "disabled" }]);
const report: unknown[] = [];

for (const queryId of queryIds) {
  const query = db.select({ question: queries.question }).from(queries).where(eq(queries.id, queryId)).get();
  if (query == null) throw new Error(`Query not found: ${queryId}`);
  const passages: Passage[] = db
    .select({
      contextId: contexts.id,
      title: contexts.docTitle,
      strategy: contexts.strategy,
      rerankScore: contexts.rerankScore,
      summary: contexts.summary,
      sourceText: contexts.sourceText,
    })
    .from(contexts)
    .where(eq(contexts.queryId, queryId))
    .orderBy(asc(contexts.rank))
    .limit(top)
    .all()
    .map((row, index) => ({
      n: index + 1,
      contextId: row.contextId,
      title: row.title ?? "",
      strategy: row.strategy,
      rerankScore: row.rerankScore,
      text: row.sourceText ?? row.summary,
    }));

  const planStarted = Date.now();
  const plan = await planQuery(query.question);
  const planMs = Date.now() - planStarted;
  const groups = conceptGroups(plan);
  const layer1Started = performance.now();
  const hits = passages.map((p) => conceptHits(`${p.title}\n${p.text}`, groups));
  const layer1Ms = performance.now() - layer1Started;
  const firstRole = roles[0];
  if (firstRole == null) throw new Error("No model to run");
  const { aspects, ms: aspectsMs } = await questionAspects(firstRole[1], query.question);
  console.log(
    `\n${queryId}  ${query.question}\n  concepts: ${JSON.stringify(groups)}  (planner ${planMs} ms)\n  aspects: ${JSON.stringify(aspects)}  (${aspectsMs} ms)`,
  );

  const variants = [];
  for (const [role, config] of roles) {
    const caps = await getModelCapabilities(config.model);
    for (const batching of ["single", "batches of 5"] as const) {
      const batches =
        batching === "single"
          ? [passages]
          : Array.from({ length: Math.ceil(passages.length / 5) }, (_, i) => passages.slice(i * 5, i * 5 + 5));
      const started = Date.now();
      const calls = await Promise.all(batches.map((batch) => annotate(config, query.question, aspects, batch)));
      const wallMs = Date.now() - started;
      const items = calls.flatMap((call) => call.items);
      const annotated = passages.map((p) => {
        const item = items.find((candidate) => candidate.n === p.n) ?? null;
        return { n: p.n, item, quoteCheck: item == null ? "absent" : verify(item.quote, p.text) };
      });
      const inputTokens = calls.reduce((sum, call) => sum + call.inputTokens, 0);
      const outputTokens = calls.reduce((sum, call) => sum + call.outputTokens, 0);
      const cost =
        caps == null ? null : (inputTokens * caps.inputCostPer1k + outputTokens * caps.outputCostPer1k) / 1000;
      const summary = {
        role,
        model: config.model,
        batching,
        wallMs,
        firstTokenMs: Math.min(...calls.map((call) => call.firstTokenMs ?? Infinity)),
        inputTokens,
        outputTokens,
        cost,
        finishReasons: calls.map((call) => call.finishReason),
        parseErrors: calls.filter((call) => call.parseError != null).length,
        covered: annotated.filter((a) => a.item != null).length,
        relevance: Object.fromEntries(
          ["direct", "partial", "none"].map((level) => [
            level,
            annotated.filter((a) => a.item?.relevance === level).length,
          ]),
        ),
        quotes: Object.fromEntries(
          ["exact", "folded", "missing"].map((check) => [
            check,
            annotated.filter((a) => a.item != null && a.item.relevance !== "none" && a.quoteCheck === check).length,
          ]),
        ),
      };
      console.log(`  ${role} (${config.model}) ${batching}: ${JSON.stringify(summary)}`);
      variants.push({ ...summary, annotated });
    }
  }
  report.push({
    queryId,
    question: query.question,
    planMs,
    concepts: groups,
    aspects,
    aspectsMs,
    layer1: {
      ms: layer1Ms,
      passages: passages.map((p, i) => ({ n: p.n, strategy: p.strategy, rerankScore: p.rerankScore, hits: hits[i] })),
    },
    passages: passages.map((p) => ({ n: p.n, title: p.title, strategy: p.strategy, text: p.text })),
    variants,
  });
}

writeFileSync(out, JSON.stringify(report, null, 2));
console.log(`\nReport: ${out}`);
process.exit(0);
