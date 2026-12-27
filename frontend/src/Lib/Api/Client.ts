import { apiUrl, authHeaders } from "@/Lib/Api/Base";
import { useAuthStore } from "@/Stores/AuthStore";
import { isAbortLike } from "@/Lib/Errors";
import { LocalizedError } from "@/Lib/I18n/Message";
import { runRefusalMessage } from "@/Lib/RunRefusal";
import { validationMessage } from "@/Lib/ValidationMessage";
import { zoteroCollectionInfoSchema, zoteroStatusSchema } from "@/Types/Zotero";
import {
  daemonAboutSchema,
  daemonDataDirStateSchema,
  daemonDiagnosticsExportSchema,
  daemonExitSchema,
  daemonLogsResponseSchema,
  daemonUpdateCheckSchema,
  type DaemonLogLevelFilter,
  type DaemonLogSource,
} from "@/Types/Daemon";
import { discourseSpansResponseSchema } from "@/Types/Discourse";
import { localModelsStatusSchema } from "@/Types/LocalModels";
import {
  pluginListResponseSchema,
  pluginMutationResponseSchema,
  type PluginAction,
} from "@/Types/Plugins";
import {
  mcpClientsActionResponseSchema,
  mcpClientsResponseSchema,
  type McpClientsAction,
} from "@/Types/McpSetup";
import { telemetryStatusSchema, type TelemetryAction } from "@/Types/Telemetry";
import { feedbackSchema, type FeedbackBody } from "@/Types/Feedback";
import type { LibraryDeletionImpact, PaperMention } from "@/Types/Library";
import { queryGroupSchema, type QueryGroupAction } from "@/Types/QueryHistory";
import type {
  ApiErrorPayload,
  CitationExportBody,
  CitationExportResponse,
  DeepResearchConfig,
  EmbeddingConfig,
  FollowUp,
  LibraryListResponse,
  LibrarySummary,
  LiteraturePreference,
  LlmProviderConfig,
  LlmRoleAssignments,
  ModelDiscoveryResponse,
  ModelTestBody,
  ModelTestResponse,
  NetworkBody,
  NetworkConfig,
  IngestionBody,
  PaperListResponse,
  PaperMetadata,
  PaperReadRequest,
  PaperReadResponse,
  PaperRelationResponse,
  PaperStatsResponse,
  QueryKind,
  QueryRequest,
  RerankerConfig,
  RecentQuery,
  RetrievalBody,
  SearchMode,
  RemovePaperResponse,
  SearchBody,
  SettingsHealthcheckBody,
  SettingsHealthcheckResponse,
  SettingsResponse,
  StoredSettings,
  ZoteroConfig,
  ZoteroStatus,
} from "@/Lib/Api/Types";

export class ApiError extends LocalizedError {
  /** 0 when no response came back at all. */
  readonly status: number;
  readonly payload: unknown;
  /**
   * The backend never answered: the request failed on the network, or the dev proxy answered for a
   * backend that is down or restarting (the backend's own errors always carry a message).
   */
  readonly unreachable: boolean;

