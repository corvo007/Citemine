// Read-only probe: paper vectors from chunk vectors for one library, anisotropy, neighbour agreement,
// k-means silhouette and seed stability. Usage: node probe.mjs <repo> "<library display name>"
import { createRequire } from "node:module";
const [repo, libName] = process.argv.slice(2);
const require = createRequire(repo + "/package.json");
const lancedb = require("@lancedb/lancedb");
const Database = require("better-sqlite3");

const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
const works = sql
  .prepare(
    `SELECT w.id, w.title, w.year FROM works w JOIN library_works lw ON lw.work_id = w.id
     JOIN libraries l ON l.id = lw.library_id WHERE l.display_name = ?`,
  )
  .all(libName);
const views = new Map(
  sql
    .prepare(
      `SELECT rv.id, rv.discourse_mask m, rv.page_num p FROM retrieval_views rv
       JOIN library_works lw ON lw.work_id = rv.work_id JOIN libraries l ON l.id = lw.library_id
       WHERE l.display_name = ? AND rv.view_type = 'lexical_text'`,
    )
    .all(libName)
    .map((r) => [r.id, r]),
);

const t0 = Date.now();
const db = await lancedb.connect(repo + "/data/lancedb");
const table = await db.openTable("embeddings");
const ids = works.map((w) => `'${w.id.replaceAll("'", "''")}'`).join(",");
const rows = await table
  .query()
  .where(`workId IN (${ids}) AND viewType = 'lexical_text'`)
  .select(["id", "workId", "vector"])
  .toArray();
const readMs = Date.now() - t0;

const D = 4096;
const BIT = { GAP: 2, OBJECTIVE: 4, METHOD: 8, RESULT: 16, INTERPRETATION: 32 };
const CORE = BIT.GAP | BIT.OBJECTIVE | BIT.RESULT | BIT.INTERPRETATION;
const unit = (v) => {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
};
const reps = { all: new Map(), core: new Map(), firstPage: new Map() };
const counts = { all: new Map(), core: new Map(), firstPage: new Map() };
const add = (kind, w, v) => {
  let acc = reps[kind].get(w);
  if (acc == null) reps[kind].set(w, (acc = new Float64Array(D)));
  for (let i = 0; i < D; i++) acc[i] += v[i];
  counts[kind].set(w, (counts[kind].get(w) ?? 0) + 1);
};
let unmatched = 0;
for (const r of rows) {
  const v = unit(Float64Array.from(r.vector.toArray ? r.vector.toArray() : r.vector));
  add("all", r.workId, v);
  const meta = views.get(r.id);
  if (meta == null) {
    unmatched++;
    continue;
  }
  if ((meta.m & CORE) !== 0) add("core", r.workId, v);
  if ((meta.p ?? 99) <= 1) add("firstPage", r.workId, v);
}

const common = works.filter((w) => reps.all.has(w.id) && reps.core.has(w.id) && reps.firstPage.has(w.id));
const title = new Map(works.map((w) => [w.id, `${(w.title ?? "?").slice(0, 90)} (${w.year ?? "?"})`]));
const matrix = (kind, center) => {
  const M = common.map((w) => unit(Float64Array.from(reps[kind].get(w.id))));
  if (center) {
    const mu = new Float64Array(D);
    for (const v of M) for (let i = 0; i < D; i++) mu[i] += v[i] / M.length;
    for (const v of M) {
      for (let i = 0; i < D; i++) v[i] -= mu[i];
      unit(v);
    }
  }
  return M;
};
const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
const sims = (M) => M.map((a) => M.map((b) => dot(a, b)));
const meanOffDiag = (S) => {
  let s = 0;
  let n = 0;
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) (s += S[i][j]), n++;
  return s / n;
};
const topK = (S, i, k) =>
  S[i]
    .map((s, j) => [s, j])
    .filter(([, j]) => j !== i)
    .sort((a, b) => b[0] - a[0])
    .slice(0, k)
    .map(([, j]) => j);
const overlap = (S1, S2, k) => {
  let s = 0;
  for (let i = 0; i < S1.length; i++) {
    const a = new Set(topK(S1, i, k));
    s += topK(S2, i, k).filter((j) => a.has(j)).length / k;
  }
  return s / S1.length;
};

