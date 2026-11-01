import type { CorpusOverview, LibraryAction, PaperMetadata } from "@/Types/Library";
export type { ZoteroConfig } from "@/Types/Settings";
export type { ZoteroStatus } from "@/Types/Zotero";
export type { FollowUp, FollowUpBody, FollowUpEvidence, FollowUpStatus } from "@/Types/FollowUp";
import type {
  QueryBody,
  QueryStatus,
  SearchMode,
  SseEvidenceEvent,
  SseEventType,
  SseStatusEvent,
  StatusStep,
} from "@/Types/Query";
import type {
  DownloadProviderConfig,
  EmbeddingConfig,
  FullTextGlobalConfig,
  FullTextProviderConfig,
  JournalQualityConfig,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  ModelDiscoveryBody,
  OcrConfig,
  OcrProviderConfig,
  OnlineSearchConfig,
  PdfSourceProviderConfig,
  PresetAction,
  RerankerConfig,
  IngestionBody,
  RetrievalBody,
  RetrievalConfig,
  RuntimeSettings,
  SearchBody,
  SearchProviderConfig,
  SettingsHealthcheckBody,
  StoredSettings,
} from "@/Types/Settings";
import type { ProgressEvent } from "@/Types/Progress";
import type { DeepResearchConfig } from "@/Types/DeepResearch";

export type {
  CorpusOverview,
  DeepResearchConfig,
  DownloadProviderConfig,
  EmbeddingConfig,
  FullTextGlobalConfig,
  FullTextProviderConfig,
  JournalQualityConfig,
  LibraryAction,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  ModelDiscoveryBody,
  OcrConfig,
  OcrProviderConfig,
  OnlineSearchConfig,
  PdfSourceProviderConfig,
  PresetAction,
  RerankerConfig,
  IngestionBody,
  RetrievalBody,
  RetrievalConfig,
  RuntimeSettings,
  SearchBody,
  SearchProviderConfig,
  SettingsHealthcheckBody,
  StoredSettings,
  ProgressEvent,
};
export type { PaperMetadata };
export type {
  QueryBody as QueryRequest,
  QueryStatus,
  SearchMode,
  SseEvidenceEvent,
  SseEventType,
  SseStatusEvent,
  StatusStep,
};

export interface ApiErrorPayload {
  error?: string;
  message?: string;
  detail?: string;
  code?: string;
  requestId?: string;
  retryable?: boolean;
  provider?: string;
  details?: Record<string, unknown>;
}

export interface RecentQuery {
  id: string;
  question: string;
  /** Generated from the question; null until generated, or when generating failed. */
  title: string | null;
  searchMode: SearchMode;
  /** null for a search over every library that ingested nothing (see libraryScope). */
  libraryId: string | null;
  /** "all" when the query searched every library; libraryId is then where online papers were ingested. */
  libraryScope: "library" | "all";
  status: QueryStatus;
  createdAt: string | null;
  completedAt: string | null;
  duration: number | null;
  isRunning: boolean;
}

export type { PaperListResponse } from "@/Types/Library";
export type { CitationExportBody, CitationExportResponse } from "@/Types/Library";

export type PaperSortBy = "title" | "year" | "citationCount" | "impactFactor";
export type PaperSortDir = "asc" | "desc";
export type PaperFullTextFilter = "all" | "true" | "false";

export interface PaperSourceBreakdown {
  mode: string | null;
  count: number;
}

export interface PaperStatsResponse {
  overview: CorpusOverview;
  sources: PaperSourceBreakdown[];
}

export interface PaperReadRequest {
  paperId: string;
  startChunk: number;
  endChunk: number;
  libraryId?: string;
}

export interface PaperChunk {
  objectId: string;
  paperId: string;
  chunkIndex: number;
  /** Section named in the passage's stored header; null when the header names none. */
  section: string | null;
  content: string;
  objectType: string | null;
  paperTitle: string;
  authors: string[];
  journal: string;
  year: number;
  doi: string | null;
}

export interface PaperReadResponse {
  chunks: PaperChunk[];
}

/** A candidate already in CiteMine: the work ingest_papers would add to a library. */
export interface CorpusMatch {
  paperId: string;
  fullText: boolean;
}

export interface RelatedPaper {
  candidateId: string;
  /** Set when the paper is already in CiteMine. */
  inCorpus: CorpusMatch | null;
  doi?: string | null;
  s2Id?: string | null;
  title: string;
  authors: string[];
  year: number | null;
  journal: string | null;
  citationCount: number | null;
  isOpenAccess: boolean;
  abstract: string | null;
}

export interface PaperRelationResponse {
  papers: RelatedPaper[];
}

export interface RemovePaperResponse {
  removed: string;
}

export interface UploadPipelineResult {
  workId: string;
  status: "ingested" | "duplicate" | "failed" | "skipped" | "abstract-only" | "cancelled";
  contentHash?: string;
  error?: string;
  timings?: { ingestMs: number };
  title?: string;
}

export interface UploadResultEvent {
  total: number;
  ingested: number;
  duplicates: number;
  failed: number;
  abstractOnly: number;
  cancelled: number;
  results: UploadPipelineResult[];
}

export interface LibrarySummary {
  id: string;
  displayName: string;
  description: string | null;
  origin: "user" | "deep_research";
  createdAt: string | null;
  lastAccessedAt: string | null;
  zoteroSyncVersion: number | null;
  zoteroServerId: string | null;
  /** The Zotero collection the sync version follows; null with a version = the whole Zotero library. */
  zoteroCollectionKey: string | null;
  /** When the sync version was last recorded (ISO 8601); null = never synced. */
  zoteroSyncedAt: string | null;
  paperCount: number;
}

export interface LibraryListResponse {
  libraries: LibrarySummary[];
}

export type SettingsResponse = RuntimeSettings & {
  reindexRequired: boolean;
};

export type HealthStatus = "ok" | "error" | "skipped";

/** Why a service was not probed or could not be, for the client to word; `error` keeps the English. */
export type HealthReason = "no_probe" | "missing_base_url" | "not_probed" | "no_match";

export interface HealthResult {
  service: string;
  status: HealthStatus;
  latencyMs?: number;
  error?: string;
  reason?: HealthReason;
}

export interface SettingsHealthcheckResponse {
  results: HealthResult[];
  summary: {
    total: number;
    ok: number;
    error: number;
    skipped: number;
  };
}

export interface DiscoveredModel {
  id: string;
  name: string;
}

export interface ModelDiscoveryResponse {
  models: DiscoveredModel[];
}
