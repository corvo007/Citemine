import { z } from "zod";
import { openAlexApiKey } from "@/Services/Settings";
import { BadRequestError, NotFoundError, ProviderError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";
import { getS2References, getS2Citations, normalizeS2Paper } from "@/Providers/Search/SemanticScholar";
import { getOpenAlexReferences, getOpenAlexCitations } from "@/Providers/Search/OpenAlex";
import { getCrossRefReferences } from "@/Providers/Search/CrossRef";
import { getOpenCitationsCitations } from "@/Providers/Search/OpenCitations";
import { normalizedPaperSchema, type NormalizedPaper } from "@/Types/Retrieval";
import { paperLookupUnavailableSchema } from "@/Types/Library";
import { getSettings } from "@/Services/Settings";
import { batchGetPaperMetadata, getWorkS2Id } from "./PaperRepository";
import { getCachedReferences, cacheReferences } from "./ReferenceRepository";

/** The refusal for a paper with neither a DOI nor a Semantic Scholar ID to look its relations up by. */
export function noLookupIdentifier(paperId: string, lookup: string): BadRequestError {
  return new BadRequestError(
    `Paper "${paperId}" has no DOI or Semantic Scholar ID for ${lookup}.`,
    paperLookupUnavailableSchema.parse({ lookup: "no_identifier" }),
  );
}

/** Live forward lookup; never read or write the outgoing-reference cache. */
export async function getPaperCitations(
  paperId: string,
  requestedLimit: number,
  signal?: AbortSignal,
): Promise<NormalizedPaper[]> {
  signal?.throwIfAborted();
  const limit = Math.min(z.number().int().positive().parse(requestedLimit), 100);
  const paper = batchGetPaperMetadata([paperId]).get(paperId);
  if (paper == null) throw new NotFoundError(`Paper not found: ${paperId}`);
  const s2Id = getWorkS2Id(paperId);
  const doi = paper.doi?.replace(/^https?:\/\/doi\.org\//i, "") ?? null;
  if (s2Id == null && doi == null) {
    throw noLookupIdentifier(paperId, "citation lookup");
  }
  const config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = config != null && "apiKey" in config ? config.apiKey : undefined;
  const providers = [
    {
      source: "semantic_scholar",
      enabled: s2Id != null,
      fetch: async () => (await getS2Citations(s2Id ?? "", limit, apiKey, signal)).map(normalizeS2Paper),
    },
    {
      source: "openalex",
      enabled: doi != null,
      fetch: async () => getOpenAlexCitations(doi ?? "", limit, signal, openAlexApiKey()),
    },
    {
      source: "opencitations",
      enabled: doi != null,
      fetch: async () => getOpenCitationsCitations(doi ?? "", limit, signal),
    },
  ];
  const failures: string[] = [];
  for (const provider of providers) {
    if (!provider.enabled) continue;
    signal?.throwIfAborted();
    try {
      const results = await provider.fetch();
      signal?.throwIfAborted();
      if (results.length === 0) {
        log.warn(
          { module: "Citations", paperId, source: provider.source },
          "No citing papers returned; trying next provider",
        );
        continue;
      }
      const papers = [
        ...new Map(
          results.map((ref) => [
            ref.doi?.toLowerCase() ?? ref.s2Id ?? ref.title,
            normalizedPaperSchema.parse({ ...ref, sources: [...new Set([provider.source, ...(ref.sources ?? [])])] }),
          ]),
        ).values(),
      ].slice(0, limit);
      log.info(
        { module: "Citations", paperId, source: provider.source, count: papers.length },
        "Citation lookup completed",
      );
      return papers;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name === "AbortError") throw error;
      const reason = error instanceof Error ? error.message : String(error);
      failures.push(`${provider.source}: ${reason}`);
      log.warn({ module: "Citations", paperId, source: provider.source, reason }, "Trying next citation provider");
    }
  }
  if (failures.length > 0) {
    throw new ProviderError(
      `Citation data unavailable from the available providers; this does not mean the paper has no citations. ${failures.join("; ")}`,
      "citations",
      false,
    );
  }
  return [];
}

/** Shared backward-citation lookup for HTTP/MCP and DR. Forward citations stay separate. */
export async function getPaperReferences(
  paperId: string,
  requestedLimit: number,
  signal?: AbortSignal,
): Promise<NormalizedPaper[]> {
  signal?.throwIfAborted();
  const limit = Math.min(z.number().int().positive().parse(requestedLimit), 100);
  const paper = batchGetPaperMetadata([paperId]).get(paperId);
  if (paper == null) throw new NotFoundError(`Paper not found: ${paperId}`);
  const cached = getCachedReferences(paperId)
    .sort((a, b) => (a.refIndex ?? 0) - (b.refIndex ?? 0))
    .map((ref) =>
      normalizedPaperSchema.parse({
        doi: ref.citedDoi,
        s2Id: ref.citedS2Id ?? undefined,
        title: ref.citedTitle,
        authors: ref.citedAuthors ?? [],
        year: ref.citedYear,
        journal: ref.citedJournal,
        citationCount: null,
        isRetracted: false,
        pdfUrl: null,
        abstract: null,
        landingPageUrl: ref.citedDoi == null ? null : `https://doi.org/${ref.citedDoi}`,
        sources: [ref.source],
      }),
    );
  const uniqueCached = [
    ...new Map(cached.map((ref) => [ref.doi?.toLowerCase() ?? ref.s2Id ?? ref.title, ref])).values(),
  ];
  // A small earlier request must not cap a later larger request.
  if (uniqueCached.length >= limit) return uniqueCached.slice(0, limit);
  const s2Id = getWorkS2Id(paperId);
  const doi = paper.doi?.replace(/^https?:\/\/doi\.org\//i, "") ?? null;
  if (s2Id == null && doi == null) {
    if (uniqueCached.length > 0) return uniqueCached.slice(0, limit);
    throw noLookupIdentifier(paperId, "reference lookup");
  }
  const config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = config != null && "apiKey" in config ? config.apiKey : undefined;
  const providers = [
    {
      source: "semantic_scholar",
      enabled: s2Id != null,
      fetch: async () => (await getS2References(s2Id ?? "", limit, apiKey, signal)).map(normalizeS2Paper),
    },
    {
      source: "openalex",
      enabled: doi != null,
      fetch: async () => getOpenAlexReferences(doi ?? "", limit, signal, openAlexApiKey()),
    },
    { source: "crossref", enabled: doi != null, fetch: async () => getCrossRefReferences(doi ?? "", limit, signal) },
  ];
  const failures: string[] = [];
  for (const provider of providers) {
    if (!provider.enabled) continue;
    signal?.throwIfAborted();
    let results: NormalizedPaper[];
    try {
      results = await provider.fetch();
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name === "AbortError") throw error;
      const reason = error instanceof Error ? error.message : String(error);
      failures.push(`${provider.source}: ${reason}`);
      log.warn({ module: "References", paperId, source: provider.source, reason }, "Trying next reference provider");
      continue;
    }
    signal?.throwIfAborted();
    if (results.length === 0) {
      log.warn(
        { module: "References", paperId, source: provider.source },
        "No reference records returned; trying next provider",
      );
      continue;
    }
    const papers = [
      ...new Map(
        results.map((ref) => [
          ref.doi?.toLowerCase() ?? ref.s2Id ?? ref.title,
          normalizedPaperSchema.parse({ ...ref, sources: [provider.source] }),
        ]),
      ).values(),
    ].slice(0, limit);
    // Re-read after network I/O so concurrent calls do not append the same references twice.
    const existing = getCachedReferences(paperId);
    const seen = new Set(existing.map((ref) => ref.citedDoi?.toLowerCase() ?? ref.citedS2Id ?? ref.citedTitle));
    const additions = papers.filter((ref) => !seen.has(ref.doi?.toLowerCase() ?? ref.s2Id ?? ref.title));
    cacheReferences(
      paperId,
      additions.map((ref, i) => ({
        refIndex: existing.length + i,
        citedDoi: ref.doi,
        citedS2Id: ref.s2Id ?? null,
        citedTitle: ref.title,
        citedAuthors: ref.authors,
        citedYear: ref.year,
        citedJournal: ref.journal,
      })),
      provider.source,
    );
    log.info(
      { module: "References", paperId, source: provider.source, count: papers.length },
      "Reference lookup completed",
    );
    return papers;
  }
  if (uniqueCached.length > 0) {
    log.warn(
      { module: "References", paperId, count: uniqueCached.length },
      "Returning available cached references after provider exhaustion",
    );
    return uniqueCached.slice(0, limit);
  }
  if (failures.length > 0) {
    throw new ProviderError(
      `Reference data unavailable from the available providers; this does not mean the paper has no references. ${failures.join("; ")}`,
      "references",
      false,
    );
  }
  return [];
}
