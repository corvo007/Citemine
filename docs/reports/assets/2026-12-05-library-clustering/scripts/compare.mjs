// Read-only: paper representations, each L2-normalised, centred on the library mean and normalised again:
//   A  mean of passages tagged GAP/OBJECTIVE/RESULT/INTERPRETATION
//   B  mean of the paper's own "Abstract" passages
//   C  A and B (each already centred and normalised) summed, then centred and normalised
// Groups each with Ward at k, prints agreement and leave-10%-out stability, writes a side-by-side file for the two
// chosen representations and blind judging batches for the papers they disagree on (key written apart).
// Usage: node compare.mjs <repo> "<library>" <k> <left> <right> <outdir> <batches>
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
const [repo, libName, kArg, left, right, outDir, batchArg] = process.argv.slice(2);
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
const centre = (X) => {
  const mu = new Float64Array(D);
  for (const v of X) for (let i = 0; i < D; i++) mu[i] += v[i] / X.length;
  for (const v of X) {
    for (let i = 0; i < D; i++) v[i] -= mu[i];
    unit(v);
  }
  return X;
};
const X = {
  A: centre(papers.map((w) => unit(Float64Array.from(acc.A.get(w))))),
  B: centre(papers.map((w) => unit(Float64Array.from(acc.B.get(w))))),
};
X.C = centre(
  papers.map((_, i) => {
    const v = new Float64Array(D);
    for (let d = 0; d < D; d++) v[d] = X.A[i][d] + X.B[i][d];
    return unit(v);
  }),
);

const ward = (S, idx) => {
  const n = idx.length;
  const d = idx.map((i) => idx.map((j) => 2 - 2 * S[i][j]));
  const size = new Array(n).fill(1);
  const alive = new Array(n).fill(true);
  const member = idx.map((_, i) => i);
  for (let c = n; c > K; c--) {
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
const all = [...Array(N).keys()];
const S = {};
const lab = {};
for (const r of ["A", "B", "C"]) {
  S[r] = X[r].map((a) => X[r].map((b) => dot(a, b)));
  lab[r] = ward(S[r], all);
}
console.log(`${libName}: ${N} papers, Ward k=${K}`);
console.log(`ARI: A~B ${ari(lab.A, lab.B).toFixed(2)}, C~A ${ari(lab.C, lab.A).toFixed(2)}, C~B ${ari(lab.C, lab.B).toFixed(2)}`);
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
for (const r of ["A", "B", "C"]) {
  const v = [];
  for (let s = 1; s <= 5; s++) {
    const rand = rng(s * 31337);
    const keep = all.filter(() => rand() >= 0.1);
    v.push(ari(keep.map((i) => lab[r][i]), ward(S[r], keep)));
  }
  console.log(`${r}: leave 10% out ARI ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)}`);
}

const groups = (r) => {
  const by = new Map();
  lab[r].forEach((l, i) => by.set(l, [...(by.get(l) ?? []), i]));
  return [...by.values()]
    .map((members) => {
      const c = new Float64Array(D);
      for (const i of members) for (let d = 0; d < D; d++) c[d] += X[r][i][d];
      unit(c);
      return members.map((i) => [dot(X[r][i], c), i]).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
    })
    .sort((a, b) => b.length - a.length);
};
const GL = groups(left);
const GR = groups(right);
const gL = new Map(GL.flatMap((g, n) => g.map((i) => [i, n])));
const gR = new Map(GR.flatMap((g, n) => g.map((i) => [i, n])));
const overlap = GL.map((gl) => GR.map((gr) => gr.filter((i) => gl.includes(i)).length));
const pairOf = new Map();
const usedR = new Set();
const cells = overlap.flatMap((row, a) => row.map((n, b) => [n, a, b])).sort((x, y) => y[0] - x[0]);
for (const [n, a, b] of cells) if (n > 0 && !pairOf.has(a) && !usedR.has(b)) (pairOf.set(a, b), usedR.add(b));

mkdirSync(outDir, { recursive: true });
const fmt = (g, n = 8) => g.slice(0, n).map((i) => `- ${title(papers[i])}`).join("\n");
const side = [`# ${libName}: ${left} vs ${right}, Ward k = ${K}, ${N} papers`, ""];
GL.forEach((gl, a) => {
  side.push(`## ${left}${a + 1} (${gl.length})`, "", fmt(gl), "");
  const b = pairOf.get(a);
  if (b != null) side.push(`### ${right}${b + 1} (${GR[b].length}; ${overlap[a][b]} shared)`, "", fmt(GR[b]), "");
});
GR.forEach((gr, b) => {
  if (!usedR.has(b)) side.push(`## ${right}${b + 1}, unpaired (${gr.length})`, "", fmt(gr), "");
});
side.push("| group | papers | where they went |", "|---|---|---|");
GL.forEach((gl, a) => {
  const spread = overlap[a]
    .map((n, b) => [n, b])
    .filter(([n]) => n > 0)
    .sort((x, y) => y[0] - x[0])
    .map(([n, b]) => `${right}${b + 1}: ${n}`)
    .join(", ");
  side.push(`| ${left}${a + 1} | ${gl.length} | ${spread} |`);
});
writeFileSync(`${outDir}/side-by-side.md`, side.join("\n") + "\n");

const disputed = all.filter((i) => pairOf.get(gL.get(i)) !== gR.get(i));
const core = (G, g, self) =>
  G[g]
    .filter((i) => i !== self)
    .slice(0, 8)
    .map((i) => `  - ${title(papers[i])}`)
    .join("\n");
let seed = 20261206;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const order = disputed.map((i) => [rand(), i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
const key = [];
const perBatch = Math.ceil(order.length / BATCHES);
for (let b = 0; b < BATCHES; b++) {
  const items = order.slice(b * perBatch, (b + 1) * perBatch);
  const lines = [`# Batch ${b + 1}: ${items.length} papers`, ""];
  items.forEach((i, n) => {
    const id = `Q${b + 1}-${String(n + 1).padStart(2, "0")}`;
    const leftFirst = rand() < 0.5;
    const candL = { label: leftFirst ? "X" : "Y", text: core(GL, gL.get(i), i) };
    const candR = { label: leftFirst ? "Y" : "X", text: core(GR, gR.get(i), i) };
    const [first, second] = leftFirst ? [candL, candR] : [candR, candL];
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
    key.push({
      id,
      workId: papers[i],
      title: title(papers[i]),
      left,
      right,
      L: `${left}${gL.get(i) + 1}`,
      R: `${right}${gR.get(i) + 1}`,
      leftIs: candL.label,
    });
  });
  writeFileSync(`${outDir}/batch-${b + 1}.md`, lines.join("\n"));
}
writeFileSync(`${outDir}/key.json`, JSON.stringify(key, null, 1));
console.log(
  `${left} sizes ${GL.map((g) => g.length).join(",")}; ${right} sizes ${GR.map((g) => g.length).join(",")}; ` +
    `disputed ${disputed.length}; ${BATCHES} batches of up to ${perBatch}`,
);
