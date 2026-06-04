export interface SseEnvelope<T = unknown> {
  type: string;
  data: T;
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
