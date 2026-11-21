/**
 * Time local PDF extraction stage by stage through the production path (OCR adapter → extraction
 * thread → docext), and write the run as a trace. Prints each PDF's page count, characters and
 * stage totals, then the per-page cost of every stage across the run.
 *
 * Usage:
 *   npx tsx scripts/time-local-extraction.ts [--rounds N] <pdf path | content hash prefix> ...
 *
 * The first PDF of the run also loads the models (ocr:warm_up, ~12 s on CoreML); run two rounds to
 * see the warm numbers. Traces: ${DATA_DIR}/traces/ocr-bench-<time>.trace*.json (open in Perfetto).
 */

import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { DATA_DIR } from "@/DB/Client";
import { initLogger } from "@/Lib/Logger";
import { createTracer, PID, writeTraceFiles, type TraceSpan } from "@/Lib/Pipeline/Tracer";
import { adapter, stopLocalExtractor } from "@/Providers/OCR/LocalExtractorThread";
import { localDoclingProviderSchema } from "@/Types/ProviderSettings";

/**
 * Stages inside ocr:page. The page span minus them is the TypeScript assembly, less whatever ran in
 * parallel: the next page's layout detection overlaps this page's tables and images, so the
 * difference goes negative when that overlap exceeds the assembly.
 */
const PAGE_LEAVES = ["ocr:page_text", "ocr:text_repair", "ocr:layout", "ocr:tatr", "ocr:table_build", "ocr:image_ops"];
const DOCUMENT_STAGES = ["ocr:warm_up", "ocr:preflight", "ocr:post_process"];

function parseArgs(argv: string[]): { rounds: number; inputs: string[] } {
  let rounds = 1;
  const inputs: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--rounds") rounds = Number(argv[++i]);
    else if (a != null) inputs.push(a);
  }
  if (inputs.length === 0 || !Number.isInteger(rounds) || rounds < 1) {
    throw new Error("usage: time-local-extraction.ts [--rounds N] <pdf | content hash prefix> ...");
  }
  return { rounds, inputs };
}

function resolvePdf(input: string): string {
  if (existsSync(input)) return input;
  const dir = join(DATA_DIR, "papers");
  const match = readdirSync(dir).find((f) => f.endsWith(".pdf") && f.startsWith(input));
  if (match == null) throw new Error(`No PDF at ${input} and none in ${dir} starting with it`);
  return join(dir, match);
}

const num = (span: TraceSpan, key: string): number => {
  const v = span.attrs[key];
  return typeof v === "number" ? v : 0;
};
const ms = (v: number): string => v.toFixed(v < 10 ? 1 : 0);
const pad = (s: string, w: number): string => s.padStart(w);

function sumBy(spans: readonly TraceSpan[], name: string): { total: number; count: number } {
  let total = 0;
  let count = 0;
  for (const s of spans) {
    if (s.name !== name || s.durationMs == null) continue;
    total += s.durationMs;
    count++;
  }
  return { total, count };
}

/** Whether a span ran inside a page span of its row (preflight extracts sample pages outside any). */
function insidePage(span: TraceSpan, pages: readonly TraceSpan[]): boolean {
  return pages.some(
    (p) => p.tid === span.tid && p.endMs != null && span.startMs >= p.startMs - 0.01 && span.startMs <= p.endMs,
  );
}

function reportStages(spans: readonly TraceSpan[], title: string): void {
  const pages = sumBy(spans, "ocr:page");
  const pageSpans = spans.filter((s) => s.name === "ocr:page");
  const inPages = spans.filter((s) => s.durationMs != null && insidePage(s, pageSpans));
  // Preflight reads some pages before the loop and the loop re-reads a few: count each page once.
  const charsByPage = new Map<string, number>();
  for (const s of spans) {
    if (s.name === "ocr:page_text") charsByPage.set(`${s.tid}:${num(s, "page")}`, num(s, "chars"));
  }
  const chars = [...charsByPage.values()].reduce((n, c) => n + c, 0);
  const pageCount = Math.max(1, pages.count);
  console.log(`\n${title}: ${pages.count} pages, ${chars} chars, ${ms(pages.total)} ms in pages`);
  console.log(
    `  ${pad("stage", 18)} ${pad("total ms", 10)} ${pad("calls", 6)} ${pad("ms/page", 9)} ${pad("share", 6)}`,
  );
  let leaves = 0;
  for (const name of PAGE_LEAVES) {
    const { total, count } = sumBy(spans, name);
    // Only the part inside pages counts against the page total; preflight's sample pages do not.
    leaves += sumBy(inPages, name).total;
    const share = pages.total > 0 ? `${((total / pages.total) * 100).toFixed(0)}%` : "-";
    console.log(
      `  ${pad(name, 18)} ${pad(ms(total), 10)} ${pad(String(count), 6)} ${pad(ms(total / pageCount), 9)} ${pad(share, 6)}`,
    );
  }
  const assembly = pages.total - leaves;
  const share = pages.total > 0 ? `${((assembly / pages.total) * 100).toFixed(0)}%` : "-";
  console.log(
    `  ${pad("page − leaves", 18)} ${pad(ms(assembly), 10)} ${pad("", 6)} ${pad(ms(assembly / pageCount), 9)} ${pad(share, 6)}`,
  );
  for (const name of DOCUMENT_STAGES) {
    const { total, count } = sumBy(spans, name);
    console.log(`  ${pad(name, 18)} ${pad(ms(total), 10)} ${pad(String(count), 6)} ${pad(ms(total / pageCount), 9)}`);
  }
}

async function main(): Promise<void> {
  const { rounds, inputs } = parseArgs(process.argv.slice(2));
  await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });
  const config = localDoclingProviderSchema.parse({ provider: "local_docling" });
  const tracer = createTracer("ocr-bench");
  const pdfs = inputs.map(resolvePdf);

  for (let round = 1; round <= rounds; round++) {
    for (const pdf of pdfs) {
      const label = `${basename(pdf).slice(0, 12)} r${round}`;
      const tid = tracer.allocateTid(PID.INGESTION, label);
      const span = tracer.startSpan("ocr:local_docling", { kind: "tool", pid: PID.INGESTION, tid });
      const started = performance.now();
      try {
        const regions = await adapter.parse(config, pdf, {
          trace: { tracer, pid: PID.INGESTION, tid, parentId: span.id },
        });
        span.setAttr("regionCount", regions.length);
        reportStages(
          tracer.getSpans().filter((s) => s.tid === tid),
          `${label}: ${regions.length} regions in ${ms(performance.now() - started)} ms`,
        );
      } catch (err) {
        span.setStatus("error");
        console.error(`${label}: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        span.end();
      }
    }
  }

  const all = tracer.getSpans().filter((s) => s.pid === PID.INGESTION);
  reportStages(all, `all ${pdfs.length} PDFs × ${rounds} rounds`);
  // Rows are allocated in run order, so the first round holds the first pdfs.length tids.
  if (rounds > 1)
    reportStages(
      all.filter((s) => s.tid > pdfs.length),
      `rounds 2..${rounds} only (models warm)`,
    );
  writeTraceFiles(`ocr-bench-${new Date().toISOString().replace(/[:.]/g, "-")}`, tracer);
  await stopLocalExtractor();
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
