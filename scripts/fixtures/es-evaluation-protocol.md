# Elasticsearch exploratory retrieval evaluation

Status: executable protocol; inspect generated results for measured outcomes. The corpus snapshot, ES version, and branch revision are recorded by the experiment scripts. This is an experimental backend comparison, not certification for replacing the live database.

## Question and controlled variables

Does replacing SQLite FTS5 + LanceDB retrieval with Elasticsearch improve retrieval latency and scientific passage relevance on this user's indexed corpus? The 26 topical queries, four known-source queries, and four scope contracts in `es-queries.json` were authored before inspecting either backend's ranked results. The topics include BNCT mechanisms, the proposed retained-boron research, methodological pitfalls, multilingual questions, and four other topics already represented in the corpus. This convenience sample is not a held-out or representative population benchmark.

Both backends receive the same query texts, keyphrases, core entities, cached query embeddings, library/work intersection, candidate budget, and output depth. Corpus vectors are reused. Embedding network time is outside the timed region. The benchmark records a credential-free embedding fingerprint and refuses stale query text or mismatched model configuration. It uses the configured query embedding provider once to build the cache; no planner or fresh query rewrite is invoked.

The main hybrid comparison applies one vote per unique retrieval view per route, the existing weighted RRF plus rank bonus, the same existing chunk-quality filter, and one best-ranked view per evidence object. No per-paper diversity cap is imposed, matching the evidence-centric DR/MCP evaluation goal. A separate original-legacy hybrid retains the old duplicate-vector voting to expose that confound. The production pipeline includes additional planning, guard checks, reranking, and answer generation, which are not timed here.

## Timing

Use one complete warmup and five measured passes, shuffled with a fixed seed. Query order and backend order change each pass. Each request completes before the next begins: this is single-concurrency, warm-cache client-observed latency, including the ES HTTP/JSON overhead, content hydration, shared filtering, and fusion. P50/P95 pool the same query mixture across repeated passes. Errors are counted and excluded from successful-latency quantiles, never silently treated as empty successes. Empty-scope contract cases are excluded from aggregate latency. The script does not flush OS caches and makes no cold-start or concurrent-throughput claim.

Before timing, finish backfill and refresh; do not run backfill, embedding API requests, or the exact oracle concurrently with the timed benchmark. Record indexing time and resource usage separately. A service restart or different HNSW configuration is a new experimental run.

## Relevance judgments

Create a shuffled union of top10 unique objects from each hybrid system, with backend labels and ranks hidden. Preserve title, DOI, page, full longest stored view text, and a content hash. Grade the passage against the question-specific criterion: **0** irrelevant, **1** contextual/tangential, **2** directly addresses the requested scientific relation. A prestigious title alone never establishes passage relevance. Longest-view assessment is at object level and may include context beyond the exact returned view; the retrieval unit and this assessment choice must stay explicit.

Store one `{queryId, objectId, grade, rationale, assessor}` entry per judged pair. AI-assisted labels are provisional and require researcher adjudication before scientific conclusions. Multiple assessors can independently review the same hidden pool; reconcile disagreement before adding one final label. Do not count agreement among agents as independent human validation. Freeze initial labels before analyzer/ranking tuning, and use a fresh holdout for later acceptance testing.

Executed-run clarification: a bare title, heading, or bibliography entry without substantive passage evidence receives 0. The ANN-only parameter diagnostic ran while blinded assessors finished their allocations; semantic labels were not consulted for parameter selection. Its second full run is still an exploratory same-query test. Reused labels require identical question, criterion, projection identity, source metadata, and content bytes. The final pool hash changes and must receive a new qrels envelope. Compare pooled recall/nDCG within a round; different pools have different denominators.

The qrels JSON envelope requires `version`, `status`, `poolSha256`, `resultSha256`, `fixtureHash`, and `judgments`. The hashes bind labels to the exact saved blind pool, retrieval result bytes, and original query fixture. Scoring rejects mismatched hashes, duplicate labels, and labels for objects outside that frozen pool. Pool regeneration verifies the current projection identity against the saved run before reading text, and checks it again afterward; it cannot silently pair old rankings with new passages.

