import { sqlite } from "@/DB/Client";

interface TraceEntry {
  provider: string;
  success: boolean;
  error?: string;
  durationMs?: number;
  category?: string;
}

interface Row {
  trace: string;
  fulltextSource: string | null;
}

function normalizeProvider(raw: string): string {
  if (raw === "download" || raw === "cross_library" || raw === "fulltext") return raw;
  // fulltext:https://api.springernature.com/... → springernature_api
  if (raw.includes("api.springernature.com")) return "springernature_api";
  if (raw.includes("nature.com/articles")) return "nature_html";
  if (raw.includes("frontiersin.org")) return "frontiers_html";
  if (raw.includes("onlinelibrary.wiley.com") || raw.includes("advanced.onlinelibrary.wiley.com") || raw.includes("analyticalsciencejournals.onlinelibrary.wiley.com") || raw.includes("chemistry-europe.onlinelibrary.wiley.com")) return "wiley_html";
  if (raw.includes("journals.plos.org")) return "plos_html";
  if (raw.includes("arxiv.org")) return "arxiv_html";
  if (raw.includes("link.springer.com")) return "springer_html";
  if (raw.includes("sciencedirect.com")) return "elsevier_html";
  if (raw.includes("pmc.ncbi.nlm.nih.gov")) return "pmc_html";
  if (raw.includes("scihub") || raw.includes("sci-hub")) return "scihub";
  if (raw.startsWith("fulltext:")) return "other_html:" + new URL(raw.replace("fulltext:", "")).hostname;
  return raw;
}

const rows = sqlite
  .prepare("SELECT acquisition_trace as trace, fulltext_source as fulltextSource FROM works WHERE acquisition_trace IS NOT NULL")
  .all() as Row[];

console.log("Papers with acquisition_trace: " + rows.length);

const stats = new Map<string, { success: number; fail: number; totalMs: number; errors: Map<string, number> }>();

for (const row of rows) {
  let entries: TraceEntry[];
  try {
    entries = JSON.parse(row.trace);
  } catch {
    continue;
  }
  for (const e of entries) {
    const provider = normalizeProvider(e.provider);
    const s = stats.get(provider) ?? { success: 0, fail: 0, totalMs: 0, errors: new Map() };
    if (e.success) s.success++;
    else {
      s.fail++;
      if (e.category) s.errors.set(e.category, (s.errors.get(e.category) ?? 0) + 1);
    }
    if (e.durationMs) s.totalMs += e.durationMs;
    stats.set(provider, s);
  }
}

console.log("\n=== Provider Reliability ===");
console.log(
  "Provider".padEnd(25) +
    "Success".padEnd(10) +
    "Fail".padEnd(10) +
    "Rate".padEnd(10) +
    "Avg ms".padEnd(10) +
    "Total",
);
for (const [p, s] of [...stats.entries()].sort((a, b) => b[1].success + b[1].fail - (a[1].success + a[1].fail))) {
  const total = s.success + s.fail;
  const rate = total > 0 ? ((s.success / total) * 100).toFixed(0) + "%" : "-";
  const avgMs = total > 0 ? Math.round(s.totalMs / total) : 0;
  console.log(
    p.padEnd(25) + String(s.success).padEnd(10) + String(s.fail).padEnd(10) + rate.padEnd(10) + String(avgMs).padEnd(10) + total,
  );
}

console.log("\n=== Error Categories by Provider ===");
for (const [p, s] of [...stats.entries()].sort((a, b) => b[1].fail - a[1].fail)) {
  if (s.errors.size === 0) continue;
  console.log(p + ":");
  for (const [cat, cnt] of [...s.errors.entries()].sort((a, b) => b[1] - a[1])) {
    console.log("  " + cat.padEnd(30) + cnt);
  }
}

const srcCount = new Map<string, number>();
for (const row of sqlite
  .prepare("SELECT fulltext_source as src FROM works WHERE fulltext_source IS NOT NULL")
  .all() as Array<{ src: string }>) {
  srcCount.set(row.src, (srcCount.get(row.src) ?? 0) + 1);
}
console.log("\n=== Fulltext Source Breakdown ===");
for (const [src, cnt] of [...srcCount.entries()].sort((a, b) => b[1] - a[1])) {
  console.log("  " + src.padEnd(25) + cnt);
}

const totalWorks = (sqlite.prepare("SELECT COUNT(*) as c FROM works").get() as { c: number }).c;
const withFulltext = (
  sqlite.prepare("SELECT COUNT(*) as c FROM works WHERE embedding_status = 'ready'").get() as { c: number }
).c;
console.log("\n=== Overall ===");
console.log("Total works: " + totalWorks);
console.log("With acquisition trace: " + rows.length);
console.log("With fulltext (embedding ready): " + withFulltext);
console.log("Fulltext rate: " + (totalWorks > 0 ? ((withFulltext / totalWorks) * 100).toFixed(0) + "%" : "-"));
