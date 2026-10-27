import { z } from "zod";

export const daemonHealthSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("citemine"),
  version: z.string().min(1),
  dataDir: z.string().min(1),
});
