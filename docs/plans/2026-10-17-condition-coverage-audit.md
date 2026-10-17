# Diagnose missing conditions before another paid retrieval experiment

## Why and scope

The complete-table repair improves representation, but changes capped direct
precision by only one of 420 slots. Continue upstream diagnosis with no model
calls. Use the existing exact-body judgments and complete-table counterfactual
pool; do not treat unjudged bodies as irrelevant or invent evidence by joining
unrelated neighboring database rows. The generative checker remains disabled.

## Initial read-only findings

The current capped selection has 175 direct slots. Within its already-judged
candidate subset, an ideal selector could fill 211 direct slots under the same
two-per-work cap. This is a known-subset opportunity, not a corpus upper bound:
most candidate bodies are unjudged. Twenty-two selected background bodies have
known-direct bodies elsewhere in the same work. All body hashes are verified.

Two full-body comparisons already show ranking, rather than missing extraction,
as a failure mechanism. In q17, work `bnct4-f097c267e64d` has a broad fluorescence
abstract scored 0.9494, above passages explicitly linking dye release to inferred
nanoparticle accumulation (0.9337 and below). In q24, work
`online-1778582337297-1s-fqou` has an agenda paragraph scored 0.9727, above complete
mechanistic passages about NPC1/recycling (0.9385) and endosomal trafficking
(0.9317). These are observed frozen-score orderings, not statistical estimates.
The substantive passages already exist and were recalled. Expanding their
background neighbors is unnecessary to recover those particular answers.

## Next decision

Inspect the remaining same-work comparisons and source boundaries. Separate
ranking failures from missing local context, unrecalled sections and unproven
corpus gaps. Quantify each category before changing the pipeline. Do not discard
introductions or abstracts by section label: many contain direct evidence.
Do not repeat the already-rejected generic context-prefix/reranker experiments.

The audit and complete, untruncated comparison bodies are stored relative to
the repo at `../es-experiment/source-parent-corpus-v1/condition-coverage/`
in `audit.py` and `audit.json`. No source data, retrieval defaults, vectors or
reserved fresh questions are changed. The 80% goal remains open.

## Completed refinement

Exact selected-body comparison reduces the 22 same-work cases to 13 with an
unselected known-direct passage, across 10 questions. In the remaining nine,
the sole known-direct body is already selected. These are ranking opportunities
within a partly judged pool, not evidence that all missing answers are present.
The full refinement is `condition-coverage/refined-audit.json`.

A query-independent representation pilot on the 23 unique source bodies has
completed. Free-form cards required six manual fallbacks and corrected only two
contrasts. Exact source excerpts corrected four contrasts across three questions,
with no baseline-correct controls available to measure regression. See the
[results](../reports/2026-10-17-ingestion-evidence-card-pilot.md) and the separately
frozen [regression control](2026-10-17-excerpt-regression-control.md). Defaults
and the original source/index remain unchanged by these diagnostic trials.
