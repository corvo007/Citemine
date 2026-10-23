import { getCrossRefWorksByDoi, searchCrossRef, normalizeCrossRefWork } from "@/Providers/Search/CrossRef";
import { getOpenAlexWorkByDoi } from "@/Providers/Search/OpenAlex";
import { paperToIngestionMetadata } from "@/Lib/PaperMetadata";
import {
  extractLayoutTitle,
  extractLeadingDoiCandidates,
  leadingPagesText,
  titleContains,
  titleSimilarity,
} from "@/Lib/LocalPdfIdentity";
import { log } from "@/Lib/Logger";
import type { ContentRegion, IngestionMetadata, NormalizedPaper } from "@/Types/Retrieval";

const MODULE = "LocalMetadata";
/** A printed DOI whose record shares almost no title tokens with the layout title is a cited DOI, not the article's. */
const DOI_TITLE_GUARD = 0.3;
/** Title search is only accepted on a near-exact token match; anything looser attaches a different paper. */
const TITLE_MATCH = 0.85;

/**
 * Bibliographic metadata for a locally uploaded PDF, recovered from the document itself:
 * the DOI printed in the front matter (Crossref + OpenAlex), else the layout title (Crossref search).
 * Returns null when neither route yields a confident match; the paper is then stored title-less as before.
 */
export async function resolveLocalMetadata(
  regions: readonly ContentRegion[],
  signal?: AbortSignal,
): Promise<IngestionMetadata | null> {
  const layoutTitle = extractLayoutTitle(regions);
  const candidates = extractLeadingDoiCandidates(leadingPagesText(regions));

  for (const doi of candidates) {
    const paper = await lookupByDoi(doi, signal);
    if (paper == null) continue;
    const similarity = layoutTitle == null ? null : titleSimilarity(layoutTitle, paper.title);
    if (similarity == null || similarity >= DOI_TITLE_GUARD) {
      log.info({ module: MODULE, doi, similarity }, "metadata resolved from printed DOI");
      return paperToIngestionMetadata(paper);
    }
    log.warn({ module: MODULE, doi, layoutTitle, recordTitle: paper.title }, "printed DOI does not match title");
  }

  if (layoutTitle == null) return null;
  const paper = await lookupByTitle(layoutTitle, signal);
  if (paper == null) {
    log.info({ module: MODULE, layoutTitle, candidates }, "no confident metadata match");
    return null;
  }
  log.info({ module: MODULE, layoutTitle, doi: paper.doi }, "metadata resolved from title search");
  return paperToIngestionMetadata(paper);
}

async function lookupByDoi(doi: string, signal?: AbortSignal): Promise<NormalizedPaper | null> {
  const [crossref, openalex] = await Promise.allSettled([
    getCrossRefWorksByDoi([doi], signal).then((papers) => papers[0] ?? null),
    getOpenAlexWorkByDoi(doi, signal),
  ]);
  signal?.throwIfAborted();
  return mergeRecords(settled(crossref, "crossref", doi), settled(openalex, "openalex", doi));
}

/** Crossref is the registrar record; OpenAlex adds what Crossref rarely deposits (abstract, PMID, OA status). */
function mergeRecords(cr: NormalizedPaper | null, oa: NormalizedPaper | null): NormalizedPaper | null {
  if (cr == null) return oa == null ? null : { ...oa, sources: ["openalex"] };
  if (oa == null) return { ...cr, sources: ["crossref"] };
  return {
    ...cr,
    abstract: cr.abstract ?? oa.abstract,
    pmid: oa.pmid ?? cr.pmid,
    pmcid: oa.pmcid ?? cr.pmcid,
    isOpenAccess: oa.isOpenAccess ?? cr.isOpenAccess,
    language: cr.language ?? oa.language,
    isRetracted: cr.isRetracted || oa.isRetracted,
    citationCount: Math.max(cr.citationCount ?? 0, oa.citationCount ?? 0),
    sources: ["crossref", "openalex"],
  };
}

function settled(
  result: PromiseSettledResult<NormalizedPaper | null>,
  provider: string,
  doi: string,
): NormalizedPaper | null {
  if (result.status === "fulfilled") return result.value;
  if (result.reason instanceof Error && result.reason.name === "AbortError") throw result.reason;
  log.warn({ module: MODULE, provider, doi, err: result.reason }, "DOI lookup failed");
  return null;
}

async function lookupByTitle(title: string, signal?: AbortSignal): Promise<NormalizedPaper | null> {
  let hits;
  try {
    hits = await searchCrossRef(title, 5, signal);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    log.warn({ module: MODULE, title, err: error }, "title search failed");
    return null;
  }
  let best: { paper: NormalizedPaper; similarity: number } | null = null;
  for (const hit of hits) {
    const paper = normalizeCrossRefWork(hit);
    const similarity = titleSimilarity(title, paper.title);
    const accepted = similarity >= TITLE_MATCH || titleContains(title, paper.title);
    if (accepted && (best == null || similarity > best.similarity)) best = { paper, similarity };
  }
  if (best == null) return null;
  if (best.paper.doi == null) return { ...best.paper, sources: ["crossref"] };
  const openalex = await Promise.allSettled([getOpenAlexWorkByDoi(best.paper.doi, signal)]);
  signal?.throwIfAborted();
  return mergeRecords(best.paper, settled(openalex[0], "openalex", best.paper.doi));
}
