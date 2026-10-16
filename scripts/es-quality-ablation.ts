import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { sqlite } from "../src/DB/Client";
import { getSettings } from "../src/Services/Settings";
import { rerank, RERANKER_INPUT_VERSION } from "../src/Services/Query/Reranker";
import {
  buildRerankerDocuments,
  filterEvidenceCandidates,
  filterShortChunks,
} from "../src/Services/Query/EvidenceQuality";
import { candidateEvidenceSchema, type CandidateEvidence } from "../src/Types/Query";
import { resultSchema, type BenchHit } from "./fixtures/es-benchmark-types";
import { required } from "./fixtures/es-benchmark-metrics";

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
const inputPath = resolve(option("input", "../es-experiment/quality-round/dev-recall/retrieval-results.json"));
const out = resolve(option("out", "../es-experiment/quality-round/dev"));
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function save(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
}
const inputText = readFileSync(inputPath, "utf8");
const input = resultSchema.parse(JSON.parse(inputText));
const routePath = out + "/route-ranks.json";
const routeRank = z.object({ viewId: z.string(), objectId: z.string(), rank: z.number() });
const routes = existsSync(routePath)
  ? z
      .object({
        metadata: z.object({
          inputHash: z.string(),
          projectionIdentityBefore: z.string(),
          projectionIdentityAfter: z.string(),
        }),
        queries: z.array(z.object({ queryId: z.string(), lexical: z.array(routeRank), vector: z.array(routeRank) })),
      })
      .parse(JSON.parse(readFileSync(routePath, "utf8")))
  : null;
if (
  routes &&
  (routes.metadata.inputHash !== hash(inputText) ||
    routes.metadata.projectionIdentityBefore !== input.metadata["projectionIdentity"] ||
    routes.metadata.projectionIdentityAfter !== routes.metadata.projectionIdentityBefore)
)
  throw new Error("Route capture mismatch");
if (input.metadata["snapshotVerification"] !== "verified-before-and-after")
  throw new Error("Unverified source capture");
const settings = getSettings();
const { apiKey: _key, baseUrl: endpoint, ...publicReranker } = settings.reranker;
const configIdentity = JSON.stringify(settings.reranker);
const readInputPolicyHash = () =>
  hash(
    [
      "src/Services/Query/Reranker.ts",
      "src/Services/Query/EvidenceQuality.ts",
      "src/Lib/ChunkFilter.ts",
      "src/Lib/RerankerScores.ts",
      "src/Providers/Reranker/OpenAICompatible.ts",
      "src/Providers/Reranker/VLLMScore.ts",
      "src/Providers/Reranker/Factory.ts",
      "scripts/es-quality-ablation.ts",
    ]
      .map((path) => readFileSync(path, "utf8"))
      .join("\n"),
  );
const inputPolicyHash = readInputPolicyHash();
function assertExperimentUnchanged(): void {
  if (JSON.stringify(getSettings().reranker) !== configIdentity || readInputPolicyHash() !== inputPolicyHash)
    throw new Error("Reranker experiment configuration/provider/source changed; use a fresh output directory");
  if (hash(readFileSync(inputPath, "utf8")) !== hash(inputText))
    throw new Error("Reranker source capture changed during the experiment");
}
const fingerprint = hash(
  JSON.stringify({
    ...publicReranker,
    endpointHash: hash(endpoint),
    credentialHash: hash(_key),
    inputVersion: RERANKER_INPUT_VERSION,
    inputPolicyHash,
  }),
);
const cacheSchema = z.object({
  inputHash: z.string(),
  fingerprint: z.string(),
  queries: z.array(
    z.object({
      queryId: z.string(),
      milliseconds: z.number(),
      candidateHash: z.string(),
      scoreInputHashes: z.array(z.object({ viewId: z.string(), hash: z.string() })).optional(),
      scores: z.array(z.object({ viewId: z.string(), score: z.number().finite() })),
    }),
  ),
});
const cachePath = out + "/reranker-cache.json";
const cache = existsSync(cachePath)
  ? cacheSchema.parse(JSON.parse(readFileSync(cachePath, "utf8")))
  : cacheSchema.parse({ inputHash: hash(inputText), fingerprint, queries: [] });
