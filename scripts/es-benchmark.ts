import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { sqlite, getLanceDb, DATA_DIR } from "../src/DB/Client";
import { createEmbeddingProvider } from "../src/Providers/Embedding/Factory";
import { initFromDb, getReadTableName } from "../src/Lib/EmbeddingTableRouter";
import {
  ftsSearchMulti,
  annSearchWithVectors,
  fillContent,
  filterShortChunks,
} from "../src/Services/Query/LocalRetrieval";
import { elasticLexicalSearch, elasticVectorSearch } from "../src/Services/Query/Search/ElasticBackend";
import { getElasticConfig } from "../src/Services/Query/Search/ElasticClient";
import { assertElasticProjectionFresh } from "../src/Services/Query/Search/ProjectionGuard";
import { captureBenchmarkEmbedding } from "./fixtures/es-embedding-evaluation";
import { rrfFuse } from "../src/Services/Query/RRF";
import type { CandidateEvidence } from "../src/Types/Query";
import {
  fixtureSchema,
  vectorCacheSchema,
  resultSchema,
  qrelsSchema,
  type BenchQuery,
  type BenchHit,
  type BenchRun,
  type BenchResult,
} from "./fixtures/es-benchmark-types";
import {
  percentile,
  mean,
  seededRandom,
  shuffle,
  scoreRanking,
  pairedBootstrap,
  required,
} from "./fixtures/es-benchmark-metrics";

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
  const index = args.indexOf(`--${name}`);
  return index < 0
    ? fallback
    : z
        .string()
        .min(1)
        .parse(args[index + 1]);
}
const command = args[0] ?? "run";
const outDir = resolve(option("out", "../es-experiment/results"));
const fixturePath = resolve(option("queries", "scripts/fixtures/es-queries.json"));
const cachePath = resolve(option("vectors", `${outDir}/query-vectors.json`));
const resultPath = resolve(option("results", `${outDir}/retrieval-results.json`));
const fixture = fixtureSchema.parse(JSON.parse(readFileSync(fixturePath, "utf8")));
const select = option("query-ids", "").split(",").filter(Boolean);
const queries = fixture.queries.filter((query) => select.length === 0 || select.includes(query.id));
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function save(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
initFromDb();
const embedding = captureBenchmarkEmbedding(args.includes("--strict-provenance"));
const { settings, modelFingerprint } = embedding;

async function embedQueries(): Promise<void> {
  const previous = existsSync(cachePath) ? vectorCacheSchema.parse(JSON.parse(readFileSync(cachePath, "utf8"))) : null;
  if (previous != null) embedding.assertCache(previous);
  const cached = new Map(previous?.queries.map((entry) => [entry.queryId, entry]) ?? []);
  // Never attach current input-policy identity to pre-existing unverified vectors.
  const cacheIdentity =
    previous == null || previous.embeddingIdentityFingerprint != null ? embedding.cacheIdentity : {};
  const provider = createEmbeddingProvider(settings.embedding);
  for (const query of queries) {
    embedding.assertUnchanged();
    if (cached.get(query.id)?.text === query.text) continue;
    const [vector] = await provider.embedBatch([query.text], "query", AbortSignal.timeout(120_000));
    embedding.assertUnchanged();
    const valid = z.array(z.number().finite()).length(settings.embedding.dimensions).parse(vector);
    if (!valid.some((value) => value !== 0)) throw new Error(`Zero vector for ${query.id}`);
    cached.set(query.id, { queryId: query.id, text: query.text, vector: valid });
    save(cachePath, {
      modelFingerprint,
      ...cacheIdentity,
      model: settings.embedding.model,
      dimensions: valid.length,
      createdAt: new Date().toISOString(),
      queries: [...cached.values()],
    });
    console.log(`Cached query embedding ${query.id} (${cached.size} total)`);
  }
  embedding.assertUnchanged();
}

const libraryIds = z
  .array(z.object({ id: z.string() }))
  .parse(sqlite.prepare("SELECT id FROM libraries ORDER BY id").all())
  .map((row) => row.id);
const membership = z
  .array(z.object({ library_id: z.string(), work_id: z.string() }))
  .parse(sqlite.prepare("SELECT library_id, work_id FROM library_works").all());
function scope(query: BenchQuery) {
  const libs = query.libraryIds ?? libraryIds;
  const libSet = new Set(libs),
    works = query.workIds == null ? null : new Set(query.workIds);
  const allowed = new Set(
    membership
      .filter((row) => libSet.has(row.library_id) && (works == null || works.has(row.work_id)))
      .map((row) => row.work_id),
  );
  return { libraryIds: libs, workIds: [...allowed], allowed };
}

function uniqueViews(candidates: CandidateEvidence[]): CandidateEvidence[] {
  const seen = new Set<string>();
  return candidates
    .filter((candidate) => {
      if (seen.has(candidate.viewId)) return false;
      seen.add(candidate.viewId);
      return true;
    })
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}

function uniqueObjects(candidates: CandidateEvidence[]): CandidateEvidence[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.objectId)) return false;
    seen.add(candidate.objectId);
    return true;
  });
}

