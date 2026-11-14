/**
 * Freeze a training corpus for the discourse classifier (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.3):
 * papers from the library (text exactly as retrieval serves it, PDF and HTML extraction alike) and from PMC
 * open-access XML run through the production parser and passage projection, so that the sentences the teacher
 * labels are the sentences the classifier will later see. Papers of the excluded batches are left out.
 *
 * Writes ${DATA_DIR}/labels/discourse-<batch>.json in the shape discourse-label.ts reads. Nothing is labelled here.
 *
 * Usage: CITEMINE_DATA_DIR=<library data dir> npx tsx scripts/discourse-corpus.ts --batch train-r1 --pmc-dir <dir>
 *          [--library-sentences 25000] [--pmc-sentences 25000] [--exclude gold-d1,gold-d2,train-r1] [--pid-prefix T]
 *          [--fields social=0.25,pharmacy=0.2] [--pmc-fields chemistry=0.3] [--kinds intro,disc,abstract]
 *          [--min-sentences 60] [--max-sentences 600] [--seed 20261115]
 * <dir> holds articles.jsonl ({ pmcid, citation } per line) and xml/<pmcid>.xml.
 * --fields / --pmc-fields give each rough field a share of the sentence budget; what a field cannot fill goes to
 * the papers that are left. --kinds keeps only the passages under such headings (and any "limitations" or
 * "future" heading), which is where gap, objective, limitation and future-work sentences sit.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { resolveDataDir } from "@/Lib/Paths";
import { projectRegions } from "@/Lib/ObjectProjection";
import { parsePmcXml } from "@/Providers/FullText/ApiExtractor";
import { convertToContentRegions } from "@/Providers/FullText/Types";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";
import { splitSentencesWithOffsets } from "@/Services/Discourse/DiscourseSentenceSplitter";
import {
  headingPathOf,
  kindOfHeading,
  loadLibraryPassages,
  mulberry32,
  roughField,
  shuffle,
  type Field,
} from "./discourse-passages";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const batch = flag("--batch");
const pmcDir = flag("--pmc-dir");
if (batch == null || pmcDir == null)
  throw new Error("usage: discourse-corpus.ts --batch <name> --pmc-dir <dir> [flags]");
const LIBRARY_SENTENCES = Number(flag("--library-sentences") ?? "25000");
const PMC_SENTENCES = Number(flag("--pmc-sentences") ?? "25000");
const PID_PREFIX = flag("--pid-prefix") ?? "T";
const excluded = (flag("--exclude") ?? "").split(",").filter((b) => b.length > 0);
const kinds = (flag("--kinds") ?? "").split(",").filter((k) => k.length > 0);
/** A paper shorter than this is a fragment; one longer would take the place of several papers. */
const MIN_SENTENCES = Number(flag("--min-sentences") ?? "60");
/** A sample of the library as readers meet it (a precision check) lifts both limits. */
const MAX_SENTENCES = Number(flag("--max-sentences") ?? "600");
const MAX_PER_JOURNAL = 2;
/**
 * Batches built with the same seed see papers in the same order, so a later batch takes what earlier ones skipped
 * (papers outside their length limits or over a field's share). A batch meant to be a random draw of the papers
 * left (a precision sample) needs a seed of its own.
 */
const SEED = Number(flag("--seed") ?? "20261115");
const LIMFUT_HEADING = /\b(limitations?|future|outlook|perspectives?)\b/i;
const dataDir = resolveDataDir();
const labelsDir = join(dataDir, "labels");
const manifestPath = join(labelsDir, `discourse-${batch}.json`);

function shares(value: string | undefined): Map<Field, number> {
  const out = new Map<Field, number>();
  for (const pair of (value ?? "").split(",").filter((p) => p.length > 0)) {
    const [name, share] = pair.split("=");
    out.set(z.enum(["social", "chemistry", "pharmacy", "physics", "ecology", "medicine"]).parse(name), Number(share));
  }
  return out;
}

interface PaperPassage {
  body: string;
  headingPath: string[];
  /** False for a passage that is only context for its neighbours. */
  keep: boolean;
}
interface Paper {
  key: string;
  origin: "library" | "pmc";
  source: string;
  title: string;
  journal: string | null;
  category: string | null;
  field: Field;
  passages: PaperPassage[];
}
/** A paper not yet read: the PMC ones are parsed only when the budget reaches them. */
interface Candidate {
  field: Field;
  load: () => Paper | null;
}

