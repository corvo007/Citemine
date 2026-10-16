import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import { candidateEvidenceSchema } from "../src/Types/Query";
import { filterEvidenceCandidates, buildRerankerDocuments } from "../src/Services/Query/EvidenceQuality";
import { rerank } from "../src/Services/Query/Reranker";

const root = "../es-experiment/quality-round";
const args = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
const output = args.values.out ?? root + "/dev-structural-final";
mkdirSync(output, { recursive: true });
const read = (file: string): unknown => JSON.parse(readFileSync(root + file, "utf8"));
const input = z
  .object({
    queries: z.array(
      z.object({
        query: z.object({ id: z.string(), text: z.string() }),
        rankings: z.record(z.string(), z.array(candidateEvidenceSchema)),
      }),
    ),
  })
  .parse(read("/dev-final/ablations.json"));
const pool = z
  .object({
    queries: z.array(
      z.object({
        queryId: z.string(),
        candidates: z.array(
          z.object({
            pairId: z.string(),
            viewId: z.string(),
            content: z.string(),
          }),
        ),
      }),
    ),
  })
  .parse(read("/dev-final/blind-pool.json"));
const qrels = z
  .object({ labels: z.array(z.object({ pairId: z.string(), grade: z.number().int().min(0).max(2) })) })
  .parse(read("/dev-final/qrels.json"));
const grades = new Map(qrels.labels.map((l) => [l.pairId, l.grade]));
const byView = new Map(
  pool.queries.flatMap((q) =>
    q.candidates.map((c) => [q.queryId + ":" + c.viewId, { ...c, grade: grades.get(c.pairId) }] as const),
  ),
);
function grade(queryId: string, c: z.infer<typeof candidateEvidenceSchema>) {
  const known = byView.get(queryId + ":" + c.viewId);
  return known?.content === c.content ? known.grade : undefined;
}
function metrics(queryId: string, candidates: z.infer<typeof candidateEvidenceSchema>[]) {
  const top = candidates.slice(0, 10),
    labels = top.map((c) => grade(queryId, c));
  return {
    direct: labels.filter((g) => g === 2).length,
    background: labels.filter((g) => g === 1).length,
    irrelevant: labels.filter((g) => g === 0).length,
    unjudged: labels.filter((g) => g == null).length,
    uniqueWorks: new Set(top.map((c) => c.workId)).size,
  };
}
type Candidate = z.infer<typeof candidateEvidenceSchema>;
function deduplicateBodies(candidates: Candidate[]): Candidate[] {
  const bodies = buildRerankerDocuments(candidates),
    seen = new Set<string>();
  return candidates.filter((c, i) => {
    const body = bodies[i]!.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
    const key = c.workId + ":" + body;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function adjacentWorkPenalty(candidates: Candidate[]): Candidate[] {
  const remaining = candidates.slice(0, 20),
    ordered: Candidate[] = [];
  while (remaining.length > 0) {
    const previous = ordered.at(-1)?.workId;
    const adjusted = (c: Candidate) => (c.rerankScore ?? 0) * (c.workId === previous ? 0.98 : 1);
    let best = 0;
    for (let i = 1; i < remaining.length; i++) if (adjusted(remaining[i]!) > adjusted(remaining[best]!)) best = i;
    ordered.push(remaining.splice(best, 1)[0]!);
  }
  return [...ordered, ...candidates.slice(20)];
}
const diversity = input.queries.map((q) => {
  const original = q.rankings["quality-rerank"]!,
    deduplicated = deduplicateBodies(original);
  const penalized = adjacentWorkPenalty(deduplicated);
  return {
    queryId: q.query.id,
    original: metrics(q.query.id, original),
    exactBodyDedup: metrics(q.query.id, deduplicated),
    adjacentPenalty: metrics(q.query.id, penalized),
    removedDuplicates: original.length - deduplicated.length,
    originalTop: original.slice(0, 10).map((c) => c.viewId),
    deduplicatedTop: deduplicated.slice(0, 10).map((c) => c.viewId),
    penalizedTop: penalized.slice(0, 10).map((c) => c.viewId),
  };
});
writeFileSync(
  output + "/diversity-experiment.json",
  JSON.stringify(
    {
      policy: "exact normalized body within work; exploratory 2% adjacent work penalty within original top20",
      records: diversity,
    },
    null,
    2,
  ) + "\n",
);
const records = input.queries.map((q) => {
  const candidates = q.rankings["rerank-all"]!;
  const filtered = filterEvidenceCandidates(candidates);
  const accepted = new Set(filtered.map((c) => c.viewId));
  const removed = candidates
    .filter((c) => !accepted.has(c.viewId))
    .map((c) => ({ viewId: c.viewId, grade: grade(q.query.id, c), content: c.content }));
  return {
    queryId: q.query.id,
    candidates: candidates.length,
    retained: filtered.length,
    before: metrics(q.query.id, q.rankings["quality-rerank"]!),
    after: metrics(q.query.id, filtered),
    removed,
  };
});
const lostDirect = records.flatMap((r) =>
  r.removed.filter((c) => c.grade === 2).map((c) => ({ queryId: r.queryId, ...c })),
);
const positiveChecks = input.queries.map((q) => {
  const unique = [
    ...new Map(
      Object.values(q.rankings)
        .flat()
        .map((c) => [c.viewId, c]),
    ).values(),
  ];
  const positives = unique.filter((c) => grade(q.query.id, c) === 2);
  const accepted = new Set(filterEvidenceCandidates(positives).map((c) => c.viewId));
  const expected =
    pool.queries.find((p) => p.queryId === q.query.id)?.candidates.filter((c) => grades.get(c.pairId) === 2).length ??
    0;
  return {
    queryId: q.query.id,
    expected,
    checked: positives.length,
    removed: positives.filter((c) => !accepted.has(c.viewId)).map((c) => c.viewId),
  };
});
writeFileSync(
  output + "/structural-filter-results.json",
  JSON.stringify({ records, lostDirect, positiveChecks }, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    removed: records.reduce((n, r) => n + r.removed.length, 0),
    lostDirect: lostDirect.map((c) => ({ queryId: c.queryId, viewId: c.viewId })),
    records: records.map(({ removed, ...r }) => r),
  }),
);
if (lostDirect.length) throw new Error("Structural filter removed known direct evidence");
if (positiveChecks.some((q) => q.expected !== q.checked || q.removed.length > 0))
  throw new Error("Positive evidence coverage or retention failed");
const selected = args.positionals;
const reranked = [];
for (const id of selected) {
  const q = input.queries.find((q) => q.query.id === id);
  if (!q) throw new Error("Unknown dev query " + id);
  const candidates = filterEvidenceCandidates(q.rankings["baseline"]!);
  const result = await rerank(q.query.text, candidates, AbortSignal.timeout(180_000));
  reranked.push({
    queryId: id,
    metrics: metrics(id, result),
    rankings: result,
    scoredBodies: buildRerankerDocuments(result).map((body, i) => ({ viewId: result[i]!.viewId, body })),
  });
  writeFileSync(output + "/structural-rerank-results.json", JSON.stringify(reranked, null, 2) + "\n");
  console.log(
    JSON.stringify({
      queryId: id,
      metrics: metrics(id, result),
      top: result.slice(0, 10).map((c) => ({ viewId: c.viewId, grade: grade(id, c), score: c.rerankScore })),
    }),
  );
}
