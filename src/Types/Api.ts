import { z } from "zod";
import type { CorpusOverview, LibraryAction, PaperMetadata } from "@/Types/Library";
export type { ZoteroConfig } from "@/Types/Settings";
export type { ZoteroStatus } from "@/Types/Zotero";
export type { FollowUp, FollowUpBody, FollowUpEvidence, FollowUpStatus } from "@/Types/FollowUp";
export type { LiteraturePreference, QueryKind } from "@/Types/Query";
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
  DatabaseProviderConfig,
  DownloadProviderConfig,
  FullTextGlobalConfig,
  FullTextProviderConfig,
  JournalQualityConfig,
  OcrConfig,
  OcrProviderConfig,
  OnlineSearchConfig,
  PdfSourceProviderConfig,
  ReferenceProviderConfig,
  SearchProviderConfig,
} from "@/Types/ProviderSettings";
import type {
  EmbeddingConfig,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  ModelDiscoveryBody,
  PresetAction,
  RerankerConfig,
  IngestionBody,
  RetrievalBody,
  RetrievalConfig,
  RuntimeSettings,
  SearchBody,
  SettingsHealthcheckBody,
  StoredSettings,
} from "@/Types/Settings";
import type { ProgressEvent } from "@/Types/Progress";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import type { ProviderCatalog } from "@/Types/ProviderCatalog";
import type { PluginInfo } from "@/Types/Plugins";
export type {
  DatabaseDescriptor,
  ProviderCatalog,
  ProviderFieldDescriptor,
  ProviderFieldKind,
  ProviderOrigin,
  ProviderUiDescriptor,
  ReferenceProviderDescriptor,
} from "@/Types/ProviderCatalog";
export type {
  PluginAction,
  PluginInfo,
  PluginListResponse,
  PluginMutationResponse,
  PluginRegisteredProviders,
  PluginStatus,
} from "@/Types/Plugins";

export type {
  CorpusOverview,
  DatabaseProviderConfig,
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
  ReferenceProviderConfig,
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
  /** The manual answer group; independent of the paper library. */
  groupId: string | null;
  /** Bounded matching text, only requested by the search dialog. */
  preview?: string;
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

export type { PaperListResponse, PaperMention } from "@/Types/Library";
export type { CitationExportBody, CitationExportResponse } from "@/Types/Library";

/** `relevance` ranks by how well a paper answers `q` (author, year, title words); without `q` all tie. */
export type PaperSortBy = "addedAt" | "title" | "year" | "citationCount" | "impactFactor" | "relevance";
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
  /** The libraries the paper is still in. None: it is deleted with its PDF at the daemon's next start. */
  libraryIds: string[];
}

const uploadPipelineResultSchema = z.object({
  workId: z.string(),
  status: z.enum(["ingested", "duplicate", "failed", "skipped", "abstract-only", "cancelled"]),
  contentHash: z.string().optional(),
  error: z.string().optional(),
  timings: z.object({ ingestMs: z.number() }).optional(),
  title: z.string().optional(),
});

/** The `upload_result` event: an upload's counts by outcome, and each paper's result. */
export const uploadResultEventSchema = z.object({
  total: z.number(),
  ingested: z.number(),
  duplicates: z.number(),
  failed: z.number(),
  abstractOnly: z.number(),
  /** Stopped before they were complete (the upload was cancelled); what they had written is rolled back. */
  cancelled: z.number(),
  results: z.array(uploadPipelineResultSchema),
});
export type UploadResultEvent = z.infer<typeof uploadResultEventSchema>;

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
  providerCatalog?: ProviderCatalog;
  plugins?: PluginInfo[];
};

export type HealthStatus = "ok" | "error" | "skipped";

/** Why a service was not probed or failed, for the client to word; `error` keeps the English detail. */
export type HealthReason =
  | "missing_base_url"
  | "no_match"
  | "rate_limited"
  | "timeout"
  | "tls_error"
  | "proxy_error"
  | "captive_portal"
  | "transient";

export interface HealthResult {
  service: string;
  /** Optional human-readable label (used by `targets: ["network"]`). */
  label?: string;
  status: HealthStatus;
  latencyMs?: number;
  error?: string;
  reason?: HealthReason;
  /** Native vector dimension detected when probing an embedding draft. */
  dimensions?: number;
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

export type { DiscoveredModel, ModelDiscoveryResponse, ModelTestResponse } from "@/Types/LlmDiagnostics";
export type { ModelTestBody, NetworkBody, NetworkConfig, NetworkProxyConfig } from "@/Types/Settings";
