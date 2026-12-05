// Unblind the four judge batches against key.json: per paper, did the judge prefer grouping A or B.
import { readFileSync } from "node:fs";
const dir = new URL(".", import.meta.url).pathname;
const key = JSON.parse(readFileSync(dir + "key.json", "utf8"));
const verdicts = Object.assign(
  {},
  ...[1, 2, 3, 4].map((b) => JSON.parse(readFileSync(`${dir}verdicts-${b}.json`, "utf8"))),
);
const tally = (rows) => {
  const t = { A: 0, B: 0, TIE: 0, NEITHER: 0 };
  for (const r of rows) t[r.pick]++;
  return t;
};
const rows = key.map((k) => {
  const [v, conf] = verdicts[k.id];
  const pick = v === "X" || v === "Y" ? (v === k.aIs ? "A" : "B") : v;
  return { ...k, pick, conf };
});
const show = (label, rs) => {
  const t = tally(rs);
  const decided = t.A + t.B;
  console.log(
    `${label}: n=${rs.length}  A ${t.A}  B ${t.B}  tie ${t.TIE}  neither ${t.NEITHER}` +
      (decided > 0 ? `  (A share of decided ${((100 * t.A) / decided).toFixed(0)}%)` : ""),
  );
};
show("all", rows);
show("high confidence", rows.filter((r) => r.conf === "高"));
show("high+medium", rows.filter((r) => r.conf !== "低"));
// Exact two-sided sign test on decided verdicts.
const decided = rows.filter((r) => r.pick === "A" || r.pick === "B");
const n = decided.length;
const a = decided.filter((r) => r.pick === "A").length;
const choose = (n, k) => {
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
  return c;
};
let p = 0;
const lo = Math.min(a, n - a);
for (let k = 0; k <= lo; k++) p += choose(n, k);
p = Math.min(1, (2 * p) / 2 ** n);
console.log(`sign test on decided: ${a}/${n} for A, two-sided p = ${p.toFixed(4)}`);

console.log("\nby A group (where the disputed paper sat in A):");
const byA = new Map();
for (const r of rows) byA.set(r.A, [...(byA.get(r.A) ?? []), r]);
for (const [g, rs] of [...byA].sort((x, y) => Number(x[0].slice(1)) - Number(y[0].slice(1)))) {
  const t = tally(rs);
  console.log(`  ${g}: n=${rs.length}  A ${t.A}  B ${t.B}  tie ${t.TIE}  neither ${t.NEITHER}`);
}
console.log("\nby B group:");
const byB = new Map();
for (const r of rows) byB.set(r.B, [...(byB.get(r.B) ?? []), r]);
for (const [g, rs] of [...byB].sort((x, y) => Number(x[0].slice(1)) - Number(y[0].slice(1)))) {
  const t = tally(rs);
  console.log(`  ${g}: n=${rs.length}  A ${t.A}  B ${t.B}  tie ${t.TIE}  neither ${t.NEITHER}`);
}
console.log("\nhigh-confidence verdicts for B:");
for (const r of rows.filter((r) => r.pick === "B" && r.conf === "高")) console.log(`  ${r.id} ${r.A}->${r.B} ${r.title.slice(0, 100)}`);
console.log("\nhigh-confidence verdicts for A:");
for (const r of rows.filter((r) => r.pick === "A" && r.conf === "高")) console.log(`  ${r.id} ${r.A}<-${r.B} ${r.title.slice(0, 100)}`);
