/**
 * Focused checks for the browserless Semantic Scholar internal provider.
 *
 * Pure checks:
 *   yarn tsx scripts/test-s2-internal-provider.ts
 *
 * Live WAF + search check:
 *   $env:S2_PROXY_URL = "http://127.0.0.1:7890"
 *   yarn tsx scripts/test-s2-internal-provider.ts --live
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { DEFAULT_STORED_SETTINGS } from "@/Lib/DefaultSettings";
import { getSearchProvider, registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { clampInternalPageSize } from "@/Providers/Search/SemanticScholarInternal";
import { mapInternalResultToS2Paper, parseS2InternalResults } from "@/Providers/Search/SemanticScholarInternalShared";
import { buildNetworkBandwidthSolution, parseWafChallengeScript } from "@/Providers/Search/SemanticScholarWaf";
import type { QueryPlan } from "@/Types/Query";
import { searchProviderSchema } from "@/Types/ProviderSettings";

function runPureChecks(): void {
  const parsed = parseWafChallengeScript(
    "'verify','x':'solution_data','y':'solution_metadata';" +
      "case 0x1:return 0x400;" +
      "case 0x2:return x(0xa,0x400);" +
      "case 0x3:return x(0x64,0x400);" +
      "case 0x4:return x(0x1,0x100000);" +
      "case 0x5:return x(0xa,0x100000)",
  );
  assert.equal(parsed.solutionField, "solution_data");
  assert.equal(parsed.metadataField, "solution_metadata");
  assert.equal(parsed.bandwidthSizes[1], 1024);
  assert.equal(parsed.bandwidthSizes[2], 10_240);
  assert.equal(Buffer.from(buildNetworkBandwidthSolution(1, parsed.bandwidthSizes), "base64").length, 1024);

  const config = searchProviderSchema.parse({
    provider: "semantic_scholar_internal",
    enabled: true,
    proxyUrl: "socks5://127.0.0.1:7890",
    timeoutMs: 45_000,
  });
  assert.equal(config.provider, "semantic_scholar_internal");
  assert.equal(config.proxyUrl, "socks5://127.0.0.1:7890");
  assert.equal(clampInternalPageSize(0), 1);
  assert.equal(clampInternalPageSize(3), 3);
  assert.equal(clampInternalPageSize(40), 10);

  const internal = parseS2InternalResults({
    totalResults: 1,
    results: [
      {
        id: "test-paper",
        title: { text: "Test paper" },
        structuredAuthors: [{ firstName: "Ada", middleNames: [], lastName: "Lovelace" }],
        year: { text: "2026" },
        journal: { name: "Test Journal" },
        doiInfo: { doi: "10.1000/test", doiUrl: "https://doi.org/10.1000/test" },
        citationStats: { numCitations: 7 },
        primaryPaperLink: { url: "https://example.org/test.pdf", linkType: "pdf" },
        alternatePaperLinks: [],
        isPdfVisible: true,
        paperAbstract: { text: "Abstract" },
      },
    ],
  });
  const paper = mapInternalResultToS2Paper(internal[0]!);
  assert.equal(paper.paperId, "test-paper");
  assert.equal(paper.authors[0]?.name, "Ada Lovelace");
  assert.equal(paper.externalIds?.DOI, "10.1000/test");

  const defaultConfig = DEFAULT_STORED_SETTINGS.onlineSearch.searchProviders.find(
    (provider) => provider.provider === "semantic_scholar_internal",
  );
  assert.ok(defaultConfig);
  assert.equal(defaultConfig.enabled, false);

  registerAllProviders();
  assert.equal(typeof getSearchProvider("semantic_scholar_internal"), "function");
}

async function runLiveCheck(): Promise<void> {
  const proxyUrl = process.env["S2_PROXY_URL"];
  const query = "lipid nanoparticle mRNA delivery";
  const config = searchProviderSchema.parse({
    provider: "semantic_scholar_internal",
    enabled: true,
    proxyUrl: proxyUrl ?? "",
    timeoutMs: 45_000,
  });
  const plan: QueryPlan = {
    originalQuestion: query,
    cleanedQuestion: query,
    rewrites: [],
    keyphrases: [query],
    keywords: ["lipid nanoparticle", "mRNA", "delivery"],
    queryIntent: "other",
  };
  const provider = getSearchProvider("semantic_scholar_internal");
  const papers = await provider(config, plan, query, 3);
  assert.equal(papers.length, 3);
  assert.ok(papers.every((paper) => paper.s2Id != null && paper.title.length > 0));
  console.log(
    JSON.stringify({
      live: true,
      proxy: proxyUrl != null && proxyUrl.length > 0,
      results: papers.length,
      firstPaperId: papers[0]?.s2Id,
    }),
  );
}

runPureChecks();
console.log("S2 internal provider pure checks passed");

if (process.argv.includes("--live")) {
  await runLiveCheck();
}