const systems = [
  "legacy-keyword",
  "elastic-keyword",
  "legacy-vector",
  "elastic-vector",
  "legacy-hybrid",
  "elastic-hybrid",
  "legacy-hybrid-original",
];

async function retrieve(
  query: BenchQuery,
  system: string,
  vector: number[],
  limit: number,
  topK: number,
): Promise<BenchHit[]> {
  const selected = scope(query);
  const elastic = system.startsWith("elastic-");
  const keyword = system.includes("keyword"),
    vectorOnly = system.includes("vector");
  // Preserve higher-level empty-scope semantics when calling the old low-level helpers.
  if (!elastic && selected.allowed.size === 0) return [];
  const signal = AbortSignal.timeout(120_000);
  const [fts, ann] = await Promise.all([
    vectorOnly
      ? []
      : elastic
        ? elasticLexicalSearch(query.phrases, limit, selected, query.entities, signal)
        : ftsSearchMulti(query.phrases, limit, selected.libraryIds, query.entities, selected.workIds),
    keyword
      ? []
      : elastic
        ? elasticVectorSearch([vector], limit, selected, signal)
        : annSearchWithVectors([vector], limit, selected.allowed),
  ]);
  const original = system.endsWith("original");
  const lists = [fts, ann].filter((list) => list.length > 0);
  const normalized = original ? lists : lists.map(uniqueViews);
  const candidates =
    keyword || vectorOnly
      ? normalized.flat()
      : rrfFuse(
          normalized,
          settings.retrieval.rrfK,
          normalized.map((list) =>
            list[0]?.strategy === "fts" ? settings.retrieval.ftsWeight : settings.retrieval.annWeight,
          ),
        );
  await fillContent(candidates);
  return uniqueObjects(filterShortChunks(candidates))
    .slice(0, topK)
    .map((candidate) => ({
      viewId: candidate.viewId,
      objectId: candidate.objectId,
      workId: candidate.workId,
      content: candidate.content,
      pageNum: candidate.pageNum,
      score: candidate.rrfScore,
    }));
}

function readVectors() {
  const cacheText = readFileSync(cachePath, "utf8");
  const cache = vectorCacheSchema.parse(JSON.parse(cacheText));
  embedding.assertCache(cache);
  const vectors = new Map(cache.queries.map((entry) => [entry.queryId, entry]));
  for (const query of queries) {
    const entry = vectors.get(query.id);
    if (entry?.text !== query.text || entry.vector.length !== cache.dimensions)
      throw new Error(`Missing or stale embedding: ${query.id}`);
    if (!entry.vector.some((value) => value !== 0)) throw new Error(`Zero query vector: ${query.id}`);
  }
  return { vectors, cache, cacheSha256: hash(cacheText) };
}

async function verifyFrozenProjection(): Promise<string> {
  const original = process.env["CITEMINE_SEARCH_BACKEND"];
  process.env["CITEMINE_SEARCH_BACKEND"] = "elasticsearch";
  try {
    return await assertElasticProjectionFresh(AbortSignal.timeout(120_000));
  } finally {
    if (original === undefined) delete process.env["CITEMINE_SEARCH_BACKEND"];
    else process.env["CITEMINE_SEARCH_BACKEND"] = original;
  }
}

