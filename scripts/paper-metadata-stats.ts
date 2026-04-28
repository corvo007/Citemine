import { sqlite } from "@/DB/Client";

// Paper type distribution
console.log("=== Paper Type Distribution ===");
const typeRows = sqlite.prepare(
  "SELECT paper_type as t, COUNT(*) as c FROM works GROUP BY paper_type ORDER BY c DESC"
).all() as Array<{ t: string | null; c: number }>;
const totalWorks = typeRows.reduce((sum, r) => sum + r.c, 0);
for (const r of typeRows) {
  const pct = (r.c / totalWorks * 100).toFixed(0);
  console.log("  " + (r.t ?? "NULL").padEnd(30) + String(r.c).padEnd(8) + pct + "%");
}

// Open Access distribution
console.log("\n=== Open Access Distribution ===");
const oaRows = sqlite.prepare(
  "SELECT is_open_access as oa, COUNT(*) as c FROM works GROUP BY is_open_access ORDER BY c DESC"
).all() as Array<{ oa: number | null; c: number }>;
for (const r of oaRows) {
  const label = r.oa === 1 ? "Open Access" : r.oa === 0 ? "Not OA" : "Unknown";
  const pct = (r.c / totalWorks * 100).toFixed(0);
  console.log("  " + label.padEnd(20) + String(r.c).padEnd(8) + pct + "%");
}

// Paper type × OA cross-tab
console.log("\n=== Paper Type × Open Access ===");
const crossRows = sqlite.prepare(
  "SELECT paper_type as t, is_open_access as oa, COUNT(*) as c FROM works GROUP BY paper_type, is_open_access ORDER BY c DESC"
).all() as Array<{ t: string | null; oa: number | null; c: number }>;
for (const r of crossRows.slice(0, 20)) {
  const oaLabel = r.oa === 1 ? "OA" : r.oa === 0 ? "closed" : "unknown";
  console.log("  " + (r.t ?? "NULL").padEnd(25) + oaLabel.padEnd(10) + r.c);
}

// Language distribution
console.log("\n=== Language Distribution ===");
const langRows = sqlite.prepare(
  "SELECT language as lang, COUNT(*) as c FROM works GROUP BY language ORDER BY c DESC LIMIT 15"
).all() as Array<{ lang: string | null; c: number }>;
for (const r of langRows) {
  const pct = (r.c / totalWorks * 100).toFixed(0);
  console.log("  " + (r.lang ?? "NULL").padEnd(15) + String(r.c).padEnd(8) + pct + "%");
}

// Per-provider paper type mapping (check normalization)
console.log("\n=== Paper Type by Source Provider ===");
const srcTypeRows = sqlite.prepare(`
  SELECT sources, paper_type FROM works
  WHERE sources IS NOT NULL AND paper_type IS NOT NULL
`).all() as Array<{ sources: string; paper_type: string }>;

const providerTypeMap = new Map<string, Map<string, number>>();
for (const row of srcTypeRows) {
  try {
    const srcs: string[] = JSON.parse(row.sources);
    for (const s of srcs) {
      const tm = providerTypeMap.get(s) ?? new Map();
      tm.set(row.paper_type, (tm.get(row.paper_type) ?? 0) + 1);
      providerTypeMap.set(s, tm);
    }
  } catch {}
}
for (const [provider, types] of [...providerTypeMap.entries()].sort()) {
  const entries = [...types.entries()].sort((a, b) => b[1] - a[1]);
  console.log("  " + provider + ":");
  for (const [t, c] of entries) {
    console.log("    " + t.padEnd(25) + c);
  }
}

console.log("\n=== Summary ===");
console.log("Total works: " + totalWorks);
const withType = typeRows.filter(r => r.t != null).reduce((sum, r) => sum + r.c, 0);
const withOA = oaRows.filter(r => r.oa != null).reduce((sum, r) => sum + r.c, 0);
const withLang = langRows.filter(r => r.lang != null).reduce((sum, r) => sum + r.c, 0);
console.log("With paperType: " + withType + " (" + (withType/totalWorks*100).toFixed(0) + "%)");
console.log("With isOpenAccess: " + withOA + " (" + (withOA/totalWorks*100).toFixed(0) + "%)");
console.log("With language: " + withLang + " (" + (withLang/totalWorks*100).toFixed(0) + "%)");
