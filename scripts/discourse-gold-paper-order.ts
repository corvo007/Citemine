/**
 * For acceptance test a (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.7 item 3): which gold papers put a
 * methods section after a discussion section. A model that leans on where a sentence sits in the paper would score
 * worse on them. Read from the library in reading order; nothing is written to the library.
 *
 * Usage: npx tsx scripts/discourse-gold-paper-order.ts <data dir> <gold-passages.json> <out.json>
 * Writes {workId: {methodsAfterDiscussion, kinds}} for every gold paper.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { loadLibraryPassages } from "./discourse-passages";

const [dataDir, goldPassagesPath, outPath] = process.argv.slice(2);
if (dataDir == null || goldPassagesPath == null || outPath == null)
  throw new Error("usage: discourse-gold-paper-order.ts <data dir> <gold-passages.json> <out.json>");

const papers = new Set(
  z
    .object({ passages: z.array(z.object({ workId: z.string() }).passthrough()) })
    .parse(JSON.parse(readFileSync(goldPassagesPath, "utf8")))
    .passages.map((p) => p.workId),
);
const library = loadLibraryPassages(dataDir);
const out: Record<string, { methodsAfterDiscussion: boolean; kinds: string[] }> = {};
let missing = 0;
for (const workId of papers) {
  const passages = library.get(workId);
  if (passages == null) {
    missing++;
    continue;
  }
  // The order of section kinds as they first appear, consecutive repeats collapsed.
  const kinds: string[] = [];
  for (const passage of passages)
    if (passage.kind !== "unknown" && kinds.at(-1) !== passage.kind) kinds.push(passage.kind);
  const firstDiscussion = kinds.indexOf("disc");
  out[workId] = {
    methodsAfterDiscussion: firstDiscussion >= 0 && kinds.slice(firstDiscussion + 1).includes("methods"),
    kinds,
  };
}
if (missing > 0) throw new Error(`${missing} gold papers are no longer in the library`);
writeFileSync(outPath, JSON.stringify(out, null, 1));
const flagged = Object.values(out).filter((p) => p.methodsAfterDiscussion).length;
console.log(`${Object.keys(out).length} gold papers; ${flagged} put a methods section after a discussion section`);
