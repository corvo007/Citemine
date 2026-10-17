# Evidence-sufficiency checker: completed result

The checker raises returned-result precision to **81.68%**, while reducing direct evidence from 180 to 165 passages and mean direct work IDs from 3.214 to 2.833. Hard-question precision remains **59.18%**. The joint quality/diversity goal is unmet; this checker is not enabled in QuickSearch defaults.

## Matched comparison

All 42 questions and 1,261 exact passages completed under the frozen v2 protocol. The model receives the original question and anonymous complete bodies, never evaluation criteria or labels. Only direct assessments with no essential gap and verified contiguous source quotations survive; original rerank order and cap two per work remain. Independent, previously frozen provisional AI labels evaluate both arms. These are reused development/regression questions, not external human gold.

| Set / arm | Direct / returned | Returned precision | Fixed ten-slot precision | Mean direct works |
| --- | ---: | ---: | ---: | ---: |
| Development baseline | 146 / 260 | 56.15% | 56.15% | 4.346 |
| Development checker | 136 / 153 | 88.89% | 52.31% | 3.923 |
| Hard baseline | 34 / 160 | 21.25% | 21.25% | 1.375 |
| Hard checker | 29 / 49 | 59.18% | 18.13% | 1.063 |
| Combined baseline | 180 / 420 | 42.86% | 42.86% | 3.214 |
| Combined checker | 165 / 202 | 81.68% | 39.29% | 2.833 |

The checker retains 127 baseline direct passages, removes 53, and promotes 38 new direct passages. Background drops from 179 to 35 and grade 0 from 61 to 2. Questions with any direct evidence remain 37/42; those with at least two direct works fall from 29 to 24. Returned slots cover 48.10% of the fixed 420 positions. Work IDs represent source records, not independently replicated studies.

Removing the work cap yields 232 direct passages among 296 returned (78.38%), fixed P@10 55.24%, and mean direct works 2.738. This tradeoff does not establish the joint target either.

## What still fails

Before the final cap, the checker accepts 277/465 known direct candidates and 71/796 non-direct candidates. Within this fully judged pool, direct retention is 59.57%, false-negative rate 40.43%, and false-positive rate 8.92%. These are candidate-pool classification rates; corpus recall and corpus false-positive rate remain unknown. One minus returned precision is the false-discovery proportion, not the false-positive rate.

Quotation verification rejects 69 otherwise semantically accepted assessments; 53 have frozen direct labels. Examples include silently repairing OCR word breaks and dropping in-text citations, which breaks exact source matching. Preserve these as format-related losses; do not rewrite the captured quotations or claim they are irrelevant. Conversely, verified quotations do not guarantee a valid answer: two q26 bibliography blocks pass because the model treats the cited article title as an explanation. A separate structural repair addresses those blocks without changing this frozen experiment.

Semantic errors also remain. For q01, the checker accepts a generic statement that heterogeneity matters while rejecting an explicit nuclear-localization/DNA-damage explanation. This is criterion application inconsistency, not evidence that every rejected passage lacks value. The underlying AI labels also need human validation before external accuracy claims.

## Execution, validation and decision

253 batches completed in 257 actual requests. Two structurally invalid responses (unknown ID; empty required string) caused two reviewed restarts, each canceling its concurrent request. All successful checkpoints were verified and reused; prompts, parser, labels, source and database stayed unchanged. No failure was repaired into a success. All raw requests/responses and recovery records remain saved. Observed usage totals 707,164 input and 266,059 output tokens across 255 known-usage requests; two canceled requests have unknown usage.

Completed batches took a median 47.25 seconds and p95 75.63 seconds each, for five passages at a time. The 12,776.5-second sum includes overlapping request time; it is neither elapsed run time nor production query latency. This implementation has not demonstrated an acceptable QuickSearch latency/cost tradeoff.

Scoring reuses 572 exact labels with zero unjudged returned pairs. Input hashes, full coverage, quote acceptance, rerank order, cap-two selection and source identities are checked by `prepare_sufficiency_scoring.py` and `analyze_sufficiency_selection.py`; `combined-summary.json` independently aggregates both sets. Artifacts: `../es-experiment/quality-round/evidence-sufficiency-v2-analysis/`. Completion SHA-256: `5825c327151ac41203cea3ec500fa5afa7209ff49a494113699a571b05802a9d`; selection audit: `3bb16ab9364b9da5a791779edfb59349f419238110dacf516f7d5ce2b1ad1868`.

Decision: retain the result as a precision/coverage diagnostic. Integrate verified structural fixes; prioritize source-context recovery and candidate coverage next. Keep checker output selection out of application defaults. Any revised checker needs a new frozen protocol and prospective validation; the completed run is not modified retrospectively.

## Format-loss sensitivity check

A zero-request counterfactual restores otherwise semantically accepted passages even when quotation verification failed, then reapplies the original order and cap two. It would return 181 direct passages among 229 (79.04%), with 129 direct work/query pairs versus the baseline 135; hard-question returned precision would be 55.93%. This is an unverified diagnostic, not a deployable result or a new model measurement. It shows that fixing quotation format alone cannot establish the joint target. Artifact: `quote-format-counterfactual.json`; original labels, quotations and output selection remain untouched.
