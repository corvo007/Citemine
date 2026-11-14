/**
 * 42-question retrieval regression: replay the frozen set through the production pipeline, label the
 * passages the answer reads with a blinded judge, and score the development and hard sets.
 *
 * Caliber and pass lines: docs/plans/2026-11-07-second-stage-evidence-selection.md («重建口径», 11-15).
 * The question set, its criteria and the labels live in docs/reports/assets/retrieval-regression/.
 *
 * usage (one command for a full round):
 *   npx tsx scripts/retrieval-regression.ts all [runs.json]
 * or step by step, to reuse a replay or judge elsewhere:
 *   npx tsx scripts/retrieval-regression.ts replay <runs.json> [q01,h03]
 *   npx tsx scripts/retrieval-regression.ts pool   <runs.json> <pool.json>
 *   npx tsx scripts/retrieval-regression.ts judge  <pool.json> <work dir>
 *   npx tsx scripts/retrieval-regression.ts score  <runs.json>
 *
 * Env: JUDGE_MODEL_ENTRY (default model_815ff641, gpt-6.1), JUDGE_SHARDS (default 3),
 * REPLAY_CONCURRENCY (default 3), REGRESSION_DIR (where labels.json and new labels go).
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { initLogger } from "@/Lib/Logger";
import { getSettings } from "@/Services/Settings";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { insertQuery, getQueryWithContexts } from "@/Services/Query/QueryRepository";
import type { SseWriter } from "@/Lib/Pipeline/SSE";

const REPO_DIR = join(dirname(new URL(import.meta.url).pathname), "..");
const ASSET_DIR = process.env["REGRESSION_DIR"] ?? join(REPO_DIR, "docs/reports/assets/retrieval-regression");
const QUESTIONS_PATH = join(ASSET_DIR, "questions.json");
const LABELS_PATH = join(ASSET_DIR, "labels.json");

const questionSchema = z.object({
  id: z.string(),
  set: z.enum(["dev", "hard"]),
  text: z.string(),
  criterion: z.string(),
});
const questionsSchema = z.object({ questions: z.array(questionSchema) });
type Question = z.infer<typeof questionSchema>;

const passageSchema = z.object({
  pairId: z.string(),
  contextId: z.string(),
  rank: z.number().int(),
  workId: z.string().nullable(),
  rerankScore: z.number().nullable(),
  /** The pipeline's own judge call, kept as an annotation: it never gates the metric. */
  verdict: z.enum(["direct", "partial", "none"]).nullable(),
  content: z.string(),
});
const runSchema = questionSchema.extend({
  queryId: z.string(),
  seconds: z.number(),
  error: z.string().nullable(),
  passages: z.array(passageSchema),
});
const runsSchema = z.array(runSchema);
type Run = z.infer<typeof runSchema>;

const labelSchema = z.object({ pairId: z.string(), grade: z.number().int().min(0).max(2) });
const labelsFileSchema = z.object({ model: z.string().optional(), labels: z.array(labelSchema.passthrough()) });

/** A passage's identity across runs: the question plus its text, so labels survive a re-replay. */
function pairId(questionId: string, content: string): string {
  const normalized = content.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
  return `${questionId}-${createHash("sha1").update(normalized).digest("hex").slice(0, 20)}`;
}

function loadQuestions(only?: string): Question[] {
  const all = questionsSchema.parse(JSON.parse(readFileSync(QUESTIONS_PATH, "utf8"))).questions;
  if (only == null) return all;
  const wanted = new Set(only.split(","));
  return all.filter((q) => wanted.has(q.id));
}

function loadLabels(): Map<string, number> {
  if (!existsSync(LABELS_PATH)) return new Map();
  const file = labelsFileSchema.parse(JSON.parse(readFileSync(LABELS_PATH, "utf8")));
  return new Map(file.labels.map((l) => [l.pairId, l.grade]));
}

// ── replay ────────────────────────────────────────────────────

