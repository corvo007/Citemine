import { apiUrl } from "@/lib/api/base";
import type {
  ApiErrorPayload,
  EmbeddingConfig,
  LibraryListResponse,
  LibrarySummary,
  LlmProviderConfig,
  LlmRoleAssignments,
  ModelDiscoveryResponse,
  PaperListResponse,
  PaperMetadata,
  PaperReadRequest,
  PaperReadResponse,
  PaperRelationResponse,
  PaperStatsResponse,
  QueryRequest,
  RerankerConfig,
  RecentQuery,
  RemovePaperResponse,
  SettingsHealthcheckResponse,
  SettingsResponse,
} from "@/types/api";

export class ApiError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(status: number, payload: unknown) {
    super(readErrorMessage(status, payload));
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body != null && !headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(apiUrl(path), { ...init, headers });
  if (!response.ok) {
    const payload = await readPayload(response);
    throw new ApiError(response.status, payload);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  getSettings: () => apiFetch<SettingsResponse>("/api/settings"),
  saveLlmProviders: (providers: LlmProviderConfig[]) =>
    apiFetch<LlmProviderConfig[]>("/api/settings/providers", { method: "POST", body: JSON.stringify(providers) }),
  saveLlmRoles: (assignments: LlmRoleAssignments) =>
    apiFetch<LlmRoleAssignments>("/api/settings/llm", { method: "POST", body: JSON.stringify(assignments) }),
  saveEmbedding: (config: EmbeddingConfig) =>
    apiFetch<EmbeddingConfig>("/api/settings/embedding", { method: "POST", body: JSON.stringify(config) }),
  saveReranker: (config: RerankerConfig) =>
    apiFetch<RerankerConfig>("/api/settings/reranker", { method: "POST", body: JSON.stringify(config) }),
  discoverModels: (provider: LlmProviderConfig) =>
    apiFetch<ModelDiscoveryResponse>("/api/settings/models", {
      method: "POST",
      body: JSON.stringify({ provider }),
    }),
  healthcheck: (targets: string[]) =>
    apiFetch<SettingsHealthcheckResponse>("/api/settings/healthcheck", {
      method: "POST",
      body: JSON.stringify({ targets }),
    }),
  listQueries: (libraryId?: string) =>
    apiFetch<RecentQuery[]>(
      libraryId == null ? "/api/queries" : `/api/queries?libraryId=${encodeURIComponent(libraryId)}`,
    ),
  startQuery: (body: QueryRequest, signal?: AbortSignal) =>
    fetch(apiUrl("/api/queries"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }),
  cancelQuery: (queryId: string) => apiFetch<void>(`/api/queries/${queryId}/cancel`, { method: "POST" }),
  respondToDr: (queryId: string, interactionId: string, response: unknown) =>
    apiFetch<void>(`/api/queries/${queryId}/respond`, {
      method: "POST",
      body: JSON.stringify({ interactionId, response }),
    }),
  listPapers: (params: URLSearchParams = new URLSearchParams()) =>
    apiFetch<PaperListResponse>(`/api/papers${params.size > 0 ? `?${params.toString()}` : ""}`),
  getPaperStats: (libraryId?: string) =>
    apiFetch<PaperStatsResponse>(
      libraryId == null ? "/api/papers/stats" : `/api/papers/stats?libraryId=${encodeURIComponent(libraryId)}`,
    ),
  getPaper: (paperId: string, libraryId?: string) =>
    apiFetch<PaperMetadata>(
      `/api/papers/${encodeURIComponent(paperId)}${libraryId == null ? "" : `?libraryId=${encodeURIComponent(libraryId)}`}`,
    ),
  readPaper: (body: PaperReadRequest) =>
    apiFetch<PaperReadResponse>("/api/papers/read", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getPaperReferences: (paperId: string, direction: "references" | "citations", limit = 20) =>
    apiFetch<PaperRelationResponse>(
      `/api/papers/${encodeURIComponent(paperId)}/references?direction=${direction}&limit=${encodeURIComponent(String(limit))}`,
    ),
  getSimilarPapers: (paperId: string, limit = 10) =>
    apiFetch<PaperRelationResponse>(
      `/api/papers/${encodeURIComponent(paperId)}/similar?limit=${encodeURIComponent(String(limit))}`,
    ),
  removePaper: (paperId: string, libraryId?: string) =>
    apiFetch<RemovePaperResponse>("/api/papers/remove", {
      method: "POST",
      body: JSON.stringify({ paperId, libraryId }),
    }),
  cancelPaperTask: (taskId: string) =>
    apiFetch<void>(`/api/papers/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" }),
  listLibraries: () =>
    apiFetch<LibraryListResponse>("/api/libraries", { method: "POST", body: JSON.stringify({ action: "list" }) }),
  switchLibrary: (id: string) =>
    apiFetch<LibrarySummary>("/api/libraries", { method: "POST", body: JSON.stringify({ action: "switch", id }) }),
  createLibrary: (displayName: string, description?: string) =>
    apiFetch<LibrarySummary>("/api/libraries", {
      method: "POST",
      body: JSON.stringify({ action: "create", displayName, description }),
    }),
};

async function readPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.includes("application/json")) return response.json();
  return response.text();
}

function readErrorMessage(status: number, payload: unknown): string {
  if (typeof payload === "string" && payload.length > 0) return payload;
  if (payload != null && typeof payload === "object") {
    const p = payload as ApiErrorPayload;
    return p.detail ?? p.message ?? p.error ?? `Request failed (${status})`;
  }
  return `Request failed (${status})`;
}
