# Embedding assignment and provenance protection

## Why

The October 17 controlled requests found that SiliconFlow's `Qwen/Qwen3-VL-Embedding-8B` response repeats local indices `0..7` for requests of 16 or 24 inputs. Globally sorting those indices misassigns vectors to texts. Requests of eight have unique complete indices. The client now caps this provider/model combination at eight and validates every response's count, indices, dimensions, and finite values. It never infers alignment from response order.

The first stored-versus-fresh 24-text audit also used the affected client; its numeric results are superseded by the corrected assignment audit. The corrected fresh vectors matched vectors assigned to other stored text views in 21 of 24 cases (cosine above 0.99). This establishes an assignment failure in the stored corpus; it does not establish a Windows-to-Mac provider change.

## How

- `Lib/EmbeddingIdentity.ts` describes the implemented provider protocol, endpoint, model, dimensions, input size, document chunking, request batch limit, visual policy, and client normalization. Server inference is explicitly unspecified. API keys and operational timeout/concurrency/batch preferences are excluded; the provider's mandatory request limit is included.
- `embedding_provenance` is an additive table. Missing or invalid identities remain unverified. Reads against an unmigrated snapshot return that state without altering schema. No current configuration is backfilled as the identity of historical vectors.
- Identity attests to the vector representation and configured visual policy of a table, not to complete corpus coverage. A first successful write into an empty table records identity; it does not claim all library documents are indexed. Unknown nonempty tables reject new writes and require rebuilding.
- Reindex checkpoints bind the identity. Unsupported checkpoint identities are discarded through the normal restart path. Each batch uses the captured configuration. Configuration or visual-policy changes reject continuation, and any final failed batch prevents cutover.
- Cutover commits the active table name, completed identity, cleared flag, and cleared checkpoint in one SQLite transaction, then refreshes the in-process router. The old active table remains available before that transaction.
- Normal text retrieval pins its provider, active table, and completed identity across asynchronous operations. Missing provenance yields explicit keyword-only degradation through existing status/log/trace hooks. Precomputed-vector functions remain available for controlled frozen-baseline diagnostics.
- DR search cache identity includes the completed embedding fingerprint, so rebuilding invalidates cached keyword-only results.

## Validation and current state

### Upgrading an existing library

1. Start the updated application against the intended data directory. Startup adds the provenance table and leaves historical vectors unverified. Search reports keyword-only operation until rebuilding completes; matching model names and dimensions do not waive this requirement.
2. Confirm the desired embedding provider, endpoint, model, dimensions, and image policy in Settings. API-key rotation alone does not require a rebuild after provenance has been established.
3. Run `citemine reindex` against that same data directory. A legacy or incompatible checkpoint is discarded with an explicit restart message; run the command again to rebuild. Cancelled compatible checkpoints can be resumed by rerunning the command.
4. Wait for successful completion. Failed batches preserve the old active table and checkpoint. Successful completion publishes the new table and allows vector search again.

The experimental ES index is a frozen projection. Rebuilding LanceDB does not update ES. Re-export, verify, and publish a new ES projection from the repaired data copy before using hybrid ES search. Keep the original frozen baseline separate for comparisons.

Implemented and checked with TypeScript, ESLint, and isolated SQLite/Lance fixtures using mocked HTTP. Fixtures cover request splitting and alignment, invalid responses, credential rotation, unknown nonempty tables, first successful writes, stale checkpoints, failed rebuilds, recovery, final failure counts, visual-policy changes, and configuration mutation during query embedding. No original or frozen benchmark database was migrated by these checks.

The parent experiment is rebuilding a separate corpus copy through `runReindex`. Full-corpus coverage and retrieval quality require its post-build validation; the implementation checks above do not establish those outcomes.

## Limits and next checks

Configuration identity cannot detect a provider silently changing weights, tokenizer, pooling, or server preprocessing behind the same endpoint/model. A repeated fixed-text anchor audit is still required for that risk. VLLM's existing visual request can fall back to text; identity records that policy explicitly and does not claim every image was encoded visually. Freeze the repaired snapshot and regenerate query-vector caches before comparing engines or ranking policies.
