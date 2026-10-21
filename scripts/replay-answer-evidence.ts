/**
 * Replay answer generation on archived evidence with a frozen plan; binary checks per sample.
 * Checks are labelled for the semaglutide/tirzepatide archive (answer-final.json).
 * Usage: node --import tsx scripts/replay-answer-evidence.ts ARCHIVE PLAN_JSON OUT_JSON RUNS MODEL_ENTRY_ID [MODEL_NAME]
 * PLAN_JSON is created from the current planner on first use, then reused so prompts are compared on one plan.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { getSettings } from "@/Services/Settings";
import { resolveModel } from "@/Types/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { streamChat } from "@/Providers/LLM";
import { buildSystemPrompt, buildUserPrompt } from "@/Services/Query/AnswerPrompt";
import { loadDocMetadata } from "@/Services/Query/EvidenceBuilder";
import { z } from "zod";
import { queryPlanSchema, type CandidateEvidence } from "@/Types/Query";
import { objectTypeSchema } from "@/Types/Retrieval";

const [archivePath, planPath, outPath, runsArg, modelId, modelName] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
  string,
  string | undefined,
];
const resolvedAnswer = resolveModel(getSettings().llmProviders, modelId);
const answerConfig = modelName == null ? resolvedAnswer : { ...resolvedAnswer, model: modelName };
const archiveSchema = z.object({
  question: z.string(),
  contexts: z.array(
    z.object({
      id: z.string(),
      workId: z.string(),
      docTitle: z.string(),
      sourceText: z.string(),
      objectType: objectTypeSchema,
      pageNum: z.number().nullable(),
      rerankScore: z.number().nullable(),
      rrfScore: z.number().nullable(),
    }),
  ),
});
const archive = archiveSchema.parse(JSON.parse(readFileSync(archivePath, "utf8")));
if (!existsSync(planPath))
  writeFileSync(planPath, JSON.stringify(await planQuery(archive.question, getSettings().llm.planner), null, 2));
const plan = queryPlanSchema.parse(JSON.parse(readFileSync(planPath, "utf8")));
const evidence: CandidateEvidence[] = archive.contexts.map((c, i) => ({
  viewId: c.id,
  objectId: c.id,
  workId: c.workId,
  objectType: c.objectType,
  viewType: "lexical_text",
  content: c.sourceText,
  pageNum: c.pageNum,
  caption: null,
  sourceMode: "local",
  strategy: "fts",
  rank: i + 1,
  rrfScore: c.rrfScore ?? 0,
  rerankScore: c.rerankScore,
}));
const { prompt } = buildUserPrompt(evidence, plan, loadDocMetadata(evidence));
const tagToCtx = new Map(archive.contexts.map((c, i) => [`E${i + 1}`, c.id]));
const ctxOf = (title: string) => archive.contexts.filter((c) => c.docTitle.startsWith(title)).map((c) => c.id);
const RODENT = ctxOf("Semaglutide lowers body weight in rodents");
const T2D = ctxOf("Semaglutide 2·4 mg once a week in adults with overweight or obesity, and type 2");
const AUD = ctxOf("Once-Weekly Semaglutide in Adults With Alcohol");
const STEPUP = ctxOf("Once-weekly semaglutide 7·2 mg");
const SURMOUNT = ctxOf("Tirzepatide as Compared with Semaglutide");
const out = [];
for (let run = 0; run < Number(runsArg); run++) {
  let text = "";
  for await (const delta of streamChat(buildSystemPrompt(), prompt, answerConfig)) text += delta;
  const cited = new Set([...text.matchAll(/\[(E\d+)\]/g)].map((m) => tagToCtx.get(m[1]!) ?? m[1]!));
  const sentences = text.split(/(?<=[。！？.!?])\s*|\n/);
  const reviewMislabel = sentences.some(
    (s) =>
      /综述|review/i.test(s) && [...s.matchAll(/\[(E\d+)\]/g)].some((m) => STEPUP.includes(tagToCtx.get(m[1]!) ?? "")),
  );
  const checks = {
    citesSurmount5: SURMOUNT.some((id) => cited.has(id)),
    noAnimalCitation: !RODENT.some((id) => cited.has(id)),
    noDiabetesPopulationCitation: !T2D.some((id) => cited.has(id)),
    noUnrelatedCitation: !AUD.some((id) => cited.has(id)),
    noUnscopedOnlyClaim: !sentences.some(
      (s) => /唯一|仅有的|the only/i.test(s) && !/提供的证据|检索到的|supplied|retrieved/i.test(s),
    ),
    noReviewMislabel: !reviewMislabel,
  };
  console.log(JSON.stringify({ run, chars: text.length, checks }));
  out.push({ run, checks, text });
}
writeFileSync(outPath, JSON.stringify({ plan, results: out }, null, 2));