async function benchmark(): Promise<void> {
  embedding.assertUnchanged();
  const projectionIdentity = await verifyFrozenProjection();
  const { vectors, cache, cacheSha256 } = readVectors();
  const integer = z.coerce.number().int().positive();
  const topK = integer.parse(option("top-k", "20")),
    limit = integer.parse(option("candidate-limit", "100"));
  const repetitions = integer.parse(option("repetitions", "5"));
  const warmups = z.coerce.number().int().nonnegative().parse(option("warmups", "1"));
  const seed = integer.parse(option("seed", "20261016")),
    random = seededRandom(seed);
  const chosen = option("systems", systems.join(",")).split(",");
  if (chosen.some((system) => !systems.includes(system))) throw new Error("Unknown benchmark system");
  const runs: BenchRun[] = [];
  const metadata = {
    projectionIdentity,
    snapshotVerification: "in-progress",
    fixtureHash: hash(readFileSync(fixturePath, "utf8")),
    modelFingerprint,
    embeddingProvenance: embedding.metadata,
    queryVectorIdentity: {
      embeddingIdentityFingerprint: cache.embeddingIdentityFingerprint ?? null,
      embeddingPolicyHash: cache.embeddingPolicyHash ?? null,
      cacheSha256,
    },
    topK,
    candidateLimit: limit,
    repetitions,
    warmups,
    seed,
    createdAt: new Date().toISOString(),
    dataDir: DATA_DIR,
    esIndex: getElasticConfig().index,
    gitRevision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    rrfK: settings.retrieval.rrfK,
    ftsWeight: settings.retrieval.ftsWeight,
    annWeight: settings.retrieval.annWeight,
    timingScope:
      "Sequential client-observed local retrieval incl HTTP/JSON, SQLite fill, shared quality filter and fusion. Cached query vectors; no planner, embedding network, reranker, generation, fresh-projection guard, or write synchronization. Warm page caches; first pass is not an OS-cold test.",
  };
  for (let repetition = -warmups; repetition < repetitions; repetition++) {
    for (const query of shuffle(queries, random)) {
      for (const system of shuffle(chosen, random)) {
        embedding.assertUnchanged();
        const start = performance.now();
        try {
          const hits = await retrieve(query, system, required(vectors.get(query.id)).vector, limit, topK);
          const milliseconds = performance.now() - start;
          if (repetition >= 0)
            runs.push({
              queryId: query.id,
              system,
              repetition,
              milliseconds,
              hits: hits.map((hit) => (repetition === 0 ? hit : { ...hit, content: "" })),
              scopeViolations: hits.filter((hit) => !scope(query).allowed.has(hit.workId)).length,
            });
        } catch (error) {
          // Exceptions are counted as failed queries, never converted into successful empty results.
          if (repetition < 0) throw error;
          runs.push({
            queryId: query.id,
            system,
            repetition,
            milliseconds: performance.now() - start,
            hits: [],
            scopeViolations: 0,
            error: error instanceof Error ? error.message : "Unknown retrieval error",
          });
        }
        embedding.assertUnchanged();
      }
    }
    save(resultPath, { metadata, queries, runs });
    console.log(
      `Completed ${repetition < 0 ? "warmup" : "measured"} pass ${repetition + 1}; ${runs.length} observations`,
    );
  }
  if ((await verifyFrozenProjection()) !== projectionIdentity) throw new Error("Projection changed during benchmark");
  embedding.assertUnchanged();
  metadata.snapshotVerification = "verified-before-and-after";
  save(resultPath, { metadata, queries, runs });
  await savePool(resultSchema.parse({ metadata, queries, runs }));
}

