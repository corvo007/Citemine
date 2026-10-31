export interface SseEnvelope<T = unknown> {
  type: string;
  data: T;
}

/** The name carried by a run's `title` event. */
export function readTitle(data: Record<string, unknown>): string | null {
  return typeof data.title === "string" && data.title.trim().length > 0 ? data.title : null;
}

export function parseSseData(data: string): unknown {
  if (data.length === 0) return {};
  return JSON.parse(data) as unknown;
}

export function normalizeSseMessage(event: string | undefined, data: string): SseEnvelope {
  return {
    type: event == null || event.length === 0 ? "message" : event,
    data: parseSseData(data),
  };
}
