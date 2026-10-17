# Upstream-first retrieval quality

## Decision and current state

The user redirected work toward upstream improvements because per-query LLM evidence screening is expensive and upstream gains benefit every consumer. Stop further downstream-checker model trials. Keep the checker disabled in production. Continue the quality/diversity objective through shared extraction, representation, recall and dedicated reranking.

The latest checker pilot was stopped at the user's direction: six of 36 batches completed, eight requests started, six have observed usage and two have unknown final usage. No aggregate quality score is inferred from this partial run. Artifacts remain under `../es-experiment/quality-round/checker-reasoner-budget-v1/`, especially `stop-outcome.json`. Earlier endpoint probes remain preserved: GPT gateway unavailable, MiMo invalid credentials, and the 5,000-token reasoning probe truncated before tool output. No application model settings changed.

## What the new audit establishes

- The actual Qwen reranker limit is 8,000 UTF-16 code units in both live and frozen settings. All 1,261 frozen bodies are shorter than 4,000; the maximum is 3,973. Do not spend on a larger limit as a proposed fix for this pool.
- Live and frozen stores each contain 92,450 evidence objects from 1,725 works, with zero `sourceSpan` records. Provenance recording exists in code and isolated fixtures, but existing data cannot acquire trustworthy parent context simply by enabling that code.
- Audit: `../es-experiment/quality-round/upstream-priority-v1/audit.json`; original frozen inputs SHA-256 `0bed261230074f182276632dda186c30a84e80f61ab5bcf14ef28aac273f4b10`. This audit used no network or model calls.

## Ordered work

1. Trace missing evidence through source acquisition, extraction, chunk formation, raw recall, fusion and final selection. Reuse saved queries, pools, source archives and exact labels. Separate missing content from present-but-fragmented content and wrong-condition matches. Do not interpret an unjudged passage as irrelevant.
2. Prioritize verified source-context reconstruction and the known incomplete-JATS extraction route. Start with isolated existing fixtures and uniquely matched legacy/OCR archives. Preserve original text and IDs; record renderer/version, source hash and exact spans. Unknown or ambiguous provenance falls back to the child.
3. First test complete source parents as ordinary evidence objects during isolated re-ingestion. This lets complete context participate in lexical and vector recall and reuses the existing object/view identity, body scoring, reading and citation paths. Assign new object/view IDs; retain source/snapshot/parent/body hashes in raw provenance. Do not overwrite old objects or mutate the corpus during queries. A separate query-time presented-evidence contract remains necessary only if that alternative is pursued.
4. Measure candidate coverage and ranking on unchanged source acquisition and question sets. Use the existing dedicated Qwen reranker for a bounded child/parent comparison; no added generative LLM stage. Expanded bodies require new exact-body judgments. Run the actual shared routes after component validation.

## Avoid repeating completed negative experiments

Body-only lexical recall, a generic reranker instruction, a replacement BGE reranker and broad query-planner replacement have already been tested without a convincing joint benefit. A random 20-pair context pilot also had zero relevance gains. The five-question actual-search follow-up recovered two direct passages through source context; that limited result motivates a bounded integration experiment, not whole-corpus reindexing or a claimed solution.

## Acceptance and boundaries

Report direct/returned precision, fixed-slot precision, known-direct retention, supported-question coverage, directly relevant work IDs and latency together. Keep extraction/provenance integrity separate from semantic quality. Pool recall is not corpus recall; AI labels remain provisional. Preserve originals, frozen aliases and Windows. Use the reserved fresh questions only after freezing the revised pipeline. The >80% relevance-and-diversity goal remains unmet.

Implementation contract: [Source-context evidence units](2026-10-17-source-context-evidence-units.md). Prior comparisons: [Controlled retrieval experiments](../reports/2026-10-17-controlled-retrieval-relevance.md) and [Actual QuickSearch/context diagnostic](../reports/2026-10-17-actual-quick-and-context-regression.md).

Validation of the earlier documentation-only decision: TypeScript and `git diff --check` passed. The canonical `eslint src/` baseline had 90 errors and two warnings in 18 existing files. The current implementation's validation is recorded in the report below; this is not a clean global lint baseline.

## First ingestion experiment completed

The opt-in core projection now stores a verified whole parent when its complete view fits the supplied budget. Missing/ambiguous/oversized source mappings retain the child. Normal callers still use the original projection. There is no new query-time LLM stage, setting, or automatic corpus migration.

