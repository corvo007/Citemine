/**
 * Freeze a training corpus for the discourse classifier (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.3):
 * whole papers, half from the library (text exactly as retrieval serves it, PDF and HTML extraction alike) and half
 * from PMC open-access XML run through the production parser and passage projection, so that the sentences the
 * teachers label are the sentences the classifier will later see. Papers of the gold batches are left out.
 *
 * Writes ${DATA_DIR}/labels/discourse-<batch>.json in the shape discourse-label.ts reads. Nothing is labelled here.
 *
 * Usage: CITEMINE_DATA_DIR=<library data dir> npx tsx scripts/discourse-corpus.ts --batch train-r1 --pmc-dir <dir>
 *          [--library-sentences 25000] [--pmc-sentences 25000] [--exclude gold-d1,gold-d2] [--pid-prefix T]
 * <dir> holds articles.jsonl ({ pmcid, citation } per line) and xml/<pmcid>.xml.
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
  SOCIAL_CATEGORIES,
  headingPathOf,
  kindOfHeading,
  loadLibraryPassages,
  mulberry32,
  shuffle,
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
const dataDir = resolveDataDir();
const labelsDir = join(dataDir, "labels");
const manifestPath = join(labelsDir, `discourse-${batch}.json`);

const SEED = 20261115;
const SOCIAL_SHARE = 0.3;
/** A paper shorter than this is a fragment; one longer would take the place of several papers. */
const MIN_SENTENCES = 60;
const MAX_SENTENCES = 600;
const MAX_PER_JOURNAL = 2;

interface PaperPassage {
  body: string;
  headingPath: string[];
}
interface Paper {
  key: string;
  origin: "library" | "pmc";
  source: string;
  title: string;
  journal: string | null;
  category: string | null;
  passages: PaperPassage[];
}

const passageSchema = z.object({
  pid: z.string(),
  paper: z.string(),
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
const sentenceCount = (paper: Paper): number => paper.passages.reduce((n, p) => n + sentencesOf(p.body).length, 0);

function goldWorks(): Set<string> {
  const works = new Set<string>();
  for (const name of excluded) {
    const parsed = z
      .object({ passages: z.array(z.object({ workId: z.string() })) })
      .parse(JSON.parse(readFileSync(join(labelsDir, `discourse-${name}.json`), "utf8")));
    for (const p of parsed.passages) works.add(p.workId);
  }
  return works;
}

function libraryPapers(random: () => number): Paper[] {
  const byWork = loadLibraryPassages(dataDir);
  for (const workId of goldWorks()) byWork.delete(workId);
  const papers = shuffle([...byWork.entries()], random).flatMap(([workId, list]): Paper[] => {
    const first = list[0];
    if (first == null) return [];
    return [
      {
        key: workId,
        origin: "library",
        source: first.source,
        title: first.title,
        journal: first.journal,
        category: first.category,
        passages: list.map((p) => ({ body: p.body, headingPath: p.headingPath })),
      },
    ];
  });
  const social = papers.filter((p) => p.category != null && SOCIAL_CATEGORIES.has(p.category));
  const rest = papers.filter((p) => !social.includes(p));
  return [...take(social, LIBRARY_SENTENCES * SOCIAL_SHARE), ...take(rest, LIBRARY_SENTENCES * (1 - SOCIAL_SHARE))];
}

function pmcPapers(random: () => number): Paper[] {
  const articles = readFileSync(join(pmcDir as string, "articles.jsonl"), "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => z.object({ pmcid: z.string(), citation: z.string().optional() }).parse(JSON.parse(l)));
  const perJournal = new Map<string, number>();
  const failures = new Map<string, number>();
  const papers: Paper[] = [];
  let sentences = 0;
  for (const article of shuffle(articles, random)) {
    if (sentences >= PMC_SENTENCES) break;
    const journal = (article.citation ?? "").split(/\. (?:19|20)\d{2}/u)[0]?.trim() ?? "";
    if ((perJournal.get(journal) ?? 0) >= MAX_PER_JOURNAL) continue;
    const xmlPath = join(pmcDir as string, "xml", `${article.pmcid}.xml`);
    if (!existsSync(xmlPath)) continue;
    const parsed = parsePmcXml(readFileSync(xmlPath, "utf8"), article.pmcid);
    if (!parsed.success) {
      failures.set(parsed.error, (failures.get(parsed.error) ?? 0) + 1);
      continue;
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
      return [{ body, headingPath: headingPathOf(view.content, body, title) }];
    });
    const paper: Paper = {
      key: article.pmcid,
      origin: "pmc",
      source: "html_api",
      title,
      journal: journal.length > 0 ? journal : null,
      category: null,
      passages,
    };
    const count = sentenceCount(paper);
    if (count < MIN_SENTENCES || count > MAX_SENTENCES) continue;
    perJournal.set(journal, (perJournal.get(journal) ?? 0) + 1);
    papers.push(paper);
    sentences += count;
  }
  for (const [reason, n] of failures) console.log(`pmc: skipped ${n} (${reason})`);
  return papers;
}

/** Papers in the given order until the sentence budget is met. */
function take(papers: Paper[], budget: number): Paper[] {
  const out: Paper[] = [];
  let sentences = 0;
  for (const paper of papers) {
    if (sentences >= budget) break;
    const count = sentenceCount(paper);
    if (count < MIN_SENTENCES || count > MAX_SENTENCES) continue;
    out.push(paper);
    sentences += count;
  }
  return out;
}

function build(): z.infer<typeof manifestSchema> {
  const random = mulberry32(SEED);
  const papers = [...libraryPapers(random), ...pmcPapers(random)];
  const passages: ManifestPassage[] = [];
  const summary: z.infer<typeof manifestSchema>["papers"] = [];
  for (const paper of papers) {
    let sentences = 0;
    paper.passages.forEach((passage, index) => {
      const texts = sentencesOf(passage.body);
      if (texts.length === 0) return;
      const pid = `${PID_PREFIX}${String(passages.length + 1).padStart(5, "0")}`;
      passages.push({
        pid,
        paper: paper.key,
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
  const count = (pick: (p: (typeof manifest.papers)[number]) => boolean): string => {
    const rows = manifest.papers.filter(pick);
    return `${rows.length} papers / ${rows.reduce((n, p) => n + p.sentences, 0)} sentences`;
  };
  console.log(`froze ${manifest.passages.length} passages in ${manifestPath}`);
  console.log(`  library html: ${count((p) => p.origin === "library" && p.source === "html_api")}`);
  console.log(`  library pdf:  ${count((p) => p.origin === "library" && p.source === "pdf_ocr")}`);
  console.log(`  library social science: ${count((p) => p.category != null && SOCIAL_CATEGORIES.has(p.category))}`);
  console.log(`  pmc:          ${count((p) => p.origin === "pmc")}`);
}
process.exit(0);
