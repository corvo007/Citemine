import { z } from "zod";
import type { StartupFailure } from "@/Types/Daemon";

export class StartupError extends Error {
  constructor(
    public code: StartupFailure["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "StartupError";
  }
}

const systemErrorSchema = z.object({ code: z.string() });

/** Keep actionable messages separate from diagnostics sent to logs. */
export function describeStartupError(error: unknown): StartupFailure {
  if (error instanceof StartupError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.cause instanceof Error ? { details: error.cause.stack ?? error.cause.message } : {}),
    };
  }
  const system = systemErrorSchema.safeParse(error);
  if (system.success && /^(SQLITE_BUSY|SQLITE_LOCKED)(_|$)/.test(system.data.code)) {
    return {
      code: "DATABASE_BUSY",
      message:
        "The database is locked by another program. Wait for its write operation to finish, or close that program and try again.",
    };
  }
  if (error instanceof Error && error.cause != null) return describeStartupError(error.cause);
  return {
    code: "START_FAILED",
    message: "Unable to start the CiteMine service. Try again, or open the logs for details.",
    details: error instanceof Error ? (error.stack ?? error.message) : String(error),
  };
}