// Deterministic PRNG for k-means++ seeding.
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const kmeans = (M, k, seed) => {
  const rand = rng(seed);
  const C = [Float64Array.from(M[Math.floor(rand() * M.length)])];
  while (C.length < k) {
    const d = M.map((v) => Math.min(...C.map((c) => 1 - dot(v, c))) ** 2);
    let r = rand() * d.reduce((a, b) => a + b, 0);
    let pick = 0;
    for (; pick < d.length - 1 && (r -= d[pick]) > 0; pick++);
    C.push(Float64Array.from(M[pick]));
  }
  let lab = new Array(M.length).fill(-1);
  for (let it = 0; it < 100; it++) {
    const next = M.map((v) => {
      let best = 0;
      let bs = -Infinity;
      C.forEach((c, j) => {
        const s = dot(v, c);
        if (s > bs) (bs = s), (best = j);
      });
      return best;
    });
    const same = next.every((l, i) => l === lab[i]);
    lab = next;
    if (same) break;
    for (let j = 0; j < k; j++) {
      const c = new Float64Array(D);
      let n = 0;
      M.forEach((v, i) => {
        if (lab[i] === j) {
          n++;
          for (let d = 0; d < D; d++) c[d] += v[d];
        }
      });
      if (n > 0) C[j] = unit(c);
    }
  }
  return lab;
};
const silhouette = (S, lab) => {
  let tot = 0;
  for (let i = 0; i < S.length; i++) {
    const by = new Map();
    for (let j = 0; j < S.length; j++) {
      if (j === i) continue;
      const e = by.get(lab[j]) ?? [0, 0];
      e[0] += 1 - S[i][j];
      e[1]++;
      by.set(lab[j], e);
    }
    const own = by.get(lab[i]);
    if (own == null) continue;
    const a = own[0] / own[1];
    let b = Infinity;
    for (const [l, [s, n]] of by) if (l !== lab[i]) b = Math.min(b, s / n);
    tot += (b - a) / Math.max(a, b);
  }
  return tot / S.length;
};
const ari = (x, y) => {
  const n = x.length;
  const c2 = (m) => (m * (m - 1)) / 2;
  const t = new Map();
  const ra = new Map();
  const rb = new Map();
  for (let i = 0; i < n; i++) {
    const key = x[i] + "," + y[i];
    t.set(key, (t.get(key) ?? 0) + 1);
    ra.set(x[i], (ra.get(x[i]) ?? 0) + 1);
    rb.set(y[i], (rb.get(y[i]) ?? 0) + 1);
  }
  const sij = [...t.values()].reduce((s, m) => s + c2(m), 0);
  const sa = [...ra.values()].reduce((s, m) => s + c2(m), 0);
  const sb = [...rb.values()].reduce((s, m) => s + c2(m), 0);
  const exp = (sa * sb) / c2(n);
  return (sij - exp) / ((sa + sb) / 2 - exp);
};

console.log(`library: ${libName}; papers ${works.length}; vectors read ${rows.length} in ${readMs} ms`);
console.log(`views without discourse match: ${unmatched}; papers with all three representations: ${common.length}`);
const avg = (m) => [...m.values()].reduce((a, b) => a + b, 0) / m.size;
console.log(
  `chunks per paper: all ${avg(counts.all).toFixed(1)}, core ${avg(counts.core).toFixed(1)}, firstPage ${avg(counts.firstPage).toFixed(1)}`,
);

const S = {};
for (const kind of ["all", "core", "firstPage"]) {
  const raw = sims(matrix(kind, false));
  S[kind] = sims(matrix(kind, true));
  console.log(`${kind}: mean pairwise cosine raw ${meanOffDiag(raw).toFixed(3)}, centered ${meanOffDiag(S[kind]).toFixed(3)}`);
}
console.log(
  `top-10 neighbour overlap: all~core ${overlap(S.all, S.core, 10).toFixed(2)}, all~firstPage ${overlap(S.all, S.firstPage, 10).toFixed(2)}, core~firstPage ${overlap(S.core, S.firstPage, 10).toFixed(2)}`,
);

const M = { all: matrix("all", true), core: matrix("core", true), firstPage: matrix("firstPage", true) };
for (const kind of ["all", "core", "firstPage"]) {
  const line = [];
  for (const k of [6, 8, 10, 12, 15, 20]) {
    const runs = [1, 2, 3, 4, 5].map((s) => kmeans(M[kind], k, s * 7919));
    const sil = silhouette(S[kind], runs[0]);
    let a = 0;
    let n = 0;
    for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) (a += ari(runs[i], runs[j])), n++;
    line.push(`k=${k} sil ${sil.toFixed(3)} ARI ${(a / n).toFixed(2)}`);
  }
  console.log(`${kind}: ${line.join(" | ")}`);
}

const kShow = Number(process.env.K ?? 12);
const lab = kmeans(M.all, kShow, 7919);
const groups = new Map();
lab.forEach((l, i) => groups.set(l, [...(groups.get(l) ?? []), i]));
console.log(`\n--- k-means k=${kShow} on centered mean of all chunks: sizes ${[...groups.values()].map((g) => g.length).sort((a, b) => b - a).join(",")}`);
for (const [l, members] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n[${l}] ${members.length} papers`);
  for (const i of members.slice(0, 6)) console.log(`  - ${title.get(common[i].id)}`);
}
