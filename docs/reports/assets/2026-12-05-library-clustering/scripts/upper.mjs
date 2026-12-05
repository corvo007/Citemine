// Read-only. Upper level built from the leaves (Ward leaves of at most CAP papers, representation C).
// Leaf-to-leaf centroid cosine is computed from the paper gram. Compares, at k = number of topics in mixed
// scopes (and k = 10 on the whole corpus), the topic ARI of:
//   ward-top   the k groups from the paper-level Ward tree (highest merges, never splitting a leaf)
//   avg-leaf   average linkage on leaf centroids (each leaf one item)
//   ward-leaf  Ward on leaf centroids with every leaf weighted 1 (no size bias)
// Usage: node upper.mjs <dir> <cap>
import { readFileSync } from "node:fs";
const [dir, capArg] = process.argv.slice(2);
const CAP = Number(capArg);
const D = 4096;
const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
const load = (kind) => new Float32Array(readFileSync(`${dir}/${kind}.f32`).buffer.slice(0));
const core = load("core");
const abs = load("abs");
const has = (buf, p) => buf[p * D] !== 0 || buf[p * D + 1] !== 0 || buf[p * D + 2] !== 0;
const rows = [...index.keys()].filter((p) => has(core, p) && has(abs, p));
const R = rows.length;
const A = new Float32Array(R * D);
const B = new Float32Array(R * D);
rows.forEach((p, r) => {
  A.set(core.subarray(p * D, p * D + D), r * D);
  B.set(abs.subarray(p * D, p * D + D), r * D);
});
const dotXY = (X, i, Y, j) => {
  let s = 0;
  const oi = i * D;
  const oj = j * D;
  for (let d = 0; d < D; d++) s += X[oi + d] * Y[oj + d];
  return s;
};
const GAA = new Float64Array(R * R);
const GBB = new Float64Array(R * R);
const GAB = new Float64Array(R * R);
for (let i = 0; i < R; i++) {
  for (let j = i; j < R; j++) {
    GAA[i * R + j] = GAA[j * R + i] = dotXY(A, i, A, j);
    GBB[i * R + j] = GBB[j * R + i] = dotXY(B, i, B, j);
  }
  for (let j = 0; j < R; j++) GAB[i * R + j] = dotXY(A, i, B, j);
}
const scopeGram = (idx) => {
  const n = idx.length;
  const mA = new Float64Array(n);
  const mB = new Float64Array(n);
  const rowAB = new Float64Array(n);
  const colAB = new Float64Array(n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const o = idx[i] * R + idx[j];
      mA[i] += GAA[o] / n;
      mB[i] += GBB[o] / n;
      rowAB[i] += GAB[o] / n;
      colAB[j] += GAB[o] / n;
    }
  const cA = mA.reduce((s, v) => s + v, 0) / n;
  const cB = mB.reduce((s, v) => s + v, 0) / n;
  const cAB = rowAB.reduce((s, v) => s + v, 0) / n;
  const nA = mA.map((m) => Math.sqrt(Math.max(1 - 2 * m + cA, 1e-12)));
  const nB = mB.map((m) => Math.sqrt(Math.max(1 - 2 * m + cB, 1e-12)));
  const Z = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = i; j < n; j++) {
      const o = idx[i] * R + idx[j];
      const o2 = idx[j] * R + idx[i];
      const aa = (GAA[o] - mA[i] - mA[j] + cA) / (nA[i] * nA[j]);
      const bb = (GBB[o] - mB[i] - mB[j] + cB) / (nB[i] * nB[j]);
      const ab = (GAB[o] - rowAB[i] - colAB[j] + cAB) / (nA[i] * nB[j]);
      const ba = (GAB[o2] - rowAB[j] - colAB[i] + cAB) / (nA[j] * nB[i]);
      Z[i * n + j] = Z[j * n + i] = aa + bb + ab + ba;
    }
  const zn = new Float64Array(n).map((_, i) => Math.sqrt(Z[i * n + i]));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) Z[i * n + j] /= zn[i] * zn[j];
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) m[i] += Z[i * n + j] / n;
  const c = m.reduce((s, v) => s + v, 0) / n;
  const nz = m.map((v) => Math.sqrt(Math.max(1 - 2 * v + c, 1e-12)));
  const S = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) S[i * n + j] = (Z[i * n + j] - m[i] - m[j] + c) / (nz[i] * nz[j]);
  return S;
};
// Generic agglomerative clustering on a distance matrix with item weights; returns merges sorted by height.
const agglomerate = (Dm0, n, w0, method) => {
  const Dm = Float64Array.from(Dm0);
  const size = Float64Array.from(w0);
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
        Dm[x * n + m] = Dm[m * n + x] = v;
      }
      size[x] += size[y];
      active[y] = 0;
      remaining--;
    } else chain.push(best);
  }
  return merges.sort((p, q) => p[2] - q[2] || p[3] - q[3]);
};
const toTree = (merges, n) => {
  const left = new Int32Array(2 * n - 1).fill(-1);
  const right = new Int32Array(2 * n - 1).fill(-1);
  const height = new Float64Array(2 * n - 1);
  const uf = new Int32Array(n).map((_, i) => i);
  const find = (x) => (uf[x] === x ? x : (uf[x] = find(uf[x])));
  const nodeOf = new Int32Array(n).map((_, i) => i);
  merges.forEach(([x, y, h], k) => {
    const rx = find(x);
    const ry = find(y);
    const id = n + k;
    left[id] = nodeOf[rx];
    right[id] = nodeOf[ry];
    height[id] = h;
    uf[ry] = rx;
    nodeOf[rx] = id;
  });
  return { n, left, right, height, root: 2 * n - 2 };
};
const members = (t, v) => {
  const out = [];
  const st = [v];
  while (st.length > 0) {
    const u = st.pop();
    if (u < t.n) out.push(u);
    else st.push(t.left[u], t.right[u]);
  }
  return out;
};
const cutK = (t, k, canSplit = () => true) => {
  let groups = [t.root];
  while (groups.length < k) {
    let bi = -1;
    for (let i = 0; i < groups.length; i++) if (groups[i] >= t.n && canSplit(groups[i]) && (bi < 0 || t.height[groups[i]] > t.height[groups[bi]])) bi = i;
    if (bi < 0) break;
    const v = groups[bi];
    groups.splice(bi, 1, t.left[v], t.right[v]);
  }
  const lab = new Int32Array(t.n);
  groups.forEach((g, gi) => members(t, g).forEach((i) => (lab[i] = gi)));
  return [...lab];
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

const evaluate = (idx, k) => {
  const n = idx.length;
  const S = scopeGram(idx);
  const Dm = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) Dm[i] = 2 - 2 * S[i];
  const t = toTree(agglomerate(Dm, n, new Float64Array(n).fill(1), "ward"), n);
  // Leaves: nodes of at most CAP papers.
  const sizeOf = new Map();
  const nodeSize = (v) => {
    if (v < n) return 1;
    if (!sizeOf.has(v)) sizeOf.set(v, nodeSize(t.left[v]) + nodeSize(t.right[v]));
    return sizeOf.get(v);
  };
  const leaves = [];
  const st = [t.root];
  while (st.length > 0) {
    const v = st.pop();
    if (v >= n && nodeSize(v) > CAP) st.push(t.left[v], t.right[v]);
    else leaves.push(members(t, v));
  }
  const L = leaves.length;
  const leafOf = new Int32Array(n);
  leaves.forEach((m, li) => m.forEach((i) => (leafOf[i] = li)));
  // Centroid cosine between leaves from the gram.
  const block = new Float64Array(L * L);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) block[leafOf[i] * L + leafOf[j]] += S[i * n + j];
  const C = new Float64Array(L * L);
  for (let a = 0; a < L; a++) for (let b = 0; b < L; b++) C[a * L + b] = block[a * L + b] / Math.sqrt(block[a * L + a] * block[b * L + b]);
  const ward = cutK(t, k, (v) => nodeSize(v) > CAP);
  const expand = (leafLab) => Array.from({ length: n }, (_, i) => leafLab[leafOf[i]]);
  const DA = new Float64Array(L * L);
  const DW = new Float64Array(L * L);
  for (let i = 0; i < L * L; i++) {
    DA[i] = 1 - C[i];
    DW[i] = 2 - 2 * C[i];
  }
  const avgLeaf = expand(cutK(toTree(agglomerate(DA, L, new Float64Array(L).fill(1), "average"), L), k));
  const wardLeaf = expand(cutK(toTree(agglomerate(DW, L, new Float64Array(L).fill(1), "ward"), L), k));
  return { L, ward, avgLeaf, wardLeaf };
};

