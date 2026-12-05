// Read-only: on the whole corpus, do papers span groups, and does a paper's second group carry meaning?
// Uses representation A (core passages) at a given Ward cut. For every paper: margin (leave-one-out own centre
// minus best other centre) and passage shares (each core passage to its nearest centre). Papers in two topics
// (tagged by DR libraries of two different questions) are the natural test: their secondary group should land in
// the other topic. Also lists the lowest-similarity papers as outlier candidates.
// Usage: node span.mjs <repo> <dir> <k>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const [repo, dir, kArg] = process.argv.slice(2);
const K = Number(kArg);
const require = createRequire(repo + "/package.json");
const lancedb = require("@lancedb/lancedb");
const Database = require("better-sqlite3");
const D = 4096;
const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
const core = new Float32Array(readFileSync(`${dir}/core.f32`).buffer.slice(0));
const P = index.length;
const has = (p) => core[p * D] !== 0 || core[p * D + 1] !== 0;
const rows = [...Array(P).keys()].filter(has);
const N = rows.length;
const unit = (v, o, d) => {
  let n = 0;
  for (let i = 0; i < d; i++) n += v[o + i] * v[o + i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < d; i++) v[o + i] /= n;
};
const X = new Float32Array(N * D);
rows.forEach((p, r) => X.set(core.subarray(p * D, p * D + D), r * D));
const mu = new Float64Array(D);
for (let r = 0; r < N; r++) for (let i = 0; i < D; i++) mu[i] += X[r * D + i] / N;
for (let r = 0; r < N; r++) {
  for (let i = 0; i < D; i++) X[r * D + i] -= mu[i];
  unit(X, r * D, D);
}
const dotRR = (a, b) => {
  let s = 0;
  for (let i = 0; i < D; i++) s += X[a * D + i] * X[b * D + i];
  return s;
};
const t0 = Date.now();
const Dm = new Float64Array(N * N);
for (let a = 0; a < N; a++)
  for (let b = a; b < N; b++) {
    const v = 2 - 2 * dotRR(a, b);
    Dm[a * N + b] = v;
    Dm[b * N + a] = v;
  }
const size = new Float64Array(N).fill(1);
const active = new Uint8Array(N).fill(1);
const merges = [];
const chain = [];
let remaining = N;
while (remaining > 1) {
  if (chain.length === 0) {
    let s = 0;
    while (!active[s]) s++;
    chain.push(s);
  }
  const a = chain[chain.length - 1];
  const prev = chain.length > 1 ? chain[chain.length - 2] : -1;
  let best = -1;
  let bd = Infinity;
  for (let j = 0; j < N; j++) {
    if (!active[j] || j === a) continue;
    const dj = Dm[a * N + j];
    if (dj < bd || (dj === bd && j === prev)) (bd = dj), (best = j);
  }
  if (best === prev) {
    chain.pop();
    chain.pop();
    const [x, y] = a < prev ? [a, prev] : [prev, a];
    merges.push([x, y, bd, merges.length]);
    for (let m = 0; m < N; m++) {
      if (!active[m] || m === x || m === y) continue;
      const v = ((size[x] + size[m]) * Dm[x * N + m] + (size[y] + size[m]) * Dm[y * N + m] - size[m] * bd) / (size[x] + size[y] + size[m]);
      Dm[x * N + m] = v;
      Dm[m * N + x] = v;
    }
    size[x] += size[y];
    active[y] = 0;
    remaining--;
  } else chain.push(best);
}
merges.sort((p, q) => p[2] - q[2] || p[3] - q[3]);
const parent = new Int32Array(N).map((_, i) => i);
const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
for (let i = 0; i < N - K; i++) parent[find(merges[i][1])] = find(merges[i][0]);
const ids = new Map();
const groupOf = Array.from({ length: N }, (_, i) => {
  const r = find(i);
  if (!ids.has(r)) ids.set(r, ids.size);
  return ids.get(r);
});
console.log(`${N} papers, Ward k=${K} in ${Date.now() - t0} ms`);
const sums = Array.from({ length: K }, () => new Float64Array(D));
const sizes = new Array(K).fill(0);
for (let r = 0; r < N; r++) {
  sizes[groupOf[r]]++;
  for (let i = 0; i < D; i++) sums[groupOf[r]][i] += X[r * D + i];
}
const centres = sums.map((s) => {
  const c = Float64Array.from(s);
  unit(c, 0, D);
  return c;
});
const simTo = (v, o, c) => {
  let s = 0;
  for (let i = 0; i < D; i++) s += v[o + i] * c[i];
  return s;
};
const own = new Float64Array(N);
const second = new Int32Array(N);
const margin = new Float64Array(N);
for (let r = 0; r < N; r++) {
  const g = groupOf[r];
  const loo = Float64Array.from(sums[g]);
  for (let i = 0; i < D; i++) loo[i] -= X[r * D + i];
  unit(loo, 0, D);
  own[r] = sizes[g] > 1 ? simTo(X, r * D, loo) : 0;
  let bs = -Infinity;
  for (let j = 0; j < K; j++) {
    if (j === g) continue;
    const s = simTo(X, r * D, centres[j]);
    if (s > bs) (bs = s), (second[r] = j);
  }
  margin[r] = own[r] - bs;
}
const q = (v, p) => [...v].sort((a, b) => a - b)[Math.floor(p * (v.length - 1))];
console.log(`group sizes: ${[...sizes].sort((a, b) => b - a).join(",")}`);
console.log(`margin p10 ${q(margin, 0.1).toFixed(3)} p25 ${q(margin, 0.25).toFixed(3)} median ${q(margin, 0.5).toFixed(3)}; negative ${[...margin].filter((m) => m < 0).length}`);