async function savePool(result: BenchResult): Promise<void> {
  const identity = await verifyFrozenProjection();
  if (identity !== result.metadata["projectionIdentity"])
    throw new Error("Saved result belongs to a different source/index snapshot");
  if (hash(readFileSync(fixturePath, "utf8")) !== result.metadata.fixtureHash)
    throw new Error("Query fixture changed since retrieval");
  const resultSha256 = hash(readFileSync(resultPath, "utf8"));
  const paperSchema = z.object({
    title: z.string().nullable(),
    doi: z.string().nullable(),
    year: z.number().nullable(),
  });
  const paperStatement = sqlite.prepare("SELECT title, doi, year FROM works WHERE id = ?");
  const textStatement = sqlite.prepare(
    "SELECT content FROM retrieval_views WHERE object_id = ? ORDER BY length(content) DESC LIMIT 1",
  );
  const pool = result.queries
    .filter((query) => !query.expectEmpty && query.knownWorkIds.length === 0)
    .map((query) => {
      const candidates = result.runs.filter(
        (run) => run.queryId === query.id && run.repetition === 0 && run.system.includes("hybrid"),
      );
      const map = new Map<string, BenchHit>();
      for (const run of candidates) for (const hit of run.hits.slice(0, 10)) map.set(hit.objectId, hit);
      return {
        queryId: query.id,
        question: query.text,
        criterion: query.criterion,
        candidates: shuffle([...map.values()], seededRandom(result.metadata.seed + Number(query.id.slice(1)))).map(
          (hit) => {
            const source = paperSchema.parse(paperStatement.get(hit.workId));
            const full = z.object({ content: z.string() }).parse(textStatement.get(hit.objectId));
            return {
              objectId: hit.objectId,
              workId: hit.workId,
              pageNum: hit.pageNum,
              ...source,
              content: full.content,
              contentSha256: hash(full.content),
            };
          },
        ),
      };
    });
  if ((await verifyFrozenProjection()) !== identity)
    throw new Error("Projection changed while constructing judgment pool");
  save(`${outDir}/blind-pool.json`, {
    projectionIdentity: identity,
    fixtureHash: result.metadata.fixtureHash,
    resultSha256,
    protocol:
      "0=irrelevant; 1=contextual/tangential; 2=directly addresses criterion. Judge the passage, not title/author/venue. Results pooled across hybrid systems, top10 unique objects each. Backend names and ranks intentionally withheld. AI judgments are provisional, not researcher gold.",
    queries: pool,
  });
  const poolCounts = pool.map((query) => ({ queryId: query.queryId, candidates: query.candidates.length }));
  save(`${outDir}/pool-counts.json`, poolCounts);
  console.log(`Blind pool ready: ${poolCounts.reduce((sum, query) => sum + query.candidates, 0)} query-object pairs`);
}

function loadResult(): BenchResult {
  const result = resultSchema.parse(JSON.parse(readFileSync(resultPath, "utf8")));
  if (result.metadata["snapshotVerification"] !== "verified-before-and-after")
    throw new Error("Incomplete or unverified experiment run");
  return result;
}

