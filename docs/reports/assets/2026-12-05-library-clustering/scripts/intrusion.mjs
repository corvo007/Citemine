// Read-only. Intrusion test (Chang et al. 2009, "Reading Tea Leaves") for two cuts of one Ward tree on a topic
// scope, representation C: leaves of at most CAP papers, and the upper level of at most UPPER groups (never
// splitting a node of CAP papers or fewer, so every upper group is a union of leaves). Each item shows five
// random members of one group and one intruder: a paper from the nearest other group (by centre similarity),
// drawn from the half of that group closest to its own centre. Items of both kinds are shuffled together.
// Usage: node intrusion.mjs <repo> <dir> <cap> <upper> <outdir> <batches> <topic> [<topic> ...]
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const [repo, dir, capArg, upperArg, outDir, batchArg, ...topics] = process.argv.slice(2);
const CAP = Number(capArg);
const UPPER = Number(upperArg);
const BATCHES = Number(batchArg);
const require = createRequire(repo + "/package.json");
const Database = require("better-sqlite3");
const D = 4096;
const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
const load = (kind) => new Float32Array(readFileSync(`${dir}/${kind}.f32`).buffer.slice(0));
const raw = { core: load("core"), abs: load("abs") };
const nz = (buf, p) => buf[p * D] !== 0 || buf[p * D + 1] !== 0 || buf[p * D + 2] !== 0;
const sql = new Database(repo + "/data/app.db", { readonly: true, fileMustExist: true });
let seed = 20261208;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const shuffle = (a) => a.map((x) => [rand(), x]).sort((p, q) => p[0] - q[0]).map(([, x]) => x);

