import { z } from "zod";

export const daemonHealthSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("citemine"),
  version: z.string().min(1),
  /** Release build id; `null` for development builds; absent on daemons from before 2026-10-31. */
  build: z.string().min(1).nullable().optional(),
  dataDir: z.string().min(1),
  /** Whether it serves the web pages (a development daemon does not; Vite does); absent before 2026-11-01. */
  frontend: z.boolean().optional(),
});
export type DaemonHealth = z.infer<typeof daemonHealthSchema>;

/** `/health` before 2026-10-27 had no daemon identity. */
export const legacyHealthSchema = z.object({ status: z.literal("ok") });