Four existing XML sources were ingested through the actual core in separate databases. All original objects are retained or source-covered; views fall from 112 to 94 while prepared embedding characters rise from 176,531 to 189,730. Integrity checks and real MCP search/read pass. This establishes a working experiment, not a relevance gain. The small corpus cannot establish source diversity, recall, or the >80% target.

Next: build a broader frozen re-ingestion comparison from the already inventoried exact source archives, keeping acquisition state and query/model settings equal. Measure lost fine-grained retrieval as well as gained condition/result coverage. Judge the changed bodies anew before using the reserved fresh queries. See [Source-parent ingestion experiment](../reports/2026-10-17-source-parent-ingestion.md).

## Broad archive audit and parser repair

The 165-source audit exposed actual extraction loss before vector rebuilding:
unordered abstract markup, omitted root paragraphs, prose discarded around
embedded tables, partial table captions, and figure captions missing from
ordinary retrieval objects. The shared JATS parser now preserves these structures
and records version 3 provenance while retaining v1/v2 interpretation.

One archived XML contains only a PDF notice and references; retain its existing
full text in both arms. The other 164 sources passed projection integrity.
Previously direct-labeled old bodies wholly contained in one new view increased
from 186 to 213 of 220 occurrences. This is content containment, not relevance
precision. Six-source ingestion and actual code-blind MCP search/read passed.

Next use the final parser artifacts for the already isolated full-corpus clones,
then perform the original / repaired child / repaired parent retrieval comparison.
Generative screening remains disabled; original-corpus replacement and the
reserved-question run have not occurred. Details and remaining extraction
issues: [JATS source recovery](../reports/2026-10-17-jats-source-recovery.md).

## Full-corpus comparison in progress

Both revised stores are fully embedded and verified. All three recall and ranking
captures are complete and pass integrity replay. The original arm
is fully judged at 52.38% raw direct P@10 and 41.19% with the analysis-only two-per-work
cap, with 2.74 and 3.07 directly relevant works/query respectively. These are the
current experiment's baselines, not measured parser gains. New-body judgments
remain in progress. Given the provisional labels already assigned, raw P@10
upper bounds are 67.62% for revised chunks and 68.33% for parents even if every
unjudged result is direct; parser/context recovery alone cannot meet 80% here.

After completing this controlled comparison, address verified structural-policy
gaps: wrapped and fragmented bibliography, running footers, typography-sensitive
title matching, numbered headings, and caption-only labels. The diagnostic has
60 non-evidence pairs / 34 unique views; preserve scientific prose mixed with
citations and verify known-direct retention before changing the shared policy.
See [comparison checkpoint](../reports/2026-10-17-upstream-corpus-comparison-progress.md).

## Separate structural-policy experiment

The parser-only captures remain frozen. Their established upper bounds justify
starting a separately logged structural-policy change before completing all 213
new-body judgments. Policy v4 extends the existing shared filter and preserves
exact body identities. Full-corpus replay and known-label retention checks are
complete; the frozen-rank counterfactual indicates only a small quality gain.
The >80% objective remains unmet. See
[policy v4 evidence](../reports/2026-10-17-structural-evidence-policy-v4.md).

Next inspect answer-bearing candidate coverage and specific experimental-condition
matching, retaining the exact-body assessment work. Keep generative screening
disabled. Outstanding structural work includes fragmented citations, table-label
promotion to complete evidence, and the MCP reader's heading-only caption views
and repeated object-ID description. These reader findings are distinct from
unwanted search results. Validate the final pipeline on the actual QuickSearch
and ES routes, then the reserved questions, before claiming the objective met.

## Context scoring rejected; lexical underfill identified

The completed 1,243-pair title/section scoring comparison adds only one direct
result under the two-per-work cap (184 to 185 of 420) and lowers relevant work
diversity. Keep body-only scoring and the generative checker disabled. Source
context still matters for specific passages, but this scoring variant does not
justify a default change. Full artifact identities and usage are recorded in
[context and lexical diagnostics](../reports/2026-10-17-context-and-lexical-underfill.md).

The h02 audit distinguishes retrieval failure from source loss: four direct
bodies already exist in the original corpus but miss all captured routes.
`normal bone tolerance` returns one strict match, so zero-only fallback never
relaxes the missing context word. A read-only entity-backfill experiment expands
20 routes while retaining the same per-route limit and all original candidates.
It adds 14 known-direct passages beyond the broader capture across six questions,
with 670 additional eligible query/view occurrences overall. No model is called.

