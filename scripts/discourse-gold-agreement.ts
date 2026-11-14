/**
 * Compare two annotators' labels on the discourse gold set (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.4):
 * overall agreement and Cohen's kappa, per-label positive agreement, the confusion pairs, and a sheet of the
 * sentences they disagree on, with their passage, for adjudication.
 *
 * Usage: npx tsx scripts/discourse-gold-agreement.ts <manifest.json> <nameA>=<a.jsonl[,more.jsonl]> <nameB>=<b.jsonl[,…]> [disagreements.txt]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { DISCOURSE_FUNCTIONS, discourseFunctionSchema, type DiscourseFunction } from "./discourse-labels";

const [manifestPath, specA, specB, sheetPath] = process.argv.slice(2);
if (manifestPath == null || specA == null || specB == null)
  throw new Error(
    "usage: discourse-gold-agreement.ts <manifest.json> <nameA>=<files> <nameB>=<files> [disagreements.txt]",
  );

const manifest = z
  .object({
    passages: z.array(
      z.object({
        pid: z.string(),
        title: z.string(),
        headingPath: z.array(z.string()),
        stratum: z.string(),
        sentences: z.array(z.object({ sid: z.string(), text: z.string() })),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(manifestPath, "utf8")));
const lineSchema = z.object({ sid: z.string(), label: discourseFunctionSchema }).passthrough();

function loadAnnotator(spec: string): { name: string; labels: Map<string, DiscourseFunction> } {
  const cut = spec.indexOf("=");
  if (cut < 0) throw new Error(`expected name=files, got ${spec}`);
  const labels = new Map<string, DiscourseFunction>();
  for (const file of spec.slice(cut + 1).split(",")) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (line.trim().length === 0) continue;
      const row = lineSchema.parse(JSON.parse(line));
      labels.set(row.sid, row.label);
    }
  }
  return { name: spec.slice(0, cut), labels };
}

const a = loadAnnotator(specA);
const b = loadAnnotator(specB);
const allSids = manifest.passages.flatMap((p) => p.sentences.map((s) => s.sid));
const shared = allSids.filter((sid) => a.labels.has(sid) && b.labels.has(sid));
console.log(
  `${allSids.length} sentences in the manifest; ${a.name} labelled ${a.labels.size}, ${b.name} labelled ${b.labels.size}, both ${shared.length}`,
);

const ids = DISCOURSE_FUNCTIONS.map((f) => f.id);
const countA = new Map<DiscourseFunction, number>(ids.map((id) => [id, 0]));
const countB = new Map<DiscourseFunction, number>(ids.map((id) => [id, 0]));
const both = new Map<DiscourseFunction, number>(ids.map((id) => [id, 0]));
const pairs = new Map<string, number>();
let agree = 0;
for (const sid of shared) {
  const la = a.labels.get(sid) as DiscourseFunction;
  const lb = b.labels.get(sid) as DiscourseFunction;
  countA.set(la, (countA.get(la) ?? 0) + 1);
  countB.set(lb, (countB.get(lb) ?? 0) + 1);
  if (la === lb) {
    agree++;
    both.set(la, (both.get(la) ?? 0) + 1);
  } else {
    const key = `${la} / ${lb}`;
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
}
const n = shared.length;
const observed = agree / n;
const expected = ids.reduce((sum, id) => sum + ((countA.get(id) ?? 0) / n) * ((countB.get(id) ?? 0) / n), 0);
console.log(
  `agreement ${(observed * 100).toFixed(1)}%, Cohen's kappa ${((observed - expected) / (1 - expected)).toFixed(3)}`,
);
console.log(`\nlabel            ${a.name.padStart(8)} ${b.name.padStart(8)}     both  positive agreement`);
for (const id of ids) {
  const na = countA.get(id) ?? 0;
  const nb = countB.get(id) ?? 0;
  const nboth = both.get(id) ?? 0;
  const positive = na + nb === 0 ? Number.NaN : (2 * nboth) / (na + nb);
  console.log(
    `${id.padEnd(16)} ${String(na).padStart(8)} ${String(nb).padStart(8)} ${String(nboth).padStart(8)}  ${positive.toFixed(2)}`,
  );
}
console.log(`\ndisagreements (${a.name} / ${b.name}):`);
for (const [key, count] of [...pairs.entries()].sort((x, y) => y[1] - x[1]).slice(0, 20))
  console.log(`  ${String(count).padStart(4)}  ${key}`);

if (sheetPath != null) {
  const lines: string[] = [];
  let listed = 0;
  for (const passage of manifest.passages) {
    const differing = passage.sentences.filter(
      (s) => a.labels.has(s.sid) && b.labels.has(s.sid) && a.labels.get(s.sid) !== b.labels.get(s.sid),
    );
    if (differing.length === 0) continue;
    lines.push(
      `\n### ${passage.pid} | ${passage.title} | section: ${passage.headingPath.join(" > ") || "(none given)"}`,
    );
    for (const sentence of passage.sentences) {
      const la = a.labels.get(sentence.sid);
      const lb = b.labels.get(sentence.sid);
      const mark = la != null && lb != null && la !== lb ? `  <<< ${a.name}: ${la} | ${b.name}: ${lb}` : "";
      lines.push(`${sentence.sid}  ${sentence.text}${mark}`);
    }
    listed += differing.length;
  }
  writeFileSync(sheetPath, `${lines.join("\n")}\n`);
  console.log(`\nwrote ${listed} disagreements with their passages to ${sheetPath}`);
}
