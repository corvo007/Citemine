// Read-only: representations A (core) and C (core + abstract) on one topic scope from extract.mjs output,
// each centred on the scope, Ward at k. Writes a side-by-side file and blind judging batches for the papers the
// two groupings disagree on (key written apart), like compare.mjs.
// Usage: node compare-topic.mjs <repo> <dir> <topic> <k> <outdir> <batches>
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const [repo, dir, topic, kArg, outDir, batchArg] = process.argv.slice(2);
const K = Number(kArg);
const BATCHES = Number(batchArg);
const require = createRequire(repo + "/package.json");
const Database = require("better-sqlite3");
const D = 4096;
const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
const load = (kind) => new Float32Array(readFileSync(`${dir}/${kind}.f32`).buffer.slice(0));
const raw = { core: load("core"), abs: load("abs") };
const nz = (buf, p) => buf[p * D] !== 0 || buf[p * D + 1] !== 0 || buf[p * D + 2] !== 0;
const sel = [...index.keys()].filter((p) => index[p].topic === topic && nz(raw.core, p) && nz(raw.abs, p));
const N = sel.length;

const unit = (v, o, d) => {
  let n = 0;
  for (let i = 0; i < d; i++) n += v[o + i] * v[o + i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < d; i++) v[o + i] /= n;
};
const centre = (X) => {
  const mu = new Float64Array(D);
  for (let r = 0; r < N; r++) for (let i = 0; i < D; i++) mu[i] += X[r * D + i] / N;
  for (let r = 0; r < N; r++) {
    for (let i = 0; i < D; i++) X[r * D + i] -= mu[i];
    unit(X, r * D, D);
  }
  return X;
};
const XA = new Float64Array(N * D);
const XB = new Float64Array(N * D);
sel.forEach((p, r) => {
  for (let i = 0; i < D; i++) {
    XA[r * D + i] = raw.core[p * D + i];
    XB[r * D + i] = raw.abs[p * D + i];
  }
});
centre(XA);
centre(XB);
const XC = new Float64Array(N * D);
for (let i = 0; i < N * D; i++) XC[i] = XA[i] + XB[i];
for (let r = 0; r < N; r++) unit(XC, r * D, D);
centre(XC);
const X = { A: XA, C: XC };

const dot = (M, a, b) => {
  let s = 0;
  for (let i = 0; i < D; i++) s += M[a * D + i] * M[b * D + i];
  return s;
};
const ward = (M) => {
  const d = new Float64Array(N * N);
  for (let a = 0; a < N; a++)
    for (let b = a; b < N; b++) {
      const v = 2 - 2 * dot(M, a, b);
      d[a * N + b] = v;
      d[b * N + a] = v;
    }
  const size = new Float64Array(N).fill(1);
  const alive = new Uint8Array(N).fill(1);
  const member = [...Array(N).keys()];
  for (let c = N; c > K; c--) {
    let bi = -1;
    let bj = -1;
    let bd = Infinity;
    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      for (let j = i + 1; j < N; j++) if (alive[j] && d[i * N + j] < bd) (bd = d[i * N + j]), (bi = i), (bj = j);
    }
    for (let m = 0; m < N; m++) {
      if (!alive[m] || m === bi || m === bj) continue;
      const v = ((size[bi] + size[m]) * d[bi * N + m] + (size[bj] + size[m]) * d[bj * N + m] - size[m] * bd) / (size[bi] + size[bj] + size[m]);
      d[bi * N + m] = v;
      d[m * N + bi] = v;
    }
    size[bi] += size[bj];
    alive[bj] = 0;
    for (let m = 0; m < N; m++) if (member[m] === bj) member[m] = bi;
  }
  return member;
};
const groups = (name, lab) => {
  const M = X[name];
  const by = new Map();
  lab.forEach((l, i) => by.set(l, [...(by.get(l) ?? []), i]));
  return [...by.values()]
    .map((members) => {
      const c = new Float64Array(D);
      for (const i of members) for (let d = 0; d < D; d++) c[d] += M[i * D + d];
      unit(c, 0, D);
      return members
        .map((i) => {
          let s = 0;
          for (let d = 0; d < D; d++) s += M[i * D + d] * c[d];
          return [s, i];
        })
        .sort((a, b) => b[0] - a[0])
        .map(([, i]) => i);
    })
    .sort((a, b) => b.length - a.length);
};
const ari = (x, y) => {
  const c2 = (m) => (m * (m - 1)) / 2;
  const t = new Map();
  const ra = new Map();
  const rb = new Map();
  for (let i = 0; i < x.length; i++) {
    const k = x[i] + "," + y[i];
    t.set(k, (t.get(k) ?? 0) + 1);
    ra.set(x[i], (ra.get(x[i]) ?? 0) + 1);
    rb.set(y[i], (rb.get(y[i]) ?? 0) + 1);
  }
  const sij = [...t.values()].reduce((s, m) => s + c2(m), 0);
  const sa = [...ra.values()].reduce((s, m) => s + c2(m), 0);
  const sb = [...rb.values()].reduce((s, m) => s + c2(m), 0);
  const e = (sa * sb) / c2(x.length);
  return (sij - e) / ((sa + sb) / 2 - e);
};
const labA = ward(X.A);
const labC = ward(X.C);
console.log(`${topic}: ${N} papers, Ward k=${K}; ARI A~C ${ari(labA, labC).toFixed(2)}`);

