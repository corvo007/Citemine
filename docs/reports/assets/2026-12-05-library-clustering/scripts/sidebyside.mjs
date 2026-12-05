// Read-only: two Ward groupings of one library side by side, for a human to judge.
//   A  mean of passages tagged GAP/OBJECTIVE/RESULT/INTERPRETATION
//   B  mean of the paper's own "Abstract" passages (stands in for title + abstract)
// Same papers in both (those with both kinds of passage). Groups of B are paired with groups of A by overlap.
// Usage: node sidebyside.mjs <repo> "<library>" <k> <out.md>
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const [repo, libName, kArg, out] = process.argv.slice(2);
const K = Number(kArg);
const SHOW = 8;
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
const titles = new Map(
  sql
    .prepare(`SELECT id, title, year FROM works WHERE id IN (${workIds.map(() => "?").join(",")})`)
    .all(...workIds)
    .map((r) => [r.id, `${(r.title ?? "?").replace(/\s+/g, " ").trim()} (${r.year ?? "?"})`]),
);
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
// Groups as member index lists, largest first; members ordered by closeness to the group mean.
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
const inA = new Map(GA.flatMap((g, a) => g.map((i) => [i, a])));
const overlap = GA.map((ga) => GB.map((gb) => gb.filter((i) => ga.includes(i)).length));
// Pair B groups with A groups greedily by largest overlap.
const pairOf = new Map();
const usedB = new Set();
const cells = overlap.flatMap((row, a) => row.map((n, b) => [n, a, b])).sort((x, y) => y[0] - x[0]);
for (const [n, a, b] of cells) if (n > 0 && !pairOf.has(a) && !usedB.has(b)) (pairOf.set(a, b), usedB.add(b));

const fmt = (g) => g.slice(0, SHOW).map((i) => `- ${titles.get(papers[i])}`).join("\n");
const lines = [
  `# ${libName}: two groupings side by side`,
  "",
  `${N} papers (those with both an embedded abstract passage and core passages), Ward, k = ${K}.`,
  "A: mean of passages tagged gap / objective / result / interpretation. B: mean of the paper's abstract passages.",
  `Each group lists its ${SHOW} papers closest to the group mean. B groups are paired with the A group they share most papers with.`,
  "",
];
GA.forEach((ga, a) => {
  const b = pairOf.get(a);
  lines.push(`## A${a + 1} (${ga.length} papers)`, "", fmt(ga), "");
  if (b == null) {
    lines.push("**No B group paired.**", "");
    return;
  }
  const shared = overlap[a][b];
  lines.push(
    `### B${b + 1} (${GB[b].length} papers; ${shared} shared with A${a + 1})`,
    "",
    fmt(GB[b]),
    "",
  );
});
GB.forEach((gb, b) => {
  if (usedB.has(b)) return;
  lines.push(`## B${b + 1}, unpaired (${gb.length} papers)`, "", fmt(gb), "");
});
lines.push("## Where each A group's papers went in B", "", "| A group | papers | B groups holding them |", "|---|---|---|");
GA.forEach((ga, a) => {
  const spread = overlap[a]
    .map((n, b) => [n, b])
    .filter(([n]) => n > 0)
    .sort((x, y) => y[0] - x[0])
    .map(([n, b]) => `B${b + 1}: ${n}`)
    .join(", ");
  lines.push(`| A${a + 1} | ${ga.length} | ${spread} |`);
});
writeFileSync(out, lines.join("\n") + "\n");
console.log(`wrote ${out}; ${N} papers; A sizes ${GA.map((g) => g.length).join(",")}; B sizes ${GB.map((g) => g.length).join(",")}`);
console.log(`paired ${pairOf.size}/${K}; shared per pair: ${[...pairOf].map(([a, b]) => `A${a + 1}-B${b + 1} ${overlap[a][b]}`).join(", ")}`);
void inA;
