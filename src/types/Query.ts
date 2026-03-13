import type { ObjectType, SourceMode, ViewType } from "@/Types/Retrieval";

/** Search mode */
export type SearchMode = "local" | "online" | "hybrid";

/** Query lifecycle status */
export type QueryStatus = "queued" | "searching" | "answering" | "done" | "error";

/** LLM-expanded query plan */
export interface QueryPlan {
  originalQuestion: string;
  /** Question with filtering instructions stripped (safe for answer LLM) */
  cleanedQuestion: string;
  rewrites: string[];
  keyphrases: string[];
  keywords: string[];
  /** Filters extracted from natural language (e.g. "只看顶刊" → minSourceQuality: 1) */
  suggestedFilters?: QueryFilters;
}

/** Retrieval strategy identifier */
export type RetrievalStrategy = "fts" | "ann" | "visual";

/** A candidate evidence item from retrieval */
export interface CandidateEvidence {
  viewId: string;
  objectId: string;
  workId: string;
  objectType: ObjectType;
  viewType: ViewType;
  content: string;
  pageNum: number | null;
  caption: string | null;
  sourceMode: SourceMode;
  strategy: RetrievalStrategy;
  rank: number;
  rrfScore: number;
  rerankScore: number | null;
}

/** Metadata from a high-ranked paper whose full text could not be obtained */
export interface MetadataFallback {
  title: string;
  abstract: string;
  authors: string[];
  year: number | null;
  journal: string | null;
  doi: string | null;
  rank: number;
}

/** Result of the online search pipeline */
export interface OnlineSearchResult {
  ingested: string[];
  metadataFallbacks: MetadataFallback[];
}

/** Query filters (metadata-level) */
export interface QueryFilters {
  minYear?: number;
  maxYear?: number;
  minCitationCount?: number;
  /** Coarse quality tier: 1=top, 2=high, 3=medium, 4=low */
  minSourceQuality?: number;
  /** Minimum IF — requires easyScholar */
  minImpactFactor?: number;
  /** Max SCI quartile to include (e.g. "Q2" includes Q1+Q2) — requires easyScholar */
  maxSciQuartile?: "Q1" | "Q2" | "Q3" | "Q4";
  /** Exclude 中科院预警期刊 — requires easyScholar */
  excludeWarned?: boolean;
  excludeRetracted?: boolean;
}

/** SSE event types */
export type SseEventType = "status" | "evidence" | "answer_delta" | "answer" | "error" | "done";

/** Query progress (in-memory, not persisted) */
export interface QueryProgress {
  queryId: string;
  status: QueryStatus;
  step: string;
  startedAt: number;
  timings: Record<string, number>;
}

/** SSE status event payload */
export interface SseStatusEvent {
  step: string;
  detail: string;
  elapsedMs: number;
}

/** SSE evidence event payload */
export interface SseEvidenceEvent {
  contextId: string;
  summary: string;
  score: number;
  sourceText: string | null;
  docTitle: string | null;
  docAuthors: string[] | null;
  docYear: number | null;
  fullTextAvailable: boolean;
  media: Array<{
    mediaType: string;
    filePath: string | null;
    tableMarkdown: string | null;
    description: string | null;
  }>;
}
