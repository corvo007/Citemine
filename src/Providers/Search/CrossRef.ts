import { z } from "zod";
import { decodeHtmlEntities } from "@/Lib/HtmlEntities";
import pMap from "p-map";
import { withRetry } from "@/Lib/Retry";
import { ProviderError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";
import { http } from "@/Lib/HttpClient";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { extractDomain } from "@/Providers/Search/DomainUtils";
import { getPreprintPdfUrl } from "@/Lib/PreprintUrls";
import { normalizePaperType } from "@/Lib/PaperTypeNormalize";
import { parseEach } from "@/Lib/ParseEach";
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
        items: z.array(z.unknown()),
        "total-results": z.number(),
      })
      .passthrough(),
  })
  .passthrough();

const CR_BASE = "https://api.crossref.org/works";

const CrossRefRecordSchema = z.object({
  message: CrossRefWorkSchema.extend({
    reference: z
      .array(z.object({ DOI: z.string().nullish() }).passthrough())
      .optional()
      .default([]),
  }),
});

async function fetchCrossRefRecord(doi: string, signal?: AbortSignal) {
  return withRetry(
    async () => {
      const response = await http.fetch(`${CR_BASE}/${encodeURIComponent(doi)}`, { timeout: 15_000, signal });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProviderError(`Crossref metadata: HTTP ${response.status}`, "crossref", response.status >= 500, {
          upstreamStatus: response.status,
        });
      }
      return CrossRefRecordSchema.parse(await response.json()).message;
    },
    { label: "Crossref metadata", attempts: 2, signal },
  );
}

/** Resolve exact deposited reference DOIs; never substitute fuzzy title matches. */
export async function getCrossRefReferences(
  doi: string,
  limit: number,
  signal?: AbortSignal,
): Promise<NormalizedPaper[]> {
  const seed = await fetchCrossRefRecord(doi, signal);
  const dois = [...new Set(seed.reference.flatMap((ref) => (ref.DOI == null ? [] : [ref.DOI.toLowerCase()])))].slice(
    0,
    Math.min(limit, 100),
  );
  return getCrossRefWorksByDoi(dois, signal);
}

/** Shared exact-DOI metadata resolution for deposited references and external citation graphs. */
export async function getCrossRefWorksByDoi(dois: string[], signal?: AbortSignal): Promise<NormalizedPaper[]> {
  if (dois.length === 0) return [];
  const papers = await pMap(
    dois,
    async (refDoi) => {
      signal?.throwIfAborted();
      try {
        return normalizeCrossRefWork(await fetchCrossRefRecord(refDoi, signal));
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof Error && error.name === "AbortError") throw error;
        log.warn({ module: "CrossrefMetadata", doi: refDoi, err: error }, "DOI metadata unavailable");
        return null;
      }
    },
    { concurrency: 3, signal },
  );
  const resolved = papers.filter((paper): paper is NormalizedPaper => paper !== null);
  if (resolved.length === 0)
    throw new ProviderError("DOIs were found, but their Crossref metadata could not be retrieved.", "crossref", true);
  return resolved;
}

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
      return parseEach(CrossRefWorkSchema, data.message.items, "CrossRef search");
    },
    {
      label: "CrossRef search",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
    },
  );
}

/**
 * Crossref deposits keep XML escaping ("Protein &amp; Cell"), inline markup ("<i>Pten</i>", "<sub>2</sub>")
 * and line breaks in titles, container titles and names.
 */
function cleanDeposit(text: string): string {
  return decodeHtmlEntities(text)
    .replace(/<\/?(?:sub|sup)>/gi, "") // CO<sub>2</sub> → CO2
    .replace(/(\w)<\/?[a-z][^<>]*>(?=\w)/gi, "$1 ") // DNA<i>versus</i>RNA → DNA versus RNA
    .replace(/<\/?[a-z][^<>]*>/gi, "") // Cyclo-<i>para</i>-azulenes → Cyclo-para-azulenes
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalize CrossRef result to NormalizedPaper. */
export function normalizeCrossRefWork(p: CrossRefWork): NormalizedPaper {
  const landingPageUrl = `https://doi.org/${p.DOI}`;
  const journal = p["container-title"]?.[0] ?? null;
  return {
    doi: p.DOI,
    title: cleanDeposit(p.title?.[0] ?? "Untitled"),
    authors: (p.author ?? []).map((a) => cleanDeposit(`${a.given ?? ""} ${a.family ?? ""}`)),
    year: p.published?.["date-parts"]?.[0]?.[0] ?? null,
    citationCount: p["is-referenced-by-count"],
    isRetracted: false,
    pdfUrl: p.link?.find((l) => l["content-type"] === "application/pdf")?.URL ?? getPreprintPdfUrl(p.DOI, journal),
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal: journal == null ? null : cleanDeposit(journal),
    abstract: p.abstract ?? null,
    volume: p.volume ?? null,
    issue: p.issue ?? null,
    pages: p.page ?? null,
    paperType: normalizePaperType(p.type ?? null),
    language: null,
    publisher: p.publisher == null ? null : cleanDeposit(p.publisher),
  };
}

export const adapter: SearchAdapter<"crossref"> = {
  async search(_config, _plan, plain, limit, signal) {
    return (await searchCrossRef(plain, limit, signal)).map(normalizeCrossRefWork);
  },
};
