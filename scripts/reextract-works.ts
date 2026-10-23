/**
 * Re-extract indexed PDF papers with the current extraction pipeline (dev entry point).
 * Keeps the works row and library tags; rebuilds evidence objects, retrieval views and vectors.
 *
 * Usage:
 *   npx tsx scripts/reextract-works.ts --library <id> [--dry-run] [--limit N] [--out report.json]
 *   npx tsx scripts/reextract-works.ts --work <id> [--work <id> ...] [--dry-run]
 *
 * Set CITEMINE_DATA_DIR / CITEMINE_RESOURCES_DIR when running outside the checkout that owns the data.
 * --dry-run extracts (populating the OCR cache) and reports the diff without touching the database.
 */

import { writeFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { db } from "@/DB/Client";
import { works, libraryWorks } from "@/DB/Schema";
import { initLogger } from "@/Lib/Logger";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { reextractWork, type ReextractResult } from "@/Services/Ingestion/Reextraction";
import type { ExtractionDiff } from "@/Lib/ExtractionDiff";

interface Args {
  library?: string;
  workIds: string[];
  dryRun: boolean;
  limit?: number;
  out?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { workIds: [], dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v == null) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--library") args.library = next();
    else if (a === "--work") args.workIds.push(next());
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--limit") args.limit = Number(next());
    else if (a === "--out") args.out = next();
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (args.library == null && args.workIds.length === 0) throw new Error("Pass --library <id> or --work <id>");
  return args;
}

function resolveWorkIds(args: Args): string[] {
  const ids = [...args.workIds];
  if (args.library != null) {
    const rows = db
      .select({ id: works.id })
      .from(libraryWorks)
      .innerJoin(works, eq(works.id, libraryWorks.workId))
      .where(and(eq(libraryWorks.libraryId, args.library), eq(works.fulltextSource, "pdf_ocr")))
      .orderBy(works.createdAt)
      .all();
    for (const r of rows) ids.push(r.id);
  }
  const unique = [...new Set(ids)];
  return args.limit != null ? unique.slice(0, args.limit) : unique;
}

function pct(n: number): string {
  return `${(n * 100).toFixed(0)}%`;
}

function printSummary(results: ReextractResult[]): void {
  const rows = results.filter((r) => r.diff != null);
  console.log(
    "\n| work | status | objects | chars | symbols | super/subscripts | U+FFFD | hyphen breaks | unchanged |",
  );
  console.log("|---|---|---|---|---|---|---|---|---|");
  for (const r of results) {
    const d = r.diff;
    const cell =
      d == null
        ? ["-", "-", "-", "-", "-", "-"]
        : [
            `${d.before.objects} → ${d.after.objects}`,
            `${d.before.chars} → ${d.after.chars}`,
            `${d.before.symbolChars} → ${d.after.symbolChars}`,
            `${d.before.scriptChars} → ${d.after.scriptChars}`,
            `${d.before.undecodedChars} → ${d.after.undecodedChars}`,
            `${d.before.hyphenBreaks} → ${d.after.hyphenBreaks}`,
          ];
    const unchanged = d == null ? (r.reason ?? "-") : pct(d.unchangedShare);
    console.log(`| ${r.workId} | ${r.status} | ${cell.join(" | ")} | ${unchanged} |`);
  }
  const diffs = rows.flatMap((r) => (r.diff == null ? [] : [r.diff]));
  const sum = (pick: (d: ExtractionDiff) => number) => diffs.reduce((acc, d) => acc + pick(d), 0);
  if (diffs.length > 0) {
    console.log(
      `\nTotals over ${diffs.length} papers: symbols ${sum((d) => d.before.symbolChars)} → ${sum((d) => d.after.symbolChars)}, ` +
        `super/subscripts ${sum((d) => d.before.scriptChars)} → ${sum((d) => d.after.scriptChars)}, ` +
        `U+FFFD ${sum((d) => d.before.undecodedChars)} → ${sum((d) => d.after.undecodedChars)}, ` +
        `hyphen breaks ${sum((d) => d.before.hyphenBreaks)} → ${sum((d) => d.after.hyphenBreaks)}, ` +
        `mean unchanged ${pct(sum((d) => d.unchangedShare) / diffs.length)}`,
    );
  }
  const skipped = results.filter((r) => r.status === "skipped").length;
  console.log(
    `updated ${results.filter((r) => r.status === "updated").length}, dry-run ${results.filter((r) => r.status === "dry_run").length}, skipped ${skipped}`,
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });
  registerAllProviders();
  const ids = resolveWorkIds(args);
  console.log(`${args.dryRun ? "Dry run" : "Re-extracting"}: ${ids.length} work(s)`);

  const results: ReextractResult[] = [];
  const started = Date.now();
  for (const [i, id] of ids.entries()) {
    const t = Date.now();
    try {
      const result = await reextractWork(id, { dryRun: args.dryRun, onStatus: (m) => console.log(`  ${id}: ${m}`) });
      results.push(result);
      const d = result.diff;
      const summary =
        d == null
          ? (result.reason ?? "")
          : `objects ${d.before.objects}→${d.after.objects}, symbols ${d.before.symbolChars}→${d.after.symbolChars}, unchanged ${pct(d.unchangedShare)}`;
      console.log(`[${i + 1}/${ids.length}] ${id} ${result.status} (${Date.now() - t} ms) ${summary}`);
    } catch (err) {
      results.push({
        workId: id,
        title: null,
        status: "skipped",
        reason: `error: ${(err as Error).message}`,
        timings: {},
      });
      console.log(`[${i + 1}/${ids.length}] ${id} FAILED (${Date.now() - t} ms): ${(err as Error).message}`);
    }
  }

  printSummary(results);
  console.log(`Elapsed ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (args.out != null) {
    writeFileSync(
      args.out,
      JSON.stringify({ dryRun: args.dryRun, generatedAt: new Date().toISOString(), results }, null, 2),
    );
    console.log(`Report written to ${args.out}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
