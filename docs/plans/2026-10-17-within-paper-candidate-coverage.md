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
