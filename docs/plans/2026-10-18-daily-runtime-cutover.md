# Daily CLI/MCP cutover

User authorization: replace the daily runtime with the verified fixes, preserve the original library, register MCP and test actual search/read/ingestion. Date: 2026-10-18.

## Decision

Deploy the current experimental-branch code with the existing LanceDB backend, Qwen3-VL embedding and Qwen3 reranker. Reuse the completed, provenance-verified corrected VL vectors. Do not enable ES, text-embedding replacement, source-parent projection or generative evidence screening by this cutover.

Keep the current application's papers, collections, settings and query history. Compare every work/object/view against the corrected-index source before transferring vectors. A mismatch blocks reuse; it must not be hidden by relabeling old vectors.

## Execution and rollback

1. Record source/database/index inventories and preserve the old bundle and launch configuration.
2. Clone daily data into a separate candidate directory. Transfer only the validated vector table and its completed identity, preserving the daily SQLite content and settings.
3. Build and type-check the current source. Verify vector identity, count, per-view associations and self-retrieval in the candidate.
4. With application processes stopped, retain the old data directory under the deployment rollback folder, then move the candidate into the existing `data` path. Restore the original directory if activation fails.
5. Update launch configuration and register the existing Mac launcher as the Codex stdio MCP server.
6. Run CLI search, MCP search and exact source read-back, then ingest one openly available research source in a dedicated acceptance library. Perform the repository-required code-blind MCP task and retain its unedited feedback.

Artifacts and original backups stay outside Git under `../citemine-deployment-20261018/`. No original data, frozen benchmark or Windows files are deleted. Tests may create normal query history and a clearly named acceptance collection in the new daily database.

## Status

Completed on 2026-10-18. The new bundle and corrected VL index serve daily CLI, MCP and web access. All 1,725 original works and their original database rows are preserved; one acceptance paper was added. Three previously untagged records were restored after startup cleanup and assigned a preservation library. Existing settings and the active BNCT library are unchanged.

CLI answer generation, MCP search and exact source read-back, new full-text ingestion, the code-blind MCP task, and final database/vector integrity checks passed. Original data, frozen vector sources and the old bundle remain in the rollback folder. See the [deployment report](../reports/2026-10-18-daily-runtime-deployment.md) and workspace `outputs/CiteMine_日常使用与回退.md` for evidence and rollback instructions.

Next use: start a fresh Codex conversation/session to load the registered tools. Registration is distinct from refreshing this already-open chat's tool catalog. Retrieval-quality limitations remain tracked in the deployment report; this cutover does not certify the 80% relevance goal.
