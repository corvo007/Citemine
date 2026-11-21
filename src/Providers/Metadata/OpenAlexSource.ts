import { withRetry } from "@/Lib/Concurrency/Retry";
import { parseEach } from "@/Lib/ParseEach";
import { openAlexFetch } from "@/Providers/Search/OpenAlexClient";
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
        per_page: "1",
        select: "display_name,type,works_count,cited_by_count,summary_stats",
      });

      const response = await openAlexFetch(`${OA_SOURCES}?${params.toString()}`, { apiKey, timeoutMs: 10_000, signal });

      if (!response.ok) {
        throw new Error(`OpenAlex Sources API error: ${response.status}`);
      }

      const data = sourceResponseSchema.parse(await response.json());
      // The name check below still guards the first valid candidate.
      const first = parseEach(sourceSchema, data.results, "OpenAlex sources")[0];
      if (first === undefined) return null;

      // Validate: OpenAlex search is fuzzy — reject if display_name doesn't match input
      if (!isSimilarJournalName(journalName, first.display_name)) {
        log.warn({ module: "OpenAlex" }, `Rejected fuzzy match: "${journalName}" → "${first.display_name}"`);
        return null;
      }

      return {
        displayName: first.display_name,
        type: first.type,
        worksCount: first.works_count,
        citedByCount: first.cited_by_count,
        twoYrMeanCitedness: first.summary_stats["2yr_mean_citedness"],
        hIndex: first.summary_stats.h_index,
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

/** Check if two journal names are similar enough (case-insensitive, normalized).
 * Accepts if one contains the other, or if both normalize to the same string. */
function isSimilarJournalName(input: string, candidate: string): boolean {
  const a = input.toLowerCase().trim();
  const b = candidate.toLowerCase().trim();
  if (a === b) return true;
  if (a.includes(b) || b.includes(a)) return true;
  // Strip common noise: "the", "of", punctuation
  const norm = (s: string): string => s.replace(/\b(the|of|and|&)\b/gi, "").replace(/[^a-z0-9]/g, "");
  return norm(a) === norm(b);
}
