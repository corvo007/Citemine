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
      message: "资料库正被其他程序占用。请等待正在进行的写入完成，或关闭使用该资料库的程序后重试。",
    };
  }
  if (error instanceof Error && error.cause != null) return describeStartupError(error.cause);
  return {
    code: "START_FAILED",
    message: "CiteMine 服务暂时无法启动。请重试，或打开日志查看详细原因。",
    details: error instanceof Error ? (error.stack ?? error.message) : String(error),
  };
}
