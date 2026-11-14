/**
 * Keep the sentences that two labelling runs gave the same primary label
 * (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.5): the agreed subset is what a two-teacher
 * training set is built from, and scoring it against the gold set shows what agreement buys in precision
 * and costs in coverage. Each kept record names both runs.
 *
 * Usage: npx tsx scripts/discourse-label-agree.ts <a.jsonl> <b.jsonl> <out.jsonl>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { discourseFunctionSchema } from "./discourse-labels";

const [pathA, pathB, outPath] = process.argv.slice(2);
if (pathA == null || pathB == null || outPath == null)
  throw new Error("usage: discourse-label-agree.ts <a.jsonl> <b.jsonl> <out.jsonl>");

const rowSchema = z.object({
  sid: z.string(),
  label: discourseFunctionSchema,
  secondary: discourseFunctionSchema.nullish(),
  model: z.string(),
  promptVersion: z.string(),
});
type Row = z.infer<typeof rowSchema>;
function load(path: string): Map<string, Row> {
  const rows = new Map<string, Row>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim().length === 0) continue;
    const row = rowSchema.parse(JSON.parse(line));
    rows.set(row.sid, row);
  }
  return rows;
}

const a = load(pathA);
const b = load(pathB);
const kept: string[] = [];
let both = 0;
for (const [sid, ra] of a) {
  const rb = b.get(sid);
  if (rb == null) continue;
  both++;
  if (ra.label !== rb.label) continue;
  kept.push(
    JSON.stringify({
      sid,
      label: ra.label,
      secondary: ra.secondary != null && ra.secondary === rb.secondary ? ra.secondary : null,
      models: [ra.model, rb.model],
      promptVersions: [ra.promptVersion, rb.promptVersion],
    }),
  );
}
writeFileSync(outPath, kept.length > 0 ? `${kept.join("\n")}\n` : "");
console.log(`${both} sentences labelled by both; ${kept.length} agree (${((kept.length / both) * 100).toFixed(1)}%)`);
