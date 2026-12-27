import { describe, expect, it } from "vitest";
import { buildIngestionBody, buildRetrievalBody, buildSearchBody } from "@/Features/Settings/Payloads";
import type { JournalQualityConfig, OcrConfig, OnlineSearchConfig, RetrievalConfig } from "@/Lib/Api/Types";

const retrieval: RetrievalConfig = {
  ftsWeight: 1,
  annWeight: 1.2,
  rrfK: 60,
  maxCandidates: 50,
  skipImages: true,
  minRerankScore: 0.05,
  answerPassages: 30,
  judgeConcurrency: 8,
  minArticleWords: 1000,
};

describe("settings payload builders", () => {
  it("builds the online search body with the contact email and journal quality", () => {
    const onlineSearch: OnlineSearchConfig = {
      maxResults: 20,
      overFetchMultiplier: 2,
      targetIngested: 5,
      initialConcurrency: 3,
      maxConcurrency: 6,
      stallThresholdMs: 15000,
      topCandidates: 10,
      acquisitionMode: "race",
      searchProviders: [{ provider: "semantic_scholar", enabled: true, apiKey: "", timeoutMs: 15000 }],
      pdfSourceProviders: [{ provider: "oa_direct", enabled: true, skipHeadValidation: false }],
      downloadProviders: [{ provider: "fetch", enabled: true, timeoutMs: 30000 }],
      fullTextProviders: [
        { provider: "html_scraper", enabled: true, timeoutMs: 30000 },
      ],
      databaseProviders: [{ provider: "drugbank_pro", enabled: true, apiKey: "db-key" }],
      fullText: { enabled: true, fallbackToPdf: true },
      referenceProviders: [{ provider: "openalex", enabled: true }],
    };
    const journalQuality: JournalQualityConfig = {
      cacheTtlDays: 30,
      tierThresholds: { tier1MinIf: 10, tier2MinIf: 5, tier3MinIf: 2 },
      easyScholar: { enabled: true, secretKey: "secret" },
    };

    expect(buildSearchBody(onlineSearch, "lab@example.com", journalQuality)).toEqual({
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
      databaseProviders: onlineSearch.databaseProviders,
      fullText: onlineSearch.fullText,
      referenceProviders: onlineSearch.referenceProviders,
      contactEmail: "lab@example.com",
      journalQuality,
    });
  });

  it("sends the recall weights, the answer's passage count and the judge's concurrency from the local recall section", () => {
    expect(buildRetrievalBody(retrieval)).toEqual({
      retrieval: {
        ftsWeight: 1,
        annWeight: 1.2,
        rrfK: 60,
        maxCandidates: 50,
        minRerankScore: 0.05,
        answerPassages: 30,
        judgeConcurrency: 8,
      },
    });
  });

  it("sends OCR with the indexing threshold and image skipping from the ingestion section", () => {
    const ocr: OcrConfig = { ocrMode: "fallback", providers: [] };
    expect(buildIngestionBody(ocr, retrieval)).toEqual({ ocr, minArticleWords: 1000, skipImages: true });
  });
});
