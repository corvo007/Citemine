import { withRetry } from "@/Lib/Retry";

/** OpenAlex source summary stats */
export interface OpenAlexSourceStats {
  displayName: string;
  type: string;
  worksCount: number;
  citedByCount: number;
  twoYrMeanCitedness: number;
  hIndex: number;
}

interface SourceResponse {
  results: Array<{
    display_name: string;
    type: string;
    works_count: number;
    cited_by_count: number;
    summary_stats: {
      "2yr_mean_citedness": number;
      h_index: number;
      i10_index: number;
    };
  }>;
}

const OA_SOURCES = "https://api.openalex.org/sources";

/**
 * Look up journal quality from OpenAlex Sources API.
 * Returns null if no match found.
 */
export async function lookupOpenAlexSource(journalName: string): Promise<OpenAlexSourceStats | null> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        search: journalName,
        per_page: "1",
        select: "display_name,type,works_count,cited_by_count,summary_stats",
      });

      const response = await fetch(`${OA_SOURCES}?${params.toString()}`, {
        headers: { "User-Agent": "paper-qa-ui/1.0 (mailto:dev@example.com)" },
      });

      if (!response.ok) {
        throw new Error(`OpenAlex Sources API error: ${response.status}`);
      }

      const data = (await response.json()) as SourceResponse;
      const first = data.results[0];
      if (first === undefined) return null;

      return {
        displayName: first.display_name,
        type: first.type,
        worksCount: first.works_count,
        citedByCount: first.cited_by_count,
        twoYrMeanCitedness: first.summary_stats["2yr_mean_citedness"],
        hIndex: first.summary_stats.h_index,
      };
    },
    { label: `OpenAlex source:${journalName}`, attempts: 2, baseDelayMs: 2000 },
  );
}
