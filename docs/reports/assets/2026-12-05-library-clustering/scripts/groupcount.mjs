// Read-only. Which rule for the number of groups? From extract.mjs output and the blind verdicts.
//  0. Check: representation C built from precomputed grams equals the direct construction.
//  1. Rules on the two judged scopes (BNCT Research Map, semaglutide topic), representation C, against the
//     blind verdicts (high/medium): per judged paper, is it grouped with more of the endorsed group's
//     representatives than of the rejected group's (ties count half); plus must-link / cannot-link pair rates.
//  2. Shortlisted rules on all ten topic scopes: groups, largest, tiny (< 5), leave-10%-out stability.
//  3. Mixed scopes (unions of 2-5 topics) and the whole corpus: top cut by the largest merge-height ratio
//     against the topic labels; topic purity of the leaves under the size rules.
// Usage: node groupcount.mjs <dir> <assetsDir> <bnctLibId>
import { readFileSync } from "node:fs";
const [dir, assets, bnctLib] = process.argv.slice(2);
const D = 4096;
const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
const load = (kind) => new Float32Array(readFileSync(`${dir}/${kind}.f32`).buffer.slice(0));
const core = load("core");
const abs = load("abs");
const has = (buf, p) => buf[p * D] !== 0 || buf[p * D + 1] !== 0 || buf[p * D + 2] !== 0;
const rows = [...index.keys()].filter((p) => has(core, p) && has(abs, p));
const R = rows.length;
const pos = new Map(rows.map((p, r) => [p, r]));
const A = new Float32Array(R * D);
const B = new Float32Array(R * D);
rows.forEach((p, r) => {
  A.set(core.subarray(p * D, p * D + D), r * D);
  B.set(abs.subarray(p * D, p * D + D), r * D);
});
const dotXY = (X, i, Y, j) => {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  const oi = i * D;
  const oj = j * D;
  for (let d = 0; d < D; d += 4) {
    s0 += X[oi + d] * Y[oj + d];
    s1 += X[oi + d + 1] * Y[oj + d + 1];
    s2 += X[oi + d + 2] * Y[oj + d + 2];
    s3 += X[oi + d + 3] * Y[oj + d + 3];
  }
  return s0 + s1 + s2 + s3;
};
let t0 = Date.now();
const GAA = new Float64Array(R * R);
const GBB = new Float64Array(R * R);
const GAB = new Float64Array(R * R);
for (let i = 0; i < R; i++) {
  for (let j = i; j < R; j++) {
    const a = dotXY(A, i, A, j);
    const b = dotXY(B, i, B, j);
    GAA[i * R + j] = GAA[j * R + i] = a;
    GBB[i * R + j] = GBB[j * R + i] = b;
  }
  for (let j = 0; j < R; j++) GAB[i * R + j] = dotXY(A, i, B, j);
}
console.log(`${R} papers with core and abstract passages; grams ${Date.now() - t0} ms`);

// Representation C on a scope (row indices), as a centred unit-vector gram.
const scopeGram = (idx) => {
  const n = idx.length;
  const mA = new Float64Array(n);
  const mB = new Float64Array(n);
  const rowAB = new Float64Array(n);
  const colAB = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const oi = idx[i] * R;
    for (let j = 0; j < n; j++) {
      const oj = idx[j];
      mA[i] += GAA[oi + oj] / n;
      mB[i] += GBB[oi + oj] / n;
      rowAB[i] += GAB[oi + oj] / n;
      colAB[j] += GAB[oi + oj] / n;
    }
  }
  const cA = mA.reduce((s, v) => s + v, 0) / n;
  const cB = mB.reduce((s, v) => s + v, 0) / n;
  const cAB = rowAB.reduce((s, v) => s + v, 0) / n;
  const nA = mA.map((m) => Math.sqrt(Math.max(1 - 2 * m + cA, 1e-12)));
  const nB = mB.map((m) => Math.sqrt(Math.max(1 - 2 * m + cB, 1e-12)));
  const aa = (i, j) => (GAA[idx[i] * R + idx[j]] - mA[i] - mA[j] + cA) / (nA[i] * nA[j]);
  const bb = (i, j) => (GBB[idx[i] * R + idx[j]] - mB[i] - mB[j] + cB) / (nB[i] * nB[j]);
  const ab = (i, j) => (GAB[idx[i] * R + idx[j]] - rowAB[i] - colAB[j] + cAB) / (nA[i] * nB[j]);
  const Z = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) Z[i * n + j] = Z[j * n + i] = aa(i, j) + bb(i, j) + ab(i, j) + ab(j, i);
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

