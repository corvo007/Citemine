# Experiment: evidence eligibility before the retrieval limit

## Decision and evidence

A separate clone and versioned Elasticsearch index test structural eligibility before top-K and separate body/title lexical fields. The current aliases, snapshots, vectors, query caches, and completed results remain controls. The isolated implementation and controlled capture were approved after independent review; production search continues to use the existing projection. No embedding model, vector values, or scientific relevance thresholds change.

Offline replay of the saved fixed-vector raw routes gives the following budget accounting. Development is q01–q26, excluding known-item and scope-contract cases; holdout is h01–h16. Each route requested up to 100 candidates. These are slot counts across queries, not unique papers.

| Set / route           | Returned slots | Removed by current structural policy | Exact image placeholders |
| --------------------- | -------------: | -----------------------------------: | -----------------------: |
| Development / lexical |          2,299 |                          203 (8.83%) |                        5 |
| Development / vector  |          2,600 |                       1,035 (39.81%) |                      493 |
| Holdout / lexical     |          1,180 |                           87 (7.37%) |                       10 |
| Holdout / vector      |          1,600 |                         365 (22.81%) |                      118 |

Source: `../es-experiment/quality-round/index-candidate-budget-audit.json`, including capture hashes and per-query ranks/IDs. These counts measure current filter behavior, not an independently judged false-positive rate. They do not show which eligible passages would replace removed hits or whether final P@10 would improve. The saved captures use single-query routes, not the later multi-rewrite planner path.

## Projection contract

Keep the returned `content`, view/object/work IDs, page references, captions, and vector parts unchanged. Add indexed `body` and boolean `evidence_eligible`; store a reason code and body hash for verification. Keep the existing separate `title` field. For lexical views, body comes from the matching parent's raw payload only after the current exact identity/content and normalization checks. A caption-only view gets its actual caption, never the parent's complete table. Other views retain their actual content and conservative unknown handling.

Extract a pure, typed view-level evaluator from the existing quality rules; call it from both runtime filtering and the projection builder. Its inputs include view type, object type, content, raw body, caption, and title. The builder must not import the application DB client or startup code. The candidate-dependent rule that removes a caption when an accepted complete table is already in the pool stays after recall; a global eligibility bit must not silently change that condition.

Start with the reviewed structural policy. Appendix and supplementary labels cannot alone exclude media results; terse/sparse/single-column tables remain eligible. The documented existing text-body Appendix boundary requires separate review before projecting aggressive exclusions. Prefer an explicit unknown/eligible state over claiming semantic irrelevance from a structural heuristic. Audit lost grade-2 candidates before publication and preserve policy reasons for every exclusion.

## Identity, validation, and rollback

Use projection version 2 and an explicit eligibility-policy version/hash. The existing SQLite fingerprint already includes raw payloads, captions, titles, and views, but cannot detect a changed evaluator implementation by itself. Bind the policy hash, body-extraction version, mapping version, source fingerprint, completed embedding identity, Lance version, and counts into the new manifest and cache identity. A query expecting these fields must reject an old/mismatched manifest instead of interpreting missing eligibility fields as an empty corpus.

Build a new concrete index under a separate experiment alias. Retain the current `citemine-es-experiment-fixed-vectors` alias and its concrete index untouched. Read the dedicated clone and copy its existing vectors; do not recompute embeddings. Verify every projected body/hash/eligibility/reason against the source, all original vector hashes and IDs, counts, source stability before/after, and the complete manifest before publishing only the new alias. Switching the experiment back to the old alias is the rollback; no original corpus or alias is mutated.

## Query and comparator design

Apply eligibility inside the lexical boolean filter and inside the ANN kNN prefilter alongside the existing library/work scope. A post-filter after kNN would retain the budget problem. Preserve empty-scope behavior, AND-to-OR relaxation, per-query route deduplication, fusion, quality checks, reranker, and output diversity settings. Runtime filtering remains a defensive check against mismatched or unknown inputs.

Use one v2 concrete index for all three arms: A = content with no eligibility prefilter; B = content with eligibility before top-K; C = B with verified body matching and original-content fallback. This controls HNSW rebuild, segment, and tie-order differences between indices. Compare old-index A against v2 A separately as a bridge: lexical IDs/scores and ANN overlap/exact-oracle differences. Body matching can miss anaphoric passages whose entity appears only in the title. Record body source/reason and fallback rates for the corpus, raw routes, and final top 10; never describe the fallback population as pure body. ANN uses unchanged contextual vectors in all arms.

The first approved stage uses one original query and its existing strictly validated cached vector per question, plus fixed fixture phrases/entities. It is a within-ES retrieval experiment, not the production planner/rewrite pipeline. Arm identity includes concrete index, lexical field, eligibility switch, policy/body versions and hashes. Report indexed eligible/runtime-ineligible cases separately because conservative unknown handling deliberately retains some runtime-filtered views.

