import { withRetry } from "@/Lib/Retry";
import type { S2Paper } from "@/Types/Retrieval";

export type { S2Paper };

interface S2SearchResponse {
  total: number;
  data: S2Paper[];
}

const S2_BASE = "https://api.semanticscholar.org/graph/v1";
const S2_FIELDS =
  "paperId,externalIds,title,authors,year,citationCount,isOpenAccess,openAccessPdf,abstract,journal,isRetracted";

/** Search Semantic Scholar */
export async function searchSemanticScholar(query: string, limit: number, apiKey?: string): Promise<S2Paper[]> {
  return withRetry(
    async () => {
      const headers: Record<string, string> = {};
      if (apiKey !== undefined && apiKey.length > 0) {
        headers["x-api-key"] = apiKey;
      }

      const params = new URLSearchParams({
        query,
        limit: String(limit),
        fields: S2_FIELDS,
      });

      const response = await fetch(`${S2_BASE}/paper/search?${params.toString()}`, { headers });
      if (!response.ok) {
        throw new Error(`Semantic Scholar API error: ${response.status} ${await response.text()}`);
      }

      const data = (await response.json()) as S2SearchResponse;
      return data.data;
    },
    { label: "Semantic Scholar search", attempts: 2, baseDelayMs: 2000 },
  );
}
