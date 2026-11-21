import { z } from "zod";
import { parseEach } from "@/Lib/ParseEach";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { ProviderError, RateLimitError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { http } from "@/Lib/HttpClient";
import { extractDomain } from "@/Providers/Search/DomainUtils";
import { getPreprintPdfUrl } from "@/Lib/Acquisition/PreprintUrls";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { normalizePaperType } from "@/Lib/Paper/PaperTypeNormalize";
import type { SearchAdapter } from "./Types";
import { apiKeyOf, doisOf, type ReferenceAdapter } from "@/Providers/References/Types";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { retractedByTitle } from "@/Lib/Paper/WorkIdentity";

export const s2PaperSchema = z
  .object({
    paperId: z.string(),
    externalIds: z
      .object({
        DOI: z.string().optional(),
        PubMed: z.string().optional(),
        PubMedCentral: z.string().optional(),
        ArXiv: z.string().optional(),
      })
      .passthrough()
      .nullable(),
    title: z.string(),
    authors: z.array(z.object({ name: z.string() }).passthrough()),
    year: z.number().nullable(),
    citationCount: z.number().nullable(),
    isOpenAccess: z.boolean(),
    openAccessPdf: z.object({ url: z.string() }).nullable(),
    abstract: z.string().nullable(),
    journal: z
      .object({ name: z.string().optional(), volume: z.string().optional(), pages: z.string().optional() })
      .passthrough()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    isRetracted: z.boolean().optional().default(false),
    publicationTypes: z.array(z.string()).nullable().optional(),
    s2FieldsOfStudy: z
      .array(z.object({ category: z.string(), source: z.string().optional() }).passthrough())
      .nullable()
      .optional(),
    publicationVenue: z
      .object({ name: z.string().optional(), type: z.string().optional() })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

export type S2Paper = z.infer<typeof s2PaperSchema>;

const S2SearchResponseSchema = z
  .object({
    total: z.number(),
    data: z.array(z.unknown()),
  })
  .passthrough();

const S2_BASE = "https://api.semanticscholar.org/graph/v1";
const S2_RECS_BASE = "https://api.semanticscholar.org/recommendations/v1";
const S2_FIELDS =
  "paperId,externalIds,title,authors,year,citationCount,isOpenAccess,openAccessPdf,abstract,journal,publicationTypes,s2FieldsOfStudy";

function s2Headers(apiKey?: string): Record<string, string> {
  const h: Record<string, string> = {};
  if (apiKey != null && apiKey.length > 0) h["x-api-key"] = apiKey;
  return h;
}

/** Search Semantic Scholar (relevance endpoint — kept as fallback) */
export async function searchSemanticScholar(
  query: string,
  limit: number,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<S2Paper[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query,
        limit: String(limit),
        fields: S2_FIELDS,
        publicationTypes: "JournalArticle,Review,Conference",
      });

      const response = await http.fetch(`${S2_BASE}/paper/search?${params.toString()}`, {
        headers: s2Headers(apiKey),
        timeout: 15_000,
        signal,
      });
      if (!response.ok) {
        throw new Error(`S2 relevance search error: ${response.status} ${await response.text()}`);
      }

      return parseEach(s2PaperSchema, S2SearchResponseSchema.parse(await response.json()).data, "S2 search");
    },
    {
      label: "S2 relevance search",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
      service: "s2",
    },
  );
}

// ─── Bulk Search (preferred — supports advanced query syntax + sorting) ───

const S2BulkResponseSchema = z
  .object({
    total: z.number(),
    token: z.string().nullable().optional(),
    data: z.array(z.unknown()),
  })
  .passthrough();

