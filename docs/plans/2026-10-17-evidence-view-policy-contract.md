# Evidence view policy contract

## Purpose and status

The approved within-ES experiment needs one structural evaluator shared by runtime filtering and index projection. It must not classify scientific relevance or alter evidence identities, returned content, scores, or candidate order. This contract supplements `2026-10-17-index-evidence-eligibility-experiment.md`.

Status: implemented in the pure module and `EvidenceQuality`; no corpus data changed. The owned source files are ready for independent review. The final projection policy hash must also include the separately reviewed `ChunkFilter` reference-list change before building the new index.

## Pure API

Module: `src/Lib/EvidenceViewPolicy.ts`.

`evaluateEvidenceView(view, authoritative?)` takes:

- `view`: `viewId`, `objectId`, `workId`, `objectType`, `viewType`, `content`, and nullable `caption`.
- `authoritative`: the same view identity and exact stored content, plus nullable parent raw `body`, authoritative work `title`, and parent `caption`.

The evaluator verifies view/object/work/type/content equality itself before using parent fields. It imports no DB, settings, services, or startup code. Types derive from Zod schemas; the service and projection validate external rows at their respective boundaries.

Result fields:

- `body`, `bodyHash`: extracted body and SHA-256 of its exact UTF-8 bytes after extraction-marker stripping, without whitespace normalization of the returned body.
- `bodySource`: raw text, normalized-match raw media, actual caption, or actual view content fallback.
- `bodyReason`: exact extraction route or why authoritative extraction was unavailable.
- `eligible`, `reason`: conservative index structural eligibility and its reason; unknown is eligible.
- `runtimeEligible`, `runtimeReason`: the existing single-view `filterEvidenceCandidates` result and reason, including its existing legacy fallback. This is separate from the earlier short-chunk filter.

## Extraction and decision boundaries

Lexical text may use parent raw body only after an exact stored-content suffix check. Lexical media may use it after the existing whitespace-collapse suffix check, retaining the original raw body in the result. A caption-only view may use only its matching actual caption; a complete parent table must never supply that view's evidence. Other or mismatched views use their own content with an explicit fallback reason.

Known structural text/media checks continue to call `ChunkFilter` helpers. Unsupported/mismatched views retain conservative index eligibility. A matched keywords view whose authoritative caption is an exact extraction placeholder remains structurally excluded.

Text beginning with an Appendix or Supplementary label remains unknown/eligible for the index; the unresolved broad text rule must not become a global false bit. Runtime filtering retains its current behavior for comparison. Media already permits those labels, including sparse and single-column tables.

Length and missing punctuation alone also remain unknown/eligible for indexing (`unknown-brief-or-heading-text`, `unknown-brief-media`). These are weak structural guesses, not evidence of scientific irrelevance. Runtime still applies its existing heuristics.

The legacy short-chunk predicate moves to the pure module without changing behavior and remains callable by `filterShortChunks`. `EvidenceQuality` uses the shared evaluator for per-view decisions. Candidate-dependent suppression of a caption when an accepted complete table is present stays in `EvidenceQuality` after single-view evaluation.

Reranker input behavior remains the current comparison baseline: strip markers from verified text lexical bodies; preserve the returned candidate content for other views. The evaluator's broader body extraction does not authorize a reranker policy change.

## Identity and validation

Export `EVIDENCE_POLICY_VERSION`, `EVIDENCE_BODY_VERSION`, and `EVIDENCE_POLICY_SOURCE_FILES` containing the pure module and `ChunkFilter.ts`. The projection owner hashes sorted relative file paths plus SHA-256 of complete source-file bytes and both versions, records the recipe, and checks it before/between/after bulk and query operations. The pure module performs no file I/O.

Before freezing implementation, verify old-versus-new runtime results on unchanged saved candidates, exact body provenance and fallback cases, caption isolation, sparse tables, placeholders, and supplementary text's deliberate index/runtime difference. Keep every existing fixture and label unchanged. Integration checks and type/lint validation do not establish semantic precision or recall; newly exposed passages require blind review.

## Offline verification

`../es-experiment/quality-round/evidence-view-policy-parity.json` records a read-only comparison across all 91,742 views in the isolated v2 clone. Both implementations used the captured `ChunkFilter` SHA-256 `28911ae059aa60e3c8e389d32e4ec8d4e20dfdcd73f0e543ca1c3814787c4f38`; the baseline service came from commit `035b139`. There were zero differences in short filtering, full filtering including candidate-dependent table suppression, their composition, or every reranker document hash. Returned object references and cancellation were preserved. All 21 existing media cases and 16 provenance/contract checks passed; the SQLite file hash was unchanged.

The policy marked 86,868 views eligible versus 80,213 accepted by the single-view runtime rule. All 6,655 additional views were retained conservatively; this is structural accounting, not a relevance measurement. Full project typecheck and lint of both owned files passed. The separately evolving reference parser was deliberately excluded from this extraction-parity comparison.

Independent review passed the extraction refactor. A second full replay against the final wrapped-reference filter also has zero runtime and reranker-input differences, with twenty-one media cases and seventeen contract checks passing. Its index/runtime counts are 86,854/80,199; the conservative difference remains 6,655. The separate report is `../es-experiment/quality-round/evidence-view-policy-current-chunk.json` (SHA-256 `0c23a24f1342c134a1b10288c8da2572f87bbc446c84f7650191543481b0111f`).

Next: bind the final shared policy hash into the isolated projection manifest and measure the controlled A/B/C arms. Runtime parity and structural eligibility do not establish semantic relevance improvement.
