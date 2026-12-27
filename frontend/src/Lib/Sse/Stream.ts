import { fetchEventSource, type EventSourceMessage, type FetchEventSourceInit } from "@microsoft/fetch-event-source";
import { apiUrl, authHeaders } from "@/Lib/Api/Base";
import { ApiError, readPayload } from "@/Lib/Api/Client";
import { normalizeSseMessage, type SseEnvelope } from "@/Lib/Sse/Events";
import { SSE_EVENT_CONSUMERS } from "@/Lib/Sse/EventRegistry";
import { useAuthStore } from "@/Stores/AuthStore";
import type { FollowUpBody, QueryRequest } from "@/Lib/Api/Types";
import type { ExplainQueryScope } from "@/Types/Query";
import { querySnapshotSchema } from "@/Types/QueryReplay";
import type { ZoteroAction } from "@/Types/Zotero";

/** The Zotero actions that run as background tasks (status / collections answer at once). */
export type ZoteroTaskRequest = Extract<ZoteroAction, { action: "import" | "sync" | "export" }>;

export interface SseHandlers {
  onEvent: (event: SseEnvelope) => void;
  onError?: (error: unknown) => void;
  /** Restore persisted history atomically; subsequent live events still use onEvent. */
  onReplay?: (events: readonly SseEnvelope[]) => void;
  signal?: AbortSignal;
}

// Backend tasks survive disconnects (TaskRegistry), so never abort+restart the request when
// the tab is hidden — fetchEventSource's default visibilitychange handler would re-run the
// original request (re-POSTing a query/upload). openWhenHidden keeps the stream open instead.
const KEEP_OPEN = true;

