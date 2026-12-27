/** Europe PMC REST client: search, DOI lookup and PDF links. Used by the PubMed and bioRxiv search providers, the OA-direct PDF source and full-text PMC recovery. */
import { z } from "zod";
import { BoundedMap } from "@/Lib/Concurrency/BoundedMap";
import { parseEach } from "@/Lib/ParseEach";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import { urlHostname } from "@/Lib/Acquisition/UrlHost";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { getPreprintPdfUrl } from "@/Lib/Acquisition/PreprintUrls";
import { normalizeLanguageCode } from "@/Lib/Paper/LanguageNormalize";
import { normalizePaperType } from "@/Lib/Paper/PaperTypeNormalize";
import { isArticlePdfCandidate } from "@/Lib/Acquisition/ArticlePdfUrl";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { retractedByTitle } from "@/Lib/Paper/WorkIdentity";
import { responseError } from "@/Lib/Errors/ResponseError";

const optionalStringSchema = z
  .string()
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const optionalStringishSchema = z
  .union([z.string(), z.number()])
  .nullable()
  .optional()
  .transform((value) => (value == null ? null : String(value)));

const EuropePmcAuthorSchema = z
  .object({
    fullName: optionalStringSchema,
    collectiveName: optionalStringSchema,
    firstName: optionalStringSchema,
    lastName: optionalStringSchema,
    initials: optionalStringSchema,
  })
  .passthrough();

const EuropePmcJournalInfoSchema = z
  .object({
    volume: optionalStringishSchema,
    issue: optionalStringishSchema,
    journal: z
      .object({
        title: optionalStringSchema,
        medlineAbbreviation: optionalStringSchema,
        isoabbreviation: optionalStringSchema,
      })
      .passthrough()
      .nullable()
      .optional()
      .transform((value) => value ?? null),
  })
  .passthrough();

