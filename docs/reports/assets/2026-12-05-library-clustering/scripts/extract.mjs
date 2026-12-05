// Read-only: stream every lexical_text vector once and write per-paper representations for the whole corpus.
//   core  mean of passages tagged GAP/OBJECTIVE/RESULT/INTERPRETATION   (representation A)
//   abs   mean of the paper's own "Abstract" passages                   (representation B)
//   all   mean of every lexical passage
// Each written L2-normalised, not centred (centring depends on the scope and is done by the reader).
// Also writes index.json: papers (in file order), titles, years, libraries, topic label, counts.
// Usage: node extract.mjs <repo> <outdir>
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
const [repo, outDir] = process.argv.slice(2);
const require = createRequire(repo + "/package.json");
const lancedb = require("@lancedb/lancedb");
const Database = require("better-sqlite3");
mkdirSync(outDir, { recursive: true });

const t0 = Date.now();
const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
const viewMeta = new Map();
for (const r of sql
  .prepare(
    `SELECT rv.id, rv.work_id w, rv.discourse_mask m,
       (rv.content LIKE '%> Abstract:%' OR rv.content LIKE '%: Abstract:%' OR rv.content LIKE '%> ABSTRACT%'
        OR rv.content LIKE '%: ABSTRACT%' OR rv.content LIKE '%> 摘要%') a
     FROM retrieval_views rv WHERE rv.view_type = 'lexical_text'
       AND EXISTS (SELECT 1 FROM library_works lw WHERE lw.work_id = rv.work_id)`,
  )
  .iterate())
  viewMeta.set(r.id, (r.m & 0xffff) | (r.a === 1 ? 1 << 16 : 0));
console.log(`views ${viewMeta.size} (${Date.now() - t0} ms)`);

const D = 4096;
const CORE = 2 | 4 | 16 | 32;
const sums = { core: new Map(), abs: new Map(), all: new Map() };
const counts = { core: new Map(), abs: new Map(), all: new Map() };
const add = (kind, w, src, off, inv) => {
  let a = sums[kind].get(w);
  if (a == null) sums[kind].set(w, (a = new Float64Array(D)));
  for (let i = 0; i < D; i++) a[i] += src[off + i] * inv;
  counts[kind].set(w, (counts[kind].get(w) ?? 0) + 1);
};

const db = await lancedb.connect(repo + "/data/lancedb");
const table = await db.openTable("embeddings");
const t1 = Date.now();
let seen = 0;
let used = 0;
let checked = false;
const query = table.query().where("viewType = 'lexical_text'").select(["id", "workId", "vector"]);
for await (const batch of query) {
  const ids = batch.getChild("id");
  const works = batch.getChild("workId");
  const vec = batch.getChild("vector");
  // Flat Float32 values of the FixedSizeList column, one data chunk per batch.
  if (vec.data.length !== 1) throw new Error(`expected one data chunk, got ${vec.data.length}`);
  const data = vec.data[0];
  const child = data.children[0];
  const flat = child.values;
  const base = (child.offset ?? 0) + (data.offset ?? 0) * D;
  for (let r = 0; r < batch.numRows; r++) {
    seen++;
    const id = ids.get(r);
    const m = viewMeta.get(id);
    if (m == null) continue;
    const off = base + r * D;
    if (!checked) {
      const ref = vec.get(r).toArray();
      for (let i = 0; i < D; i++) if (ref[i] !== flat[off + i]) throw new Error("flat buffer offset mismatch");
      checked = true;
    }
    let n = 0;
    for (let i = 0; i < D; i++) n += flat[off + i] * flat[off + i];
    const inv = 1 / (Math.sqrt(n) || 1);
    const w = works.get(r);
    used++;
    add("all", w, flat, off, inv);
    if ((m & CORE) !== 0) add("core", w, flat, off, inv);
    if ((m >> 16) & 1) add("abs", w, flat, off, inv);
  }
}
console.log(`lance rows ${seen}, used ${used} (${Date.now() - t1} ms)`);

// Topic labels from the libraries: a paper gets a topic when every library it is tagged with maps to one topic.
const TOPICS = [
  ["bnct", /BNCT|硼中子|PG.?B|硼递送|BPA在BNCT|低剂量γ/u],
  ["protac", /PROTAC/u],
  ["semaglutide", /semaglutide|司美格鲁肽/iu],
  ["crispr", /CRISPR/u],
  ["battery", /固态锂/u],
  ["sexuality", /性别认知/u],
  ["self", /自我认知/u],
  ["mobility", /寒门/u],
  ["kvcache", /KV-cache/u],
  ["cuproptosis", /铜死亡|cuproptosis/iu],
];
const libs = sql.prepare(`SELECT id, display_name n, origin o FROM libraries`).all();
const topicOfLib = new Map(libs.map((l) => [l.id, TOPICS.find(([, re]) => re.test(l.n))?.[0] ?? null]));
const membership = new Map();
for (const r of sql.prepare(`SELECT work_id w, library_id l FROM library_works`).iterate())
  membership.set(r.w, [...(membership.get(r.w) ?? []), r.l]);
const info = new Map(
  sql
    .prepare(`SELECT id, title, year FROM works`)
    .all()
    .map((r) => [r.id, r]),
);

const papers = [...sums.all.keys()].sort();
const index = papers.map((w) => {
  const ls = membership.get(w) ?? [];
  const topics = [...new Set(ls.map((l) => topicOfLib.get(l)).filter((t) => t != null))];
  return {
    w,
    title: (info.get(w)?.title ?? "?").replace(/\s+/g, " ").trim(),
    year: info.get(w)?.year ?? null,
    libs: ls,
    topic: topics.length === 1 ? topics[0] : topics.length === 0 ? null : "mixed",
    n: { all: counts.all.get(w) ?? 0, core: counts.core.get(w) ?? 0, abs: counts.abs.get(w) ?? 0 },
  };
});
for (const kind of ["core", "abs", "all"]) {
  const out = new Float32Array(papers.length * D);
  papers.forEach((w, p) => {
    const s = sums[kind].get(w);
    if (s == null) return;
    let n = 0;
    for (let i = 0; i < D; i++) n += s[i] * s[i];
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < D; i++) out[p * D + i] = s[i] / n;
  });
  writeFileSync(`${outDir}/${kind}.f32`, Buffer.from(out.buffer));
}
writeFileSync(`${outDir}/index.json`, JSON.stringify(index));
const tally = new Map();
for (const p of index) tally.set(p.topic ?? "none", (tally.get(p.topic ?? "none") ?? 0) + 1);
console.log(`papers ${papers.length}; with core ${sums.core.size}, with abstract passage ${sums.abs.size}`);
console.log(`topics: ${[...tally].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(", ")}`);
console.log(`total ${Date.now() - t0} ms; rss ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
