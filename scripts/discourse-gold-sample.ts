/**
 * Freeze the gold set for the discourse classifier (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.4):
 * a stratified sample of library passages, split into sentences with the production splitter.
 *
 * Only reads the library. Writes ${DATA_DIR}/labels/discourse-<batch>.json (the manifest) and
 * discourse-<batch>.sheet-<n>.txt (annotation sheets: numbered sentences with their passage as context,
 * no stratum or source shown). An existing manifest is never overwritten.
 *
 * Usage: CITEMINE_DATA_DIR=<library data dir> npx tsx scripts/discourse-gold-sample.ts [--batch gold-d1]
 *          [--sizes limfut_headed=80,disc_tail=40] [--exclude gold-d1] [--pid-prefix Q]
 * --sizes replaces the stratum sizes (strata not named are not sampled); --exclude leaves out the papers of an
 * earlier batch, so that an extension batch adds new papers only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { resolveDataDir } from "@/Lib/Paths";
import { splitSentencesWithOffsets } from "@/Services/Discourse/DiscourseSentenceSplitter";
import { renderGuide } from "./discourse-labels";
import {
  SOCIAL_CATEGORIES,
  loadLibraryPassages,
  mulberry32,
  shuffle,
  type LibraryPassage as Passage,
} from "./discourse-passages";

const args = process.argv.slice(2);
const batchArg = args.indexOf("--batch");
const batch = batchArg >= 0 ? (args[batchArg + 1] ?? "gold-d1") : "gold-d1";
const sizesArg = args.indexOf("--sizes");
const excludeArg = args.indexOf("--exclude");
const prefixArg = args.indexOf("--pid-prefix");
/** Passage ids must not repeat across batches that are later scored together. */
const PID_PREFIX = prefixArg >= 0 ? (args[prefixArg + 1] ?? "P") : "P";
const dataDir = resolveDataDir();
const labelsDir = join(dataDir, "labels");
const manifestPath = join(labelsDir, `discourse-${batch}.json`);

const SEED = 20261114;
/**
 * Passages per stratum. Rare functions sit at the end of introductions and discussions, so those are oversampled.
 * A section comes only from a passage's own heading; PDF passages without one (most of them) are sampled as pdf_unknown.
 */
const STRATA = [
  { name: "intro_last", size: 40 },
  { name: "intro_other", size: 20 },
  { name: "disc_tail", size: 40 },
  { name: "limfut_headed", size: 15 },
  { name: "disc_other", size: 10 },
  { name: "methods", size: 10 },
  { name: "results", size: 12 },
  { name: "abstract", size: 10 },
  { name: "pdf_unknown", size: 60 },
  { name: "back", size: 10 },
] as const;
type Stratum = (typeof STRATA)[number]["name"];
const SOCIAL_SHARE = 0.3;
const MAX_SENTENCES = 25;
const MAX_PASSAGES_PER_WORK = 3;
const SHEET_SENTENCES = 280;

const LIMFUT_HEADING = /\b(limitations?|future|outlook|perspectives?)\b/i;

function kindOfHeading(path: string[]): Kind {
  for (const segment of path) {
    const text = segment.replace(/^(?:\d+(?:\.\d+)*|[IVX]+)[.)]?\s+/u, "");
    for (const [kind, pattern] of KIND_PATTERNS) if (pattern.test(text)) return kind;
  }
  return "unknown";
}

const passageSchema = z.object({
  pid: z.string(),
  viewId: z.string(),
  workId: z.string(),
  stratum: z.enum(STRATA.map((s) => s.name) as [Stratum, ...Stratum[]]),
  source: z.string(),
  paperType: z.string().nullable(),
  category: z.string().nullable(),
  journal: z.string().nullable(),
  title: z.string(),
  headingPath: z.array(z.string()),
  kind: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  sentences: z.array(z.object({ sid: z.string(), text: z.string(), charStart: z.number(), charEnd: z.number() })),
});
const manifestSchema = z.object({
  batch: z.string(),
  createdAt: z.string(),
  seed: z.number(),
  passages: z.array(passageSchema),
});

function assignStrata(byWork: Map<string, Passage[]>): Map<Stratum, Passage[]> {
  const pools = new Map<Stratum, Passage[]>(STRATA.map((s) => [s.name, []]));
  const add = (name: Stratum, passage: Passage): void => {
    pools.get(name)?.push(passage);
  };
  for (const list of byWork.values()) {
    const intro = list.filter((p) => p.kind === "intro");
    const disc = list.filter((p) => p.kind === "disc");
    const introLast = intro.at(-1);
    const discTail = new Set(disc.slice(-2));
    for (const passage of list) {
      if (passage.headingPath.some((h) => LIMFUT_HEADING.test(h))) add("limfut_headed", passage);
      else if (passage === introLast) add("intro_last", passage);
      else if (passage.kind === "intro") add("intro_other", passage);
      else if (discTail.has(passage)) add("disc_tail", passage);
      else if (passage.kind === "disc") add("disc_other", passage);
      else if (passage.kind === "methods") add("methods", passage);
      else if (passage.kind === "results") add("results", passage);
      else if (passage.kind === "abstract") add("abstract", passage);
      else if (passage.kind === "back") add("back", passage);
      else if (passage.source === "pdf_ocr") add("pdf_unknown", passage);
    }
  }
  return pools;
}

