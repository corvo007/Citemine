// Unblind the C-vs-A judge batches against key.json: per paper, did the judge prefer the left or right grouping.
import { readFileSync } from "node:fs";
const dir = new URL(".", import.meta.url).pathname;
const key = JSON.parse(readFileSync(dir + "key.json", "utf8"));
const verdicts = Object.assign({}, ...[1, 2, 3].map((b) => JSON.parse(readFileSync(`${dir}verdicts-${b}.json`, "utf8"))));
const L = key[0].left;
const R = key[0].right;
const rows = key.map((k) => {
  const [v, conf] = verdicts[k.id];
  const pick = v === "X" || v === "Y" ? (v === k.leftIs ? L : R) : v;
  return { ...k, pick, conf };
});
const tally = (rs) => {
  const t = { [L]: 0, [R]: 0, TIE: 0, NEITHER: 0 };
  for (const r of rs) t[r.pick]++;
  return t;
};
const show = (label, rs) => {
  const t = tally(rs);
  const d = t[L] + t[R];
  console.log(`${label}: n=${rs.length}  ${L} ${t[L]}  ${R} ${t[R]}  tie ${t.TIE}  neither ${t.NEITHER}  (${L} share of decided ${((100 * t[L]) / d).toFixed(0)}%)`);
};
show("all", rows);
show("high confidence", rows.filter((r) => r.conf === "高"));
const decided = rows.filter((r) => r.pick === L || r.pick === R);
const n = decided.length;
const a = decided.filter((r) => r.pick === L).length;
const choose = (n, k) => {
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
  return c;
};
let p = 0;
for (let k = 0; k <= Math.min(a, n - a); k++) p += choose(n, k);
console.log(`sign test: ${a}/${n} for ${L}, two-sided p = ${Math.min(1, (2 * p) / 2 ** n).toFixed(4)}`);
for (const side of ["L", "R"]) {
  console.log(`\nby ${side === "L" ? L : R} group:`);
  const by = new Map();
  for (const r of rows) by.set(r[side], [...(by.get(r[side]) ?? []), r]);
  for (const [g, rs] of [...by].sort((x, y) => Number(x[0].slice(1)) - Number(y[0].slice(1)))) {
    const t = tally(rs);
    console.log(`  ${g}: n=${rs.length}  ${L} ${t[L]}  ${R} ${t[R]}  tie ${t.TIE}  neither ${t.NEITHER}`);
  }
}
