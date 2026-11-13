/**
 * Score label files against the discourse gold set (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.5, §4.7).
 * Per candidate: coverage, accuracy, Cohen's kappa and macro-F1 against the gold labels, precision / recall for
 * every label with a Wilson 95% lower bound on precision, and its agreement with each of the two annotators
 * separately (the gold set has no human anchor, so a candidate close to one annotator's family is visible).
 * A sentence the candidate did not label counts as a miss for recall.
 *
 * Usage: npx tsx scripts/discourse-gold-score.ts <gold.jsonl> <dev|test|all> <name>=<labels.jsonl> [<name>=<labels.jsonl> …]
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { DISCOURSE_FUNCTIONS, discourseFunctionSchema, type DiscourseFunction } from "./discourse-labels";

const [goldPath, splitArg, ...specs] = process.argv.slice(2);
const split = z.enum(["dev", "test", "all"]).parse(splitArg);
if (goldPath == null || specs.length === 0)
  throw new Error("usage: discourse-gold-score.ts <gold.jsonl> <dev|test|all> <name>=<labels.jsonl> …");

const goldSchema = z.object({
  sid: z.string(),
  label: discourseFunctionSchema,
  split: z.enum(["dev", "test"]),
  annotatorA: discourseFunctionSchema,
  annotatorB: discourseFunctionSchema,
  source: z.string(),
  category: z.string().nullable(),
});
const gold = readFileSync(goldPath, "utf8")
  .split("\n")
  .filter((l) => l.trim().length > 0)
  .map((l) => goldSchema.parse(JSON.parse(l)))
  .filter((g) => split === "all" || g.split === split);
const ids = DISCOURSE_FUNCTIONS.map((f) => f.id);
/** The labels the acceptance line is about. */
const KEY: DiscourseFunction[] = ["GAP", "LIMITATION", "FUTURE", "OBJECTIVE"];

function wilsonLower(successes: number, n: number): number {
  if (n === 0) return Number.NaN;
  const z95 = 1.96;
  const p = successes / n;
  const centre = p + (z95 * z95) / (2 * n);
  const margin = z95 * Math.sqrt((p * (1 - p)) / n + (z95 * z95) / (4 * n * n));
  return (centre - margin) / (1 + (z95 * z95) / n);
}
function kappa(pairs: Array<[DiscourseFunction, DiscourseFunction]>): number {
  const n = pairs.length;
  const observed = pairs.filter(([x, y]) => x === y).length / n;
  const expected = ids.reduce(
    (sum, id) => sum + (pairs.filter(([x]) => x === id).length / n) * (pairs.filter(([, y]) => y === id).length / n),
    0,
  );
  return (observed - expected) / (1 - expected);
}
const fmt = (x: number): string => (Number.isNaN(x) ? "  — " : x.toFixed(2));

console.log(
  `gold: ${gold.length} sentences (${split}); positives: ${KEY.map((k) => `${k} ${gold.filter((g) => g.label === k).length}`).join(", ")}\n`,
);
const summary: string[] = [];
for (const spec of specs) {
  const cut = spec.indexOf("=");
  const name = spec.slice(0, cut);
  const labels = new Map<string, DiscourseFunction>();
  for (const line of readFileSync(spec.slice(cut + 1), "utf8").split("\n")) {
    if (line.trim().length === 0) continue;
    const row = z.object({ sid: z.string(), label: discourseFunctionSchema }).passthrough().parse(JSON.parse(line));
    labels.set(row.sid, row.label);
  }
  const covered = gold.filter((g) => labels.has(g.sid));
  const pairs = covered.map((g): [DiscourseFunction, DiscourseFunction] => [
    g.label,
    labels.get(g.sid) as DiscourseFunction,
  ]);
  const accuracy = gold.filter((g) => labels.get(g.sid) === g.label).length / gold.length;
  const perLabel = ids.map((id) => {
    const predicted = gold.filter((g) => labels.get(g.sid) === id);
    const actual = gold.filter((g) => g.label === id);
    const hit = predicted.filter((g) => g.label === id).length;
    const precision = predicted.length === 0 ? Number.NaN : hit / predicted.length;
    const recall = actual.length === 0 ? Number.NaN : hit / actual.length;
    const f1 = hit === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    return {
      id,
      predicted: predicted.length,
      actual: actual.length,
      hit,
      precision,
      recall,
      f1,
      lower: wilsonLower(hit, predicted.length),
    };
  });
  const macroF1 = perLabel.reduce((sum, r) => sum + r.f1, 0) / perLabel.length;
  const k = kappa(pairs);
  const agreeWith = (who: "annotatorA" | "annotatorB"): number =>
    covered.filter((g) => labels.get(g.sid) === g[who]).length / covered.length;
  const bySource = (source: string): number => {
    const rows = gold.filter((g) => g.source === source);
    return rows.filter((g) => labels.get(g.sid) === g.label).length / rows.length;
  };
  console.log(
    `== ${name}: labelled ${covered.length}/${gold.length}, accuracy ${fmt(accuracy)}, kappa ${fmt(k)}, macro-F1 ${fmt(macroF1)}; agrees with annotator A ${fmt(agreeWith("annotatorA"))}, B ${fmt(agreeWith("annotatorB"))}; accuracy html ${fmt(bySource("html_api"))}, pdf ${fmt(bySource("pdf_ocr"))}`,
  );
  console.log("   label           gold  pred   hit  precision (95% lower)  recall    F1");
  for (const r of perLabel)
    console.log(
      `   ${r.id.padEnd(15)} ${String(r.actual).padStart(4)}  ${String(r.predicted).padStart(4)}  ${String(r.hit).padStart(4)}  ${fmt(r.precision)} (${fmt(r.lower)})          ${fmt(r.recall)}  ${fmt(r.f1)}`,
    );
  const key = (id: DiscourseFunction): string => {
    const r = perLabel.find((x) => x.id === id);
    return r == null ? "" : `${fmt(r.precision)}/${fmt(r.recall)}`;
  };
  summary.push(
    `${name.padEnd(26)} ${String(covered.length).padStart(5)}  ${fmt(k)}   ${fmt(macroF1)}    ${key("GAP")}    ${key("LIMITATION")}    ${key("FUTURE")}    ${key("OBJECTIVE")}`,
  );
}
console.log(`\nsummary (${split}; precision/recall)`);
console.log("candidate                  cover  kappa  macroF1  GAP          LIMITATION   FUTURE       OBJECTIVE");
for (const line of summary) console.log(line);
