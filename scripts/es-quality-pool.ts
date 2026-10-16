import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { sqlite } from "../src/DB/Client";
import { candidateEvidenceSchema } from "../src/Types/Query";
import { qrelsSchema } from "./fixtures/es-benchmark-types";
import { seededRandom, shuffle, required, mean, pairedBootstrap } from "./fixtures/es-benchmark-metrics";

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
  const idx = args.indexOf("--" + name);
  return idx < 0
    ? fallback
    : z
        .string()
        .min(1)
        .parse(args[idx + 1]);
}
const command = args[0] ?? "pool";
const out = resolve(option("out", "../es-experiment/quality-round/dev"));
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const read = (file: string) => readFileSync(file, "utf8");
function save(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
}
const resultText = read(out + "/ablations.json");
const result = z
  .object({
    metadata: z.object({
      inputHash: z.string(),
      model: z.string(),
      configFingerprint: z.string(),
      createdAt: z.string(),
    }),
    queries: z.array(
      z.object({
        query: z.object({ id: z.string(), text: z.string(), criterion: z.string() }),
        candidateCount: z.number(),
        rerankMilliseconds: z.number(),
        rankings: z.record(z.string(), z.array(candidateEvidenceSchema)),
      }),
    ),
  })
  .parse(JSON.parse(resultText));
const pairId = (queryId: string, objectId: string, content: string) =>
  queryId + "-" + hash(objectId + "\0" + content).slice(0, 20);
