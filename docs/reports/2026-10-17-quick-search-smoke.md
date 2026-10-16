# Actual QuickSearch list-only smoke on isolated snapshots

Both actual `executeQuery` checks passed: the Elasticsearch positive run passed 11/11 checks, and a separate legacy-backend embedding-configuration conflict run passed 11/11. These checks establish execution and evidence provenance for the frozen source version below. They do not measure relevance or establish strict P@10 ≥80%.

## Isolation and version

The harness created two independent APFS clones of the completed `quality-round/reembedded/snapshot`, under `quality-round/quick-smoke/snapshot` and `quality-round/quick-smoke/conflict/snapshot`. A realpath and marker guard restricts execution to these disposable directories. The existing snapshot guard loads before database modules; `initFromDb()` reads the active vector table. The harness does not initialize or migrate the database, ingest papers, or reindex. Query-history writes occur only in the clones.

The tested HEAD was `59d3565b2e10bcdde1f1ee458e332c050c8d1d4b`, with complete-source policy hash `767400296eb716179f3207bfcdf4400f62d7a9440060e1cae7c4412efcdf124e`. Source hashes were unchanged during both runs. This hash identifies the tested working-tree content, including the frozen filter changes; HEAD alone is insufficient to reproduce it.

The source snapshot's SQLite SHA256 remained `c7b4c62f6aefc0bb5ccc31d8d08bb393db8690b344eef57522909e8ad5813b79`, its WAL remained empty, and its Lance file size/mtime inventory was unchanged afterward. The clone manifest verifies distinct inodes and link count 1 rather than hardlinks. Neither production nor the source snapshot was opened for writes. Both foreground processes exited; no application daemon was started.

## Actual positive execution

The query was frozen dev q24, “What limits endosomal escape of siRNA delivered by lipid nanoparticles?”, in the actual library `lib-4dd15ae6c14e` (BNCT Research Map, 347 works). Membership of both core siRNA endosomal-escape/recycling papers was checked before execution. The backend was the local TLS Elasticsearch alias `citemine-es-experiment-fixed-vectors`.

The call used actual planning, embedding, retrieval, reranking, evidence building, and persistence, with `listOnly=true` to omit answer generation. The current settings were `maxCandidates=50`, `reranker.topN=100`, and `minRerankScore=0.05`. No credentials or full provider settings appear in the result evidence.

| Observation | Positive run |
| --- | --- |
| Query ID | `q-smoke-positive-fa59e4b2-fd2a-43f3-87b5-e08c4ddd00e4` |
| Persisted status | `done` |
| Reranker input objects | 67 |
| Persisted evidence contexts | 25 |
| Unique works | 15 |
| Unique works in first ten | 8 |
| Maximum same-work share in first ten | 20% |
| Single-run elapsed time | 8.966 s |
| Checks passed | 11/11 |

Every context resolved through `candidateTrace` to its stored evidence object and work, belonged to the selected library, and matched the exact content of a stored retrieval view. SSE evidence, persisted contexts, and candidate traces had one-to-one identity and content-hash correspondence. There were no unexpected degradation, answer, or answer-delta events and no answer text. Completed embedding identity, active Lance table/version/rows, Elasticsearch projection identity, and source corpus fingerprint were unchanged.

The work counts describe structural diversity across all returned passages, not independently judged direct-evidence diversity. The elapsed time is a single orchestration smoke including actual planning and guards, not a latency benchmark. It is not directly comparable with cached-plan LocalRetrieval timing; overlapping stage durations must not be summed.

## Actual embedding-conflict execution

On the separate legacy clone, the writer changed only `embedding.maxInputChars` by +1 at the actual `reranking/start` progress event. This made the query's embedding snapshot incompatible. Query `q-smoke-conflict-2dfb399b-6d11-49ef-b3d8-32ebdd1560f7` raised `ConflictError`, persisted status `error`, and emitted and saved zero evidence contexts. All 11 checks passed; elapsed time was 5.923 s. The harness restored the clone's original setting in `finally`; completed identity and corpus fingerprint matched their prior state afterward.

This is an embedding-provenance conflict check. It does not test reranker-configuration changes. A reranker-local configuration snapshot is captured after the progress callback, so detecting a change in that callback requires the executor's configuration guard. The subsequent reranker-guard run is retained separately under `quality-round/quick-reranker-guard/` and is not incorporated into these frozen-version results.

## Evidence and interpretation boundaries

Artifacts are retained outside Git under `../es-experiment/quality-round/quick-smoke/`, relative to the repository:

- `execute-query-smoke.mts`, `quick-guard.mts`, `prepare-clones.py`, and `clone-manifest.json` preserve the executable harness and isolation checks.
- `positive-result.json` SHA256: `45573fe9eec415a757ed3e7a672a80a362930b47983156609111f518a7be7c81`.
- `conflict-result.json` SHA256: `4ad4446a5edd6cee8841d4c293efb6cebc92994d5b9230ac56467399c818d0c2`.
- `stage-summary.json`, `source-preservation-check.json`, and trace files inside each clone preserve stage counts, timing, and source checks. The result files contain sanitized SSE sequences and content hashes.

The tested QuickSearch still capped candidates at two per work before reranking and used position-aware score blending. Its selected-library planning, early-query routes, metadata filters, and final display policy also differ from the cached LocalRetrieval benchmark. These smoke results cannot be described as validation of a fully unified ranking path. A later table-filter boundary issue involving Appendix/Supplementary captions was identified independently; this smoke does not certify that case. Any later filter, ranking, or configuration-guard change needs separately versioned verification.
