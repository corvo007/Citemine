# Elasticsearch retrieval experiment

## Purpose and scope

The experiment compares Elasticsearch with the existing SQLite FTS5 and LanceDB retrieval path on the same local literature corpus. It measures engine latency, candidate quality, evidence identity, and scope correctness before choosing a production migration. The branch starts at `70268050f62fe44fb6721f2ab7beada95dc6cac9`.

The user explicitly requested a separate experimental branch and an empirical comparison. The existing engine stays available as the control. This experiment-specific backend selection is intentional; it does not establish a permanent dual-engine product architecture.

The Mac corpus is authoritative. The Windows checkout is outside this task and remains unchanged. SQLite business data, evidence objects, local PDFs, and existing embeddings remain the source of truth. No embedding regeneration or PDF reacquisition is required for the backfill.

## Controlled design

- Snapshot SQLite consistently and copy the Lance dataset before importing application modules. Application startup mutates its database, so evaluations use only the snapshot.
- Index one parent document per retrieval view. Multiple embeddings belonging to a view become nested vector parts; missing embeddings remain explicit text-only documents.
- Pin Elasticsearch 9.5.5 and verify the official archive SHA-512. Use a single local node with Basic licensing, TLS, authentication, a 2 GiB JVM heap, and loopback-only ports 19200/19300.
- Reuse corpus embeddings and cache query embeddings once. Compare keyword, vector, and hybrid candidates under the same scope and candidate limits. Hold fusion and reranking policies constant before tuning them.
- Measure warm repeated interleaved queries separately from startup, indexing, embedding API latency, and generation latency. Record the number of repetitions and machine resource settings.

## Quality interpretation

ANN recall against exact cosine neighbors measures approximate-vector fidelity, not semantic relevance. Known-source recall and MRR measure recovery of designated source documents, not exhaustive topic coverage.

Topical relevance requires blinded pooled evidence judgments. Report judged coverage, Precision@k, nDCG@k, false discovery proportion, and recall within the judged pool. An incomplete pool cannot establish global corpus recall or the statistical false-positive rate, whose denominator requires all irrelevant documents. AI-assisted labels are provisional and must be identified as such; disagreements and unjudged items remain visible.

Evidence IDs must resolve back to the same SQLite content. Empty scopes, disjoint library/paper scopes, missing vectors, and unavailable ES are explicit correctness checks. A service failure must not masquerade as an empty literature result.

## Current stage and production gate

This branch first implements a frozen-corpus experiment with guarded opt-in application integration and reproducible backfill/evaluation tools. A frozen index is not a production synchronization service. Before retiring LanceDB/FTS5, implement durable projection updates for ingestion, metadata, library membership, deletion, reindexing, visibility barriers, and recovery; then run live UI/CLI/MCP/DR end-to-end validation.

Two full measured rounds are complete; see [results and decision](../research/2026-10-16-elasticsearch-experiment-results.md). The final float-rescored ES configuration matches strict top10 precision but has higher local latency. The original quantized configuration showed an exploratory semantic-precision gain with reduced exact-neighbor fidelity. Keep the existing default backend while investigating these tradeoffs on independent queries.

## References

- [Official archive installation and checksum verification](https://www.elastic.co/docs/deploy-manage/deploy/self-managed/install-elasticsearch-from-archive-on-linux-macos)
- [Dense-vector mapping](https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/dense-vector)
- [Nested kNN search](https://www.elastic.co/docs/solutions/search/vector/knn/nested-knn-search)

## Execution record

The full snapshot is indexed and verified: 1,725 works, 91,742 retrieval views, and 91,223 nested vector parts. Alias `citemine-es-experiment` points to `citemine-es-experiment-20261016-v2`. The verification compares every parent, metadata field, content hash, and vector. Forty float32 negative-zero components became positive zero through JSON; every nonzero component is bit-identical. Original vector-byte hashes remain preserved.

The query backend is selected with `CITEMINE_SEARCH_BACKEND=elasticsearch`. Quick search accepts local mode only. DR corpus ingestion, tagging, and removal fail before mutation. Startup skips corpus cleanup and Lance compaction so the frozen source remains usable. The projection guard checks the SQLite corpus fingerprint, embedding identity, and Lance version; changing these invalidates retrieval. Standalone management endpoints are not a read-only sandbox and must not be used against the evaluation snapshot.

The first measured configuration used int8 HNSW without float rescoring and lost exact-neighbor recall. A separate, post-baseline parameter sweep (`scripts/es-ann-sweep.ts`) compared four settings on the ten fixed oracle queries without semantic labels. Float rescoring with oversample 2 restored Recall@10 from 0.65 to 1.00 and Recall@20 from 0.655 to 0.995. Increasing oversampling or candidate count produced no further recall gain in this sample. The backend now requests oversample 2; the first results remain preserved and the revised configuration receives its own full benchmark directory. This is exploratory tuning, not held-out validation. See [Elastic's rescoring semantics](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-knn-query#knn-query-top-level-params).

Execution artifacts live outside Git at `../es-experiment/`: `snapshot/`, `runtime/`, backfill manifests, `results/`, and `results-rescored/`. Both rounds have complete hybrid-pool judgments and scored summaries. ES was stopped after measurement to release resources; its index remains available. The existing six untracked research helper scripts are unrelated and remain untouched. See `scripts/fixtures/es-evaluation-protocol.md` for the fixed queries, scoring definitions, and complete measurement commands.

### Local operation

Run from the repository root, with the project's Node runtime on PATH:

```sh
export CITEMINE_ES_RUNTIME_DIR="$(pwd)/../es-experiment/runtime"
export CITEMINE_DATA_DIR="$(pwd)/../es-experiment/snapshot"
export CITEMINE_ES_BENCHMARK_SNAPSHOT=1
node scripts/es-local.mjs start
node scripts/es-local.mjs status
node scripts/es-local.mjs run -- node --import tsx scripts/es-benchmark.ts run --warmups 1 --repetitions 5 --out ../es-experiment/results-new --vectors ../es-experiment/results/query-vectors.json
```

Choose an unused output directory for each rerun; existing result files are not append-only. Application trials must additionally set `CITEMINE_SEARCH_BACKEND=elasticsearch` and use an isolated daemon port. The runtime wrapper supplies TLS trust and credentials without placing secrets in command arguments. Use `node scripts/es-local.mjs stop` to release the local ES process. Native installation currently supports macOS/Linux; the Windows checkout has not been modified or tested.

### Remaining production work

1. Durable outbox and idempotent projection updates for ingestion, metadata, membership, deletion, and embedding changes, with retry and visibility barriers.
2. Recovery/rebuild lifecycle and live UI/CLI/MCP/DR validation, including acquisition followed immediately by search.
3. Native metadata prefilters, analyzer/ranking tuning on a development set, and a separately judged holdout. This first comparison retains shared fusion and postfilter policy.
4. Concurrent-load, cold-start, memory, and end-to-end measurements before choosing a default backend. The current benchmark measures warm single-request retrieval.
