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
