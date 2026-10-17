# Frozen control for query-independent source excerpts

## Why

The 23-body pilot corrected four of 13 failed direct/background contrasts using
exact source quotes plus the full original body. It contained no initially
correct contrasts, so it could not detect loss of correct orderings. Free-form
cards are not advancing: six required manual fallback and only two pairs improved.

## Design, frozen before selection and paid calls

Use the existing 42-question complete-table candidate pool and exact-body labels.
Split eligible questions into those in the pilot and all other development
questions. For each group, select three questions with a grade-0 negative and
three with a grade-1 negative; use distinct questions and SHA-256 ordering of
`excerpt-control-v1|queryId` within each group, grade 0 first. Require at least
one direct/negative pair ordered correctly by the frozen body scores. Within
each chosen question/negative-grade stratum, take the smallest strictly positive
direct-minus-negative margin, breaking ties by work/body identities.

This yields at most 12 selected stress controls and 24 unique bodies. It is not
a random sample or a corpus quality benchmark. Retain the existing exact-body
labels. Reuse pilot extraction for any identical work/body; otherwise run the
unchanged query-independent extraction prompt once per new body, with retries
disabled. Keep questions, labels, scores and criteria out of extraction input.
The generated statements are discarded for ranking; only verified body quotes
in source order may prefix the complete body. Invalid output falls back to body.

Compare fresh body, excerpt-plus-body and repeated body scores with the existing
Qwen reranker/configuration. Alternate body/excerpt execution order across sorted
questions; repeat body last. Score every selected pair, including any that fresh
baseline repetition no longer orders correctly. No query-time generative calls,
index/default changes, or use of the 16 reserved questions.

## Decision rule and reporting

Report each contrast, grade stratum, baseline instability, stable regressions,
token usage and extraction failure count. A stable regression means both fresh
body runs prefer direct evidence while excerpts do not. One such regression
blocks immediate expansion/default adoption and requires inspecting the complete
pair. Even zero regressions cannot establish overall precision or diversity;
top-K validation on a broader frozen pool remains necessary before adoption.
Combine neither this selected control fraction nor the pilot fraction into an
overall retrieval precision. No further extraction/scoring is planned in this
control experiment after these three representations complete.

## Status

Completed all 12 controls: body 12/12, excerpts 10/12, repeated body 12/12.
Both regressions have grade-0 negatives (q15 and q20); no baseline direction
flips. Under the frozen rule, reject expansion/default adoption of this prefix.
Full-body inspection confirms a title-only correction record and a review
agenda outranking substantive evidence after prefixing. No labels were changed.

Twenty new extraction requests plus four reused bodies; two quote validation
failures and three empty selections fall back to the unchanged body. Thirty-six
reranker requests complete, 72 scores, 34,353 input tokens. See
[results](../reports/2026-10-17-excerpt-regression-control.md). Artifacts remain in
`../es-experiment/source-parent-corpus-v1/excerpt-regression-control/`.
