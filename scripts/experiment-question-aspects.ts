/**
 * Experiment (2026-11-01): do information-need aspects tell list-only passages apart better than the
 * current aspects, which often restate the question's entities? Reads finished quick searches (no
 * retrieval) and writes a JSON report. See docs/research/2026-11-01-evidence-aspect-decomposition.md.
 *
 * Variants: "current" is the production aspects prompt, question only. "needs" asks for the
 * information the question seeks, is shown the planner's concepts, and code drops a label that is
 * only a concept term. Each variant's aspects are sampled several times; the first sample labels the
 * top passages with the production annotation prompt, five per call, all calls at once (summarizer role).
 *
 * Usage:
 *   npx tsx scripts/experiment-question-aspects.ts --out <report.json> [--top 30] [--samples 3] <queryId>...
 * Set CITEMINE_DATA_DIR when running outside the checkout that owns the data. Read-only on the database.
 */

import { writeFileSync } from "node:fs";
import { asc, eq } from "drizzle-orm";
import { jsonrepair } from "jsonrepair";
import { z } from "zod";
import { db } from "@/DB/Client";
import { contexts, queries } from "@/DB/Schema";
import { initLogger } from "@/Lib/Logger";
import { streamChat } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import type { LlmProvider } from "@/Types/Settings";

await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });

const args = process.argv.slice(2);
const flag = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args.splice(at, 2)[1] : undefined;
};
const out = flag("--out");
const top = Number(flag("--top") ?? "30");
const samples = Number(flag("--samples") ?? "3");
const queryIds = args;
if (out == null || queryIds.length === 0) throw new Error("Usage: --out <report.json> [--top 30] [--samples 3] <queryId>...");

const CURRENT_SYSTEM = `List the aspects of the research question that a source passage could address: 2 to 4 short labels, in the question's language, each naming one thing the question asks about.
Reply with JSON only, in this shape: {"aspects":["label"]}`;

