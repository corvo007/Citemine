# Daily CLI/MCP deployment completed

2026-10-18, macOS. The daily launcher now runs the current compiled source and the corrected, provenance-verified VL vector index. Codex has an enabled `citemine` stdio registration. CLI search with answer generation, MCP search/read and one new full-text ingestion passed through the daily runtime.

## Activated configuration

- Backend: SQLite/FTS + LanceDB (`legacy`), with `embeddings_shadow` as the active verified vector table.
- Embedding: `Qwen/Qwen3-VL-Embedding-8B`; reranker: `Qwen/Qwen3-Reranker-8B`. Existing provider credentials, role assignments and other settings payload are unchanged.
- The built application includes the committed mapping guards, authoritative-body reranking, structural eligibility filters, deduplication, table completion, selection ordering and source read-back fixes.
- ES, text-embedding replacement, source-parent projection and generative evidence screening remain experimental. New reranker research remains information collection only.
- Bundle SHA-256: `0f73b1f5cc31f7a6778253b721ef764d30a9b2fea1f20b39ecad48a65bcb23bc`. Application source is unchanged from `0f2cfd6`; subsequent deployment commits contain configuration and documentation.

## Preserved data and incremental ingestion

All original rows in works, evidence objects, retrieval views, library memberships, references, queries, contexts, media, query filters and DR events remain present with identical values. The settings payload and active BNCT library remain unchanged.

| Item | Before | After acceptance |
| --- | ---: | ---: |
| Works | 1,725 | 1,726 |
| Retrieval views | 91,742 | 91,870 |
| Verified vectors | 91,756 | 91,884 |
| Queries | 106 | 107 |
| Libraries | 39 | 41 |

One acceptance library contains the newly ingested *Rank-K: Test-Time Reasoning for Listwise Reranking*, DOI `10.48550/arxiv.2505.14432`, paper ID `online-1792289479000-0-zk47`. Its 128 new views have 128 valid vectors. Its database identity was absent before ingestion.

The existing startup maintenance deletes works with no library tags. It removed three old untagged records during candidate startup. Those records, 211 evidence objects, 192 views and 192 original corrected vectors were restored from preserved sources. A new `迁移保留：未归类文献` library now protects them from subsequent cleanup. This includes one record with missing title metadata; no title was invented. Restart verification confirms all 1,725 original work rows remain intact.

## Actual validation

- TypeScript check and backend bundle build pass. Project MCP JSON, launcher syntax and Python launcher compile checks pass.
- Before activation, all 91,756 vectors passed shape/nonzero/source-association checks; 19 sampled self-retrieval checks passed. After ingestion and restoration, all 91,870 views are covered, original per-view multiplicities match, and three new-vector self-checks pass.
- The current bundle reports `reindexRequired=false`; active runtime models match the preserved settings.
- Global `citemine library list` works. A Chinese BNCT question completed planning, FTS/ANN retrieval, reranking, answer generation and persistence in 27.877 seconds. Query `q-1792289467754-exvkjn` is `done`, with 100 persisted contexts and 37 ANN-attributed selections. This single call is not a latency benchmark or relevance evaluation.
- Five MCP search passages round-trip to identical body text and object identity through their displayed chunk indices and explicit library ID. A source read also passed after the restoration restart.
- The code-blind agent completed tool discovery plus nine business tool calls: online search, list libraries, create library, ingest, list papers, search library, details and two reads. No MCP error was returned. Its unedited feedback and 196-word cited note are retained.
- The original rollback data's 37,967 files and the corrected frozen index's 591 files match their recorded content hashes. No original data or Windows copy was deleted.

## Limits and issue tracking

The code-blind search still surfaced a bibliography passage and a context-heavy table. These are retrieval-quality limitations, consistent with the reference-scope problem tracked in [the corpus analysis](2026-10-17-text-embedding-full-corpus-result.md). This deployment does not establish 80% direct relevance, an ES advantage, or scientific correctness of the generated answer. A new full DR run was not part of acceptance.

Two migration verification issues were corrected without changing application logic: a verifier assumed every SQLite table had `rowid`, and an unqualified WAL checkpoint tried to include the attached read-only backup. Verification now orders selected columns explicitly and scopes the checkpoint to `main`. All final preservation and integrity checks pass.

## Operational artifacts

Local evidence and originals: `../citemine-deployment-20261018/` relative to the repository. See `cutover.json`, `final-preservation.json`, `final-vectors.json`, `readback-validation.json`, `mcp-calls/`, `blackbox/feedback.md` and `blackbox/note.md`. Backups, provider configuration and full text stay outside Git.

User instructions and rollback procedure are in the workspace's `outputs/CiteMine_日常使用与回退.md`. Codex registration is verified with `codex mcp get citemine --json`; the already-open conversation has not acquired the new tool catalog. A fresh client conversation/session is needed to load it. The registration follows [official MCP configuration documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).
