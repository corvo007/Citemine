// Read-only probe: stability of k-means (best of 10 restarts) and Ward / average linkage on one library,
// across seeds and when 10% of the papers are left out. Usage: node stability.mjs <repo> "<library>" [k]
import { createRequire } from "node:module";
const [repo, libName, kArg] = process.argv.slice(2);
const K = Number(kArg ?? 12);
const require = createRequire(repo + "/package.json");
const lancedb = require("@lancedb/lancedb");
const Database = require("better-sqlite3");

const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
const works = sql
  .prepare(
    `SELECT w.id, w.title FROM works w JOIN library_works lw ON lw.work_id = w.id
     JOIN libraries l ON l.id = lw.library_id WHERE l.display_name = ?`,
  )
  .all(libName);
const db = await lancedb.connect(repo + "/data/lancedb");
const table = await db.openTable("embeddings");
const ids = works.map((w) => `'${w.id.replaceAll("'", "''")}'`).join(",");
const rows = await table
  .query()
  .where(`workId IN (${ids}) AND viewType = 'lexical_text'`)
  .select(["workId", "vector"])
  .toArray();

const D = 4096;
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
const acc = new Map();
for (const r of rows) {
  const v = unit(Float64Array.from(r.vector.toArray ? r.vector.toArray() : r.vector));
  let a = acc.get(r.workId);
  if (a == null) acc.set(r.workId, (a = new Float64Array(D)));
  for (let i = 0; i < D; i++) a[i] += v[i];
}
const paperIds = [...acc.keys()];
const X = paperIds.map((id) => unit(Float64Array.from(acc.get(id))));
const mu = new Float64Array(D);
for (const v of X) for (let i = 0; i < D; i++) mu[i] += v[i] / X.length;
for (const v of X) {
  for (let i = 0; i < D; i++) v[i] -= mu[i];
  unit(v);
}
const N = X.length;
const S = X.map((a) => X.map((b) => dot(a, b)));

const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const kmeansOnce = (idx, k, rand) => {
  const C = [Float64Array.from(X[idx[Math.floor(rand() * idx.length)]])];
  while (C.length < k) {
    const d = idx.map((i) => Math.min(...C.map((c) => 1 - dot(X[i], c))) ** 2);
    let r = rand() * d.reduce((a, b) => a + b, 0);
    let p = 0;
    for (; p < d.length - 1 && (r -= d[p]) > 0; p++);
    C.push(Float64Array.from(X[idx[p]]));
  }
  let lab = new Array(idx.length).fill(-1);
  for (let it = 0; it < 100; it++) {
    const next = idx.map((i) => {
      let best = 0;
      let bs = -Infinity;
      C.forEach((c, j) => {
        const s = dot(X[i], c);
        if (s > bs) (bs = s), (best = j);
      });
      return best;
    });
    const same = next.every((l, i) => l === lab[i]);
    lab = next;
    if (same) break;
    for (let j = 0; j < k; j++) {
      const c = new Float64Array(D);
      idx.forEach((i, n) => {
        if (lab[n] === j) for (let d = 0; d < D; d++) c[d] += X[i][d];
      });
      C[j] = unit(c);
    }
  }
  const cost = idx.reduce((s, i, n) => s + (1 - dot(X[i], C[lab[n]])), 0);
  return { lab, cost };
};
const kmeans = (idx, k, seed, restarts) => {
  const rand = rng(seed);
  let best = null;
  for (let r = 0; r < restarts; r++) {
    const run = kmeansOnce(idx, k, rand);
    if (best == null || run.cost < best.cost) best = run;
  }
  return best.lab;
};

// Agglomerative clustering on cosine distance with Lance-Williams updates; "ward" uses squared Euclidean
// distance between unit vectors (= 2 - 2cos).
const agglomerative = (idx, k, method) => {
  const n = idx.length;
  const d = idx.map((i) => idx.map((j) => (method === "ward" ? 2 - 2 * S[i][j] : 1 - S[i][j])));
  const size = new Array(n).fill(1);
  const alive = new Array(n).fill(true);
  const member = idx.map((_, i) => i);
  let clusters = n;
  while (clusters > k) {
    let bi = -1;
    let bj = -1;
    let bd = Infinity;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      for (let j = i + 1; j < n; j++) if (alive[j] && d[i][j] < bd) (bd = d[i][j]), (bi = i), (bj = j);
    }
    for (let m = 0; m < n; m++) {
      if (!alive[m] || m === bi || m === bj) continue;
      const v =
        method === "ward"
          ? ((size[bi] + size[m]) * d[bi][m] + (size[bj] + size[m]) * d[bj][m] - size[m] * d[bi][bj]) /
            (size[bi] + size[bj] + size[m])
          : (size[bi] * d[bi][m] + size[bj] * d[bj][m]) / (size[bi] + size[bj]);
      d[bi][m] = d[m][bi] = v;
    }
    size[bi] += size[bj];
    alive[bj] = false;
    for (let m = 0; m < n; m++) if (member[m] === bj) member[m] = bi;
    clusters--;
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
  const exp = (sa * sb) / c2(x.length);
  return (sij - exp) / ((sa + sb) / 2 - exp);
};
const sizes = (lab) => {
  const m = new Map();
  for (const l of lab) m.set(l, (m.get(l) ?? 0) + 1);
  return [...m.values()].sort((a, b) => b - a).join(",");
};

const all = [...Array(N).keys()];
const t0 = Date.now();
const km = [1, 2, 3, 4, 5].map((s) => kmeans(all, K, s * 104729, 10));
let a = 0;
let c = 0;
for (let i = 0; i < km.length; i++) for (let j = i + 1; j < km.length; j++) (a += ari(km[i], km[j])), c++;
console.log(`${libName}: ${N} papers, k=${K}`);
console.log(`k-means best of 10, five seeds: mean ARI ${(a / c).toFixed(2)}; sizes ${sizes(km[0])} (${Date.now() - t0} ms)`);

const t1 = Date.now();
const ward = agglomerative(all, K, "ward");
const average = agglomerative(all, K, "average");
console.log(`ward sizes ${sizes(ward)}; average sizes ${sizes(average)} (${Date.now() - t1} ms)`);
console.log(`agreement: ward~kmeans ${ari(ward, km[0]).toFixed(2)}, average~kmeans ${ari(average, km[0]).toFixed(2)}`);

// Leave 10% out five times; compare each method on the papers both runs share.
const sub = { kmeans: [], ward: [], average: [] };
for (let s = 1; s <= 5; s++) {
  const rand = rng(s * 31337);
  const keep = all.filter(() => rand() >= 0.1);
  const pos = new Map(keep.map((i, n) => [i, n]));
  const pick = (full, part) => [keep.map((i) => full[i]), keep.map((i) => part[pos.get(i)])];
  sub.kmeans.push(ari(...pick(km[0], kmeans(keep, K, s * 104729, 10))));
  sub.ward.push(ari(...pick(ward, agglomerative(keep, K, "ward"))));
  sub.average.push(ari(...pick(average, agglomerative(keep, K, "average"))));
}
const mean = (v) => (v.reduce((x, y) => x + y, 0) / v.length).toFixed(2);
console.log(`leave 10% out, ARI on shared papers: kmeans ${mean(sub.kmeans)}, ward ${mean(sub.ward)}, average ${mean(sub.average)}`);
