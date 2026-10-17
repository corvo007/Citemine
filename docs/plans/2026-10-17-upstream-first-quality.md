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
3. Implement the separate presented-evidence contract in the linked plan before exposing parents in the application. Score, display, cite and persist the same complete body; deduplicate shared parents before scoring. Do not overwrite child text under its old identity or mutate the indexed corpus during search.
4. Measure candidate coverage and ranking on unchanged source acquisition and question sets. Use the existing dedicated Qwen reranker for a bounded child/parent comparison; no added generative LLM stage. Expanded bodies require new exact-body judgments. Run the actual shared routes after component validation.

## Avoid repeating completed negative experiments

Body-only lexical recall, a generic reranker instruction, a replacement BGE reranker and broad query-planner replacement have already been tested without a convincing joint benefit. A random 20-pair context pilot also had zero relevance gains. The five-question actual-search follow-up recovered two direct passages through source context; that limited result motivates a bounded integration experiment, not whole-corpus reindexing or a claimed solution.

## Acceptance and boundaries

Report direct/returned precision, fixed-slot precision, known-direct retention, supported-question coverage, directly relevant work IDs and latency together. Keep extraction/provenance integrity separate from semantic quality. Pool recall is not corpus recall; AI labels remain provisional. Preserve originals, frozen aliases and Windows. Use the reserved fresh questions only after freezing the revised pipeline. The >80% relevance-and-diversity goal remains unmet.

Implementation contract: [Source-context evidence units](2026-10-17-source-context-evidence-units.md). Prior comparisons: [Controlled retrieval experiments](../reports/2026-10-17-controlled-retrieval-relevance.md) and [Actual QuickSearch/context diagnostic](../reports/2026-10-17-actual-quick-and-context-regression.md).

Validation of this documentation-only change: TypeScript passes and `git diff --check` passes. The canonical `eslint src/` command reports 90 errors and two warnings in 18 existing source files; `src/`, scripts and dependency files have no diff. Raw diagnostics are saved in the audit directory. This does not certify a clean global lint baseline; unrelated source changes are outside this decision update.
