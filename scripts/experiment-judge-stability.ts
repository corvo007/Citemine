/**
 * Experiment (2026-11-08): how much do the judge's direct counts move on one fixed band? Re-judges a
 * finished quick search's first 30 passages several times per variant (no DB writes) and prints the
 * direct / partial / none counts, to separate sampling noise from the inputs that differ between runs
 * (the planner's question analysis, the aspects).
 *
 * Usage: npx tsx scripts/experiment-judge-stability.ts <queryId> <repeats> <variants.json>
 *   variants.json: [{"name": "...", "analysis": {...} | null, "aspects": [...] | null}] (null aspects = the run's own)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { initLogger } from "@/Lib/Logger";
import { questionNamingCitedPapers } from "@/Lib/PaperMentions";
import { getSettings } from "@/Services/Settings";
import { resolvePaperMentions } from "@/Services/Library/PaperMentions";
import { CANDIDATE_BAND, explainWithRecheck } from "@/Services/Query/EvidenceRationale";
import { getQueryWithContexts, listPassagesToExplain } from "@/Services/Query/QueryRepository";
import { questionAnalysisSchema } from "@/Types/Query";

await initLogger({ mode: "cli", level: "error" });
const [queryId, repeatsArg, variantsPath] = process.argv.slice(2);
if (queryId == null || repeatsArg == null || variantsPath == null) throw new Error("usage: <queryId> <repeats> <variants.json>");
const query = getQueryWithContexts(queryId);
if (query == null) throw new Error(`Query not found: ${queryId}`);
const cited = resolvePaperMentions(query.mentions, "skip");
const question = cited.length > 0 ? questionNamingCitedPapers(query.question, cited) : query.question;
const passages = listPassagesToExplain(queryId, CANDIDATE_BAND);
const judge = getSettings().llm.judge;
if (judge == null) throw new Error("No judge model configured");
// JUDGE_TEMPERATURE overrides the entry's temperature, to see how much of the spread is sampling.
const temperature = process.env["JUDGE_TEMPERATURE"];
const config = temperature != null ? { ...judge, temperature: Number(temperature) } : judge;
console.log(`judge: ${config.model}, temperature ${config.temperature ?? "service default"}`);
const variantSchema = z.object({
  name: z.string(),
  analysis: questionAnalysisSchema.nullable(),
  aspects: z.array(z.string()).nullable(),
});
const variants = z
  .array(variantSchema)
  .parse(JSON.parse(readFileSync(variantsPath, "utf8")))
  .map((v) => ({ name: v.name, analysis: v.analysis ?? undefined, aspects: v.aspects ?? query.aspects ?? [] }));
console.log(`question: ${question}\npassages: ${passages.length}`);
for (const variant of variants) {
  const counts: string[] = [];
  const perPassage = new Map<string, string[]>();
  let unexplained = 0;
  for (let r = 0; r < Number(repeatsArg); r++) {
    const batches = Array.from({ length: Math.ceil(passages.length / 5) }, (_, i) => passages.slice(i * 5, i * 5 + 5));
    const items = (
      await Promise.all(
        batches.map((batch) =>
          explainWithRecheck(question, variant.analysis, variant.aspects, batch, config, undefined, () => undefined, cited),
        ),
      )
    ).flat();
    const tally = { direct: 0, partial: 0, none: 0 };
    unexplained += items.filter((item) => item.rationale.relevance !== "none" && item.rationale.explanation == null).length;
    for (const item of items) {
      tally[item.rationale.relevance]++;
      perPassage.set(item.contextId, [...(perPassage.get(item.contextId) ?? []), item.rationale.relevance[0] ?? "?"]);
    }
    counts.push(`${tally.direct}/${tally.partial}/${tally.none}`);
  }
  const flips = [...perPassage.values()].filter((calls) => new Set(calls).size > 1).length;
  const out = process.env["JUDGE_OUT"];
  if (out != null) writeFileSync(`${out}.${variant.name.replace(/\W+/gu, "_")}.json`, JSON.stringify(Object.fromEntries(perPassage)));
  console.log(`${variant.name}: d/p/n per repeat ${counts.join("  ")} | passages whose call changed: ${flips} | direct/partial without explanation: ${unexplained}`);
}
