// T9: new batchGetReadingLocations vs the previous all-views query and vs readPaperChunks ordinals.
import { resolve } from "node:path";
const target = process.env["CITEMINE_DATA_DIR"];
if (target == null || resolve(target) === resolve("data")) throw new Error("Use an isolated copy (CITEMINE_DATA_DIR).");
const { sqlite } = await import("@/DB/Client");
const { batchGetReadingLocations, readPaperChunks } = await import("@/Services/Library/PaperRepository");

type Row = { id: string; object_id: string; work_id: string; content: string; chunk_index: number };
const oldQuery = (workIds: string[]): Map<string, Row> => {
  const rows = sqlite
    .prepare(
      `select rv.id, rv.object_id, rv.work_id, rv.content,
        row_number() over (partition by rv.work_id order by rv.work_id asc, eo.page_num asc, rv.id asc) - 1 as chunk_index
       from retrieval_views rv join evidence_objects eo on eo.id = rv.object_id join works w on w.id = rv.work_id
       where rv.work_id in (${workIds.map(() => "?").join(",")})`,
    )
    .all(...workIds) as Row[];
  return new Map(rows.map((r) => [r.id, r]));
};

const works = (sqlite.prepare("select work_id from retrieval_views group by work_id having count(*) >= 5 order by random() limit 300").all() as { work_id: string }[]).map((r) => r.work_id);
const views: { viewId: string; workId: string }[] = [];
for (const w of works)
  for (const r of sqlite.prepare("select id from retrieval_views where work_id = ? order by random() limit 3").all(w) as { id: string }[])
    views.push({ viewId: r.id, workId: w });

const fresh = batchGetReadingLocations(views);
const old = oldQuery(works);
let mismatches = 0;
for (const v of views) {
  const a = old.get(v.viewId), b = fresh.get(v.viewId);
  if (a == null || b == null || a.chunk_index !== b.chunkIndex || a.content !== b.content || a.object_id !== b.objectId || a.work_id !== b.workId) mismatches++;
}
console.log(`requested views=${views.length} across works=${works.length} | returned=${fresh.size} | mismatches vs previous query=${mismatches}`);

let refMismatch = 0, refChecked = 0;
for (const w of works.slice(0, 40)) {
  const reference = new Map(readPaperChunks([w], 1_000_000).map((r) => [r.id, r.chunkIndex]));
  for (const v of views.filter((x) => x.workId === w)) {
    refChecked++;
    if (reference.get(v.viewId) !== fresh.get(v.viewId)?.chunkIndex) refMismatch++;
  }
}
console.log(`readPaperChunks ordinal check: ${refChecked} views, mismatches=${refMismatch}`);

const sample = views.slice(0, 20);
const sampleWorks = [...new Set(sample.map((v) => v.workId))];
let t = performance.now();
for (let i = 0; i < 20; i++) oldQuery(sampleWorks);
const oldMs = (performance.now() - t) / 20;
t = performance.now();
for (let i = 0; i < 20; i++) batchGetReadingLocations(sample);
const newMs = (performance.now() - t) / 20;
const oldRows = oldQuery(sampleWorks).size;
console.log(`20 views / ${sampleWorks.length} works: previous ${oldMs.toFixed(1)} ms (${oldRows} rows with content) vs new ${newMs.toFixed(1)} ms (${batchGetReadingLocations(sample).size} rows)`);
process.exit(0);