const NEEDS_SYSTEM = `A researcher scans passages retrieved for a research question; each passage will be tagged with the parts of the question it answers.
List what the question asks to find out. Each label names one piece of information a passage would have to state for part of the question to be answered: a quantity, outcome, property, effect, comparison or judgement, such as "elimination half-life", "AUC ratio of drug A", "which is safer in renal impairment".
- The question's search terms are given with it, and every passage is already checked for them; a label says what the question asks about them.
- When the question asks the same thing about several items separately, give one label per item and name the item in it; a requested comparison or choice between them is a label of its own.
- When the question has independent parts, each part gets its own labels.
- One label when the question asks for one thing, at most 4 in all, and an empty list when you cannot tell what it asks for.
- Labels are short noun phrases in the question's language, a few words each. What every label would share, such as the trial, time point or setting, stays out of them: the question already says it.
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
          })
          .passthrough(),
      )
      .catch([]),
  })
  .passthrough();

interface Passage {
  n: number;
  title: string;
  text: string;
}

const fold = (text: string) => text.replace(/\s+/gu, " ").trim().toLowerCase();

async function callJson<T>(schema: z.ZodType<T>, system: string, user: string, config: LlmProvider): Promise<T> {
  let text = "";
  for await (const chunk of streamChat(system, user, config, AbortSignal.timeout(120_000))) text += chunk;
  return schema.parse(JSON.parse(jsonrepair(text.replace(/^```(?:json)?|```$/gmu, ""))));
}

/** A label is only a concept term when nothing but punctuation is left after the concept terms are removed. */
function restatesConcept(label: string, groups: string[][]): boolean {
  const terms = groups
    .flat()
    .map(fold)
    .filter((term) => term.length > 0)
    .sort((a, b) => b.length - a.length);
  let rest = fold(label);
  for (const term of terms) rest = rest.split(term).join(" ");
  return rest.replace(/[\p{P}\p{S}\s]/gu, "").length === 0;
}

function cleanLabels(labels: string[]): string[] {
  return [...new Set(labels.map((label) => label.trim()).filter((label) => label.length > 0))].slice(0, 4);
}

async function labelPassages(config: LlmProvider, question: string, aspects: string[], passages: Passage[]) {
  const batches = Array.from({ length: Math.ceil(passages.length / 5) }, (_, i) => passages.slice(i * 5, i * 5 + 5));
  const replies = await Promise.all(
    batches.map((batch) => {
      const blocks = batch.map((p) => `[${p.n}] ${p.title}\n${p.text}`).join("\n\n");
      const user = `Research question: ${question}\nAspects: ${aspects.map((a) => `"${a}"`).join(", ")}\n\nPassages:\n\n${blocks}`;
      return callJson(explainReplySchema, EXPLAIN_SYSTEM, user, config);
    }),
  );
  const byLabel = new Map(aspects.map((aspect) => [fold(aspect), aspect]));
  return replies
    .flatMap((reply) => reply.items)
    .map((item) => ({
      n: item.n,
      relevance: item.relevance,
      aspects:
        item.relevance === "none" ? [] : [...new Set(item.aspects.flatMap((label) => byLabel.get(fold(label)) ?? []))],
    }));
}

function tagStats(aspects: string[], labelled: Awaited<ReturnType<typeof labelPassages>>) {
  const relevant = labelled.filter((item) => item.relevance !== "none");
  const coverage = Object.fromEntries(
    aspects.map((aspect) => [aspect, relevant.filter((item) => item.aspects.includes(aspect)).length]),
  );
  return {
    relevant: relevant.length,
    none: labelled.length - relevant.length,
    coverage,
    // A tag on at least 90% of the relevant passages tells them apart no better than no tag.
    nearUniversal: aspects.filter((aspect) => relevant.length > 0 && (coverage[aspect] ?? 0) >= 0.9 * relevant.length),
    allTags: aspects.length > 1 ? relevant.filter((item) => item.aspects.length === aspects.length).length : null,
    untagged: relevant.filter((item) => item.aspects.length === 0).length,
  };
}

const config = getSettings().llm.summarizer;
const report: unknown[] = [];

for (const queryId of queryIds) {
  const query = db.select({ question: queries.question }).from(queries).where(eq(queries.id, queryId)).get();
  if (query == null) throw new Error(`Query not found: ${queryId}`);
  const passages: Passage[] = db
    .select({ title: contexts.docTitle, summary: contexts.summary, sourceText: contexts.sourceText })
    .from(contexts)
    .where(eq(contexts.queryId, queryId))
    .orderBy(asc(contexts.rank))
    .limit(top)
    .all()
    .map((row, index) => ({ n: index + 1, title: row.title ?? "", text: row.sourceText ?? row.summary }));

  const plan = await planQuery(query.question);
  const native = z.array(z.array(z.string())).catch([]).parse(plan.nativeRetrievalConcepts ?? []);
  const groups = (plan.retrievalConcepts ?? []).map((terms, index) => [...terms, ...(native[index] ?? [])]);
  const needsUser = `Question: ${query.question}\nSearch terms: ${groups.map((group) => group.join(" / ")).join("; ")}`;

  const variants = [];
  for (const [name, system, user, check] of [
    ["current", CURRENT_SYSTEM, query.question, false],
    ["needs", NEEDS_SYSTEM, needsUser, true],
  ] as const) {
    const sampled = await Promise.all(
      Array.from({ length: samples }, () => callJson(aspectsReplySchema, system, user, config)),
    );
    const raw = sampled.map((reply) => cleanLabels(reply.aspects));
    const restated = raw.map((labels) => labels.filter((label) => restatesConcept(label, groups)));
    const kept = raw.map((labels) => (check ? labels.filter((label) => !restatesConcept(label, groups)) : labels));
    const aspects = kept[0] ?? [];
    const labelled = passages.length > 0 && aspects.length > 0 ? await labelPassages(config, query.question, aspects, passages) : [];
    const stats = tagStats(aspects, labelled);
    console.log(
      `${queryId} ${name}: ${JSON.stringify(raw)} restated ${JSON.stringify(restated)} → ${JSON.stringify(stats)}`,
    );
    variants.push({ name, raw, restated, aspects, stats, labelled });
  }
  report.push({ queryId, question: query.question, concepts: groups, passages: passages.length, variants });
}

writeFileSync(out, JSON.stringify(report, null, 2));
console.log(`\nReport: ${out}`);
process.exit(0);
