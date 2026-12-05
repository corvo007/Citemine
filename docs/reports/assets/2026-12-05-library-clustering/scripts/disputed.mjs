// Read-only: recompute groupings A and B (as sidebyside.mjs), list the papers the two disagree on, and write
// blind judging batches: each paper with its abstract and its two candidate groups (each shown as the 8 papers
// nearest the group mean, the paper itself left out), in random order and unlabelled. The key is written apart.
// Usage: node disputed.mjs <repo> "<library>" <k> <outdir> <batches>
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
const [repo, libName, kArg, outDir, batchArg] = process.argv.slice(2);
const K = Number(kArg);
const BATCHES = Number(batchArg);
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
    .prepare(`SELECT id, title, year, journal, abstract FROM works WHERE id IN (${workIds.map(() => "?").join(",")})`)
    .all(...workIds)
    .map((r) => [r.id, r]),
);
const title = (w) => `${(works.get(w)?.title ?? "?").replace(/\s+/g, " ").trim()} (${works.get(w)?.year ?? "?"})`;
const abstractOf = (w) => {
  const stored = works.get(w)?.abstract;
  if (stored != null && stored.trim().length > 100) return stored.replace(/\s+/g, " ").trim();
  const parts = views
    .filter((v) => v.w === w && v.a === 1)
    .map((v) => v.c.replace(/^[\s\S]*?(?:>\s*|:\s*)(?:Abstract|ABSTRACT|摘要)\s*[:：]?\s*/u, ""));
  return parts.join(" ").replace(/\s+/g, " ").trim();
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
const gA = new Map(GA.flatMap((g, a) => g.map((i) => [i, a])));
const gB = new Map(GB.flatMap((g, b) => g.map((i) => [i, b])));
const overlap = GA.map((ga) => GB.map((gb) => gb.filter((i) => ga.includes(i)).length));
const pairOf = new Map();
const usedB = new Set();
const cells = overlap.flatMap((row, a) => row.map((n, b) => [n, a, b])).sort((x, y) => y[0] - x[0]);
for (const [n, a, b] of cells) if (n > 0 && !pairOf.has(a) && !usedB.has(b)) (pairOf.set(a, b), usedB.add(b));

// Disputed: the paper's B group is not the B group paired with its A group.
const disputed = [...Array(N).keys()].filter((i) => pairOf.get(gA.get(i)) !== gB.get(i));
const core = (G, g, self) =>
  G[g]
    .filter((i) => i !== self)
    .slice(0, 8)
    .map((i) => `  - ${title(papers[i])}`)
    .join("\n");

let seed = 20261205;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const order = disputed.map((i) => [rand(), i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
const key = [];
mkdirSync(outDir, { recursive: true });
const perBatch = Math.ceil(order.length / BATCHES);
for (let b = 0; b < BATCHES; b++) {
  const items = order.slice(b * perBatch, (b + 1) * perBatch);
  const lines = [`# Batch ${b + 1}: ${items.length} papers`, ""];
  items.forEach((i, n) => {
    const id = `P${b + 1}-${String(n + 1).padStart(2, "0")}`;
    const aFirst = rand() < 0.5;
    const candA = { label: aFirst ? "X" : "Y", text: core(GA, gA.get(i), i) };
    const candB = { label: aFirst ? "Y" : "X", text: core(GB, gB.get(i), i) };
    const [first, second] = aFirst ? [candA, candB] : [candB, candA];
    const w = works.get(papers[i]);
    lines.push(
      `## ${id}`,
      "",
      `**Paper:** ${title(papers[i])}${w?.journal ? `, ${w.journal}` : ""}`,
      "",
      `**Abstract:** ${abstractOf(papers[i]).slice(0, 3000)}`,
      "",
      `**Group ${first.label}** (papers nearest its centre):`,
      first.text,
      "",
      `**Group ${second.label}** (papers nearest its centre):`,
      second.text,
      "",
    );
    key.push({ id, workId: papers[i], title: title(papers[i]), A: `A${gA.get(i) + 1}`, B: `B${gB.get(i) + 1}`, aIs: candA.label });
  });
  writeFileSync(`${outDir}/batch-${b + 1}.md`, lines.join("\n"));
}
writeFileSync(`${outDir}/key.json`, JSON.stringify(key, null, 1));
console.log(`${N} papers; disputed ${disputed.length}; ${BATCHES} batches of up to ${perBatch}`);
const short = disputed.filter((i) => abstractOf(papers[i]).length < 300).length;
console.log(`disputed papers with an abstract under 300 characters: ${short}`);
