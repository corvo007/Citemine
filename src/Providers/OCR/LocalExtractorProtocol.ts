import { z } from "zod";
import { contentRegionSchema } from "@/Types/Retrieval";
import { stageTimingSchema } from "@/Lib/Pipeline/StageTimings";
import { localSystemInfoSchema } from "@/Types/Telemetry";

/**
 * Messages between the main thread (LocalExtractorThread.ts) and the local extraction thread
 * (LocalExtractorWorker.ts). Every job carries its id; a stop is a message of its own, since an
 * AbortSignal cannot cross threads.
 */

export const localExtractionOptionsSchema = z.object({
  confidenceThreshold: z.number().optional(),
  enableTableRecognition: z.boolean().optional(),
  skipImages: z.boolean().optional(),
});
export type LocalExtractionOptions = z.infer<typeof localExtractionOptionsSchema>;

export const extractorRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("extract"), id: z.number(), pdfPath: z.string(), options: localExtractionOptionsSchema }),
  z.object({ kind: z.literal("leading_text"), id: z.number(), pdfPath: z.string(), pageCount: z.number() }),
  /** Load the models now, before the first PDF arrives. */
  z.object({ kind: z.literal("warm"), id: z.number() }),
  z.object({ kind: z.literal("stop"), id: z.number() }),
]);
export type ExtractorRequest = z.infer<typeof extractorRequestSchema>;

export const extractorResponseSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("regions"),
    id: z.number(),
    regions: z.array(contentRegionSchema),
    /** Stage timings of the extraction, for the run's trace (Lib/Pipeline/StageTimings). */
    timings: z.array(stageTimingSchema),
  }),
  z.object({ kind: z.literal("text"), id: z.number(), text: z.string() }),
  z.object({ kind: z.literal("ready"), id: z.number() }),
  z.object({
    kind: z.literal("error"),
    id: z.number(),
    name: z.string(),
    message: z.string(),
    stack: z.string().optional(),
  }),
  /** One pino JSON line written on the extraction thread. */
  z.object({ kind: z.literal("log"), line: z.string() }),
  /** Current native addon operation on the extraction thread (used to tag native crash reports). */
  z.object({
    kind: z.literal("native_op"),
    op: z.string(),
    page: z.number().optional(),
    totalPages: z.number().optional(),
  }),
  /** Once the models are loaded: the CPU features, GPUs and backends the addon runs on (diagnostics). */
  z.object({ kind: z.literal("system"), info: localSystemInfoSchema }),
]);
export type ExtractorResponse = z.infer<typeof extractorResponseSchema>;

/** The fields of a pino line the main thread reads back; the job id is the thread's log binding. */
export const workerLogRecordSchema = z
  .object({
    level: z.number(),
    msg: z.string().optional(),
    time: z.unknown().optional(),
    pid: z.unknown().optional(),
    hostname: z.unknown().optional(),
    extractionJob: z.number().optional(),
  })
  .passthrough();
