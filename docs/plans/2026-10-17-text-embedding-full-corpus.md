# Isolated full-corpus text embedding comparison

## Why and current state

The [completed pilot](../reports/2026-10-17-text-embedding-discrimination.md)
passes its prospective discrimination gate and improves known-positive retention
with cross-question distractors. Neither result meets the full-system goal.
The query protocol, batch controls and isolated full-corpus rebuild now pass.
All 91,742 views are covered, and both arms' 42 recalls, matched reranking and
selected-body judgments are complete. Capped direct precision rises from
41.67% to 43.81%; the [result report](../reports/2026-10-17-text-embedding-full-corpus-result.md)
records the limitations and next source-structure audit. The original model/index
remain available, and the generative
evidence checker remains disabled. See the
[implementation/preflight record](../reports/2026-10-17-text-embedding-query-protocol.md).

## Controlled implementation boundary

Compare the existing repaired VL representation against Qwen3-Embedding-8B with
the pilot's exact task prefix on queries. Keep stored document view content,
sentence splitting/merging, dimensions, source corpus, lexical routes, question
plans, reranker and final selection policy unchanged for this first comparison.
The pilot used body-only documents; its vector cache is reusable only where the
complete submitted text is identical. Do not silently substitute body-only
vectors into a stored-view index or attribute combined representation changes
solely to model choice.

Add model-specific query formatting through the existing embedding provider's
query/document mode. Preserve all other models' request text. Include the exact
query protocol in the shared embedding identity and cache/index compatibility
checks. Reuse existing rebuild/checkpoint paths in a separate snapshot and
index; no primary-index cutover and no Windows writes. An incompatible or partial
new index must not be used for queries or relabelled as the original model.

## Resource and integrity preflight

The original snapshot contains 91,742 retrieval views and 110,128,487 stored
content characters, before the existing provider splitting rules. These are
input-volume counts, not token, cost or latency estimates. Before bulk calls,
verify the text model's response assignment and repeatability at the proposed
batch size against cached eight-input controls, including a reversed-order
control. Use a bounded request/concurrency setting; persist exact submitted
hashes, vector/model identity, successful usage and failures for safe resumption.
Reuse cache entries only on exact input/protocol identity.

## Required validation and decision

First check complete vector coverage, no mixed identities, self-retrieval and
cross-batch assignment. Then capture the unchanged 42 development questions
through shared retrieval/reranking, judge new exact returned bodies, and compare
fixed-slot and returned precision, retained direct evidence, direct work counts,
supported questions and matched latency. Inspect losses such as h03 rather than
relying on the aggregate gain. Production backend edits require the repository's
code-blind MCP real-task validation and normal TypeScript/lint checks. Preserve
the 16 unused challenges until the revised pipeline is frozen for validation.
Completion still requires verified relevance above 80% with source diversity.

## Matched scoring protocol, frozen before new rankings

The fresh VL baseline has completed 42 recalls on its own copy. Use a new,
initially empty exact-body reranker cache for this comparison, with the existing
shared reranker implementation and configuration. Score baseline candidates now;
after the text corpus passes integrity checks, reuse those exact query/body
scores for overlapping text candidates and score only new pairs. Keep the
historical caches intact. Record each request's input hashes, usage or unknown
usage, failures and time. Cached-scoring wall time is not a service-speed result.
Before inspecting text-model rankings, freeze 48 repeatability controls: choose
12 questions by SHA-256 of question ID, then four unique work/body pairs in each
by SHA-256 of `workId|bodyHash`. Repeat these after text scoring and report the
score drift, including whether ranking changes are vulnerable to that drift.

The staged capture uses shared `localRetrieval` and `fuseCandidates`; it is a
component comparison. Evaluate both raw and capped top ten with 420 fixed slots,
separate returned precision, direct work counts, supported questions and losses.
Use unchanged exact query/work/body labels where available; blind new selected
bodies to arm/rank and retain unknowns until judged. These are provisional AI
development labels. Actual `executeQuery` and new-model MCP validation remain
required, followed by the unused challenges only after the pipeline is frozen.
