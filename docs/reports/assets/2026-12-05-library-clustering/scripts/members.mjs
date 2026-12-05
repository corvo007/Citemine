// Read-only: print every member of one A group and one B group (titles + first 600 characters of abstract),
// using the same groupings as sidebyside.mjs. Usage: node members.mjs <repo> "<library>" <k> <A#> <B#>
import { createRequire } from "node:module";
const [repo, libName, kArg, aArg, bArg] = process.argv.slice(2);
const K = Number(kArg);
const require = createRequire(repo + "/package.json");
const lancedb = require("@lancedb/lancedb");
const Database = require("better-sqlite3");

const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
const views = sql
  .prepare(
    `SELECT rv.id, rv.work_id w, rv.discourse_mask m, rv.content c,
       (rv.content LIKE '%> Abstract:%' OR rv.content LIKE '%: Abstract:%' OR rv.content LIKE '%> ABSTRACT%'
        OR rv.content LIKE '%: ABSTRACT%' OR rv.content LIKE '%> 摘要%') a
     FROM retrieval_views rv JOIN library_works lw ON lw.work_id = rv.work_id
     JOIN libraries l ON l.id = lw.library_id WHERE l.display_name = ? AND rv.view_type = 'lexical_text'
     ORDER BY rv.work_id, rv.page_num, rv.id`,
  )
  .all(libName);
const meta = new Map(views.map((v) => [v.id, v]));
const workIds = [...new Set(views.map((v) => v.w))];
const works = new Map(
  sql
    .prepare(`SELECT id, title, year, abstract FROM works WHERE id IN (${workIds.map(() => "?").join(",")})`)
    .all(...workIds)
    .map((r) => [r.id, r]),
);
const abstractOf = (w) => {
  const stored = works.get(w)?.abstract;
  if (stored != null && stored.trim().length > 100) return stored.replace(/\s+/g, " ").trim();
  return views
    .filter((v) => v.w === w && v.a === 1)
    .map((v) => v.c.replace(/^[\s\S]*?(?:>\s*|:\s*)(?:Abstract|ABSTRACT|摘要)\s*[:：]?\s*/u, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
};
const db = await lancedb.connect(repo + "/data/lancedb");
const table = await db.openTable("embeddings");
const rows = await table
  .query()
  .where(`workId IN (${workIds.map((w) => `'${w.replaceAll("'", "''")}'`).join(",")}) AND viewType = 'lexical_text'`)
  .select(["id", "workId", "vector"])
  .toArray();
const D = 4096;
const CORE = 2 | 4 | 16 | 32;
const unit = (v) => {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
};
const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
const acc = { A: new Map(), B: new Map() };
const add = (kind, w, v) => {
  let a = acc[kind].get(w);
  if (a == null) acc[kind].set(w, (a = new Float64Array(D)));
  for (let i = 0; i < D; i++) a[i] += v[i];
};
for (const r of rows) {
  const m = meta.get(r.id);
  if (m == null) continue;
  const v = unit(Float64Array.from(r.vector.toArray ? r.vector.toArray() : r.vector));
  if ((m.m & CORE) !== 0) add("A", r.workId, v);
  if (m.a === 1) add("B", r.workId, v);
}
const papers = [...acc.B.keys()].filter((w) => acc.A.has(w)).sort();
const N = papers.length;
const vectors = (kind) => {
  const X = papers.map((w) => unit(Float64Array.from(acc[kind].get(w))));
  const mu = new Float64Array(D);
  for (const v of X) for (let i = 0; i < D; i++) mu[i] += v[i] / N;
  for (const v of X) {
    for (let i = 0; i < D; i++) v[i] -= mu[i];
    unit(v);
  }
  return X;
};
const ward = (X) => {
  const d = X.map((a) => X.map((b) => 2 - 2 * dot(a, b)));
  const size = new Array(N).fill(1);
  const alive = new Array(N).fill(true);
  const member = X.map((_, i) => i);
  for (let c = N; c > K; c--) {
    let bi = -1;
    let bj = -1;
    let bd = Infinity;
    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      for (let j = i + 1; j < N; j++) if (alive[j] && d[i][j] < bd) (bd = d[i][j]), (bi = i), (bj = j);
    }
    for (let m = 0; m < N; m++) {
      if (!alive[m] || m === bi || m === bj) continue;
      d[bi][m] = d[m][bi] =
        ((size[bi] + size[m]) * d[bi][m] + (size[bj] + size[m]) * d[bj][m] - size[m] * d[bi][bj]) /
        (size[bi] + size[bj] + size[m]);
    }
    size[bi] += size[bj];
    alive[bj] = false;
    for (let m = 0; m < N; m++) if (member[m] === bj) member[m] = bi;
  }
  return member;
};
const groups = (X, lab) => {
  const by = new Map();
  lab.forEach((l, i) => by.set(l, [...(by.get(l) ?? []), i]));
  return [...by.values()]
    .map((members) => {
      const c = new Float64Array(D);
      for (const i of members) for (let d = 0; d < D; d++) c[d] += X[i][d];
      unit(c);
      return members.map((i) => [dot(X[i], c), i]).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
    })
    .sort((a, b) => b.length - a.length);
};
const XA = vectors("A");
const XB = vectors("B");
const GA = groups(XA, ward(XA));
const GB = groups(XB, ward(XB));
const gA = new Map(GA.flatMap((g, a) => g.map((i) => [i, a + 1])));
const gB = new Map(GB.flatMap((g, b) => g.map((i) => [i, b + 1])));
const show = (label, G, n, other, otherLabel) => {
  console.log(`\n===== ${label}${n} (${G[n - 1].length} papers) =====`);
  for (const i of G[n - 1]) {
    const w = works.get(papers[i]);
    console.log(`\n* [${otherLabel}${other.get(i)}] ${(w?.title ?? "?").replace(/\s+/g, " ")} (${w?.year ?? "?"})`);
    console.log(`  ${abstractOf(papers[i]).slice(0, 600)}`);
  }
};
if (aArg !== "-") show("A", GA, Number(aArg), gB, "B");
if (bArg !== "-") show("B", GB, Number(bArg), gA, "A");
