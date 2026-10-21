import { describe, expect, it } from "vitest";
import { buildRetrievalBody, buildSearchBody } from "@/features/settings/payloads";
import type { JournalQualityConfig, OnlineSearchConfig, RetrievalConfig } from "@/types/api";

describe("settings payload builders", () => {
  it("builds the full backend search body from online search settings", () => {
    const onlineSearch: OnlineSearchConfig = {
      maxResults: 20,
      overFetchMultiplier: 2,
      targetIngested: 5,
      initialConcurrency: 3,
      maxConcurrency: 6,
      stallThresholdMs: 15000,
      topCandidates: 10,
      acquisitionMode: "race",
      s2Recommendations: false,
      searchProviders: [{ provider: "semantic_scholar", enabled: true, timeoutMs: 15000 }],
      pdfSourceProviders: [{ provider: "oa_direct", enabled: true, skipHeadValidation: false }],
      downloadProviders: [{ provider: "fetch", enabled: true, timeoutMs: 30000 }],
      fullTextProviders: [
        { provider: "html_scraper", enabled: true, timeoutMs: 30000, capsolverApiKey: "", browserFallback: false },
      ],
      fullText: { enabled: true, fallbackToPdf: true },
    };

    expect(buildSearchBody(onlineSearch)).toEqual({
      maxResults: 20,
      overFetchMultiplier: 2,
      targetIngested: 5,
      initialConcurrency: 3,
      maxConcurrency: 6,
      stallThresholdMs: 15000,
      topCandidates: 10,
      acquisitionMode: "race",
      searchProviders: onlineSearch.searchProviders,
      pdfSourceProviders: onlineSearch.pdfSourceProviders,
      downloadProviders: onlineSearch.downloadProviders,
      fullTextProviders: onlineSearch.fullTextProviders,
      fullText: onlineSearch.fullText,
    });
  });

  it("keeps retrieval, journal quality, and contact email in one backend body", () => {
    const retrieval: RetrievalConfig = {
      ftsWeight: 1,
      annWeight: 1.2,
      rrfK: 60,
      maxCandidates: 50,
      skipImages: true,
      minRerankScore: 0.05,
      minArticleWords: 1000,
    };
    const journalQuality: JournalQualityConfig = {
      cacheTtlDays: 30,
      tierThresholds: { tier1MinIf: 10, tier2MinIf: 5, tier3MinIf: 2 },
      easyScholar: { enabled: true, secretKey: "secret" },
    };

    expect(buildRetrievalBody(retrieval, journalQuality, "lab@example.com")).toEqual({
      retrieval,
      journalQuality,
      contactEmail: "lab@example.com",
    });
  });
});
