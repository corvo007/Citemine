# Non-evidence media views: structural filtering review

## Why

The table branch of `filterShortChunks` accepted any table-owned view with 20 non-formatting characters. A `caption_text` label therefore passed as if it contained table data. Image views also bypassed the authoritative raw-body validation, allowing a paper-title prefix to turn publisher navigation into an apparently substantial passage. Both query paths selected one view per object before the stronger validation, so rejecting the selected caption could discard an already recalled complete table.

Observed examples include `Mechanism of SORT-LNPs (continued)` and image bodies containing exactly `Details are in the caption following the image`. Neither supplies the result its containing paper may discuss.

## How

- Validate the exact stored view/object/work/type/content mapping before using its raw body. For collapsed table projections, compare the same whitespace normalization; do not infer a title/body boundary from punctuation.
- Validate a caption-only result using that caption, never using its parent table's data to justify it.
- Reject anchored publisher navigation/placeholders, explicit non-evidence sections, extracted heading markers, exact paper-title duplicates, and reference-only content. The rules contain no research-topic keywords or scientific-verb lists.
- Preserve terse numerical and qualitative Markdown tables with a header separator and subsequent populated data. One populated cell is sufficient when its column header supplies the meaning; sparse tables and single-column tables remain eligible. Header-only tables fail this structural check.
- Preserve ambiguous unpunctuated captions. A statement can report a result without ending in a period; the old short-heading heuristic is not extended to all media captions.
- Appendix and supplementary-material labels alone do not reject media evidence. Independent review found that the broader section rule rejected complete result tables under these labels; the final media-specific check preserves them while rejecting explicit authorship/navigation blocks.
- When an accepted full table view already contains its authoritative caption and complete raw body, omit its separate caption-only candidate. All caption and table content remains in the selected full view.
- Run view quality validation before `bestViewPerObject` in both `localRetrieval` and `executeQuery`. Scores, returned text, citation identifiers, ranking weights, thresholds, and indexes are unchanged.

## Current validation

Read-only fixture validation used the rebuilt experiment snapshot and the separate h08 repair clone, without application startup, database writes, index changes, or model requests. The audit artifact is `../es-experiment/quality-round/non-evidence-filter-audit.json` relative to the repository. It records all source and qrels hashes and the rejected candidates.

- 12 available adjudicated qrels files mapped to 1,350 unique exact view/content candidates; no labels were unmapped. Seven repaired candidates were resolved against their repair clone, not the original snapshot.
- All 478 unique exact candidates with at least one existing grade-2 judgment survived the production prefilter combination. No observed grade-2 losses occurred; this finite sample does not prove universal recall preservation.
- 26 newly excluded exact candidates were publisher image placeholders. Every one had only existing grade-0 judgments; manual inspection confirmed their bodies contain no figure result.
- Two real objects (`ctx-78ee5e8b4edd`, `ctx-9a47aa1697a0`) were tested with the caption artificially ranked above the complete table. Both previously selected `caption_text`; both now retain `lexical_text` with the full table and caption.
- Twenty-one structural fixtures cover exact placeholders versus prose mentioning them, terse qualitative/numerical/sparse/single-column tables, header-only tables, informative punctuated/unpunctuated captions, ambiguous continued labels, extracted headings, authorship blocks, and Appendix/Supplementary captions and table prefixes. All pass. A pre-aborted signal still throws `AbortError`.
- TypeScript, targeted ESLint, and `git diff --check` pass. Independent review and the isolated live query smoke are coordinated separately; no retrieval-metric uplift is claimed from these fixture counts.
- The final Appendix/sparse-table adjustments leave both h08 captured return lists unchanged: 50/50 retained in the control and 50/50 in the repair arm, with identical view order. `../es-experiment/quality-round/h08-media-filter-regression.json` binds the exact old/new source hashes and inputs. This checks only the captured top 50 per arm, not their uncaptured recall pools, and does not rerun ranking APIs.

An earlier draft removed 42 judged grade-0 candidates by applying the short-heading heuristic to captions. That broader rule was withdrawn before code freeze because it could reject valid unpunctuated result captions. The final newly excluded count is 26.

## Remaining boundary and next measurement

An isolated `Table 1: ...` or `(continued)` label can remain when no complete sibling view is present. This conservative ambiguity is intentional. The filter cannot recover body text that extraction never stored or a complete view that retrieval did not return.

The existing text-body prefix rule remains broader than the final media rule. A read-only inventory found 135 text objects beginning with Appendix/Supplementary labels, including both navigation/bibliography and substantive paragraphs. For example, `ctx-11c4a8310b4a` begins with `Appendix.` but includes quantitative mediation results under `4 Empirical Results`; the old prefix rule rejects it. A separate structured-boundary review is needed before changing text filtering or ingestion. This media patch does not claim to fix that existing behavior or blanket-accept those 135 objects.

Filtering currently occurs after each backend's candidate limit, so noise still consumes the lexical/ANN recall budget. A possible next experiment is a versioned, index-time eligibility field derived from the same authoritative structural checks, plus separate body/title fields. Apply the eligibility constraint before top-K in both backend comparators, preserving valid captions and full-table representations. A canonical full-view mapping could also avoid caption/body competition without inventing new passages. This requires projection-version/freshness changes and controlled reindexing; it is not part of this patch.

Bounded overfetching followed by eligibility checks is another measurable option, with explicit latency and candidate-budget accounting. Before adopting either, freeze the policy, compare candidate coverage and exact-passage relevance under equal budgets, audit every lost grade-2 item, and blind-review new candidates. Corpus repair and semantic/context expansion remain separate interventions.