/** Bulk search — S2-recommended endpoint, supports sort + advanced query syntax */
export async function searchS2Bulk(
  query: string,
  limit: number,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<S2Paper[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query,
        fields: S2_FIELDS,
        publicationTypes: "JournalArticle,Review,Conference",
        sort: "citationCount:desc",
      });

      const response = await http.fetch(`${S2_BASE}/paper/search/bulk?${params.toString()}`, {
        headers: s2Headers(apiKey),
        timeout: 15_000,
        signal,
      });
      if (!response.ok) {
        throw new Error(`S2 bulk search error: ${response.status} ${await response.text()}`);
      }

      return parseEach(s2PaperSchema, S2BulkResponseSchema.parse(await response.json()).data, "S2 bulk search").slice(
        0,
        limit,
      );
    },
    {
      label: "S2 bulk search",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
    },
  );
}

// ─── Batch Paper Lookup (by DOI, S2 ID, PMID, ArXiv ID) ───

/** Batch lookup — resolve multiple paper IDs in one request (max 500) */
export async function batchLookupS2(
  ids: string[],
  fields?: string,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<S2Paper[]> {
  if (ids.length === 0) return [];
  return withRetry(
    async () => {
      const params = new URLSearchParams({ fields: fields ?? S2_FIELDS });
      const response = await http.fetch(`${S2_BASE}/paper/batch?${params.toString()}`, {
        method: "POST",
        headers: { ...s2Headers(apiKey), "Content-Type": "application/json" },
        body: JSON.stringify({ ids: ids.slice(0, 500) }),
        timeout: 15_000,
        signal,
      });
      if (!response.ok) {
        throw new Error(`S2 batch lookup error: ${response.status} ${await response.text()}`);
      }

      const raw = parseEach(
        s2PaperSchema.nullable(),
        z.array(z.unknown()).parse(await response.json()),
        "S2 batch lookup",
      );
      return raw.filter((p): p is z.infer<typeof s2PaperSchema> => p !== null);
    },
    {
      label: "S2 batch lookup",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
      service: "s2",
    },
  );
}

// ─── Recommendations (multi-seed paper similarity) ───

const S2RecsResponseSchema = z
  .object({
    recommendedPapers: z.array(z.unknown()),
  })
  .passthrough();

// ─── Citation Chain (references + citations) ───

const S2ReferenceItemSchema = z.object({ citedPaper: s2PaperSchema.nullable() }).passthrough();
const S2CitationItemSchema = z.object({ citingPaper: s2PaperSchema.nullable() }).passthrough();

const S2ReferencesResponseSchema = z
  .object({
    data: z.array(z.unknown()).nullable(),
  })
  .passthrough();

const S2CitationsResponseSchema = z
  .object({
    data: z.array(z.unknown()).nullable(),
  })
  .passthrough();

/** Public citation graph endpoints can be read without credentials. A rejected
 * stored key must not make them less accessible than an anonymous request.
 * Never fall back on rate limits, server errors or cancellation. */
async function fetchCitationGraph(
  url: string,
  apiKey: string | undefined,
  signal: AbortSignal | undefined,
  label: string,
) {
  const request = (key?: string) => http.fetch(url, { headers: s2Headers(key), timeout: 15_000, signal });
  let response = await request(apiKey);
  if (apiKey != null && apiKey.length > 0 && (response.status === 401 || response.status === 403)) {
    await response.body?.cancel();
    signal?.throwIfAborted();
    log.warn(
      { module: "SemanticScholar", status: response.status },
      `${label}: stored API key rejected; trying public access`,
    );
    response = await request();
  }
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel();
    if (status === 429) {
      throw new RateLimitError(
        `${label}: Semantic Scholar rate limit reached; please retry later.`,
        "semantic_scholar",
      );
    }
    throw new ProviderError(
      `${label}: Semantic Scholar returned HTTP ${status}${status === 401 || status === 403 ? "; public access was also denied. Check service access and API credentials." : "."}`,
      "semantic_scholar",
      status >= 500 || status === 408,
      { upstreamStatus: status },
    );
  }
  return response;
}

const s2ReferenceListSchema = z
  .object({
    externalIds: z.object({ DOI: z.string().optional() }).passthrough().nullable().optional(),
    references: z
      .array(z.object({ paperId: z.string().nullable() }).passthrough())
      .nullable()
      .optional(),
  })
  .passthrough();

