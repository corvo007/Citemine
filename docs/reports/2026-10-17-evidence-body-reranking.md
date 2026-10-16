# Evidence body reranking and structural filtering, 2026-10-17

The frozen dev ranking contains bibliography entries and publication metadata that receive high scores from a repeated paper-title prefix. Text reranking now uses the stored evidence body after validating the view/object/work identities and exact source content. Citation IDs and displayed content are unchanged. Other modalities and unmappable legacy records retain their existing input.

Concrete audited examples:

| Query | View ID          | Observed failure                                                                                |
| ----- | ---------------- | ----------------------------------------------------------------------------------------------- |
| q09   | ctx-9bdc2d2df1f7 | A one-line bibliography entry with a SIMS paper-title prefix ranked above direct SIMS evidence. |
| q09   | ctx-641ac99c3404 | Direct SIMS evidence was rank 14 under the frozen full-context scores.                          |
| q03   | ctx-0ace652958b5 | Several numbered references were flattened into a single PDF extraction line.                   |
| q19   | ctx-68e423486540 | Bracket-numbered bibliography entries were flattened into one long passage.                     |
| q24   | ctx-a1cde302ad3e | Navigation links and numbered Markdown bibliography footnotes became a candidate.               |

The filter requires an author-list opening plus a publication locator for single citations. A year, DOI, patent mention, or citation in ordinary prose is insufficient. Flattened reference lists require multiple citation entries covering at least 80% of normalized text. Extraction markers are removed for scoring; short Figure/Table captions are conservatively retained. No query IDs or subject keywords control production filtering.

The final offline replay covers 4,576 frozen dev candidates and all 271 known grade-2 query/passage pairs. It removes 305 candidates and removes no known grade-2 pair. Keeping the old full-context scores, top-10 totals change from 164 direct / 47 background / 49 irrelevant to 166 direct / 51 background / 23 irrelevant / 20 unjudged. The unjudged items are not counted as successful evidence. This is a filter-only comparison on the old candidate set, not the final body-reranking evaluation or rebuilt-vector result.

An earlier four-query body-input pilot found q09 0→4 known direct items and q24 5→6; q03 remained 5 and q19 remained 3. That pilot has incomplete judgment coverage and predates the final conservative filter revisions. Its scores must not be mixed with the later full dev run without input provenance checks.

The raw q09 provider check compared one 32-document request with four 8-document requests. Every response had a complete one-to-one index mapping; the maximum absolute score difference was 0.008239328861236572. This observation does not establish that future responses are valid. Both reranker adapters now reject duplicate, missing, out-of-range, non-integer, or non-finite responses. The 32-item batching and concurrency 2 introduced by the parent task are retained. One provider instance and configuration are captured per rerank call, with configuration checks around every batch and after aggregation.

The ablation cache fingerprint includes configuration identity, endpoint and credential digests, input-policy version, and the reranker/body-builder/filter/provider source hashes. New entries also store the hash of each exact truncated scoring input. Historical caches without those fields remain historical artifacts and are rejected for new scoring reuse. No credential values are written to these reports.

The dev-only diversity experiment found 38 exact normalized-body duplicates within the same paper across the full rankings, but removing them changed no top-10 result. A 2% penalty for consecutive same-paper items within the original top 20 raised the total unique-paper count from 135 to 142 while reducing known direct results from 164 to 158 and introducing four unjudged results. Even if all four were direct, this would not preserve the baseline. The penalty is therefore not connected to production. The LocalRetrieval/dev arm does not use a hard two-results-per-paper cap; multiple independent findings from one paper remain eligible. QueryExecutor still has its pre-existing cap and position blending, pending a separate alignment decision.

Paper diversity should be measured among direct evidence: unique direct papers, effective direct-paper count `exp(-sum(p_i * log(p_i)))`, and maximum paper share, accompanied by direct P@10 and judgment coverage. A diversified result must preserve the relevance gate; unrelated papers do not satisfy diversity. Work identities should be canonicalized by DOI where available. There is no unconditional minimum paper count when the corpus has fewer directly relevant papers.

Verification completed: TypeScript checking including benchmark scripts; ESLint on all six production files; exact coverage and retention of all 271 dev positives; smoke checks preserving prose containing years, DOIs and patent discussions in English/Chinese, plus a substantive marked figure caption; five score-mapping checks covering valid reordered scores and invalid mappings. The repository excludes scripts from ESLint, so scripts were type-checked and formatted instead. No unit test suite or service was started.

Artifacts under the adjacent `es-experiment/quality-round` directory:

- `dev-structural-audit.json` and `.md`: initial root-cause sample audit.
- `dev-reranker-index-audit.json`: raw batch-size/index comparison metadata.
- `dev-body-first/structural-rerank-results.json`: earlier four-query pilot, including exact scoring bodies.
- `dev-structural-final/structural-filter-results.json`: final filter replay and complete positive-retention check.
- `dev-structural-final/diversity-experiment.json`: exact-body dedup and rejected adjacency-penalty comparison.
- `dev-structural-final/provenance.json`: hashes of final source files and frozen inputs.
- `dev-body-first-filter-final/ablations.json`: final filter applied to all 26 saved body-scored rankings; exact candidate contents and scores are preserved, with source and filter hashes recorded. No model request or score-input migration was performed.

Against only the old dev labels, the saved body-scored top 10 has 152 direct / 44 background / 20 irrelevant / 44 unjudged; the final filter produces 153 / 45 / 14 / 48. Five queries change. These incomplete-coverage totals are not final precision estimates; the parent task is obtaining the new blind labels.

No holdout labels or rankings were used for this development work. Subsequent API calls stopped after the parent reported provider balance exhaustion. The later complete body-first evaluation and its new blind judgments belong to the parent task; this report does not claim 80% precision has been achieved.
