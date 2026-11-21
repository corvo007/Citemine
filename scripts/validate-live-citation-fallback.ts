/**
 * Live HTTP/DR acceptance with upstream failures injected only at HTTP boundary.
 * Uses isolated SQLite; never changes user settings or papers.
 * node --experimental-test-module-mocks --import tsx scripts/validate-live-citation-fallback.ts
 */
import assert from "node:assert/strict";
import { mock } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
process.env.CITEMINE_DATA_DIR = mkdtempSync(join(tmpdir(), "citemine-live-citations-"));
const originalHttp = await import("../src/Lib/HttpClient.ts");
let target = "openalex";
mock.module("../src/Lib/HttpClient.ts", {
  namedExports: {
    ...originalHttp,
    http: {
      ...originalHttp.http,
      fetch: async (...args: Parameters<typeof originalHttp.http.fetch>) => {
        const url = String(args[0]);
        if (url.includes("semanticscholar.org")) return new Response(JSON.stringify({ data: null }));
        if (target === "opencitations" && url.includes("api.openalex.org"))
          return new Response("Injected unavailable", { status: 403 });
        return originalHttp.http.fetch(...args);
      },
    },
  },
});
const { initializeDatabase } = await import("../src/DB/Seed.ts");
await initializeDatabase();
const { db, sqlite } = await import("../src/DB/Client.ts");
const { works, libraryWorks, paperReferences } = await import("../src/DB/Schema.ts");
db.insert(works).values({ id: "seed", fileLocation: "", sourceMode: "online", doi: "10.1002/smll.202204044" }).run();
db.insert(libraryWorks).values({ libraryId: "default", workId: "seed" }).run();
const { papersRoute } = await import("../src/Routes/Papers.ts");
const { getCachedCandidate } = await import("../src/Services/Online/CandidateStore.ts");
const { executeTool } = await import("../src/Services/Query/DeepResearch/Tools.ts");
const { CandidateCache } = await import("../src/Services/Query/DeepResearch/CandidateCache.ts");
const { DomainEvidenceStore } = await import("../src/Services/Query/DeepResearch/DomainEvidenceStore.ts");
const { nullReporter } = await import("../src/Lib/Pipeline/ProgressReporter.ts");
const resultSchema = z.object({
  papers: z.array(
    z.object({
      candidateId: z.string(),
      doi: z.string().nullable(),
      title: z.string(),
      sources: z.array(z.string()),
    }),
  ),
});
for (const source of ["openalex", "opencitations"]) {
  target = source;
  const started = performance.now();
  const response = await papersRoute.request("/seed/references?direction=citations&limit=5");
  assert.equal(response.status, 200, await response.clone().text());
  const result = resultSchema.parse(await response.json());
  assert(result.papers.length > 0 && result.papers.length <= 5);
  for (const paper of result.papers) {
    assert(paper.sources.includes(source));
    assert.equal(getCachedCandidate(paper.candidateId)?.doi, paper.doi);
    assert(paper.title.length > 0);
  }
  console.log(JSON.stringify({ source, path: "HTTP", seconds: (performance.now() - started) / 1000, ...result }));
  const candidates = new CandidateCache();
  const drStarted = performance.now();
  const dr = await executeTool(
    {
      id: "live",
      name: "get_references",
      arguments: JSON.stringify({ paperId: "seed", direction: "citations", limit: 3 }),
    },
    {
      libraryId: "default",
      queryId: "live",
      agentId: "researcher",
      write: () => {},
      progress: nullReporter,
      candidateCache: candidates,
      domainEvidenceStore: new DomainEvidenceStore(),
      searchLibraryCache: new Map(),
    },
  );
  assert(candidates.getCandidate("cand-1")?.sources?.includes(source));
  assert.match(dr.result, /candidates/);
  console.log(
    JSON.stringify({ source, path: "DR", seconds: (performance.now() - drStarted) / 1000, result: dr.result }),
  );
}
assert.equal(db.select().from(paperReferences).all().length, 0);
sqlite.close();
console.log("PASS live OpenAlex and OpenCitations fallbacks through HTTP and DR; backward cache untouched.");
