import { db, sqlite } from "@/DB/Client";
import { contexts, works } from "@/DB/Schema";
import type { CandidateEvidence, MetadataFallback, SseEventType } from "@/Types/Query";
import { inArray } from "drizzle-orm";

type SseWriter = (event: SseEventType, data: unknown) => void;

export interface DocMeta {
  title: string | null;
  authors: string | null;
  year: number | null;
  journal: string | null;
  doi: string | null;
  sourceQuality: number | null;
  citationCount: number | null;
  isRetracted: number | null;
}

export function loadDocMetadata(candidates: CandidateEvidence[]): Map<string, DocMeta> {
  const workIds = [...new Set(candidates.map((c) => c.workId))];
  if (workIds.length === 0) return new Map();

  const rows = db
    .select({
      id: works.id,
      title: works.title,
      authors: works.authors,
      year: works.year,
      journal: works.journal,
      doi: works.doi,
      sourceQuality: works.sourceQuality,
      citationCount: works.citationCount,
      isRetracted: works.isRetracted,
    })
    .from(works)
    .where(inArray(works.id, workIds))
    .all();

  return new Map(
    rows.map((r) => [
      r.id,
      {
        title: r.title,
        authors: r.authors,
        year: r.year,
        journal: r.journal,
        doi: r.doi,
        sourceQuality: r.sourceQuality,
        citationCount: r.citationCount,
        isRetracted: r.isRetracted,
      },
    ]),
  );
}

export function persistAndStreamEvidence(
  queryId: string,
  topK: CandidateEvidence[],
  docMeta: Map<string, DocMeta>,
  metadataFallbacks: MetadataFallback[],
  write: SseWriter,
): void {
  const insertContexts = sqlite.transaction(() => {
    for (const candidate of topK) {
      const contextId = `ctx-${candidate.objectId}`;
      const doc = docMeta.get(candidate.workId);
      const score = Math.round((candidate.rerankScore ?? candidate.rrfScore) * 10000);

      db.insert(contexts)
        .values({
          queryId,
          id: contextId,
          summary: candidate.content.slice(0, 500),
          score,
          sourceText: candidate.content,
          docTitle: doc?.title ?? null,
          docAuthors: doc?.authors ?? null,
          docYear: doc?.year ?? null,
          docJournal: doc?.journal ?? null,
          docDoi: doc?.doi ?? null,
          docSourceQuality: doc?.sourceQuality ?? null,
          docCitationCount: doc?.citationCount ?? null,
          docIsRetracted: doc?.isRetracted ?? null,
          fullTextAvailable: 1,
        })
        .run();
    }

    for (const [i, fb] of metadataFallbacks.entries()) {
      const contextId = `meta-${i + 1}`;
      db.insert(contexts)
        .values({
          queryId,
          id: contextId,
          summary: fb.abstract.slice(0, 500),
          score: 0,
          sourceText: fb.abstract,
          docTitle: fb.title,
          docAuthors: fb.authors.length > 0 ? JSON.stringify(fb.authors) : null,
          docYear: fb.year,
          docJournal: fb.journal,
          docDoi: fb.doi,
          docSourceQuality: null,
          docCitationCount: null,
          docIsRetracted: null,
          fullTextAvailable: 0,
        })
        .run();
    }
  });

  insertContexts();

  // SSE push after persistence (so client GET can also retrieve)
  for (const candidate of topK) {
    const contextId = `ctx-${candidate.objectId}`;
    const doc = docMeta.get(candidate.workId);
    const authors = doc?.authors !== null && doc?.authors !== undefined ? (JSON.parse(doc.authors) as string[]) : null;

    write("evidence", {
      contextId,
      summary: candidate.content.slice(0, 500),
      score: candidate.rerankScore ?? candidate.rrfScore,
      sourceText: candidate.content,
      docTitle: doc?.title ?? null,
      docAuthors: authors,
      docYear: doc?.year ?? null,
      fullTextAvailable: true,
      media: [],
    });
  }

  for (const [i, fb] of metadataFallbacks.entries()) {
    write("evidence", {
      contextId: `meta-${i + 1}`,
      summary: fb.abstract.slice(0, 500),
      score: 0,
      sourceText: fb.abstract,
      docTitle: fb.title,
      docAuthors: fb.authors.length > 0 ? fb.authors : null,
      docYear: fb.year,
      fullTextAvailable: false,
      media: [],
    });
  }
}