const TOPICS = ["bnct", "semaglutide", "crispr", "protac", "mobility", "sexuality", "self", "battery", "cuproptosis", "kvcache"];
let seed = 777;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const sums = { ward: 0, avgLeaf: 0, wardLeaf: 0 };
const MIX = 30;
console.log(`leaves of at most ${CAP} papers; upper level at k = number of topics; topic ARI`);
console.log(`  ${"scope".padEnd(48)} ${"n".padStart(5)} leaves  ward-top  avg-leaf  ward-leaf`);
for (let m = 0; m < MIX; m++) {
  const tcount = 2 + Math.floor(rand() * 4);
  const pool = [...TOPICS];
  const chosen = [];
  while (chosen.length < tcount) chosen.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  const idx = [...Array(R).keys()].filter((r) => chosen.includes(index[rows[r]].topic));
  const tops = idx.map((r) => index[rows[r]].topic);
  const res = evaluate(idx, tcount);
  const a = { ward: ari(res.ward, tops), avgLeaf: ari(res.avgLeaf, tops), wardLeaf: ari(res.wardLeaf, tops) };
  for (const key of Object.keys(sums)) sums[key] += a[key] / MIX;
  console.log(`  ${chosen.join("+").padEnd(48)} ${String(idx.length).padStart(5)} ${String(res.L).padStart(6)}  ${a.ward.toFixed(2).padStart(8)}  ${a.avgLeaf.toFixed(2).padStart(8)}  ${a.wardLeaf.toFixed(2).padStart(9)}`);
}
console.log(`  mean over ${MIX} scopes: ward-top ${sums.ward.toFixed(2)}, avg-leaf ${sums.avgLeaf.toFixed(2)}, ward-leaf ${sums.wardLeaf.toFixed(2)}`);
{
  const idx = [...Array(R).keys()];
  const res = evaluate(idx, 10);
  const lab = idx.filter((r) => index[rows[r]].topic != null && index[rows[r]].topic !== "mixed");
  const tops = lab.map((r) => index[rows[r]].topic);
  const pick = (l) => ari(lab.map((r) => l[r]), tops).toFixed(2);
  console.log(`whole corpus ${R} papers, ${res.L} leaves, k=10: ward-top ${pick(res.ward)}, avg-leaf ${pick(res.avgLeaf)}, ward-leaf ${pick(res.wardLeaf)}`);
}
