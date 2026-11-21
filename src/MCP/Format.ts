/** How the MCP paper and library tools write the daemon's answers as text for the calling model. */

import { fulltextSourceSchema, FULLTEXT_SOURCE_LABELS } from "@/Types/Library";
import type { PaperMetadata, RetrieveResult, CorpusOverview } from "@/Types/Library";
import type { PaperChunk } from "@/Types/Api";
import { splitContextPrefix } from "@/Lib/Evidence/ContextPrefix";
import { TIER_LABELS } from "@/Lib/Evidence/EvidenceScore";

/** A paper search_online, get_references or find_similar returned, under its candidateId. */
export interface PaperEntry {
  candidateId?: string;
  inCorpus?: { paperId: string; fullText: boolean } | null;
  doi?: string | null;
  s2Id?: string | null;
  title: string;
  authors: string[];
  journal?: string | null;
  year?: number | null;
  citationCount?: number | null;
  impactFactor?: number | null;
  quartile?: string | null;
  isOpenAccess?: boolean;
  isRetracted?: boolean;
  abstract?: string | null;
}

/**
 * The most characters a search_online result holds. Claude Code saves an MCP result whose text passes
 * 50,000 characters to a file and shows the model a 2 KB preview (2.1.316: min(the tool's
 * maxResultSizeChars, 50,000)); two 20-candidate searches of the 11-01 rerun were lost that way. A fifth
 * below leaves room for clients with smaller limits.
 */
export const SEARCH_RESULT_BUDGET = 40_000;

/** One candidate's line: id, title, journal, year, citations, identifiers and flags. */
function candidateLine(c: PaperEntry, index: number): string {
  const flags: string[] = [];
  if (c.isRetracted === true) flags.push("RETRACTED");
  if (c.isOpenAccess === true) flags.push("OA");
  const flagStr = flags.length > 0 ? ` [${flags.join(", ")}]` : "";
  const ids = [c.doi != null ? `DOI:${c.doi}` : null, c.s2Id != null ? `S2:${c.s2Id}` : null].filter(Boolean).join(" ");
  return `[${c.candidateId ?? index + 1}] ${c.title} | ${c.journal ?? "?"} ${c.quartile ?? ""} | ${c.year ?? "?"} | ${c.citationCount ?? 0} cit | ${ids}${flagStr}${corpusNote(c)}`;
}

/**
 * Candidates in rank order, each with its whole abstract while the result stays within
 * SEARCH_RESULT_BUDGET; the candidates after that are listed by their line alone, and the header says
 * how many and how to read their abstracts. An abstract is never cut. `note` (the search's
 * diagnostics) ends the result and counts toward the budget.
 */
export function formatCandidates(candidates: PaperEntry[], note: string): string {
  const header = (omitted: number) =>
    `${candidates.length} candidates found. Use ingest_papers with candidateIds to add papers to library.${corpusLegend(candidates)}` +
    (omitted > 0
      ? ` The last ${omitted} are listed without their abstracts, which would take this result past ${SEARCH_RESULT_BUDGET.toLocaleString("en-US")} characters (about what an MCP client shows at once); get_paper_details with a candidateId shows its abstract.`
      : "");
  const lines = candidates.map((c, i) => ({ line: candidateLine(c, i), abstract: c.abstract ?? "" }));
  const divider = "Without abstracts:";
  let size =
    header(candidates.length).length + divider.length + note.length + lines.reduce((n, l) => n + l.line.length + 2, 0);
  let withAbstract = 0;
  for (const { abstract } of lines) {
    const extra = abstract.length > 0 ? abstract.length + 3 : 0;
    if (size + extra > SEARCH_RESULT_BUDGET) break;
    size += extra;
    withAbstract++;
  }
  const blocks = lines.map(({ line, abstract }, i) =>
    i < withAbstract && abstract.length > 0 ? `${line}\n  ${abstract}` : line,
  );
  const omitted = candidates.length - withAbstract;
  if (omitted > 0) blocks.splice(withAbstract, 0, divider);
  return `${header(omitted)}\n\n${blocks.join("\n\n")}${note}`;
}

