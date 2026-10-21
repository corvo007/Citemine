// T2: simulate an upgraded pre-October corpus (vectors present, no provenance table) on an isolated clone.
import { resolve } from "node:path";
const target = process.env["CITEMINE_DATA_DIR"];
if (target == null || resolve(target) === resolve("data")) {
  throw new Error("Destructive probe: set CITEMINE_DATA_DIR to an isolated copy, never the live data/ directory.");
}
const { sqlite } = await import("@/DB/Client");
const { ensureEmbeddingProvenanceSchema, getEmbeddingCompatibility } = await import(
  "@/Services/Ingestion/EmbeddingProvenance"
);
const { initFromDb } = await import("@/Lib/EmbeddingTableRouter");
const { getSettings, isReindexRequired } = await import("@/Services/Settings");
const { batchEmbedChunk } = await import("@/Services/Ingestion/EmbeddingWriter");

sqlite.exec("DROP TABLE IF EXISTS embedding_provenance"); // pre-October databases never had this table
ensureEmbeddingProvenanceSchema(); // what startup does on upgrade
initFromDb();
const s = getSettings();
const compat = getEmbeddingCompatibility(s.embedding, s.retrieval.skipImages);
console.log("compatible:", compat.compatible, "| reason:", compat.reason);
console.log("isReindexRequired():", isReindexRequired(), "=> quick search runs FTS-only");
const row = sqlite
  .prepare("select id, work_id, object_id from retrieval_views where view_type='lexical_text' limit 1")
  .get() as { id: string; work_id: string; object_id: string };
try {
  await batchEmbedChunk([
    {
      viewId: row.id,
      objectId: row.object_id,
      workId: row.work_id,
      sourceMode: "pdf_ocr",
      text: "probe",
      viewType: "lexical_text",
      objectType: "text",
      pageNum: 1,
      caption: "",
    },
  ]);
  console.log("batchEmbedChunk: SUCCEEDED (unexpected)");
} catch (err) {
  console.log(`batchEmbedChunk (new paper ingestion): ${(err as Error).name}: ${(err as Error).message}`);
}
process.exit(0);
