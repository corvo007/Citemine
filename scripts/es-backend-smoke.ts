import "./fixtures/es-snapshot-guard";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { sqlite, getLanceDb } from "@/DB/Client";
import { initializeDatabase } from "@/DB/Seed";
import { elasticLexicalSearch, elasticEntitySearch, elasticVectorSearch } from "@/Services/Query/Search/ElasticBackend";
import { isElasticBackend, ElasticSearchError } from "@/Services/Query/Search/ElasticClient";
import { assertElasticProjectionFresh } from "@/Services/Query/Search/ProjectionGuard";
import { readProjectionEmbeddingIdentity } from "@/Services/Query/Search/ProjectionFingerprint";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { selectedLexicalSearch, selectedEntitySearch } from "@/Services/Query/Search/Backend";
import { queryPlanSchema } from "@/Types/Query";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import type { ToolContext } from "@/Services/Query/DeepResearch/AgentLoop";
import { nullReporter } from "@/Lib/Pipeline/ProgressReporter";

const args = parseArgs({ options: { output: { type: "string" } } }).values;
if (!isElasticBackend()) throw new Error("Smoke test requires CITEMINE_SEARCH_BACKEND=elasticsearch");
const libraries = z
  .array(z.object({ library_id: z.string() }))
  .parse(sqlite.prepare("SELECT DISTINCT library_id FROM library_works ORDER BY library_id").all());
const scope = { libraryIds: libraries.map((row) => row.library_id) };
let firstLibrary = scope.libraryIds[0];
assert.ok(firstLibrary);
const checks: { name: string; milliseconds: number }[] = [];
async function check(name: string, action: () => Promise<void>) {
  const started = performance.now();
  await action();
  checks.push({ name, milliseconds: performance.now() - started });
}
const plan = queryPlanSchema.parse({
  originalQuestion: "boron neutron capture",
  cleanedQuestion: "boron neutron capture",
  rewrites: [],
  keyphrases: ["boron neutron capture"],
  keywords: [],
  queryIntent: "factual",
});
const identity = await assertElasticProjectionFresh();
await check("daemon database startup preserves frozen corpus", async () => {
  await initializeDatabase();
  await delay(6_000); // Legacy maintenance starts after five seconds.
  assert.equal(await assertElasticProjectionFresh(), identity);
});
await check("verified source generation", async () => {
  assert.equal(await assertElasticProjectionFresh(), identity);
});
await check("BM25 real corpus retrieval", async () => {
  const hit = (await elasticLexicalSearch(plan.keyphrases, 20, scope))[0];
  assert.ok(hit);
  firstLibrary = z
    .object({ library_id: z.string() })
    .parse(sqlite.prepare("SELECT library_id FROM library_works WHERE work_id = ? LIMIT 1").get(hit.workId)).library_id;
});
await check("entity-only path", async () => {
  assert.ok((await elasticEntitySearch(["BNCT"], 20, scope)).length > 0);
});
await check("explicit empty library scope", async () => {
  assert.deepEqual(await elasticLexicalSearch(plan.keyphrases, 20, { libraryIds: [] }), []);
});
await check("explicit empty paper scope", async () => {
  assert.deepEqual(await elasticLexicalSearch(plan.keyphrases, 20, { ...scope, workIds: [] }), []);
});
await check("local retrieval empty paper contract", async () => {
  assert.deepEqual(await localRetrieval(plan, { libraryIds: scope.libraryIds, paperIds: [], ftsOnly: true }), []);
});
await check("scope required", async () => {
  await assert.rejects(elasticLexicalSearch(plan.keyphrases, 20, {}));
});
await check("library/paper intersection", async () => {
  assert.deepEqual(await elasticLexicalSearch(plan.keyphrases, 20, { ...scope, workIds: ["__not_a_paper__"] }), []);
});
const table = await (await getLanceDb()).openTable(readProjectionEmbeddingIdentity(sqlite).embedding_table);
const vectorRow = z
  .object({
    vector: z
      .custom<Iterable<unknown>>(
        (value) =>
          typeof value === "object" &&
          value !== null &&
          Symbol.iterator in value &&
          typeof value[Symbol.iterator] === "function",
      )
      .transform((value) => Array.from(value))
      .pipe(z.array(z.number().finite()).length(4096)),
    workId: z.string(),
  })
  .parse((await table.query().select(["vector", "workId"]).limit(1).toArray())[0]);
const vector = vectorRow.vector;
const vectorLibrary = z
  .object({ library_id: z.string() })
  .parse(
    sqlite.prepare("SELECT library_id FROM library_works WHERE work_id = ? LIMIT 1").get(vectorRow.workId),
  ).library_id;
