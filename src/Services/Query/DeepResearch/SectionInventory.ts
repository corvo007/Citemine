import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { batchGetPaperSummaries } from "@/Services/Library/PaperRepository";
import type { PaperSummary, LibraryScope } from "@/Types/Library";
import type { QueryPlan } from "@/Types/Query";

/** Distinct papers listed for one section. Thirty is a page the writer can scan in one read. */
const INVENTORY_PAPERS = 30;
const TITLE_CHARS = 140;

export interface SectionInventoryTarget {
  title: string;
  direction: string;
  anchorPaperIds?: readonly string[];
}

function formatInventoryLine(paperId: string, paper: PaperSummary): string {
  const title = paper.title.length > TITLE_CHARS ? `${paper.title.slice(0, TITLE_CHARS)}…` : paper.title;
  const journal = paper.journal.length > 0 ? ` | ${paper.journal}` : "";
  return `- ${paperId} | ${paper.year}${journal} | ${title}`;
}

/**
 * The library papers whose text matches a section's thesis, as metadata only: paperId, year, journal,
 * title. Planned anchorPaperIds are pinned at the top so the writer reads them first; the remaining
 * papers fill in retrieval order. Carries no passages, so it cannot be cited directly.
 */
export async function buildSectionPaperInventory(
  section: SectionInventoryTarget,
  scope: LibraryScope,
  signal?: AbortSignal,
): Promise<string> {
  const pinnedIds: string[] = [];
  for (const id of section.anchorPaperIds ?? []) {
    const trimmed = id.trim();
    if (trimmed.length > 0 && !pinnedIds.includes(trimmed)) pinnedIds.push(trimmed);
  }
  const pinnedSet = new Set(pinnedIds);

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

  const retrievedIds: string[] = [];
  for (const candidate of candidates) {
    if (pinnedSet.has(candidate.workId) || retrievedIds.includes(candidate.workId)) continue;
    retrievedIds.push(candidate.workId);
    if (retrievedIds.length >= INVENTORY_PAPERS) break;
  }
  if (pinnedIds.length === 0 && retrievedIds.length === 0) return "";

  const metadata = batchGetPaperSummaries([...pinnedIds, ...retrievedIds]);
  const pinnedLines = pinnedIds.flatMap((id) => {
    const paper = metadata.get(id);
    return paper != null ? [formatInventoryLine(id, paper)] : [];
  });
  const retrievedLines = retrievedIds.flatMap((id) => {
    const paper = metadata.get(id);
    return paper != null ? [formatInventoryLine(id, paper)] : [];
  });

  if (pinnedLines.length === 0) return retrievedLines.join("\n");
  const blocks = [
    `Pinned anchor papers to read in depth (use read_paper / search_library with paperIds):`,
    ...pinnedLines,
  ];
  if (retrievedLines.length > 0) {
    blocks.push(``, `Additional matching library papers:`, ...retrievedLines);
  }
  return blocks.join("\n");
}
