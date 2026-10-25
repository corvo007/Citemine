import { fetchEventSource, type EventSourceMessage } from "@microsoft/fetch-event-source";
import { apiUrl } from "@/lib/api/base";
import { ApiError, readPayload } from "@/lib/api/client";
import { normalizeSseMessage, type SseEnvelope } from "@/lib/sse/events";
import { SSE_EVENT_CONSUMERS } from "@/lib/sse/eventRegistry";
import type { FollowUpBody, QueryRequest } from "@/types/api";

export interface SseHandlers {
  onEvent: (event: SseEnvelope) => void;
  onError?: (error: unknown) => void;
  signal?: AbortSignal;
}

// Backend tasks survive disconnects (TaskRegistry), so never abort+restart the request when
// the tab is hidden — fetchEventSource's default visibilitychange handler would re-run the
// original request (re-POSTing a query/upload). openWhenHidden keeps the stream open instead.
const KEEP_OPEN = true;

export function streamQuery(body: QueryRequest, handlers: SseHandlers): Promise<void> {
  return fetchEventSource(apiUrl("/api/queries"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: handlers.signal,
    openWhenHidden: KEEP_OPEN,
    onmessage: (message) => handlers.onEvent(fromFetchEventSource(message)),
    onerror: (error) => {
      handlers.onError?.(error);
      throw error;
    },
  });
}

export function reconnectQuery(queryId: string, afterSeq: number | undefined, handlers: SseHandlers): Promise<void> {
  const suffix = afterSeq != null && afterSeq > 0 ? `?after=${afterSeq}` : "";
  return fetchEventSource(apiUrl(`/api/queries/${queryId}/stream${suffix}`), {
    method: "GET",
    signal: handlers.signal,
    openWhenHidden: KEEP_OPEN,
    onmessage: (message) => handlers.onEvent(fromFetchEventSource(message)),
    onerror: (error) => {
      handlers.onError?.(error);
      throw error;
    },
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

function postStream(path: string, body: FollowUpBody | undefined, handlers: SseHandlers): Promise<void> {
  return fetchEventSource(apiUrl(path), {
    method: "POST",
    headers: body != null ? { "Content-Type": "application/json" } : undefined,
    body: body != null ? JSON.stringify(body) : undefined,
    signal: handlers.signal,
    openWhenHidden: KEEP_OPEN,
    // A refused request (the run still running, a follow-up in progress) answers with a JSON error.
    onopen: async (response) => {
      if (!response.ok) throw new ApiError(response.status, await readPayload(response));
    },
    onmessage: (message) => handlers.onEvent(fromFetchEventSource(message)),
    onerror: (error) => {
      handlers.onError?.(error);
      throw error;
    },
  });
}

export function reconnectFollowUp(queryId: string, followUpId: string, handlers: SseHandlers): Promise<void> {
  const path = `/api/queries/${encodeURIComponent(queryId)}/followups/${encodeURIComponent(followUpId)}/stream`;
  return fetchEventSource(apiUrl(path), {
    method: "GET",
    signal: handlers.signal,
    openWhenHidden: KEEP_OPEN,
    onmessage: (message) => handlers.onEvent(fromFetchEventSource(message)),
    onerror: (error) => {
      handlers.onError?.(error);
      throw error;
    },
  });
}

export function streamPaperUpload(
  files: File[],
  libraryId: string | null | undefined,
  handlers: SseHandlers,
): Promise<void> {
  const body = new FormData();
  for (const file of files) body.append("file", file);
  if (libraryId != null && libraryId.length > 0) body.append("libraryId", libraryId);

  return fetchEventSource(apiUrl("/api/papers/upload"), {
    method: "POST",
    body,
    signal: handlers.signal,
    openWhenHidden: KEEP_OPEN,
    onmessage: (message) => handlers.onEvent(fromFetchEventSource(message)),
    onerror: (error) => {
      handlers.onError?.(error);
      throw error;
    },
  });
}

export function reconnectPaperUpload(taskId: string, handlers: SseHandlers): Promise<void> {
  return fetchEventSource(apiUrl(`/api/papers/tasks/${encodeURIComponent(taskId)}/stream`), {
    method: "GET",
    signal: handlers.signal,
    openWhenHidden: KEEP_OPEN,
    onmessage: (message) => handlers.onEvent(fromFetchEventSource(message)),
    onerror: (error) => {
      handlers.onError?.(error);
      throw error;
    },
  });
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
