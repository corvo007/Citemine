# Daily runtime switched to Qwen3 text embeddings

On 2026-10-18 the user explicitly requested adoption of the already rebuilt text-model index. This supersedes the VL-model choice in the [earlier daily deployment](2026-10-18-daily-runtime-deployment.md). The active daily backend remains SQLite/FTS + LanceDB.

## Model and data change

- Embedding: `Qwen/Qwen3-Embedding-8B`, 4,096 dimensions, validated batch size 32; the existing provider, endpoint and input-character limit are preserved.
- Query instruction: `qwen3-text-retrieval-v1`; completed index fingerprint `378addc352804c216b96f3417331bd4c818459c427199f22771705d940cd62ef`.
- Active vector table: `embeddings`. Reranker remains `Qwen/Qwen3-Reranker-8B`; planner, answer model, credentials and other payload settings are unchanged.
- All 91,742 original retrieval-view rows match the completed text snapshot exactly. Its 91,756 genuine text vectors were reused, with their per-view multiplicity and float32 contents verified unchanged.
- The daily library had grown to 1,729 works and 92,002 views. All 260 additional views were embedded using the existing production embedding writer and text-model configuration. At cutover the table contains 92,016 vectors covering every view.
- The current application bundle is unchanged. This is a local model/data deployment, not a source-code default change for fresh installations, ES adoption or a new reranker.

## Acceptance evidence

- The candidate passes full vector dimension/nonzero/finite/source-association checks, exact reused-vector comparison and six sampled self-retrieval checks.
- Before cutover, all original SQLite table rows were preserved. Only embedding model and batch size changed in the settings payload; provenance and model/index routing metadata changed consistently.
- The compiled server starts successfully and reports the text model with `reindexRequired=false`.
- Daily CLI query `q-1792291870225-k6ll3m` completes answer generation and persistence in 38.369 seconds, with 100 contexts: 68 attributed to ANN and 32 to FTS. This single run is not a latency or quality benchmark.
- Five daily MCP search passages round-trip to identical bodies and object IDs using their displayed chunk indices.
- A code-blind agent ingested *Drowning in Documents: Consequences of Scaling Reranker Inference*, DOI `10.48550/arxiv.2411.11767`, into `Text model acceptance 2026-10-18` (`lib-95ef8e6564b9`). The new work `online-1792291963663-0-7dqb` has full text and 77 new retrieval views/vectors. The agent completed search/read and a 213-word cited note; raw feedback reports 13 calls including retries.
- Post-ingestion scanning verifies 92,079 views / 92,093 valid vectors, full coverage and unchanged original text vectors. All 1,729 pre-switch work rows remain unchanged; the library now has 1,730 works. Original library membership, queries, contexts and DR events are preserved. The rollback's 37,480 files and frozen text snapshot's 573 files match their pre-cutover hashes.

## Preservation and rollback

Acceptance triage: two agent searches returned no evidence because they omitted `libraryId`, which defaults to the active BNCT library. Replaying each identical query with only the new library ID supplied returned six passages. This controlled follow-up explains those empty results without attributing them to model relevance. The raw feedback is retained unchanged, and the daily guide now explicitly documents library scope. Original bridge output files later contained successful search/ingestion responses; premature reads of still-running command output caused unnecessary retries. The newly ingested conclusion at chunk 49 was also read successfully in the follow-up.

A background compaction attempt logged a retryable concurrent-rewrite conflict; another compaction completed. The subsequent full-vector scan passed. No index corruption or failed search resulted in this acceptance run.

Private deployment artifacts: `../citemine-text-cutover-20261018/` relative to the repository. `rollback-vl-data/` preserves the complete immediately preceding daily VL database, files and vector index. The frozen text-model experiment and earlier original-data backup remain intact.

To roll back, stop the owned daily services, retain the current `data` directory in a new backup, and copy `rollback-vl-data` back as the project's `data`. The current bundle and launchers work with that saved VL configuration. Preserve post-switch additions before rollback. Detailed instructions are in workspace `outputs/CiteMine_日常使用与回退.md`.

The incremental observer initially queried a stale Lance table handle and reported no count growth. A fresh-handle full scan verified the actual 260 added vectors; the observer correction is recorded in `incremental.json`. Stopped, checkpointed SQLite snapshots were opened immutably for verification because read-only WAL opening without sidecar files failed in the local Python runtime.

## Relevance boundary

The [matched development comparison](2026-10-17-text-embedding-full-corpus-result.md) found capped direct P@10 of 41.67% for VL and 43.81% for text, with mean direct work records per query increasing from 3.071 to 3.214. Those are reused-question component results with provisional AI labels. This cutover adopts that observed improvement at the user's request; it does not establish unseen-question performance, statistical significance, or the 80% target. No new full Deep Research run was performed.