/** One question through the live local list-only pipeline, then its stored passages and judge calls. */
async function replayOne(question: Question): Promise<Run> {
  const queryId = `regress-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const startedAt = Date.now();
  const write: SseWriter = () => {};
  let error: string | null = null;
  insertQuery(queryId, question.text, "local", null, "all", true, [], "balanced");
  try {
    await executeQuery(
      queryId,
      question.text,
      "local",
      undefined,
      undefined,
      write,
      null,
      undefined,
      true,
      undefined,
      "all",
    );
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const stored = getQueryWithContexts(queryId);
  const passages = (stored?.contexts ?? [])
    .filter((ctx) => ctx.rank != null && ctx.id.startsWith("ctx-"))
    .map((ctx) => {
      const content = ctx.sourceText ?? ctx.summary;
      return passageSchema.parse({
        pairId: pairId(question.id, content),
        contextId: ctx.id,
        rank: ctx.rank,
        workId: ctx.workId,
        rerankScore: ctx.rerankScore,
        verdict: ctx.rationale?.relevance ?? null,
        content,
      });
    })
    .sort((a, b) => a.rank - b.rank);
  const run: Run = {
    ...question,
    queryId,
    seconds: Math.round((Date.now() - startedAt) / 100) / 10,
    error,
    passages,
  };
  const judged = passages.filter((p) => p.verdict != null).length;
  console.log(
    `${question.id}: ${passages.length} passages, ${judged} judged, ${run.seconds}s${error != null ? `, error: ${error}` : ""}`,
  );
  return run;
}

async function replay(outPath: string, only?: string): Promise<Run[]> {
  const questions = loadQuestions(only);
  const concurrency = Number(process.env["REPLAY_CONCURRENCY"] ?? 3);
  console.log(`replaying ${questions.length} questions, ${concurrency} at a time`);
  const queue = [...questions];
  const runs: Run[] = [];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next != null; next = queue.shift()) {
      runs.push(await replayOne(next));
      writeFileSync(outPath, JSON.stringify(runsSchema.parse(runs), null, 1) + "\n");
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  runs.sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(outPath, JSON.stringify(runsSchema.parse(runs), null, 1) + "\n");
  console.log(`saved ${outPath}`);
  return runs;
}

// ── judge pool ────────────────────────────────────────────────

/** The passages the metric needs and no label covers yet, in the blinded judge's input shape. */
function buildPool(runs: Run[], poolPath: string): number {
  const labels = loadLabels();
  const settings = getSettings();
  const measured = settings.retrieval.answerPassages;
  const queries = runs
    .map((run) => ({
      queryId: run.id,
      question: run.text,
      criterion: run.criterion,
      candidates: run.passages
        .slice(0, measured)
        .filter((p) => !labels.has(p.pairId))
        .map((p) => ({ pairId: p.pairId, content: p.content })),
    }))
    .filter((q) => q.candidates.length > 0);
  const count = queries.reduce((sum, q) => sum + q.candidates.length, 0);
  writeFileSync(poolPath, JSON.stringify({ queries }, null, 1) + "\n");
  console.log(
    `pool: ${count} unlabeled passages in the first ${measured} of ${queries.length} questions → ${poolPath}`,
  );
  return count;
}

/** Blind-label the pool with scripts/judge-passages.ts, sharded so a round takes minutes, not hours. */
async function judgePool(poolPath: string, outDir: string): Promise<void> {
  const pool = z
    .object({ queries: z.array(z.object({ queryId: z.string() }).passthrough()) })
    .parse(JSON.parse(readFileSync(poolPath, "utf8")));
  const shards = Math.max(1, Number(process.env["JUDGE_SHARDS"] ?? 3));
  const entry = process.env["JUDGE_MODEL_ENTRY"] ?? "model_815ff641";
  const outPaths: string[] = [];
  const jobs = Array.from({ length: shards }, (_unused, shard) => {
    const queries = pool.queries.filter((_q, i) => i % shards === shard);
    if (queries.length === 0) return null;
    const shardPool = join(outDir, `pool_shard${shard}.json`);
    const shardOut = join(outDir, `labels_shard${shard}.json`);
    writeFileSync(shardPool, JSON.stringify({ queries }, null, 1) + "\n");
    outPaths.push(shardOut);
    return promisify(execFile)("npx", ["tsx", "scripts/judge-passages.ts", shardPool, shardOut, entry], {
      cwd: REPO_DIR,
      env: { ...process.env, JUDGE_NO_TEMPERATURE: "1" },
      maxBuffer: 64 * 1024 * 1024,
    });
  }).filter((job): job is Promise<{ stdout: string; stderr: string }> => job != null);
  const results = await Promise.allSettled(jobs);
  for (const [i, result] of results.entries())
    if (result.status === "rejected") console.error(`judge shard ${i} failed: ${String(result.reason)}`);
  // Merge whatever landed into the tracked labels file; a shard that failed mid-way still wrote its labels.
  const merged = loadLabels();
  const rows = new Map<string, z.infer<typeof labelSchema>>();
  if (existsSync(LABELS_PATH))
    for (const row of labelsFileSchema.parse(JSON.parse(readFileSync(LABELS_PATH, "utf8"))).labels)
      rows.set(row.pairId, row);
  let added = 0;
  for (const path of outPaths) {
    if (!existsSync(path)) continue;
    for (const row of labelsFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).labels) {
      if (merged.has(row.pairId)) continue;
      rows.set(row.pairId, row);
      added++;
    }
  }
  writeFileSync(
    LABELS_PATH,
    JSON.stringify({ judge: process.env["JUDGE_MODEL_LABEL"] ?? entry, labels: [...rows.values()] }, null, 1) + "\n",
  );
  console.log(`labels: +${added} → ${rows.size} total in ${LABELS_PATH}`);
}

// ── score ─────────────────────────────────────────────────────

interface SetScore {
  questions: number;
  measuredPassages: number;
  labeled: number;
  directRate: number | null;
  directPapers: number;
  baselineDirectRate: number | null;
  baselineDirectPapers: number;
  /** Judge-called direct passages that carry a label, and how many of those are grade 2. */
  verdictDirectLabeled: number;
  verdictDirectGrade2: number;
}

function emptyScore(): SetScore {
  return {
    questions: 0,
    measuredPassages: 0,
    labeled: 0,
    directRate: null,
    directPapers: 0,
    baselineDirectPapers: 0,
    baselineDirectRate: null,
    verdictDirectLabeled: 0,
    verdictDirectGrade2: 0,
  };
}

function score(runs: Run[]): void {
  const labels = loadLabels();
  const measuredCount = getSettings().retrieval.answerPassages;
  const totals: Record<string, SetScore> = { dev: emptyScore(), hard: emptyScore(), all: emptyScore() };
  const sums: Record<string, { grade2: number; labeled: number; bGrade2: number; bLabeled: number }> = {
    dev: { grade2: 0, labeled: 0, bGrade2: 0, bLabeled: 0 },
    hard: { grade2: 0, labeled: 0, bGrade2: 0, bLabeled: 0 },
    all: { grade2: 0, labeled: 0, bGrade2: 0, bLabeled: 0 },
  };
  const rows: string[] = [];
  for (const run of runs) {
    const measured = run.passages.slice(0, measuredCount);
    const baseline = run.passages.slice(0, 10);
    const graded = (passages: typeof measured) =>
      passages.map((p) => ({ p, grade: labels.get(p.pairId) })).filter((x) => x.grade != null);
    const m = graded(measured);
    const b = graded(baseline);
    const directPapers = new Set(m.filter((x) => x.grade === 2).map((x) => x.p.workId ?? x.p.contextId)).size;
    const baselinePapers = new Set(b.filter((x) => x.grade === 2).map((x) => x.p.workId ?? x.p.contextId)).size;
    const rate = m.length > 0 ? m.filter((x) => x.grade === 2).length / m.length : null;
    rows.push(
      `${run.id} ${run.set.padEnd(4)} listed ${String(run.passages.length).padStart(3)} measured ${String(measured.length).padStart(2)} labeled ${String(m.length).padStart(2)} direct ${rate != null ? `${(rate * 100).toFixed(1)}%` : "—"} papers ${directPapers} (top10 ${baselinePapers})${run.error != null ? ` ERROR ${run.error}` : ""}`,
    );
    for (const key of [run.set, "all"]) {
      const t = totals[key];
      const s = sums[key];
      if (t == null || s == null) continue;
      t.questions++;
      t.measuredPassages += measured.length;
      t.labeled += m.length;
      t.directPapers += directPapers;
      t.baselineDirectPapers += baselinePapers;
      t.verdictDirectLabeled += m.filter((x) => x.p.verdict === "direct").length;
      t.verdictDirectGrade2 += m.filter((x) => x.p.verdict === "direct" && x.grade === 2).length;
      s.grade2 += m.filter((x) => x.grade === 2).length;
      s.labeled += m.length;
      s.bGrade2 += b.filter((x) => x.grade === 2).length;
      s.bLabeled += b.length;
    }
  }
  for (const key of Object.keys(totals)) {
    const t = totals[key];
    const s = sums[key];
    if (t == null || s == null) continue;
    t.directRate = s.labeled > 0 ? s.grade2 / s.labeled : null;
    t.baselineDirectRate = s.bLabeled > 0 ? s.bGrade2 / s.bLabeled : null;
  }
  console.log(rows.join("\n"));
  console.log(`\nmeasured set = the first ${measuredCount} passages in rerank order (what the answer reads)`);
  for (const [key, t] of Object.entries(totals)) {
    if (t.questions === 0) continue;
    const pct = (v: number | null) => (v != null ? `${(v * 100).toFixed(1)}%` : "—");
    console.log(
      [
        `${key.padEnd(4)} n=${t.questions}`,
        `direct rate ${pct(t.directRate)} (top10 baseline ${pct(t.baselineDirectRate)})`,
        `direct papers ${(t.directPapers / t.questions).toFixed(2)}/question (top10 ${(t.baselineDirectPapers / t.questions).toFixed(2)})`,
        `label coverage ${t.labeled}/${t.measuredPassages}`,
        `judge-called direct and labeled ${t.verdictDirectLabeled}, of those grade 2 ${t.verdictDirectLabeled > 0 ? pct(t.verdictDirectGrade2 / t.verdictDirectLabeled) : "—"}`,
      ].join("\n     "),
    );
  }
}

// ── entry ─────────────────────────────────────────────────────

await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "error" });
const [mode, arg1, arg2] = process.argv.slice(2);
const runsPath = arg1 ?? join(REPO_DIR, "data/retrieval-regression-runs.json");
if (mode === "replay") {
  await replay(runsPath, arg2);
} else if (mode === "pool") {
  if (arg2 == null) throw new Error("usage: pool <runs.json> <pool.json>");
  buildPool(runsSchema.parse(JSON.parse(readFileSync(runsPath, "utf8"))), arg2);
} else if (mode === "judge") {
  if (arg2 == null) throw new Error("usage: judge <pool.json> <work dir>");
  mkdirSync(arg2, { recursive: true });
  await judgePool(runsPath, arg2);
} else if (mode === "score") {
  score(runsSchema.parse(JSON.parse(readFileSync(runsPath, "utf8"))));
} else if (mode === "all") {
  const runs = await replay(runsPath);
  const workDir = join(dirname(runsPath), "retrieval-regression-judge");
  mkdirSync(workDir, { recursive: true });
  const poolPath = join(workDir, "pool.json");
  if (buildPool(runs, poolPath) > 0) await judgePool(poolPath, workDir);
  score(runs);
} else {
  throw new Error("usage: retrieval-regression.ts all|replay|pool|score …  (see the file header)");
}
process.exit(0);
