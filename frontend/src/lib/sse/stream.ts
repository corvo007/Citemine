import { fetchEventSource, type EventSourceMessage } from "@microsoft/fetch-event-source";
import { apiUrl } from "@/lib/api/base";
import { normalizeSseMessage, type SseEnvelope } from "@/lib/sse/events";
import type { QueryRequest } from "@/types/api";

export interface SseHandlers {
  onEvent: (event: SseEnvelope) => void;
  onError?: (error: unknown) => void;
  signal?: AbortSignal;
}

export function streamQuery(body: QueryRequest, handlers: SseHandlers): Promise<void> {
  return fetchEventSource(apiUrl("/api/queries"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: handlers.signal,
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
