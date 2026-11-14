/**
 * Build the final gold labels of a discourse gold batch (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.4):
 * where the two annotators agree their label stands, where they differ the adjudicated label stands, and the
 * papers are split in half into a development set and a locked test set.
 *
 * Usage: npx tsx scripts/discourse-gold-build.ts <manifest.json> <annotatorA.jsonl> <annotatorB.jsonl> <adjudicated.jsonl[,more]> <out.jsonl>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { discourseFunctionSchema, type DiscourseFunction } from "./discourse-labels";

const [manifestPath, pathA, pathB, adjudicatedPaths, outPath] = process.argv.slice(2);
if (manifestPath == null || pathA == null || pathB == null || adjudicatedPaths == null || outPath == null)
  throw new Error(
    "usage: discourse-gold-build.ts <manifest.json> <a.jsonl> <b.jsonl> <adjudicated.jsonl[,more]> <out.jsonl>",
  );

const SPLIT_SEED = 20261114;
const manifest = z
  .object({
    passages: z.array(
      z.object({
        pid: z.string(),
        workId: z.string(),
        stratum: z.string(),
        source: z.string(),
        category: z.string().nullable(),
        sentences: z.array(z.object({ sid: z.string() })),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(manifestPath, "utf8")));
const lineSchema = z
  .object({ sid: z.string(), label: discourseFunctionSchema, secondary: discourseFunctionSchema.nullish() })
  .passthrough();
type Line = z.infer<typeof lineSchema>;

function load(paths: string): Map<string, Line> {
  const out = new Map<string, Line>();
  for (const file of paths.split(",")) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (line.trim().length === 0) continue;
      const row = lineSchema.parse(JSON.parse(line));
      out.set(row.sid, row);
    }
  }
  return out;
}
const a = load(pathA);
const b = load(pathB);
const adjudicated = load(adjudicatedPaths);

/** A stable half of the papers, independent of the order they were sampled in. */
function hash(text: string): number {
  let h = SPLIT_SEED;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}
const works = [...new Set(manifest.passages.map((p) => p.workId))].sort((x, y) => hash(x) - hash(y));
const testWorks = new Set(works.slice(0, Math.floor(works.length / 2)));

const lines: string[] = [];
const counts = new Map<string, number>();
let agreed = 0;
let decided = 0;
for (const passage of manifest.passages) {
  const split = testWorks.has(passage.workId) ? "test" : "dev";
  for (const { sid } of passage.sentences) {
    const la = a.get(sid);
    const lb = b.get(sid);
    if (la == null || lb == null) throw new Error(`${sid} is missing an annotator's label`);
    let label: DiscourseFunction;
    let secondary: DiscourseFunction | null;
    let basis: "agreed" | "adjudicated";
    if (la.label === lb.label) {
      label = la.label;
      secondary = la.secondary ?? lb.secondary ?? null;
      basis = "agreed";
      agreed++;
    } else {
      const ruling = adjudicated.get(sid);
      if (ruling == null) throw new Error(`${sid}: the annotators differ and there is no adjudication`);
      label = ruling.label;
      secondary = ruling.secondary ?? null;
      basis = "adjudicated";
      decided++;
    }
    if (secondary === label) secondary = null;
    lines.push(
      JSON.stringify({
        sid,
        label,
        secondary,
        basis,
        split,
        annotatorA: la.label,
        annotatorB: lb.label,
        stratum: passage.stratum,
        source: passage.source,
        category: passage.category,
      }),
    );
    counts.set(`${split} ${label}`, (counts.get(`${split} ${label}`) ?? 0) + 1);
  }
}
writeFileSync(outPath, `${lines.join("\n")}\n`);
console.log(
  `${lines.length} sentences: ${agreed} agreed, ${decided} adjudicated; ${works.length - testWorks.size} dev papers, ${testWorks.size} test papers`,
);
for (const key of [...counts.keys()].sort()) console.log(`  ${key.padEnd(22)} ${counts.get(key)}`);
