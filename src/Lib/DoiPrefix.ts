/**
 * DOI prefix → publisher lookup.
 *
 * Data source: TomDemeranville's CrossRef registrant snapshot
 * (https://gist.github.com/TomDemeranville/8699224), bundled at
 * resources/doi-prefixes.json with publisher names canonicalized at build
 * time (e.g. "Wiley Blackwell (...)" → "wiley", "Elsevier - WB Saunders" →
 * "elsevier"). DOI prefixes are stable identifiers — they don't change when
 * publishers are acquired — so the 2013 snapshot remains structurally
 * accurate for routing decisions.
 *
 * Used by:
 * - PdfSourceDispatch — to skip publisher-specific providers that can't
 *   possibly handle a given DOI's publisher.
 * - Trace / provenance analysis — to attribute papers to publishers.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const prefixEntrySchema = z.object({
  /** Canonicalized publisher id (e.g. "wiley", "elsevier", "springer") */
  publisher: z.string(),
  /** Original publisher name from CrossRef (for trace context, not routing) */
  name: z.string(),
});
const prefixIndexSchema = z.record(z.string(), prefixEntrySchema);

export type PrefixEntry = z.infer<typeof prefixEntrySchema>;

let cache: Map<string, PrefixEntry> | null = null;

function loadIndex(): Map<string, PrefixEntry> {
  if (cache != null) return cache;
  const path = fileURLToPath(new URL("../../resources/doi-prefixes.json", import.meta.url));
  const raw = prefixIndexSchema.parse(JSON.parse(readFileSync(path, "utf-8")));
  cache = new Map(Object.entries(raw));
  return cache;
}

/**
 * Look up both canonical publisher id and original publisher name for a DOI.
 * Returns null when the prefix is not in the registry (long-tail or new
 * post-2013 prefix). Callers should treat null as "unknown publisher" and
 * fall through to universal providers.
 */
export function getPublisherInfoByDoi(doi: string): PrefixEntry | null {
  if (doi.length === 0) return null;
  const slash = doi.indexOf("/");
  const prefix = slash > 0 ? doi.substring(0, slash) : doi;
  return loadIndex().get(prefix) ?? null;
}

/** Look up the canonical publisher id for a DOI. Returns null when unknown. */
export function getPublisherByDoi(doi: string): string | null {
  return getPublisherInfoByDoi(doi)?.publisher ?? null;
}

/** Set of canonical publisher ids that appear in the registry (for startup validation). */
export function listKnownPublishers(): Set<string> {
  const result = new Set<string>();
  for (const entry of loadIndex().values()) result.add(entry.publisher);
  return result;
}
