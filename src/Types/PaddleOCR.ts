/** PaddleOCR AI Studio async jobs API types — Zod schemas (ai.baidu.com/ai-doc/AISTUDIO/Mml7n69e7) */

import { z } from "zod";

/** A single parsed block from layout detection */
export const parsingBlockSchema = z
  .object({
    block_label: z.string(),
    block_content: z.string(),
    block_bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    block_id: z.number(),
    block_order: z.number().nullable(),
    group_id: z.number(),
    block_polygon_points: z.array(z.array(z.number())),
  })
  .passthrough();

export type ParsingBlock = z.infer<typeof parsingBlockSchema>;

/** Layout detection box */
export const layoutBoxSchema = z
  .object({
    order: z.union([z.string(), z.number(), z.null()]).transform((v) => (v != null ? String(v) : null)),
    label: z.string(),
    score: z.number(),
    coordinate: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    cls_id: z.number(),
    polygon_points: z.array(z.array(z.number())),
  })
  .passthrough();

export type LayoutBox = z.infer<typeof layoutBoxSchema>;

/** Pruned result for a single page */
export const pagePrunedResultSchema = z
  .object({
    width: z.number(),
    height: z.number(),
    // The live service sends null per page (11-10); nothing reads it.
    page_count: z.number().nullable(),
    parsing_res_list: z.array(parsingBlockSchema),
    layout_det_res: z.object({ boxes: z.array(layoutBoxSchema) }).passthrough(),
    model_settings: z.record(z.string(), z.unknown()),
  })
  .passthrough();

export type PagePrunedResult = z.infer<typeof pagePrunedResultSchema>;

/** One layout-parsing response: each line of a job's JSONL result holds one, for a run of pages. */
export const layoutParsingResponseSchema = z
  .object({
    logId: z.string(),
    errorCode: z.number(),
    errorMsg: z.string(),
    result: z.object({
      layoutParsingResults: z.array(
        z
          .object({
            prunedResult: pagePrunedResultSchema,
            markdown: z.object({
              text: z.string(),
              images: z.record(z.string(), z.string()),
            }),
            outputImages: z.record(z.string(), z.string()).nullable(),
          })
          .passthrough(),
      ),
    }),
  })
  .passthrough();

export type LayoutParsingResponse = z.infer<typeof layoutParsingResponseSchema>;

/** POST /api/v2/ocr/jobs */
export const jobSubmitResponseSchema = z
  .object({
    code: z.number(),
    msg: z.string(),
    data: z.object({ jobId: z.string() }).passthrough().nullable().optional(),
  })
  .passthrough();

/** GET /api/v2/ocr/jobs/{jobId}: state is pending, running, done or failed */
export const jobStatusResponseSchema = z
  .object({
    code: z.number(),
    msg: z.string(),
    data: z
      .object({
        state: z.string(),
        errorMsg: z.string().nullable().optional(),
        resultUrl: z.object({ jsonUrl: z.string() }).passthrough().nullable().optional(),
      })
      .passthrough(),
  })
  .passthrough();
