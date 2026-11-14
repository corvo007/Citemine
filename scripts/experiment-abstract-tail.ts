/**
 * 11-15 experiment: does filling the answer's 30-item budget with tail abstracts help? On one finished
 * list-only quick search, plans the question once and writes two answers with the configured answer
 * model, changing only what it reads (protocol: docs/plans/2026-11-07-second-stage-evidence-selection.md,
 * 11-15 entry):
 *   B  the first 30 passages and the acquisition list's abstracts (before 58c4e072)
 *   T  the same, with tail abstracts filling the rest of the 30 items in rank order
 * Adapted from scripts/experiment-answer-selection.ts. Writes no rows.
 *
 * usage: npx tsx scripts/experiment-abstract-tail.ts <queryId> <trace.json> <out.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { initLogger } from "@/Lib/Logger";
import { streamChat } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { buildSystemPrompt, buildUserPrompt } from "@/Services/Query/AnswerPrompt";
import { loadDocMetadata, loadExtractionIssues } from "@/Services/Query/EvidenceBuilder";
import { getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { getLanguageDistribution } from "@/Services/Library/PaperRepository";
import { metadataFallbackSchema, type CandidateEvidence, type MetadataFallback } from "@/Types/Query";
import { objectTypeSchema } from "@/Types/Retrieval";

await initLogger({ mode: "cli", level: "error" });
const [queryId, tracePath, outPath] = process.argv.slice(2);
if (queryId == null || tracePath == null || outPath == null) throw new Error("usage: <queryId> <trace> <out>");
const query = getQueryWithContexts(queryId);
if (query == null) throw new Error(`Query not found: ${queryId}`);

// How many of the listed abstracts are the acquisition list's: the listing_funnel event says.
const trace = z
  .object({ traceEvents: z.array(z.object({ name: z.string().optional(), args: z.unknown().optional() })) })
  .parse(JSON.parse(readFileSync(tracePath, "utf8")));
const funnel = trace.traceEvents.find((e) => e.name === "listing_funnel");
const counts = z.object({ abstracts: z.number(), abstractTail: z.number() }).parse(funnel?.args);

const passages: CandidateEvidence[] = query.contexts
  .filter((c) => c.rank != null && c.workId != null && c.id.startsWith("ctx-"))
  .map((c) => ({
    viewId: c.id.slice(4),
    objectId: c.id.slice(4),
    workId: c.workId ?? "",
    objectType: objectTypeSchema.catch("text").parse(c.objectType),
    viewType: "lexical_text",
    content: c.sourceText ?? c.summary,
    pageNum: c.pageNum,
    caption: c.section,
    sourceMode: "local",
    strategy: c.strategy === "ann" || c.strategy === "visual" ? c.strategy : "fts",
    rank: c.rank ?? 0,
    rrfScore: c.rrfScore ?? 0,
    rerankScore: c.rerankScore,
  }));
const abstracts: MetadataFallback[] = query.contexts
  .filter((c) => c.id.startsWith("meta-"))
  .map((c, i) =>
    metadataFallbackSchema.parse({
      title: c.docTitle ?? "",
      abstract: c.sourceText ?? c.summary,
      authors: c.docAuthors ?? [],
      year: c.docYear,
      journal: c.docJournal,
      doi: c.docDoi,
      rank: i + 1,
      qualityTier: c.docSourceQuality,
    }),
  );
if (abstracts.length !== counts.abstracts + counts.abstractTail)
  throw new Error(`listed ${abstracts.length} abstracts, trace says ${counts.abstracts} + ${counts.abstractTail}`);

const budget = getSettings().retrieval.answerPassages;
const evidence = passages.slice(0, budget);
const room = Math.max(0, budget - evidence.length - counts.abstracts);
const arms: Record<string, MetadataFallback[]> = {
  B: abstracts.slice(0, counts.abstracts),
  T: abstracts.slice(0, counts.abstracts + room),
};
const summary = {
  queryId,
  passages: passages.length,
  acquisitionAbstracts: counts.abstracts,
  tail: counts.abstractTail,
  addedByT: (arms["T"]?.length ?? 0) - (arms["B"]?.length ?? 0),
};
console.log(JSON.stringify(summary));
if (summary.addedByT === 0) {
  writeFileSync(outPath, JSON.stringify({ ...summary, skipped: true }, null, 1));
  process.exit(0);
}

const settings = getSettings();
const plan = await planQuery(query.question, settings.llm.planner, undefined, getLanguageDistribution("all"));
const docMeta = loadDocMetadata(evidence);
const out: unknown[] = [];
for (const [arm, fallbacks] of Object.entries(arms)) {
  const { prompt, idMap } = buildUserPrompt(
    evidence,
    { ...plan, originalQuestion: query.question },
    docMeta,
    fallbacks,
    undefined,
    loadExtractionIssues(evidence),
  );
  let answer = "";
  let inputTokens = 0;
  const startedAt = Date.now();
  for await (const delta of streamChat(
    buildSystemPrompt(),
    prompt,
    settings.llm.answer,
    AbortSignal.timeout(300_000),
    (u) => {
      inputTokens = u.inputTokens;
    },
  ))
    answer += delta;
  if (answer.trim().length === 0) throw new Error(`${arm}: empty answer`);
  const blocks = new Map(
    [...prompt.matchAll(/<evidence id="(E\d+)"[^>]*>\n([\s\S]*?)\n<\/evidence>/gu)].map((m) => [
      m[1] ?? "",
      m[2] ?? "",
    ]),
  );
  const cited = [...new Set([...answer.matchAll(/\bE(\d+)\b/gu)].map((m) => `E${m[1] ?? ""}`))].filter((id) =>
    blocks.has(id),
  );
  const seconds = (Date.now() - startedAt) / 1000;
  out.push({
    queryId,
    question: query.question,
    arm,
    read: evidence.length + fallbacks.length,
    abstractsRead: fallbacks.length,
    inputTokens,
    seconds,
    answer,
    cited: cited.map((id) => ({ tag: id, contextId: idMap.get(id), text: blocks.get(id) })),
  });
  console.log(
    `${arm}: read ${evidence.length} + ${fallbacks.length}, cites ${cited.length}, ${inputTokens} in, ${seconds.toFixed(0)} s`,
  );
}
writeFileSync(outPath, JSON.stringify({ ...summary, arms: out }, null, 1));
