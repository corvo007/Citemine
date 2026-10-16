import { ftsSearch, ftsEntitySearch, annSearch } from "@/Services/Query/LocalRetrieval";
import { elasticLexicalSearch, elasticEntitySearch } from "@/Services/Query/Search/ElasticBackend";
import { isElasticBackend } from "@/Services/Query/Search/ElasticClient";
import { withFreshElasticProjection } from "@/Services/Query/Search/ProjectionGuard";
import type { CandidateEvidence } from "@/Types/Query";
import type { Tracer } from "@/Lib/Pipeline/Tracer";

/** Unified backend boundary for the overlapped quick-search pipeline. */
export async function selectedLexicalSearch(
  phrases: string[],
  limit: number,
  libraryId: string,
  coreEntities?: string[],
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  signal?.throwIfAborted();
  if (!isElasticBackend()) return ftsSearch(phrases, limit, libraryId, coreEntities);
  return withFreshElasticProjection(
    () => elasticLexicalSearch(phrases, limit, { libraryIds: [libraryId] }, coreEntities, signal),
    signal,
  );
}

export async function selectedEntitySearch(
  entities: string[],
  limit: number,
  libraryId: string,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  signal?.throwIfAborted();
  if (!isElasticBackend()) return ftsEntitySearch(entities, limit, libraryId);
  return withFreshElasticProjection(
    () => elasticEntitySearch(entities, limit, { libraryIds: [libraryId] }, signal),
    signal,
  );
}

export async function selectedAnnSearch(
  texts: string[],
  limit: number,
  libraryId: string,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
  return annSearch(texts, limit, libraryId, signal, tracer, isElasticBackend());
}
