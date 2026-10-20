import { ftsSearch, ftsEntitySearch, annSearch } from "@/Services/Query/LocalRetrieval";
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
  return ftsSearch(phrases, limit, libraryId, coreEntities);
}

export async function selectedEntitySearch(
  entities: string[],
  limit: number,
  libraryId: string,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  signal?.throwIfAborted();
  return ftsEntitySearch(entities, limit, libraryId);
}

export async function selectedAnnSearch(
  texts: string[],
  limit: number,
  libraryId: string,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
  return annSearch(texts, limit, libraryId, signal, tracer);
}
