/**
 * Re-extract indexed papers with the current pipeline (dev entry point).
 * Keeps the works row and library tags; rebuilds evidence objects, retrieval views and vectors.
 * PDF works (--source pdf_ocr, the default) are re-parsed from disk; structured full-text works
 * (--source html_api) are fetched again from the publisher API / PMC / publisher page.
 *
 * Usage:
 *   npx tsx scripts/reextract-works.ts --library <id> [--source pdf_ocr|html_api] [--dry-run] [--limit N] [--out report.json]
 *   npx tsx scripts/reextract-works.ts --work <id> [--work <id> ...] [--dry-run]
 *   npx tsx scripts/reextract-works.ts --works-file ids.txt --source html_api [--demote] [--concurrency 4] [--delay-ms 1000]
 *
 * Set CITEMINE_DATA_DIR / CITEMINE_RESOURCES_DIR when running outside the checkout that owns the data.
 * --dry-run extracts (populating the OCR cache) and reports the diff without touching the database.
 *   For html_api it also stores each fetched article in a fetch cache (${DATA_DIR}/reextract-cache,
 *   keyed by the source code state, settings and work identifiers, 24 h), so the real run that
 *   follows does not fetch again. --no-cache turns it off.
 * --demote (html_api): when the re-fetch finds no full text and the stored text fails today's body
 *   gate, turn the work into an abstract-only record; without it such works are reported would_demote.
 * --concurrency works at a time (html_api 4, pdf_ocr 1). Database writes stay serial, and embeddings
 *   go through the ingestion pipeline's single flusher at the configured embedding concurrency.
 * --delay-ms minimum spacing between network fetches across all workers (html_api 1000 ms).
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { DATA_DIR, db, getLanceDb } from "@/DB/Client";
import { works, libraryWorks, retrievalViews } from "@/DB/Schema";
import { initLogger } from "@/Lib/Logger";
import { registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { BoundedQueue } from "@/Lib/Concurrency/BoundedQueue";
import { getReadTableName } from "@/Lib/Vector/EmbeddingTableRouter";
import { getSettings } from "@/Services/Settings";
import { runEmbedFlusher } from "@/Services/Ingestion/EmbedFlusher";
import { reextractWork, type ReextractResult } from "@/Services/Ingestion/Reextraction";
import type { FetchCacheOptions } from "@/Services/Ingestion/ReextractionCache";
import type { ExtractionDiff } from "@/Lib/FullText/ExtractionDiff";
import type { PendingEmbedding } from "@/Types/Retrieval";

type Source = "pdf_ocr" | "html_api";

interface Args {
  library?: string;
  workIds: string[];
  source: Source;
  dryRun: boolean;
  demote: boolean;
  cache: boolean;
  concurrency?: number;
  delayMs?: number;
  limit?: number;
  out?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { workIds: [], source: "pdf_ocr", dryRun: false, demote: false, cache: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v == null) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--library") args.library = next();
    else if (a === "--work") args.workIds.push(next());
    else if (a === "--works-file")
      args.workIds.push(
        ...readFileSync(next(), "utf8")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
      );
    else if (a === "--source") {
      const v = next();
      if (v !== "pdf_ocr" && v !== "html_api") throw new Error("--source must be pdf_ocr or html_api");
      args.source = v;
    } else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--demote") args.demote = true;
    else if (a === "--no-cache") args.cache = false;
    else if (a === "--concurrency") args.concurrency = Math.max(1, Number(next()));
    else if (a === "--delay-ms") args.delayMs = Number(next());
    else if (a === "--limit") args.limit = Number(next());
    else if (a === "--out") args.out = next();
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (args.library == null && args.workIds.length === 0)
    throw new Error("Pass --library <id>, --work <id> or --works-file <path>");
  return args;
}

function resolveWorkIds(args: Args): string[] {
  const ids = [...args.workIds];
  if (args.library != null) {
    const rows = db
      .select({ id: works.id })
      .from(libraryWorks)
      .innerJoin(works, eq(works.id, libraryWorks.workId))
      .where(and(eq(libraryWorks.libraryId, args.library), eq(works.fulltextSource, args.source)))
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
  const count = (status: ReextractResult["status"]) => results.filter((r) => r.status === status).length;
  console.log(
    `updated ${count("updated")}, dry-run ${count("dry_run")}, demoted ${count("demoted")}, ` +
      `would demote ${count("would_demote")}, skipped ${count("skipped")}`,
  );
  const sources = new Map<string, number>();
  for (const r of results) if (r.source != null) sources.set(r.source, (sources.get(r.source) ?? 0) + 1);
  if (sources.size > 0) console.log(`text sources: ${[...sources].map(([s, n]) => `${s} ${n}`).join(", ")}`);
}

/** Spaces network fetches at least `ms` apart across workers; the slot is reserved before waiting. */
function pacer(ms: number): () => Promise<void> {
  let next = 0;
  return async () => {
    const start = Math.max(Date.now(), next);
    next = start + ms;
    const wait = start - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  };
}

