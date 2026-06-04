import type { PaperMetadata } from "@/Types/Library";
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
  LlmProviderConfig,
  LlmRoleAssignments,
  ModelDiscoveryBody,
  RuntimeSettings,
  SettingsHealthcheckBody,
} from "@/Types/Settings";

export type { LlmProviderConfig, LlmRoleAssignments, ModelDiscoveryBody, RuntimeSettings, SettingsHealthcheckBody };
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
  searchMode: SearchMode;
  status: QueryStatus;
  createdAt: string | null;
  completedAt: string | null;
  duration: number | null;
  isRunning: boolean;
}

export type PaperListResponse = {
  papers: PaperMetadata[];
  total: number;
  limit: number;
  offset: number;
};

export type SettingsResponse = RuntimeSettings & {
  reindexRequired: boolean;
};

export type HealthStatus = "ok" | "error" | "skipped";

export interface HealthResult {
  service: string;
  status: HealthStatus;
  latencyMs?: number;
  error?: string;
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
