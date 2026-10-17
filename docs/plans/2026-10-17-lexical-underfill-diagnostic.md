# Lexical route underfill diagnostic

## Observed trigger

In frozen h02, `normal bone tolerance` requires both entity words plus the
context word. It returns one view, so the existing zero-only OR fallback never
runs. Four known-direct bodies in the original snapshot are absent from the
broader captured candidate set. A read-only `normal AND bone` search returns
all five known-direct bodies within the existing 100-result route limit.
Some h02 gains after re-ingestion therefore concern retrieval, not newly
extracted scientific content. Do not conflate the two mechanisms.

## Bounded exploratory audit

Use all 42 frozen development plans, the preserved original database and the
shared current `ftsSearchMulti` for baseline routes. Keep the existing 100-view
limit per phrase, language routes and source scope. If the baseline route is
underfilled and contains both entity and context words, append unique matches
for its entity words joined by AND, up to the same limit. Keep the existing
strict-first order and existing zero-result OR fallback. No new query text,
model, generation, embedding or ranking call is needed for this first audit.

Apply the same current runtime eligibility to diagnostic additions. Count
retention and additions among the existing exact-body labeled pool, including
already-recalled views. Record added unjudged views as unjudged. More candidates
and known-pool retention do not establish precision or corpus recall. This is
an exploratory diagnosis prompted by one observed failure, not a held-out test.

If it recovers direct bodies beyond the trigger question at a reasonable
candidate cost, test actual shared retrieval/reranking under frozen questions
and exact-body assessment. Freeze any implementation before fresh challenges.
Both legacy and ES lexical routes need equivalent semantics before adoption.
Production behavior stays unchanged during this diagnostic; implementation
and real-route validation remain part of the existing task.

## Frozen-score selection diagnostic

Before changing production code, append the audited additions to the captured
original candidates and apply current shared evidence/object filters identically.
Verify every reused baseline scoring body against its captured hash. Preserve
baseline scores and existing object representatives; this isolates additions
without another full-corpus rerank. It is a counterfactual, not an actual-route
or latency measurement. It cannot capture a changed RRF representative.

Score at most the 636 absent additions plus two repetitions of 24 deterministic
baseline sentinel pairs with the same dedicated reranker and body-only input.
Persist input identities, exact bodies, usage and resumable batches. No judgment
or expected answer enters model input. Evaluate raw top ten and two-per-work
selection over all 42 questions; reuse only exact question/work/body labels.
Read new selected bodies before reporting complete precision. Report gained/lost
direct passages, direct works, question coverage, score drift and candidate cost.
Do not adopt a small unstable gain as proof; a positive diagnostic must still
pass fresh actual shared-route evaluation, including ES, before the goal audit.

Preparation found additions beyond the current 8,000 UTF-16-unit input limit.
Retain those candidates, apply the same production truncation during scoring,
record full-body and scored-input hashes separately, and grade the full returned
body. Do not exclude long tables to simplify the comparison. This clarification
is recorded before the first scoring request.
