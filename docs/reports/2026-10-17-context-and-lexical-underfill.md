# Reranker context and lexical underfill diagnostics

## Decision

Keep generative evidence screening disabled. Do not adopt the title/section
reranker variant: its gain mostly disappears under the source-diversity cap.
Prioritize an observed lexical recall gap, with source extraction and
condition-preserving evidence assessment still in progress. The 80% objective
has not been achieved.

## Completed context comparison

The protocol was recorded before model calls. Of 1,261 previously judged
question/passage pairs, the current structural policy admitted 1,243; all 18
excluded pairs had provisional grade 0. Both arms use identical candidates,
questions, dedicated Qwen/Qwen3-Reranker-8B configuration, 8,000-character limit
and selection. One uses the authoritative body; the other separates stored
title/section from that same body. Media/fallback inputs remain identical.
No criterion, expected answer, judgment or rationale enters model input.

| Selection                 | Body direct / 420 | Context direct / 420 | Body direct works/query | Context direct works/query |
| ------------------------- | ----------------: | -------------------: | ----------------------: | -------------------------: |
| Raw top ten               |      226 (53.81%) |         240 (57.14%) |                   2.762 |                      2.738 |
| Maximum two passages/work |      184 (43.81%) |         185 (44.05%) |                   3.262 |                      3.190 |

All arms fill 420 slots and support 37/42 questions. Raw order gains 43 direct
passages and loses 29; the capped selection gains 31 and loses 30. Under the cap,
background passages increase from 182 to 189, while irrelevant/non-evidence
passages decrease from 54 to 46. The variant does not demonstrate a useful joint
gain in direct relevance and source diversity.

All 2,534 scores completed across 122 requests, with 1,196,958 observed input
tokens and zero missing usage records. This includes 24 preselected baseline
sentinels before and after the main run. Their maximum score difference is
0.02121 and mean absolute difference 0.00328; scores are not perfectly stable.
Request elapsed time sums to 157.26 seconds, excluding client work; it is not
production search latency. Full input/score identities, document hashes and
pair coverage pass; an independent aggregation reproduces the table.

These are repeatedly used development questions and provisional exact-body AI
judgments, not human gold. This preselected pool is separate from the broader
three-arm corpus capture. The fresh body baseline must not be conflated with
that experiment's 52.38%. Work IDs are not independent studies. Corpus recall,
false-positive rate, actual QuickSearch quality and ES performance are unmeasured.

## A verified upstream recall gap

Frozen h02 contains the phrase `normal bone tolerance`. Entity-aware lexical
search requires both `normal` and `bone`, plus `tolerance`. One view matches,
preventing the existing zero-result OR fallback. Searching `normal AND bone`
finds 97 views, including all five previously judged direct bodies in that work.
Four are absent from the broader original capture. The paper's conclusion and
abstract already exist in the original snapshot; their later appearance after
re-ingestion cannot by itself be attributed to recovery of missing source text.
This corrects the earlier interpretation of that example.

A no-model-call audit reuses the shared FTS search and all 42 frozen plans.
Only underfilled routes containing entity and context words are supplemented
with their entity-only AND matches. Original route results retain their order;
the same 100-view route limit, scope and current structural policy apply.

- 20 routes across 17 questions expand. Eligible query/view occurrences rise
  from 15,535 to 16,205, an increase of 670 (4.31%); zero baseline views are lost.
- 636 added occurrences were absent from the broader original capture. Of
  these, 14 are already labeled direct, 12 background, four irrelevant and 606
  unjudged in the diagnostic label pool. Unjudged is not equivalent to irrelevant.
- The 14 known-direct additions span six questions: q03 (3), q22 (3), h01 (1),
  h02 (4), h11 (2), and h16 (1). These are candidate gains, not selected top-ten
  gains. Additional candidates can increase downstream reranking costs.

The recall audit used no model calls. Its subsequent selection diagnostic is
complete: 634 eligible additions were scored, plus 24 sentinels before and after,
for 682 pairs, 62 requests and 268,728 observed input tokens. Other captured scores
and object representatives were held fixed, so this is a counterfactual rather
than a full RRF/actual-route replay. One added table exceeded the 8,000 UTF-16-unit
scoring limit; production truncation was retained and full returned bodies were
used for assessment. Seventeen newly selected bodies received provisional labels.

| Selection | Baseline direct / 420 | With additions | Baseline direct works/query | With additions |
| --- | ---: | ---: | ---: | ---: |
| Raw top ten | 222 (52.86%) | 226 (53.81%) | 2.762 | 2.786 |
| Maximum two passages/work | 174 (41.43%) | 176 (41.90%) | 3.071 | 3.071 |

Both selections increase question coverage from 37 to 38 of 42. Raw selection
gains seven direct bodies and loses three; capped selection gains six and loses
four. The h02 trigger improves from zero to two capped direct passages, but q05
loses one direct passage and one relevant work. Four caption representations
change through existing pool competition; none enters the selected ten, and no
label is inferred for an unjudged replacement. Independent aggregation and the
exact-body consistency audit pass. Maximum sentinel difference is 0.01613 versus
cached scores and 0.00991 between repetitions.

Keep lexical defaults unchanged. The capped net gain is two slots, with no
increase in direct-work diversity and extra scoring candidates. It does not
justify a broader paid rerun or production adoption by itself. A future change
must cover legacy and ES and pass actual-route validation before fresh challenges.

## Assessment checkpoint and artifacts

At this diagnostic checkpoint the shared ledger contains 344 additional provisional
judgments, with 190 unique query/body pairs outstanding. The original capture
remains fully judged. Current revised-arm raw upper bounds are 63.10% (child)
and 64.05% (parent); capped bounds are 58.33% and 60.00%. These are upper bounds
under the assigned labels, not measured revised-arm precision. The exact-body
consistency audit reports no whitespace-equivalent conflicts.

Artifacts relative to the repository: `../es-experiment/source-parent-corpus-v1/`
contains `context-diagnostic/{input,manifest,complete,evaluation,selections}.json`,
`context-diagnostic/scores.jsonl`, `context-diagnostic/evaluate.py`, and
`lexical-underfill/{audit.mts,audit.json,selection-input.json,score-input.json,
score-manifest.json,scoring-complete.json,selection-metrics.json}` and its raw
`scores.jsonl`. The underfill scoring identity is
`d456f6a7657be387dfd06a1ebcf0f9b5b644b2c74c23f1cf41bb0d39f64e9a18`.
The context identity is `b9dc7b6dd4a7cc9f3899bd0de002466e54619589dd618e716934fd74c1e90f75`.
Original source/index data, production configuration and Windows remain intact.
