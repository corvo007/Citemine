// Read-only probe: cluster passages (not papers) of one library, then read each paper as a mix of passage
// groups. Shows whether passage groups follow topic or sentence function, and how mixed papers are.
// Usage: node chunks.mjs <repo> "<library>" [k]
import { createRequire } from "node:module";
const [repo, libName, kArg] = process.argv.slice(2);
const K = Number(kArg ?? 12);
const require = createRequire(repo + "/package.json");
const lancedb = require("@lancedb/lancedb");
const Database = require("better-sqlite3");

const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
const works = sql
  .prepare(
    `SELECT w.id FROM works w JOIN library_works lw ON lw.work_id = w.id
     JOIN libraries l ON l.id = lw.library_id WHERE l.display_name = ?`,
  )
  .all(libName);
const meta = new Map(
  sql
    .prepare(
      `SELECT rv.id, rv.discourse_mask m, substr(rv.content, 1, 110) c FROM retrieval_views rv
       JOIN library_works lw ON lw.work_id = rv.work_id JOIN libraries l ON l.id = lw.library_id
       WHERE l.display_name = ? AND rv.view_type = 'lexical_text'`,
    )
    .all(libName)
    .map((r) => [r.id, r]),
);
const db = await lancedb.connect(repo + "/data/lancedb");
const table = await db.openTable("embeddings");
const ids = works.map((w) => `'${w.id.replaceAll("'", "''")}'`).join(",");
const OTHER_BIT = 256;
const rows = (
  await table
    .query()
    .where(`workId IN (${ids}) AND viewType = 'lexical_text'`)
    .select(["id", "workId", "vector"])
    .toArray()
).filter((r) => process.env.SUBSTANTIVE == null || ((meta.get(r.id)?.m ?? 0) & ~OTHER_BIT) !== 0);

const D = 4096;
const N = rows.length;
const X = new Float32Array(N * D);
const mu = new Float64Array(D);
rows.forEach((r, n) => {
  const v = r.vector.toArray ? r.vector.toArray() : r.vector;
  let s = 0;
  for (let i = 0; i < D; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < D; i++) {
    X[n * D + i] = v[i] / s;
    mu[i] += v[i] / s / N;
  }
});
for (let n = 0; n < N; n++) {
  let s = 0;
  for (let i = 0; i < D; i++) s += (X[n * D + i] -= mu[i]) ** 2;
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < D; i++) X[n * D + i] /= s;
}
const dotRow = (n, c) => {
  let s = 0;
  const o = n * D;
  for (let i = 0; i < D; i++) s += X[o + i] * c[i];
  return s;
};

let seed = 4242;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const C = [];
const first = Math.floor(rand() * N);
C.push(X.slice(first * D, first * D + D));
const best = new Float64Array(N).fill(Infinity);
while (C.length < K) {
  const c = C[C.length - 1];
  let tot = 0;
  for (let n = 0; n < N; n++) {
    best[n] = Math.min(best[n], (1 - dotRow(n, c)) ** 2);
    tot += best[n];
  }
  let r = rand() * tot;
  let p = 0;
  for (; p < N - 1 && (r -= best[p]) > 0; p++);
  C.push(X.slice(p * D, p * D + D));
}
const lab = new Int32Array(N).fill(-1);
const t0 = Date.now();
for (let it = 0; it < 40; it++) {
  let moved = 0;
  for (let n = 0; n < N; n++) {
    let b = 0;
    let bs = -Infinity;
    for (let j = 0; j < K; j++) {
      const s = dotRow(n, C[j]);
      if (s > bs) (bs = s), (b = j);
    }
    if (lab[n] !== b) (moved++, (lab[n] = b));
  }
  for (let j = 0; j < K; j++) C[j] = new Float32Array(D);
  for (let n = 0; n < N; n++) for (let i = 0; i < D; i++) C[lab[n]][i] += X[n * D + i];
  for (const c of C) {
    let s = 0;
    for (let i = 0; i < D; i++) s += c[i] * c[i];
    s = Math.sqrt(s) || 1;
    for (let i = 0; i < D; i++) c[i] /= s;
  }
  if (moved < N * 0.002) break;
}
console.log(`${libName}: ${N} passages, k=${K}, ${Date.now() - t0} ms`);

const FN = ["BACKGROUND", "GAP", "OBJECTIVE", "METHOD", "RESULT", "INTERPRETATION", "LIMITATION", "FUTURE", "OTHER"];
for (let j = 0; j < K; j++) {
  const members = [];
  for (let n = 0; n < N; n++) if (lab[n] === j) members.push(n);
  const papers = new Set(members.map((n) => rows[n].workId));
  const fn = FN.map((name, b) => [name, members.filter((n) => ((meta.get(rows[n].id)?.m ?? 0) >> b) & 1).length]);
  const top = fn.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, c]) => `${f} ${Math.round((100 * c) / members.length)}%`);
  const near = members
    .map((n) => [dotRow(n, C[j]), n])
    .sort((a, b) => b[0] - a[0])
    .slice(0, 3)
    .map(([, n]) => (meta.get(rows[n].id)?.c ?? "").replace(/\s+/g, " "));
  console.log(`\n[${j}] ${members.length} passages from ${papers.size} papers; ${top.join(", ")}`);
  for (const t of near) console.log(`  · ${t}`);
}

const perPaper = new Map();
rows.forEach((r, n) => {
  const m = perPaper.get(r.workId) ?? new Array(K).fill(0);
  m[lab[n]]++;
  perPaper.set(r.workId, m);
});
let atLeast2 = 0;
let atLeast3 = 0;
let topShare = 0;
for (const m of perPaper.values()) {
  const tot = m.reduce((a, b) => a + b, 0);
  const shares = m.map((x) => x / tot).sort((a, b) => b - a);
  topShare += shares[0];
  if (shares.filter((s) => s >= 0.2).length >= 2) atLeast2++;
  if (shares.filter((s) => s >= 0.2).length >= 3) atLeast3++;
}
const P = perPaper.size;
console.log(
  `\npapers ${P}: mean share of a paper's largest passage group ${(topShare / P).toFixed(2)}; ` +
    `papers with >=2 groups at >=20%: ${atLeast2} (${Math.round((100 * atLeast2) / P)}%); >=3: ${atLeast3}`,
);
