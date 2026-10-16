import "./fixtures/es-snapshot-guard";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { sqlite, DATA_DIR } from "@/DB/Client";
import { initFromDb } from "@/Lib/EmbeddingTableRouter";
import { uniqueQueryTexts, uniqueRouteCandidates } from "@/Lib/QueryRoutes";
import { candidateEvidenceSchema } from "@/Types/Query";
import { getLocalSearchConfigIdentity } from "@/Services/Query/LocalSearchPolicy";
import { fillContent } from "@/Services/Query/LocalRetrieval";
import { filterShortChunks, filterEvidenceCandidates } from "@/Services/Query/EvidenceQuality";
import { bestViewPerObject, fuseCandidates } from "@/Services/Query/CandidateFusion";
import { rrfFuse } from "@/Services/Query/RRF";
import { fixtureSchema, vectorCacheSchema } from "./fixtures/es-benchmark-types";
import { captureBenchmarkEmbedding } from "./fixtures/es-embedding-evaluation";
import { captureEvidenceExperiment, legacyBridgeIdentity } from "./es-evidence-guard";
import { evidenceManifestSchema } from "./es-evidence-projection";
import { evidenceLexicalSearch, evidenceVectorSearch, evidenceExactSearch, armSchema } from "./es-evidence-search";
import { manifestSchema, sha256 } from "./es-projection";
import { scoreEvidenceUnion } from "./es-evidence-rerank";

const args = parseArgs({
  options: {
    manifest: { type: "string" },
    queries: { type: "string" },
    vectors: { type: "string" },
    out: { type: "string" },
    limit: { type: "string", default: "100" },
    "recall-only": { type: "boolean", default: false },
    bridge: { type: "boolean", default: false },
    baseline: { type: "string" },
  },
}).values;
const manifestPath = resolve(z.string().parse(args.manifest)),
  fixturePath = resolve(z.string().parse(args.queries));
const vectorsPath = resolve(z.string().parse(args.vectors)),
  out = resolve(z.string().parse(args.out));
const manifest = evidenceManifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
if (resolve(manifest.snapshot_path) !== resolve(DATA_DIR))
  throw new Error("Benchmark must use the indexed experiment clone");
const fixture = fixtureSchema.parse(JSON.parse(readFileSync(fixturePath, "utf8")));
const cache = vectorCacheSchema.parse(JSON.parse(readFileSync(vectorsPath, "utf8")));
const limit = z.coerce.number().int().min(10).max(1000).parse(args.limit);
const baselinePath = args.bridge ? resolve(z.string().parse(args.baseline)) : null;
const baseline = baselinePath === null ? null : manifestSchema.parse(JSON.parse(readFileSync(baselinePath, "utf8")));
if (
  baselinePath !== null &&
  (sha256(readFileSync(baselinePath)) !== manifest.baseline_manifest_sha256 ||
    baseline?.index !== manifest.baseline_index)
)
  throw new Error("Bridge baseline manifest differs from the indexed vector source");
const bridgeIdentity = baseline === null ? null : await legacyBridgeIdentity(baseline, AbortSignal.timeout(120000));
if (new Set(fixture.queries.map((q) => q.id)).size !== fixture.queries.length)
  throw new Error("Duplicate fixture query IDs");
initFromDb();
const embedding = captureBenchmarkEmbedding(true);
embedding.assertCache(cache);
if (embedding.metadata.completedFingerprint !== manifest.completed_embedding_fingerprint)
  throw new Error("Query vectors and projected document vectors have different completed identities");
const guard = await captureEvidenceExperiment(
  manifest,
  [manifestPath, fixturePath, vectorsPath, ...(baselinePath === null ? [] : [baselinePath])],
  AbortSignal.timeout(120000),
);
const configIdentity = getLocalSearchConfigIdentity(),
  settings = embedding.settings;
