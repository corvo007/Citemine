// Read-only probe: three paper representations on the papers that have an embedded abstract passage.
//   all       mean of every lexical passage
//   core      mean of passages tagged GAP/OBJECTIVE/RESULT/INTERPRETATION (no METHOD, no OTHER-only)
//   abstract  mean of the paper's own "Abstract" passages (stands in for title + abstract)
// Each: L2, subtract library mean, L2. Then Ward at k, ARI between representations, and leave-10%-out.
// Usage: node representations.mjs <repo> "<library>" [k]
import { createRequire } from "node:module";
const [repo, libName, kArg] = process.argv.slice(2);
const K = Number(kArg ?? 12);
const require = createRequire(repo + "/package.json");
const lancedb = require("@lancedb/lancedb");
const Database = require("better-sqlite3");

const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
const views = sql
  .prepare(
    `SELECT rv.id, rv.work_id w, rv.discourse_mask m,
       (rv.content LIKE '%> Abstract:%' OR rv.content LIKE '%: Abstract:%' OR rv.content LIKE '%> ABSTRACT%'
        OR rv.content LIKE '%: ABSTRACT%' OR rv.content LIKE '%> 摘要%') a
     FROM retrieval_views rv JOIN library_works lw ON lw.work_id = rv.work_id
     JOIN libraries l ON l.id = lw.library_id WHERE l.display_name = ? AND rv.view_type = 'lexical_text'`,
  )
  .all(libName);
const meta = new Map(views.map((v) => [v.id, v]));
const workIds = [...new Set(views.map((v) => v.w))];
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
const acc = { all: new Map(), core: new Map(), abstract: new Map() };
const add = (kind, w, v) => {
  let a = acc[kind].get(w);
  if (a == null) acc[kind].set(w, (a = new Float64Array(D)));
  for (let i = 0; i < D; i++) a[i] += v[i];
};
for (const r of rows) {
  const m = meta.get(r.id);
  if (m == null) continue;
  const v = unit(Float64Array.from(r.vector.toArray ? r.vector.toArray() : r.vector));
  add("all", r.workId, v);
  if ((m.m & CORE) !== 0) add("core", r.workId, v);
  if (m.a === 1) add("abstract", r.workId, v);
}
const papers = [...acc.abstract.keys()].filter((w) => acc.all.has(w) && acc.core.has(w)).sort();
const N = papers.length;
const build = (kind) => {
  const X = papers.map((w) => unit(Float64Array.from(acc[kind].get(w))));
  const mu = new Float64Array(D);
  for (const v of X) for (let i = 0; i < D; i++) mu[i] += v[i] / N;
  for (const v of X) {
    for (let i = 0; i < D; i++) v[i] -= mu[i];
    unit(v);
  }
  return X.map((a) => X.map((b) => dot(a, b)));
};
const ward = (S, idx, k) => {
  const n = idx.length;
  const d = idx.map((i) => idx.map((j) => 2 - 2 * S[i][j]));
  const size = new Array(n).fill(1);
  const alive = new Array(n).fill(true);
  const member = idx.map((_, i) => i);
  for (let c = n; c > k; c--) {
    let bi = -1;
    let bj = -1;
    let bd = Infinity;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      for (let j = i + 1; j < n; j++) if (alive[j] && d[i][j] < bd) (bd = d[i][j]), (bi = i), (bj = j);
    }
    for (let m = 0; m < n; m++) {
      if (!alive[m] || m === bi || m === bj) continue;
      d[bi][m] = d[m][bi] =
        ((size[bi] + size[m]) * d[bi][m] + (size[bj] + size[m]) * d[bj][m] - size[m] * d[bi][bj]) /
        (size[bi] + size[bj] + size[m]);
    }
    size[bi] += size[bj];
    alive[bj] = false;
    for (let m = 0; m < n; m++) if (member[m] === bj) member[m] = bi;
  }
  return member;
};
const ari = (x, y) => {
  const c2 = (m) => (m * (m - 1)) / 2;
  const t = new Map();
  const ra = new Map();
  const rb = new Map();
  for (let i = 0; i < x.length; i++) {
    t.set(x[i] + "," + y[i], (t.get(x[i] + "," + y[i]) ?? 0) + 1);
    ra.set(x[i], (ra.get(x[i]) ?? 0) + 1);
    rb.set(y[i], (rb.get(y[i]) ?? 0) + 1);
  }
  const sij = [...t.values()].reduce((s, m) => s + c2(m), 0);
  const sa = [...ra.values()].reduce((s, m) => s + c2(m), 0);
  const sb = [...rb.values()].reduce((s, m) => s + c2(m), 0);
  const e = (sa * sb) / c2(x.length);
  return (sij - e) / ((sa + sb) / 2 - e);
};
const topK = (S, i, k) =>
  S[i]
    .map((s, j) => [s, j])
    .filter(([, j]) => j !== i)
    .sort((a, b) => b[0] - a[0])
    .slice(0, k)
    .map(([, j]) => j);
const overlap = (A, B) => {
  let s = 0;
  for (let i = 0; i < N; i++) {
    const a = new Set(topK(A, i, 10));
    s += topK(B, i, 10).filter((j) => a.has(j)).length / 10;
  }
  return (s / N).toFixed(2);
};

const S = { all: build("all"), core: build("core"), abstract: build("abstract") };
const all = [...Array(N).keys()];
const lab = { all: ward(S.all, all, K), core: ward(S.core, all, K), abstract: ward(S.abstract, all, K) };
console.log(`${libName}: ${N} papers with an embedded abstract passage, Ward k=${K}`);
console.log(`top-10 neighbours shared: all~abstract ${overlap(S.all, S.abstract)}, core~abstract ${overlap(S.core, S.abstract)}, all~core ${overlap(S.all, S.core)}`);
console.log(
  `ARI between groupings: all~abstract ${ari(lab.all, lab.abstract).toFixed(2)}, core~abstract ${ari(lab.core, lab.abstract).toFixed(2)}, all~core ${ari(lab.all, lab.core).toFixed(2)}`,
);
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
for (const kind of ["all", "core", "abstract"]) {
  const v = [];
  for (let s = 1; s <= 5; s++) {
    const rand = rng(s * 31337);
    const keep = all.filter(() => rand() >= 0.1);
    const part = ward(S[kind], keep, K);
    v.push(ari(keep.map((i) => lab[kind][i]), part));
  }
  console.log(`${kind}: leave 10% out ARI ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)}`);
}
