/**
 * Check a delivered discourse model directory with the code the labelling thread runs
 * (docs/plans/2026-11-14-discourse-label-usage.md §4.7 E4): the manifest meets the contract, and every row
 * of tokenizer-fixture.jsonl assembles to the same input_ids and token_type_ids. With --infer N, also
 * labels the first N fixture rows and reports throughput; --out writes those labels as JSON.
 *
 *   npx tsx scripts/discourse-check-model.ts [dir] [--infer 2000] [--threads 4] [--out labels.json]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  labelSentences,
  loadDiscourseEncoder,
  loadDiscourseModel,
  modelInputOf,
} from "@/Providers/Discourse/DiscourseInference";
import { discourseModelDir, readDiscourseModel } from "@/Providers/Discourse/DiscourseModel";
import { DISCOURSE_FUNCTIONS } from "@/Types/Discourse";

const fixtureRowSchema = z.object({
  text: z.string(),
  heading: z.string(),
  prev: z.string(),
  next: z.string(),
  input_ids: z.array(z.number().int()),
  token_type_ids: z.array(z.number().int()),
});

const sameList = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { infer: { type: "string" }, threads: { type: "string" }, out: { type: "string" } },
});
const dir = positionals[0] ?? discourseModelDir();
const model = readDiscourseModel(dir);
if (model == null) {
  console.error(`${dir}: the manifest or files do not meet the contract (see the log line above)`);
  process.exit(1);
}

// A delivered directory carries its fixture; the installed model's is kept in the repository (not downloaded).
const deliveredFixture = join(dir, "tokenizer-fixture.jsonl");
const fixture = existsSync(deliveredFixture)
  ? deliveredFixture
  : join(import.meta.dirname, "fixtures", "discourse-tokenizer-fixture.jsonl");
const rows = readFileSync(fixture, "utf8")
  .split("\n")
  .filter((line) => line.trim().length > 0)
  .map((line) => fixtureRowSchema.parse(JSON.parse(line)));
const encoder = loadDiscourseEncoder(dir, model.manifest);
const mismatches = rows.flatMap((row, i) => {
  const input = modelInputOf(encoder, row);
  return sameList(input.inputIds, row.input_ids) && sameList(input.tokenTypeIds, row.token_type_ids) ? [] : [i];
});
console.log(
  `model ${model.manifest.version}: fixture rows ${rows.length}, input mismatches ${mismatches.length}` +
    (mismatches.length > 0 ? ` (first rows ${mismatches.slice(0, 10).join(", ")})` : ""),
);

if (values.infer != null) {
  const sample = rows.slice(0, Number(values.infer));
  const loaded = await loadDiscourseModel(dir, model.manifest, Number(values.threads ?? 4));
  const started = performance.now();
  const result = await labelSentences(loaded, sample);
  const seconds = (performance.now() - started) / 1000;
  const counts = new Map<string, number>();
  for (const id of result.labelIds) {
    const label = DISCOURSE_FUNCTIONS[id] ?? String(id);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  console.log(
    `labelled ${sample.length} sentences in ${seconds.toFixed(1)} s (${(sample.length / seconds).toFixed(1)}/s)`,
  );
  console.log(Object.fromEntries([...counts].sort((a, b) => b[1] - a[1])));
  if (values.out != null) writeFileSync(values.out, JSON.stringify(result));
}

process.exit(mismatches.length === 0 ? 0 : 1);
