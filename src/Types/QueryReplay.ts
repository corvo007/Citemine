import { z } from "zod";
import { sseEventTypeSchema } from "@/Types/Sse";

export const queryStreamParamsSchema = z
  .object({
    after: z.coerce.number().int().nonnegative().default(0),
    snapshot: z.literal("1").optional(),
  })
  .strict();

/** A single, complete persisted state, followed by the ordinary live SSE stream. */
export const querySnapshotSchema = z.object({
  events: z.array(z.object({ type: sseEventTypeSchema, data: z.unknown() })),
});
export type QuerySnapshot = z.infer<typeof querySnapshotSchema>;