function streamHeaders(extra?: Record<string, string>): Record<string, string> | undefined {
  const merged = { ...authHeaders(), ...extra };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

export function streamQuery(body: QueryRequest, handlers: SseHandlers): Promise<void> {
  return fetchEventSource(apiUrl("/api/queries"), {
    method: "POST",
    headers: streamHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
    ...observe(handlers),
  });
}

/**
 * Follow a run again. With `afterSeq` (the page's lastSeq) a Deep Research run's replay holds only the
 * events after it, and every text and reasoning row, which the live stream sent unnumbered.
 */
export function reconnectQuery(queryId: string, afterSeq: number | undefined, handlers: SseHandlers): Promise<void> {
  const params = new URLSearchParams();
  if (afterSeq != null && afterSeq > 0) params.set("after", String(afterSeq));
  if (handlers.onReplay != null) params.set("snapshot", "1");
  // Not params.size: Safari before 17 has none, and the query would be dropped.
  const query = params.toString();
  const suffix = query !== "" ? `?${query}` : "";
  return fetchEventSource(apiUrl(`/api/queries/${queryId}/stream${suffix}`), {
    method: "GET",
    headers: streamHeaders(),
    ...observe(handlers),
  });
}

/** Run a finished quick search again in place (same id); its answer and follow-ups are replaced. */
export function regenerateQuery(queryId: string, handlers: SseHandlers): Promise<void> {
  return postStream(`/api/queries/${encodeURIComponent(queryId)}/regenerate`, undefined, handlers);
}

/** Ask a follow-up on a finished run; the response is the turn's first observer. */
export function streamFollowUp(queryId: string, body: FollowUpBody, handlers: SseHandlers): Promise<void> {
  return postStream(`/api/queries/${encodeURIComponent(queryId)}/followups`, body, handlers);
}

/** Answer a turn's question again, replacing its answer and dropping the turns after it. */
export function regenerateFollowUp(queryId: string, followUpId: string, handlers: SseHandlers): Promise<void> {
  const path = `/api/queries/${encodeURIComponent(queryId)}/followups/${encodeURIComponent(followUpId)}/regenerate`;
  return postStream(path, undefined, handlers);
}

/** Stage 2 on-demand relevance explanation for deferred unread or unexplained Stage 1 passages. */
export function streamExplainPassages(queryId: string, scope: ExplainQueryScope, handlers: SseHandlers): Promise<void> {
  return postStream(`/api/queries/${encodeURIComponent(queryId)}/explain`, { scope }, handlers);
}

function postStream(
  path: string,
  body: FollowUpBody | { scope: "unread" | "missing" } | undefined,
  handlers: SseHandlers,
): Promise<void> {
  return fetchEventSource(apiUrl(path), {
    method: "POST",
    headers: streamHeaders(body != null ? { "Content-Type": "application/json" } : undefined),
    body: body != null ? JSON.stringify(body) : undefined,
    ...observe(handlers),
  });
}

export function reconnectFollowUp(queryId: string, followUpId: string, handlers: SseHandlers): Promise<void> {
  const path = `/api/queries/${encodeURIComponent(queryId)}/followups/${encodeURIComponent(followUpId)}/stream`;
  return fetchEventSource(apiUrl(path), { method: "GET", headers: streamHeaders(), ...observe(handlers) });
}

export function streamPaperUpload(
  files: File[],
  /** The library the papers go to: there is no current library to fall back on. */
  libraryId: string,
  handlers: SseHandlers,
): Promise<void> {
  const body = new FormData();
  for (const file of files) body.append("file", file);
  body.append("libraryId", libraryId);

  return fetchEventSource(apiUrl("/api/papers/upload"), {
    method: "POST",
    headers: streamHeaders(),
    body,
    ...observe(handlers),
  });
}

export function reconnectPaperUpload(taskId: string, handlers: SseHandlers): Promise<void> {
  return fetchEventSource(apiUrl(`/api/papers/tasks/${encodeURIComponent(taskId)}/stream`), {
    method: "GET",
    headers: streamHeaders(),
    ...observe(handlers),
  });
}

/** Start a Zotero import, sync or export; the response is the background task's first observer. */
export function streamZoteroTask(body: ZoteroTaskRequest, handlers: SseHandlers): Promise<void> {
  return fetchEventSource(apiUrl("/api/zotero"), {
    method: "POST",
    headers: streamHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
    ...observe(handlers),
  });
}

export function reconnectZoteroTask(taskId: string, handlers: SseHandlers): Promise<void> {
  return fetchEventSource(apiUrl(`/api/zotero/tasks/${encodeURIComponent(taskId)}/stream`), {
    method: "GET",
    headers: streamHeaders(),
    ...observe(handlers),
  });
}

/**
 * How every stream is observed. A refused request (a run still running, an unknown id) answers with
 * the backend's JSON error, and an answer from the dev proxy for a backend that is down is not an
 * event stream; both become an ApiError, as does a request that got no response at all.
 */
function observe(handlers: SseHandlers): Omit<FetchEventSourceInit, "method" | "headers" | "body"> {
  let finished = false;
  return {
    signal: handlers.signal,
    openWhenHidden: KEEP_OPEN,
    onopen: async (response) => {
      if (response.status === 401) useAuthStore.getState().requireAuth();
      const isStream = (response.headers.get("Content-Type") ?? "").startsWith("text/event-stream");
      if (!response.ok || !isStream) throw new ApiError(response.status, await readPayload(response));
    },
    onmessage: (message) => {
      const event = fromFetchEventSource(message);
      if (event.type === "done") finished = true;
      if (event.type === "query_snapshot" && handlers.onReplay != null) {
        const { events } = querySnapshotSchema.parse(event.data);
        finished = events.some((item) => item.type === "done");
        handlers.onReplay(events);
      } else handlers.onEvent(event);
    },
    onclose: () => {
      // A clean EOF without the task's terminal event is still a lost observer.
      if (!finished) throw new ApiError(0, null);
    },
    onerror: (error) => {
      // fetch and the body reader fail with a TypeError when the connection fails or drops.
      const failure = error instanceof TypeError ? new ApiError(0, null) : error;
      handlers.onError?.(failure);
      throw failure;
    },
  };
}

function fromFetchEventSource(message: EventSourceMessage): SseEnvelope {
  const envelope = normalizeSseMessage(message.event, message.data);
  // Surface backend events the frontend has never heard of (e.g. a newly added pipeline event the
  // registry/reducers don't cover) instead of letting them vanish into a reducer's default branch.
  if (import.meta.env.DEV && envelope.type !== "message" && !(envelope.type in SSE_EVENT_CONSUMERS)) {
    console.warn(`[sse] unhandled backend event "${envelope.type}" — add it to SSE_EVENT_CONSUMERS and a reducer`);
  }
  return envelope;
}
