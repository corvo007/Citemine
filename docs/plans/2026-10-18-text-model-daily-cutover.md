# Adopt the completed Qwen3 text index for daily use

User authorization, 2026-10-18: if the text-model index has already been rebuilt, switch the daily embedding model to it. This supersedes the earlier decision to retain VL by default. The completed full-corpus comparison showed a small improvement in direct evidence and source coverage; it did not establish unseen-question quality or the 80% target.

## Implementation

1. Stop the owned daily services and preserve their current data as a rollback point.
2. Compare every original retrieval-view row against the completed text snapshot. Copy daily SQLite and files into a candidate; copy the genuine completed text index and provenance without changing the frozen source.
3. Change only the embedding model to `Qwen/Qwen3-Embedding-8B` and its validated batch size to 32. Keep dimensions, input limits, providers, credentials, reranker, planner and source corpus unchanged. Preserve the model-specific query instruction and compatibility fingerprint.
4. Generate text vectors for the added daily views using the existing embedding writer. Validate full coverage, source associations, vector validity and sampled self-retrieval.
5. Verify the built application accepts the model/index pair, then move the candidate into the stable daily data path. Keep the complete immediately preceding VL data directory intact.
6. Verify CLI search, MCP exact source reading and incremental ingestion through daily entry points. Retain raw acceptance records and update the user guide.

## Status

Completed. The source's 91,742 unchanged retrieval views were reused and 260 daily additions were embedded with the text model before activation. Daily CLI search/answer, MCP exact read-back and a code-blind new-paper ingestion task passed. Final coverage is 92,079 views / 92,093 vectors after one acceptance paper was added. All 1,729 pre-switch works and original rows remain intact; the library now has 1,730 works.

Artifacts and private backups are under `../citemine-text-cutover-20261018/`, outside Git. The immediately preceding VL data and the frozen text experiment pass file-hash preservation checks. See the [deployment report](../reports/2026-10-18-text-model-daily-deployment.md) and workspace daily-use guide for validation and rollback. Next action is normal CLI/MCP use; quality limitations remain as documented.

No new full-corpus rebuild, ES activation, reranker replacement or generative evidence filter is part of this task. Acceptance establishes deployment correctness; previously measured relevance gains remain development-set results.
