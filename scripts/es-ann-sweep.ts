import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { sqlite } from "../src/DB/Client";
import { initFromDb } from "../src/Lib/EmbeddingTableRouter";
import { elasticRequest, getElasticConfig } from "../src/Services/Query/Search/ElasticClient";
import { assertElasticProjectionFresh } from "../src/Services/Query/Search/ProjectionGuard";
import { vectorCacheSchema, fixtureSchema, resultSchema } from "./fixtures/es-benchmark-types";
import { required, mean, percentile, shuffle, seededRandom } from "./fixtures/es-benchmark-metrics";

const directory = process.argv[2] ?? "../es-experiment/results";
const read = (name: string): unknown => JSON.parse(readFileSync(`${directory}/${name}`, "utf8"));
const oracle = z
  .object({ results: z.array(z.object({ queryId: z.string(), exactCosine: z.array(z.string()) })) })
  .parse(read("ann-oracle.json"));
const cache = vectorCacheSchema.parse(read("query-vectors.json"));
const original = resultSchema.parse(read("retrieval-results.json"));
const fixtureText = readFileSync("scripts/fixtures/es-queries.json", "utf8");
const fixture = fixtureSchema.parse(JSON.parse(fixtureText));
if (
  createHash("sha256").update(fixtureText).digest("hex") !== original.metadata.fixtureHash ||
  cache.modelFingerprint !== original.metadata["modelFingerprint"]
)
  throw new Error("Fixture/cache does not match frozen run");
process.env["CITEMINE_SEARCH_BACKEND"] = "elasticsearch";
initFromDb();
const identity = await assertElasticProjectionFresh();
if (identity !== original.metadata["projectionIdentity"]) throw new Error("Oracle source generation differs");
const libraryIds = z
  .array(z.object({ id: z.string() }))
  .parse(sqlite.prepare("SELECT id FROM libraries ORDER BY id").all())
  .map((row) => row.id);
const workIds = z
  .array(z.object({ work_id: z.string() }))
  .parse(sqlite.prepare("SELECT DISTINCT work_id FROM library_works ORDER BY work_id").all())
  .map((row) => row.work_id);
const configurations = [
  { name: "int8-original", candidates: 400, oversample: 0 },
  { name: "int8-rescore2", candidates: 400, oversample: 2 },
  { name: "int8-rescore3", candidates: 400, oversample: 3 },
  { name: "int8-search1600-rescore2", candidates: 1600, oversample: 2 },
];
const responseSchema = z.object({
  timed_out: z.boolean(),
  _shards: z.object({ failed: z.number() }),
  hits: z.object({ hits: z.array(z.object({ _id: z.string() })) }),
});
const observations: {
  queryId: string;
  configuration: string;
  repetition: number;
  milliseconds: number;
  recall10: number;
  recall20: number;
}[] = [];
const random = seededRandom(20261016);
const { index } = getElasticConfig();
for (let repetition = -1; repetition < 3; repetition++) {
  for (const row of shuffle(oracle.results, random)) {
    const query = required(fixture.queries.find((q) => q.id === row.queryId));
    if (query.libraryIds !== undefined || query.workIds !== undefined)
      throw new Error("Sweep expects original full-library oracle scopes");
    const vector = required(cache.queries.find((q) => q.queryId === row.queryId));
    if (vector.text !== query.text) throw new Error("Cached query differs");
    for (const configuration of shuffle(configurations, random)) {
      const started = performance.now();
      const response = responseSchema.parse(
        await elasticRequest(`/${index}/_search`, {
          method: "POST",
          body: {
            size: 100,
            track_total_hits: false,
            _source: false,
            query: {
              nested: {
                path: "vector_parts",
                score_mode: "max",
                query: {
                  knn: {
                    field: "vector_parts.vector",
                    query_vector: vector.vector,
                    k: 100,
                    num_candidates: configuration.candidates,
                    rescore_vector: { oversample: configuration.oversample },
                    filter: [{ terms: { library_ids: libraryIds } }, { terms: { work_id: workIds } }],
                  },
                },
              },
            },
          },
        }),
      );
      const milliseconds = performance.now() - started;
      if (response.timed_out || response._shards.failed) throw new Error("Incomplete ES response");
      const ids = response.hits.hits.map((hit) => hit._id);
      if (new Set(ids).size !== ids.length) throw new Error("Duplicate parent identity");
      const recall = (k: number) => ids.slice(0, k).filter((id) => row.exactCosine.slice(0, k).includes(id)).length / k;
      if (repetition >= 0)
        observations.push({
          queryId: row.queryId,
          configuration: configuration.name,
          repetition,
          milliseconds,
          recall10: recall(10),
          recall20: recall(20),
        });
    }
  }
}
if ((await assertElasticProjectionFresh()) !== identity) throw new Error("Projection changed during sweep");
const summary = configurations.map((configuration) => {
  const rows = observations.filter((row) => row.configuration === configuration.name);
  return {
    ...configuration,
    recall10: mean(rows.map((row) => row.recall10)),
    recall20: mean(rows.map((row) => row.recall20)),
    p50Milliseconds: percentile(
      rows.map((row) => row.milliseconds),
      0.5,
    ),
    p95Milliseconds: percentile(
      rows.map((row) => row.milliseconds),
      0.95,
    ),
  };
});
writeFileSync(
  `${directory}/ann-sweep.json`,
  JSON.stringify(
    {
      identity,
      createdAt: new Date().toISOString(),
      definition:
        "Post-baseline exploratory diagnostic on the same10 oracle queries; one warmup+3interleaved repetitions, IDs-only ES HTTP response. Timings exclude content hydration and cannot be compared directly with full retrieval latency. No semantic judgments used for tuning.",
      summary,
      observations,
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
console.log(JSON.stringify(summary, null, 2));