/** The works each DOI cites, as S2 paper IDs, keyed by lowercase DOI: one request for up to 500 DOIs. */
export async function batchS2ReferenceIds(
  dois: string[],
  apiKey?: string,
  signal?: AbortSignal,
): Promise<Map<string, string[]>> {
  if (dois.length === 0) return new Map();
  return withRetry(
    async () => {
      const params = new URLSearchParams({ fields: "externalIds,references.paperId" });
      const response = await http.fetch(`${S2_BASE}/paper/batch?${params.toString()}`, {
        method: "POST",
        headers: { ...s2Headers(apiKey), "Content-Type": "application/json" },
        body: JSON.stringify({ ids: dois.slice(0, 500).map((doi) => `DOI:${doi}`) }),
        timeout: 15_000,
        signal,
      });
      if (!response.ok)
        throw new ProviderError(
          `S2 batch references error: ${response.status} ${await response.text()}`,
          "semantic_scholar",
          response.status === 429 || response.status >= 500,
        );
      const rows = parseEach(
        s2ReferenceListSchema.nullable(),
        z.array(z.unknown()).parse(await response.json()),
        "S2 batch references",
      );
      const references = new Map<string, string[]>();
      for (const row of rows) {
        const doi = row?.externalIds?.DOI;
        if (doi != null)
          references.set(
            doi.toLowerCase(),
            (row?.references ?? []).flatMap((ref) => (ref.paperId != null ? [ref.paperId] : [])),
          );
      }
      return references;
    },
    { label: "S2 batch references", attempts: 2, baseDelayMs: 2000, signal, service: "s2" },
  );
}

/** Get papers referenced BY the given paper (backward citation chasing) */
export async function getS2References(
  paperId: string,
  limit: number = 10,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<S2Paper[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({ fields: `citedPaper.${S2_FIELDS}`, limit: String(limit) });
      const response = await fetchCitationGraph(
        `${S2_BASE}/paper/${encodeURIComponent(paperId)}/references?${params.toString()}`,
        apiKey,
        signal,
        "S2 references",
      );
      const data = S2ReferencesResponseSchema.parse(await response.json());
      if (data.data === null) {
        throw new ProviderError(
          "Semantic Scholar does not provide this paper's reference list (it may be withheld by the publisher).",
          "semantic_scholar",
          false,
          { referenceDataUnavailable: true },
        );
      }
      // Unresolved references (no S2 paperId) cannot be followed; skip them, keep the rest.
      return parseEach(S2ReferenceItemSchema, data.data, "S2 references")
        .map((d) => d.citedPaper)
        .filter((p): p is S2Paper => p !== null);
    },
    {
      label: "S2 references",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
      service: "s2",
    },
  );
}

/** Get papers that CITE the given paper (forward citation chasing) */
export async function getS2Citations(
  paperId: string,
  limit: number = 10,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<S2Paper[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({ fields: `citingPaper.${S2_FIELDS}`, limit: String(limit) });
      const response = await fetchCitationGraph(
        `${S2_BASE}/paper/${encodeURIComponent(paperId)}/citations?${params.toString()}`,
        apiKey,
        signal,
        "S2 citations",
      );
      const data = S2CitationsResponseSchema.parse(await response.json());
      if (data.data === null) {
        throw new ProviderError(
          "Semantic Scholar does not provide this paper's citing-paper list.",
          "semantic_scholar",
          false,
        );
      }
      return parseEach(S2CitationItemSchema, data.data, "S2 citations")
        .map((d) => d.citingPaper)
        .filter((p): p is S2Paper => p !== null);
    },
    {
      label: "S2 citations",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
      service: "s2",
    },
  );
}

