import { sqlite } from "@/DB/Client";

interface Row { sources: string }
const rows = sqlite.prepare("SELECT sources FROM works WHERE sources IS NOT NULL").all() as Row[];
console.log("Papers with sources field: " + rows.length);

const providerCount = new Map<string, number>();
const comboCount = new Map<string, number>();
let multiSource = 0;

for (const row of rows) {
  try {
    const srcs: string[] = JSON.parse(row.sources);
    if (srcs.length > 1) multiSource++;
    const key = srcs.sort().join(" + ");
    comboCount.set(key, (comboCount.get(key) ?? 0) + 1);
    for (const s of srcs) providerCount.set(s, (providerCount.get(s) ?? 0) + 1);
  } catch { /* skip malformed */ }
}

console.log("Multi-source papers: " + multiSource + "/" + rows.length +
  " (" + (rows.length > 0 ? (multiSource / rows.length * 100).toFixed(0) : 0) + "%)");

console.log("\n=== Per-Provider Coverage ===");
for (const [p, c] of [...providerCount.entries()].sort((a, b) => b[1] - a[1])) {
  console.log("  " + p.padEnd(25) + String(c).padEnd(8) +
    (rows.length > 0 ? (c / rows.length * 100).toFixed(0) + "%" : ""));
}

console.log("\n=== Top Source Combinations ===");
for (const [k, c] of [...comboCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
  console.log("  " + k.padEnd(55) + c);
}

// Papers with no sources
const noSources = (sqlite.prepare("SELECT COUNT(*) as c FROM works WHERE sources IS NULL").get() as {c: number}).c;
console.log("\nPapers with NO sources field: " + noSources);
