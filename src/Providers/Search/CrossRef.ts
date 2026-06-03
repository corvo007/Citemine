import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { extractDomain } from "@/Providers/Search/DomainUtils";
import { getPreprintPdfUrl } from "@/Lib/PreprintUrls";
import { normalizePaperType } from "@/Lib/PaperTypeNormalize";
import type { SearchAdapter } from "./types";

const CrossRefWorkSchema = z
  .object({
    DOI: z.string(),
    title: z.array(z.string()),
    author: z.array(z.object({ given: z.string().optional(), family: z.string().optional() }).passthrough()).optional(),
    published: z.object({ "date-parts": z.array(z.array(z.number())) }).optional(),
    "is-referenced-by-count": z.number(),
    abstract: z.string().optional(),
    "container-title": z.array(z.string()).optional().default([]),
    link: z.array(z.object({ URL: z.string(), "content-type": z.string() }).passthrough()).optional(),
    volume: z.string().optional(),
    issue: z.string().optional(),
    page: z.string().optional(),
    type: z.string().optional(),
    publisher: z.string().optional(),
  })
  .passthrough();

/** CrossRef work result (simplified fields) */
export type CrossRefWork = z.infer<typeof CrossRefWorkSchema>;

const CrossRefSearchResponseSchema = z
  .object({
    message: z
      .object({
        items: z.array(CrossRefWorkSchema),
        "total-results": z.number(),
      })
      .passthrough(),
  })
  .passthrough();

const CR_BASE = "https://api.crossref.org/works";

/** Search CrossRef */
export async function searchCrossRef(query: string, limit: number = 20, signal?: AbortSignal): Promise<CrossRefWork[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query,
        rows: String(limit),
        sort: "relevance",
        filter: "type:journal-article,type:proceedings-article,type:posted-content",
        select:
          "DOI,title,author,published,is-referenced-by-count,abstract,container-title,link,volume,issue,page,type,publisher",
      });

      const response = await http.fetch(`${CR_BASE}?${params.toString()}`, {
        timeout: 15_000,
        signal,
      });

      if (!response.ok) {
        throw new Error(`CrossRef API error: ${response.status} ${await response.text()}`);
      }

      const data = CrossRefSearchResponseSchema.parse(await response.json());
      return data.message.items;
    },
    {
      label: "CrossRef search",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
    },
  );
}

/** Normalize CrossRef result to NormalizedPaper. */
export function normalizeCrossRefWork(p: CrossRefWork): NormalizedPaper {
  const landingPageUrl = `https://doi.org/${p.DOI}`;
  const journal = p["container-title"]?.[0] ?? null;
  return {
    doi: p.DOI,
    title: p.title?.[0] ?? "Untitled",
    authors: (p.author ?? []).map((a) => `${a.given ?? ""} ${a.family ?? ""}`.trim()),
    year: p.published?.["date-parts"]?.[0]?.[0] ?? null,
    citationCount: p["is-referenced-by-count"],
    isRetracted: false,
    pdfUrl: p.link?.find((l) => l["content-type"] === "application/pdf")?.URL ?? getPreprintPdfUrl(p.DOI, journal),
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal,
    abstract: p.abstract ?? null,
    volume: p.volume ?? null,
    issue: p.issue ?? null,
    pages: p.page ?? null,
    paperType: normalizePaperType(p.type ?? null),
    language: null,
    publisher: p.publisher ?? null,
  };
}

export const adapter: SearchAdapter<"crossref"> = {
  async search(_config, _plan, plain, limit, signal) {
    return (await searchCrossRef(plain, limit, signal)).map(normalizeCrossRefWork);
  },
};
