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

The audit uses no generative, embedding or reranking calls. It supports a bounded
selection replay before implementation. It does not yet justify a default
change. Check the new candidates after shared object selection/reranking, grade
new selected bodies, and inspect known-direct losses and relevant work counts.
An adopted change must cover legacy and ES lexical routes and pass actual-route
validation before the reserved fresh questions are used.

## Assessment checkpoint and artifacts

The separate parser/parent assessment now contains 327 additional provisional
judgments, with 190 unique query/body pairs outstanding. The original capture
remains fully judged. Current revised-arm raw upper bounds are 63.10% (child)
and 64.05% (parent); capped bounds are 58.33% and 60.00%. These are upper bounds
under the assigned labels, not measured revised-arm precision. The exact-body
consistency audit reports no whitespace-equivalent conflicts.

Artifacts relative to the repository: `../es-experiment/source-parent-corpus-v1/`
contains `context-diagnostic/{input,manifest,complete,evaluation,selections}.json`,
`context-diagnostic/scores.jsonl`, `context-diagnostic/evaluate.py`, and
`lexical-underfill/{audit.mts,audit.json}`.
The context identity is `b9dc7b6dd4a7cc9f3899bd0de002466e54619589dd618e716934fd74c1e90f75`.
Original source/index data, production configuration and Windows remain intact.
