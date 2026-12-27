/** Repairs for LLM tool-call arguments before and during schema validation. Pure. */

import type { z } from "zod";

/**
 * Fix structural LLM tool call argument mistakes before Zod validation.
 *
 * Known issues (from StepFun, Qwen, Gemini, smaller models):
 * 1. Double-encoded arrays/objects: {"arr": "[\"a\"]"} → {"arr": ["a"]}
 * 2. Single value where array expected: repaired by schema-directed `parseLlmArgs`
 *
 * Scalar types are repaired by `parseLlmArgs`, which follows the target schema. Coercing every
 * digit-only string here turned PubChem CIDs and year-like queries into numbers.
 *
 * Applied recursively to all values in the parsed argument object.
 */
export function sanitizeLlmArgs(value: unknown): unknown {
  if (value == null) return value;

  // String values: try to unwrap double-encoded JSON
  if (typeof value === "string") {
    const trimmed = value.trim();
    // Double-encoded array: "[\"a\", \"b\"]" or '[1, 2]'
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) return parsed.map(sanitizeLlmArgs);
      } catch {
        /* not valid JSON, keep as string */
      }
    }
    // Double-encoded object: "{\"key\": \"val\"}"
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (typeof parsed === "object" && parsed != null && !Array.isArray(parsed)) {
          return sanitizeLlmArgs(parsed);
        }
      } catch {
        /* not valid JSON, keep as string */
      }
    }
    return value;
  }

  // Recursively sanitize arrays
  if (Array.isArray(value)) {
    return value.map(sanitizeLlmArgs);
  }

  // Recursively sanitize object values
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = sanitizeLlmArgs(v);
    }
    return result;
  }

  return value;
}

const REPAIRABLE_TYPES = ["number", "boolean", "string", "array"] as const;
type TypeRepair = { path: PropertyKey[]; expected: (typeof REPAIRABLE_TYPES)[number] };
const NO_REPAIR = Symbol("no-repair");

function collectTypeRepairs(issues: readonly z.core.$ZodIssue[], prefix: PropertyKey[], out: TypeRepair[]): void {
  for (const issue of issues) {
    const path = [...prefix, ...issue.path];
    if (issue.code === "invalid_union") {
      for (const alternative of issue.errors) collectTypeRepairs(alternative, path, out);
    } else if (issue.code === "invalid_type") {
      const expected = REPAIRABLE_TYPES.find((type) => type === issue.expected);
      if (expected != null) out.push({ path, expected });
    }
  }
}

function repairType(value: unknown, expected: TypeRepair["expected"]): unknown {
  if (expected === "array" && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) {
    return [value];
  }
  if (expected === "number" && typeof value === "string") {
    const trimmed = value.trim();
    if (/^-?\d+(\.\d+)?$/u.test(trimmed) && trimmed.length <= 15) return Number(trimmed);
  }
  if (expected === "boolean" && typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  if (expected === "string" && (typeof value === "number" || typeof value === "boolean")) return String(value);
  return NO_REPAIR;
}

function isContainer(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === "object" && value != null;
}

/**
 * Parse LLM tool arguments, repairing types only where the schema rejects them.
 *
 * Models send `"topK": "10"` and `"id": 56843331` alike. The target type decides the repair:
 * a numeric string becomes a number only for a number field, and an ID field keeps its string.
 * A single primitive becomes a one-item array only for an array field; validation still checks
 * its element type, enum, length and refinements. Missing fields and null are never filled in.
 * Arguments that need no repair, or cannot be repaired, keep the original Zod error.
 */
export function parseLlmArgs<T extends z.ZodType>(schema: T, args: unknown): z.output<T> {
  const first = schema.safeParse(args);
  if (first.success) return first.data;

  const repairs: TypeRepair[] = [];
  collectTypeRepairs(first.error.issues, [], repairs);
  const repaired: unknown = structuredClone(args);
  let changed = false;
  for (const { path, expected } of repairs) {
    const key = path.at(-1);
    let container: unknown = repaired;
    for (const segment of path.slice(0, -1)) container = isContainer(container) ? container[segment] : undefined;
    if (key == null || !isContainer(container) || !Object.hasOwn(container, key)) continue;
    const next = repairType(container[key], expected);
    if (next === NO_REPAIR) continue;
    container[key] = next;
    changed = true;
  }
  if (!changed) throw first.error;
  return schema.parse(repaired);
}
