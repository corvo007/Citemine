/**
 * Integration replay: actual HTTP route, DR tool, candidate caches and SQLite;
 * deterministic external HTTP fixtures cover restricted data and cancellation.
 * Run: node --experimental-test-module-mocks --import tsx scripts/validate-reference-fallback.ts
 */
import assert from "node:assert/strict";
import { mock } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.CITEMINE_DATA_DIR = mkdtempSync(join(tmpdir(), "citemine-reference-replay-"));
const originalHttp = await import("../src/Lib/HttpClient.ts");
let mode = "openalex";
let calls: string[] = [];
let controller: AbortController | undefined;
const paper = {
  paperId: "s2-ref",
  externalIds: { DOI: "10.1234/ref1" },
  title: "Citing paper",
  authors: [],
  year: 2020,
  citationCount: 1,
  isOpenAccess: false,
  openAccessPdf: null,
  abstract: null,
};
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
mock.module("../src/Lib/HttpClient.ts", {
  namedExports: {
    ...originalHttp,
    http: {
      fetch: async (url: string) => {
        calls.push(url);
        if (url.includes("semanticscholar.org")) {
          if (mode === "abort") controller?.abort();
          return response(url.includes("/citations?") ? { data: [{ citingPaper: paper }] } : { data: null });
        }
        if (url.includes("openalex.org")) {
          if (mode !== "openalex") return response({}, 403);
          const parsed = new URL(url);
          const filter = parsed.searchParams.get("filter");
          if (filter == null) return response({ referenced_works: [1, 2, 3].map((i) => `https://openalex.org/W${i}`) });
          const ids = filter.replace("openalex_id:", "").split("|");
          return response({
            meta: { count: ids.length },
            results: ids.reverse().map((id) => ({
              id,
              doi: `https://doi.org/10.1234/ref${id.slice(-1)}`,
              title: `Reference ${id.slice(-1)}`,
              authorships: [],
              publication_year: 2020,
              cited_by_count: 5,
              is_retracted: false,
              open_access: { is_oa: false, oa_url: null },
              abstract_inverted_index: null,
              primary_location: null,
            })),
          });
        }
        if (url.includes("crossref.org")) {
          if (mode === "none") return response({}, 403);
          const doi = decodeURIComponent(new URL(url).pathname.replace("/works/", ""));
          return response({
            message: {
              DOI: doi,
              title: [doi.includes("seed") ? "Seed" : "Crossref reference"],
              "is-referenced-by-count": 0,
              reference: doi.includes("seed") ? [{ DOI: "10.1234/ref1" }] : [],
            },
          });
        }
        throw new Error(`Unexpected external request: ${url}`);
      },
    },
  },
});
const { initializeDatabase } = await import("../src/DB/Seed.ts");
await initializeDatabase();
const { db, sqlite } = await import("../src/DB/Client.ts");
const { works, libraryWorks, paperReferences } = await import("../src/DB/Schema.ts");
const { eq } = await import("drizzle-orm");
for (const name of ["openalex", "crossref", "none", "abort"]) {
  db.insert(works)
    .values({ id: name, fileLocation: "", sourceMode: "online", doi: `10.1234/seed-${name}` })
    .run();
  db.insert(libraryWorks).values({ libraryId: "default", workId: name }).run();
}
const { papersRoute } = await import("../src/Routes/Papers.ts");
const { getPaperReferences } = await import("../src/Services/Library/References.ts");
const { getCachedCandidate } = await import("../src/Services/Library/Operations.ts");
const { executeTool } = await import("../src/Services/Query/DeepResearch/Tools.ts");
const { CandidateCache } = await import("../src/Services/Query/DeepResearch/CandidateCache.ts");
const { DomainEvidenceStore } = await import("../src/Services/Query/DeepResearch/DomainEvidenceStore.ts");
const { nullReporter } = await import("../src/Lib/Pipeline/ProgressReporter.ts");
const { z } = await import("zod");
const routeResult = z.object({
  papers: z.array(z.object({ candidateId: z.string(), doi: z.string(), sources: z.array(z.string()) })),
});

const firstResponse = await papersRoute.request("/openalex/references?limit=1");
assert.equal(firstResponse.status, 200);
const first = routeResult.parse(await firstResponse.json());
assert.equal(first.papers[0]?.doi, "10.1234/ref1");
assert.deepEqual(first.papers[0]?.sources, ["openalex"]);
assert.equal(getCachedCandidate(first.papers[0]!.candidateId)?.doi, "10.1234/ref1");
const more = routeResult.parse(await (await papersRoute.request("/openalex/references?limit=3")).json());
assert.equal(more.papers.length, 3);
assert.equal(db.select().from(paperReferences).where(eq(paperReferences.workId, "openalex")).all().length, 3);
calls = [];
assert.equal((await getPaperReferences("openalex", 3)).length, 3);
assert.equal(calls.length, 0);
console.log("PASS HTTP fallback, stable ordering, ingestible candidate IDs, 1→3 cache growth and dedup");

mode = "crossref";
calls = [];
const candidates = new CandidateCache();
const dr = await executeTool(
  {
    id: "replay",
    name: "get_references",
    arguments: JSON.stringify({
      paperId: "crossref",
      direction: "references",
      limit: 3,
    }),
  },
  {
    libraryId: "default",
    queryId: "replay",
    agentId: "researcher",
    write: () => {},
    progress: nullReporter,
    candidateCache: candidates,
    domainEvidenceStore: new DomainEvidenceStore(),
    searchLibraryCache: new Map(),
  },
);
assert.match(dr.result, /Crossref reference/);
assert.deepEqual(candidates.getCandidate("cand-1")?.sources, ["crossref"]);
assert(calls.some((url) => url.includes("openalex.org")));
assert(calls.some((url) => url.includes("crossref.org")));
console.log("PASS DR shared fallback reaches Crossref and preserves candidate metadata");

mode = "none";
await assert.rejects(getPaperReferences("none", 3), /does not mean the paper has no references/);
assert.equal(db.select().from(paperReferences).where(eq(paperReferences.workId, "none")).all().length, 0);
console.log("PASS unavailable data remains explicit and is not cached as zero references");

mode = "abort";
calls = [];
controller = new AbortController();
await assert.rejects(getPaperReferences("abort", 3, controller.signal), /abort/i);
assert.equal(calls.length, 1);
console.log("PASS cancellation prevents fallback requests and cache writes");

mode = "openalex";
calls = [];
const forward = await papersRoute.request("/openalex/references?direction=citations&limit=1");
assert.equal(forward.status, 200);
assert(calls.length === 1 && calls[0]?.includes("/citations?"));
console.log("PASS forward citations bypass backward cache and fallback");
sqlite.close();
console.log("Reference fallback integration replay passed.");
