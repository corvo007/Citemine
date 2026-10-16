# Experiment proposal: evidence eligibility before the retrieval limit

## Decision and evidence

Prepare a separate clone and versioned Elasticsearch index to test structural eligibility before top-K and separate body/title lexical fields. Preserve the current alias, snapshot, vectors, query caches, and completed results as controls. This document authorizes no backfill or runtime change; implementation follows review. No embedding model, vector values, or scientific relevance thresholds change.

Offline replay of the saved fixed-vector raw routes gives the following budget accounting. Development is q01–q26, excluding known-item and scope-contract cases; holdout is h01–h16. Each route requested up to 100 candidates. These are slot counts across queries, not unique papers.

| Set / route | Returned slots | Removed by current structural policy | Exact image placeholders |
| --- | ---: | ---: | ---: |
| Development / lexical | 2,299 | 203 (8.83%) | 5 |
| Development / vector | 2,600 | 1,035 (39.81%) | 493 |
| Holdout / lexical | 1,180 | 87 (7.37%) | 10 |
| Holdout / vector | 1,600 | 365 (22.81%) | 118 |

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

Use three explicit arms: A = current index/query; B = eligibility before top-K with the same content field; C = B plus body-only lexical matching. Body-only matching can miss anaphoric passages whose entity appears only in the title, so do not treat it as a guaranteed improvement. A later separately specified body/title weighting arm is possible; do not tune it on holdout results. ANN uses the unchanged contextual vectors in all arms, isolating lexical-field changes from embedding changes.

For a backend comparison, both engines need the same body/eligibility projection and candidate budgets. SQLite FTS needs a clone-local body index and eligibility join/filter before ORDER BY/LIMIT. Lance needs copied vectors with an eligibility scalar column/filter; an application-side filter after ANN is not equivalent. Implementing only the ES arms supports a within-ES pipeline experiment, not a claim that ES outperforms an unchanged legacy engine. Record rebuild/storage costs separately from query latency.

## Measurement and next step

Freeze source, policy, query texts/vectors, scopes, candidate limits, and reranker configuration before each controlled capture. Record eligible raw candidates per route, object/author/source diversity, known-item and empty-scope checks, final exact-passage P@10, graded candidate coverage, and warm/cold retrieval latency. Label recall as pooled or judged recall unless the complete corpus is adjudicated. Blind-review newly exposed passages; audit every lost grade-2 candidate and explain title-dependent misses. Keep existing holdout judgments and report that this corpus has already informed engineering, rather than presenting it as an untouched external test.

Next: review the projection/evaluator contract, then prepare an isolated build-and-measure harness with explicit source/destination paths, refuse-existing-index checks, read-only source access, and source hashes checked between batches/queries. Start no full backfill until the reviewed design and resource cost are accepted. Any future context expansion or corpus repair remains a separate intervention.