Next run the bounded selection replay specified in
[lexical underfill protocol](2026-10-17-lexical-underfill-diagnostic.md), with
new-body judgments and source-diversity/loss accounting. Only then implement a
validated shared legacy/ES change and complete actual-route checks. The separate
parser comparison still has 190 exact query/body pairs requiring judgment;
current bounds and artifacts are in the diagnostic report. The goal remains
unmet and reserved challenge questions remain unused.

## Latest bounded representation experiments completed

Complete-table recovery and the lexical diagnostic are finished; see the
[table report](../reports/2026-10-17-table-evidence-completion.md). The current
complete-table capped counterfactual has 175/420 direct slots, with no target
achievement. Condition auditing isolated 13 same-work ranking failures across
10 questions where complete direct evidence already exists in the candidate pool.

A query-independent ingestion annotation pilot and its separately frozen
regression control are now complete. Free-form cards needed six manual fallbacks.
Exact excerpts corrected four failed contrasts but broke two of 12 previously
correct controls, while increasing reranker input. Neither prefix is adopted;
no whole-corpus generation or new per-query checker is enabled. See
[pilot](../reports/2026-10-17-ingestion-evidence-card-pilot.md) and
[control results](../reports/2026-10-17-excerpt-regression-control.md).

The narrowly audited [title metadata repair](2026-10-17-title-metadata-normalization.md)
is implemented and verified on all three corpora, both actual QuickSearch backends
and the required code-blind MCP task. Four exclusions per corpus preserve all
known direct evidence; capped direct P@10 stays 175/420. See the
[report](../reports/2026-10-17-title-metadata-normalization.md).

Next investigate query-encoding/provider instruction compatibility and semantic
candidate coverage. An unused query/document mode is an observation, not yet a
confirmed defect: verify the VL model and provider contract before any change.
Keep unused challenges, original corpus and exact-body criteria preserved.

The query-format contract was rechecked without finding a supported missing VL
parameter. A separate [text-embedding pilot](2026-10-17-text-embedding-discrimination-pilot.md)
stopped at 32/288 successful batches after two provider failures; no aggregate
quality inference or model switch follows. Cached progress and usage are retained.
A read-only source audit then located an eligible q02 exposure-schedule paragraph
missing from the pool although the same paper had six other candidates. Next
investigate [within-paper coverage](2026-10-17-within-paper-candidate-coverage.md)
with a fixed candidate budget before spending on additional ranking calls.

## Current result: text embedding qualifies for full-corpus comparison

The completed neighbor expansion has no capped precision/diversity gain and is
not adopted. The resumed 288-batch text embedding pilot and five fresh controls
are complete. Text embedding with the frozen query task prefix improves capped
direct selection 142→167/420 and direct query/work pairs 112→123 within the judged
subset; exact-body dedup leaves the result unchanged. The prospective expansion
gate passes, although one supported question is lost in final cosine selection.

A separately frozen, API-free pooled retrieval screen recovers 436/464 known
direct identities in text top100 versus 215/464 for VL, and 180 versus 117 direct
query/work pairs. These are selected-pool recall diagnostics, not corpus recall
or final relevance. The downstream reranker remains necessary and the 80% goal
remains unmet. See [complete results](../reports/2026-10-17-text-embedding-discrimination.md).

The [isolated full-corpus protocol](2026-10-17-text-embedding-full-corpus.md) is now
running. Query provenance and batch controls pass, and the shared rebuild is
processing a separate clone of all 91,742 views. Document inputs and splitting
remain unchanged. No production model switch has occurred.

The fresh VL comparison has completed all 42 recall and scoring captures with
zero generative calls. Its 681 dedicated-reranker requests report 9,343,226 input
tokens. Freeze 48 deterministic repeatability controls before text-model ranking.
Reuse exact query/body scores across arms, and score only genuinely new pairs.
After the text rebuild, require full vector/source integrity before its capture.
Compare fixed-slot relevance, direct evidence retention and source diversity;
then validate the actual route. Component improvements alone do not meet the goal.

Track rebuild usage separately from recurring query usage. The public CN pages
checked so far do not establish the current account price for the text embedding
and reranker models; token usage is measured, monetary cost remains unverified.
The initial rebuild observer failure has 32 requests with unknown usage; those
requests must not be counted as free. No per-query generative checker is enabled.
