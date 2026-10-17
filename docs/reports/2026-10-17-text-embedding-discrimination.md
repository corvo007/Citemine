# Text embedding model discrimination

The task-prefixed text model passes the prospective discrimination gate and
improves known-positive recall in a separate pooled retrieval screen. Advance to
an isolated full-corpus comparison. The production model remains unchanged;
neither experiment establishes the 80% final relevance/diversity objective.

## Question and protocol

Can a text-focused embedding distinguish answer-bearing scientific passages
better than the current VL embedding, before another corpus rebuild is attempted?
The [prospective plan](../plans/2026-10-17-text-embedding-discrimination-pilot.md)
uses 42 reused development questions and 1,261 exact query/body pairs, representing
1,064 unique bodies. Every pair has a frozen provisional AI label. Compare
VL/plain query, text/plain query, and text/task-prefixed query at 4,096 dimensions.
Documents contain original bodies, without titles or generated evidence summaries.

Each question is ranked only against its original judged candidate subset.
This is a discrimination comparison, not ANN corpus recall, an independent
benchmark, or actual QuickSearch quality. Empty positions count against ten;
report the uncapped and two-per-work selections and the 26/16 question subsets.
The 16 still-unused challenge questions are a separate set and remain untouched.

The original gate requires at least 21 more direct capped positions over 420,
with no loss of direct work count or hard-subset direct positions. Passing this
gate would justify further recall testing, not a production switch or goal completion.
The judged subset contains at most 217 capped direct positions even with perfect
selection, so an 80% full-system claim cannot follow from this experiment.

## Independent source checks

Original-corpus reconciliation finds 522 exact known-direct identities in eligible
text views: 421 are in the current complete-table baseline pools and 101 are
absent. The capped baseline selects 175. These are counts within the labelled
evidence, not true corpus recall or a bound on all relevant corpus material.

Among 1,725 stored works, 1,721 have syntactically valid normalized DOIs and all
1,721 are distinct. This rules out repeated DOI rows as an explanation in this
snapshot; it does not prove that different papers describe independent studies.
Artifacts: `../es-experiment/source-parent-corpus-v1/identity-audit/`.

## Completed discrimination result

| Capped selection, 420 fixed positions | VL / plain | Text / plain | Text / task prefix |
| --- | ---: | ---: | ---: |
| Direct passages | 142 | 147 | 167 |
| Direct P@10 | 33.81% | 35.00% | 39.76% |
| Direct query/work pairs | 112 | 114 | 123 |
| Hard-subset direct passages / 160 | 27 | 28 | 32 |
| Questions with direct evidence | 36 | 35 | 35 |

Only the text/task-prefix arm passes the predeclared gate: +25 direct positions,
+11 direct query/work pairs and +5 hard-subset direct positions. Uncapped direct
counts are 156, 191 and 213 respectively; uncapped source counts are 98, 98 and
109. These are pure cosine rankings within a restricted judged pool, not the
production reranker totals or a comparison with the current 175/420 result.

Five duplicate query/work/body identities were discovered among the 1,261 input
occurrences (1,256 distinct identities). Their labels agree. A separate exact-body
deduplication sensitivity leaves all capped direct counts and the gate unchanged.
The original inputs and nominal evaluation remain preserved.

The task-prefix arm gains 86 selected direct identities and loses 61. In h03,
two general validation discussions take the two slots from the same paper and
displace its abstract containing the compared quantities and discrepancies.
That abstract was read in full. Aggregate improvement therefore does not justify
using embedding similarity alone as the final evidence selector.

## Pooled known-positive recall screen

All queries search the same 1,065 distinct work/body identities from the cached
candidate union, with 1,064 unique bodies. There are 464 distinct frozen direct
query/work/body positives and 192 direct query/work pairs in this judged pool.
Other-query candidates without labels remain unknown; no precision is computed.

| Retrieval rule | Known direct recovered / 464 | Direct query/work pairs | Supported questions |
| --- | ---: | ---: | ---: |
| VL top100 | 215 (46.34%) | 117 | 36 |
| Text/plain top100 | 407 (87.72%) | 169 | 37 |
| Text/task-prefix top100 | 436 (93.97%) | 180 | 37 |
| Union of VL top50 and text/task-prefix top50 | 420 (90.52%) | 174 | 37 |

The task-prefix top100 gains 231 known positives and loses ten relative to VL.
The fixed union gains 213 and loses eight, returning 3,669 candidates in total
instead of 4,200 because overlapping identities are deduplicated without refill.
Hard-subset top100 retention rises from 57/97 to 91/97 with the text/task-prefix
arm. Both h03 positives are recovered within its top20: the earlier h03 failure
concerns final selection and the work cap, rather than candidate availability.

This pooled screen was specified before calculating the pooled rankings. It uses
cached vectors and no model calls. Its small, previously selected corpus and
incomplete relevance labels prevent a full-corpus recall or precision claim.
In particular, 93.97% known-pool recall is not the user's 80% relevance target.

## Validation, usage and next action

All 288 scheduled batches completed and passed body/identity/dimension checks.
Five fresh eight-item query/document controls after resumption have minimum
cosine 0.999634 against the cached versions, above the frozen 0.995 threshold.
The input hash is
`edc76982b990617d3e417b58c0f05575a04947d4abc9f6adb1dddc9efe18d556`.
Original source/label hashes remain unchanged. Independent counts from the
selected rows reproduce the table's direct counts and work counts.

The successful protocol requests report 803,066 input tokens; fresh controls
report another 6,828. The two earlier failed requests retain unknown usage.
All scoring processes are terminal. No new reranker or generative calls were
used, and no source, application setting, production index or model was changed.

Assessment: share with caveats. The positive results support a broader controlled
text-model retrieval experiment. They do not establish the final selector's
accuracy, corpus recall, matched latency, or performance on unseen questions.
Keep document representation/splitting fixed for the first full-corpus model
comparison; record query instruction in embedding provenance and isolate the
new vectors. Check index/assignment integrity before evaluating the actual
shared retrieval/reranking route and its source diversity. See the
[full-corpus plan](../plans/2026-10-17-text-embedding-full-corpus.md).

Artifacts: `../es-experiment/source-parent-corpus-v1/text-embedding-pilot/`.
`evaluate.py` reproduces `evaluation.json`; `dedup-evaluation.json` retains the
separate dedup sensitivity. `pooled-recall.mts` produced `pooled-recall.json` with
all selected identities. `completion-audit.json`, `fresh-controls.mts` and the
five `fresh-*-0.json` files preserve integrity checks and observed usage.
