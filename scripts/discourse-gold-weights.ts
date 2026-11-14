/**
 * Weights that undo the gold set's oversampling (docs/plans/2026-11-14-discourse-classifier-retrain.md §8.7). The
 * sampler drew passages per stratum, social-science works to a quota, so rare functions are far more common in the
 * gold set than in the library and precision measured on it overstates what a reader sees. Each gold passage gets
 * (library passages in its cell) / (gold passages in its cell), a cell being a stratum and whether the work is
 * social science; scored with these weights, the gold set estimates the library's passages as the sampler could
 * draw them (1–25 sentences). Only reads the library.
 *
 * Usage: npx tsx scripts/discourse-gold-weights.ts <data dir> <gold-passages.json> <out.json>
 * Writes {cells: [...], weights: {pid: weight}}.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { splitSentencesWithOffsets } from "@/Services/Discourse/DiscourseSentenceSplitter";
import { MAX_SENTENCES, SOCIAL_CATEGORIES, assignStrata, loadLibraryPassages } from "./discourse-passages";

const [dataDir, goldPassagesPath, outPath] = process.argv.slice(2);
if (dataDir == null || goldPassagesPath == null || outPath == null)
  throw new Error("usage: discourse-gold-weights.ts <data dir> <gold-passages.json> <out.json>");

const isSocial = (category: string | null): boolean => category != null && SOCIAL_CATEGORIES.has(category);
const cellOf = (stratum: string, category: string | null): string =>
  `${stratum}/${isSocial(category) ? "social" : "other"}`;

const population = new Map<string, number>();
for (const [stratum, passages] of assignStrata(loadLibraryPassages(dataDir))) {
  for (const passage of passages) {
    const sentences = splitSentencesWithOffsets(passage.body).filter((s) => s.text.trim().length > 0).length;
    if (sentences === 0 || sentences > MAX_SENTENCES) continue;
    const cell = cellOf(stratum, passage.category);
    population.set(cell, (population.get(cell) ?? 0) + 1);
  }
}

const gold = z
  .object({ passages: z.array(z.object({ pid: z.string(), stratum: z.string(), category: z.string().nullable() })) })
  .parse(JSON.parse(readFileSync(goldPassagesPath, "utf8"))).passages;
const sampled = new Map<string, number>();
for (const p of gold) sampled.set(cellOf(p.stratum, p.category), (sampled.get(cellOf(p.stratum, p.category)) ?? 0) + 1);

const cells = [...sampled.entries()].map(([cell, n]) => {
  const size = population.get(cell) ?? 0;
  if (size === 0) throw new Error(`gold cell ${cell} has no library passages left`);
  return { cell, library: size, gold: n, weight: size / n };
});
const weightOf = new Map(cells.map((c) => [c.cell, c.weight]));
const weights = Object.fromEntries(gold.map((p) => [p.pid, weightOf.get(cellOf(p.stratum, p.category)) ?? 0]));
const uncovered = [...population.entries()].filter(([cell]) => !sampled.has(cell));
writeFileSync(outPath, JSON.stringify({ cells, uncovered, weights }, null, 1));
for (const c of cells.sort((a, b) => b.library - a.library))
  console.log(
    `${c.cell.padEnd(26)} library ${String(c.library).padStart(6)}  gold ${String(c.gold).padStart(3)}  weight ${c.weight.toFixed(1)}`,
  );
if (uncovered.length > 0) console.log(`library cells with no gold passage: ${JSON.stringify(uncovered)}`);