/** Get paper recommendations based on seed papers */
export async function getS2Recommendations(
  positiveIds: string[],
  negativeIds: string[] = [],
  limit: number = 100,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<S2Paper[]> {
  if (positiveIds.length === 0) return [];
  return withRetry(
    async () => {
      const params = new URLSearchParams({ fields: S2_FIELDS, limit: String(limit) });
      const response = await http.fetch(`${S2_RECS_BASE}/papers/?${params.toString()}`, {
        method: "POST",
        headers: { ...s2Headers(apiKey), "Content-Type": "application/json" },
        body: JSON.stringify({ positivePaperIds: positiveIds, negativePaperIds: negativeIds }),
        timeout: 15_000,
        signal,
      });
      if (response.status === 429) {
        // Surfaces as 429 to the UI (not a generic 500): the fix is an S2 API key or a later retry.
        throw new RateLimitError(
          "Semantic Scholar rate limit reached; add an API key or retry later",
          "semantic_scholar",
        );
      }
      if (!response.ok) {
        throw new ProviderError(
          `S2 recommendations error: ${response.status} ${await response.text()}`,
          "semantic_scholar",
        );
      }

      return parseEach(
        s2PaperSchema,
        S2RecsResponseSchema.parse(await response.json()).recommendedPapers,
        "S2 recommendations",
      );
    },
    {
      label: "S2 recommendations",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
      service: "s2",
    },
  );
}

// ─── Normalizer ───

/** Convert S2 API result to NormalizedPaper (single source of truth) */
export function normalizeS2Paper(p: S2Paper): NormalizedPaper {
  const arxivId = p.externalIds?.ArXiv ?? null;
  const doi = p.externalIds?.DOI ?? (arxivId != null ? `10.48550/arXiv.${arxivId}` : null);
  const journal = p.journal?.name == null ? null : plainMetadataText(p.journal.name);
  const landingPageUrl =
    arxivId != null ? `https://ar5iv.labs.arxiv.org/html/${arxivId}` : doi != null ? `https://doi.org/${doi}` : null;
  const pdfUrl =
    p.openAccessPdf?.url ??
    (arxivId != null ? `https://arxiv.org/pdf/${arxivId}` : null) ??
    getPreprintPdfUrl(doi, journal);
  const primaryField = p.s2FieldsOfStudy?.find((f) => f.source === "s2-fos-model")?.category ?? null;
  return {
    doi,
    title: plainMetadataText(p.title),
    authors: p.authors.map((a) => a.name),
    year: p.year,
    citationCount: p.citationCount,
    isRetracted: p.isRetracted || retractedByTitle(p.title),
    pdfUrl,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal,
    abstract: cleanAbstractText(p.abstract),
    s2Id: p.paperId,
    pmid: p.externalIds?.PubMed ?? null,
    pmcid: p.externalIds?.PubMedCentral != null ? `PMC${p.externalIds.PubMedCentral}` : null,
    arxivId,
    volume: p.journal?.volume ?? null,
    pages: p.journal?.pages ?? null,
    paperType: normalizePaperType(p.publicationTypes?.[0]),
    isOpenAccess: p.isOpenAccess,
    primaryCategory: primaryField,
  };
}

/** Adapter for ProviderRegistry — new providers implement this interface. */
export const adapter: SearchAdapter<"semantic_scholar"> = {
  async search(config, _plan, plain, limit, signal) {
    return (await searchSemanticScholar(plain, limit, config.apiKey, signal)).map(normalizeS2Paper);
  },
};

export const referenceAdapter: ReferenceAdapter = {
  paperReferences: (paper, limit, config, signal) =>
    paper.s2Id != null
      ? getS2References(paper.s2Id, limit, apiKeyOf(config), signal).then((refs) => refs.map(normalizeS2Paper))
      : null,
  referenceIds: (papers, config, signal) => batchS2ReferenceIds(doisOf(papers), apiKeyOf(config), signal),
  works: async (ids, config, signal) => {
    const found = await batchLookupS2(ids, undefined, apiKeyOf(config), signal);
    const byId = new Map(found.map((paper) => [paper.paperId, paper]));
    return ids.flatMap((id) => {
      const paper = byId.get(id);
      return paper == null ? [] : [normalizeS2Paper(paper)];
    });
  },
};
