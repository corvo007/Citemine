import { withRetry } from "@/Lib/Retry";

/** CrossRef work result (simplified fields) */
export interface CrossRefWork {
  DOI: string;
  title: string[];
  author: Array<{ given?: string; family?: string }> | undefined;
  published: { "date-parts": number[][] } | undefined;
  "is-referenced-by-count": number;
  abstract: string | undefined;
  "container-title": string[];
  link: Array<{ URL: string; "content-type": string }> | undefined;
}

interface CrossRefSearchResponse {
  message: {
    items: CrossRefWork[];
    "total-results": number;
  };
}

const CR_BASE = "https://api.crossref.org/works";

/** Search CrossRef */
export async function searchCrossRef(query: string, limit: number = 20): Promise<CrossRefWork[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query,
        rows: String(limit),
        sort: "relevance",
        select: "DOI,title,author,published,is-referenced-by-count,abstract,container-title,link",
      });

      const response = await fetch(`${CR_BASE}?${params.toString()}`, {
        headers: { "User-Agent": "paper-qa-ui/1.0 (mailto:dev@example.com)" },
      });

      if (!response.ok) {
        throw new Error(`CrossRef API error: ${response.status} ${await response.text()}`);
      }

      const data = (await response.json()) as CrossRefSearchResponse;
      return data.message.items;
    },
    { label: "CrossRef search", attempts: 2, baseDelayMs: 2000 },
  );
}
