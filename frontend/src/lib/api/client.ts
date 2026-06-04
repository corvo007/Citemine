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
  QueryRequest,
  RerankerConfig,
  RecentQuery,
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
    apiFetch<RecentQuery[]>(libraryId == null ? "/api/queries" : `/api/queries?libraryId=${encodeURIComponent(libraryId)}`),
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
