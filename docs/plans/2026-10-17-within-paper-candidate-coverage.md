# Within-paper candidate coverage: source audit and next diagnostic

## Observed gap

The q02 original corpus contains an eligible passage absent from the captured
candidate pool, while six other passages from the same work are present in the
complete-table pool. Work `bnct3-PMC3631690`, DOI
[10.1073/pnas.1303437110](https://doi.org/10.1073/pnas.1303437110), has a results
paragraph describing two 30-minute exposures separated by 15 minutes after the
same pre-irradiation liposome dosing schedule. The local archived full text was
read, including the distinct seven-day retreatment arm that did receive new
injections. The online PMC page returned a browser challenge during this audit.

Target view `ctx-84ecc0a621b6` is eligible under shared policy v5. Body SHA-256:
`8f01200c7da73fe35ef1fcb2620fe9a2683c4343af2f5eb1d2078a18ee4819d9`.
It is absent from the original q02 retrieval capture and complete-table pool.
The view labelled paragraph 73 is present; the target labelled paragraph 78 is
three positions later in this work's stored reader ordering. Those positions
are not verified PDF page numbers or a claim of shared biological conditions.

This is a candidate recall gap, not evidence that post-irradiation boron was
quantified or that another session days later would work. No new grade was
written and no aggregate precision gain is claimed. Existing q02 grade-1 labels
on separate pharmacokinetic passages remain intact.

## Why inspect this route

Improved extraction cannot recover a paragraph already present and eligible.
Generative post-filters cannot select a paragraph absent from their input.
The existing within-paper retrieval anchors motivate testing limited neighbouring
source objects while preserving each object's original body and citation.
This differs from concatenating parent sections or generating summaries.

## Next bounded work

Trace and reuse the existing reader ordering and raw recall/fusion contracts.
Freeze a small, query-independent anchor/neighbor budget before measuring it
across the same 42 development questions. Require same-work membership; report
candidate growth, retained known direct bodies and works, and newly exposed
unjudged bodies separately. Preserve every baseline candidate in the diagnostic.
Do not infer continuity where source order is unknown, or relabel ordinal fields
as PDF pages. Measure the reranker cost before an actual scoring expansion.
Only proceed to shared implementation after a bounded controlled gain, exact-body
judgment and actual-route validation. Keep unused challenges and originals intact.

Artifacts: `../es-experiment/source-parent-corpus-v1/source-coverage-q02/`:
13 phrase-scan matches across nine works, full target-work inventory and the
shared-policy `verified.json` check. This read-only audit made no model calls.

## Frozen diagnostic before measuring expansion

Use the original full-corpus complete-table candidate captures and shared policy
v5. Order anchors by descending RRF score, with view ID as a deterministic tie
break; select at most 50 anchor objects and at most two anchors per work. These
limits apply only to expansion anchors; retain every baseline candidate.
For each anchor, inspect at most three existing object positions before/after it
in the work's stored ingestion order. `ObjectProjection` assigns `pageNum=i+1`;
the frozen original store has zero duplicate work/object ordinal slots. Require
a non-null, unique object ordinal. Do not interpret it as a physical page.

Add only shared-policy-eligible original text/lexical views, without rewriting or
concatenating. Skip existing objects and exact same-work bodies. Visit distance
1, then 2, then 3; anchors follow the fixed RRF order, previous before next.
Stop at 150 additions per question. This caps downstream scoring growth while
retaining the original pool and each independent source identity. No labels or
reranker scores guide expansion. All 42 reused development questions participate.

First report added candidates, input characters and exact known-direct additions,
including unjudged counts; do not equate unjudged with irrelevant. Then freeze
new score inputs and sentinel repeats if coverage evidence justifies scoring.
Adoption requires improved capped direct precision and directly relevant work
diversity, no reduction in supported questions, and inspection of selected-direct
losses. A developmental gain is only a gate to actual-route validation; it is
not completion of the 80% objective. Reserved challenges remain unused.

## Recall preparation complete; scoring frozen

The rule preserves 21,179 baseline occurrences and adds 6,291 text occurrences
(8,188,746 characters). Ten new exact known-direct query/body pairs span ten
questions; 6,266 occurrences are unjudged. q02's audited target is not added,
because that paper has no selected expansion anchor. Do not tune the budget to
force this motivating example into the experiment. Object order includes all
92,450 stored objects, including objects without retrieval views.

Score all unique new query/body pairs with the unchanged Qwen3 reranker and
8,000 UTF-16-unit limit, plus 24 fixed before/after sentinels chosen by pair hash.
Four new bodies exceed that limit; retain full-body and submitted hashes and
disclose truncation. Reuse frozen baseline scores only if sentinels support
comparability. No generative calls. Judge newly selected bodies using unchanged
criteria before reporting precision. Record source losses and supported questions;
reject a small gain that does not justify the roughly 30% candidate expansion.

## Completed diagnostic: rejected for default adoption

All 6,139 new unique pairs and 48 sentinel scores completed; 17 newly selected
body-specific judgments resolve every nominal top-ten result. Capped direct
count remains 175/420 and direct query/work count remains 129. Four known direct
bodies leave and four enter. The uncapped count rises 223 to 226 while direct
query/work count falls 116 to 115. Sentinel drift makes tiny changes uncertain.
There is no demonstrated capped precision/diversity gain to justify +29.70%
candidates and 2,504,712 reported reranker input tokens in this diagnostic.

See the [result report](../reports/2026-10-17-within-paper-neighbor-coverage.md)
for score sensitivity, source losses, costs and reproduction artifacts.
No production expansion is enabled. Inspect source parsing of caption/download
markup and q02 source/recall mapping before another paid candidate expansion;
these are diagnosis tasks, with no quality gain assumed in advance.
