# Select paper evidence after reranking

QuickSearch previously retained at most two objects per paper before reranking. A weak paragraph with a high retrieval rank could consume one of those slots while a directly relevant paragraph from the same paper was removed before the relevance model saw it. Position-based blending then promoted some weaker passages over higher reranker scores.

QuickSearch now deduplicates objects, scores the full recalled pool, and applies the existing two-per-paper display cap to reranker order. On an ordinary provider outage it applies the same cap to RRF order. The display threshold and requested output limit are unchanged. It preserves existing object/view identities, content and citation mappings. There is no relevance classifier or scientific-topic filter in this selection policy.

LocalRetrieval's internal `rerankResults:false` path now returns all recalled candidates for its caller's combined rerank. Its only current caller is QuickSearch's online/hybrid acquisition path. Each retrieval route remains bounded, and the ordinary DR/MCP default still honors its output `topK`. LocalRetrieval's candidate list and QuickSearch's final display list retain different diversity policies; they are not interchangeable benchmark systems. The search cache-policy version becomes 4.

## Frozen-pool comparison

This is an offline selection-tail ablation using the same saved candidates and scores from the completed single-query fixed-vector captures. It does not repeat planning or retrieval and is not an actual QuickSearch P@10 measurement. Its structural filter version precedes the final media refinement. Both sets retain frozen v1 exact-passage criteria and ten positions per question; they are reused exploratory regression sets. All 443 development union pairs and 286 harder-question pairs are labelled, including 116 and 85 newly blind-reviewed pairs respectively.

| Set | Selection policy | Direct / positions | P@10 | Direct-evidence papers / question |
| --- | --- | ---: | ---: | ---: |
| 26 development questions | Two/work before rerank + blend | 128 / 260 | 49.23% | 4.15 |
| 26 development questions | Two/work before rerank, no blend | 138 / 260 | 53.08% | 4.38 |
| 26 development questions | Two/work after rerank | 156 / 260 | 60.00% | 4.42 |
| 26 development questions | Uncapped reranker order | 178 / 260 | 68.46% | 3.73 |
| 16 harder questions | Two/work before rerank + blend | 23 / 160 | 14.38% | 1.13 |
| 16 harder questions | Two/work before rerank, no blend | 24 / 160 | 15.00% | 1.19 |
| 16 harder questions | Two/work after rerank | 36 / 160 | 22.50% | 1.44 |
| 16 harder questions | Uncapped reranker order | 61 / 160 | 38.13% | 1.38 |

Moving the cap increases precision while retaining the cap and increasing relevant-source diversity on these pools. The remaining hard cap still trades precision for variety, particularly on narrow questions with evidence concentrated in few works. These results do not satisfy the 80% objective and do not establish a corpus-wide ceiling. They also do not prove that every added source is independent experimental confirmation.

Artifacts: `../es-experiment/quality-round/fixed-dev-tail-comparison/` and `fixed-holdout-tail-comparison/`, including exact input hashes, frozen rankings, blind pools, qrels and scores. Reranker scores were reused without additional model calls; no new corpus or question text was introduced.

## Validation and cost

The same per-request batch size (32) and concurrency (2) constrain scoring, but total model requests grow with the larger candidate pool. A separately versioned actual QuickSearch smoke passed all thirteen checks, including exact source identities, one-to-one persisted/emitted evidence, library scope, unchanged corpus/projection, maximum two contexts per work and descending reranker scores. It returned 29 contexts from 17 works, with six works in the first ten. It scored 242 candidates in eight actual HTTP requests (seven batches of 32 and one of 18), with 368,444 document characters. The provider omitted usage on every batch, so token usage is unknown, not zero.

That positive run took 13.004 seconds, including 8.176 seconds in the reranking stage. Its real planner produced different routes from the earlier 67-candidate/8.966-second smoke, so the time and candidate differences cannot be attributed solely to this tail change. These are single executions, not controlled latency distributions. Artifacts are in `../es-experiment/quality-round/quick-post-tail-smoke/`; the result SHA256 is `588ebc3788db8409a1759f275f33c8bcad581a571c27a3a906b87b2cd770d7f8`. A full relevance evaluation of actual selected-library QuickSearch remains distinct from the frozen-pool comparisons above.