await check("nested kNN returns unique parent views", async () => {
  const hits = await elasticVectorSearch([vector], 20, { libraryIds: [vectorLibrary], workIds: [vectorRow.workId] });
  assert.ok(hits.length > 0);
  assert.equal(new Set(hits.map((hit) => hit.viewId)).size, hits.length);
  assert.ok(hits.every((hit) => hit.workId === vectorRow.workId));
});
await check("nested kNN contradictory intersection", async () => {
  assert.deepEqual(
    await elasticVectorSearch([vector], 20, { libraryIds: ["__not_a_library__"], workIds: [vectorRow.workId] }),
    [],
  );
});
await check("vector dimensions validated", async () => {
  await assert.rejects(elasticVectorSearch([[1, 2]], 20, scope));
});
await check("zero vectors rejected", async () => {
  await assert.rejects(elasticVectorSearch([Array(4096).fill(0)], 20, scope));
});
await check("cancellation propagated", async () => {
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(elasticLexicalSearch(plan.keyphrases, 20, scope, undefined, abort.signal), {
    name: "AbortError",
  });
});
await check("quick-search lexical entrypoint", async () => {
  assert.ok((await selectedLexicalSearch(plan.keyphrases, 20, z.string().parse(firstLibrary))).length > 0);
});
await check("quick-search entity entrypoint", async () => {
  assert.ok((await selectedEntitySearch(["boron"], 20, z.string().parse(firstLibrary))).length > 0);
});
await check("MCP/DR local retrieval entrypoint", async () => {
  assert.ok((await localRetrieval(plan, { libraryIds: scope.libraryIds, ftsOnly: true })).length > 0);
});
const drContext: ToolContext = {
  libraryId: z.string().parse(firstLibrary),
  queryId: "es-smoke",
  agentId: "es-smoke",
  write: () => undefined,
  progress: nullReporter,
  domainEvidenceStore: new DomainEvidenceStore(),
  searchLibraryCache: new Map(),
  allLibraryIds: scope.libraryIds,
};
const drEmptyCall = {
  id: "es-smoke",
  name: "search_library",
  arguments: JSON.stringify({ query: "boron", paperIds: [] }),
};
await check("online/hybrid rejected before acquisition", async () => {
  for (const mode of ["online", "hybrid"] as const) {
    await assert.rejects(
      executeQuery(
        "es-smoke-unpersisted",
        "boron",
        mode,
        undefined,
        undefined,
        () => undefined,
        z.string().parse(firstLibrary),
      ),
      /supports local search on a frozen snapshot/,
    );
  }
});
await check("DR ingestion and membership changes rejected", async () => {
  for (const [name, parameters] of [
    ["ingest_papers", { candidateIds: ["unused-candidate"] }],
    ["add_to_library", { sourceWorkId: vectorRow.workId }],
    ["remove_paper", { paperId: vectorRow.workId, reason: "smoke must reject this operation" }],
  ] as const) {
    await assert.rejects(
      executeTool({ id: "es-smoke", name, arguments: JSON.stringify(parameters) }, drContext),
      /uses a frozen snapshot/,
    );
  }
});
await check("DR tool explicit empty paper scope", async () => {
  const result = await executeTool(drEmptyCall, drContext);
  assert.match(result.result, /No evidence found/);
  assert.equal(drContext.searchLibraryCache.size, 1);
});

// All writes stay inside rollback-only savepoints on the explicitly supplied snapshot.
await check("unrelated settings version does not stale projection", async () => {
  sqlite.exec("SAVEPOINT es_smoke_metadata");
  try {
    sqlite.exec("UPDATE settings SET version = version + 1 WHERE id = 1");
    assert.equal(await assertElasticProjectionFresh(), identity);
  } finally {
    sqlite.exec("ROLLBACK TO es_smoke_metadata; RELEASE es_smoke_metadata");
  }
});
await check("source edits fail closed", async () => {
  sqlite.exec("SAVEPOINT es_smoke_source");
  try {
    sqlite
      .prepare(
        "UPDATE retrieval_views SET content = content || ? WHERE id = (SELECT id FROM retrieval_views ORDER BY id LIMIT 1)",
      )
      .run(" ES smoke mutation");
    await assert.rejects(assertElasticProjectionFresh(), /source snapshot is stale/);
    await assert.rejects(executeTool(drEmptyCall, drContext), /source snapshot is stale/);
  } finally {
    sqlite.exec("ROLLBACK TO es_smoke_source; RELEASE es_smoke_source");
  }
  assert.equal(await assertElasticProjectionFresh(), identity);
});
await check("service outage is an error, not empty results", async () => {
  const originalUrl = process.env["CITEMINE_ES_URL"];
  process.env["CITEMINE_ES_URL"] = "https://localhost:19999";
  try {
    await assert.rejects(
      selectedLexicalSearch(plan.keyphrases, 20, z.string().parse(firstLibrary)),
      ElasticSearchError,
    );
  } finally {
    if (originalUrl === undefined) delete process.env["CITEMINE_ES_URL"];
    else process.env["CITEMINE_ES_URL"] = originalUrl;
  }
});
assert.equal(await assertElasticProjectionFresh(), identity);
const report = {
  passed: checks.length,
  failed: 0,
  checks,
  limitations:
    "Frozen-snapshot integration smoke; no LLM planning/reranking or live ingestion synchronization was exercised.",
};
if (args.output !== undefined) writeFileSync(args.output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
sqlite.close();
