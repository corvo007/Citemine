// Read-only analysis on the whole corpus, from extract.mjs output.
//  1. Top level: Ward (nearest-neighbour chain, O(n^2)) and k-means at k = number of topics; ARI and purity
//     against the topic labels taken from the DR libraries' questions. Representations: core (A), abs (B),
//     all passages, core+abs (C), and core truncated to its first 1024 / 256 dimensions (MRL).
//  2. Finer cuts: purity at k = 20, 40, 80, 160.
//  3. Global vs local: the global tree restricted to one library against Ward on that library alone.
//  4. Timing of each step.
// Usage: node analyze.mjs <dir> "<library id for the local check>"
import { readFileSync } from "node:fs";
const [dir, localLib] = process.argv.slice(2);
const D = 4096;
const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
const load = (kind) => new Float32Array(readFileSync(`${dir}/${kind}.f32`).buffer.slice(0));
const raw = { core: load("core"), abs: load("abs"), all: load("all") };
const P = index.length;
const nonZero = (buf, p) => {
  for (let i = 0; i < 8; i++) if (buf[p * D + i] !== 0) return true;
  return false;
};

// Rows: papers with both core and abstract passages, so every representation is compared on the same set.
const rows = [...Array(P).keys()].filter((p) => nonZero(raw.core, p) && nonZero(raw.abs, p));
const N = rows.length;
const topics = rows.map((p) => index[p].topic);
console.log(`papers with core and abstract passages: ${N} of ${P}`);

const unitRow = (v, o, d) => {
  let n = 0;
  for (let i = 0; i < d; i++) n += v[o + i] * v[o + i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < d; i++) v[o + i] /= n;
};
// Build an N x d matrix from a representation: optional truncation, renormalise, centre on the set, renormalise.
const build = (parts, d, sel = rows) => {
  const n = sel.length;
  const X = new Float32Array(n * d);
  sel.forEach((p, r) => {
    for (const part of parts) {
      const tmp = new Float64Array(d);
      for (let i = 0; i < d; i++) tmp[i] = raw[part][p * D + i];
      unitRow(tmp, 0, d);
      for (let i = 0; i < d; i++) X[r * d + i] += tmp[i];
    }
    unitRow(X, r * d, d);
  });
  const mu = new Float64Array(d);
  for (let r = 0; r < n; r++) for (let i = 0; i < d; i++) mu[i] += X[r * d + i] / n;
  for (let r = 0; r < n; r++) {
    for (let i = 0; i < d; i++) X[r * d + i] -= mu[i];
    unitRow(X, r * d, d);
  }
  return { X, n, d };
};
const gram = ({ X, n, d }) => {
  const S = new Float64Array(n * n);
  for (let a = 0; a < n; a++) {
    const oa = a * d;
    for (let b = a; b < n; b++) {
      const ob = b * d;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      for (let i = 0; i < d; i += 4) {
        s0 += X[oa + i] * X[ob + i];
        s1 += X[oa + i + 1] * X[ob + i + 1];
        s2 += X[oa + i + 2] * X[ob + i + 2];
        s3 += X[oa + i + 3] * X[ob + i + 3];
      }
      const s = s0 + s1 + s2 + s3;
      S[a * n + b] = s;
      S[b * n + a] = s;
    }
  }
  return S;
};
// Ward by nearest-neighbour chain on squared Euclidean distances between unit vectors (2 - 2cos).
// Returns merges sorted by height: [slotA, slotB, height].
const wardTree = (S, n) => {
  const Dm = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) Dm[i] = 2 - 2 * S[i];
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
      merges.push([x, y, bd]);
      for (let m = 0; m < n; m++) {
        if (!active[m] || m === x || m === y) continue;
        const v =
          ((size[x] + size[m]) * Dm[x * n + m] + (size[y] + size[m]) * Dm[y * n + m] - size[m] * bd) /
          (size[x] + size[y] + size[m]);
        Dm[x * n + m] = v;
        Dm[m * n + x] = v;
      }
      size[x] += size[y];
      active[y] = 0;
      remaining--;
    } else chain.push(best);
  }
  return merges.map((m, i) => [...m, i]).sort((p, q) => p[2] - q[2] || p[3] - q[3]);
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
const kmeans = ({ X, n, d }, k, seed) => {
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const dotRC = (r, c) => {
    let t = 0;
    for (let i = 0; i < d; i++) t += X[r * d + i] * c[i];
    return t;
  };
  const C = [X.slice(Math.floor(rand() * n) * d, Math.floor(rand() * n) * d + d)];
  C[0] = X.slice(0, d);
  const first = Math.floor(rand() * n);
  C[0] = X.slice(first * d, first * d + d);
  const best = new Float64Array(n).fill(Infinity);
  while (C.length < k) {
    let tot = 0;
    for (let r = 0; r < n; r++) {
      best[r] = Math.min(best[r], (1 - dotRC(r, C[C.length - 1])) ** 2);
      tot += best[r];
    }
    let x = rand() * tot;
    let p = 0;
    for (; p < n - 1 && (x -= best[p]) > 0; p++);
    C.push(X.slice(p * d, p * d + d));
  }
  const lab = new Int32Array(n).fill(-1);
  for (let it = 0; it < 50; it++) {
    let moved = 0;
    for (let r = 0; r < n; r++) {
      let b = 0;
      let bs = -Infinity;
      for (let j = 0; j < k; j++) {
        const t = dotRC(r, C[j]);
        if (t > bs) (bs = t), (b = j);
      }
      if (lab[r] !== b) (moved++, (lab[r] = b));
    }
    if (moved === 0) break;
    for (let j = 0; j < k; j++) C[j] = new Float32Array(d);
    for (let r = 0; r < n; r++) for (let i = 0; i < d; i++) C[lab[r]][i] += X[r * d + i];
    for (const c of C) unitRow(c, 0, d);
  }
  return [...lab];
};
const ari = (x, y) => {
  const c2 = (m) => (m * (m - 1)) / 2;
  const t = new Map();
  const ra = new Map();
  const rb = new Map();
  for (let i = 0; i < x.length; i++) {
    const kxy = x[i] + "," + y[i];
    t.set(kxy, (t.get(kxy) ?? 0) + 1);
    ra.set(x[i], (ra.get(x[i]) ?? 0) + 1);
    rb.set(y[i], (rb.get(y[i]) ?? 0) + 1);
  }
  const sij = [...t.values()].reduce((s, m) => s + c2(m), 0);
  const sa = [...ra.values()].reduce((s, m) => s + c2(m), 0);
  const sb = [...rb.values()].reduce((s, m) => s + c2(m), 0);
  const e = (sa * sb) / c2(x.length);
  return (sij - e) / ((sa + sb) / 2 - e);
};
// Purity on topic-labelled papers: share of papers whose group's majority topic is their own topic.
const labelled = [...Array(N).keys()].filter((i) => topics[i] != null && topics[i] !== "mixed");
const purity = (lab) => {
  const by = new Map();
  for (const i of labelled) {
    const m = by.get(lab[i]) ?? new Map();
    m.set(topics[i], (m.get(topics[i]) ?? 0) + 1);
    by.set(lab[i], m);
  }
  let hit = 0;
  for (const m of by.values()) hit += Math.max(...m.values());
  return hit / labelled.length;
};
const topicAri = (lab) => ari(labelled.map((i) => lab[i]), labelled.map((i) => topics[i]));
const nTopics = new Set(labelled.map((i) => topics[i])).size;
console.log(`topic-labelled papers: ${labelled.length}; topics ${nTopics}`);

