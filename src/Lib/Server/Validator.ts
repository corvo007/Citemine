/**
 * Unified Zod validator factory for consistent error responses.
 *
 * This factory creates pre-configured validators that return
 * validation errors in our standard ApiError format.
 *
 * Usage:
 * ```ts
 * import { zValidator } from "@/Lib/Server/Validator";
 * app.post("/", zValidator("json", schema), handler);
 * ```
 */
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ZodError, z } from "zod";
import type { Simplify } from "hono/utils/types";
import { validator as honoValidator } from "hono-openapi";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ValidationError } from "../Errors/ApiError";
import { validationIssueSchema } from "@/Types/Validation";

type Target = "json" | "form" | "query" | "param" | "header" | "cookie";

/**
 * Format a ZodError into a consistent ValidationError response.
 * Shared between the zValidator middleware and the global App.ts error handler.
 */
export function formatZodError(
  zodError: ZodError,
  requestId?: string,
): { error: ValidationError; body: ReturnType<ValidationError["toJSON"]> } {
  return formatValidationIssues(zodError.issues, requestId);
}

function formatIssuePath(path: StandardSchemaV1.Issue["path"]): string {
  if (path == null || path.length === 0) return "root";
  return path
    .map((segment) => {
      if (typeof segment === "object" && segment != null && "key" in segment) return String(segment.key);
      return String(segment);
    })
    .join(".");
}

const ISSUE_PARAMS = new Set(["minimum", "maximum", "inclusive", "origin", "expected", "format"]);

/** hono-openapi validates through Standard Schema and passes the hook a raw issues array, not a ZodError. */
function formatValidationIssues(
  issues: ReadonlyArray<StandardSchemaV1.Issue>,
  requestId?: string,
): { error: ValidationError; body: ReturnType<ValidationError["toJSON"]> } {
  const formattedIssues = issues.map((issue) => {
    const path = formatIssuePath(issue.path);
    let message = issue.message;
    if ("expected" in issue && "received" in issue) {
      message += ` (expected ${String(issue.expected)}, got ${String(issue.received)})`;
    }
    const code = "code" in issue ? String(issue.code) : "validation";
    // Zod's bound / expected type / format, for a client to word the issue itself.
    const params = Object.entries(issue).filter(
      ([key, value]) => ISSUE_PARAMS.has(key) && ["number", "string", "boolean"].includes(typeof value),
    );
    return validationIssueSchema.parse({ ...Object.fromEntries(params), path, message, code });
  });

  const first = formattedIssues[0];
  const summary = first
    ? formattedIssues.length === 1
      ? `Validation failed at "${first.path}": ${first.message}`
      : `Validation failed: ${formattedIssues.length} errors`
    : "Validation failed";

  const error = new ValidationError(summary, {
    issues: formattedIssues,
    count: formattedIssues.length,
  });

  return { error, body: error.toJSON(requestId) };
}

/**
 * Create a pre-configured Zod validator with unified error handling.
 *
 * Returns a validator function that can be used exactly like hono-openapi's validator,
 * but with consistent error response format.
 */
export function createValidator() {
  return function zValidator<
    T extends z.ZodTypeAny,
    E extends Record<string, unknown>,
    P extends string,
    V extends Simplify<z.output<T>>,
  >(target: Target, schema: T): MiddlewareHandler<E, P, { in: { [K in Target]: V }; out: { [K in Target]: V } }> {
    const validate = honoValidator(target, schema, (result, c) => {
      if (!result.success) {
        // requestId is not available in generic middleware context; App.ts global handler
        // will attach it if this error propagates. For direct responses, omit it.
        const { error, body } = formatValidationIssues(result.error);
        return c.json(body, error.status);
      }
    }) as MiddlewareHandler<E, P, { in: { [K in Target]: V }; out: { [K in Target]: V } }>;
    return (async (c, next) => {
      if (target === "json") {
        const contentType = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
        if (
          contentType !== "application/json" &&
          !(contentType != null && contentType.startsWith("application/") && contentType.endsWith("+json"))
        ) {
          throw new HTTPException(415, { message: "Content-Type must be application/json" });
        }
      }
      return validate(c, next);
    }) as MiddlewareHandler<E, P, { in: { [K in Target]: V }; out: { [K in Target]: V } }>;
  };
}

/**
 * Pre-configured validator instance.
 * Import and use directly for convenience:
 *
 * ```ts
 * import { zValidator } from "@/Lib/Server/Validator";
 * app.post("/", zValidator("json", schema), handler);
 * ```
 */
export const zValidator = createValidator();
