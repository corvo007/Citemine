import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { sqlite, DATA_DIR } from "../src/DB/Client";
import { initFromDb } from "../src/Lib/EmbeddingTableRouter";
import { elasticLexicalSearch, elasticVectorSearch } from "../src/Services/Query/Search/ElasticBackend";
import { getElasticConfig } from "../src/Services/Query/Search/ElasticClient";
import { assertElasticProjectionFresh } from "../src/Services/Query/Search/ProjectionGuard";
import type { CandidateEvidence } from "../src/Types/Query";
import { resultSchema, vectorCacheSchema, type BenchQuery } from "./fixtures/es-benchmark-types";
import { captureBenchmarkEmbedding } from "./fixtures/es-embedding-evaluation";

const args = process.argv.slice(2);
function option(name: string): string {
  const index = args.indexOf(`--${name}`);
  if (index < 0) throw new Error(`Missing --${name}`);
  return z
    .string()
    .min(1)
    .parse(args[index + 1]);
}
const inputPath = resolve(option("input"));
const vectorsPath = resolve(option("vectors"));
const outputPath = resolve(option("out"));
if ([inputPath, vectorsPath].includes(outputPath)) throw new Error("Output must not overwrite an input");
const inputText = readFileSync(inputPath, "utf8");
const vectorText = readFileSync(vectorsPath, "utf8");
const input = resultSchema.parse(JSON.parse(inputText));
const cache = vectorCacheSchema.parse(JSON.parse(vectorText));
const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
if (process.env["CITEMINE_SEARCH_BACKEND"] !== "elasticsearch") throw new Error("Select the frozen ES backend");
if (input.metadata["snapshotVerification"] !== "verified-before-and-after") throw new Error("Unverified input");
if (input.metadata.candidateLimit !== 100) throw new Error("This capture requires the same 100-candidate routes");
if (resolve(input.metadata.dataDir) !== resolve(DATA_DIR)) throw new Error("Snapshot directory differs from input");
if (input.metadata.esIndex !== getElasticConfig().index) throw new Error("ES index differs from input");
initFromDb();
const strict = args.includes("--strict-provenance");
const embedding = captureBenchmarkEmbedding(strict);
const { modelFingerprint } = embedding;
embedding.assertCache(cache);
if (input.metadata.modelFingerprint !== modelFingerprint)
  throw new Error("Embedding model fingerprint differs from input or cache");
const vectors = new Map(cache.queries.map((entry) => [entry.queryId, entry]));
if (strict || input.metadata["queryVectorIdentity"] != null) {
  const sourceCache = z.object({ cacheSha256: z.string() }).parse(input.metadata["queryVectorIdentity"]);
  if (sourceCache.cacheSha256 !== hash(vectorText))
    throw new Error("Route capture must use the exact query-vector cache from the source benchmark");
}
if (strict) {
  const provenance = z
    .object({
      mode: z.literal("strict-completed"),
      activeTable: z.string(),
      configuredFingerprint: z.string(),
      completedFingerprint: z.string(),
    })
    .parse(input.metadata["embeddingProvenance"]);
  if (
    provenance.activeTable !== embedding.metadata.activeTable ||
    provenance.configuredFingerprint !== embedding.metadata.configuredFingerprint ||
    provenance.completedFingerprint !== embedding.metadata.completedFingerprint
  )
    throw new Error("Strict source capture has a different completed embedding identity");
}

const libraryIds = z
  .array(z.object({ id: z.string() }))
  .parse(sqlite.prepare("SELECT id FROM libraries ORDER BY id").all())
  .map((row) => row.id);
const membership = z
  .array(z.object({ library_id: z.string(), work_id: z.string() }))
  .parse(sqlite.prepare("SELECT library_id, work_id FROM library_works").all());