// 0. Direct construction for one scope, to check scopeGram.
{
  const idx = rows.map((p, r) => [p, r]).filter(([p]) => index[p].topic === "semaglutide").map(([, r]) => r);
  const n = idx.length;
  const unit = (v) => {
    let s = 0;
    for (const x of v) s += x * x;
    s = Math.sqrt(s) || 1;
    return v.map((x) => x / s);
  };
  const centre = (V) => {
    const mu = new Float64Array(D);
    for (const v of V) for (let d = 0; d < D; d++) mu[d] += v[d] / V.length;
    return V.map((v) => unit(v.map((x, d) => x - mu[d])));
  };
  const VA = centre(idx.map((r) => Float64Array.from(A.subarray(r * D, r * D + D))));
  const VB = centre(idx.map((r) => Float64Array.from(B.subarray(r * D, r * D + D))));
  const VC = centre(VA.map((a, i) => unit(a.map((x, d) => x + VB[i][d]))));
  const S = scopeGram(idx);
  let worst = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let d = 0; d < D; d++) s += VC[i][d] * VC[j][d];
      worst = Math.max(worst, Math.abs(s - S[i * n + j]));
    }
  console.log(`check: semaglutide scope ${n} papers, max |direct - derived| = ${worst.toExponential(2)}`);
}

