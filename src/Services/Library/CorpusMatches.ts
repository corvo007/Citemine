import type { CorpusMatch } from "@/Types/Api";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";
import { findExistingWork } from "@/Services/Ingestion/IngestionRepository";
import { batchGetPaperMetadata } from "./PaperRepository";

/**
 * Search, reference and recommendation candidates that are already in CiteMine, matched by DOI or
 * title fingerprint as ingestion matches them: a work with full text first (ingestion reuses it),
 * else an abstract-only one (ingestion tries its full text again).
 */
export function findCorpusMatches(papers: NormalizedPaper[]): Map<NormalizedPaper, CorpusMatch> {
  const workIds = new Map<NormalizedPaper, string>();
  for (const paper of papers) {
    const doi = paper.doi ?? null;
    const fingerprint = computeTitleFingerprint(paper.title, paper.authors);
    const match =
      findExistingWork(doi, fingerprint) ?? findExistingWork(doi, fingerprint, { includeAbstractOnly: true });
    if (match != null) workIds.set(paper, match.id);
  }
  const metadata = batchGetPaperMetadata([...new Set(workIds.values())]);
  const matches = new Map<NormalizedPaper, CorpusMatch>();
  for (const [paper, paperId] of workIds) {
    const work = metadata.get(paperId);
    if (work != null) matches.set(paper, { paperId, fullText: work.fullTextAvailable });
  }
  return matches;
}
