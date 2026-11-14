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
 *   npx tsx scripts/retrieval-regression.ts compare <runs.json> <previous-runs.json>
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
  /** `retrieval.answerPassages` as it stood during the replay: the measured set is frozen with the run. */
  measuredPassages: z.number().int().positive().optional(),
  passages: z.array(passageSchema),
});
const runsSchema = z.array(runSchema);
type Run = z.infer<typeof runSchema>;

const labelSchema = z.object({
  pairId: z.string(),
  grade: z.number().int().min(0).max(2),
  /** The criterion the judge was given, hashed: a rewritten criterion retires its labels (Codex review, 11-15). */
  criterionHash: z.string().optional(),
});
const labelsFileSchema = z.object({ model: z.string().optional(), labels: z.array(labelSchema.passthrough()) });

function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}

/** A passage's identity across runs: the question plus its text, so labels survive a re-replay. */
function pairId(questionId: string, content: string): string {
  return `${questionId}-${createHash("sha1").update(normalizeText(content)).digest("hex").slice(0, 20)}`;
}

/** What the judge was asked, hashed: labels are only reused while the question's criterion is unchanged. */
function criterionHash(criterion: string): string {
  return createHash("sha1").update(normalizeText(criterion)).digest("hex").slice(0, 12);
}

/** A positive integer from the environment, or the default; a malformed value is a hard error, not a silent skip. */
function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer, got ${raw}`);
  return value;
}

function loadQuestions(only?: string): Question[] {
  const all = questionsSchema.parse(JSON.parse(readFileSync(QUESTIONS_PATH, "utf8"))).questions;
  if (only == null) return all;
  const wanted = new Set(only.split(","));
  return all.filter((q) => wanted.has(q.id));
}

type LabelKey = string;
/**
 * Labels live under (passage, criterion), not passage alone: a revised criterion is judged afresh and
 * its label sits beside the old one, which stays as the record of what the old wording scored.
 */
function labelKey(passagePairId: string, hash: string | undefined): LabelKey {
  return `${passagePairId}|${hash ?? "legacy"}`;
}

function loadLabels(): Map<LabelKey, number> {
  if (!existsSync(LABELS_PATH)) return new Map();
  const file = labelsFileSchema.parse(JSON.parse(readFileSync(LABELS_PATH, "utf8")));
  return new Map(file.labels.map((l) => [labelKey(l.pairId, l.criterionHash), l.grade]));
}

/**
 * The question set is authoritative: a saved run carries the criterion it was replayed with, so pool
 * and score must look the question up by id, or a revised criterion would keep matching its own old
 * labels (found while fixing the Codex review's label-binding finding).
 */
function currentQuestions(runs: Run[]): Map<string, Question> {
  const set = new Map(loadQuestions().map((q) => [q.id, q]));
  for (const run of runs) {
    const q = set.get(run.id);
    if (q == null) throw new Error(`run ${run.id} is not in the question set`);
    if (normalizeText(q.criterion) !== normalizeText(run.criterion))
      console.error(`${run.id}: criterion was revised since this replay; its labels are re-judged`);
  }
  return set;
}

/** The grade for this passage under this question's current criterion, or undefined when it needs judging. */
function gradeFor(
  labels: Map<LabelKey, number>,
  question: { id: string; criterion: string },
  passagePairId: string,
): number | undefined {
  return (
    labels.get(labelKey(passagePairId, criterionHash(question.criterion))) ??
    // Labels written before criteria were hashed: taken at face value, they predate any revision.
    labels.get(labelKey(passagePairId, undefined))
  );
}

/**
 * Everything that makes this round incomplete: a question that failed to run, a batch the judge could
 * not label. Printed at the end and turned into a non-zero exit, so a broken round is never read as a
 * score (Codex review, 11-15).
 */
const incomplete: string[] = [];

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
    measuredPassages: getSettings().retrieval.answerPassages,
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
  if (questions.length === 0) throw new Error("no questions selected");
  const concurrency = envInt("REPLAY_CONCURRENCY", 3);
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
  const failed = runs.filter((r) => r.error != null);
  if (failed.length > 0) {
    // A failed question has no passages, so it would silently leave the metric's denominator.
    incomplete.push(`${failed.length} question(s) failed to run: ${failed.map((r) => r.id).join(", ")}`);
  }
  return runs;
}

/**
 * The measured set's size: the value frozen into the replay, so re-scoring an old run cannot silently
 * change the denominator when the setting changes. Runs saved before this field fall back to the setting.
 */
function measuredCount(runs: Run[]): number {
  const frozen = [...new Set(runs.map((r) => r.measuredPassages).filter((n): n is number => n != null))];
  if (frozen.length > 1) throw new Error(`runs mix measured sizes: ${frozen.join(", ")}`);
  // Scoring an archived run must not need the library: only fall back to the setting when the run
  // predates this field.
  const size = frozen[0];
  if (size == null) {
    const live = getSettings().retrieval.answerPassages;
    console.error(`runs carry no measured size; using the current retrieval.answerPassages (${live})`);
    return live;
  }
  return size;
}

// ── judge pool ────────────────────────────────────────────────

/** The passages the metric needs and no label covers yet, in the blinded judge's input shape. */
function buildPool(runs: Run[], poolPath: string): number {
  const labels = loadLabels();
  const measured = measuredCount(runs);
  const questions = currentQuestions(runs);
  const queries = runs
    .map((run0) => {
      const run = { ...run0, ...questions.get(run0.id) };
      // One label per distinct passage text: the same text can occupy two result slots (two papers
      // sharing a boilerplate paragraph), and a repeated id inside a batch fails the judge's id check.
      const seen = new Set<string>();
      const candidates = run.passages
        .slice(0, measured)
        .filter((p) => gradeFor(labels, run, p.pairId) === undefined)
        .filter((p) => !seen.has(p.pairId) && seen.add(p.pairId) !== undefined)
        .map((p) => ({ pairId: p.pairId, content: p.content }));
      return { queryId: run.id, question: run.text, criterion: run.criterion, candidates };
    })
    .filter((q) => q.candidates.length > 0);
  const count = queries.reduce((sum, q) => sum + q.candidates.length, 0);
  writeFileSync(poolPath, JSON.stringify({ queries }, null, 1) + "\n");
  console.log(
    `pool: ${count} distinct unlabeled passages in the first ${measured} of ${queries.length} questions → ${poolPath}`,
  );
  return count;
}

/** Blind-label the pool with scripts/judge-passages.ts, sharded so a round takes minutes, not hours. */
async function judgePool(poolPath: string, outDir: string): Promise<void> {
  // passthrough on both levels: the shard files are written back out, so dropping a field here would
  // hand the judge a pool without the passage text.
  const poolQuerySchema = z.object({
    queryId: z.string(),
    candidates: z.array(z.object({ pairId: z.string() }).passthrough()),
  });
  const pool = z
    .object({ queries: z.array(poolQuerySchema.passthrough()) })
    .parse(JSON.parse(readFileSync(poolPath, "utf8")));
  const asked = new Set(pool.queries.flatMap((q) => q.candidates.map((c) => c.pairId)));
  const criteria = new Map(loadQuestions().map((q) => [q.id, criterionHash(q.criterion)]));
  const shards = envInt("JUDGE_SHARDS", 3);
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
  // A shard that exits 0 still reports its refused batches on stdout/stderr; without this they vanish.
  for (const [i, result] of results.entries()) {
    const text =
      result.status === "rejected" ? String(result.reason) : `${result.value.stdout}\n${result.value.stderr}`;
    for (const line of text.split("\n"))
      if (/failed|error|refus/iu.test(line) && line.trim() !== "") console.error(`judge shard ${i}: ${line.trim()}`);
    if (result.status === "rejected") incomplete.push(`judge shard ${i} did not finish`);
  }
  // Merge whatever landed into the tracked labels file; a shard that failed mid-way still wrote its labels.
  const rows = new Map<LabelKey, z.infer<typeof labelSchema>>();
  if (existsSync(LABELS_PATH))
    for (const row of labelsFileSchema.parse(JSON.parse(readFileSync(LABELS_PATH, "utf8"))).labels)
      rows.set(labelKey(row.pairId, row.criterionHash), row);
  const before = new Set(rows.keys());
  let added = 0;
  for (const path of outPaths) {
    if (!existsSync(path)) continue;
    for (const row of labelsFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).labels) {
      const hash = criteria.get(row.pairId.split("-")[0] ?? "");
      const key = labelKey(row.pairId, hash);
      const existing = rows.get(key);
      if (existing != null && before.has(key)) continue;
      if (existing != null && existing.grade !== row.grade) {
        // Two shards graded the same passage differently: keep the first and say so, never overwrite quietly.
        incomplete.push(`two shards disagree on ${row.pairId} (${existing.grade} vs ${row.grade}); kept the first`);
        continue;
      }
      if (existing != null) continue;
      rows.set(key, { ...row, criterionHash: hash });
      added++;
    }
  }
  writeFileSync(
    LABELS_PATH,
    JSON.stringify({ judge: process.env["JUDGE_MODEL_LABEL"] ?? entry, labels: [...rows.values()] }, null, 1) + "\n",
  );
  const unlabeled = [...asked].filter((id) => !rows.has(labelKey(id, criteria.get(id.split("-")[0] ?? ""))));
  if (unlabeled.length > 0) incomplete.push(`${unlabeled.length} of ${asked.size} asked passages came back unlabeled`);
  console.log(`labels: +${added} → ${rows.size} total in ${LABELS_PATH}`);
}

// ── paired comparison ─────────────────────────────────────────

/**
 * Two rounds compared question by question (the plan's paired protocol, 11-15). The headline numbers
 * are each round's own measured set, because that is where a change acts and where the replay noise
 * lives: which passages reach the top k differs between replays (the planner rewrites the query), while
 * labels are cached per passage. The slots both rounds labeled are printed too, as a check that the
 * labels themselves did not move — restricted to those slots the difference is ~0 by construction, so
 * that figure can never detect a regression on its own (learned from the 11-15 null round).
 * There is no absolute pass line; the 11-15 null round puts the noise floor near 1 pp.
 */
function compare(now: Run[], before: Run[]): void {
  const labels = loadLabels();
  const questions = currentQuestions(now);
  const oldById = new Map(before.map((r) => [r.id, r]));
  const sizeNow = measuredCount(now);
  const sizeBefore = measuredCount(before);
  if (sizeNow !== sizeBefore) incomplete.push(`measured sizes differ: ${sizeNow} now against ${sizeBefore} before`);
  /** Own-set totals (the headline) and, separately, the slots both rounds labeled (the label check). */
  const blank = () => ({ g2a: 0, na: 0, g2b: 0, nb: 0, pa: 0, pb: 0, q: 0 });
  const own: Record<string, ReturnType<typeof blank>> = { dev: blank(), hard: blank() };
  const sums: Record<string, ReturnType<typeof blank>> = { dev: blank(), hard: blank() };
  const thin: string[] = [];
  for (const run0 of now) {
    const question = questions.get(run0.id);
    const old = oldById.get(run0.id);
    if (question == null || old == null) continue;
    const graded = (run: Run) =>
      new Map(
        run.passages
          .slice(0, sizeNow)
          .map((p) => [p.pairId, { grade: gradeFor(labels, question, p.pairId), workId: p.workId ?? p.contextId }])
          .filter((entry): entry is [string, { grade: number; workId: string }] => entry[1].grade != null),
      );
    const a = graded(run0);
    const b = graded(old);
    // Each round on its own measured set: this is what a change moves, and what the replay noise hits.
    const o = own[question.set];
    if (o != null) {
      o.q++;
      o.na += a.size;
      o.nb += b.size;
      o.g2a += [...a.values()].filter((x) => x.grade === 2).length;
      o.g2b += [...b.values()].filter((x) => x.grade === 2).length;
      o.pa += new Set([...a.values()].filter((x) => x.grade === 2).map((x) => x.workId)).size;
      o.pb += new Set([...b.values()].filter((x) => x.grade === 2).map((x) => x.workId)).size;
    }
    // Only slots both rounds labeled: the candidate pools differ between replays (planner rewrites).
    const shared = [...a.keys()].filter((id) => b.has(id));
    const measuredMin = Math.min(a.size, b.size);
    if (shared.length * 2 < measuredMin) {
      thin.push(`${run0.id} (${shared.length} shared of ${measuredMin})`);
      continue;
    }
    const s = sums[question.set];
    if (s == null) continue;
    s.q++;
    for (const id of shared) {
      const ga = a.get(id)?.grade;
      const gb = b.get(id)?.grade;
      s.na++;
      s.nb++;
      if (ga === 2) s.g2a++;
      if (gb === 2) s.g2b++;
    }
    s.pa += new Set(shared.filter((id) => a.get(id)?.grade === 2).map((id) => a.get(id)?.workId)).size;
    s.pb += new Set(shared.filter((id) => b.get(id)?.grade === 2).map((id) => b.get(id)?.workId)).size;
  }
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const line = (set: string, s: ReturnType<typeof blank>, slots: string) => {
    const rateB = s.nb > 0 ? s.g2b / s.nb : 0;
    const rateA = s.na > 0 ? s.g2a / s.na : 0;
    return [
      `${set.padEnd(4)} n=${s.q}, ${s.nb} → ${s.na} ${slots}`,
      `direct rate ${pct(rateB)} → ${pct(rateA)} (${((rateA - rateB) * 100).toFixed(1)} pp)`,
      `direct papers ${(s.pb / s.q).toFixed(2)} → ${(s.pa / s.q).toFixed(2)} per question`,
    ].join("\n     ");
  };
  console.log(`measured set ${sizeNow}; previous round first, this round second\n`);
  console.log("each round on its own measured set — the headline:");
  for (const [set, s] of Object.entries(own)) if (s.q > 0) console.log(line(set, s, "labeled slots"));
  console.log("\nslots both rounds labeled — a check that the labels held still, not a regression test:");
  for (const [set, s] of Object.entries(sums)) if (s.q > 0) console.log(line(set, s, "shared labeled slots"));
  if (thin.length > 0) console.log(`\nleft out of the shared view, under half in common: ${thin.join(", ")}`);
  console.log(
    "\nno pass line by design (user, 11-15). The 11-15 null round (same code, two replays) moved the own-set" +
      "\ndirect rate by 0.9 pp on the development set and 0.3 pp on the hard set: read smaller differences as noise.",
  );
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
  const measured30 = measuredCount(runs);
  const questions = currentQuestions(runs);
  const totals: Record<string, SetScore> = { dev: emptyScore(), hard: emptyScore(), all: emptyScore() };
  const sums: Record<string, { grade2: number; labeled: number; bGrade2: number; bLabeled: number }> = {
    dev: { grade2: 0, labeled: 0, bGrade2: 0, bLabeled: 0 },
    hard: { grade2: 0, labeled: 0, bGrade2: 0, bLabeled: 0 },
    all: { grade2: 0, labeled: 0, bGrade2: 0, bLabeled: 0 },
  };
  const rows: string[] = [];
  for (const run0 of runs) {
    const run = { ...run0, ...questions.get(run0.id) };
    const measured = run.passages.slice(0, measured30);
    const baseline = run.passages.slice(0, 10);
    const graded = (passages: typeof measured) =>
      passages.map((p) => ({ p, grade: gradeFor(labels, run, p.pairId) })).filter((x) => x.grade != null);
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
  console.log(`\nmeasured set = the first ${measured30} passages in rerank order (what the answer reads)`);
  for (const [key, t] of Object.entries(totals)) {
    if (t.questions === 0) continue;
    const pct = (v: number | null) => (v != null ? `${(v * 100).toFixed(1)}%` : "—");
    const s = sums[key];
    // Unlabeled slots are left out of the rate, so the rate alone is not a bound: give the span that
    // counting every unlabeled slot as non-direct, then as direct, would produce (Codex review, 11-15).
    const low = s != null && t.measuredPassages > 0 ? s.grade2 / t.measuredPassages : null;
    const high =
      s != null && t.measuredPassages > 0 ? (s.grade2 + (t.measuredPassages - t.labeled)) / t.measuredPassages : null;
    console.log(
      [
        `${key.padEnd(4)} n=${t.questions}`,
        `direct rate ${pct(t.directRate)} on labeled slots (whole measured set lies in ${pct(low)}–${pct(high)})`,
        `top10 baseline ${pct(t.baselineDirectRate)}`,
        `direct papers ${(t.directPapers / t.questions).toFixed(2)}/question (top10 ${(t.baselineDirectPapers / t.questions).toFixed(2)})`,
        `label coverage ${t.labeled}/${t.measuredPassages} slots`,
        `judge-called direct and labeled ${t.verdictDirectLabeled}, of those grade 2 ${t.verdictDirectLabeled > 0 ? pct(t.verdictDirectGrade2 / t.verdictDirectLabeled) : "—"}`,
      ].join("\n     "),
    );
  }
  const unlabeledSlots = (totals["all"]?.measuredPassages ?? 0) - (totals["all"]?.labeled ?? 0);
  if (unlabeledSlots > 0) incomplete.push(`${unlabeledSlots} measured slots have no label under the current criteria`);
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
} else if (mode === "compare") {
  if (arg2 == null) throw new Error("usage: compare <this round runs.json> <previous round runs.json>");
  compare(
    runsSchema.parse(JSON.parse(readFileSync(runsPath, "utf8"))),
    runsSchema.parse(JSON.parse(readFileSync(arg2, "utf8"))),
  );
} else if (mode === "all") {
  const runs = await replay(runsPath);
  const workDir = join(dirname(runsPath), "retrieval-regression-judge");
  mkdirSync(workDir, { recursive: true });
  const poolPath = join(workDir, "pool.json");
  if (buildPool(runs, poolPath) > 0) await judgePool(poolPath, workDir);
  score(runs);
} else {
  throw new Error("usage: retrieval-regression.ts all|replay|pool|judge|score …  (see the file header)");
}
if (incomplete.length > 0) {
  // The round ran but does not stand as a score; the caller must see that, not just the numbers.
  console.error(`\nROUND INCOMPLETE:\n${incomplete.map((line) => `  - ${line}`).join("\n")}`);
  process.exit(1);
}
process.exit(0);