// Ward by nearest-neighbour chain, then a tree.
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
      merges.push([x, y, bd, merges.length]);
      for (let m = 0; m < n; m++) {
        if (!active[m] || m === x || m === y) continue;
        const v = ((size[x] + size[m]) * Dm[x * n + m] + (size[y] + size[m]) * Dm[y * n + m] - size[m] * bd) / (size[x] + size[y] + size[m]);
        Dm[x * n + m] = v;
        Dm[m * n + x] = v;
      }
      size[x] += size[y];
      active[y] = 0;
      remaining--;
    } else chain.push(best);
  }
  merges.sort((p, q) => p[2] - q[2] || p[3] - q[3]);
  const left = new Int32Array(2 * n - 1).fill(-1);
  const right = new Int32Array(2 * n - 1).fill(-1);
  const nsize = new Int32Array(2 * n - 1).fill(1);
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
    nsize[id] = nsize[left[id]] + nsize[right[id]];
    height[id] = h;
    uf[ry] = rx;
    nodeOf[rx] = id;
  });
  return { n, left, right, size: nsize, height, root: 2 * n - 2 };
};
const labelsFrom = (t, groups) => {
  const lab = new Int32Array(t.n);
  groups.forEach((g, gi) => {
    const stack = [g];
    while (stack.length > 0) {
      const v = stack.pop();
      if (v < t.n) lab[v] = gi;
      else stack.push(t.left[v], t.right[v]);
    }
  });
  return [...lab];
};
// Fixed k: split the k - 1 highest internal nodes.
const cutK = (t, k) => {
  let groups = [t.root];
  while (groups.length < k) {
    let bi = -1;
    for (let i = 0; i < groups.length; i++) if (groups[i] >= t.n && (bi < 0 || t.height[groups[i]] > t.height[groups[bi]])) bi = i;
    if (bi < 0) break;
    const v = groups[bi];
    groups.splice(bi, 1, t.left[v], t.right[v]);
  }
  return labelsFrom(t, groups);
};
// Size cap: split every node larger than cap.
const cutSize = (t, cap) => {
  const groups = [];
  const stack = [t.root];
  while (stack.length > 0) {
    const v = stack.pop();
    if (v >= t.n && t.size[v] > cap) stack.push(t.left[v], t.right[v]);
    else groups.push(v);
  }
  return labelsFrom(t, groups);
};
const RULES = [
  ...[6, 8, 10, 12, 15, 18, 20, 25, 30, 40].map((k) => [`k=${k}`, (t) => cutK(t, k)]),
  ...[0.05, 0.08, 0.1, 0.12, 0.15].map((c) => [`cap ${Math.round(c * 100)}%`, (t) => cutSize(t, Math.max(1, Math.floor(c * t.n)))]),
  ...[20, 25, 30, 40, 50].map((s) => [`cap ${s}`, (t) => cutSize(t, s)]),
  ...[15, 20, 25, 30].map((s) => [`k=n/${s}`, (t) => cutK(t, Math.max(2, Math.round(t.n / s)))]),
];
const sizesOf = (lab) => {
  const m = new Map();
  for (const l of lab) m.set(l, (m.get(l) ?? 0) + 1);
  return [...m.values()].sort((a, b) => b - a);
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

// 1. Blind verdicts as constraints.
const byTitle = new Map();
const dup = new Set();
index.forEach((e, p) => {
  const key = `${e.title} (${e.year ?? "?"})`;
  if (byTitle.has(key)) dup.add(key);
  byTitle.set(key, p);
});
const parseBatch = (text) => {
  const out = new Map();
  for (const block of text.split(/\n(?=## )/u)) {
    const id = block.match(/^## (\S+)/u)?.[1];
    if (id == null) continue;
    const lists = {};
    let cur = null;
    for (const line of block.split("\n")) {
      const g = line.match(/^\*\*Group ([XY])\*\*/u);
      if (g != null) {
        cur = g[1];
        lists[cur] = [];
        continue;
      }
      if (cur != null && line.startsWith("  - ")) {
        const key = line.slice(4).trim();
        if (!dup.has(key) && byTitle.has(key)) lists[cur].push(byTitle.get(key));
      } else if (cur != null && line.trim() === "") cur = lists[cur].length > 0 ? null : cur;
    }
    out.set(id, lists);
  }
  return out;
};
const rounds = [
  ["blind-bnct-a-vs-b", 4, "bnct"],
  ["blind-bnct-c-vs-a", 3, "bnct"],
  ["blind-semaglutide-c-vs-a", 3, "semaglutide"],
];
const scopes = {
  bnct: rows.map((p, r) => [p, r]).filter(([p]) => index[p].libs.includes(bnctLib)).map(([, r]) => r),
  semaglutide: rows.map((p, r) => [p, r]).filter(([p]) => index[p].topic === "semaglutide").map(([, r]) => r),
};
const constraints = { bnct: [], semaglutide: [] };
for (const [name, batches, scope] of rounds) {
  const key = JSON.parse(readFileSync(`${assets}/${name}/key.json`, "utf8"));
  const verdicts = Object.assign({}, ...Array.from({ length: batches }, (_, b) => JSON.parse(readFileSync(`${assets}/${name}/verdicts-${b + 1}.json`, "utf8"))));
  const lists = new Map();
  for (let b = 1; b <= batches; b++) for (const [id, l] of parseBatch(readFileSync(`${assets}/${name}/batch-${b}.md`, "utf8"))) lists.set(id, l);
  const local = new Map(scopes[scope].map((r, i) => [rows[r], i]));
  const workToP = new Map(index.map((e, p) => [e.w, p]));
  for (const k of key) {
    const [v, conf] = verdicts[k.id];
    if ((v !== "X" && v !== "Y") || conf === "低") continue;
    const self = local.get(workToP.get(k.workId));
    const l = lists.get(k.id);
    if (self == null || l == null) continue;
    const endorsed = (l[v] ?? []).map((p) => local.get(p)).filter((i) => i != null && i !== self);
    const other = new Set(endorsed);
    const rejected = (l[v === "X" ? "Y" : "X"] ?? []).map((p) => local.get(p)).filter((i) => i != null && i !== self && !other.has(i));
    if (endorsed.length > 0 && rejected.length > 0) constraints[scope].push({ self, endorsed, rejected, round: name });
  }
}
const score = (lab, cs) => {
  let win = 0;
  let ml = 0;
  let mlN = 0;
  let cl = 0;
  let clN = 0;
  for (const c of cs) {
    const se = c.endorsed.filter((i) => lab[i] === lab[c.self]).length;
    const sr = c.rejected.filter((i) => lab[i] === lab[c.self]).length;
    const fe = se / c.endorsed.length;
    const fr = sr / c.rejected.length;
    win += fe > fr ? 1 : fe < fr ? 0 : 0.5;
    ml += se;
    mlN += c.endorsed.length;
    cl += c.rejected.length - sr;
    clN += c.rejected.length;
  }
  return { win: win / cs.length, ml: ml / mlN, cl: cl / clN };
};
const trees = {};
for (const scope of ["bnct", "semaglutide"]) {
  const idx = scopes[scope];
  const S = scopeGram(idx);
  trees[scope] = { S, t: wardTree(S, idx.length) };
  const byRound = new Map();
  for (const c of constraints[scope]) byRound.set(c.round, (byRound.get(c.round) ?? 0) + 1);
  console.log(`\n${scope}: ${idx.length} papers; constraints ${constraints[scope].length} (${[...byRound].map(([r, n]) => `${r} ${n}`).join(", ")})`);
  console.log("  rule          groups  largest  tiny  win    must-link  cannot-link");
  for (const [name, rule] of RULES) {
    const lab = rule(trees[scope].t);
    const sz = sizesOf(lab);
    const s = score(lab, constraints[scope]);
    console.log(
      `  ${name.padEnd(12)}  ${String(sz.length).padStart(6)}  ${String(sz[0]).padStart(7)}  ${String(sz.filter((x) => x < 5).length).padStart(4)}  ${(100 * s.win).toFixed(1).padStart(5)}  ${(100 * s.ml).toFixed(1).padStart(9)}  ${(100 * s.cl).toFixed(1).padStart(11)}`,
    );
  }
}

// 2. Shortlisted rules on all ten topics.
const TOPICS = ["bnct", "semaglutide", "crispr", "protac", "mobility", "sexuality", "self", "battery", "cuproptosis", "kvcache"];
const SHORT = RULES.filter(([n]) => ["k=12", "k=n/20", "k=n/25", "cap 8%", "cap 10%", "cap 25", "cap 30", "cap 40"].includes(n));
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const subGram = (S, n, keep) => {
  const m = keep.length;
  const T = new Float64Array(m * m);
  for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) T[a * m + b] = S[keep[a] * n + keep[b]];
  return T;
};
console.log("\nper topic: groups / largest / tiny(<5) / leave-10%-out ARI");
console.log(`  ${"topic".padEnd(12)} ${"n".padStart(4)}  ${SHORT.map(([n]) => n.padEnd(20)).join("")}`);
for (const topic of TOPICS) {
  const idx = rows.map((p, r) => [p, r]).filter(([p]) => index[p].topic === topic).map(([, r]) => r);
  const n = idx.length;
  const S = scopeGram(idx);
  const t = wardTree(S, n);
  const subs = [1, 2, 3, 4, 5].map((s) => {
    const rand = rng(s * 31337);
    const keep = [...Array(n).keys()].filter(() => rand() >= 0.1);
    return { keep, t: wardTree(subGram(S, n, keep), keep.length) };
  });
  const cells = SHORT.map(([, rule]) => {
    const lab = rule(t);
    const sz = sizesOf(lab);
    const st = subs.map(({ keep, t: ts }) => ari(keep.map((i) => lab[i]), rule(ts))).reduce((a, b) => a + b, 0) / subs.length;
    return `${sz.length}/${sz[0]}/${sz.filter((x) => x < 5).length}/${st.toFixed(2)}`.padEnd(20);
  });
  console.log(`  ${topic.padEnd(12)} ${String(n).padStart(4)}  ${cells.join("")}`);
}

// 3. Mixed scopes and the whole corpus.
const ratioCut = (t, kmax) => {
  // Height of the merge that takes k groups to k - 1 is the height of the k - 1-th highest internal node.
  const hs = [];
  for (let v = t.n; v <= t.root; v++) hs.push(t.height[v]);
  hs.sort((a, b) => b - a);
  let bestK = 2;
  let best = -Infinity;
  for (let k = 2; k <= Math.min(kmax, t.n - 1); k++) {
    const r = hs[k - 2] / hs[k - 1];
    if (r > best) (best = r), (bestK = k);
  }
  return bestK;
};
const purityOf = (lab, tops) => {
  const by = new Map();
  lab.forEach((g, i) => {
    const m = by.get(g) ?? new Map();
    m.set(tops[i], (m.get(tops[i]) ?? 0) + 1);
    by.set(g, m);
  });
  let hit = 0;
  for (const m of by.values()) hit += Math.max(...m.values());
  return hit / lab.length;
};
console.log("\nmixed scopes: topics, n, ratio-rule k, ARI at that k, ARI at k = topics, leaf purity cap 8% / cap 30");
const rand = rng(777);
let hitK = 0;
const MIX = 30;
for (let m = 0; m < MIX; m++) {
  const tcount = 2 + Math.floor(rand() * 4);
  const pool = [...TOPICS];
  const chosen = [];
  while (chosen.length < tcount) chosen.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  const idx = rows.map((p, r) => [p, r]).filter(([p]) => chosen.includes(index[p].topic)).map(([, r]) => r);
  const tops = idx.map((r) => index[rows[r]].topic);
  const t = wardTree(scopeGram(idx), idx.length);
  const k = ratioCut(t, 20);
  if (k === tcount) hitK++;
  console.log(
    `  ${chosen.join("+").padEnd(44)} n=${String(idx.length).padStart(4)}  k=${String(k).padStart(2)}  ARI ${ari(cutK(t, k), tops).toFixed(2)}  ARI@${tcount} ${ari(cutK(t, tcount), tops).toFixed(2)}  purity ${purityOf(cutSize(t, Math.floor(0.08 * idx.length)), tops).toFixed(3)} / ${purityOf(cutSize(t, 30), tops).toFixed(3)}`,
  );
}
console.log(`  ratio rule picked the number of topics in ${hitK} of ${MIX}`);
{
  const idx = [...Array(R).keys()];
  t0 = Date.now();
  const t = wardTree(scopeGram(idx), R);
  const labelled = idx.filter((r) => index[rows[r]].topic != null && index[rows[r]].topic !== "mixed");
  const tops = labelled.map((r) => index[rows[r]].topic);
  const k = ratioCut(t, 30);
  const lk = cutK(t, k);
  const l8 = cutSize(t, Math.floor(0.08 * R));
  const l30 = cutSize(t, 30);
  console.log(
    `\nwhole corpus (${R}, ${Date.now() - t0} ms): ratio rule k=${k}, ARI ${ari(labelled.map((r) => lk[r]), tops).toFixed(2)}; ` +
      `cap 8%: ${sizesOf(l8).length} groups, purity ${purityOf(labelled.map((r) => l8[r]), tops).toFixed(3)}; cap 30: ${sizesOf(l30).length} groups, purity ${purityOf(labelled.map((r) => l30[r]), tops).toFixed(3)}`,
  );
}
