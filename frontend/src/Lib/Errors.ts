import { LocalizedError, type UiMessage } from "@/Lib/I18n/Message";

/** A fetch or stream stopped by its AbortController — the page left, not a failure to report. */
export function isAbortLike(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === "AbortError";
}

/** The message of a caught error, for showing to the user. */
export function readError(err: unknown): UiMessage {
  if (err instanceof LocalizedError) return err.displayMessage;
  if (err instanceof Error) return err.message;
  return String(err);
}

/** A dr_agent_waiting event: the agent waits for its model service to recover, and says why. */
export function providerWaitingMessage(data: Record<string, unknown>): UiMessage {
  const number = (value: unknown): number => (typeof value === "number" ? value : 0);
  return {
    key: "errors.providerWaiting",
    values: {
      seconds: number(data.seconds),
      attempt: number(data.attempt),
      attempts: number(data.attempts),
      error: typeof data.error === "string" ? data.error : "",
    },
  };
}

/**
 * A run's `error` event: a provider that rejected the API key (code AUTH_ERROR, a 401/403 from it) says
 * where to fix it, keeping the provider's reply as detail; any other failure keeps its message.
 */
export function runErrorMessage(data: Record<string, unknown>, message: UiMessage): UiMessage {
  return data["code"] === "AUTH_ERROR" ? { key: "errors.providerAuth", values: { detail: message } } : message;
}