// Passage shares.
const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
const coreViews = new Set(
  sql
    .prepare(`SELECT id FROM retrieval_views WHERE view_type = 'lexical_text' AND (discourse_mask & 54) != 0`)
    .all()
    .map((r) => r.id),
);
const rowOf = new Map(rows.map((p, r) => [index[p].w, r]));
const counts = Array.from({ length: N }, () => new Int32Array(K));
const db = await lancedb.connect(repo + "/data/lancedb");
const table = await db.openTable("embeddings");
const t1 = Date.now();
const v = new Float64Array(D);
for await (const batch of table.query().where("viewType = 'lexical_text'").select(["id", "workId", "vector"])) {
  const idCol = batch.getChild("id");
  const wCol = batch.getChild("workId");
  const data = batch.getChild("vector").data[0];
  const child = data.children[0];
  const flat = child.values;
  const base = (child.offset ?? 0) + (data.offset ?? 0) * D;
  for (let r = 0; r < batch.numRows; r++) {
    if (!coreViews.has(idCol.get(r))) continue;
    const row = rowOf.get(wCol.get(r));
    if (row == null) continue;
    const off = base + r * D;
    let n = 0;
    for (let i = 0; i < D; i++) n += flat[off + i] * flat[off + i];
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < D; i++) v[i] = flat[off + i] / n - mu[i];
    unit(v, 0, D);
    let b = 0;
    let bs = -Infinity;
    for (let j = 0; j < K; j++) {
      const s = simTo(v, 0, centres[j]);
      if (s > bs) (bs = s), (b = j);
    }
    counts[row][b]++;
  }
}
console.log(`passage assignment ${Date.now() - t1} ms`);
let two20 = 0;
let two30 = 0;
let agree = 0;
const secShare = new Float64Array(N);
const secGroup = new Int32Array(N).fill(-1);
for (let r = 0; r < N; r++) {
  const tot = counts[r].reduce((a, b) => a + b, 0);
  const order = [...counts[r]].map((c, j) => [c / tot, j]).sort((a, b) => b[0] - a[0]);
  const other = order.find(([, j]) => j !== groupOf[r]);
  secShare[r] = other[0];
  secGroup[r] = other[1];
  if (other[0] >= 0.2) {
    two20++;
    if (other[1] === second[r]) agree++;
  }
  if (other[0] >= 0.3) two30++;
}
console.log(`papers with another group >= 20% of core passages: ${two20} (${((100 * two20) / N).toFixed(0)}%); >= 30%: ${two30} (${((100 * two30) / N).toFixed(0)}%); passage second = centre second: ${agree}/${two20}`);

// Topic of each group: majority topic among topic-labelled members.
const topicOf = rows.map((p) => index[p].topic);
const groupTopic = Array.from({ length: K }, (_, g) => {
  const m = new Map();
  for (let r = 0; r < N; r++) if (groupOf[r] === g && topicOf[r] != null && topicOf[r] !== "mixed") m.set(topicOf[r], (m.get(topicOf[r]) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
});
// Papers tagged by libraries of two topics: is the secondary group in the other topic?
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
const libTopic = new Map(sql.prepare(`SELECT id, display_name n FROM libraries`).all().map((l) => [l.id, TOPICS.find(([, re]) => re.test(l.n))?.[0] ?? null]));
console.log("\npapers tagged by two topics:");
for (let r = 0; r < N; r++) {
  if (topicOf[r] !== "mixed") continue;
  const ts = [...new Set(index[rows[r]].libs.map((l) => libTopic.get(l)).filter((t) => t != null))];
  console.log(
    `  [${ts.join("+")}] own g${groupOf[r]}(${groupTopic[groupOf[r]]}) second-centre g${second[r]}(${groupTopic[second[r]]}) ` +
      `passage-second g${secGroup[r]}(${groupTopic[secGroup[r]]}) ${(100 * secShare[r]).toFixed(0)}% margin ${margin[r].toFixed(3)} | ${index[rows[r]].title.slice(0, 80)}`,
  );
}
// Secondary groups by topic relation: same topic as own group, or another topic.
let sameTopic = 0;
let otherTopic = 0;
for (let r = 0; r < N; r++) {
  if (secShare[r] < 0.3) continue;
  if (groupTopic[secGroup[r]] === groupTopic[groupOf[r]]) sameTopic++;
  else otherTopic++;
}
console.log(`\nsecondary groups (>= 30% passages): same top-level topic as own group ${sameTopic}, another topic ${otherTopic}`);
// Outlier candidates: lowest leave-one-out similarity to own centre.
const order = [...Array(N).keys()].sort((a, b) => own[a] - own[b]);
console.log(`\nown-centre similarity p1 ${q(own, 0.01).toFixed(3)} p5 ${q(own, 0.05).toFixed(3)} median ${q(own, 0.5).toFixed(3)}`);
console.log("lowest 25 papers by similarity to own group centre:");
for (const r of order.slice(0, 25))
  console.log(`  ${own[r].toFixed(3)} margin ${margin[r].toFixed(3)} g${groupOf[r]}(${groupTopic[groupOf[r]]}) [${topicOf[r]}] ${index[rows[r]].title.slice(0, 90)}`);
const btk = [...Array(N).keys()].filter((r) => /BTK|Ibrutinib|Acalabrutinib|Pirtobrutinib|ibrutinib/u.test(index[rows[r]].title));
console.log("\nBTK papers:");
for (const r of btk) console.log(`  ${own[r].toFixed(3)} margin ${margin[r].toFixed(3)} g${groupOf[r]}(${groupTopic[groupOf[r]]}) size ${sizes[groupOf[r]]} ${index[rows[r]].title.slice(0, 80)}`);
