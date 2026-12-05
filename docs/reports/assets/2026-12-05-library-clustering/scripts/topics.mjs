// Read-only, from extract.mjs output.
//  1. Per topic scope (papers of the DR libraries of one question, with core and abstract passages): each
//     representation centred on the scope, Ward k = 12; leave-10%-out stability and agreement between A and B.
//  2. Global tree (A core): top merge heights and topic purity from k = 6 to 30, Ward and average linkage.
//  3. Two levels: cut the global tree where topics separate, re-centre each top group on itself and sub-cluster;
//     compare with clustering each topic scope on its own.
// Usage: node topics.mjs <dir>
import { readFileSync } from "node:fs";
const [dir] = process.argv.slice(2);
const D = 4096;
const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
const load = (kind) => new Float32Array(readFileSync(`${dir}/${kind}.f32`).buffer.slice(0));
const raw = { core: load("core"), abs: load("abs"), all: load("all") };
const P = index.length;
const nz = (buf, p) => buf[p * D] !== 0 || buf[p * D + 1] !== 0 || buf[p * D + 2] !== 0;
const rows = [...Array(P).keys()].filter((p) => nz(raw.core, p) && nz(raw.abs, p));
const unitRow = (v, o, d) => {
  let n = 0;
  for (let i = 0; i < d; i++) n += v[o + i] * v[o + i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < d; i++) v[o + i] /= n;
};
const build = (parts, sel) => {
  const n = sel.length;
  const X = new Float32Array(n * D);
  sel.forEach((p, r) => {
    for (const part of parts) {
      const t = new Float64Array(D);
      for (let i = 0; i < D; i++) t[i] = raw[part][p * D + i];
      unitRow(t, 0, D);
      for (let i = 0; i < D; i++) X[r * D + i] += t[i];
    }
    unitRow(X, r * D, D);
  });
  return centre(X, n);
};
const centre = (X, n) => {
  const mu = new Float64Array(D);
  for (let r = 0; r < n; r++) for (let i = 0; i < D; i++) mu[i] += X[r * D + i] / n;
  for (let r = 0; r < n; r++) {
    for (let i = 0; i < D; i++) X[r * D + i] -= mu[i];
    unitRow(X, r * D, D);
  }
  return X;
};
const gram = (X, n) => {
  const S = new Float64Array(n * n);
  for (let a = 0; a < n; a++)
    for (let b = a; b < n; b++) {
      let s = 0;
      const oa = a * D;
      const ob = b * D;
      for (let i = 0; i < D; i++) s += X[oa + i] * X[ob + i];
      S[a * n + b] = s;
      S[b * n + a] = s;
    }
  return S;
};
const sub = (S, n, idx) => {
  const m = idx.length;
  const T = new Float64Array(m * m);
  for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) T[a * m + b] = S[idx[a] * n + idx[b]];
  return T;
};
// Nearest-neighbour chain; method "ward" on 2 - 2cos, "average" on 1 - cos.
const tree = (S, n, method = "ward") => {
  const Dm = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) Dm[i] = method === "ward" ? 2 - 2 * S[i] : 1 - S[i];
  const size = new Float64Array(n).fill(1);
  const active = new Uint8Array(n).fill(1);
  const merges = [];
  const chain = [];
  let remaining = n;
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
    for (let j = 0; j < n; j++) {
      if (!active[j] || j === a) continue;
      const dj = Dm[a * n + j];
      if (dj < bd || (dj === bd && j === prev)) (bd = dj), (best = j);
    }
    if (best === prev) {
      chain.pop();
      chain.pop();
      const [x, y] = a < prev ? [a, prev] : [prev, a];
      merges.push([x, y, bd, merges.length]);
      for (let m = 0; m < n; m++) {
        if (!active[m] || m === x || m === y) continue;
        const v =
          method === "ward"
            ? ((size[x] + size[m]) * Dm[x * n + m] + (size[y] + size[m]) * Dm[y * n + m] - size[m] * bd) / (size[x] + size[y] + size[m])
            : (size[x] * Dm[x * n + m] + size[y] * Dm[y * n + m]) / (size[x] + size[y]);
        Dm[x * n + m] = v;
        Dm[m * n + x] = v;
      }
      size[x] += size[y];
      active[y] = 0;
      remaining--;
    } else chain.push(best);
  }
  return merges.sort((p, q) => p[2] - q[2] || p[3] - q[3]);
};
const cut = (merges, n, k) => {
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (let i = 0; i < n - k; i++) parent[find(merges[i][1])] = find(merges[i][0]);
  const ids = new Map();
  return Array.from({ length: n }, (_, i) => {
    const r = find(i);
    if (!ids.has(r)) ids.set(r, ids.size);
    return ids.get(r);
  });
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
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const stability = (S, n, k) => {
  const full = cut(tree(S, n), n, k);
  const v = [];
  for (let s = 1; s <= 5; s++) {
    const rand = rng(s * 31337);
    const keep = [...Array(n).keys()].filter(() => rand() >= 0.1);
    const part = cut(tree(sub(S, n, keep), keep.length), keep.length, k);
    v.push(ari(keep.map((i) => full[i]), part));
  }
  return { full, stab: v.reduce((a, b) => a + b, 0) / v.length };
};

// 1. Per topic.
const TOPICS = ["bnct", "semaglutide", "crispr", "protac", "mobility", "sexuality", "self", "battery", "cuproptosis", "kvcache"];
const localLabels = new Map();
console.log("per topic scope, Ward k=12, centred on the scope: leave-10%-out ARI, and A~B agreement");
for (const t of TOPICS) {
  const sel = rows.filter((p) => index[p].topic === t);
  const n = sel.length;
  const res = {};
  for (const [name, parts] of [["A", ["core"]], ["B", ["abs"]], ["C", ["core", "abs"]], ["all", ["all"]]]) {
    const X = build(parts, sel);
    res[name] = stability(gram(X, n), n, 12);
  }
  localLabels.set(t, { sel, lab: res.A.full });
  console.log(
    `  ${t.padEnd(12)} n=${String(n).padStart(4)}  stab A ${res.A.stab.toFixed(2)}  B ${res.B.stab.toFixed(2)}  C ${res.C.stab.toFixed(2)}  all ${res.all.stab.toFixed(2)}  | A~B ${ari(res.A.full, res.B.full).toFixed(2)}  A~C ${ari(res.A.full, res.C.full).toFixed(2)}`,
  );
}

// 2. Global tree.
const N = rows.length;
const XG = build(["core"], rows);
const SG = gram(XG, N);
const topicsG = rows.map((p) => index[p].topic);
const lab = [...Array(N).keys()].filter((i) => topicsG[i] != null && topicsG[i] !== "mixed");
const purity = (g) => {
  const by = new Map();
  for (const i of lab) {
    const m = by.get(g[i]) ?? new Map();
    m.set(topicsG[i], (m.get(topicsG[i]) ?? 0) + 1);
    by.set(g[i], m);
  }
  let hit = 0;
  for (const m of by.values()) hit += Math.max(...m.values());
  return hit / lab.length;
};
// Completeness: share of each topic's papers in its largest group, averaged over topics.
const completeness = (g) => {
  const by = new Map();
  for (const i of lab) {
    const m = by.get(topicsG[i]) ?? new Map();
    m.set(g[i], (m.get(g[i]) ?? 0) + 1);
    by.set(topicsG[i], m);
  }
  let s = 0;
  for (const m of by.values()) s += Math.max(...m.values()) / [...m.values()].reduce((a, b) => a + b, 0);
  return s / by.size;
};
for (const method of ["ward", "average"]) {
  const t0 = Date.now();
  const m = tree(SG, N, method);
  const heights = m.slice(-30).map((x) => x[2].toFixed(3));
  console.log(`\nglobal ${method} (${Date.now() - t0} ms); last 30 merge heights (k=30..1): ${heights.join(" ")}`);
  const line = [];
  for (const k of [6, 8, 10, 12, 14, 16, 18, 20, 25, 30]) {
    const g = cut(m, N, k);
    const sizes = new Map();
    for (const x of g) sizes.set(x, (sizes.get(x) ?? 0) + 1);
    const singletons = [...sizes.values()].filter((s) => s < 5).length;
    line.push(`k=${k} pur ${purity(g).toFixed(3)} comp ${completeness(g).toFixed(2)} tiny ${singletons}`);
  }
  console.log("  " + line.join(" | "));
}

// 3. Two levels: global Ward cut at kTop, then each top group re-centred and sub-clustered.
const mG = tree(SG, N, "ward");
for (const kTop of [12, 20]) {
  const top = cut(mG, N, kTop);
  const subLab = new Array(N);
  for (let g = 0; g < kTop; g++) {
    const members = [...Array(N).keys()].filter((i) => top[i] === g);
    if (members.length < 24) {
      for (const i of members) subLab[i] = `${g}.0`;
      continue;
    }
    const X = build(["core"], members.map((i) => rows[i]));
    const n = members.length;
    const k = Math.max(2, Math.round(n / 30));
    const l = cut(tree(gram(X, n), n), n, k);
    members.forEach((i, j) => (subLab[i] = `${g}.${l[j]}`));
  }
  const pos = new Map(rows.map((p, i) => [p, i]));
  const line = [];
  for (const t of TOPICS) {
    const { sel, lab: local } = localLabels.get(t);
    const two = sel.map((p) => subLab[pos.get(p)]);
    line.push(`${t} ${ari(local, two).toFixed(2)}`);
  }
  console.log(`\ntwo levels (global Ward k=${kTop}, sub-groups of ~30): ARI with per-topic k=12: ${line.join(", ")}`);
}