const labelSchema = z.object({
  pairId: z.string(),
  grade: z.number().int().min(0).max(2),
  rationale: z.string(),
  assessor: z.string(),
});
const poolSchema = z.object({
  resultHash: z.string(),
  protocol: z.string(),
  systems: z.array(z.string()),
  queries: z.array(
    z.object({
      queryId: z.string(),
      question: z.string(),
      criterion: z.string(),
      candidates: z.array(
        z.object({
          pairId: z.string(),
          objectId: z.string(),
          viewId: z.string(),
          workId: z.string(),
          title: z.string().nullable(),
          doi: z.string().nullable(),
          pageNum: z.number().nullable(),
          content: z.string(),
          contentHash: z.string(),
        }),
      ),
    }),
  ),
});
const poolPath = out + "/blind-pool.json";
if (command === "pool") {
  const systems = option(
    "systems",
    "baseline,keyword,vector,standard-rrf,rerank-100,rerank-all,position-blend,quality-only,quality-rerank",
  ).split(",");
  const paper = z.object({ title: z.string().nullable(), doi: z.string().nullable() });
  const stmt = sqlite.prepare("SELECT title,doi FROM works WHERE id=?");
  const queries = result.queries.map((q, qi) => {
    const map = new Map<string, z.infer<typeof poolSchema>["queries"][number]["candidates"][number]>();
    for (const system of systems)
      for (const c of required(q.rankings[system]).slice(0, 10)) {
        const id = pairId(q.query.id, c.objectId, c.content);
        map.set(id, {
          pairId: id,
          objectId: c.objectId,
          viewId: c.viewId,
          workId: c.workId,
          pageNum: c.pageNum,
          ...paper.parse(stmt.get(c.workId)),
          content: c.content,
          contentHash: hash(c.content),
        });
      }
    return {
      queryId: q.query.id,
      question: q.query.text,
      criterion: q.query.criterion,
      candidates: shuffle([...map.values()], seededRandom(20261017 + qi)),
    };
  });
  const pool = poolSchema.parse({
    resultHash: hash(resultText),
    systems,
    protocol:
      "Grade exact returned passage: 0=no substantive target evidence, including titles/bibliography alone; 1=useful background or indirect evidence; 2=directly addresses criterion, including contrary/null findings. Metadata does not establish relevance. Backend, configuration and ranks hidden. AI labels provisional.",
    queries,
  });
  save(poolPath, pool);
  const reused: z.infer<typeof labelSchema>[] = [];
  for (const oldPath of option("reuse", "").split(",").filter(Boolean)) {
    const oldPool = z
      .object({
        queries: z.array(
          z.object({
            queryId: z.string(),
            question: z.string(),
            criterion: z.string(),
            candidates: z.array(z.object({ objectId: z.string(), content: z.string() })),
          }),
        ),
      })
      .parse(JSON.parse(read(oldPath + "/blind-pool.json")));
    const oldRaw: unknown = JSON.parse(read(oldPath + "/qrels.json"));
    const legacyLabels = qrelsSchema.safeParse(oldRaw);
    const qualityLabels = legacyLabels.success
      ? null
      : z.object({ poolHash: z.string(), labels: z.array(labelSchema) }).parse(oldRaw);
    const oldPoolHash = legacyLabels.success ? legacyLabels.data.poolSha256 : required(qualityLabels).poolHash;
    if (oldPoolHash !== hash(read(oldPath + "/blind-pool.json"))) throw new Error("Old labels not bound to pool");
    for (const q of pool.queries) {
      const old = oldPool.queries.find(
        (x) => x.queryId === q.queryId && x.question === q.question && x.criterion === q.criterion,
      );
      for (const c of q.candidates) {
        const previous = old?.candidates.find((x) => x.objectId === c.objectId && x.content === c.content);
        const label =
          previous &&
          (legacyLabels.success
            ? legacyLabels.data.judgments.find((x) => x.queryId === q.queryId && x.objectId === c.objectId)
            : required(qualityLabels).labels.find(
                (x) => x.pairId === pairId(q.queryId, previous.objectId, previous.content),
              ));
        const existing = reused.find((item) => item.pairId === c.pairId);
        if (label && existing && existing.grade !== label.grade)
          throw new Error("Conflicting exact-text labels: " + c.pairId);
        if (label && !existing)
          reused.push({
            pairId: c.pairId,
            grade: label.grade,
            rationale: label.rationale,
            assessor: label.assessor + "; exact-text reuse",
          });
      }
    }
  }
  const ids = new Set(reused.map((x) => x.pairId));
  save(out + "/reused-labels.json", reused);
  const missing = pool.queries.map((q) => ({ ...q, candidates: q.candidates.filter((c) => !ids.has(c.pairId)) }));
  save(out + "/unjudged-pool.json", { protocol: pool.protocol, poolHash: hash(read(poolPath)), queries: missing });
  console.log(
    JSON.stringify({
      total: queries.reduce((n, q) => n + q.candidates.length, 0),
      reused: reused.length,
      unjudged: missing.reduce((n, q) => n + q.candidates.length, 0),
    }),
  );
} else if (command === "score") {
  const poolText = read(poolPath),
    pool = poolSchema.parse(JSON.parse(poolText));
  if (pool.resultHash !== hash(resultText)) throw new Error("Pool/result mismatch");
  const envelope = z
    .object({ poolHash: z.string(), labels: z.array(labelSchema) })
    .parse(JSON.parse(read(out + "/qrels.json")));
  if (envelope.poolHash !== hash(poolText)) throw new Error("Labels/pool mismatch");
  const allIds = new Set(pool.queries.flatMap((q) => q.candidates.map((c) => c.pairId)));
  const grades = new Map(envelope.labels.map((l) => [l.pairId, l.grade]));
  if (grades.size !== envelope.labels.length || envelope.labels.some((l) => !allIds.has(l.pairId)))
    throw new Error("Invalid/duplicate labels");
  const rows = result.queries.flatMap((q) =>
    pool.systems.map((system) => {
      const candidates = required(q.rankings[system]).slice(0, 10);
      if (new Set(candidates.map((c) => c.objectId)).size !== candidates.length)
        throw new Error("Duplicate evidence object in ranking: " + q.query.id + "/" + system);
      const values = candidates.map((c) => grades.get(pairId(q.query.id, c.objectId, c.content)));
      if (values.some((g) => g === undefined))
        throw new Error("Incomplete judgment coverage: " + q.query.id + "/" + system);
      const actual = values.map((g) => required(g));
      const qpool = required(pool.queries.find((p) => p.queryId === q.query.id));
      const poolGrades = qpool.candidates.map((c) => required(grades.get(c.pairId)));
      const discount = (grade: number, i: number) => (2 ** grade - 1) / Math.log2(i + 2);
      const ideal = [...poolGrades]
        .sort((a, b) => b - a)
        .slice(0, 10)
        .reduce((s, g, i) => s + discount(g, i), 0);
      const rel = actual.filter((g) => g === 2).length,
        poolRel = poolGrades.filter((g) => g === 2).length;
      const workCounts = new Map<string, number>();
      for (const c of candidates) workCounts.set(c.workId, (workCounts.get(c.workId) ?? 0) + 1);
      const proportions = [...workCounts.values()].map((n) => n / Math.max(1, candidates.length));
      return {
        queryId: q.query.id,
        system,
        returned: actual.length,
        returnedPrecision: actual.length ? rel / actual.length : null,
        slotCoverage: actual.length / 10,
        precision10: rel / 10,
        precision5: actual.slice(0, 5).filter((g) => g === 2).length / 5,
        direct: rel,
        background: actual.filter((g) => g === 1).length,
        irrelevant: actual.filter((g) => g === 0).length,
        ndcg10: ideal ? actual.reduce((s, g, i) => s + discount(g, i), 0) / ideal : null,
        pooledRecall: poolRel ? rel / poolRel : null,
        uniqueWorks: new Set(candidates.map((c) => c.workId)).size,
        relevantUniqueWorks: new Set(candidates.filter((_, i) => actual[i] === 2).map((c) => c.workId)).size,
        maximumPaperShare: Math.max(0, ...proportions),
        effectiveSources: proportions.length ? Math.exp(-proportions.reduce((sum, p) => sum + p * Math.log(p), 0)) : 0,
      };
    }),
  );
  const summaries = pool.systems.map((system) => {
    const subset = rows.filter((r) => r.system === system);
    const returned = subset.reduce((n, r) => n + r.returned, 0);
    const direct = subset.reduce((n, r) => n + r.direct, 0);
    const positions = subset.length * 10;
    return {
      system,
      queries: subset.length,
      positions,
      returned,
      missingSlots: positions - returned,
      returnedMicroPrecision: returned ? direct / returned : null,
      slotCoverage: positions ? returned / positions : null,
      nonemptyQueries: subset.filter((r) => r.returned > 0).length,
      queryCoverage: subset.length ? subset.filter((r) => r.returned > 0).length / subset.length : null,
      direct,
      background: subset.reduce((n, r) => n + r.background, 0),
      irrelevant: subset.reduce((n, r) => n + r.irrelevant, 0),
      precision10: mean(subset.map((r) => r.precision10)),
      precision5: mean(subset.map((r) => r.precision5)),
      ndcg10: mean(subset.flatMap((r) => (r.ndcg10 == null ? [] : [r.ndcg10]))),
      pooledRecall: mean(subset.flatMap((r) => (r.pooledRecall == null ? [] : [r.pooledRecall]))),
      uniqueWorks: mean(subset.map((r) => r.uniqueWorks)),
      relevantUniqueWorks: mean(subset.map((r) => r.relevantUniqueWorks)),
      maximumPaperShare: mean(subset.map((r) => r.maximumPaperShare)),
      effectiveSources: mean(subset.map((r) => r.effectiveSources)),
    };
  });
  const paired = pool.systems
    .filter((s) => s !== "baseline")
    .map((system) => {
      const pairs = result.queries.map((q) => {
        const b = required(rows.find((r) => r.queryId === q.query.id && r.system === "baseline"));
        const t = required(rows.find((r) => r.queryId === q.query.id && r.system === system));
        return { b, t };
      });
      return {
        system,
        precision10: pairedBootstrap(pairs.map(({ b, t }) => t.precision10 - b.precision10)),
        ndcg10: pairedBootstrap(
          pairs.flatMap(({ b, t }) => (b.ndcg10 == null || t.ndcg10 == null ? [] : [t.ndcg10 - b.ndcg10])),
        ),
      };
    });
  save(out + "/summary.json", {
    resultHash: hash(resultText),
    poolHash: hash(poolText),
    labels: grades.size,
    summaries,
    paired,
    rows,
  });
  console.log(JSON.stringify({ summaries, paired }, null, 2));
} else throw new Error("Commands: pool | score");