const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
const workIds = sel.map((p) => index[p].w);
const works = new Map(
  sql
    .prepare(`SELECT id, title, year, journal, abstract FROM works WHERE id IN (${workIds.map(() => "?").join(",")})`)
    .all(...workIds)
    .map((r) => [r.id, r]),
);
const absPassages = new Map();
for (const r of sql
  .prepare(
    `SELECT work_id w, content c FROM retrieval_views WHERE view_type = 'lexical_text'
       AND work_id IN (${workIds.map(() => "?").join(",")})
       AND (content LIKE '%> Abstract:%' OR content LIKE '%: Abstract:%' OR content LIKE '%> ABSTRACT%'
            OR content LIKE '%: ABSTRACT%' OR content LIKE '%> 摘要%')
     ORDER BY work_id, page_num, id`,
  )
  .iterate(...workIds))
  absPassages.set(r.w, [...(absPassages.get(r.w) ?? []), r.c.replace(/^[\s\S]*?(?:>\s*|:\s*)(?:Abstract|ABSTRACT|摘要)\s*[:：]?\s*/u, "")]);
const title = (i) => {
  const w = works.get(workIds[i]);
  return `${(w?.title ?? "?").replace(/\s+/g, " ").trim()} (${w?.year ?? "?"})`;
};
const abstractOf = (i) => {
  const w = works.get(workIds[i]);
  if (w?.abstract != null && w.abstract.trim().length > 100) return w.abstract.replace(/\s+/g, " ").trim();
  return (absPassages.get(workIds[i]) ?? []).join(" ").replace(/\s+/g, " ").trim();
};

const left = "C";
const right = "A";
const GL = groups(left, labC);
const GR = groups(right, labA);
const gL = new Map(GL.flatMap((g, n) => g.map((i) => [i, n])));
const gR = new Map(GR.flatMap((g, n) => g.map((i) => [i, n])));
const overlap = GL.map((gl) => GR.map((gr) => gr.filter((i) => gl.includes(i)).length));
const pairOf = new Map();
const usedR = new Set();
for (const [n, a, b] of overlap.flatMap((row, a) => row.map((n, b) => [n, a, b])).sort((x, y) => y[0] - x[0]))
  if (n > 0 && !pairOf.has(a) && !usedR.has(b)) (pairOf.set(a, b), usedR.add(b));

mkdirSync(outDir, { recursive: true });
const fmt = (g, n = 8) => g.slice(0, n).map((i) => `- ${title(i)}`).join("\n");
const side = [`# ${topic}: ${left} vs ${right}, Ward k = ${K}, ${N} papers`, ""];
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

const disputed = [...Array(N).keys()].filter((i) => pairOf.get(gL.get(i)) !== gR.get(i));
const core = (G, g, self) =>
  G[g]
    .filter((i) => i !== self)
    .slice(0, 8)
    .map((i) => `  - ${title(i)}`)
    .join("\n");
let seed = 20261207;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const order = disputed.map((i) => [rand(), i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
const key = [];
const perBatch = Math.ceil(order.length / BATCHES);
for (let b = 0; b < BATCHES; b++) {
  const items = order.slice(b * perBatch, (b + 1) * perBatch);
  const lines = [`# Batch ${b + 1}: ${items.length} papers`, ""];
  items.forEach((i, n) => {
    const id = `S${b + 1}-${String(n + 1).padStart(2, "0")}`;
    const leftFirst = rand() < 0.5;
    const candL = { label: leftFirst ? "X" : "Y", text: core(GL, gL.get(i), i) };
    const candR = { label: leftFirst ? "Y" : "X", text: core(GR, gR.get(i), i) };
    const [first, second] = leftFirst ? [candL, candR] : [candR, candL];
    const w = works.get(workIds[i]);
    lines.push(
      `## ${id}`,
      "",
      `**Paper:** ${title(i)}${w?.journal ? `, ${w.journal}` : ""}`,
      "",
      `**Abstract:** ${abstractOf(i).slice(0, 3000)}`,
      "",
      `**Group ${first.label}** (papers nearest its centre):`,
      first.text,
      "",
      `**Group ${second.label}** (papers nearest its centre):`,
      second.text,
      "",
    );
    key.push({ id, workId: workIds[i], title: title(i), left, right, L: `${left}${gL.get(i) + 1}`, R: `${right}${gR.get(i) + 1}`, leftIs: candL.label });
  });
  writeFileSync(`${outDir}/batch-${b + 1}.md`, lines.join("\n"));
}
writeFileSync(`${outDir}/key.json`, JSON.stringify(key, null, 1));
console.log(
  `${left} sizes ${GL.map((g) => g.length).join(",")}; ${right} sizes ${GR.map((g) => g.length).join(",")}; disputed ${disputed.length}; ${BATCHES} batches of up to ${perBatch}`,
);