const EuropePmcResultSchema = z
  .object({
    id: z.string(),
    source: z.string(),
    pmid: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    pmcid: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    doi: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    title: z.string(),
    authorString: optionalStringSchema,
    authorList: z
      .object({ author: z.array(EuropePmcAuthorSchema).optional() })
      .passthrough()
      .nullable()
      .optional()
      .transform((value) => value?.author ?? null),
    journalTitle: optionalStringSchema,
    journalInfo: EuropePmcJournalInfoSchema.nullable()
      .optional()
      .transform((value) => value ?? null),
    pubYear: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    citedByCount: z
      .number()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    abstractText: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    isOpenAccess: z
      .string()
      .optional()
      .transform((v) => v ?? "N"),
    journalVolume: optionalStringishSchema,
    journalIssueId: optionalStringishSchema,
    pageInfo: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    language: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    pubTypeList: z
      .object({ pubType: z.array(z.string()) })
      .nullable()
      .optional()
      .transform((v) => v?.pubType ?? null),
    fullTextUrlList: z
      .object({
        fullTextUrl: z.array(z.object({ url: z.string(), documentStyle: z.string() }).passthrough()),
      })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  .passthrough();

/** Europe PMC result entry (covers both PubMed and preprint sources) */
export type EuropePmcResult = z.infer<typeof EuropePmcResultSchema>;

const EuropePmcResponseSchema = z
  .object({
    hitCount: z.number(),
    resultList: z
      .object({
        result: z.array(EuropePmcResultSchema).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type EuropePmcResponse = z.infer<typeof EuropePmcResponseSchema>;

export function parseEuropePmcResponse(value: unknown): EuropePmcResponse {
  // Validate the envelope strictly and results one by one, so one malformed record keeps the rest.
  // Results are transformed while parsing, so the typed response is assembled, not re-parsed.
  const envelope = EuropePmcResponseSchema.extend({
    resultList: z
      .object({ result: z.array(z.unknown()).optional() })
      .passthrough()
      .optional(),
  }).parse(value);
  const resultList = envelope.resultList;
  return {
    ...envelope,
    resultList:
      resultList == null
        ? undefined
        : {
            ...resultList,
            result:
              resultList.result == null ? undefined : parseEach(EuropePmcResultSchema, resultList.result, "Europe PMC"),
          },
  };
}

const EPMC_BASE = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";
const DOI_CACHE_MAX_ENTRIES = 512;
const DOI_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedDoiLookup {
  result: EuropePmcResult | null;
  expiresAt: number;
}

interface InFlightDoiLookup {
  promise: Promise<EuropePmcResult | null>;
  controller: AbortController;
  waiters: number;
}

const doiLookupCache = new BoundedMap<string, CachedDoiLookup>(DOI_CACHE_MAX_ENTRIES);
const inFlightDoiLookups = new Map<string, InFlightDoiLookup>();

function fetchEuropePmcByDoi(doi: string, signal: AbortSignal): Promise<EuropePmcResult | null> {
  return withRetry(
    async () => {
      signal.throwIfAborted();
      const params = new URLSearchParams({
        query: `DOI:"${doi.replace(/"/g, "")}"`,
        format: "json",
        resultType: "core",
        pageSize: "5",
      });
      const response = await http.fetch(`${EPMC_BASE}?${params}`, { timeout: 6000, signal });
      if (!response.ok) throw new Error(`Europe PMC DOI lookup: HTTP ${response.status}`);
      const data = parseEuropePmcResponse(await response.json());
      return data.resultList?.result?.find((entry) => entry.doi?.toLowerCase() === doi.toLowerCase()) ?? null;
    },
    {
      label: "Europe PMC DOI lookup",
      attempts: 2,
      baseDelayMs: 1000,
      signal,
      shouldRetry: (err) => err.name !== "AbortError",
    },
  );
}

/**
 * Shared DOI lookup for acquisition; require an exact DOI match before using a PMCID.
 * Caches settled results (including confirmed misses) and coalesces concurrent lookups for the same DOI
 * so full-text PMC recovery and OA-direct PDF resolution never hit Europe PMC twice for one paper.
 */
export async function lookupEuropePmcByDoi(doi: string, signal?: AbortSignal): Promise<EuropePmcResult | null> {
  signal?.throwIfAborted();
  const key = doi.trim().toLowerCase();
  const cached = doiLookupCache.get(key);
  if (cached != null && cached.expiresAt > Date.now()) return cached.result;

  let entry = inFlightDoiLookups.get(key);
  if (entry == null) {
    const controller = new AbortController();
    const promise = fetchEuropePmcByDoi(doi, controller.signal)
      .then((result) => {
        doiLookupCache.set(key, { result, expiresAt: Date.now() + DOI_CACHE_TTL_MS });
        return result;
      })
      .finally(() => {
        if (inFlightDoiLookups.get(key)?.promise === promise) inFlightDoiLookups.delete(key);
      });
    // Prevent unhandled rejections if all waiters detach via abort before the fetch settles.
    void promise.catch(() => undefined);
    entry = { promise, controller, waiters: 0 };
    inFlightDoiLookups.set(key, entry);
  }

  const active = entry;
  active.waiters++;
  let detached = false;
  const detach = (cancelIfLast: boolean): void => {
    if (detached) return;
    detached = true;
    active.waiters--;
    if (cancelIfLast && active.waiters <= 0) {
      const abortErr = new Error("Europe PMC DOI lookup aborted");
      abortErr.name = "AbortError";
      active.controller.abort(abortErr);
    }
  };

  if (signal == null) {
    try {
      return await active.promise;
    } finally {
      detach(false);
    }
  }

  return new Promise<EuropePmcResult | null>((resolve, reject) => {
    const onAbort = () => {
      detach(true);
      const err = new Error("Europe PMC DOI lookup aborted");
      err.name = "AbortError";
      reject(err);
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    active.promise.then(
      (result) => {
        signal.removeEventListener("abort", onAbort);
        detach(false);
        resolve(result);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        detach(false);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/** Use explicit PDF links from the API; never construct the legacy pdf=render endpoint. */
export function getEuropePmcPdfUrls(paper: EuropePmcResult): string[] {
  return [
    ...new Set(
      (paper.fullTextUrlList?.fullTextUrl ?? [])
        .filter((entry) => entry.documentStyle.toLowerCase() === "pdf" && isArticlePdfCandidate(entry.url))
        .map((entry) => entry.url),
    ),
  ];
}

/**
 * Search PubMed/MEDLINE via Europe PMC REST API.
 * Europe PMC mirrors the full MEDLINE corpus and provides a clean JSON API
 * with abstracts — avoids NCBI's efetch XML parsing.
 */
export async function searchPubMed(query: string, limit: number, signal?: AbortSignal): Promise<EuropePmcResult[]> {
  return searchEuropePmc(query, limit, "MED", signal);
}

/** Shared Europe PMC search (reused by BioRxiv provider) */
export async function searchEuropePmc(
  query: string,
  limit: number,
  source: string,
  signal?: AbortSignal,
): Promise<EuropePmcResult[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query: `(${query}) AND (SRC:${source}) AND (PUB_TYPE:"Journal Article" OR PUB_TYPE:"Review" OR PUB_TYPE:"Preprint")`,
        format: "json",
        pageSize: String(limit),
        resultType: "core",
      });

      const response = await http.fetch(`${EPMC_BASE}?${params.toString()}`, {
        headers: { Accept: "application/json" },
        timeout: 15_000,
        signal,
      });

      if (!response.ok) {
        throw await responseError("Europe PMC API error", response);
      }

      const data = parseEuropePmcResponse(await response.json());
      return data.resultList?.result ?? [];
    },
    {
      label: `Europe PMC search (${source})`,
      attempts: 2,
      baseDelayMs: 2000,
      signal,
    },
  );
}

// ─── Normalizer ───

function pickBestPubType(types: string[] | null): string | null {
  if (types == null || types.length === 0) return null;
  for (const t of types) {
    const n = normalizePaperType(t);
    if (n != null && n !== "other") return n;
  }
  return normalizePaperType(types[0]);
}

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed != null && trimmed.length > 0 ? trimmed : null;
}

function normalizeAuthorName(value: string | null | undefined): string | null {
  const name = nonEmpty(value);
  return name?.replace(/[.\s]+$/u, "") ?? null;
}

function normalizeEuropePmcAuthors(p: EuropePmcResult): string[] {
  const structured = (p.authorList ?? [])
    .map((author) => {
      const direct = normalizeAuthorName(author.fullName) ?? normalizeAuthorName(author.collectiveName);
      if (direct != null) return direct;
      const surnameInitials = [nonEmpty(author.lastName), nonEmpty(author.initials)].filter(
        (value): value is string => value != null,
      );
      if (surnameInitials.length > 0) return normalizeAuthorName(surnameInitials.join(" "));
      const fullName = [nonEmpty(author.firstName), nonEmpty(author.lastName)].filter(
        (value): value is string => value != null,
      );
      return normalizeAuthorName(fullName.join(" "));
    })
    .filter((value): value is string => value != null);
  if (structured.length > 0) return structured;

  const authorString = nonEmpty(p.authorString);
  return authorString == null
    ? []
    : authorString
        .split(/,\s*/)
        .map(normalizeAuthorName)
        .filter((value): value is string => value != null);
}

/** Convert Europe PMC result to NormalizedPaper */
export function normalizeEuropePmcEntry(p: EuropePmcResult): NormalizedPaper {
  const doi = p.doi ?? null;
  const journal =
    nonEmpty(p.journalInfo?.journal?.title) ??
    nonEmpty(p.journalTitle) ??
    nonEmpty(p.journalInfo?.journal?.medlineAbbreviation);
  const htmlEntry = p.fullTextUrlList?.fullTextUrl.find((u) => u.documentStyle === "html" || u.documentStyle === "doi");
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : (htmlEntry?.url ?? null);
  return {
    doi,
    title: plainMetadataText(p.title),
    authors: normalizeEuropePmcAuthors(p),
    year: p.pubYear != null && p.pubYear.length > 0 ? parseInt(p.pubYear, 10) : null,
    citationCount: p.citedByCount ?? null,
    isRetracted: retractedByTitle(p.title),
    pdfUrl: getPreprintPdfUrl(doi, journal) ?? getEuropePmcPdfUrls(p)[0] ?? null,
    landingPageUrl,
    publisherDomain: urlHostname(landingPageUrl),
    journal,
    abstract: cleanAbstractText(p.abstractText),
    pmid: p.pmid,
    pmcid: p.pmcid,
    volume: p.journalInfo?.volume ?? p.journalVolume,
    issue: p.journalInfo?.issue ?? null,
    pages: p.pageInfo,
    isOpenAccess: p.isOpenAccess === "Y",
    language: normalizeLanguageCode(p.language),
    paperType: pickBestPubType(p.pubTypeList),
  };
}