/** One candidate in full, for get_paper_details: its line, authors and whole abstract. */
export function formatCandidateDetails(c: PaperEntry): string {
  const authors = c.authors.length > 0 ? `\nAuthors: ${c.authors.join(", ")}` : "";
  const abstract =
    c.abstract != null && c.abstract.length > 0
      ? `\n\nAbstract: ${c.abstract}`
      : "\n\nThe search sources gave no abstract.";
  return `${candidateLine(c, 0)}${authors}\nA search candidate: ingest_papers adds it to a library.${abstract}`;
}

/** Marks a candidate already in CiteMine with the paperId that read_paper, add_to_library and the rest take. */
function corpusNote(p: PaperEntry): string {
  if (p.inCorpus == null) return "";
  return ` | in CiteMine: ${p.inCorpus.paperId} (${p.inCorpus.fullText ? "full text" : "abstract only"})`;
}

function corpusLegend(papers: PaperEntry[]): string {
  return papers.some((p) => p.inCorpus != null)
    ? ' Candidates marked "in CiteMine" are already in the corpus: ingest_papers adds them to a library without downloading again (abstract-only ones get another full-text attempt).'
    : "";
}

export function formatRefList(papers: PaperEntry[], direction: string): string {
  const label = direction === "citations" ? "Citing papers" : direction === "similar" ? "Similar papers" : "References";
  const lines = papers.map((p, i) => {
    const ids = [p.doi != null ? `DOI:${p.doi}` : null, p.s2Id != null ? `S2:${p.s2Id}` : null]
      .filter(Boolean)
      .join(" ");
    return `[${p.candidateId ?? i + 1}] ${p.title} | ${p.journal ?? "?"} | ${p.year ?? "?"} | ${p.citationCount ?? 0} cit | ${ids}${corpusNote(p)}`;
  });
  const abstracts = papers.some((p) => p.abstract != null && p.abstract.length > 0)
    ? " get_paper_details with a candidateId shows its abstract."
    : "";
  return `${label} (${papers.length}):${corpusLegend(papers)}${abstracts}\n\n${lines.join("\n")}`;
}

export function formatEvidence(results: RetrieveResult[]): string {
  const lines = results.map((r, i) => {
    const authors = r.authors.slice(0, 3).join(", ");
    const typeTag = r.chunkType !== "text" ? ` [${r.chunkType}]` : "";
    const chunk = ` chunk ${r.chunkIndex}`;
    // The stored "Title > Section: " header repeats the title shown above; the section gets its own line.
    const { section, body } = splitContextPrefix(r.content, r.paperTitle);
    const sectionLine = section != null ? `section: ${section}\n` : "";
    // Named as what it is: another model's label, for the reader to check against the passage.
    const functionsLine =
      r.sentenceFunctions != null && r.sentenceFunctions.length > 0
        ? `sentence functions labelled by the local classifier: ${r.sentenceFunctions.join(", ")}\n`
        : "";
    return `[${i + 1}] ${r.paperTitle} — ${authors} (${r.year}), ${r.journal} DOI:${r.doi ?? "n/a"} [score: ${r.score.toFixed(3)}]${typeTag}${chunk}\npaperId: ${r.paperId} | objectId: ${r.objectId}\n${sectionLine}${functionsLine}${body}`;
  });
  return `${results.length} evidence passages:\n\n${lines.join("\n\n")}`;
}

export function formatChunks(chunks: PaperChunk[]): string {
  if (chunks.length === 0) return "No chunks found.";
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- length checked above
  const first = chunks[0]!;
  const header = `Paper: ${first.paperTitle} (${first.year}) | ${first.journal} | DOI:${first.doi ?? "n/a"}`;
  const body = chunks
    .map((c) => {
      const typeTag = c.objectType != null && c.objectType !== "text" ? ` [${c.objectType}]` : "";
      return `[${c.objectId}] chunk ${c.chunkIndex}${typeTag}${c.section != null ? ` — section: ${c.section}` : ""}\n${c.content}`;
    })
    .join("\n\n");
  return `${header}\n---\n${body}`;
}

interface IngestedPaper {
  paperId: string;
  title: string;
  fullText: boolean;
}

export interface IngestResult {
  ingested: IngestedPaper[];
  alreadyExisted: IngestedPaper[];
  abstractOnly: Array<{ paperId: string; title: string; doi: string | null; reason: string }>;
  notFound: string[];
  failed: string[];
  embedFailed?: string;
  message?: string;
}

