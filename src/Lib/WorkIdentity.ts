import { createHash } from "node:crypto";
import { plainMetadataText } from "@/Lib/MetadataText";

const PLACEHOLDER_METADATA =
  /^(?:unknown(?:\s+(?:author|journal))?|(?:author|journal)\s+unknown|n\/?a|not\s+available|null|undefined|-+)$/iu;

export function isMissingMetadataString(value: string | null | undefined): boolean {
  if (value == null) return true;
  const normalized = value.trim();
  return normalized.length === 0 || PLACEHOLDER_METADATA.test(normalized);
}

export function normalizeMetadataString(value: string | null | undefined): string | null {
  return value == null || isMissingMetadataString(value) ? null : value.trim();
}

export function normalizeMetadataAuthors(authors: string[] | null | undefined): string[] {
  return (authors ?? []).map((author) => author.trim()).filter((author) => !isMissingMetadataString(author));
}

/**
 * A title reduced to its lowercase letters and digits, for matching one paper across sources; null
 * when missing or too short to tell papers apart. Markup and character references are not part of
 * the title: "&lt;i&gt;in vivo&lt;/i&gt;" matches "in vivo".
 */
export function normalizedTitleKey(title: string | null | undefined): string | null {
  if (title == null || title.length === 0) return null;
  const norm = plainMetadataText(title)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return norm.length < 10 ? null : norm;
}

/**
 * Compute a title-based fingerprint for cross-source dedup.
 * Hash of normalized title (lowercase, strip non-alphanumeric) + first author last name.
 * Returns null if title is missing/empty or too short.
 */
export function computeTitleFingerprint(
  title: string | null | undefined,
  authors: string[] | undefined,
): string | null {
  const norm = normalizedTitleKey(title);
  if (norm == null) return null;
  const firstAuthor = normalizeMetadataAuthors(authors)[0]?.split(/\s+/).pop()?.toLowerCase() ?? "";
  return createHash("sha256").update(`${norm}:${firstAuthor}`).digest("hex").slice(0, 24);
}