const unit = (v, o, d) => {
  let n = 0;
  for (let i = 0; i < d; i++) n += v[o + i] * v[o + i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < d; i++) v[o + i] /= n;
};
const items = [];
for (const topic of topics) {
  const sel = [...index.keys()].filter((p) => index[p].topic === topic && nz(raw.core, p) && nz(raw.abs, p));
  const N = sel.length;
  const centre = (X) => {
    const mu = new Float64Array(D);
    for (let r = 0; r < N; r++) for (let i = 0; i < D; i++) mu[i] += X[r * D + i] / N;
    for (let r = 0; r < N; r++) {
      for (let i = 0; i < D; i++) X[r * D + i] -= mu[i];
      unit(X, r * D, D);
    }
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
  const X = new Float64Array(N * D);
  for (let i = 0; i < N * D; i++) X[i] = XA[i] + XB[i];
  for (let r = 0; r < N; r++) unit(X, r * D, D);
  centre(X);
  const dot = (a, b) => {
    let s = 0;
    for (let i = 0; i < D; i++) s += X[a * D + i] * X[b * D + i];
    return s;
  };
  // Ward (nearest-neighbour chain) into a tree.
  const Dm = new Float64Array(N * N);
  for (let a = 0; a < N; a++) for (let b = a; b < N; b++) Dm[a * N + b] = Dm[b * N + a] = 2 - 2 * dot(a, b);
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
        Dm[x * N + m] = Dm[m * N + x] = v;
      }
      size[x] += size[y];
      active[y] = 0;
      remaining--;
    } else chain.push(best);
  }
  merges.sort((p, q) => p[2] - q[2] || p[3] - q[3]);
  const left = new Int32Array(2 * N - 1).fill(-1);
  const right = new Int32Array(2 * N - 1).fill(-1);
  const nsize = new Int32Array(2 * N - 1).fill(1);
  const height = new Float64Array(2 * N - 1);
  const uf = new Int32Array(N).map((_, i) => i);
  const find = (x) => (uf[x] === x ? x : (uf[x] = find(uf[x])));
  const nodeOf = new Int32Array(N).map((_, i) => i);
  merges.forEach(([x, y, h], k) => {
    const rx = find(x);
    const ry = find(y);
    const id = N + k;
    left[id] = nodeOf[rx];
    right[id] = nodeOf[ry];
    nsize[id] = nsize[left[id]] + nsize[right[id]];
    height[id] = h;
    uf[ry] = rx;
    nodeOf[rx] = id;
  });
  const root = 2 * N - 2;
  const members = (v) => {
    const out = [];
    const st = [v];
    while (st.length > 0) {
      const u = st.pop();
      if (u < N) out.push(u);
      else st.push(left[u], right[u]);
    }
    return out.sort((a, b) => a - b);
  };
  const leaves = [];
  {
    const st = [root];
    while (st.length > 0) {
      const v = st.pop();
      if (v >= N && nsize[v] > CAP) st.push(left[v], right[v]);
      else leaves.push(v);
    }
  }
  let upper = [root];
  while (upper.length < UPPER) {
    let bi = -1;
    for (let i = 0; i < upper.length; i++) {
      const v = upper[i];
      if (v >= N && nsize[v] > CAP && (bi < 0 || height[v] > height[upper[bi]])) bi = i;
    }
    if (bi < 0) break;
    const v = upper[bi];
    upper.splice(bi, 1, left[v], right[v]);
  }
  const level = (nodes) =>
    nodes.map((v) => {
      const m = members(v);
      const c = new Float64Array(D);
      for (const i of m) for (let d = 0; d < D; d++) c[d] += X[i * D + d];
      unit(c, 0, D);
      const byOwn = m
        .map((i) => {
          let s = 0;
          for (let d = 0; d < D; d++) s += X[i * D + d] * c[d];
          return [s, i];
        })
        .sort((a, b) => b[0] - a[0])
        .map(([, i]) => i);
      return { members: m, centre: c, core: byOwn.slice(0, Math.max(1, Math.ceil(byOwn.length / 2))) };
    });
  const L = level(leaves);
  const U = level(upper);
  const leafSizes = L.map((g) => g.members.length).sort((a, b) => b - a);
  const upperSizes = U.map((g) => g.members.length).sort((a, b) => b - a);
  // Nesting check: every leaf lies inside one upper group.
  const upperOf = new Int32Array(N);
  U.forEach((g, gi) => g.members.forEach((i) => (upperOf[i] = gi)));
  const nested = L.every((g) => new Set(g.members.map((i) => upperOf[i])).size === 1);
  console.log(`${topic}: ${N} papers; leaves ${L.length} (sizes ${leafSizes.join(",")}); upper ${U.length} (sizes ${upperSizes.join(",")}); nested ${nested}`);

  const workIds = sel.map((p) => index[p].w);
  const works = new Map(
    sql
      .prepare(`SELECT id, title, year, abstract FROM works WHERE id IN (${workIds.map(() => "?").join(",")})`)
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
  const describe = (i) => {
    const w = works.get(workIds[i]);
    const a =
      w?.abstract != null && w.abstract.trim().length > 100 ? w.abstract : (absPassages.get(workIds[i]) ?? []).join(" ");
    return { title: `${(w?.title ?? "?").replace(/\s+/g, " ").trim()} (${w?.year ?? "?"})`, abstract: a.replace(/\s+/g, " ").trim().slice(0, 400) };
  };
  for (const [kind, G] of [
    ["leaf", L],
    ["upper", U],
  ]) {
    G.forEach((g, gi) => {
      if (g.members.length < 5) return;
      let nearest = -1;
      let ns = -Infinity;
      G.forEach((h, hi) => {
        if (hi === gi) return;
        let s = 0;
        for (let d = 0; d < D; d++) s += g.centre[d] * h.centre[d];
        if (s > ns) (ns = s), (nearest = hi);
      });
      if (nearest < 0) return;
      const five = shuffle(g.members).slice(0, 5);
      const intruder = G[nearest].core[Math.floor(rand() * G[nearest].core.length)];
      const order = shuffle([...five.map((i) => [i, false]), [intruder, true]]);
      items.push({
        topic,
        kind,
        group: `${kind}${gi + 1}`,
        size: g.members.length,
        papers: order.map(([i]) => describe(i)),
        answer: order.findIndex(([, isIntruder]) => isIntruder) + 1,
      });
    });
  }
}

mkdirSync(outDir, { recursive: true });
const ordered = shuffle(items);
const perBatch = Math.ceil(ordered.length / BATCHES);
const key = [];
for (let b = 0; b < BATCHES; b++) {
  const part = ordered.slice(b * perBatch, (b + 1) * perBatch);
  const lines = [`# Batch ${b + 1}: ${part.length} items`, ""];
  part.forEach((it, n) => {
    const id = `I${b + 1}-${String(n + 1).padStart(2, "0")}`;
    lines.push(`## ${id}`, "");
    it.papers.forEach((p, k) => lines.push(`${k + 1}. **${p.title}**`, `   ${p.abstract}`, ""));
    key.push({ id, topic: it.topic, kind: it.kind, group: it.group, size: it.size, answer: it.answer });
  });
  writeFileSync(`${outDir}/batch-${b + 1}.md`, lines.join("\n"));
}
writeFileSync(`${outDir}/key.json`, JSON.stringify(key, null, 1));
const count = (k) => items.filter((it) => it.kind === k).length;
console.log(`items: leaf ${count("leaf")}, upper ${count("upper")}; ${BATCHES} batches of up to ${perBatch}`);