function summary(): void {
  const result = loadResult();
  const labelsPath = option("qrels", "scripts/fixtures/es-qrels.json");
  const qrels = existsSync(labelsPath) ? qrelsSchema.parse(JSON.parse(readFileSync(labelsPath, "utf8"))) : null;
  if (qrels != null) {
    const poolText = readFileSync(option("pool", `${outDir}/blind-pool.json`), "utf8");
    if (
      qrels.poolSha256 !== hash(poolText) ||
      qrels.resultSha256 !== hash(readFileSync(resultPath, "utf8")) ||
      qrels.fixtureHash !== result.metadata.fixtureHash
    ) {
      throw new Error("Judgments are not bound to the current pool, retrieval result, and query fixture");
    }
    const pool = z
      .object({
        queries: z.array(z.object({ queryId: z.string(), candidates: z.array(z.object({ objectId: z.string() })) })),
      })
      .parse(JSON.parse(poolText));
    const poolKeys = new Set(
      pool.queries.flatMap((query) => query.candidates.map((candidate) => `${query.queryId}:${candidate.objectId}`)),
    );
    if (qrels.judgments.some((label) => !poolKeys.has(`${label.queryId}:${label.objectId}`)))
      throw new Error("Judgment references an object outside the frozen pool");
  }
  const judgments = qrels?.judgments ?? [];
  const labelKeys = judgments.map((label) => `${label.queryId}:${label.objectId}`);
  if (new Set(labelKeys).size !== labelKeys.length) throw new Error("Duplicate query/object judgments");
  const first = result.runs.filter((run) => run.repetition === 0);
  const scored = first.map((run) => {
    const query = required(result.queries.find((query) => query.id === run.queryId));
    return {
      queryId: run.queryId,
      category: query.category,
      system: run.system,
      error: run.error,
      metrics: scoreRanking(
        run.hits,
        judgments.filter((label) => label.queryId === run.queryId),
        query.knownWorkIds,
        10,
      ),
    };
  });
  const bySystem = [...new Set(first.map((run) => run.system))].map((system) => {
    const observed = result.runs.filter(
      (run) => run.system === system && !required(result.queries.find((query) => query.id === run.queryId)).expectEmpty,
    );
    const successful = observed.filter((run) => run.error == null);
    const topical = scored.filter(
      (row) => row.system === system && !["scope-contract", "known-item"].includes(row.category),
    );
    const full = topical.filter((row) => row.error == null && row.metrics.unjudged === 0);
    const known = scored.filter((row) => row.system === system && row.category === "known-item");
    return {
      system,
      observations: observed.length,
      errors: observed.length - successful.length,
      p50Milliseconds: percentile(
        successful.map((run) => run.milliseconds),
        0.5,
      ),
      p95Milliseconds: percentile(
        successful.map((run) => run.milliseconds),
        0.95,
      ),
      latencyByQueryKind: ["topical", "known-item"].map((kind) => {
        const times = successful
          .filter((run) => {
            const known = required(result.queries.find((query) => query.id === run.queryId)).category === "known-item";
            return kind === "known-item" ? known : !known;
          })
          .map((run) => run.milliseconds);
        return {
          kind,
          observations: times.length,
          p50Milliseconds: percentile(times, 0.5),
          p95Milliseconds: percentile(times, 0.95),
        };
      }),
      fullyJudgedTopicalQueries: full.length,
      topicalQueries: topical.length,
      meanJudgedCoverage: mean(topical.map((row) => row.metrics.judgedCoverage).filter((v): v is number => v != null)),
      macroPrecisionAt10FullyJudged: mean(full.map((row) => row.metrics.precisionAtKLower)),
      macroFalseDiscoveryFullyJudged: mean(
        full.map((row) => row.metrics.falseDiscoveryLower).filter((v): v is number => v != null),
      ),
      macroPooledRecallAt10FullyJudged: mean(
        full.map((row) => row.metrics.pooledRecallAtK).filter((v): v is number => v != null),
      ),
      macroPooledNdcgAt10FullyJudged: mean(
        full.map((row) => row.metrics.pooledNdcgAtKUnjudgedZero).filter((v): v is number => v != null),
      ),
      knownItemRecallAt10: mean(
        known.map((row) => row.metrics.knownItemRecallAtK).filter((v): v is number => v != null),
      ),
      knownItemMrrAt10: mean(known.map((row) => row.metrics.knownItemMrrAtK).filter((v): v is number => v != null)),
      scopeViolations: result.runs
        .filter((run) => run.system === system)
        .reduce((sum, run) => sum + run.scopeViolations, 0),
      scopeEmptyFailures: first.filter(
        (run) =>
          run.system === system &&
          required(result.queries.find((query) => query.id === run.queryId)).expectEmpty &&
          (run.hits.length > 0 || run.error != null),
      ).length,
    };
  });
  const paired = ["legacy-hybrid", "legacy-hybrid-original"].map((baseline) => {
    const pairs = scored
      .filter(
        (row) =>
          row.system === baseline &&
          row.error == null &&
          row.metrics.unjudged === 0 &&
          !["known-item", "scope-contract"].includes(row.category),
      )
      .map((old) => ({
        old,
        elastic: scored.find((row) => row.queryId === old.queryId && row.system === "elastic-hybrid"),
      }))
      .filter((pair) => pair.elastic != null && pair.elastic.error == null && pair.elastic.metrics.unjudged === 0);
    return {
      baseline,
      treatment: "elastic-hybrid",
      queryIds: pairs.map((pair) => pair.old.queryId),
      precisionAt10: pairedBootstrap(
        pairs.map(({ old, elastic }) => required(elastic).metrics.precisionAtKLower - old.metrics.precisionAtKLower),
      ),
      pooledNdcgAt10: pairedBootstrap(
        pairs
          .filter(
            ({ old, elastic }) =>
              old.metrics.pooledNdcgAtKUnjudgedZero != null &&
              required(elastic).metrics.pooledNdcgAtKUnjudgedZero != null,
          )
          .map(
            ({ old, elastic }) =>
              required(required(elastic).metrics.pooledNdcgAtKUnjudgedZero) -
              required(old.metrics.pooledNdcgAtKUnjudgedZero),
          ),
      ),
    };
  });
  save(`${outDir}/evaluation-summary.json`, {
    metadata: result.metadata,
    judgmentCount: judgments.length,
    judgmentStatus: qrels?.status ?? "unjudged",
    judgmentPoolSha256: qrels?.poolSha256 ?? null,
    limitations: [
      "AI-assisted exploratory labels; no independent human gold or held-out tuning split.",
      "Pooled recall is conditional on the judged union, not global corpus recall. No true-negative census, so false-positive rate and classification accuracy are not estimated.",
      "Partial judgment systems expose coverage and precision bounds; macro quality averages use only fully judged queries and may have different query counts.",
      "Paired bootstrap resamples queries, not repeat timing observations; intervals describe this small convenience sample only.",
    ],
    bySystem,
    paired,
    perQuery: scored,
  });
  console.log(JSON.stringify({ bySystem, paired }, null, 2));
}

