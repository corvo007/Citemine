import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { getSettings } from "@/Services/Settings";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { extractDomain } from "@/Providers/Search/DomainUtils";
import { getPreprintPdfUrl } from "@/Lib/PreprintUrls";
import { normalizeLanguageCode } from "@/Lib/LanguageNormalize";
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
export async function searchCrossRef(query: string, limit: number = 20): Promise<CrossRefWork[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query,
        rows: String(limit),
        sort: "relevance",
        filter: "type:journal-article,type:proceedings-article,type:posted-content",
        select: "DOI,title,author,published,is-referenced-by-count,abstract,container-title,link",
      });

      const email = getSettings().contactEmail || "dev@example.com";
      const response = await http.fetch(`${CR_BASE}?${params.toString()}`, {
        headers: { "User-Agent": `citemine/1.0 (mailto:${email})` },
        timeout: 15_000,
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
    },
  );
}

/** Normalize CrossRef result to NormalizedPaper. */
export function normalizeCrossRefWork(p: CrossRefWork): NormalizedPaper {
  const landingPageUrl = `https://doi.org/${p.DOI}`;
  const raw = p as Record<string, unknown>;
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
    volume: typeof raw.volume === "string" ? raw.volume : null,
    issue: typeof raw.issue === "string" ? raw.issue : null,
    pages: typeof raw.page === "string" ? raw.page : null,
    paperType: normalizePaperType(typeof raw.type === "string" ? raw.type : null),
    language: typeof raw.language === "string" ? normalizeLanguageCode(raw.language) : null,
    publisher: typeof raw.publisher === "string" ? raw.publisher : null,
  };
}

export const adapter: SearchAdapter<"crossref"> = {
  async search(_config, _plan, plain, limit) {
    return (await searchCrossRef(plain, limit)).map(normalizeCrossRefWork);
  },
};
