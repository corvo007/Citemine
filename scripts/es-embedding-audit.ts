import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { z } from "zod";
import { sqlite } from "../src/DB/Client";
import { getEmbeddingProvider } from "../src/Services/ProviderInstances";
import { getSettings } from "../src/Services/Settings";
import { createEmbeddingIdentity } from "../src/Lib/EmbeddingIdentity";
import { elasticVectorSearch } from "../src/Services/Query/Search/ElasticBackend";
import { assertElasticProjectionFresh } from "../src/Services/Query/Search/ProjectionGuard";
import { seededRandom, shuffle, required, mean } from "./fixtures/es-benchmark-metrics";

const args = parseArgs({ options: { out: { type: "string" }, source: { type: "string" } } }).values;
const root = args.out ?? "../es-experiment/quality-round/embedding-audit-current";
mkdirSync(root, { recursive: true });
const source = new Database(args.source ?? "../es-experiment/backfill-20261016-v2.json.spool.sqlite", {
  readonly: true,
});
const identity = await assertElasticProjectionFresh(AbortSignal.timeout(60000));
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const rowSchema = z.object({ id: z.string(), content: z.string(), work_id: z.string() });
const rows = z.array(rowSchema).parse(
  sqlite
    .prepare(
      `SELECT id,content,work_id FROM retrieval_views
  WHERE view_type='lexical_text' AND object_type='text' AND length(content) BETWEEN 40 AND 4000 ORDER BY id`,
    )
    .all(),
);
const idSet = new Set<string>();
const sample: z.infer<typeof rowSchema>[] = [];
const add = (id: string) => {
  const row = rows.find((r) => r.id === id);
  const parts = z
    .object({ n: z.number() })
    .parse(source.prepare("SELECT count(*) AS n FROM vectors WHERE view_id=?").get(id)).n;
  if (row && parts === 1 && !idSet.has(id)) {
    idSet.add(id);
    sample.push(row);
  }
};
for (const id of [
  "ctx-368fc5ef94f9",
  "ctx-3a778f48f09d",
  "ctx-e0fec9a84436",
  "ctx-f88d2652c9a9",
  "ctx-a9ab7e06b257",
  "ctx-665dabd60851",
  "ctx-b1fec074de12",
  "ctx-eaa69303625b",
])
  add(id);
for (const row of shuffle(rows, seededRandom(20261017))) {
  if (sample.length >= 24) break;
  add(row.id);
}
const { apiKey: _secret, baseUrl: endpoint, ...config } = getSettings().embedding;
const fingerprint = hash(
  JSON.stringify({
    config,
    identity: createEmbeddingIdentity(getSettings().embedding, getSettings().retrieval.skipImages),
    endpointHash: hash(endpoint),
  }),
);
const inputHash = hash(JSON.stringify(sample));
const cachePath = root + "/fresh-document-vectors.json";
const cacheSchema = z.object({
  inputHash: z.string(),
  fingerprint: z.string(),
  vectors: z.array(z.array(z.number().finite())),
});
let fresh: z.infer<typeof cacheSchema>;
if (existsSync(cachePath)) fresh = cacheSchema.parse(JSON.parse(readFileSync(cachePath, "utf8")));
else {
  fresh = {
    inputHash,
    fingerprint,
    vectors: await getEmbeddingProvider().embedBatch(
      sample.map((r) => r.content),
      "document",
      AbortSignal.timeout(120000),
    ),
  };
  writeFileSync(cachePath, JSON.stringify(fresh), { mode: 0o600 });
}
if (fresh.inputHash !== inputHash || fresh.fingerprint !== fingerprint || fresh.vectors.length !== sample.length)
  throw new Error("Embedding audit cache mismatch");
function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error("Dimension mismatch");
  return (
    a.reduce((s, x, i) => s + x * required(b[i]), 0) /
    Math.sqrt(a.reduce((s, x) => s + x * x, 0) * b.reduce((s, x) => s + x * x, 0))
  );
}
const libraryIds = z
  .array(z.object({ id: z.string() }))
  .parse(sqlite.prepare("SELECT id FROM libraries").all())
  .map((r) => r.id);
const records = [];
const repeat = await getEmbeddingProvider().embedBatch(
  sample.slice(0, 4).map((r) => r.content),
  "document",
  AbortSignal.timeout(120000),
);
const controls = repeat.map((v, i) => ({
  viewId: required(sample[i]).id,
  repeatFreshCosine: cosine(v, required(fresh.vectors[i])),
  freshSampleSelfRank:
    fresh.vectors
      .map((other, j) => ({ j, score: cosine(v, other) }))
      .sort((a, b) => b.score - a.score)
      .findIndex((r) => r.j === i) + 1,
}));
for (const [i, row] of sample.entries()) {
  const blob = z
    .object({ vector: z.instanceof(Buffer) })
    .parse(source.prepare("SELECT vector FROM vectors WHERE view_id=?").get(row.id)).vector;
  const old = Array.from({ length: blob.length / 4 }, (_, j) => blob.readFloatLE(j * 4));
  const vector = required(fresh.vectors[i]);
  const hits = await elasticVectorSearch([vector], 10, { libraryIds }, AbortSignal.timeout(60000));
  const same = hits.findIndex((h) => h.viewId === row.id),
    sameText = hits.findIndex((h) => h.content === row.content);
  records.push({
    viewId: row.id,
    workId: row.work_id,
    contentHash: hash(row.content),
    characters: row.content.length,
    storedFreshCosine: cosine(old, vector),
    selfRank10: same < 0 ? null : same + 1,
    equalTextRank10: sameText < 0 ? null : sameText + 1,
    topHitViewId: hits[0]?.viewId,
  });
}
if ((await assertElasticProjectionFresh()) !== identity) throw new Error("Snapshot changed during embedding audit");
const report = {
  identity,
  fingerprint,
  inputHash,
  model: config.model,
  provider: config.provider,
  method:
    "24 single-vector text views, eight diagnostic hubs where available plus seeded random views, exact stored retrieval text re-embedded through configured provider; no corpus write.",
  samples: records.length,
  meanStoredFreshCosine: mean(records.map((r) => r.storedFreshCosine)),
  minimumStoredFreshCosine: Math.min(...records.map((r) => r.storedFreshCosine)),
  maximumStoredFreshCosine: Math.max(...records.map((r) => r.storedFreshCosine)),
  exactSelfHits10: records.filter((r) => r.selfRank10 !== null).length,
  equalTextHits10: records.filter((r) => r.equalTextRank10 !== null).length,
  controls,
  records,
};
writeFileSync(root + "/embedding-space-audit.json", JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
console.log(
  JSON.stringify(
    { ...report, records: undefined, identity: undefined, fingerprint: undefined, inputHash: undefined },
    null,
    2,
  ),
);
source.close();
