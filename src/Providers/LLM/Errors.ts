import {
  AuthError,
  RateLimitError,
  ProviderError,
  ServiceUnavailableError,
  TimeoutError,
  isApiError,
} from "@/Lib/Errors/ApiError";
import { systemErrorCode, withErrorContext } from "@/Lib/Errors/ErrorContext";
import type { LlmProvider } from "@/Types/Settings";

/**
 * Map an LLM SDK error or HTTP status error to a structured ApiError.
 * All three SDKs (OpenAI, Anthropic, Gemini) attach `status` to their error objects.
 *
 * Abort signal errors are distinguished by DOMException name:
 *   - "TimeoutError" (from AbortSignal.timeout) → retryable TimeoutError
 *   - "AbortError" (from user AbortController) → preserved as-is, NOT retryable
 */
export function wrapLlmError(err: unknown, config: LlmProvider): Error {
  // The service is named as the user configured it, never by its address (user, 12-03).
  const source = ["LLM", config.providerName ?? config.provider, config.model].filter(Boolean).join(" · ");
  return withErrorContext(classifyLlmError(err, config.provider), source);
}

function classifyLlmError(err: unknown, provider: string): Error {
  if (!(err instanceof Error)) return new ProviderError(String(err), provider);
  // Adapters already classify provider outcomes such as refusals. Reclassifying their HTTP 502
  // as an upstream outage would lose the non-retryable flag and the original refusal details.
  if (isApiError(err)) return err;

  // DOMException from AbortSignal.timeout() — retryable
  if (err.name === "TimeoutError") {
    return new TimeoutError(`${provider}: LLM request timed out`, provider, { originalError: err.message });
  }

  // User-initiated abort — preserve as-is so withRetry skips it
  if (err.name === "AbortError") {
    return err;
  }

  const status = extractNumericStatus(err);
  if (status !== undefined) {
    if (status === 401 || status === 403) return new AuthError(err.message, provider);
    if (status === 429) return new RateLimitError(err.message, provider);
    // Retrying an unsupported parameter or missing/invalid model cannot fix it. Other input edge cases can be transient.
    if (status === 400 || status === 422) {
      const code = "code" in err && typeof err.code === "string" ? err.code : "";
      const nonRetryableCode = [
        "unsupported_parameter",
        "unsupported_value",
        "model_not_found",
        "invalid_model",
        "context_length_exceeded",
      ].includes(code);
      const nonRetryableMsg =
        /400 status code \(no body\)|model.{0,24}(?:not found|does not exist|unknown|invalid)|invalid model/i.test(
          err.message,
        );
      const retryable = !nonRetryableCode && !nonRetryableMsg;
      return new ProviderError(err.message, provider, retryable, { originalStatus: status });
    }
    if (status >= 500) return new ServiceUnavailableError(err.message, provider);
    return new ProviderError(err.message, provider, status >= 500);
  }

  // The SDKs say only "Connection error."; the reason is the system code under it.
  const systemCode = systemErrorCode(err);
  const unreachable = ["ECONNREFUSED", "ENOTFOUND"].find((code) => code === systemCode || err.message.includes(code));
  if (unreachable != null) {
    return new ServiceUnavailableError(`${provider}: service unreachable (${unreachable})`, provider, {
      originalError: err.message,
    });
  }

  if (
    /\bHTTP\s*429\b|\b429\b.*(?:rate|overload|too many)|rate[_ ]?limit|inference service is overloaded|too many requests/i.test(
      err.message,
    )
  ) {
    return new RateLimitError(err.message, provider);
  }

  if ("code" in err && typeof (err as { code: unknown }).code === "string") return err;

  return new ProviderError(systemCode != null ? `${err.message} (${systemCode})` : err.message, provider);
}

function extractNumericStatus(err: Error): number | undefined {
  if ("status" in err && typeof err.status === "number") return err.status;
  if ("error" in err && typeof err.error === "object" && err.error !== null && "status" in err.error) {
    const nestedStatus = err.error.status;
    if (typeof nestedStatus === "number") return nestedStatus;
  }
  return undefined;
}
