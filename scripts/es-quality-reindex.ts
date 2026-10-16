import "./fixtures/es-snapshot-guard";
import { resolve } from "node:path";
import { appendFileSync, writeFileSync } from "node:fs";
import { DATA_DIR, sqlite, getLanceDb } from "../src/DB/Client";
import { initFromDb, getReadTableName } from "../src/Lib/EmbeddingTableRouter";
import {
  ensureEmbeddingProvenanceSchema,
  getEmbeddingCompatibility,
} from "../src/Services/Ingestion/EmbeddingProvenance";
import { getSettings, saveEmbedding } from "../src/Services/Settings";
import { runReindex } from "../src/Services/Ingestion/ReindexPipeline";
import { sqliteProjectionFingerprint } from "../src/Services/Query/Search/ProjectionFingerprint";

const root = resolve("../es-experiment/quality-round/reembedded");
if (resolve(DATA_DIR) !== resolve(root, "snapshot"))
  throw new Error("Rebuild may only modify the dedicated quality-round/reembedded/snapshot clone");
if (process.env["CITEMINE_SEARCH_BACKEND"] !== "legacy")
  throw new Error("Rebuild the source clone using legacy; project to a new ES generation afterwards");
const controller = new AbortController();
process.once("SIGINT", () => controller.abort());
process.once("SIGTERM", () => controller.abort());
ensureEmbeddingProvenanceSchema();
initFromDb();
// Scheduling only; confined to this disposable clone, outside the representation fingerprint.
if (process.argv.includes("--concurrency-16")) saveEmbedding({ ...getSettings().embedding, concurrency: 16 });
const before = sqliteProjectionFingerprint(sqlite),
  started = Date.now();
let completed = false;
await runReindex((event, data) => {
  const record = JSON.stringify({ at: new Date().toISOString(), event, data });
  appendFileSync(root + "/reindex-events.jsonl", record + "\n", { mode: 0o600 });
  console.log(record);
  if (event === "reindex_result") completed = true;
}, controller.signal);
const compatibility = getEmbeddingCompatibility(getSettings().embedding, getSettings().retrieval.skipImages);
if (!completed || !compatibility.compatible) throw new Error("Rebuild did not complete with compatible provenance");
const lance = await getLanceDb(),
  table = await lance.openTable(getReadTableName());
const report = {
  completed,
  elapsedMs: Date.now() - started,
  sourceFingerprintBefore: before,
  sourceFingerprintAfter: sqliteProjectionFingerprint(sqlite),
  embeddingFingerprint: compatibility.fingerprint,
  activeTable: getReadTableName(),
  vectors: await table.countRows(),
  lanceVersion: await table.version(),
};
sqlite.pragma("wal_checkpoint(TRUNCATE)");
writeFileSync(root + "/reindex-summary.json", JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
console.log(JSON.stringify(report));
