/**
 * Write the training and evaluation examples for the discourse student model
 * (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.6): one line per sentence with its section heading and
 * its neighbouring sentences, which is all the model is given. Both teachers' labels are kept side by side so that
 * the training script can build the agreed-only, single-teacher and soft-label variants from one file.
 *
 * Usage: npx tsx scripts/discourse-export.ts <corpus.json[,more]> <teacherA.jsonl[,more]> <teacherB.jsonl[,more]> <gold-passages.json> <gold.jsonl> <out dir>
 * Several corpora and label files may be given, comma-separated; each training line names the corpus batch it came from.
 * Writes train.jsonl, dev.jsonl, test.jsonl and labels.json (the label order the model uses) into <out dir>.
 * --keep-unlabelled also writes the sentences no teacher labelled (a and b null), for running the model on a corpus.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { splitSentencesWithOffsets } from "@/Services/Discourse/DiscourseSentenceSplitter";
import { DISCOURSE_FUNCTIONS, discourseFunctionSchema } from "./discourse-labels";

const keepUnlabelled = process.argv.includes("--keep-unlabelled");
const [corpusPath, pathA, pathB, goldPassagesPath, goldPath, outDir] = process.argv
  .slice(2)
  .filter((a) => a !== "--keep-unlabelled");
if (
  corpusPath == null ||
  pathA == null ||
  pathB == null ||
  goldPassagesPath == null ||
  goldPath == null ||
  outDir == null
)
  throw new Error(
    "usage: discourse-export.ts <corpus.json[,more]> <teacherA.jsonl[,more]> <teacherB.jsonl[,more]> <gold-passages.json> <gold.jsonl> <out dir>",
  );

const passageSchema = z.object({
  pid: z.string(),
  paper: z.string().optional(),
  workId: z.string().optional(),
  origin: z.string().optional(),
  source: z.string(),
  headingPath: z.array(z.string()),
  before: z.string().nullable(),
  after: z.string().nullable(),
  sentences: z.array(z.object({ sid: z.string(), text: z.string() })),
});
type Passage = z.infer<typeof passageSchema>;
const loadManifest = (path: string): { batch: string; passages: Passage[] } =>
  z
    .object({ batch: z.string().default(""), passages: z.array(passageSchema) })
    .parse(JSON.parse(readFileSync(path, "utf8")));

const labelSchema = z.object({ sid: z.string(), label: discourseFunctionSchema }).passthrough();
function loadLabels(paths: string): Map<string, z.infer<typeof labelSchema>["label"]> {
  const out = new Map<string, z.infer<typeof labelSchema>["label"]>();
  for (const path of paths.split(",")) {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (line.trim().length === 0) continue;
      const row = labelSchema.parse(JSON.parse(line));
      out.set(row.sid, row.label);
    }
  }
  return out;
}

const sentencesOf = (text: string): string[] =>
  splitSentencesWithOffsets(text)
    .map((s) => s.text.trim())
    .filter((s) => s.length > 0);
/** The neighbouring passage is stored as a cut of its text, so its outer sentence may be a fragment; the inner one is whole. */
const lastSentence = (before: string | null): string => (before == null ? "" : (sentencesOf(before).at(-1) ?? ""));
const firstSentence = (after: string | null): string => (after == null ? "" : (sentencesOf(after)[0] ?? ""));

interface Context {
  id: string;
  heading: string;
  prev: string;
  text: string;
  next: string;
}
function contexts(passage: Passage): Context[] {
  return passage.sentences.map((sentence, i) => ({
    id: sentence.sid,
    heading: passage.headingPath.join(" > "),
    prev: passage.sentences[i - 1]?.text ?? lastSentence(passage.before),
    text: sentence.text,
    next: passage.sentences[i + 1]?.text ?? firstSentence(passage.after),
  }));
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "labels.json"), JSON.stringify(DISCOURSE_FUNCTIONS.map((f) => f.id)));

const teacherA = loadLabels(pathA);
const teacherB = loadLabels(pathB);
const train: string[] = [];
let agreed = 0;
let onlyOne = 0;
let none = 0;
for (const manifest of corpusPath.split(",").map(loadManifest)) {
  for (const passage of manifest.passages) {
    for (const context of contexts(passage)) {
      const a = teacherA.get(context.id) ?? null;
      const b = teacherB.get(context.id) ?? null;
      if (a == null && b == null) {
        none++;
        if (!keepUnlabelled) continue;
      }
      if (a != null && b != null && a === b) agreed++;
      if (a == null || b == null) onlyOne++;
      train.push(
        JSON.stringify({
          ...context,
          paper: passage.paper ?? "",
          origin: passage.origin ?? "",
          source: passage.source,
          batch: manifest.batch,
          a,
          b,
        }),
      );
    }
  }
}
writeFileSync(join(outDir, "train.jsonl"), `${train.join("\n")}\n`);
console.log(
  `train: ${train.length} sentences; both teachers agree on ${agreed}, one teacher only on ${onlyOne - none}; ${none} had no label and are ${keepUnlabelled ? "kept" : "left out"}`,
);

const goldSchema = z.object({
  sid: z.string(),
  label: discourseFunctionSchema,
  secondary: discourseFunctionSchema.nullable(),
  split: z.enum(["dev", "test"]),
  category: z.string().nullable(),
});
const gold = new Map(
  readFileSync(goldPath, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => goldSchema.parse(JSON.parse(l)))
    .map((g) => [g.sid, g] as const),
);
const evaluation = { dev: [] as string[], test: [] as string[] };
for (const passage of loadManifest(goldPassagesPath).passages) {
  for (const context of contexts(passage)) {
    const row = gold.get(context.id);
    if (row == null) throw new Error(`${context.id} has no gold label`);
    evaluation[row.split].push(
      JSON.stringify({
        ...context,
        paper: passage.workId ?? "",
        source: passage.source,
        category: row.category,
        label: row.label,
        secondary: row.secondary,
      }),
    );
  }
}
writeFileSync(join(outDir, "dev.jsonl"), `${evaluation.dev.join("\n")}\n`);
writeFileSync(join(outDir, "test.jsonl"), `${evaluation.test.join("\n")}\n`);
console.log(`dev: ${evaluation.dev.length} sentences; test: ${evaluation.test.length} sentences`);