const passageSchema = z.object({
  pid: z.string(),
  paper: z.string(),
  /** The passage's place among all passages of its paper; a jump means passages were left out in between. */
  seq: z.number(),
  origin: z.enum(["library", "pmc"]),
  source: z.string(),
  title: z.string(),
  headingPath: z.array(z.string()),
  kind: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  sentences: z.array(z.object({ sid: z.string(), text: z.string() })),
});
const manifestSchema = z.object({
  batch: z.string(),
  createdAt: z.string(),
  seed: z.number(),
  papers: z.array(
    z.object({
      key: z.string(),
      origin: z.enum(["library", "pmc"]),
      source: z.string(),
      title: z.string(),
      journal: z.string().nullable(),
      category: z.string().nullable(),
      field: z.string(),
      sentences: z.number(),
    }),
  ),
  passages: z.array(passageSchema),
});
type ManifestPassage = z.infer<typeof passageSchema>;

const sentencesOf = (body: string): string[] =>
  splitSentencesWithOffsets(body)
    .map((s) => s.text.trim())
    .filter((s) => s.length > 0);
const sentenceCount = (paper: Paper): number =>
  paper.passages.reduce((n, p) => n + (p.keep ? sentencesOf(p.body).length : 0), 0);
const wanted = (headingPath: string[]): boolean =>
  kinds.length === 0 || kinds.includes(kindOfHeading(headingPath)) || headingPath.some((h) => LIMFUT_HEADING.test(h));

/** The papers of earlier batches: a gold manifest names them per passage, a corpus manifest in its paper list. */
function excludedPapers(): Set<string> {
  const keys = new Set<string>();
  const schema = z.object({
    papers: z.array(z.object({ key: z.string() })).optional(),
    passages: z.array(z.object({ workId: z.string().optional() })),
  });
  for (const name of excluded) {
    const parsed = schema.parse(JSON.parse(readFileSync(join(labelsDir, `discourse-${name}.json`), "utf8")));
    for (const p of parsed.papers ?? []) keys.add(p.key);
    for (const p of parsed.passages) if (p.workId != null) keys.add(p.workId);
  }
  return keys;
}

function libraryCandidates(random: () => number, skip: Set<string>): Candidate[] {
  const byWork = loadLibraryPassages(dataDir);
  return shuffle([...byWork.entries()], random).flatMap(([workId, list]): Candidate[] => {
    const first = list[0];
    if (first == null || skip.has(workId)) return [];
    const paper: Paper = {
      key: workId,
      origin: "library",
      source: first.source,
      title: first.title,
      journal: first.journal,
      category: first.category,
      field: roughField(first.journal, first.title, first.category),
      passages: list.map((p) => ({ body: p.body, headingPath: p.headingPath, keep: wanted(p.headingPath) })),
    };
    return [{ field: paper.field, load: () => paper }];
  });
}

