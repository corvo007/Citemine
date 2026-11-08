/**
 * Experiment (2026-11-09): does the answer need the judge to choose its passages? On one finished
 * quick search's saved listing, plans the question once and writes three answers with the configured
 * answer model, changing only what it reads (docs/plans/2026-11-07-second-stage-evidence-selection.md):
 *   A  the judge's direct passages (partial up to 3), as since 11-07
 *   B  the first 30 in rank order, no judge
 *   C  the whole listing, no judge
 * Writes no rows. Prints one JSON line per arm: the answer, and the evidence items it cites, each as the
 * answer model saw it (the judge reads the same material, lesson #77).
 *
 * usage: npx tsx scripts/experiment-answer-selection.ts <queryId> <verdicts.json> <out.json>
 *   verdicts.json: {contextId: ["d" | "p" | "n", ...]} from scripts/experiment-judge-stability.ts (JUDGE_OUT)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { initLogger } from "@/Lib/Logger";
import { streamChat } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { buildSystemPrompt, buildUserPrompt } from "@/Services/Query/AnswerPrompt";
import { loadDocMetadata, loadExtractionIssues } from "@/Services/Query/EvidenceBuilder";
import { ctxId } from "@/Services/Query/Evidence";
import { getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { getLanguageDistribution } from "@/Services/Library/PaperRepository";
import type { CandidateEvidence } from "@/Types/Query";
import { objectTypeSchema } from "@/Types/Retrieval";
import type { EvidenceRationale } from "@/Types/EvidenceRationale";

await initLogger({ mode: "cli", level: "error" });
const [queryId, verdictsPath, outPath] = process.argv.slice(2);
if (queryId == null || verdictsPath == null || outPath == null)
  throw new Error("usage: <queryId> <verdicts.json> <out.json>");
const query = getQueryWithContexts(queryId);
if (query == null) throw new Error(`Query not found: ${queryId}`);
if (query.mentions.length > 0) throw new Error("questions citing papers with @ are left out of this experiment");
const WORD = { d: "direct", p: "partial", n: "none" } as const;
const verdicts = new Map(
  Object.entries(
    z.record(z.string(), z.array(z.enum(["d", "p", "n"]))).parse(JSON.parse(readFileSync(verdictsPath, "utf8"))),
  ).map(([id, calls]): [string, EvidenceRationale["relevance"]] => [id, WORD[calls[0] ?? "n"]]),
);
const listed: CandidateEvidence[] = query.contexts
  .filter((c) => c.rank != null && c.workId != null && c.id.startsWith("ctx-"))
  .slice(0, 100)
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
const settings = getSettings();
const plan = await planQuery(query.question, settings.llm.planner, undefined, getLanguageDistribution("all"));
const docMeta = loadDocMetadata(listed);
/** Arm A, the 11-07 to 11-09 rule: every direct passage; fewer than 3, then partial, unjudged, unrelated fill up. */
function judgeChosen(passages: CandidateEvidence[]): CandidateEvidence[] {
  const verdictOf = (c: CandidateEvidence) => verdicts.get(ctxId(c.objectId)) ?? "unknown";
  const chosen = passages.filter((c) => verdictOf(c) === "direct");
  for (const tier of ["partial", "unknown", "none"])
    for (const c of passages) if (chosen.length < 3 && verdictOf(c) === tier) chosen.push(c);
  return chosen;
}
const arms: Record<string, CandidateEvidence[]> = {
  A: judgeChosen(listed),
  B: listed.slice(0, 30),
  C: listed,
};
const out: unknown[] = [];
for (const [arm, evidence] of Object.entries(arms)) {
  const { prompt, idMap } = buildUserPrompt(
    evidence,
    { ...plan, originalQuestion: query.question },
    docMeta,
    [],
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
  // Each evidence item exactly as the answer model read it, keyed by its tag.
  const blocks = new Map(
    [...prompt.matchAll(/<evidence id="(E\d+)"[^>]*>\n([\s\S]*?)\n<\/evidence>/gu)].map((m) => [
      m[1] ?? "",
      m[2] ?? "",
    ]),
  );
  const cited = [...new Set([...answer.matchAll(/\bE(\d+)\b/gu)].map((m) => `E${m[1] ?? ""}`))].filter((id) =>
    blocks.has(id),
  );
  out.push({
    queryId,
    arm,
    read: evidence.length,
    readDirect: evidence.filter((c) => verdicts.get(ctxId(c.objectId)) === "direct").length,
    inputTokens,
    seconds: (Date.now() - startedAt) / 1000,
    answer,
    cited: cited.map((id) => ({ tag: id, contextId: idMap.get(id), text: blocks.get(id) })),
  });
  console.log(
    `${arm}: read ${evidence.length}, cites ${cited.length}, ${inputTokens} input tokens, ${((Date.now() - startedAt) / 1000).toFixed(0)} s`,
  );
}
writeFileSync(outPath, JSON.stringify(out, null, 1));
