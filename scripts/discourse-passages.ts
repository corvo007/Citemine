/**
 * Library passages as the discourse scripts read them: the body of each text passage, the heading path its
 * retrieval view carries, and the section kind that heading maps to. Shared by the gold-set sampler and the
 * training-corpus builder (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.3, §4.4).
 */
import { join } from "node:path";
import Database from "better-sqlite3";
import { z } from "zod";

export const SOCIAL_CATEGORIES = new Set([
  "Psychology",
  "Sociology",
  "Education",
  "Economics",
  "Political Science",
  "econ.GN",
]);

export type Kind = "abstract" | "intro" | "methods" | "results" | "disc" | "back" | "unknown";
const KIND_PATTERNS: Array<[Kind, RegExp]> = [
  ["abstract", /^(abstract|summary)\b/i],
  ["intro", /\b(introduction|background)\b/i],
  [
    "methods",
    /\b(methods?|materials|experimental|procedures?|participants|study design|data collection|statistical)\b/i,
  ],
  ["results", /\b(results?|findings)\b/i],
  ["disc", /\b(discussion|conclusions?|limitations?|future|outlook|perspectives?|implications)\b/i],
  [
    "back",
    /\b(acknowledge?ments?|funding|conflicts?|competing|author contributions?|data availability|ethic|declarations?|references|supplementary)\b/i,
  ],
];

export function kindOfHeading(path: string[]): Kind {
  for (const segment of path) {
    const text = segment.replace(/^(?:\d+(?:\.\d+)*|[IVX]+)[.)]?\s+/u, "");
    for (const [kind, pattern] of KIND_PATTERNS) if (pattern.test(text)) return kind;
  }
  return "unknown";
}

const rowSchema = z.object({
  viewId: z.string(),
  workId: z.string(),
  ordinal: z.number(),
  content: z.string(),
  payload: z.string().nullable(),
  title: z.string().nullable(),
  journal: z.string().nullable(),
  category: z.string().nullable(),
  paperType: z.string().nullable(),
  source: z.string(),
});
const payloadSchema = z.object({ content: z.string() }).passthrough();

export interface LibraryPassage {
  viewId: string;
  workId: string;
  ordinal: number;
  body: string;
  headingPath: string[];
  kind: Kind;
  title: string;
  journal: string | null;
  category: string | null;
  paperType: string | null;
  source: string;
}

export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** "Title > Heading > Sub: body" → ["Heading", "Sub"]; a view whose prefix is only the title has no heading. */
export function headingPathOf(content: string, body: string, title: string): string[] {
  if (!content.endsWith(body)) return [];
  let prefix = content.slice(0, content.length - body.length).replace(/:\s*$/u, "");
  if (title.length > 0 && prefix.startsWith(title)) prefix = prefix.slice(title.length);
  prefix = prefix.replace(/^\.?\s*>?\s*/u, "");
  return prefix.length === 0
    ? []
    : prefix
        .split(" > ")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
}

/** The text passages of every English full-text work, in reading order. Nothing is written. */
export function loadLibraryPassages(dataDir: string): Map<string, LibraryPassage[]> {
  // Not opened read-only: a WAL database whose -shm file is absent (no server running) cannot be opened that way.
  const db = new Database(join(dataDir, "app.db"), { fileMustExist: true });
  const rows = db
    .prepare(
      `SELECT v.id AS viewId, v.work_id AS workId, v.page_num AS ordinal, v.content AS content, o.raw_payload AS payload,
              w.title AS title, w.journal AS journal, w.primary_category AS category, w.paper_type AS paperType,
              w.fulltext_source AS source
       FROM retrieval_views v
       JOIN works w ON w.id = v.work_id
       JOIN evidence_objects o ON o.id = v.object_id
       WHERE v.object_type = 'text' AND v.view_type = 'lexical_text'
         AND w.fulltext_source IN ('html_api', 'pdf_ocr') AND (w.language = 'en' OR w.language IS NULL OR w.language = '')
       ORDER BY v.work_id, v.page_num`,
    )
    .all();
  db.close();
  const byWork = new Map<string, LibraryPassage[]>();
  for (const raw of rows) {
    const row = rowSchema.parse(raw);
    if (row.payload == null) continue;
    const body = payloadSchema.parse(JSON.parse(row.payload)).content;
    const title = (row.title ?? "").trim();
    const headingPath = headingPathOf(row.content, body, title);
    const list = byWork.get(row.workId) ?? [];
    list.push({
      viewId: row.viewId,
      workId: row.workId,
      ordinal: row.ordinal,
      body,
      headingPath,
      kind: kindOfHeading(headingPath),
      title,
      journal: row.journal,
      category: row.category,
      paperType: row.paperType,
      source: row.source,
    });
    byWork.set(row.workId, list);
  }
  return byWork;
}

/**
 * The gold set's strata and their default sizes (scripts/discourse-gold-sample.ts). Rare functions sit at the end of
 * introductions and discussions, so those are oversampled; scripts/discourse-gold-weights.ts undoes that for
 * estimates on the library as a whole. A section comes only from a passage's own heading; PDF passages without one
 * (most of them) are sampled as pdf_unknown.
 */
export const STRATA = [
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
export type Stratum = (typeof STRATA)[number]["name"];
/** A gold passage has at most this many sentences; longer ones are never drawn. */
export const MAX_SENTENCES = 25;
const LIMFUT_HEADING = /\b(limitations?|future|outlook|perspectives?)\b/i;

/** Every library passage in the stratum the gold sampler would draw it from; a passage in none is left out. */
export function assignStrata(byWork: Map<string, LibraryPassage[]>): Map<Stratum, LibraryPassage[]> {
  const pools = new Map<Stratum, LibraryPassage[]>(STRATA.map((s) => [s.name, []]));
  const add = (name: Stratum, passage: LibraryPassage): void => {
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

export type Field = "social" | "chemistry" | "pharmacy" | "physics" | "ecology" | "medicine";
const FIELD_PATTERNS: Array<[Field, RegExp]> = [
  [
    "social",
    /psychol|sociol|social|societ|educat|econom|adolescen|cognition|behavio|policy|school|inequal|class mobility|gender|sexual/,
  ],
  [
    "chemistry",
    /mater|nano(?!medic)|chem|polymer|crystal|catal|energy letters|microscopy|analytica|interface|omega|rsc/,
  ],
  ["pharmacy", /pharm|drug|deliver|nanomedic|lipid nanopart|vesicle|formulation|biomaterial/],
  ["physics", /phys(?!iol)|radiation|isotope|neutron|optic|engineering|comput|inform|digit|internet|data/],
  ["ecology", /plant|evol|zoo|ecol|ambio|arthropod|poult|vet|microbiol|astrobio/],
];
/**
 * A paper's field guessed from its journal name and title. Rough on purpose: it only steers which papers a
 * corpus draws, so that no field is left thin; it is never a label.
 */
export function roughField(journal: string | null, title: string, category: string | null): Field {
  if (category != null && SOCIAL_CATEGORIES.has(category)) return "social";
  const text = `${journal ?? ""} | ${title}`.toLowerCase();
  for (const [field, pattern] of FIELD_PATTERNS) if (pattern.test(text)) return field;
  return "medicine";
}
