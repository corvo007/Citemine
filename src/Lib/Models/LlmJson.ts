import { jsonrepair } from "jsonrepair";
import { z } from "zod";

/**
 * Extract the JSON object substring from an LLM response that may wrap it in markdown fences
 * or include leading/trailing prose.
 */
export function extractJsonObjectText(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/u);
  if (fence?.[1] != null) return fence[1].trim();
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  return first >= 0 && last > first ? trimmed.slice(first, last + 1) : trimmed;
}

const jsonRecordSchema = z.record(z.string(), z.unknown());

/** Repair and parse a JSON object from an LLM text reply, returning null if not a plain object. */
export function parseLlmJsonRecord(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(jsonrepair(extractJsonObjectText(raw)));
    const checked = jsonRecordSchema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

/** Repair, parse, and validate an LLM JSON object reply against a Zod schema. */
export function parseLlmJson<T>(raw: string, schema: z.ZodType<T>): T | null {
  try {
    const parsed: unknown = JSON.parse(jsonrepair(extractJsonObjectText(raw)));
    const checked = schema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}