const arms = z.array(armSchema).parse([
  { name: "A", index: manifest.index, lexicalField: "content", eligible: false },
  { name: "B", index: manifest.index, lexicalField: "content", eligible: true },
  { name: "C", index: manifest.index, lexicalField: "body", eligible: true },
]);
const queryResultSchema = z.object({
  query: fixtureSchema.shape.queries.element,
  rankings: z.record(z.string(), z.array(candidateEvidenceSchema)),
  routes: z.record(z.string(), z.json()),
  measurements: z.record(z.string(), z.json()),
  bridge: z.json().optional(),
  identityBefore: z.string(),
  identityAfter: z.string(),
});
const metadata = {
  inputHash: sha256(
    JSON.stringify({
      manifest,
      inputs: guard.inputs,
      sourceHash: guard.sourceHash,
      indexIdentity: guard.identity,
      bridgeIdentity,
      configIdentity,
      arms,
      limit,
      recallOnly: args["recall-only"],
      bridge: args.bridge,
      embedding: embedding.cacheIdentity,
      version: 1,
    }),
  ),
  sourceHash: guard.sourceHash,
  indexIdentity: guard.identity,
  bridgeIdentity,
  arms,
  policy: manifest.policy,
  embeddingProvenance: embedding.metadata,
  configIdentity,
  queryVectorCacheSha256: sha256(readFileSync(vectorsPath)),
  fixtureHash: sha256(readFileSync(fixturePath)),
  candidateLimit: limit,
  recallOnly: args["recall-only"],
  bridge: args.bridge,
  method:
    "Within one ES v2 index: fixed fixture lexical phrases as independent routes and one frozen original-query ANN vector. Shared RRF, quality filtering, best view per object, and optional union reranker. No planner or answer generation. C uses verified body with original-content fallback. A/B/C apply post-rerank cap 2 per work; *-uncapped retain raw rerank order. Rankings retain up to 50; evaluate exact passages at 10. No additional metadata filters.",
  timingScope:
    "One retrieval timing sample per arm with rotated order; shared union rerank cost/cache recorded separately. Guards/exact bridge oracle excluded. No per-arm end-to-end or warm/cold latency claim.",
};
const outputPath = join(out, "retrieval-results.json");
if ([manifestPath, fixturePath, vectorsPath].includes(outputPath)) throw new Error("Output would overwrite input");
const old = existsSync(outputPath)
  ? z
      .object({ metadata: z.object({ inputHash: z.string() }), queries: z.array(queryResultSchema) })
      .parse(JSON.parse(readFileSync(outputPath, "utf8")))
  : null;
if (old !== null && old.metadata.inputHash !== metadata.inputHash)
  throw new Error("Result identity differs; use a new directory");
const output = { metadata: { ...metadata, createdAt: new Date().toISOString() }, queries: old?.queries ?? [] };
const libraries = z
  .array(z.object({ id: z.string() }))
  .parse(sqlite.prepare("SELECT id FROM libraries ORDER BY id").all())
  .map((r) => r.id);
const memberships = z
  .array(z.object({ library_id: z.string(), work_id: z.string() }))
  .parse(sqlite.prepare("SELECT library_id, work_id FROM library_works").all());