async function oracle(): Promise<void> {
  embedding.assertUnchanged();
  const projectionIdentity = await verifyFrozenProjection();
  const { vectors, cache, cacheSha256 } = readVectors();
  const table = await (await getLanceDb()).openTable(getReadTableName());
  const rowSchema = z.array(z.object({ id: z.string(), _distance: z.number() }));
  const selected = queries.filter((query) =>
    ["q01", "q03", "q05", "q08", "q09", "q14", "q17", "q20", "q23", "q25"].includes(query.id),
  );
  const results = [];
  const uniqueIds = (ids: string[]) => [...new Set(ids)].slice(0, 20);
  const recall = (found: string[], expected: string[]) => {
    const expectedSet = new Set(expected);
    return expectedSet.size === 0 ? null : found.filter((id) => expectedSet.has(id)).length / expectedSet.size;
  };
  for (const query of selected) {
    embedding.assertUnchanged();
    const selectedScope = scope(query),
      vector = required(vectors.get(query.id)).vector;
    const where = `workId IN (${selectedScope.workIds.map((id) => `'${id.replace(/'/g, "''")}'`).join(",")})`;
    const start = performance.now();
    const cosineRows = rowSchema.parse(
      await table
        .vectorSearch(vector)
        .distanceType("cosine")
        .bypassVectorIndex()
        .select(["id"])
        .where(where)
        .limit(100)
        .toArray(),
    );
    const l2Rows = rowSchema.parse(
      await table
        .vectorSearch(vector)
        .distanceType("l2")
        .bypassVectorIndex()
        .select(["id"])
        .where(where)
        .limit(100)
        .toArray(),
    );
    const exactCosine = uniqueIds(cosineRows.map((row) => row.id)),
      exactL2 = uniqueIds(l2Rows.map((row) => row.id));
    const old = uniqueIds((await annSearchWithVectors([vector], 100, selectedScope.allowed)).map((hit) => hit.viewId));
    const elastic = uniqueIds(
      (await elasticVectorSearch([vector], 100, selectedScope, AbortSignal.timeout(120_000))).map((hit) => hit.viewId),
    );
    results.push({
      queryId: query.id,
      exactCosine,
      exactL2,
      legacy: old,
      elastic,
      legacyRecallAgainstExactCosineAt10: recall(old.slice(0, 10), exactCosine.slice(0, 10)),
      legacyRecallAgainstExactL2At10: recall(old.slice(0, 10), exactL2.slice(0, 10)),
      elasticRecallAgainstExactCosineAt10: recall(elastic.slice(0, 10), exactCosine.slice(0, 10)),
      legacyRecallAgainstExactCosineAt20: recall(old, exactCosine),
      legacyRecallAgainstExactL2At20: recall(old, exactL2),
      elasticRecallAgainstExactCosineAt20: recall(elastic, exactCosine),
      elapsedMilliseconds: performance.now() - start,
    });
    embedding.assertUnchanged();
    save(`${outDir}/ann-oracle.json`, {
      embeddingProvenance: embedding.metadata,
      queryVectorIdentity: {
        embeddingIdentityFingerprint: cache.embeddingIdentityFingerprint ?? null,
        embeddingPolicyHash: cache.embeddingPolicyHash ?? null,
        cacheSha256,
      },
      definition:
        "ANN recall against exact flat vector search over the same scoped snapshot, unique view IDs at k=20, request100 before deduplication. This measures neighbor approximation, not scientific relevance. Both L2 and cosine oracles are recorded because old search does not set a distance explicitly.",
      results,
    });
    console.log(`Exact ANN oracle completed ${query.id}`);
  }
  if ((await verifyFrozenProjection()) !== projectionIdentity) throw new Error("Projection changed during oracle");
  embedding.assertUnchanged();
}

try {
  if (command === "embed") await embedQueries();
  else if (command === "run") await benchmark();
  else if (command === "score") summary();
  else if (command === "pool") await savePool(loadResult());
  else if (command === "oracle") await oracle();
  else throw new Error("Use embed, run, pool, score, or oracle");
} finally {
  sqlite.close();
}