function pmcCandidates(random: () => number, skip: Set<string>): Candidate[] {
  const articles = readFileSync(join(pmcDir as string, "articles.jsonl"), "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => z.object({ pmcid: z.string(), citation: z.string().optional() }).parse(JSON.parse(l)));
  const perJournal = new Map<string, number>();
  const failures = new Map<string, number>();
  const candidates = shuffle(articles, random).flatMap((article): Candidate[] => {
    if (skip.has(article.pmcid)) return [];
    const journal = (article.citation ?? "").split(/\. (?:19|20)\d{2}/u)[0]?.trim() ?? "";
    const field = roughField(journal, "", null);
    const load = (): Paper | null => {
      if ((perJournal.get(journal) ?? 0) >= MAX_PER_JOURNAL) return null;
      const xmlPath = join(pmcDir as string, "xml", `${article.pmcid}.xml`);
      if (!existsSync(xmlPath)) return null;
      const parsed = parsePmcXml(readFileSync(xmlPath, "utf8"), article.pmcid);
      if (!parsed.success) {
        failures.set(parsed.error, (failures.get(parsed.error) ?? 0) + 1);
        return null;
      }
      const content = parsed.content;
      // The same choice ingestion makes (Services/Ingestion/Ingestion.ts fullTextRegions).
      const regions =
        content.markdown != null && content.markdown.length > 0
          ? markdownToRegions(content.markdown, new Map())
          : convertToContentRegions(content);
      const title = content.title.trim();
      const passages = projectRegions(regions, title, "html_api").flatMap((object): PaperPassage[] => {
        if (object.objectType !== "text") return [];
        const view = object.views.find((v) => v.viewType === "lexical_text");
        if (view == null) return [];
        const body = z.object({ content: z.string() }).passthrough().parse(JSON.parse(object.rawPayload)).content;
        const headingPath = headingPathOf(view.content, body, title);
        return [{ body, headingPath, keep: wanted(headingPath) }];
      });
      perJournal.set(journal, (perJournal.get(journal) ?? 0) + 1);
      return {
        key: article.pmcid,
        origin: "pmc",
        source: "html_api",
        title,
        journal: journal.length > 0 ? journal : null,
        category: null,
        field,
        passages,
      };
    };
    return [{ field, load }];
  });
  process.on("exit", () => {
    for (const [reason, n] of failures) console.log(`pmc: skipped ${n} (${reason})`);
  });
  return candidates;
}

/** Papers until the sentence budget is met: each field first up to its share, then whatever is left, in order. */
function take(candidates: Candidate[], budget: number, fieldShares: Map<Field, number>): Paper[] {
  const out: Paper[] = [];
  const used = new Set<Candidate>();
  let total = 0;
  const fill = (pool: Candidate[], limit: number): void => {
    let sentences = 0;
    for (const candidate of pool) {
      if (sentences >= limit || total >= budget) return;
      if (used.has(candidate)) continue;
      used.add(candidate);
      const paper = candidate.load();
      if (paper == null) continue;
      const count = sentenceCount(paper);
      if (count < MIN_SENTENCES || count > MAX_SENTENCES) continue;
      out.push(paper);
      sentences += count;
      total += count;
    }
  };
  for (const [field, share] of fieldShares)
    fill(
      candidates.filter((c) => c.field === field),
      budget * share,
    );
  fill(candidates, budget);
  return out;
}

function build(): z.infer<typeof manifestSchema> {
  const random = mulberry32(SEED);
  const skip = excludedPapers();
  const papers = [
    ...take(libraryCandidates(random, skip), LIBRARY_SENTENCES, shares(flag("--fields"))),
    ...take(pmcCandidates(random, skip), PMC_SENTENCES, shares(flag("--pmc-fields"))),
  ];
  const passages: ManifestPassage[] = [];
  const summary: z.infer<typeof manifestSchema>["papers"] = [];
  for (const paper of papers) {
    let sentences = 0;
    paper.passages.forEach((passage, index) => {
      const texts = passage.keep ? sentencesOf(passage.body) : [];
      if (texts.length === 0) return;
      const pid = `${PID_PREFIX}${String(passages.length + 1).padStart(5, "0")}`;
      passages.push({
        pid,
        paper: paper.key,
        seq: index,
        origin: paper.origin,
        source: paper.source,
        title: paper.title,
        headingPath: passage.headingPath,
        kind: kindOfHeading(passage.headingPath),
        before: paper.passages[index - 1]?.body.slice(-600) ?? null,
        after: paper.passages[index + 1]?.body.slice(0, 400) ?? null,
        sentences: texts.map((text, i) => ({ sid: `${pid}.${String(i + 1).padStart(2, "0")}`, text })),
      });
      sentences += texts.length;
    });
    summary.push({
      key: paper.key,
      origin: paper.origin,
      source: paper.source,
      title: paper.title,
      journal: paper.journal,
      category: paper.category,
      field: paper.field,
      sentences,
    });
  }
  return manifestSchema.parse({ batch, createdAt: new Date().toISOString(), seed: SEED, papers: summary, passages });
}

if (existsSync(manifestPath)) {
  console.log(`${manifestPath} already exists; not rebuilding`);
} else {
  mkdirSync(labelsDir, { recursive: true });
  const manifest = build();
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const total = manifest.papers.reduce((n, p) => n + p.sentences, 0);
  console.log(
    `froze ${manifest.passages.length} passages, ${total} sentences, ${manifest.papers.length} papers in ${manifestPath}`,
  );
  const group = (label: string, key: (p: (typeof manifest.papers)[number]) => string): void => {
    const rows = new Map<string, { papers: number; sentences: number }>();
    for (const paper of manifest.papers) {
      const row = rows.get(key(paper)) ?? { papers: 0, sentences: 0 };
      rows.set(key(paper), { papers: row.papers + 1, sentences: row.sentences + paper.sentences });
    }
    console.log(`  by ${label}: ${[...rows].map(([k, r]) => `${k} ${r.papers} papers / ${r.sentences}`).join("; ")}`);
  };
  group("origin", (p) => `${p.origin} ${p.source}`);
  group("field", (p) => p.field);
}
process.exit(0);