const sizeOverrides: Map<string, number> | null =
  sizesArg < 0
    ? null
    : new Map(
        (args[sizesArg + 1] ?? "").split(",").map((pair): [string, number] => {
          const [name, value] = pair.split("=");
          return [name ?? "", Number(value)];
        }),
      );

function excludedWorks(): Set<string> {
  if (excludeArg < 0) return new Set();
  const earlier = join(labelsDir, `discourse-${args[excludeArg + 1] ?? ""}.json`);
  const parsed = z
    .object({ passages: z.array(z.object({ workId: z.string() })) })
    .parse(JSON.parse(readFileSync(earlier, "utf8")));
  return new Set(parsed.passages.map((p) => p.workId));
}

function buildManifest(): z.infer<typeof manifestSchema> {
  const random = mulberry32(SEED);
  const byWork = loadLibraryPassages(dataDir);
  for (const workId of excludedWorks()) byWork.delete(workId);
  const pools = assignStrata(byWork);
  const perWork = new Map<string, number>();
  const picked: Array<z.infer<typeof passageSchema>> = [];
  const neighbour = (passage: Passage, offset: number): string | null => {
    const list = byWork.get(passage.workId) ?? [];
    const hit = list[list.indexOf(passage) + offset];
    if (hit == null) return null;
    return offset < 0 ? hit.body.slice(-600) : hit.body.slice(0, 400);
  };
  for (const { name, size: defaultSize } of STRATA) {
    const size = sizeOverrides == null ? defaultSize : (sizeOverrides.get(name) ?? 0);
    if (size === 0) continue;
    const pool = shuffle(pools.get(name) ?? [], random);
    const social = pool.filter((p) => p.category != null && SOCIAL_CATEGORIES.has(p.category));
    const rest = pool.filter((p) => !social.includes(p));
    const socialQuota = Math.min(social.length, Math.round(size * SOCIAL_SHARE));
    let taken = 0;
    const take = (candidates: Passage[], limit: number): void => {
      for (const passage of candidates) {
        if (taken >= limit) return;
        const used = perWork.get(passage.workId) ?? 0;
        if (used >= MAX_PASSAGES_PER_WORK || picked.some((p) => p.workId === passage.workId && p.stratum === name))
          continue;
        const sentences = splitSentencesWithOffsets(passage.body).filter((s) => s.text.trim().length > 0);
        if (sentences.length === 0 || sentences.length > MAX_SENTENCES) continue;
        perWork.set(passage.workId, used + 1);
        taken++;
        const pid = `${PID_PREFIX}${String(picked.length + 1).padStart(3, "0")}`;
        picked.push({
          pid,
          viewId: passage.viewId,
          workId: passage.workId,
          stratum: name,
          source: passage.source,
          paperType: passage.paperType,
          category: passage.category,
          journal: passage.journal,
          title: passage.title,
          headingPath: passage.headingPath,
          kind: passage.kind,
          before: neighbour(passage, -1),
          after: neighbour(passage, 1),
          sentences: sentences.map((s, i) => ({
            sid: `${pid}.${String(i + 1).padStart(2, "0")}`,
            text: s.text.trim(),
            charStart: s.charStart,
            charEnd: s.charEnd,
          })),
        });
      }
    };
    take(social, socialQuota);
    take(rest, size);
    take(social, size);
    console.log(`${name}: ${taken} of ${pool.length} (${social.length} from social-science works in the pool)`);
  }
  // Mixed order, renumbered, so that neither the stratum nor its share shows while labelling.
  const mixed = shuffle(picked, random).map((p, i) => {
    const pid = `${PID_PREFIX}${String(i + 1).padStart(3, "0")}`;
    return {
      ...p,
      pid,
      sentences: p.sentences.map((s, j) => ({ ...s, sid: `${pid}.${String(j + 1).padStart(2, "0")}` })),
    };
  });
  return manifestSchema.parse({ batch, createdAt: new Date().toISOString(), seed: SEED, passages: mixed });
}

function writeSheets(manifest: z.infer<typeof manifestSchema>): void {
  let sheet = 1;
  let count = 0;
  let lines: string[] = [];
  const flush = (): void => {
    if (lines.length === 0) return;
    writeFileSync(
      join(labelsDir, `discourse-${batch}.sheet-${sheet}.txt`),
      `${renderGuide()}\n\n${lines.join("\n")}\n`,
    );
    sheet++;
    count = 0;
    lines = [];
  };
  for (const passage of manifest.passages) {
    if (count + passage.sentences.length > SHEET_SENTENCES) flush();
    lines.push(
      `\n### ${passage.pid} | ${passage.title} | section: ${passage.headingPath.join(" > ") || "(none given)"}`,
    );
    if (passage.before != null) lines.push(`[text before, context only] …${passage.before}`);
    for (const sentence of passage.sentences) lines.push(`${sentence.sid}  ${sentence.text}`);
    if (passage.after != null) lines.push(`[text after, context only] ${passage.after}…`);
    count += passage.sentences.length;
  }
  flush();
  console.log(`wrote ${sheet - 1} annotation sheets`);
}

if (existsSync(manifestPath)) {
  console.log(`${manifestPath} already exists; not resampling`);
} else {
  mkdirSync(labelsDir, { recursive: true });
  const manifest = buildManifest();
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
  const sentences = manifest.passages.reduce((n, p) => n + p.sentences.length, 0);
  const works = new Set(manifest.passages.map((p) => p.workId)).size;
  console.log(`froze ${manifest.passages.length} passages, ${sentences} sentences, ${works} works in ${manifestPath}`);
  writeSheets(manifest);
}
