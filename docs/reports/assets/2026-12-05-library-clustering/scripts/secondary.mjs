// Read-only: how much do papers span groups under representation A (core passages, Ward k)?
//  1. margin = similarity to own group centre (leave-one-out) minus the best other centre
//  2. against the A-vs-B blind verdicts: are papers the judges moved to B low-margin, and is the A group
//     closest to the judge's chosen B group the paper's second-nearest A group
//  3. each core passage to its nearest group centre: how many papers have passages in two groups
// Usage: node secondary.mjs <repo> "<library>" <k> <judgeDir>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const [repo, libName, kArg, judgeDir] = process.argv.slice(2);
const K = Number(kArg);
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
const accA = new Map();
const hasB = new Set();
const corePassages = new Map();
for (const r of rows) {
  const m = meta.get(r.id);
  if (m == null) continue;
  if (m.a === 1) hasB.add(r.workId);
  if ((m.m & CORE) === 0) continue;
  const v = unit(Float64Array.from(r.vector.toArray ? r.vector.toArray() : r.vector));
  let a = accA.get(r.workId);
  if (a == null) accA.set(r.workId, (a = new Float64Array(D)));
  for (let i = 0; i < D; i++) a[i] += v[i];
  corePassages.set(r.workId, [...(corePassages.get(r.workId) ?? []), Float32Array.from(v)]);
}
// Same paper set and order as compare.mjs / disputed.mjs, so group numbers match key.json.
const papers = [...hasB].filter((w) => accA.has(w)).sort();
const N = papers.length;
const X = papers.map((w) => unit(Float64Array.from(accA.get(w))));
const mu = new Float64Array(D);
for (const v of X) for (let i = 0; i < D; i++) mu[i] += v[i] / N;
for (const v of X) {
  for (let i = 0; i < D; i++) v[i] -= mu[i];
  unit(v);
}
const S = X.map((a) => X.map((b) => dot(a, b)));
const ward = () => {
  const d = S.map((r) => r.map((s) => 2 - 2 * s));
  const size = new Array(N).fill(1);
  const alive = new Array(N).fill(true);
  const member = [...Array(N).keys()];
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
const byLabel = new Map();
ward().forEach((l, i) => byLabel.set(l, [...(byLabel.get(l) ?? []), i]));
const G = [...byLabel.values()].sort((a, b) => b.length - a.length);
const groupOf = new Array(N);
G.forEach((g, n) => g.forEach((i) => (groupOf[i] = n)));
const sum = (members) => {
  const c = new Float64Array(D);
  for (const i of members) for (let d = 0; d < D; d++) c[d] += X[i][d];
  return c;
};
const sums = G.map(sum);
const centres = sums.map((c) => unit(Float64Array.from(c)));
const sim = X.map((x, i) =>
  G.map((g, n) => {
    if (n !== groupOf[i]) return dot(x, centres[n]);
    const c = Float64Array.from(sums[n]);
    for (let d = 0; d < D; d++) c[d] -= x[d];
    return g.length > 1 ? dot(x, unit(c)) : 0;
  }),
);
const ranked = sim.map((s) => s.map((v, n) => [v, n]).sort((a, b) => b[0] - a[0]).map(([, n]) => n));
const margin = sim.map((s, i) => s[groupOf[i]] - Math.max(...s.filter((_, n) => n !== groupOf[i])));
const q = (v, p) => [...v].sort((a, b) => a - b)[Math.floor(p * (v.length - 1))];
console.log(`${libName}: ${N} papers, A, Ward k=${K}; sizes ${G.map((g) => g.length).join(",")}`);
console.log(
  `margin quantiles: p10 ${q(margin, 0.1).toFixed(3)}, p25 ${q(margin, 0.25).toFixed(3)}, median ${q(margin, 0.5).toFixed(3)}, p75 ${q(margin, 0.75).toFixed(3)}`,
);
console.log(`papers whose own group centre is not the nearest (margin < 0): ${margin.filter((m) => m < 0).length}`);
for (const delta of [0.02, 0.05, 0.1]) console.log(`  margin < ${delta}: ${margin.filter((m) => m < delta).length} papers`);

// 2. Blind verdicts from the A-vs-B round.
const key = JSON.parse(readFileSync(`${judgeDir}/key.json`, "utf8"));
const verdicts = Object.assign({}, ...[1, 2, 3, 4].map((b) => JSON.parse(readFileSync(`${judgeDir}/verdicts-${b}.json`, "utf8"))));
const idx = new Map(papers.map((w, i) => [w, i]));
let mismatch = 0;
for (const k of key) if (`A${groupOf[idx.get(k.workId)] + 1}` !== k.A) mismatch++;
console.log(`\nverdict check: ${mismatch} of ${key.length} disputed papers have a different A group than the judged run`);
// B groups' members from key are only the disputed ones, so rebuild B membership from the judged batches is not
// possible here; instead use the A group of each B group's majority among all disputed + agreed papers is unknown.
// Use what key gives: for a paper the judges moved to B, the other disputed papers in the same B group.
const bMembers = new Map();
for (const k of key) bMembers.set(k.B, [...(bMembers.get(k.B) ?? []), idx.get(k.workId)]);
const buckets = { "A high": [], "A med/low": [], "B high": [], "B med/low": [], tie: [] };
const rankOfTarget = [];
for (const k of key) {
  const [v, conf] = verdicts[k.id];
  const i = idx.get(k.workId);
  const pick = v === "X" || v === "Y" ? (v === k.aIs ? "A" : "B") : "tie";
  const bucket = pick === "tie" ? "tie" : `${pick} ${conf === "高" ? "high" : "med/low"}`;
  buckets[bucket].push(margin[i]);
  if (pick !== "B") continue;
  // The A group most of this B group's other disputed members sit in: where the judge wanted the paper.
  const votes = new Map();
  for (const j of bMembers.get(k.B)) if (j !== i) votes.set(groupOf[j], (votes.get(groupOf[j]) ?? 0) + 1);
  const target = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (target == null) continue;
  rankOfTarget.push(target === groupOf[i] ? 0 : ranked[i].indexOf(target) + 1);
}
const mean = (v) => (v.length === 0 ? NaN : v.reduce((a, b) => a + b, 0) / v.length);
for (const [b, v] of Object.entries(buckets)) console.log(`  margin, judges ${b}: n=${v.length}, median ${q(v, 0.5)?.toFixed(3)}, mean ${mean(v).toFixed(3)}`);
const hist = new Map();
for (const r of rankOfTarget) hist.set(r, (hist.get(r) ?? 0) + 1);
console.log(
  `  papers moved to B: rank of the judge's target A group among the paper's nearest centres ` +
    `(0 = own group): ${[...hist].sort((a, b) => a[0] - b[0]).map(([r, n]) => `${r}:${n}`).join(", ")}`,
);

// 3. Core passages to the nearest group centre.
let two20 = 0;
let two30 = 0;
let topShare = 0;
let majorityOwn = 0;
let secondMatches = 0;
let secondCount = 0;
papers.forEach((w, i) => {
  const counts = new Array(K).fill(0);
  for (const p of corePassages.get(w)) {
    const v = Float64Array.from(p);
    for (let d = 0; d < D; d++) v[d] -= mu[d];
    unit(v);
    let best = 0;
    let bs = -Infinity;
    centres.forEach((c, n) => {
      const s = dot(v, c);
      if (s > bs) (bs = s), (best = n);
    });
    counts[best]++;
  }
  const tot = counts.reduce((a, b) => a + b, 0);
  const order = counts.map((c, n) => [c / tot, n]).sort((a, b) => b[0] - a[0]);
  topShare += order[0][0];
  if (order[0][1] === groupOf[i]) majorityOwn++;
  if (order[1][0] >= 0.2) {
    two20++;
    const passageSecond = order[0][1] === groupOf[i] ? order[1][1] : order[0][1];
    secondCount++;
    if (passageSecond === ranked[i].find((n) => n !== groupOf[i])) secondMatches++;
  }
  if (order[1][0] >= 0.3) two30++;
});
console.log(`\ncore passages to nearest centre: mean share of the largest group ${(topShare / N).toFixed(2)}; ` +
  `largest is own group for ${majorityOwn}/${N}`);
console.log(`  papers with a second group >= 20% of passages: ${two20} (${Math.round((100 * two20) / N)}%); >= 30%: ${two30}`);
console.log(`  of those, the passage-level second group equals the paper's second-nearest centre: ${secondMatches}/${secondCount}`);
