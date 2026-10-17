# Upstream corpus comparison: baseline and remaining assessment

## Decision

Keep generative evidence screening disabled. Evaluate source recovery and evidence
units through the shared ingestion/retrieval core. The >80% direct-answer quality
and source-diversity goal remains unmet. This is an interim development result.

## Corpus integrity and execution

Parser commit: `a782c5c310b97e8d1298decd829fb04c1911fea4`.
All three independent clones retain 1,725 work identities and 2,235 library
memberships. Re-ingest the same 164 archived sources in both revised arms;
preserve the other 1,561 works. The PDF-notice-only XML is not substituted for
its existing full text. Frozen production/baseline data and Windows remain intact.

| Arm                                      | SQLite retrieval views | New vectors | New embedding input, UTF-16 units |
| ---------------------------------------- | ---------------------: | ----------: | --------------------------------: |
| Original                                 |                 91,742 |           0 |                                 0 |
| Repaired parser, ordinary chunks         |                 88,344 |       5,315 |                         8,559,182 |
| Repaired parser, complete source parents |                 87,499 |       4,470 |                         8,543,709 |

Both revised embedding stores pass ID, text and model-identity checks. All three
arms have completed recall/ranking for all 42 questions with zero recorded
retrieval degradation. Their 63,695 candidate bodies pass exact-hash, finite-score,
ranking and selection replay checks. New-body assessment continues. Staged capture uses the same core calls and
parameters; it avoids concurrent writers to the exact-body rerank cache.

Original ranking generated 20,724 new query/body scores. The ordinary-chunk arm
generated 8,473 and reused 12,142 exact query/body scores. The parent arm generated
2,824 and reused 17,510. These are score-pair
counts, not request counts, token usage or currency. No generative model is
configured in the three experimental clones. Dedicated embedding/reranking calls
remain part of the experiment. Overlapping runs and cached scores cannot estimate
production latency.

## Fully assessed original arm

The 42 questions and cached plans are reused development data. Labels require
direct support in the authoritative returned body. New bodies were reviewed
against the frozen per-question criteria. Prior labels are reused only for the
same question, work and exact body. These are provisional AI judgments, not
independent human gold. A whitespace-equivalent-body consistency audit found no
conflicting observed labels at this checkpoint; it is not a semantic audit.

| Selection                              | Direct / 420 | Background | Irrelevant/non-evidence | Direct P@10 | Direct works/query |
| -------------------------------------- | -----------: | ---------: | ----------------------: | ----------: | -----------------: |
| Raw score order                        |          220 |        145 |                      55 |      52.38% |               2.74 |
| Analysis-only maximum two results/work |          173 |        172 |                      75 |      41.19% |               3.07 |

Both modes support 37 of 42 questions with at least one direct result. Work counts
measure distinct records, not independent studies. All 420 slots are filled, so
fixed-slot and returned direct precision coincide here. Background is excluded
from direct precision. Irrelevant-result fractions are not corpus false-positive
rates; true corpus recall was not measured. This broader candidate experiment is
not directly comparable with the earlier 32.69% or checker-pool measurements.

All revised-arm captures are complete, but 213 unique query/body pairs still need
judgment at this checkpoint. With the existing provisional labels held fixed,
even assigning every unjudged result grade 2 gives raw P@10 upper bounds of 67.62%
for ordinary chunks and 68.33% for parents; with the two-per-work cap, the bounds
are 62.38% and 64.05%. These are bounds, not measured revised-arm precision. They
already rule out this parser/context change alone achieving 80% on these 42
questions under the current fixed-slot definition.

## Remaining upstream failure modes

A diagnostic traced 60 newly judged non-evidence question/body pairs to 34 unique
views. Fifty-six pairs resolve to the exact authoritative text suffix; four resolve
to exact table captions. Their admission is not caused by an identity fallback.
Remaining gaps include wrapped/fragmented references, running bibliographic
footers, titles with typography/metadata differences, numbered headings, and
caption-only labels. Four caption pairs are recognized as headings by the text
heuristic but admitted by the media policy. Mixed passages containing both actual
results and references must be preserved; dropping everything with a DOI would
destroy valid evidence.

Next complete the three-arm exact-body assessment, including known-direct losses
and relevant-work diversity. Then extend the existing shared structural policy
against the diagnosed formats, with a broad retained-prose check before enabling
it. Keep this policy change out of the current parser-only ablation. Validate a
frozen candidate through the actual user route and the reserved challenge, then
verify the ES route before making an ES quality/cutover claim.

Artifacts are under `../es-experiment/source-parent-corpus-v1/` relative to the
repository: `corpus-ready.json`, `embedding-input-integrity.json`, per-arm recall
and retrieval files, `additional-judgments.jsonl`, `assessment-input.json`,
`assessment-metrics.json`, `judgment-consistency.json`,
`non-evidence-diagnostic.json`, and `run-state.json`. Incomplete arms deliberately
have null aggregate precision in the metrics artifact. No revised-arm gain is
claimed at this checkpoint.

## Later assessment checkpoint

An additional 100 full question/body pairs have now been assessed using the
unchanged criteria, with arm and rank omitted from the displayed review input.
Prior topical exposure remains a limitation. The supplemental file contains
450 provisional judgments, and 89 exact pairs still need assessment. No new
model API calls were needed for this review. The original arm remains unchanged.

A whitespace-equivalent consistency check exposed a background/non-evidence
category mismatch in a new judgment. Five newly assigned labels were adjudicated:
four grade-0 labels became grade 1 to retain the frozen interpretation of
analogous background evidence, and one design-only albumin-carrier passage was
revised from direct to background. Original blind decisions and reasons are
retained in `judgment-adjudications-upstream-20261017.jsonl`; frozen labels and
criteria were not changed. The renewed whitespace-equivalent audit has no
conflicting observed labels. This does not establish independent human validity.

With existing labels held fixed, raw direct P@10 is bounded by 48.57–57.38% for
repaired ordinary chunks and 46.67–56.67% for source parents. Capped bounds are
39.52–50.00% and 37.38–50.24%, respectively. These remain bounds, not measured
aggregate precision. They reinforce the decision to investigate representation
and candidate recall while completing the remaining source-unit assessment.
