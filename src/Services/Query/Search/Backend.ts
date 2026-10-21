import { ftsSearch, ftsEntitySearch, annSearch } from "@/Services/Query/LocalRetrieval";
import type { CandidateEvidence } from "@/Types/Query";
import type { ConceptGroups } from "@/Lib/LexicalConcepts";
import type { Tracer } from "@/Lib/Pipeline/Tracer";

/** Unified backend boundary for the overlapped quick-search pipeline. */
export async function selectedLexicalSearch(
  phrases: string[],
  limit: number,
  libraryId: string,
  concepts?: ConceptGroups,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  signal?.throwIfAborted();
  return ftsSearch(phrases, limit, libraryId, concepts);
}

export async function selectedEntitySearch(
  concepts: ConceptGroups,
  limit: number,
  libraryId: string,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  signal?.throwIfAborted();
  return ftsEntitySearch(concepts, limit, libraryId);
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
