import { z } from "zod";

export const daemonHealthSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("citemine"),
  version: z.string().min(1),
  /** Release build id; `null` for development builds. */
  build: z.string().min(1).nullable(),
  dataDir: z.string().min(1),
  /** Whether it serves the web pages (a development daemon does not; Vite does). */
  frontend: z.boolean(),
});
export type DaemonHealth = z.infer<typeof daemonHealthSchema>;

/**
 * The supervisor's record of a daemon that ended other than by a clean exit (idle shutdown, `stop`):
 * a native crash leaves no log of its own, so this is the only trace of why it went.
 */
export const daemonExitSchema = z.object({
  /** The process exit code (Windows exception codes as unsigned, e.g. 0xC06D007E); null when a signal ended it. */
  exitCode: z.number().int().nullable(),
  signal: z.string().nullable(),
  startedAt: z.iso.datetime(),
  exitedAt: z.iso.datetime(),
  /** The end of what the daemon wrote to stderr: warnings, errors and a native library's last words. */
  stderrTail: z.string(),
});
export type DaemonExit = z.infer<typeof daemonExitSchema>;

/** Shared startup protocol. Messages use English until a client localizes the stable code. */
export const startupErrorSchema = z.object({
  code: z.enum([
    "DATA_DIRECTORY_IN_USE",
    "DATABASE_BUSY",
    "PORT_IN_USE",
    "SERVICE_INCOMPATIBLE",
    "SERVICE_BUSY",
    "START_TIMEOUT",
    "START_FAILED",
  ]),
  message: z.string().min(1),
  details: z.string().optional(),
});
export type StartupFailure = z.infer<typeof startupErrorSchema>;

export const daemonExitActionSchema = z.object({ action: z.literal("dismiss") });
