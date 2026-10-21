// T5: real ingestPapers() of one OA paper on a legacy-provenance clone vs a control clone.
import { resolve } from "node:path";
const target = process.env["CITEMINE_DATA_DIR"];
if (target == null || resolve(target) === resolve("data")) {
  throw new Error("Destructive probe: set CITEMINE_DATA_DIR to an isolated copy, never the live data/ directory.");
}
const legacy = process.argv[2] === "legacy";
const { sqlite } = await import("@/DB/Client");
const { ensureEmbeddingProvenanceSchema } = await import("@/Services/Ingestion/EmbeddingProvenance");
const { initFromDb } = await import("@/Lib/EmbeddingTableRouter");
const { isReindexRequired } = await import("@/Services/Settings");
const { ingestPapers } = await import("@/Services/Library/Operations");
const { normalizedPaperSchema } = await import("@/Types/Retrieval");

if (legacy) {
  sqlite.exec("DROP TABLE IF EXISTS embedding_provenance");
  ensureEmbeddingProvenanceSchema();
}
initFromDb();
console.log(`mode=${legacy ? "legacy(no provenance)" : "control(provenance intact)"} isReindexRequired=${isReindexRequired()}`);

const DOI = "10.1371/journal.pone.0187458";
const paper = normalizedPaperSchema.parse({
  doi: DOI,
  title:
    "Evaluation of a multiplex panel for the diagnosis of acute infectious diarrhea in immunocompromised hematologic patients",
  authors: ["Izaskun Alejo-Cancho", "Francesc Fernández Avilés", "Alicia Capón", "Cristina Rodríguez", "Josep Barrachina", "Pilar Salvador"],
  year: 2017,
  citationCount: null,
  isRetracted: false,
  pdfUrl: null,
  journal: "PLOS ONE",
  abstract: null,
});
const active = sqlite.prepare("select id from libraries where is_active = 1").get() as { id: string } | undefined;
const lib = active?.id ?? (sqlite.prepare("select id from libraries limit 1").get() as { id: string }).id;
const t = Date.now();
const r = await ingestPapers([paper], lib, (d) => console.log(`  progress: ${d}`));
console.log(
  `result (${((Date.now() - t) / 1000).toFixed(1)}s): ingested=${r.ingested.length} skipped=${r.skipped.length} failed=${JSON.stringify(r.failed)} embedFailed=${r.embedFailed ?? false} embedError=${(r.embedError ?? "").slice(0, 110)}`,
);
const w = sqlite
  .prepare("select id, fulltext_source, embedding_status from works where lower(doi) = ?")
  .get(DOI) as { id: string; fulltext_source: string; embedding_status: string } | undefined;
const views = w == null ? 0 : (sqlite.prepare("select count(*) n from retrieval_views where work_id = ?").get(w.id) as { n: number }).n;
console.log(`after ingest: work row=${w == null ? "ABSENT" : `present(${w.fulltext_source}, embedding=${w.embedding_status})`} views=${views}`);
process.exit(0);