  constructor(status: number, payload: unknown) {
    const message = readServerMessage(payload);
    const unreachable = status === 0 || (status >= 500 && message == null);
    // A run refused before it started, and an invalid request, are worded here in the interface language.
    super(
      unreachable
        ? { key: "errors.unreachable" }
        : (runRefusalMessage(payload) ??
            validationMessage(payload) ??
            message ?? { key: "errors.requestFailed", values: { status } }),
    );
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
    this.unreachable = unreachable;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Authorization")) {
    for (const [key, value] of Object.entries(authHeaders())) headers.set(key, value);
  }
  if (init.body != null && !headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(apiUrl(path), { ...init, headers });
  } catch (err) {
    // fetch rejects only when no response came back (the backend is unreachable) or it was aborted.
    if (isAbortLike(err)) throw err;
    throw new ApiError(0, null);
  }
  if (!response.ok) {
    if (response.status === 401) useAuthStore.getState().requireAuth();
    const payload = await readPayload(response);
    throw new ApiError(response.status, payload);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  getSettings: () => apiFetch<SettingsResponse>("/api/settings"),
  saveNetwork: (body: NetworkBody) =>
    apiFetch<NetworkConfig>("/api/settings/network", { method: "POST", body: JSON.stringify(body) }),
  saveZotero: (config: ZoteroConfig) =>
    apiFetch<ZoteroConfig>("/api/settings/zotero", { method: "POST", body: JSON.stringify(config) }),
  testZotero: (config: ZoteroConfig) =>
    apiFetch<ZoteroStatus>("/api/zotero", { method: "POST", body: JSON.stringify({ action: "status", config }) }),
  /** Version, commit hash, build metadata, core dependency versions, and local paths. */
  getDaemonAbout: async (signal?: AbortSignal) =>
    daemonAboutSchema.parse(await apiFetch<unknown>("/api/daemon/about", { signal })),
  /** Read-only check against GitHub Releases for a newer version (never downloads or installs). */
  checkDaemonUpdate: async (force = false, signal?: AbortSignal) =>
    daemonUpdateCheckSchema.parse(
      await apiFetch<unknown>(`/api/daemon/update-check${force ? "?force=true" : ""}`, { signal }),
    ),
  /** How the previous backend process ended when it did not exit cleanly (recorded by its supervisor), or null. */
  lastDaemonExit: async () => daemonExitSchema.nullable().parse(await apiFetch<unknown>("/api/daemon/last-exit")),
  dismissDaemonExit: () =>
    apiFetch<{ ok: true }>("/api/daemon/last-exit", { method: "POST", body: JSON.stringify({ action: "dismiss" }) }),
  getDaemonLogs: async (
    opts: { source: DaemonLogSource; level: DaemonLogLevelFilter; limit?: number },
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({
      source: opts.source,
      level: opts.level,
      limit: String(opts.limit ?? 200),
    });
    return daemonLogsResponseSchema.parse(await apiFetch<unknown>(`/api/daemon/logs?${params}`, { signal }));
  },
  exportDaemonDiagnostics: async () =>
    daemonDiagnosticsExportSchema.parse(await apiFetch<unknown>("/api/daemon/logs?export=true")),
  /** Active vs configured data directory; changes apply on the next startup. */
  getDaemonDataDir: async (signal?: AbortSignal) =>
    daemonDataDirStateSchema.parse(await apiFetch<unknown>("/api/daemon/data-dir", { signal })),
  setDaemonDataDir: async (dataDir: string | null) =>
    daemonDataDirStateSchema.parse(
      await apiFetch<unknown>("/api/daemon/data-dir", { method: "POST", body: JSON.stringify({ dataDir }) }),
    ),
  /** Detect local AI assistants and configure CiteMine's MCP server entry. */
  getMcpClients: async (signal?: AbortSignal) =>
    mcpClientsResponseSchema.parse(await apiFetch<unknown>("/api/daemon/mcp-clients", { signal })),
  applyMcpClientsAction: async (body: McpClientsAction) =>
    mcpClientsActionResponseSchema.parse(
      await apiFetch<unknown>("/api/daemon/mcp-clients", { method: "POST", body: JSON.stringify(body) }),
    ),
  /** Runtime provider plugins: zero-restart discovery, .zip import, reload, enable/disable, and safe uninstall. */
  getPlugins: async (signal?: AbortSignal) =>
    pluginListResponseSchema.parse(await apiFetch<unknown>("/api/plugins", { signal })),
  mutatePlugins: async (body: Exclude<PluginAction, { action: "open_dir" }>) =>
    pluginMutationResponseSchema.parse(
      await apiFetch<unknown>("/api/plugins", { method: "POST", body: JSON.stringify(body) }),
    ),
  openPluginsDir: () =>
    apiFetch<{ pluginsDir: string }>("/api/plugins", {
      method: "POST",
      body: JSON.stringify({ action: "open_dir" }),
    }),
  importPluginZip: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return pluginMutationResponseSchema.parse(
      await apiFetch<unknown>("/api/plugins/import", { method: "POST", body: form }),
    );
  },
  /** Diagnostic data and error reports: the switch, the notice and the page's events. */
  telemetryStatus: async (signal?: AbortSignal) =>
    telemetryStatusSchema.parse(await apiFetch<unknown>("/api/telemetry", { signal })),
  telemetryAction: async (body: TelemetryAction) =>
    telemetryStatusSchema.parse(await apiFetch<unknown>("/api/telemetry", { method: "POST", body: JSON.stringify(body) })),
  /** Ratings of a run's answer or report and of its follow-up turns. */
  listFeedback: async (queryId: string, signal?: AbortSignal) =>
    feedbackSchema.array().parse(await apiFetch<unknown>(`/api/feedback/${encodeURIComponent(queryId)}`, { signal })),
  submitFeedback: async (body: FeedbackBody) =>
    feedbackSchema.parse(await apiFetch<unknown>("/api/feedback", { method: "POST", body: JSON.stringify(body) })),
  /** The saved connection: is the local API answering, and the Debug Bridge (null: no token)? */
  zoteroStatus: async () =>
    zoteroStatusSchema.parse(
      await apiFetch<unknown>("/api/zotero", { method: "POST", body: JSON.stringify({ action: "status" }) }),
    ),
  zoteroCollections: async () =>
    zoteroCollectionInfoSchema
      .array()
      .parse(
        await apiFetch<unknown>("/api/zotero", { method: "POST", body: JSON.stringify({ action: "collections" }) }),
      ),
  cancelZoteroTask: (taskId: string) =>
    apiFetch<void>(`/api/zotero/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" }),
  saveLlmProviders: (providers: LlmProviderConfig[]) =>
    apiFetch<LlmProviderConfig[]>("/api/settings/providers", { method: "POST", body: JSON.stringify(providers) }),
  saveLlmRoles: (assignments: LlmRoleAssignments) =>
    apiFetch<LlmRoleAssignments>("/api/settings/llm", { method: "POST", body: JSON.stringify(assignments) }),
  saveEmbedding: (config: EmbeddingConfig) =>
    apiFetch<EmbeddingConfig>("/api/settings/embedding", { method: "POST", body: JSON.stringify(config) }),
  saveReranker: (config: RerankerConfig) =>
    apiFetch<RerankerConfig>("/api/settings/reranker", { method: "POST", body: JSON.stringify(config) }),
  saveSearch: (body: SearchBody) =>
    apiFetch<SearchBody>("/api/settings/search", { method: "POST", body: JSON.stringify(body) }),
  saveRetrieval: (body: RetrievalBody) =>
    apiFetch<RetrievalBody>("/api/settings/retrieval", { method: "POST", body: JSON.stringify(body) }),
  saveIngestion: (body: IngestionBody) =>
    apiFetch<IngestionBody>("/api/settings/ingestion", { method: "POST", body: JSON.stringify(body) }),
  saveDeepResearch: (config: DeepResearchConfig) =>
    apiFetch<DeepResearchConfig>("/api/settings/deepResearch", { method: "POST", body: JSON.stringify(config) }),
  discoverModels: (provider: LlmProviderConfig) =>
    apiFetch<ModelDiscoveryResponse>("/api/settings/models", {
      method: "POST",
      body: JSON.stringify({ provider }),
    }),
  testModel: (body: ModelTestBody, signal?: AbortSignal) =>
    apiFetch<ModelTestResponse>("/api/settings/test-model", { method: "POST", body: JSON.stringify(body), signal }),
  healthcheck: (
    targets: string[],
    opts?: Omit<SettingsHealthcheckBody, "targets">,
    signal?: AbortSignal,
  ) =>
    apiFetch<SettingsHealthcheckResponse>("/api/settings/healthcheck", {
      method: "POST",
      body: JSON.stringify({ targets, ...opts }),
      signal,
    }),
  listPresets: () =>
    apiFetch<string[]>("/api/settings/presets", { method: "POST", body: JSON.stringify({ action: "list" }) }),
  getPreset: (name: string) =>
    apiFetch<StoredSettings>("/api/settings/presets", {
      method: "POST",
      body: JSON.stringify({ action: "get", name }),
    }),
  applyPreset: (name: string, data: StoredSettings, keepCredentials = true) =>
    apiFetch<StoredSettings>("/api/settings/presets", {
      method: "POST",
      body: JSON.stringify({ action: "apply", name, data, keepCredentials }),
    }),
  savePreset: (name: string, data: StoredSettings) =>
    apiFetch<{ saved: string }>("/api/settings/presets", {
      method: "POST",
      body: JSON.stringify({ action: "save", name, data }),
    }),
  deletePreset: (name: string) =>
    apiFetch<{ deleted: string }>("/api/settings/presets", {
      method: "POST",
      body: JSON.stringify({ action: "delete", name }),
    }),
  /** One page of the run history, newest first. */
  listQueries: (
    page: {
      limit: number;
      offset?: number;
      search?: string;
      groupId?: string;
      kind?: QueryKind;
      beforeId?: string;
      beforeCreatedAt?: string;
      preview?: boolean;
    },
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ limit: String(page.limit), offset: String(page.offset ?? 0) });
    if (page.search != null && page.search !== "") params.set("search", page.search);
    if (page.groupId != null && page.groupId !== "") params.set("groupId", page.groupId);
    if (page.kind != null) params.set("kind", page.kind);
    if (page.beforeId != null && page.beforeCreatedAt != null) {
      params.set("beforeId", page.beforeId);
      params.set("beforeCreatedAt", page.beforeCreatedAt);
    }
    if (page.preview === true) params.set("preview", "true");
    return apiFetch<RecentQuery[]>(`/api/queries?${params}`, { signal });
  },
  listQueryGroups: async (signal?: AbortSignal) =>
    queryGroupSchema.array().parse(await apiFetch<unknown>("/api/queries/groups", { signal })),
  changeQueryGroup: async (action: QueryGroupAction) =>
    queryGroupSchema
      .nullable()
      .parse(await apiFetch<unknown>("/api/queries/groups", { method: "POST", body: JSON.stringify(action) })),
  assignQueryGroup: (id: string, groupId: string | null) =>
    apiFetch<void>(`/api/queries/${encodeURIComponent(id)}/group`, {
      method: "POST",
      body: JSON.stringify({ groupId }),
    }),
  deleteQuery: (id: string) => apiFetch<void>(`/api/queries/${encodeURIComponent(id)}/delete`, { method: "POST" }),
  getQuery: (queryId: string) =>
    apiFetch<{
      question: string;
      searchMode: SearchMode;
      status: string;
      duration?: number | null;
      /** The searched library, or the ingest target when the scope is every library (null: none). */
      libraryId: string | null;
      libraryScope: "library" | "all";
      /** Evidence listed without a generated answer. */
      listOnly: boolean;
      /** Which papers the online search favored. */
      preference: LiteraturePreference;
      /** The papers the question cites with @. */
      mentions: PaperMention[];
    }>(`/api/queries/${encodeURIComponent(queryId)}`),
  startQuery: (body: QueryRequest, signal?: AbortSignal) =>
    fetch(apiUrl("/api/queries"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
      signal,
    }),
  cancelQuery: (queryId: string) => apiFetch<void>(`/api/queries/${queryId}/cancel`, { method: "POST" }),
  exportCitations: (body: CitationExportBody) =>
    apiFetch<CitationExportResponse>("/api/papers/citations", { method: "POST", body: JSON.stringify(body) }),
  listFollowUps: (queryId: string) => apiFetch<FollowUp[]>(`/api/queries/${encodeURIComponent(queryId)}/followups`),
  cancelFollowUp: (queryId: string, followUpId: string) =>
    apiFetch<void>(`/api/queries/${encodeURIComponent(queryId)}/followups/${encodeURIComponent(followUpId)}/cancel`, {
      method: "POST",
    }),
  resumeDr: (queryId: string) =>
    apiFetch<{ queryId: string }>(`/api/queries/${encodeURIComponent(queryId)}/resume`, { method: "POST" }),
  respondToDr: (queryId: string, interactionId: string, response: unknown) =>
    apiFetch<void>(`/api/queries/${queryId}/respond`, {
      method: "POST",
      body: JSON.stringify({ interactionId, response }),
    }),
  listPapers: (params: URLSearchParams = new URLSearchParams()) => {
    // Not params.size: Safari before 17 has none, and the query would be dropped.
    const query = params.toString();
    return apiFetch<PaperListResponse>(`/api/papers${query !== "" ? `?${query}` : ""}`);
  },
  getPaperStats: (libraryId?: string) =>
    apiFetch<PaperStatsResponse>(
      libraryId == null ? "/api/papers/stats" : `/api/papers/stats?libraryId=${encodeURIComponent(libraryId)}`,
    ),
  /** Where the local models are and how their download is going. */
  localModels: async (signal?: AbortSignal) =>
    localModelsStatusSchema.parse(await apiFetch<unknown>("/api/local-models", { signal })),
  /** Start the local-model download, or retry it after a failure. */
  downloadLocalModels: async () =>
    localModelsStatusSchema.parse(
      await apiFetch<unknown>("/api/local-models", { method: "POST", body: JSON.stringify({ action: "download" }) }),
    ),
  /** The labelled sentences of an evidence passage (empty when it has none). */
  discourseSpans: async (contextId: string) =>
    discourseSpansResponseSchema.parse(
      await apiFetch<unknown>(`/api/discourse/spans/${encodeURIComponent(contextId)}`),
    ),
  getPaper: (paperId: string, libraryId?: string, signal?: AbortSignal) =>
    apiFetch<PaperMetadata>(
      `/api/papers/${encodeURIComponent(paperId)}${libraryId == null ? "" : `?libraryId=${encodeURIComponent(libraryId)}`}`,
      { signal },
    ),
  readPaper: (body: PaperReadRequest, signal?: AbortSignal) =>
    apiFetch<PaperReadResponse>("/api/papers/read", {
      method: "POST",
      body: JSON.stringify(body),
      signal,
    }),
  getPaperReferences: (
    paperId: string,
    direction: "references" | "citations",
    limit = 20,
    signal?: AbortSignal,
  ) =>
    apiFetch<PaperRelationResponse>(
      `/api/papers/${encodeURIComponent(paperId)}/references?direction=${direction}&limit=${encodeURIComponent(String(limit))}`,
      { signal },
    ),
  getSimilarPapers: (paperId: string, limit = 10, signal?: AbortSignal) =>
    apiFetch<PaperRelationResponse>(
      `/api/papers/${encodeURIComponent(paperId)}/similar?limit=${encodeURIComponent(String(limit))}`,
      { signal },
    ),
  removePaper: (paperId: string, libraryId: string) =>
    apiFetch<RemovePaperResponse>("/api/papers/remove", {
      method: "POST",
      body: JSON.stringify({ paperId, libraryId }),
    }),
  cancelPaperTask: (taskId: string) =>
    apiFetch<void>(`/api/papers/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" }),
  listLibraries: () =>
    apiFetch<LibraryListResponse>("/api/libraries", { method: "POST", body: JSON.stringify({ action: "list" }) }),
  createLibrary: (displayName: string, description?: string) =>
    apiFetch<LibrarySummary>("/api/libraries", {
      method: "POST",
      body: JSON.stringify({ action: "create", displayName, description }),
    }),
  renameLibrary: (id: string, displayName: string) =>
    apiFetch<LibrarySummary>("/api/libraries", {
      method: "POST",
      body: JSON.stringify({ action: "rename", id, displayName }),
    }),
  deleteLibrary: (id: string) =>
    apiFetch<{ deleted: string }>("/api/libraries", { method: "POST", body: JSON.stringify({ action: "delete", id }) }),
  /** What deleting the library would do to its papers and runs. */
  getLibraryDeletionImpact: (id: string) =>
    apiFetch<LibraryDeletionImpact>(`/api/libraries/${encodeURIComponent(id)}/deletion`),
  addPaperToLibrary: (paperId: string, libraryId: string) =>
    apiFetch<{ tagged: string; libraryId: string; added: boolean }>("/api/papers/add-to-library", {
      method: "POST",
      body: JSON.stringify({ paperId, libraryId }),
    }),
};

export async function readPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.includes("application/json")) return response.json();
  return response.text();
}

function readServerMessage(payload: unknown): string | null {
  if (typeof payload === "string") return payload.trim().length > 0 ? payload : null;
  if (payload != null && typeof payload === "object") {
    const p = payload as ApiErrorPayload;
    return p.detail ?? p.message ?? p.error ?? null;
  }
  return null;
}