if (cache.inputHash !== hash(inputText) || cache.fingerprint !== fingerprint) throw new Error("Stale reranker cache");
const viewSchema = z.object({
  content: z.string(),
  object_id: z.string(),
  work_id: z.string(),
  object_type: z.string(),
  view_type: z.string(),
  caption: z.string().nullable(),
  source_mode: z.string(),
  page_num: z.number().nullable(),
});
const viewStmt = sqlite.prepare(`SELECT rv.content,rv.object_id,rv.work_id,rv.view_type,
  eo.object_type,eo.caption,w.source_mode,rv.page_num FROM retrieval_views rv
  JOIN evidence_objects eo ON eo.id=rv.object_id JOIN works w ON w.id=rv.work_id WHERE rv.id=?`);
function hydrate(hit: BenchHit, rank: number, strategy: "fts" | "ann" = "fts"): CandidateEvidence {
  const row = viewSchema.parse(viewStmt.get(hit.viewId));
  if (row.content !== hit.content || row.object_id !== hit.objectId || row.work_id !== hit.workId)
    throw new Error("Candidate source changed: " + hit.viewId);
  return candidateEvidenceSchema.parse({
    ...hit,
    objectType: row.object_type,
    viewType: row.view_type,
    caption: row.caption,
    sourceMode: row.source_mode,
    rank,
    strategy,
    rrfScore: hit.score,
    rerankScore: null,
  });
}
function hits(queryId: string, system: string): BenchHit[] {
  const run = required(input.runs.find((r) => r.queryId === queryId && r.system === system && r.repetition === 0));
  if (run.error || run.scopeViolations > 0) throw new Error("Invalid captured run");
  return run.hits;
}
function standardRrf(queryId: string): CandidateEvidence[] {
  if (!routes) return [];
  const route = required(routes.queries.find((q) => q.queryId === queryId));
  const map = new Map<string, CandidateEvidence>();
  for (const [list, weight, strategy] of [
    [route.lexical, input.metadata.ftsWeight, "fts"],
    [route.vector, input.metadata.annWeight, "ann"],
  ] as const) {
    list.forEach((h) => {
      const row = viewSchema.parse(viewStmt.get(h.viewId));
      const candidate = hydrate(
        {
          viewId: h.viewId,
          objectId: h.objectId,
          workId: row.work_id,
          content: row.content,
          pageNum: row.page_num,
          score: 0,
        },
        h.rank,
        strategy,
      );
      const old = map.get(h.viewId),
        score = weight / (input.metadata.rrfK + h.rank);
      if (old) old.rrfScore += score;
      else map.set(h.viewId, { ...candidate, rrfScore: score });
    });
  }
  const seen = new Set<string>();
  return filterShortChunks([...map.values()].sort((a, b) => b.rrfScore - a.rrfScore)).filter((c) => {
    if (seen.has(c.objectId)) return false;
    seen.add(c.objectId);
    return true;
  });
}
function blend(candidates: CandidateEvidence[], rankMap: Map<string, number>): CandidateEvidence[] {
  const scores = candidates.map((c) => c.rrfScore),
    min = Math.min(...scores),
    max = Math.max(...scores);
  const value = (c: CandidateEvidence) => {
    const rank = rankMap.get(c.objectId) ?? candidates.length;
    const weight = rank <= 5 ? 0.6 : rank <= 15 ? 0.4 : 0.2;
    const normalized = max > min ? (c.rrfScore - min) / (max - min) : 0.5;
    return weight * normalized + (1 - weight) * (c.rerankScore ?? 0);
  };
  return [...candidates].sort((a, b) => value(b) - value(a));
}
const outputSchema = z.object({
  metadata: z.object({
    inputHash: z.string(),
    model: z.string(),
    configFingerprint: z.string(),
    createdAt: z.string(),
  }),
  queries: z.array(
    z.object({
      query: z.object({ id: z.string(), text: z.string(), criterion: z.string() }).passthrough(),
      candidateCount: z.number(),
      rerankMilliseconds: z.number(),
      rankings: z.record(z.string(), z.array(candidateEvidenceSchema)),
    }),
  ),
});
const output = outputSchema.parse({
  metadata: {
    inputHash: hash(inputText),
    model: settings.reranker.model,
    configFingerprint: fingerprint,
    createdAt: new Date().toISOString(),
  },
  queries: [],
});
for (const query of input.queries.filter((q) => !q.expectEmpty && q.knownWorkIds.length === 0)) {
  assertExperimentUnchanged();
  const baseline = hits(query.id, "elastic-hybrid").map((h, i) => hydrate(h, i + 1));
  const candidateHash = hash(JSON.stringify(baseline));
  const scoreInputHashes = buildRerankerDocuments(baseline).map((body, i) => ({
    viewId: required(baseline[i]).viewId,
    hash: hash(body.slice(0, settings.reranker.maxInputChars)),
  }));
  let entry = cache.queries.find((q) => q.queryId === query.id);
  const isNewEntry = entry == null;
  if (entry && entry.candidateHash !== candidateHash) throw new Error("Candidate cache mismatch");
  if (entry && JSON.stringify(entry.scoreInputHashes) !== JSON.stringify(scoreInputHashes)) {
    throw new Error("Missing or mismatched per-passage scoring input hashes; use a fresh output directory");
  }
  if (!entry) {
    const start = performance.now();
    // Reranker owns 32-item batches and pins one provider/configuration across the whole query.
    const scored = await rerank(query.text, baseline, AbortSignal.timeout(300_000));
    assertExperimentUnchanged();
    entry = {
      queryId: query.id,
      candidateHash,
      scoreInputHashes,
      milliseconds: performance.now() - start,
      scores: scored.map((c) => ({ viewId: c.viewId, score: z.number().finite().parse(c.rerankScore) })),
    };
  }
  const scoreMap = new Map(entry.scores.map((s) => [s.viewId, s.score]));
  if (scoreMap.size !== baseline.length || entry.scores.length !== baseline.length)
    throw new Error("Cached scores do not map one-to-one to captured candidates");
  const scored = baseline.map((c) => ({ ...c, rerankScore: required(scoreMap.get(c.viewId)) }));
  if (isNewEntry) {
    assertExperimentUnchanged();
    cache.queries.push(entry);
    save(cachePath, cache);
    console.log(query.id + ": reranked " + scored.length + " candidates in " + Math.round(entry.milliseconds) + " ms");
  }
  const sorted = [...scored].sort((a, b) => b.rerankScore - a.rerankScore);
  const rankMap = new Map(baseline.map((c, i) => [c.objectId, i + 1]));
  const rankings = {
    baseline,
    keyword: hits(query.id, "elastic-keyword").map((h, i) => hydrate(h, i + 1, "fts")),
    vector: hits(query.id, "elastic-vector").map((h, i) => hydrate(h, i + 1, "ann")),
    "standard-rrf": standardRrf(query.id),
    "rerank-100": [...scored.slice(0, 100)].sort((a, b) => b.rerankScore - a.rerankScore),
    "rerank-all": sorted,
    "position-blend": blend(scored, rankMap),
    "quality-only": filterEvidenceCandidates(baseline),
    "quality-rerank": filterEvidenceCandidates(sorted),
  };
  output.queries.push({ query, candidateCount: baseline.length, rerankMilliseconds: entry.milliseconds, rankings });
  assertExperimentUnchanged();
  save(out + "/ablations.json", output);
}
assertExperimentUnchanged();
console.log("Saved ablations: " + out);
