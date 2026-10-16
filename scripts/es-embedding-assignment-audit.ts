import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import { z } from "zod";
import { sqlite } from "../src/DB/Client";
import { elasticVectorSearch } from "../src/Services/Query/Search/ElasticBackend";
import { assertElasticProjectionFresh } from "../src/Services/Query/Search/ProjectionGuard";
import { required } from "./fixtures/es-benchmark-metrics";
const root = "../es-experiment/quality-round";
const ids = z
  .object({ records: z.array(z.object({ viewId: z.string() })) })
  .parse(JSON.parse(readFileSync(root + "/embedding-space-audit.json", "utf8")))
  .records.map((r) => r.viewId);
const fixed = z
  .object({ fixed: z.array(z.array(z.number())) })
  .parse(JSON.parse(readFileSync(root + "/embedding-provider-control-vectors-fixed.json", "utf8"))).fixed;
const source = new Database("../es-experiment/backfill-20261016-v2.json.spool.sqlite", { readonly: true });
const libraryIds = z
  .array(z.object({ id: z.string() }))
  .parse(sqlite.prepare("SELECT id FROM libraries").all())
  .map((r) => r.id);
const vectorFor = (id: string) =>
  z
    .array(z.object({ vector: z.instanceof(Buffer) }))
    .parse(source.prepare("SELECT vector FROM vectors WHERE view_id=?").all(id))
    .map(({ vector: b }) => Array.from({ length: b.length / 4 }, (_, j) => b.readFloatLE(j * 4)));
const cosine = (a: number[], b: number[]) =>
  a.reduce((s, v, i) => s + v * required(b[i]), 0) /
  Math.sqrt(a.reduce((s, v) => s + v * v, 0) * b.reduce((s, v) => s + v * v, 0));
const identity = await assertElasticProjectionFresh(AbortSignal.timeout(120000));
const records = [];
for (const [i, id] of ids.entries()) {
  const vector = required(fixed[i]),
    hits = await elasticVectorSearch([vector], 10, { libraryIds }, AbortSignal.timeout(60000));
  const hit = required(hits[0]);
  const text = z
    .object({ content: z.string() })
    .parse(sqlite.prepare("SELECT content FROM retrieval_views WHERE id=?").get(id)).content;
  records.push({
    viewId: id,
    topViewId: hit.viewId,
    topMatchesText: hit.content === text,
    assignedCosine: Math.max(...vectorFor(id).map((v) => cosine(vector, v))),
    topCosine: Math.max(...vectorFor(hit.viewId).map((v) => cosine(vector, v))),
    exactSelfRank10: hits.findIndex((h) => h.viewId === id) + 1 || null,
  });
}
if ((await assertElasticProjectionFresh()) !== identity) throw new Error("Projection changed");
const report = {
  method:
    "Fixed per-request batches of eight; each true document vector searches the preserved old corpus. Compare numeric vector values in the frozen spool for the assigned view and returned neighbor.",
  identity,
  records,
  incorrectNearIdenticalAssignments: records.filter(
    (r) => r.topViewId !== r.viewId && !r.topMatchesText && r.topCosine > 0.99,
  ).length,
  selfHits10: records.filter((r) => r.exactSelfRank10 !== null).length,
};
writeFileSync(root + "/embedding-assignment-audit.json", JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
source.close();
