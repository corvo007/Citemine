# Markdown bibliography filter repair

Two q26 false positives are publisher bibliography footnotes whose stored heading is `Rights and permissions`. Markdown bold volume numbers and long navigation links defeat the old line-density heuristic. The completed LLM checker also accepts these titles as evidence. An exact heading filter cannot fix inaccurate headings; the body structure must be checked.

The shared filter now recognizes complete numbered Markdown footnote definitions after removing only publisher navigation links and emphasis from its classification copy. It requires at least two author-initial/publication-year entries covering 80% of the normalized content. Recognized locators include article numbers such as `7322` and `e99`. Explanatory prose appended after a citation stays outside the accepted-entry count. The original source and displayed text are unchanged.

This decision is purely structural: it does not inspect the query, topic, title identity, model score or relevance labels. Existing reference checks remain. Policy version advances from 2 to 3; body version remains 1. Existing experiment indices remain frozen and require a separate policy-3 projection for any future index-prefilter experiment.

## Verification

A read-only audit applies the real old and new functions to all 82,201 frozen text lexical views. Runtime-eligible views decrease from 71,871 to 71,413; index-eligible views from 77,417 to 76,959. Exactly 458 views across 47 works become excluded; none become newly eligible. Every evaluated body hash and body-source classification is unchanged.

The changed bodies have misleading headings: 396 `Rights and permissions`, 45 `Access options`, and 17 `Conclusions and future directions`. All 458 receive a residual-text audit. Inspection of the largest residuals finds partial citations, books and language notes, not experimental explanation. This is structural inspection and a risk-targeted sample, not a complete human relevance review. The frozen 1,261-pair label set overlaps eight changed passages; all are grade 0, including both q26 failures. No known direct passage in that set is removed.

Twelve diagnostic cases pass, including the two actual failing passages, inline/multiline publisher layouts, plain footnotes, numbered explanatory prose, annotated citations, a DOI in substantive prose, navigation alone and empty text. Full TypeScript, targeted ESLint and diff whitespace checks pass.

Artifacts: `../es-experiment/quality-round/markdown-reference-audit-v3/` contains the pre-edit source, protocol, actual policy outputs, changed-body inventory, residual audit and case results. The policy-2 source corpus and all previously published scores remain controls. No new overall precision claim follows from this filter audit alone; actual QuickSearch validation is recorded separately when complete.

## Actual QuickSearch follow-up

On source commit `43328ab`, q26 completed through the actual planner, recall, filtering, reranker, SSE and persistence in the existing 80-paper genome-editing library. All 13 integration checks passed. It returned 34 contexts from 20 works in 10.136 seconds; all context texts/IDs match stored sources, the corpus and vectors remain unchanged, and real trace files exist. None of the newly excluded views appears among the 34 results. This is current absolute behavior, not a matched before/after effect estimate.

The first ten results contain two direct passages from one work, six background passages and two grade-0 passages under the explicit prime-editor criterion. Two labels are exact frozen reuses; eight are new post-hoc AI assessments with ranks visible. The sample is small and selected for integration diagnosis. It confirms that cleaning bibliography does not solve the remaining prime-editor-versus-Cas9-nuclease mismatch.

Two top-ten entries repeat the same VLP text under a parent-section and subsection prefix. Another pair substantially overlaps but includes an extra heading. Object-ID deduplication cannot catch these cases. Exact authoritative-body deduplication and overlapping section provenance are tracked in the source-context plan; they require checking shared Quick/CLI/MCP/DR consumers before activation.

Artifacts: `../es-experiment/quality-round/markdown-reference-quick-v1/`; result SHA-256 `2ede945249a1aca57a368e438dd5cfcf57aee5d905c080f3372d654adf1a1ccc`. `verification.json` records integration checks; `top10-label-audit.json` and `top10-judgments.json` preserve exact source text, reused/fresh labels and assessment limits.
