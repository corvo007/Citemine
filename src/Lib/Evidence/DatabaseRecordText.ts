import type { DatabaseRecord } from "@/Types/Database";

/**
 * Upstream database JSON as readable record sections. Rendering only rearranges: every non-null leaf
 * value is copied verbatim and keys are kept as the source wrote them, so the text can be checked
 * against the raw record leaf by leaf; the raw JSON stays available as section=raw.
 */

type Json = DatabaseRecord["raw"];
export type JsonObject = { [key: string]: Json };
type Section = DatabaseRecord["sections"][number];

/** A source's own one-line form for an object it knows (evidence codes, locations); null to fall through. */
export type InlineRule = (value: JsonObject) => string | null;

const INLINE_OBJECT_LIMIT = 240;
const INLINE_LIST_ITEM_LIMIT = 48;

export function isJsonObject(value: Json): value is JsonObject {
  return value != null && typeof value === "object" && !Array.isArray(value);
}
function isEmpty(value: Json): boolean {
  if (value == null) return true;
  if (Array.isArray(value)) return value.every(isEmpty);
  return isJsonObject(value) && Object.values(value).every(isEmpty);
}

/**
 * One line for `value`, or null when it needs a block: scalars, scalar lists, lists of short
 * one-line items (evidence codes, synonyms) and short objects.
 */
function inlineText(value: Json, rule: InlineRule | undefined): string | null {
  if (value == null) return null;
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) {
    const items = value.filter((item) => !isEmpty(item));
    if (items.every((item) => item == null || typeof item !== "object"))
      return items.map((item) => String(item)).join("; ");
    const texts = items.map((item) => inlineText(item, rule));
    return texts.every((text) => text != null && text.length <= INLINE_LIST_ITEM_LIMIT) ? texts.join("; ") : null;
  }
  const own = rule?.(value);
  if (own != null) return own;
  const parts: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (isEmpty(item)) continue;
    const text = inlineText(item, rule);
    if (text == null) return null;
    parts.push(`${key}: ${text}`);
  }
  const line = parts.join("; ");
  return line.length <= INLINE_OBJECT_LIMIT ? line : null;
}

function blockLines(value: Json, rule: InlineRule | undefined, indent: string): string[] {
  if (Array.isArray(value)) {
    // Items of one list share a form: all one-liners, or all blocks when any needs one.
    const items = value.filter((item) => !isEmpty(item));
    const texts = items.map((item) => inlineText(item, rule));
    if (texts.every((text) => text != null)) return texts.map((text) => `${indent}- ${text}`);
    return items.flatMap((item) => {
      const [first = "", ...rest] = blockLines(item, rule, indent + "  ");
      return [`${indent}- ${first.trimStart()}`, ...rest];
    });
  }
  if (isJsonObject(value)) {
    return Object.entries(value)
      .filter(([, item]) => !isEmpty(item))
      .flatMap(([key, item]) => {
        const text = inlineText(item, rule);
        return text != null
          ? [`${indent}${key}: ${text}`]
          : [`${indent}${key}:`, ...blockLines(item, rule, indent + "  ")];
      });
  }
  return value == null ? [] : [indent + String(value)];
}

/** Indented `key: value` text for any JSON value. */
export function renderJson(value: Json, rule?: InlineRule): string {
  return blockLines(value, rule, "").join("\n");
}

/** A named section, or null when the value holds nothing. */
export function jsonSection(id: string, title: string, value: Json, rule?: InlineRule): Section | null {
  const text = renderJson(value, rule);
  return text.length === 0 ? null : { id, title, text };
}

export interface KeySectionSpec {
  /** Reader-facing titles for top-level keys; a key without one keeps its own name. */
  titles?: Record<string, string>;
  /** Keys written first, in this order; the rest follow in upstream order. */
  order?: string[];
  rule?: InlineRule;
}

/**
 * One section per top-level key, after an `overview` of the record's scalar fields (and scalar
 * lists). Nothing is left out: every key with content gets a section or a line of the overview.
 */
export function sectionsByKey(record: JsonObject, spec: KeySectionSpec = {}): Section[] {
  const overview: JsonObject = {};
  const nested: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (isEmpty(value)) continue;
    if (typeof value !== "object" || (Array.isArray(value) && inlineText(value, undefined) != null))
      overview[key] = value;
    else nested.push(key);
  }
  const ordered = [
    ...(spec.order ?? []).filter((key) => nested.includes(key)),
    ...nested.filter((key) => !(spec.order ?? []).includes(key)),
  ];
  return [
    jsonSection("overview", "Overview", overview, spec.rule),
    ...ordered.map((key) => jsonSection(key, spec.titles?.[key] ?? key, record[key] ?? null, spec.rule)),
  ].filter((section): section is Section => section != null);
}

/** A section per top-level key a source's formatter did not place itself, in upstream order. */
export function remainingKeySections(record: JsonObject, placed: readonly string[], rule?: InlineRule): Section[] {
  return Object.entries(record)
    .filter(([key]) => !placed.includes(key))
    .map(([key, value]) => jsonSection(key, key, value, rule))
    .filter((section): section is Section => section != null);
}

/** The listed top-level keys of `record`, for one section that gathers them. */
export function pickKeys(record: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(record).filter(([key]) => keys.includes(key)));
}

/** `record` without the listed top-level keys. */
export function omitKeys(record: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
}

/** The object at `key` of `record`, or an empty object. */
export function childObject(record: JsonObject, key: string): JsonObject {
  const value = record[key];
  return value !== undefined && isJsonObject(value) ? value : {};
}
