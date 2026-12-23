/**
 * Unified API error classes for consistent error handling across routes.
 *
 * All errors support:
 * - status: HTTP status code
 * - code: Machine-readable error code
 * - retryable: Whether the client should retry
 * - provider: External service name (if applicable)
 * - details: Additional context
 */

import type { ContentfulStatusCode } from "hono/utils/http-status";

export class ApiError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    message: string,
    public readonly code: string,
    public readonly retryable: boolean = false,
    public readonly provider?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }

  toJSON(requestId?: string) {
    return {
      error: this.message,
      code: this.code,
      requestId,
      retryable: this.retryable,
      provider: this.provider,
      details: this.details,
    };
  }
}

/** 400 Bad Request */
export class BadRequestError extends ApiError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(400, message, "BAD_REQUEST", false, undefined, details);
    this.name = "BadRequestError";
  }
}

/**
 * A provider rejected its credential (its 401/403). Answered as 502, the upstream's failure: a 401
 * from the daemon makes the page ask for the daemon's own token (App.ts answers that one itself).
 */
export class AuthError extends ApiError {
  constructor(message: string = "Authentication required", provider?: string, details?: Record<string, unknown>) {
    super(502, message, "AUTH_ERROR", false, provider, details);
    this.name = "AuthError";
  }
}

/** 404 Not Found */
export class NotFoundError extends ApiError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(404, message, "NOT_FOUND", false, undefined, details);
    this.name = "NotFoundError";
  }
}

/** 409 Conflict */
export class ConflictError extends ApiError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(409, message, "CONFLICT", true, undefined, details); // Conflict is often retryable
    this.name = "ConflictError";
  }
}

/** 422 Unprocessable Entity (validation error) */
export class ValidationError extends ApiError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(422, message, "VALIDATION_ERROR", false, undefined, details);
    this.name = "ValidationError";
  }
}

/** 429 Too Many Requests */
export class RateLimitError extends ApiError {
  constructor(
    message: string = "Rate limit exceeded",
    provider?: string,
    details?: Record<string, unknown>,
    retryable: boolean = true,
  ) {
    // Type assertion needed because ContentfulStatusCode doesn't include 429
    super(429 as ContentfulStatusCode, message, "RATE_LIMITED", retryable, provider, details);
    this.name = "RateLimitError";
  }
}

/** 503 Service Unavailable when a local external companion (Zotero or browser extension) is offline/unpaired. */
export class ConnectorOfflineError extends ApiError {
  constructor(
    message: string = "Companion connector is offline",
    provider?: string,
    details?: Record<string, unknown>,
  ) {
    super(503, message, "CONNECTOR_OFFLINE", true, provider, details);
    this.name = "ConnectorOfflineError";
  }
}

/** 500 Internal Server Error */
export class InternalError extends ApiError {
  constructor(message: string = "Internal server error", details?: Record<string, unknown>) {
    super(500, message, "INTERNAL_ERROR", false, undefined, details);
    this.name = "InternalError";
  }
}

/** 502 Bad Gateway - External service error */
export class ProviderError extends ApiError {
  constructor(message: string, provider?: string, retryable: boolean = true, details?: Record<string, unknown>) {
    super(502, message, "PROVIDER_ERROR", retryable, provider, details);
    this.name = "ProviderError";
  }
}

/** 503 Service Unavailable */
export class ServiceUnavailableError extends ApiError {
  constructor(message: string, provider?: string, details?: Record<string, unknown>) {
    super(503, message, "SERVICE_UNAVAILABLE", true, provider, details); // Retryable
    this.name = "ServiceUnavailableError";
  }
}

/** 504 Gateway Timeout */
export class TimeoutError extends ApiError {
  constructor(message: string = "Request timed out", provider?: string, details?: Record<string, unknown>) {
    super(504, message, "TIMEOUT", true, provider, details); // Retryable
    this.name = "TimeoutError";
  }
}

/** Check if error is an ApiError */
/** The machine-readable code of an ApiError (AUTH_ERROR for a rejected key), null for any other error. */
export function apiErrorCode(err: unknown): string | null {
  return isApiError(err) ? err.code : null;
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

/** Check if error is retryable */
export function isRetryable(err: unknown): boolean {
  if (isApiError(err)) return err.retryable;
  return false;
}