/** Fetch cache keyed by the committed and uncommitted state of the source trees. */
function fetchCache(): FetchCacheOptions | undefined {
  try {
    const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8" });
    const trees = ["src", "packages/docext/src"];
    const state = [git("rev-parse", ...trees.map((t) => `HEAD:${t}`)), git("diff", "HEAD", "--", ...trees)];
    state.push(git("status", "--porcelain", "--", ...trees));
    const version = createHash("sha256").update(state.join("\n")).digest("hex");
    return { dir: join(DATA_DIR, "reextract-cache"), version, maxAgeMs: 24 * 3600_000 };
  } catch (err) {
    console.warn(`Fetch cache off: cannot read the git state (${(err as Error).message})`);
    return undefined;
  }
}

/** The ingestion pipeline's embed flusher, flushing enough views per batch to use the configured
 * embedding concurrency. If it fails, abort so no further evidence is replaced without vectors. */
function startEmbedFlusher(controller: AbortController) {
  const { embedding } = getSettings();
  const flushSize = (embedding.batchSize ?? 64) * (embedding.concurrency ?? 1); // 64: the pipeline's default
  const queue = new BoundedQueue<PendingEmbedding>(flushSize * 2);
  let error: Error | null = null;
  const done = runEmbedFlusher(queue, flushSize).then((flushed) => {
    if (flushed.ok) return;
    error = flushed.error;
    controller.abort();
  });
  const finish = async (): Promise<Error | null> => {
    queue.close();
    await done;
    return error;
  };
  return { queue, finish };
}

/** Updated works with fewer vectors than retrieval views: their text is replaced, so rerun them. */
async function unembedded(workIds: string[]): Promise<string[]> {
  if (workIds.length === 0) return [];
  const table = await (await getLanceDb()).openTable(getReadTableName());
  const missing: string[] = [];
  for (const id of workIds) {
    const views = db.select({ id: retrievalViews.id }).from(retrievalViews).where(eq(retrievalViews.workId, id)).all();
    if ((await table.countRows(`workId = '${id}'`)) < views.length) missing.push(id);
  }
  return missing;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });
  registerAllProviders();
  const ids = resolveWorkIds(args);
  const structured = args.source === "html_api";
  const concurrency = args.concurrency ?? (structured ? 4 : 1);
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  const cache = structured && args.cache ? fetchCache() : undefined;
  const embed = args.dryRun ? null : startEmbedFlusher(controller);
  const pace = pacer(args.delayMs ?? (structured ? 1000 : 0));
  console.log(
    `${args.dryRun ? "Dry run" : "Re-extracting"}: ${ids.length} work(s), ${concurrency} at a time` +
      (cache != null ? ", fetch cache on" : ""),
  );

  const results = new Map<number, ReextractResult>();
  const started = Date.now();
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (!controller.signal.aborted) {
      const i = cursor++;
      const id = ids[i];
      if (id == null) return;
      await reextractOne(i, id);
    }
  };
  const reextractOne = async (i: number, id: string): Promise<void> => {
    const t = Date.now();
    try {
      const result = await reextractWork(id, {
        dryRun: args.dryRun,
        demote: args.demote,
        cache,
        embedQueue: embed?.queue,
        pace,
        signal: controller.signal,
        onStatus: (m) => console.log(`  ${id}: ${m}`),
      });
      results.set(i, result);
      const d = result.diff;
      const via = result.source != null ? ` via ${result.source}` : "";
      const summary =
        d == null
          ? (result.reason ?? "")
          : `objects ${d.before.objects}→${d.after.objects}, chars ${d.before.chars}→${d.after.chars}, unchanged ${pct(d.unchangedShare)}${via}`;
      console.log(`[${i + 1}/${ids.length}] ${id} ${result.status} (${Date.now() - t} ms) ${summary}`);
    } catch (err) {
      const reason = `error: ${(err as Error).message}`;
      results.set(i, { workId: id, title: null, status: "skipped", reason, timings: {} });
      console.log(`[${i + 1}/${ids.length}] ${id} FAILED (${Date.now() - t} ms): ${(err as Error).message}`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  const embedError = embed != null ? await embed.finish() : null;
  const ordered = [...results.entries()].sort(([a], [b]) => a - b).map(([, r]) => r);
  printSummary(ordered);
  if (ordered.length < ids.length) console.log(`Stopped early: ${ids.length - ordered.length} work(s) not started`);
  if (embedError != null) console.log(`Embedding failed: ${embedError.message}`);
  if (!args.dryRun) {
    const missing = await unembedded(ordered.filter((r) => r.status === "updated").map((r) => r.workId));
    console.log(missing.length === 0 ? "Every updated work has a vector per view" : `Missing vectors, rerun: ${missing.join(" ")}`);
  }
  console.log(`Elapsed ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (args.out != null) {
    const report = { dryRun: args.dryRun, generatedAt: new Date().toISOString(), results: ordered };
    writeFileSync(args.out, JSON.stringify(report, null, 2));
    console.log(`Report written to ${args.out}`);
  }
  if (controller.signal.aborted || embedError != null) process.exitCode = 1;
}

main()
  .then(() => process.exit())
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
