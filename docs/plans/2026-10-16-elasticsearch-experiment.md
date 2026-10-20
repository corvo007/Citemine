# Elasticsearch retrieval experiment

Status (2026-10-20): retired after explicit user approval. The experimental code, scripts and local ES runtime/index directory have been removed. SQLite FTS5 + LanceDB remain the only application retrieval backend. See [retirement decision](2026-10-20-elasticsearch-retirement.md). The design and measurements below are historical records.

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

## Historical production gate

The experiment implemented a frozen-corpus backend with guarded opt-in integration. Durable projection updates for ingestion, metadata, library membership, deletion, reindexing, visibility barriers and recovery were not implemented.

Two full measured rounds were completed; see [results](../research/2026-10-16-elasticsearch-experiment-results.md). The final float-rescored ES configuration matched strict top10 precision but had higher local latency. The original quantized configuration showed an exploratory semantic-precision gain with reduced exact-neighbor fidelity. These tradeoffs did not justify maintaining a second backend for the current deployment.

## References

- [Official archive installation and checksum verification](https://www.elastic.co/docs/deploy-manage/deploy/self-managed/install-elasticsearch-from-archive-on-linux-macos)
- [Dense-vector mapping](https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/dense-vector)
- [Nested kNN search](https://www.elastic.co/docs/solutions/search/vector/knn/nested-knn-search)

## Execution record

The full snapshot is indexed and verified: 1,725 works, 91,742 retrieval views, and 91,223 nested vector parts. Alias `citemine-es-experiment` points to `citemine-es-experiment-20261016-v2`. The verification compares every parent, metadata field, content hash, and vector. Forty float32 negative-zero components became positive zero through JSON; every nonzero component is bit-identical. Original vector-byte hashes remain preserved.

The query backend is selected with `CITEMINE_SEARCH_BACKEND=elasticsearch`. Quick search accepts local mode only. DR corpus ingestion, tagging, and removal fail before mutation. Startup skips corpus cleanup and Lance compaction so the frozen source remains usable. The projection guard checks the SQLite corpus fingerprint, embedding identity, and Lance version; changing these invalidates retrieval. Standalone management endpoints are not a read-only sandbox and must not be used against the evaluation snapshot.

The first measured configuration used int8 HNSW without float rescoring and lost exact-neighbor recall. A separate, post-baseline parameter sweep (`scripts/es-ann-sweep.ts`) compared four settings on the ten fixed oracle queries without semantic labels. Float rescoring with oversample 2 restored Recall@10 from 0.65 to 1.00 and Recall@20 from 0.655 to 0.995. Increasing oversampling or candidate count produced no further recall gain in this sample. The backend now requests oversample 2; the first results remain preserved and the revised configuration receives its own full benchmark directory. This is exploratory tuning, not held-out validation. See [Elastic's rescoring semantics](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-knn-query#knn-query-top-level-params).

Historical artifacts remain outside Git at `../es-experiment/`, except `runtime/`, which was explicitly approved for deletion on 2026-10-20. That directory contained the ES installation, archive, indices, logs and credentials. It cannot be restarted from this checkout.

The experimental protocol, fixed-query fixtures and scripts were removed with the backend. Their historical versions remain in Git, including commit `891c9cc`. Raw measurements and mixed-purpose follow-up experiments were not included in the approved deletion scope. Unrelated research helper scripts remain untouched.