function formatIngestedLines(papers: IngestedPaper[]): string {
  return papers.map((p) => `  ${p.paperId}: "${p.title}" [${p.fullText ? "full-text" : "abstract-only"}]`).join("\n");
}

export function formatResolveAndIngestResult(result: IngestResult): string {
  const parts: string[] = [];
  if (result.ingested.length > 0) {
    parts.push(`Ingested ${result.ingested.length} paper(s):\n${formatIngestedLines(result.ingested)}`);
  }
  if (result.alreadyExisted.length > 0) {
    parts.push(
      `Already in the corpus, added to this library without downloading again — ${result.alreadyExisted.length} paper(s):\n${formatIngestedLines(result.alreadyExisted)}`,
    );
  }
  if (result.abstractOnly.length > 0) {
    const lines = result.abstractOnly.map(
      (p) => `  ${p.paperId}: "${p.title}"${p.doi != null ? ` DOI:${p.doi}` : ""} — ${p.reason}`,
    );
    parts.push(
      `Added to this library without full text — ${result.abstractOnly.length} paper(s). Their metadata and abstract are kept, but no body is indexed, so search_library and read_paper do not return them; get_paper_details shows the abstract. If the browser connector is paired, browser_download can fetch the full text through the user's signed-in browser:\n${lines.join("\n")}`,
    );
  }
  if (result.notFound.length > 0) {
    parts.push(
      `Not found: ${result.notFound.join(", ")}. Use search_online, get_references, or find_similar first to get valid candidateIds.`,
    );
  }
  if (result.failed.length > 0) {
    parts.push(`Failed: ${result.failed.join(", ")}`);
  }
  if (result.embedFailed != null) {
    parts.push(`⚠ Embedding failed: ${result.embedFailed}. Ingested papers may not be searchable via search_library.`);
  }
  if (parts.length === 0) return "No papers processed.";
  const summary = parts.join("\n\n");
  return result.ingested.length > 0 || result.alreadyExisted.length > 0
    ? `${summary}\n\nUse search_library to find evidence within these papers.`
    : summary;
}

/** Where the paper's text came from, as the papers page says it; an unknown stored value is kept as is. */
function fulltextWords(p: PaperMetadata): string {
  const source = fulltextSourceSchema.safeParse(p.fulltextSource);
  if (source.success) return FULLTEXT_SOURCE_LABELS[source.data];
  const available = p.fullTextAvailable ? "yes" : "no";
  return p.fulltextSource != null ? `${available} (${p.fulltextSource})` : available;
}

export function formatPaperDetails(p: PaperMetadata): string {
  const authors = p.authors.join(", ");
  const lines = [
    `Title: ${p.title}`,
    `Authors: ${authors}`,
    `Journal: ${p.journal}${p.impactFactor != null ? ` (IF: ${p.impactFactor})` : ""}${p.quartile != null ? ` ${p.quartile}` : ""}`,
    `Year: ${p.year}`,
    p.doi != null ? `DOI: ${p.doi}` : null,
    p.citationCount != null
      ? `Citations: ${p.citationCount} (as recorded when the paper entered CiteMine, not refreshed; search_online shows each source's current count)`
      : null,
    `Full text: ${fulltextWords(p)}`,
    p.isRetracted ? "⚠ RETRACTED" : null,
    p.paperType != null ? `Type: ${p.paperType}` : null,
    p.abstract != null ? `\nAbstract: ${p.abstract}` : null,
  ];
  return `paperId: ${p.paperId}\n${lines.filter(Boolean).join("\n")}`;
}

export function formatCorpusOverview(o: CorpusOverview): string {
  const lines = [
    `Total papers: ${o.totalPapers} (${o.fullText} full-text, ${o.abstractOnly} abstract-only)`,
    "",
    "Year distribution:",
    ...Object.entries(o.byYear)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 10)
      .map(([y, n]) => `  ${y}: ${n}`),
    "",
    `Journal tier distribution (${Object.entries(TIER_LABELS)
      .map(([tier, label]) => `tier${tier} = ${label}`)
      .join(", ")} journal quality):`,
    ...Object.entries(o.byJournalTier).map(([t, n]) => `  ${t}: ${n}`),
  ];
  if (o.topJournals.length > 0) {
    lines.push("", "Top journals (papers):", ...o.topJournals.map((j) => `  ${j.journal}: ${j.count}`));
  }
  return lines.join("\n");
}
