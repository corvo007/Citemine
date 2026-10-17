# Bounded reranker context diagnostic

## Why

The current body-only scorer ranks a BSH electroporation-control passage at 73
and a bone-strength CBE comparison at 49 in the original capture. Both are
already labeled direct. Their referential wording omits context stated elsewhere
in the paper. Earlier title prefixes also inflated bibliography/heading scores;
the current structural policy now excludes more of those formats. This motivates
a bounded representation diagnostic, not restoration of the old input by default.

## Frozen comparison

Use the existing 1,261-pair, fully judged development pool and exact question/work/
body labels. Resolve authoritative bodies from the preserved original snapshot;
verify hashes and apply current runtime eligibility identically to both arms.
Keep candidates, questions, model, instruction, truncation and selection equal.
Compare the bare body with an explicitly separated title/section context followed
by the same evidence passage for authoritative text views. Media and unmappable
views retain the existing displayed-view input identically in both arms. No
expected answers, criteria, grades or rationales
enter the scoring payload. Both arms receive fresh dedicated-reranker scores,
interleaved by question. Keep existing application settings and indexes unchanged.

Maximum planned new scores: twice the eligible 1,261 pairs plus two repetitions
of 24 predetermined pairs for a baseline stability check. Record actual calls,
input usage, hashes, scores and failures. No generative evidence checker is used.
Report raw/cap-two fixed-slot precision, direct work IDs, known-direct ordering
and losses on identical pools. A positive result here only justifies a broader
actual-route experiment; this reused, judged pool cannot prove the 80% objective.

Status: protocol frozen before any context-arm request. Preparation must verify
body identity and complete labels before scoring. Reject the variant if it raises
topical background or reduces relevant-source diversity without a compensating
direct-evidence gain. Original and repaired-corpus assessments remain separate.
