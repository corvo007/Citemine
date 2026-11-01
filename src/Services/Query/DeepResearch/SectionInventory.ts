import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { batchGetPaperSummaries } from "@/Services/Library/PaperRepository";
import type { OutlineSection } from "@/Types/DeepResearch";
import type { QueryPlan } from "@/Types/Query";
import type { LibraryScope } from "@/Types/Library";

/** Distinct papers listed for one section. Thirty is a page the writer can scan in one read. */
const INVENTORY_PAPERS = 30;
const TITLE_CHARS = 140;

/**
 * The library papers whose text matches a section's thesis, as metadata only: paperId, year, journal,
 * title. The section writer otherwise sees just the chunks its own two or three queries surface, and
 * in the BNCT run 62% of the 189 ingested papers were never cited
 * (docs/research/2026-10-24-dr-citation-breadth-review.md §4). The list carries no passages, so it
 * cannot be cited or copied into prose (lesson #69); the writer reads a paper with search_library
 * before citing it.
 */
export async function buildSectionPaperInventory(
  section: OutlineSection,
  scope: LibraryScope,
  signal?: AbortSignal,
): Promise<string> {
  const query = `${section.title}. ${section.direction}`;
  const plan: QueryPlan = {
    originalQuestion: query,
    cleanedQuestion: query,
    rewrites: [section.direction],
    keyphrases: [section.title],
    keywords: [],
    queryIntent: "factual",
  };
  const candidates = await localRetrieval(plan, { scope, signal, allCandidates: true });
  signal?.throwIfAborted();

  const paperIds: string[] = [];
  for (const candidate of candidates) {
    if (paperIds.includes(candidate.workId)) continue;
    paperIds.push(candidate.workId);
    if (paperIds.length >= INVENTORY_PAPERS) break;
  }
  if (paperIds.length === 0) return "";

  const metadata = batchGetPaperSummaries(paperIds);
  const lines = paperIds.flatMap((paperId) => {
    const paper = metadata.get(paperId);
    if (paper == null) return [];
    const title = paper.title.length > TITLE_CHARS ? `${paper.title.slice(0, TITLE_CHARS)}…` : paper.title;
    const journal = paper.journal.length > 0 ? ` | ${paper.journal}` : "";
    return [`- ${paperId} | ${paper.year}${journal} | ${title}`];
  });
  return lines.join("\n");
}