const reps = [
  ["A core", ["core"], D],
  ["B abstract", ["abs"], D],
  ["all passages", ["all"], D],
  ["C core+abs", ["core", "abs"], D],
  ["A core, 1024 dims", ["core"], 1024],
  ["A core, 256 dims", ["core"], 256],
];
const trees = {};
for (const [name, parts, d] of reps) {
  const t0 = Date.now();
  const M = build(parts, d);
  const S = gram(M);
  const t1 = Date.now();
  const merges = wardTree(S, N);
  const t2 = Date.now();
  trees[name] = { merges, M };
  const line = [`${name}: gram ${t1 - t0} ms, ward ${t2 - t1} ms`];
  const lab10 = cut(merges, N, nTopics);
  line.push(`ward k=${nTopics}: topic ARI ${topicAri(lab10).toFixed(2)}, purity ${purity(lab10).toFixed(3)}`);
  for (const k of [20, 40, 80, 160]) line.push(`k=${k} purity ${purity(cut(merges, N, k)).toFixed(3)}`);
  console.log(line.join(" | "));
}
{
  const t0 = Date.now();
  const lab = kmeans(trees["A core"].M, nTopics, 4242);
  console.log(`A core k-means k=${nTopics}: topic ARI ${topicAri(lab).toFixed(2)}, purity ${purity(lab).toFixed(3)} (${Date.now() - t0} ms)`);
}
// Where does each topic go at the top cut (A core)?
{
  const lab = cut(trees["A core"].merges, N, nTopics);
  const by = new Map();
  for (const i of labelled) {
    const m = by.get(topics[i]) ?? new Map();
    m.set(lab[i], (m.get(lab[i]) ?? 0) + 1);
    by.set(topics[i], m);
  }
  console.log(`\nA core, Ward k=${nTopics}: each topic's papers by group`);
  for (const [t, m] of [...by].sort()) console.log(`  ${t}: ${[...m].sort((a, b) => b[1] - a[1]).map(([g, c]) => `g${g}:${c}`).join(" ")}`);
}

// 3. Global vs local for one library.
const inLib = [...Array(N).keys()].filter((i) => index[rows[i]].libs.includes(localLib));
const sub = inLib.map((i) => rows[i]);
console.log(`\nlocal check on ${localLib}: ${inLib.length} papers`);
const localM = build(["core"], D, sub);
const localS = gram(localM);
const localTree = wardTree(localS, sub.length);
const local12 = cut(localTree, sub.length, 12);
// Same library, but centred on the whole corpus rather than on itself.
{
  const G = trees["A core"].M;
  const n = inLib.length;
  const S = new Float64Array(n * n);
  for (let a = 0; a < n; a++)
    for (let b = 0; b < n; b++) {
      let s = 0;
      const oa = inLib[a] * D;
      const ob = inLib[b] * D;
      for (let i = 0; i < D; i++) s += G.X[oa + i] * G.X[ob + i];
      S[a * n + b] = s;
    }
  const lab = cut(wardTree(S, n), n, 12);
  console.log(`  local Ward k=12, centred on corpus vs on library: ARI ${ari(lab, local12).toFixed(2)}`);
}
for (const k of [20, 40, 60, 80, 120, 160, 240]) {
  const g = cut(trees["A core"].merges, N, k);
  const restricted = inLib.map((i) => g[i]);
  const spanned = new Set(restricted).size;
  console.log(`  global Ward k=${k}: library spans ${spanned} groups; ARI with local k=12 ${ari(restricted, local12).toFixed(2)}`);
}
