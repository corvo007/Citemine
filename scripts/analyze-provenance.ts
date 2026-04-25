/**
 * Provenance analysis script — consumes `provenance:funnel` events from trace files
 * and prints 3 markdown tables:
 *   1. Provider survival funnel (returned → unique → filter → topN → ingest → evidence)
 *   2. Failure category distribution (per publisher domain)
 *   3. Provider paper-feature distribution (year, quartile, abstract coverage, etc.)
 *
 * Usage:
 *   npx tsx scripts/analyze-provenance.ts                     # latest 20 traces
 *   npx tsx scripts/analyze-provenance.ts --all               # every trace file
 *   npx tsx scripts/analyze-provenance.ts --single <path>     # one trace
 *   npx tsx scripts/analyze-provenance.ts --limit 50          # latest N
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, basename } from "node:path";
import { z } from "zod";
import type { PaperFunnelEntry } from "@/Lib/Pipeline/PaperFunnel";

const TRACE_DIR = "data/traces";

const argv = process.argv.slice(2);
const wantAll = argv.includes("--all");
const singleIdx = argv.indexOf("--single");
const singleFile = singleIdx >= 0 ? argv[singleIdx + 1] : undefined;
const limitIdx = argv.indexOf("--limit");
const limit = limitIdx >= 0 ? parseInt(argv[limitIdx + 1] ?? "20", 10) : 20;

// ── Trace event schemas ─────────────────────────────────────────

const traceEventSchema = z
  .object({
    ph: z.string().optional(),
    name: z.string().optional(),
    args: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

const traceFileSchema = z.object({
  traceEvents: z.array(traceEventSchema),
});

// ── Per-trace funnel extraction ─────────────────────────────────

interface TraceData {
  file: string;
  funnel: PaperFunnelEntry[];
  // Per-provider returned counts (from `search:<provider>` spans)
  providerReturned: Map<string, { returned: number; durationMs: number }>;
}

function loadTrace(path: string): TraceData | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf-8"));
  } catch (err) {
    console.warn(`Skipping ${path}: parse error (${(err as Error).message})`);
    return null;
  }
  const parsed = traceFileSchema.safeParse(raw);
  if (!parsed.success) {
    console.warn(`Skipping ${path}: schema mismatch`);
    return null;
  }

  let funnel: PaperFunnelEntry[] = [];
  const providerReturned = new Map<string, { returned: number; durationMs: number }>();

  for (const ev of parsed.data.traceEvents) {
    if (ev.name === "provenance:funnel" && ev.args != null) {
      const entries = ev.args["entries"];
      if (Array.isArray(entries)) {
        funnel = entries.filter(
          (e): e is PaperFunnelEntry =>
            typeof e === "object" && e != null && typeof (e as Record<string, unknown>).key === "string",
        );
      }
    }
    // Capture per-provider duration + returned from completed search spans
    if (typeof ev.name === "string" && ev.name.startsWith("search:") && ev.ph === "X" && ev.args != null) {
      const provider = ev.name.slice("search:".length);
      const returned = typeof ev.args["resultCount"] === "number" ? ev.args["resultCount"] : (ev.args["returned"] as number) ?? 0;
      const durationMicros = (ev as { dur?: number }).dur ?? 0;
      const existing = providerReturned.get(provider) ?? { returned: 0, durationMs: 0 };
      existing.returned += returned;
      existing.durationMs += durationMicros / 1000;
      providerReturned.set(provider, existing);
    }
  }

  if (funnel.length === 0) return null; // Trace doesn't contain provenance data
  return { file: path, funnel, providerReturned };
}

// ── Aggregation ─────────────────────────────────────────────────

interface ProviderFunnelRow {
  provider: string;
  returnedRaw: number; // sum of `returned` from search spans
  uniquePapers: number; // distinct funnel entries this provider contributed to
  uniqueExclusive: number; // funnel entries where sources === [provider]
  postFilter: number; // entries surviving metadata_filter
  inTopN: number; // entries with inTopCandidates === true
  acquired: number; // acquisitionStatus === "success"
  withChunks: number; // ingestedChunkCount > 0
  inEvidence: number; // evidenceChunkCount > 0
  totalDurationMs: number;
}

function aggregateByProvider(traces: TraceData[]): ProviderFunnelRow[] {
  const acc = new Map<string, ProviderFunnelRow>();
  const get = (provider: string): ProviderFunnelRow => {
    let row = acc.get(provider);
    if (row == null) {
      row = {
        provider,
        returnedRaw: 0,
        uniquePapers: 0,
        uniqueExclusive: 0,
        postFilter: 0,
        inTopN: 0,
        acquired: 0,
        withChunks: 0,
        inEvidence: 0,
        totalDurationMs: 0,
      };
      acc.set(provider, row);
    }
    return row;
  };

  for (const trace of traces) {
    for (const [provider, stats] of trace.providerReturned) {
      const row = get(provider);
      row.returnedRaw += stats.returned;
      row.totalDurationMs += stats.durationMs;
    }

    for (const entry of trace.funnel) {
      const exclusiveProvider = entry.sources.length === 1 ? entry.sources[0] : null;
      for (const provider of entry.sources) {
        const row = get(provider);
        row.uniquePapers++;
        if (exclusiveProvider === provider) row.uniqueExclusive++;
        if (entry.death !== "metadata_filter") row.postFilter++;
        if (entry.inTopCandidates) row.inTopN++;
        if (entry.acquisitionStatus === "success") row.acquired++;
        if ((entry.ingestedChunkCount ?? 0) > 0) row.withChunks++;
        if ((entry.evidenceChunkCount ?? 0) > 0) row.inEvidence++;
      }
    }
  }
  return [...acc.values()].sort((a, b) => b.uniquePapers - a.uniquePapers);
}

interface FailureRow {
  publisher: string;
  byCategory: Record<string, number>;
  total: number;
}

function aggregateFailures(traces: TraceData[]): FailureRow[] {
  const acc = new Map<string, FailureRow>();
  for (const trace of traces) {
    for (const entry of trace.funnel) {
      if (entry.acquisitionStatus !== "failed") continue;
      const publisher = entry.publisherDomain ?? "unknown";
      let row = acc.get(publisher);
      if (row == null) {
        row = { publisher, byCategory: {}, total: 0 };
        acc.set(publisher, row);
      }
      const cat = entry.acquisitionErrorCategory ?? "unknown";
      row.byCategory[cat] = (row.byCategory[cat] ?? 0) + 1;
      row.total++;
    }
  }
  return [...acc.values()].sort((a, b) => b.total - a.total);
}

interface FeatureRow {
  provider: string;
  papers: number;
  avgYear: number | null;
  pctQ1: number;
  avgCitations: number;
  pctHasAbstract: number;
  pctHasFulltextUrl: number;
}

function aggregateFeatures(traces: TraceData[]): FeatureRow[] {
  const acc = new Map<
    string,
    { papers: number; yearSum: number; yearCount: number; q1: number; citationSum: number; withAbstract: number; ftUrl: number }
  >();
  for (const trace of traces) {
    for (const entry of trace.funnel) {
      for (const provider of entry.sources) {
        let agg = acc.get(provider);
        if (agg == null) {
          agg = { papers: 0, yearSum: 0, yearCount: 0, q1: 0, citationSum: 0, withAbstract: 0, ftUrl: 0 };
          acc.set(provider, agg);
        }
        agg.papers++;
        if (entry.year != null) {
          agg.yearSum += entry.year;
          agg.yearCount++;
        }
        if (entry.hasQuartile) agg.q1++;
        if (entry.citationCount != null) agg.citationSum += entry.citationCount;
        if (entry.abstractFromProviders.includes(provider)) agg.withAbstract++;
        if (entry.fulltextUrlFromProviders.includes(provider)) agg.ftUrl++;
      }
    }
  }
  const rows: FeatureRow[] = [];
  for (const [provider, agg] of acc) {
    rows.push({
      provider,
      papers: agg.papers,
      avgYear: agg.yearCount > 0 ? Math.round(agg.yearSum / agg.yearCount) : null,
      pctQ1: agg.papers > 0 ? +((agg.q1 / agg.papers) * 100).toFixed(1) : 0,
      avgCitations: agg.papers > 0 ? Math.round(agg.citationSum / agg.papers) : 0,
      pctHasAbstract: agg.papers > 0 ? +((agg.withAbstract / agg.papers) * 100).toFixed(1) : 0,
      pctHasFulltextUrl: agg.papers > 0 ? +((agg.ftUrl / agg.papers) * 100).toFixed(1) : 0,
    });
  }
  return rows.sort((a, b) => b.papers - a.papers);
}

// ── Markdown rendering ──────────────────────────────────────────

function pct(num: number, denom: number): string {
  if (denom === 0) return "—";
  return `${((num / denom) * 100).toFixed(1)}%`;
}

function renderProviderFunnel(rows: ProviderFunnelRow[]): string {
  const header = "| Provider | Returned | Unique | Exclusive | →Filter | →TopN | →Acquired | →Chunks | →Evidence | Survival% | AvgMs/run |";
  const sep = "|----------|---------:|-------:|----------:|--------:|------:|----------:|--------:|----------:|----------:|----------:|";
  const lines = rows.map((r) => {
    const survival = pct(r.inEvidence, r.uniquePapers);
    const avgMs = r.uniquePapers > 0 ? Math.round(r.totalDurationMs) : 0;
    return `| ${r.provider} | ${r.returnedRaw} | ${r.uniquePapers} | ${r.uniqueExclusive} | ${r.postFilter} | ${r.inTopN} | ${r.acquired} | ${r.withChunks} | ${r.inEvidence} | ${survival} | ${avgMs} |`;
  });
  return [header, sep, ...lines].join("\n");
}

function renderFailures(rows: FailureRow[]): string {
  const allCategories = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r.byCategory)) allCategories.add(k);
  const cats = [...allCategories].sort();
  const header = `| Publisher | ${cats.join(" | ")} | Total |`;
  const sep = `|-----------|${cats.map(() => "------:").join("|")}|------:|`;
  const lines = rows.map((r) => {
    const cells = cats.map((c) => String(r.byCategory[c] ?? 0));
    return `| ${r.publisher} | ${cells.join(" | ")} | ${r.total} |`;
  });
  return [header, sep, ...lines].join("\n");
}

function renderFeatures(rows: FeatureRow[]): string {
  const header = "| Provider | Papers | AvgYear | %WithQuartile | AvgCitations | %HasAbstract | %HasFulltextUrl |";
  const sep = "|----------|-------:|--------:|--------------:|-------------:|-------------:|----------------:|";
  const lines = rows.map(
    (r) =>
      `| ${r.provider} | ${r.papers} | ${r.avgYear ?? "—"} | ${r.pctQ1.toFixed(1)}% | ${r.avgCitations} | ${r.pctHasAbstract.toFixed(1)}% | ${r.pctHasFulltextUrl.toFixed(1)}% |`,
  );
  return [header, sep, ...lines].join("\n");
}

// ── Main ─────────────────────────────────────────────────────────

function selectTraceFiles(): string[] {
  if (singleFile != null) return [singleFile];
  const all = readdirSync(TRACE_DIR)
    .filter((f) => f.endsWith(".trace.json") && !f.endsWith(".trace-analysis.json"))
    .map((f) => join(TRACE_DIR, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return wantAll ? all : all.slice(0, limit);
}

function main(): void {
  const files = selectTraceFiles();
  if (files.length === 0) {
    console.error(`No trace files in ${TRACE_DIR}`);
    process.exit(1);
  }
  const loaded = files
    .map(loadTrace)
    .filter((t): t is TraceData => t != null);
  if (loaded.length === 0) {
    console.error(`No traces with provenance:funnel events found.`);
    console.error(`  Make sure to run queries with TRACE=1 — provenance is gated on tracing being enabled.`);
    process.exit(1);
  }

  const totalEntries = loaded.reduce((sum, t) => sum + t.funnel.length, 0);
  console.log(`# Provenance Analysis`);
  console.log(``);
  console.log(`Traces analyzed: **${loaded.length}** | Total funnel entries: **${totalEntries}**`);
  if (singleFile != null) console.log(`Single trace: \`${basename(singleFile)}\``);
  console.log(``);

  console.log(`## Table 1: Provider Survival Funnel`);
  console.log(``);
  console.log(`Multi-count semantics — papers with sources=["a","b"] count once for each provider.`);
  console.log(``);
  console.log(renderProviderFunnel(aggregateByProvider(loaded)));
  console.log(``);

  console.log(`## Table 2: Failure Categories by Publisher`);
  console.log(``);
  const failures = aggregateFailures(loaded);
  if (failures.length === 0) console.log(`(no acquisition failures recorded)`);
  else console.log(renderFailures(failures));
  console.log(``);

  console.log(`## Table 3: Provider Paper Features`);
  console.log(``);
  console.log(renderFeatures(aggregateFeatures(loaded)));
  console.log(``);
}

main();