async function unchanged(signal: AbortSignal) {
  embedding.assertUnchanged();
  if (getLocalSearchConfigIdentity() !== configIdentity) throw new Error("Search configuration changed");
  await guard.assertUnchanged(signal);
  if (baseline !== null && (await legacyBridgeIdentity(baseline, signal)) !== bridgeIdentity)
    throw new Error("Old bridge index/source changed");
}
mkdirSync(out, { recursive: true });
for (const [queryIndex, query] of fixture.queries.entries()) {
  if (output.queries.some((result) => result.query.id === query.id)) continue;
  const signal = AbortSignal.timeout(600000);
  await unchanged(signal);
  const entry = cache.queries.find((vector) => vector.queryId === query.id);
  if (entry === undefined || entry.text !== query.text || entry.vector.length !== 4096)
    throw new Error(`Missing matching frozen query vector: ${query.id}`);
  const selectedLibraries = query.libraryIds ?? libraries;
  const workIds = [
    ...new Set(
      memberships
        .filter(
          (row) =>
            selectedLibraries.includes(row.library_id) &&
            (query.workIds === undefined || query.workIds.includes(row.work_id)),
        )
        .map((row) => row.work_id),
    ),
  ];
  const scope = { libraryIds: selectedLibraries, workIds };
  const result = queryResultSchema.parse({
    query,
    rankings: {},
    routes: {},
    measurements: {},
    identityBefore: guard.identity,
    identityAfter: "",
  });
  const prepared = new Map<string, z.infer<typeof candidateEvidenceSchema>[]>();
  const rawByArm = new Map<
    string,
    {
      lexical: Awaited<ReturnType<typeof evidenceLexicalSearch>>[];
      vector: Awaited<ReturnType<typeof evidenceVectorSearch>>;
    }
  >();
  // Rotate first arm deterministically to reduce systematic warm-cache ordering bias.
  const ordered = [...arms.slice(queryIndex % 3), ...arms.slice(0, queryIndex % 3)];
  for (const arm of ordered) {
    const started = performance.now();
    const [lexical, vector] = await Promise.all([
      Promise.all(
        uniqueQueryTexts(query.phrases).map((phrase) =>
          evidenceLexicalSearch(arm, [phrase], query.entities, scope, limit, signal),
        ),
      ),
      evidenceVectorSearch(arm, entry.vector, scope, limit, signal),
    ]);
    const retrievalMs = performance.now() - started;
    rawByArm.set(arm.name, { lexical, vector });
    const routes = [
      ...lexical.map((rows) => uniqueRouteCandidates(rows.map((hit) => ({ ...hit.candidate })))),
      uniqueRouteCandidates(vector.map((hit) => ({ ...hit.candidate }))),
    ];
    const fused = rrfFuse(routes, settings.retrieval.rrfK, [
      ...lexical.map(() => settings.retrieval.ftsWeight),
      settings.retrieval.annWeight,
    ]);
    await fillContent(fused);
    const candidates = bestViewPerObject(filterEvidenceCandidates(filterShortChunks(fused), signal));
    prepared.set(arm.name, candidates);
    result.routes[arm.name] = z.json().parse({ lexical, vector });
    result.measurements[arm.name] = {
      retrievalMs,
      rawLexical: lexical.reduce((sum, rows) => sum + rows.length, 0),
      rawVector: vector.length,
      candidates: candidates.length,
    };
  }
  await unchanged(signal);
  const rerankStart = performance.now();
  const shared = args["recall-only"]
    ? null
    : await scoreEvidenceUnion(
        query.text.trim(),
        [...prepared.values()].flat(),
        join(out, "rerank-cache.json"),
        signal,
      );
  result.measurements["unionRerank"] = {
    milliseconds: performance.now() - rerankStart,
    newPairs: shared?.newPairs ?? 0,
    cachedPairs: shared?.cachedPairs ?? 0,
    identity: shared?.identity ?? null,
  };
  for (const arm of arms) {
    const candidates = prepared.get(arm.name);
    if (candidates === undefined) throw new Error("Missing prepared experimental arm");
    const scored =
      shared === null
        ? candidates
        : candidates
            .map((candidate) => ({
              ...candidate,
              rerankScore: z.number().finite().parse(shared.scores.get(candidate.viewId)),
            }))
            .sort((a, b) => b.rerankScore - a.rerankScore);
    result.rankings[`${arm.name}-uncapped`] = scored.slice(0, 50);
    result.rankings[arm.name] = fuseCandidates(scored).slice(0, 50);
    const raw = rawByArm.get(arm.name);
    if (raw === undefined) throw new Error("Missing raw experimental arm");
    const fieldByView = new Map(
      [...raw.lexical.flat(), ...raw.vector].map((hit) => [hit.candidate.viewId, hit.fields]),
    );
    const distribution: Record<string, number> = {};
    for (const hit of [...raw.lexical.flat(), ...raw.vector]) {
      for (const key of [
        `route_body_source:${hit.fields.body_source}`,
        `route_body_reason:${hit.fields.body_reason}`,
        ...(hit.fields.evidence_eligible === true && hit.fields.runtime_eligible === false
          ? [`route_eligible_runtime_rejected:${hit.fields.eligibility_reason}`]
          : []),
      ])
        distribution[key] = (distribution[key] ?? 0) + 1;
    }
    for (const candidate of (result.rankings[arm.name] ?? []).slice(0, 10)) {
      const fields = fieldByView.get(candidate.viewId);
      for (const key of [`top10_body_source:${fields?.body_source}`, `top10_body_reason:${fields?.body_reason}`])
        distribution[key] = (distribution[key] ?? 0) + 1;
    }
    result.measurements[`${arm.name}-distribution`] = distribution;
    if (query.expectEmpty && (raw.lexical.some((rows) => rows.length > 0) || raw.vector.length > 0))
      throw new Error(`Expected empty scope returned candidates: ${query.id}/${arm.name}`);
  }
  if (args.bridge) {
    const arm = armSchema.parse({
      name: "A-old",
      index: manifest.baseline_index,
      lexicalField: "content",
      eligible: false,
    });
    const modern = rawByArm.get("A");
    if (modern === undefined) throw new Error("Missing A bridge arm");
    const [oldLexical, oldVector, oldExact, newExact] = await Promise.all([
      Promise.all(
        uniqueQueryTexts(query.phrases).map((phrase) =>
          evidenceLexicalSearch(arm, [phrase], query.entities, scope, limit, signal),
        ),
      ),
      evidenceVectorSearch(arm, entry.vector, scope, limit, signal),
      evidenceExactSearch(arm, entry.vector, scope, limit, signal),
      evidenceExactSearch(armSchema.parse(arms[0]), entry.vector, scope, limit, signal),
    ]);
    const ranked = (hits: typeof oldVector) => hits.map((hit) => ({ viewId: hit.candidate.viewId, score: hit.score }));
    const overlap = (a: typeof oldVector, b: typeof oldVector) => {
      const ids = new Set(a.map((hit) => hit.candidate.viewId));
      return b.filter((hit) => ids.has(hit.candidate.viewId)).length;
    };
    result.bridge = z.json().parse({
      oldIndex: arm.index,
      newIndex: manifest.index,
      lexicalExactIdsAndScores: JSON.stringify(oldLexical.map(ranked)) === JSON.stringify(modern.lexical.map(ranked)),
      lexicalOld: oldLexical.map(ranked),
      lexicalNew: modern.lexical.map(ranked),
      annOverlap: overlap(oldVector, modern.vector),
      oldAnnExactOverlap: overlap(oldVector, oldExact),
      newAnnExactOverlap: overlap(modern.vector, newExact),
      exactIdsAndScores: JSON.stringify(ranked(oldExact)) === JSON.stringify(ranked(newExact)),
      annOld: ranked(oldVector),
      annNew: ranked(modern.vector),
      exactOld: ranked(oldExact),
      exactNew: ranked(newExact),
      note: "Separate bridge only. Exact score ties can change top-K ID order; inspect IDs/scores before interpreting a mismatch.",
    });
  }
  await unchanged(signal);
  result.identityAfter = guard.identity;
  output.queries.push(queryResultSchema.parse(result));
  writeFileSync(`${outputPath}.tmp`, JSON.stringify(output, null, 2) + "\n", { mode: 0o600 });
  renameSync(`${outputPath}.tmp`, outputPath);
  console.log(
    JSON.stringify({
      query: query.id,
      arms: Object.fromEntries(arms.map((arm) => [arm.name, result.rankings[arm.name]?.length ?? 0])),
      identity: metadata.inputHash,
    }),
  );
}