function scope(query: BenchQuery) {
  const libraries = query.libraryIds ?? libraryIds;
  const librarySet = new Set(libraries);
  const workSet = query.workIds == null ? null : new Set(query.workIds);
  const allowed = new Set(
    membership
      .filter((row) => librarySet.has(row.library_id) && (workSet == null || workSet.has(row.work_id)))
      .map((row) => row.work_id),
  );
  return { libraryIds: libraries, workIds: [...allowed], allowed };
}
const rankSchema = z.object({ viewId: z.string(), objectId: z.string(), rank: z.number().int().positive() });
const outputSchema = z.object({
  metadata: z.object({
    version: z.literal(1),
    inputHash: z.string(),
    vectorCacheHash: z.string(),
    modelFingerprint: z.string(),
    embeddingProvenance: z.object({}).passthrough(),
    projectionIdentityBefore: z.string(),
    projectionIdentityAfter: z.string(),
    candidateLimit: z.literal(100),
    normalization: z.string(),
    createdAt: z.string(),
    snapshotVerification: z.string(),
  }),
  queries: z.array(z.object({ queryId: z.string(), lexical: z.array(rankSchema), vector: z.array(rankSchema) })),
});

/** Match benchmark uniqueViews exactly, before any quality filter or object dedup. */
function routeRanks(candidates: CandidateEvidence[], allowed: Set<string>) {
  const seen = new Set<string>();
  const ranks: z.infer<typeof rankSchema>[] = [];
  for (const candidate of candidates) {
    if (!allowed.has(candidate.workId)) throw new Error("Raw capture violated work scope");
    if (seen.has(candidate.viewId)) continue;
    seen.add(candidate.viewId);
    ranks.push({ viewId: candidate.viewId, objectId: candidate.objectId, rank: ranks.length + 1 });
  }
  return ranks;
}

const projectionIdentityBefore = await assertElasticProjectionFresh(AbortSignal.timeout(120_000));
embedding.assertUnchanged();
if (projectionIdentityBefore !== input.metadata["projectionIdentity"])
  throw new Error("Frozen projection differs from the source capture");
const output = outputSchema.parse({
  metadata: {
    version: 1,
    inputHash: hash(inputText),
    vectorCacheHash: hash(vectorText),
    modelFingerprint,
    embeddingProvenance: embedding.metadata,
    projectionIdentityBefore,
    projectionIdentityAfter: "",
    candidateLimit: 100,
    normalization: "First unique view per flattened modality, contiguous ranks; before quality or object filtering",
    createdAt: new Date().toISOString(),
    snapshotVerification: "in-progress",
  },
  queries: [],
});
for (const query of input.queries) {
  embedding.assertUnchanged();
  const entry = vectors.get(query.id);
  if (entry == null || entry.text !== query.text || entry.vector.length !== cache.dimensions)
    throw new Error(`Missing or stale cached query vector: ${query.id}`);
  if (!entry.vector.some((value) => value !== 0)) throw new Error(`Zero query vector: ${query.id}`);
  const selected = scope(query);
  const signal = AbortSignal.timeout(120_000);
  const [lexical, vector] = await Promise.all([
    elasticLexicalSearch(query.phrases, 100, selected, query.entities, signal),
    elasticVectorSearch([entry.vector], 100, selected, signal),
  ]);
  signal.throwIfAborted();
  embedding.assertUnchanged();
  output.queries.push({
    queryId: query.id,
    lexical: routeRanks(lexical, selected.allowed),
    vector: routeRanks(vector, selected.allowed),
  });
  console.log(`Captured ${query.id}: lexical=${lexical.length}, vector=${vector.length}`);
}
const projectionIdentityAfter = await assertElasticProjectionFresh(AbortSignal.timeout(120_000));
if (projectionIdentityAfter !== projectionIdentityBefore) throw new Error("Projection changed during capture");
embedding.assertUnchanged();
output.metadata.projectionIdentityAfter = projectionIdentityAfter;
output.metadata.snapshotVerification = "verified-before-and-after";
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, JSON.stringify(outputSchema.parse(output), null, 2) + "\n", { mode: 0o600 });
console.log(`Saved ${output.queries.length} raw route rankings: ${outputPath}`);
