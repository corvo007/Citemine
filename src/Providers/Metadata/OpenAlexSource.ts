import { withRetry } from "@/Lib/Concurrency/Retry";
import { parseEach } from "@/Lib/ParseEach";
import { openAlexFetch } from "@/Providers/Clients/OpenAlex";
import { z } from "zod";
import { log } from "@/Lib/Logger";

/** OpenAlex source summary stats */
export interface OpenAlexSourceStats {
  displayName: string;
  type: string;
  worksCount: number;
  citedByCount: number;
  twoYrMeanCitedness: number;
  hIndex: number;
}

const sourceSchema = z
  .object({
    display_name: z.string(),
    type: z.string(),
    works_count: z.number(),
    cited_by_count: z.number(),
    summary_stats: z
      .object({
        "2yr_mean_citedness": z.number(),
        h_index: z.number(),
        i10_index: z.number(),
      })
      .passthrough(),
  })
  .passthrough();

const sourceResponseSchema = z.object({ results: z.array(z.unknown()) }).passthrough();

const OA_SOURCES = "https://api.openalex.org/sources";

/**
 * Look up journal quality from OpenAlex Sources API.
 * Returns null if no match found.
 */
export async function lookupOpenAlexSource(
  journalName: string,
  signal?: AbortSignal,
  apiKey?: string,
): Promise<OpenAlexSourceStats | null> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        search: journalName,
        per_page: "5",
        select: "display_name,type,works_count,cited_by_count,summary_stats",
      });

      const response = await openAlexFetch(`${OA_SOURCES}?${params.toString()}`, { apiKey, timeoutMs: 10_000, signal });

      if (!response.ok) {
        throw new Error(`OpenAlex Sources API error: ${response.status}`);
      }

      const data = sourceResponseSchema.parse(await response.json());
      const candidates = parseEach(sourceSchema, data.results, "OpenAlex sources");
      if (candidates.length === 0) return null;

      // Prefer exact case-insensitive match first, then normalized equality across top 5 results.
      const lowerInput = journalName.toLowerCase().trim();
      const matched =
        candidates.find((c) => c.display_name.toLowerCase().trim() === lowerInput) ??
        candidates.find((c) => isSimilarJournalName(journalName, c.display_name));

      if (matched === undefined) {
        log.warn(
          { module: "OpenAlex" },
          `Rejected fuzzy matches for "${journalName}": ${candidates.map((c) => `"${c.display_name}"`).join(", ")}`,
        );
        return null;
      }

      return {
        displayName: matched.display_name,
        type: matched.type,
        worksCount: matched.works_count,
        citedByCount: matched.cited_by_count,
        twoYrMeanCitedness: matched.summary_stats["2yr_mean_citedness"],
        hIndex: matched.summary_stats.h_index,
      };
    },
    {
      label: `OpenAlex source:${journalName}`,
      attempts: 2,
      baseDelayMs: 2000,
      signal,
    },
  );
}

/**
 * Check whether two journal names refer to the same journal (case-insensitive exact match,
 * or identical after stripping common connector words and punctuation). Substring matching
 * is deliberately disallowed so short names like "nature" cannot match "Nature Communications".
 */
export function isSimilarJournalName(input: string, candidate: string): boolean {
  const a = input.toLowerCase().trim();
  const b = candidate.toLowerCase().trim();
  if (a === b) return true;
  const norm = (s: string): string =>
    s
      .replace(/\b(the|of|and)\b/gi, "")
      .replace(/&/g, "")
      .replace(/[^a-z0-9]/g, "");
  const na = norm(a);
  const nb = norm(b);
  return na.length > 0 && na === nb;
}
