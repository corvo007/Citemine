/**
 * DOI quality classification — gate dispatch on malformed / unrecoverable DOIs
 * before round-tripping to provider APIs.
 *
 * Three-tier:
 * - `invalid` — doesn't match `10.<registrant>/<suffix>` or has empty suffix.
 *   No provider can use it; resolvePdfUrl short-circuits.
 * - `low_confidence` — well-formed but with markers that almost never yield a
 *   PDF (PDF URL stored as DOI by mistake, ISBN encoded as DOI, conference
 *   abstract IDs with multi-underscore suffixes). Providers may still try if
 *   they have publisher-specific knowledge.
 * - `valid` — normal dispatch.
 *
 * SciHub keeps its own broader skip list (preprint prefixes, supplements) —
 * those are SciHub-coverage facts, not DOI-quality facts.
 */

export type DoiQuality = "invalid" | "low_confidence" | "valid";

const DOI_FORMAT = /^10\.\d{4,9}\/\S+$/;

export function validateDoi(doi: string | null | undefined): DoiQuality {
  if (doi == null) return "invalid";
  const trimmed = doi.trim();
  if (trimmed.length === 0 || !DOI_FORMAT.test(trimmed)) return "invalid";

  const lower = trimmed.toLowerCase();
  const suffix = lower.slice(lower.indexOf("/") + 1);
  if (suffix.length < 4) return "invalid";

  if (suffix.includes(".pdf")) return "low_confidence"; // PDF URL accidentally stored as DOI
  if (suffix.includes("978-")) return "low_confidence"; // ISBN encoded as DOI
  // 3+ underscores: conference abstract / dataset ID heuristic (`s1234_a567_b89` patterns)
  const underscoreCount = (suffix.match(/_/g) ?? []).length;
  if (underscoreCount >= 3) return "low_confidence";

  return "valid";
}
