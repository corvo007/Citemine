import "./fixtures/es-snapshot-guard";
import { parseArgs } from "node:util";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { sqlite } from "../src/DB/Client";
import { initFromDb } from "../src/Lib/EmbeddingTableRouter";
import { getSettings } from "../src/Services/Settings";
import { getEmbeddingCompatibility } from "../src/Services/Ingestion/EmbeddingProvenance";
import { localRetrieval } from "../src/Services/Query/LocalRetrieval";
import { getLocalSearchConfigIdentity } from "../src/Services/Query/LocalSearchPolicy";
import { assertElasticProjectionFresh } from "../src/Services/Query/Search/ProjectionGuard";
import { fixtureSchema } from "./fixtures/es-benchmark-types";
import { queryPlanSchema, candidateEvidenceSchema } from "../src/Types/Query";
import { required } from "./fixtures/es-benchmark-metrics";
import { createTracer } from "../src/Lib/Pipeline/Tracer";
const args = parseArgs({
  options: {
    queries: { type: "string" },
    plans: { type: "string" },
    out: { type: "string" },
    "fts-only": { type: "boolean", default: false },
  },
}).values;
if (process.env["CITEMINE_SEARCH_BACKEND"] !== "elasticsearch")
  throw new Error("This capture requires a verified Elasticsearch projection");
const fixturePath = z.string().parse(args.queries),
  plansPath = z.string().parse(args.plans),
  out = z.string().parse(args.out);
const fixture = fixtureSchema.parse(JSON.parse(readFileSync(fixturePath, "utf8")));
const plansText = readFileSync(plansPath, "utf8");
const plans = z
  .object({
    fingerprint: z.string(),
    queries: z.array(z.object({ id: z.string(), text: z.string(), plan: queryPlanSchema, milliseconds: z.number() })),
  })
  .parse(JSON.parse(plansText));
if (new Set(plans.queries.map((q) => q.id)).size !== plans.queries.length)
  throw new Error("Duplicate planner question IDs");
if (new Set(fixture.queries.map((q) => q.id)).size !== fixture.queries.length)
  throw new Error("Duplicate fixture question IDs");
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
initFromDb();
const projection = await assertElasticProjectionFresh(AbortSignal.timeout(120000));
const settings = getSettings(),
  fingerprint = getLocalSearchConfigIdentity();
const compatibility = getEmbeddingCompatibility(settings.embedding, settings.retrieval.skipImages);
const expectedKeywordMessage =
  args["fts-only"] && !compatibility.compatible ? `${compatibility.reason} Using keyword search only.` : null;
const sourceFiles = execFileSync("rg", ["--files", "src"], { encoding: "utf8" }).trim().split("\n").sort();
const sourceHead = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const policyHash = hash({
  head: sourceHead,
  files: sourceFiles.map((path) => ({ path, hash: hash(readFileSync(path, "utf8")) })),
});
const identity = hash({
  fixture,
  plans,
  fingerprint,
  projection,
  policyHash,
  ftsOnly: args["fts-only"],
  script: readFileSync(import.meta.filename, "utf8"),
});
const libraryIds = z
  .array(z.object({ id: z.string() }))
  .parse(sqlite.prepare("SELECT id FROM libraries ORDER BY id").all())
  .map((r) => r.id);
const queryOutputSchema = z.object({
  query: z.object({ id: z.string(), text: z.string(), criterion: z.string() }).passthrough(),
  candidateCount: z.number(),
  rerankMilliseconds: z.number(),
  pipelineMilliseconds: z.number(),
  returnedCount: z.number(),
  rankings: z.record(z.string(), z.array(candidateEvidenceSchema)),
});
const old = existsSync(out + "/ablations.json")
  ? z
      .object({ metadata: z.object({ inputHash: z.string() }), queries: z.array(queryOutputSchema) })
      .parse(JSON.parse(readFileSync(out + "/ablations.json", "utf8")))
  : null;
if (old && old.metadata.inputHash !== identity)
  throw new Error("Pipeline result identity differs; use a new output directory");
const output = {
  metadata: {
    inputHash: identity,
    model: settings.reranker.model,
    configFingerprint: fingerprint,
    sourceHead,
    policyHash,
    createdAt: new Date().toISOString(),
    projectionIdentity: projection,
    plansHash: hash(plansText),
    plannerFingerprint: plans.fingerprint,
    method:
      "Actual localRetrieval with cached question-only planner, 100 per independent query route, rerank all surviving candidates, retain first 50; no answer generation. Rerank span and total pipeline milliseconds are separate; planner timing is cached separately. candidateCount is the reranker input count, returnedCount is the output count.",
    ftsOnly: args["fts-only"],
  },
  queries: old?.queries ?? [],
};
mkdirSync(out, { recursive: true });
for (const query of fixture.queries.filter((q) => !q.expectEmpty && q.knownWorkIds.length === 0)) {
  if (output.queries.some((q) => q.query.id === query.id)) continue;
  const saved = required(plans.queries.find((p) => p.id === query.id));
  if (saved.text !== query.text || saved.plan.originalQuestion !== query.text)
    throw new Error("Planner question differs");
  const start = Date.now(),
    degradations: string[] = [];
  const tracer = createTracer(query.id);
  const results = await localRetrieval(saved.plan, {
    libraryIds,
    topK: 50,
    retrievalConfig: { ...settings.retrieval, maxCandidates: 100 },
    ftsOnly: args["fts-only"],
    signal: AbortSignal.timeout(300000),
    onDegradation: (msg) => degradations.push(msg),
    tracer,
  });
  if (degradations.some((msg) => msg !== expectedKeywordMessage))
    throw new Error("Unexpected pipeline degradation: " + degradations.join("; "));
  if (getLocalSearchConfigIdentity() !== fingerprint || (await assertElasticProjectionFresh()) !== projection)
    throw new Error("Pipeline source/config changed");
  output.queries.push({
    query,
    candidateCount: z
      .number()
      .parse(tracer.getSpans().find((s) => s.name === "rerank_api")?.attrs["candidateCount"] ?? 0),
    rerankMilliseconds: tracer.getSpans().find((s) => s.name === "rerank_api")?.durationMs ?? 0,
    pipelineMilliseconds: Date.now() - start,
    returnedCount: results.length,
    rankings: { [args["fts-only"] ? "planned-keyword" : "planned-hybrid"]: results },
  });
  writeFileSync(out + "/ablations.json", JSON.stringify(output, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ query: query.id, milliseconds: Date.now() - start, returned: results.length }));
}