Each distinct lexical phrase remains an independent route. Score the union of A/B/C candidates once per question, keyed by the exact submitted body, query, provider configuration, and input-policy implementation. Reuse those scores across arms. Main rankings apply the existing two-passages-per-work cap after scoring; companion `*-uncapped` rankings retain unbounded work diversity. Successful reranker batches are checkpointed; missing scores require an actual request. The experimental exact-body cache rejects adaptive VLLM truncation.

For a backend comparison, both engines need the same body/eligibility projection and candidate budgets. SQLite FTS needs a clone-local body index and eligibility join/filter before ORDER BY/LIMIT. Lance needs copied vectors with an eligibility scalar column/filter; an application-side filter after ANN is not equivalent. Implementing only the ES arms supports a within-ES pipeline experiment, not a claim that ES outperforms an unchanged legacy engine. Record rebuild/storage costs separately from query latency.

## Measurement and next step

Freeze source, policy, query texts/vectors, scopes, candidate limits, and reranker configuration before each controlled capture. Record eligible raw candidates per route, object/author/source diversity, known-item and empty-scope checks, final exact-passage P@10, and graded candidate coverage. Current timing is one retrieval sample per arm/question with rotated arm order; union reranker cost is separate. Repeated warm/cold or per-arm end-to-end latency needs a distinct measurement. Label recall as pooled or judged recall unless the complete corpus is adjudicated. Blind-review newly exposed passages; audit every lost grade-2 candidate and explain title-dependent misses. This corpus has already informed engineering and is not an untouched external test.

## Verified construction and capture status

The builder reuses the verified baseline vector spool through an exclusive copy, rechecks every float32 hash and baseline projection hash, and rewrites only the new copy's document records. The full verifier then recomputes each body/eligibility field from SQLite and checks every ES vector. Before publication, the new index is write-blocked; its actual mapping hash, UUID, document and write counters are bound to the manifest. Guards check those values, source/config/code identities, and input file hashes between questions. Recreated indices or changed write counters invalidate resume.

`../es-experiment/evidence-v2/backfill-r1.json` and its `.verification.json` prove 91,742 views and 91,756 vectors were verified and published to `citemine-es-experiment-evidence-v2-20261017-r1`, under the separate `citemine-es-experiment-evidence-v2` alias. Construction plus verification took 352 seconds. All old aliases remained unchanged. The vector-row hash remains `fc40a53c9ad7f099cc8fbe12f69bde0dacd7428f949b1e7edd2cb78914e108f2`.

The corpus contains 82,201 raw-text bodies, 4,856 raw-media bodies, 4,098 captions, and 587 original-content fallbacks. Index eligibility retains 86,854 views, including 6,655 conservative unknowns rejected by the existing runtime policy. This does not claim that all retained views are relevant evidence.

The four known-item queries each found their target work in the top 10 of all three arms; four explicit empty/intersection scope queries returned no results in all arms. Preselected bridge questions q01/q11/q24 matched old/new lexical IDs and scores and all 100 ANN IDs. Exact-oracle IDs and scores also matched; ANN/exact overlap was 94/100, 100/100, and 100/100 respectively. This bridge is three-query evidence, not a new full verification of the old index.

Development capture (26 questions) and hard-set capture (16 questions) completed successfully in `../es-experiment/evidence-v2/{dev,holdout}/retrieval-results.json`. Every query has all six capped/uncapped rankings and matching pre/post index identities. Across the two sets, 7,270 distinct query/body pairs received new reranker scores; each pair's score was shared across arms. No embeddings were recomputed. The shared source hash is `6fc5112aef62ef9176b250f1808dfcf9e7318082ba488fade988cebb09128ff5`; the shared index identity is `ebacf6ace32a67c8ff8ab11dd20392af636ba9adb3d5822ef49322baace75f4e`.

| Capture | Queries | SHA-256 |
| --- | ---: | --- |
| Development | 26 | `0cbdcb9449223b873d9a0d4a403579dd21ea107d5f634bac4e2e76f027be72b2` |
| Hard set | 16 | `744b9c56eb48ec6950e1b7402761f67a004398e42b3cbbca7b2bd0c21372ffd5` |

`../es-experiment/evidence-v2/technical-summary.json` records aggregate route, fallback, diversity, and timing measurements. Eligibility increased mean prepared candidates from 136.42 to 155.85 on development and from 135.25 to 145.31 on the hard set. That candidate gain is not a relevance result. B changed only 0.58/0.44 top-10 objects per question relative to A; C changed 1.85/1.81. All development top-10 slots used verified bodies or captions; each hard-set arm retained one original-content fallback slot. These counts explain the intervention's reach without treating every new candidate as useful evidence.

Independent exact-passage labels and relevance scoring are maintained separately, with the original captures unchanged. Existing development judgments indicate only a modest B gain; adopting the index change requires the completed hard-set assessment and review of direct-evidence losses. Any context expansion, corpus repair, additional backend comparator, or production adoption remains a separate intervention.
