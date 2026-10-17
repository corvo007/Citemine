# Alternate reranker and usage-accounting repair

A bounded comparison keeps the existing 42 original questions and all 1,261 source-bound candidates from the sufficiency experiment. Only the reranker changes from the recorded Qwen3-Reranker-8B ordering to `BAAI/bge-reranker-v2-m3`. Full bodies fit the existing character budget; each question makes one request, with no retries, threshold, query translation, or new retrieval. Both arms use descending scores, at most two passages per work, and ten returned positions.

| Questions | Qwen direct / slots | BGE direct / slots | Qwen direct works/query | BGE direct works/query |
| --- | ---: | ---: | ---: | ---: |
| Development, 26 | 146/260 (56.15%) | 136/260 (52.31%) | 4.346 | 4.000 |
| Hard, 16 | 34/160 (21.25%) | 33/160 (20.63%) | 1.375 | 1.375 |
| Combined, 42 | 180/420 (42.86%) | 169/420 (40.24%) | 3.214 | 3.000 |

Both have direct evidence for 37 questions. Grade-0 passages decline from 61 to 49, but backgrounds rise from 179 to 202 and direct passages decline by eleven. This result does not justify switching the default reranker. The candidate pool was originally selected using Qwen, so this is a comparison within that pool, not an unbiased full-system model benchmark. Existing Qwen baseline identities/order exactly reproduce the original B top ten for all 42 questions.

The combined score pool has 580 exact-text pairs, all reused with identical questions, strict criteria, identities and content. No new labels were needed. All labels are provisional AI and the questions have been used for development. Per-set paired bootstrap intervals include zero; there is no claim of general model superiority. Pooled recall is restricted to the scored union and is not corpus recall.

BGE request times range from 504 to 964 ms, median 578 ms; the 42 requests sum to 25.12 seconds. They are sequential, single observations on a different occasion from Qwen, and overlap the separate LLM-checker run. These are not matched latency estimates or full QuickSearch times. Observed input usage totals **544,635 tokens**. The [provider documentation](https://docs.siliconflow.cn/docs/api/rerank-post) specifies internal chunking and maximum-chunk scoring for this BGE endpoint; its defaults were retained. The [publisher model card](https://huggingface.co/BAAI/bge-reranker-v2-m3) identifies the tested model.

## Concrete accounting defect

All 42 live responses put usage in `meta.tokens.input_tokens`. The adapter previously read only `usage.prompt_tokens` / `usage.total_tokens` and therefore failed to report these observations. A shared typed usage envelope now reads both response shapes, with `meta.billed_units.input_tokens` as a fallback. Missing usage remains unknown; explicitly reported zero remains an observation. Both OpenAI-compatible and vLLM adapters use the same helper. Ranking requests, scores, index validation, model configuration and selection remain unchanged.

The query reranker emits the observed token subtotal only when at least one batch reported usage and records known/total batch counts plus completeness. Partial observed usage must not be interpreted as the complete bill. This does not recover older requests for which raw provider usage was not retained, nor does it redesign usage reporting across the rest of the application.

Validation replays every complete live response through the actual OpenAI-compatible adapter, asserting byte-identical request bodies, exact scores and exact token counts. It additionally covers legacy prompt/total fields, explicit zero, missing usage, billed fallback, invalid counts, and zero/unknown callbacks through both adapters: 52 checks, zero additional network calls. TypeScript, targeted ESLint and whitespace checks pass.

A subsequent real `executeQuery` local list-only h13 run with `TRACE=1` reranked 261 candidates in nine successful Qwen requests. The observed **106,933 input tokens** exactly match the persisted `rerank_api` subtotal; known/total batch counts are both nine and completeness is true. Both trace files exist. Thirteen source/projection/persistence checks and nine usage-verification checks pass. The run took 14.272 seconds and emitted 80 passages from 55 works; those passages have not been relevance-graded. This validates live accounting and integration, not a quality improvement. Artifacts: `../es-experiment/quality-round/usage-quick-smoke-v1/usage-trace-verification.json` and its bound result/trace files.

Artifacts: `../es-experiment/quality-round/reranker-model-probe-v1/`; protocol frozen before calls, raw request/response records, manifest, separate dev/hard hash-bound score pools, `model-comparison.json` and `usage-response-replay.json`. Capture SHA-256: `8b36694531dfed0bb01d27288ba1fa2caca81c4da368abc6ba7b3864160d7de5`. The model comparison does not meet the 80% objective and no default-model change is made.
