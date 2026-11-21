/**
 * Experiment (2026-11-15): does one rule for tables cut the table rows that mix up studies and
 * conditions? On one finished quick search's saved listing, plans the question once and writes the
 * answer from the passages the answer reads since 11-09 (the first `retrieval.answerPassages`), with
 * the system prompt as it is (OLD) and with TABLE_RULE added to its writing rules (NEW), `repeats`
 * times each, the arms' order alternating. Protocol and adoption rule:
 * docs/reports/2026-11-15-answer-comparison-table-check.md.
 * Writes no rows. Writes a JSON array, one item per answer: arm, repeat, and the answer with its
 * citations translated to ctx- ids the way a stored answer has them.
 *
 * usage: npx tsx scripts/experiment-table-rows.ts <queryId> <out.json> [repeats=2]
 */
import { writeFileSync } from "node:fs";
import { initLogger } from "@/Lib/Logger";
import {
  bracketBareShortTags,
  dropUnmappedCitations,
  normalizeCitationBrackets,
  remapShortCitations,
} from "@/Lib/Report/CitationRepair";
import { streamChat } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { buildSystemPrompt, buildUserPrompt } from "@/Services/Query/AnswerPrompt";
import { loadDocMetadata, loadExtractionIssues } from "@/Services/Query/EvidenceBuilder";
import { getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { getLanguageDistribution } from "@/Services/Library/PaperRepository";
import type { CandidateEvidence } from "@/Types/Query";
import { objectTypeSchema } from "@/Types/Retrieval";

const TABLE_RULE =
  "8. **Tables**: Keep each value with the study and the condition that produced it. A row or cell that covers several studies gives each study its own value and citation; each study keeps its own entry. Write the condition each value was measured under (model or population, subgroup, dose, time point, setting) as its source states it. A finding a source attributes to other work (its background or references) is that other work's finding, reported as such.";
const LAST_RULE = "7. Respond in the same language as the user's question.";

await initLogger({ mode: "cli", level: "error" });
const [queryId, outPath, repeatsArg] = process.argv.slice(2);
if (queryId == null || outPath == null) throw new Error("usage: <queryId> <out.json> [repeats=2]");
const repeats = Number(repeatsArg ?? "2");
const query = getQueryWithContexts(queryId);
if (query == null) throw new Error(`Query not found: ${queryId}`);
if (query.mentions.length > 0) throw new Error("questions citing papers with @ are left out of this experiment");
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
const evidence = listed.slice(0, settings.retrieval.answerPassages);
const plan = await planQuery(query.question, settings.llm.planner, undefined, getLanguageDistribution("all"));
const { prompt, idMap } = buildUserPrompt(
  evidence,
  { ...plan, originalQuestion: query.question },
  loadDocMetadata(evidence),
  [],
  undefined,
  loadExtractionIssues(evidence),
  [],
  query.preference,
);
const oldSystem = buildSystemPrompt();
if (!oldSystem.includes(LAST_RULE)) throw new Error("the system prompt's last writing rule changed; update LAST_RULE");
const systems = { OLD: oldSystem, NEW: oldSystem.replace(LAST_RULE, `${LAST_RULE}\n${TABLE_RULE}`) };
const validIds = new Set(idMap.values());

const out: unknown[] = [];
for (let rep = 0; rep < repeats; rep++) {
  const order: Array<keyof typeof systems> = rep % 2 === 0 ? ["OLD", "NEW"] : ["NEW", "OLD"];
  for (const arm of order) {
    let raw = "";
    let inputTokens = 0;
    let emptyStreams = 0;
    const startedAt = Date.now();
    // An empty stream is not an answer (lesson #73); long generations sometimes end empty, so one retry.
    for (let attempt = 0; attempt < 2 && raw.trim().length === 0; attempt++) {
      if (attempt > 0) emptyStreams++;
      raw = "";
      for await (const delta of streamChat(
        systems[arm],
        prompt,
        settings.llm.answer,
        AbortSignal.timeout(300_000),
        (u) => {
          inputTokens = u.inputTokens;
        },
      ))
        raw += delta;
    }
    if (raw.trim().length === 0) throw new Error(`${queryId} ${arm}#${rep}: empty answer twice`);
    const answer = dropUnmappedCitations(
      remapShortCitations(bracketBareShortTags(normalizeCitationBrackets(raw), idMap, prompt), idMap),
      validIds,
    );
    const seconds = (Date.now() - startedAt) / 1000;
    out.push({
      queryId,
      question: query.question,
      intent: plan.queryIntent,
      arm,
      rep,
      read: evidence.length,
      inputTokens,
      seconds,
      emptyStreams,
      answer,
    });
    console.log(`${queryId} ${arm}#${rep}: ${answer.length} chars, ${seconds.toFixed(0)} s`);
  }
}
writeFileSync(outPath, JSON.stringify(out, null, 1));
