import { z } from "zod";
import { parseEach } from "@/Lib/ParseEach";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { extractDomain } from "@/Providers/Search/DomainUtils";
import { getPreprintPdfUrl } from "@/Lib/Acquisition/PreprintUrls";
import { normalizeLanguageCode } from "@/Lib/Paper/LanguageNormalize";
import type { SearchAdapter } from "./Types";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { retractedByTitle } from "@/Lib/Paper/WorkIdentity";

const CoreWorkSchema = z
  .object({
    id: z.number(),
    title: z.string(),
    documentType: z.string().nullish(),
    abstract: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    authors: z.array(z.object({ name: z.string() }).passthrough()),
    doi: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    yearPublished: z
      .number()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    citationCount: z
      .number()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    /** Always 404 in practice — do not use for PDF download */
    downloadUrl: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    /** Institutional repository direct links — primary PDF source */
    sourceFulltextUrls: z.array(z.string()).optional().default([]),
    journals: z
      .array(z.object({ title: z.string().nullable(), identifiers: z.array(z.string()) }).passthrough())
      .optional()
      .default([]),
    /** Language as { code, name } object per CORE API */
    language: z
      .object({ code: z.string().optional(), name: z.string().optional() })
      .passthrough()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  .passthrough();

/** CORE work result (simplified — only fields we need) */
export type CoreWork = z.infer<typeof CoreWorkSchema>;

const CoreSearchResponseSchema = z
  .object({
    totalHits: z.number(),
    results: z.array(z.unknown()),
  })
  .passthrough();

const CORE_BASE = "https://api.core.ac.uk/v3/search/works/";
const EXCLUDED_DOCUMENT_TYPE = /(?:^|[^a-z])(?:thesis|theses|datasets?|patents?|presentations?|slides?)(?:$|[^a-z])/i;

/** Search CORE (core.ac.uk) — works with or without API key */
export async function searchCore(
  query: string,
  limit: number,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<CoreWork[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        // CORE returns documentType metadata, but rejects it as a searchable field.
        q: query,
        limit: String(limit),
      });

      const headers: Record<string, string> = {};
      if (apiKey != null && apiKey.length > 0) {
        headers["Authorization"] = `Bearer ${apiKey}`;
      }

      const response = await http.fetch(`${CORE_BASE}?${params.toString()}`, {
        headers,
        timeout: 15_000,
        signal,
      });

      if (!response.ok) {
        const body = await response.text();
        throw new Error(`CORE API error: ${response.status} ${body.slice(0, 200)}`);
      }

      const data = CoreSearchResponseSchema.parse(await response.json());
      return parseEach(CoreWorkSchema, data.results, "CORE search").filter(
        (work) => !EXCLUDED_DOCUMENT_TYPE.test(work.documentType?.replace(/([a-z])([A-Z])/g, "$1 $2") ?? ""),
      );
    },
    {
      label: "CORE search",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
    },
  );
}

/** Normalize CORE result to NormalizedPaper. */
export function normalizeCoreWork(p: CoreWork): NormalizedPaper {
  const doi = p.doi;
  const journal = p.journals?.[0]?.title ?? null;
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : null;
  return {
    doi,
    title: plainMetadataText(p.title),
    authors: p.authors.map((a) => a.name),
    year: p.yearPublished,
    citationCount: p.citationCount,
    isRetracted: retractedByTitle(p.title),
    pdfUrl: p.sourceFulltextUrls?.[0] ?? getPreprintPdfUrl(doi, journal),
    pdfUrlAlternates: p.sourceFulltextUrls.length > 1 ? p.sourceFulltextUrls.slice(1) : undefined,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal,
    abstract: cleanAbstractText(p.abstract),
    isOpenAccess: true,
    language: normalizeLanguageCode(p.language?.code),
  };
}

export const adapter: SearchAdapter<"core"> = {
  async search(config, _plan, plain, limit, signal) {
    return (await searchCore(plain, limit, config.apiKey, signal)).map(normalizeCoreWork);
  },
  // 150 requests a minute per key (x-ratelimit-limit, 11-01); one request per rewrite.
  parallelRewrites: true,
};
