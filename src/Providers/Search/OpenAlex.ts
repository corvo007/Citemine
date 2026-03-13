import { withRetry } from "@/Lib/Retry";

/** OpenAlex work result (simplified fields) */
export interface OpenAlexWork {
  id: string;
  doi: string | null;
  title: string;
  authorships: Array<{ author: { display_name: string } }>;
  publication_year: number | null;
  cited_by_count: number;
  open_access: { is_oa: boolean; oa_url: string | null };
  abstract_inverted_index: Record<string, number[]> | null;
  primary_location: { source: { display_name: string } | null } | null;
  is_retracted: boolean;
}

interface OpenAlexSearchResponse {
  results: OpenAlexWork[];
  meta: { count: number };
}

const OA_BASE = "https://api.openalex.org/works";

/** Search OpenAlex */
export async function searchOpenAlex(query: string, limit: number = 20): Promise<OpenAlexWork[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        search: query,
        per_page: String(limit),
        sort: "relevance_score:desc",
        select:
          "id,doi,title,authorships,publication_year,cited_by_count,open_access,abstract_inverted_index,primary_location,is_retracted",
      });

      const response = await fetch(`${OA_BASE}?${params.toString()}`, {
        headers: { "User-Agent": "paper-qa-ui/1.0 (mailto:dev@example.com)" },
      });

      if (!response.ok) {
        throw new Error(`OpenAlex API error: ${response.status} ${await response.text()}`);
      }

      const data = (await response.json()) as OpenAlexSearchResponse;
      return data.results;
    },
    { label: "OpenAlex search", attempts: 2, baseDelayMs: 2000 },
  );
}

/** Reconstruct abstract from OpenAlex inverted index */
export function invertAbstract(invertedIndex: Record<string, number[]> | null): string | null {
  if (invertedIndex === null) return null;

  const words: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      words.push([pos, word]);
    }
  }

  words.sort((a, b) => a[0] - b[0]);
  return words.map(([, w]) => w).join(" ");
}
