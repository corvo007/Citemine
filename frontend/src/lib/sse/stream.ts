import { fetchEventSource, type EventSourceMessage } from "@microsoft/fetch-event-source";
import { apiUrl } from "@/lib/api/base";
import { normalizeSseMessage, type SseEnvelope } from "@/lib/sse/events";
import type { QueryRequest } from "@/types/api";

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
  return normalizeSseMessage(message.event, message.data);
}
