// Unblind the intrusion batches: hit rate of the intruder by level (leaf / upper), topic and confidence.
import { readFileSync } from "node:fs";
const dir = new URL(".", import.meta.url).pathname;
const key = JSON.parse(readFileSync(dir + "key.json", "utf8"));
const verdicts = Object.assign({}, ...[1, 2, 3].map((b) => JSON.parse(readFileSync(`${dir}verdicts-${b}.json`, "utf8"))));
const rows = key.filter((k) => verdicts[k.id] != null).map((k) => ({ ...k, pick: verdicts[k.id][0], conf: verdicts[k.id][1] }));
const rate = (rs) => {
  const hit = rs.filter((r) => r.pick === r.answer).length;
  return `${hit}/${rs.length} (${rs.length === 0 ? "-" : ((100 * hit) / rs.length).toFixed(0)}%)`;
};
// One-sided binomial tail against chance 1/6.
const tail = (rs) => {
  const n = rs.length;
  const k = rs.filter((r) => r.pick === r.answer).length;
  const choose = (n, k) => {
    let c = 1;
    for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
    return c;
  };
  let p = 0;
  for (let j = k; j <= n; j++) p += choose(n, j) * (1 / 6) ** j * (5 / 6) ** (n - j);
  return p;
};
console.log(`items judged: ${rows.length} of ${key.length}`);
for (const kind of ["leaf", "upper"]) {
  const rs = rows.filter((r) => r.kind === kind);
  console.log(`${kind}: ${rate(rs)}; vs chance 1/6 p = ${tail(rs).toExponential(1)}`);
  for (const topic of ["crispr", "protac"]) console.log(`  ${topic}: ${rate(rs.filter((r) => r.topic === topic))}`);
  for (const c of ["高", "中", "低"]) console.log(`  confidence ${c}: ${rate(rs.filter((r) => r.conf === c))}`);
}
console.log("\nmissed items:");
for (const r of rows.filter((r) => r.pick !== r.answer)) console.log(`  ${r.id} ${r.kind} ${r.topic} ${r.group} size ${r.size}: picked ${r.pick}, intruder ${r.answer} (${r.conf})`);