Strict precision counts grade2 only. Grade1 earns partial nDCG credit but is outside the strict-relevance set. Report judged coverage, judged precision, false discovery among returned items, and precision bounds for unjudged items. Never convert all unjudged items into known negatives. NDCG and MRR use explicit unjudged-zero labels in their names; paired primary comparisons require complete top10 judgments on both systems. Macro summaries for differently judged systems may have different query counts and are not directly comparable without a matched subset.

Recall is **pooled recall** relative to the explicitly judged relevant union; it cannot estimate every relevant passage in the corpus. Known-item Recall/MRR uses four independently selected DOI/catalog targets and measures source identification only. It is separate from scientific relevance. Without a census of relevant and irrelevant corpus items, classification accuracy, specificity, and true false-positive rate are not estimated. "False discovery" means irrelevant or merely contextual results divided by returned results, not false positives divided by all irrelevant corpus passages.

Use paired query-level bootstrap intervals (2,000 resamples, fixed seed) for ES-minus-baseline precision and pooled nDCG. The exploratory sample and AI labels limit interpretation; a narrow interval does not establish a universal backend advantage.

## ANN oracle and scope

For ten prespecified queries, Lance performs exact flat cosine and L2 search with the vector index bypassed, scoped identically. Compare unique top10/top20 view IDs against each approximate backend. This measures nearest-neighbor fidelity, not relevance. Keep both exact metrics because old Lance search does not explicitly set a distance. Request100 before view deduplication; inspect ties or unusually fragmented views if boundary differences occur.

The old low-level FTS helper ignores empty arrays, so the benchmark adapter reproduces higher-level empty-intersection handling before invoking it. ES receives explicit empty scopes directly. Contract results therefore verify adapter/backend behavior, not proof that the old end-to-end application leaked data. The experiment separately passed real endpoint and stale-projection smoke checks; full live ingestion/DR migration remains outside frozen-snapshot validation.

The candidate budget is per backend request. Lance returns vector rows, while nested ES returns parent views. Shared fusion removes duplicate votes, but a split view can consume multiple slots before the Lance cutoff. The original-voting ablation separates scoring policy from the backend comparison; this finite candidate-boundary difference remains explicit rather than being called perfect implementation equivalence.

## Reproduction

Create and verify the frozen snapshot and ES alias using the migration tools first. Run from the repository root with Node on PATH. The runtime wrapper reads local credentials into child-process environment variables; do not paste credentials into command arguments or artifacts.

```sh
export CITEMINE_DATA_DIR="$(pwd)/../es-experiment/snapshot"
export CITEMINE_ES_RUNTIME_DIR="$(pwd)/../es-experiment/runtime"
export CITEMINE_ES_BENCHMARK_SNAPSHOT=1
node scripts/es-local.mjs run -- node --import tsx scripts/es-benchmark.ts embed
node scripts/es-local.mjs run -- node --import tsx scripts/es-benchmark.ts run --warmups 1 --repetitions 5
node scripts/es-local.mjs run -- node --import tsx scripts/es-benchmark.ts oracle
node scripts/es-local.mjs run -- node --import tsx scripts/es-benchmark.ts score --qrels /absolute/path/to/adjudicated-qrels.json
```

The default output directory is `../es-experiment/results/`. It contains cached vectors, all retrieval observations, blind pool, metrics, and the exact-neighbor audit. `--out`, `--vectors`, `--results`, `--queries`, `--query-ids`, `--systems`, `--candidate-limit`, `--top-k`, and `--seed` support controlled reruns. Preserve earlier run directories when tuning. `score` validates duplicate labels and emits a report with explicit unjudged coverage. `pool` regenerates a hidden pool from a saved run without rerunning retrieval. The fixture metric test is independently executable with `node --import tsx scripts/fixtures/es-benchmark-metrics.test.ts` and requires no live database or ES.
