# Actual QuickSearch and source-context regression

Five Chinese development questions were executed through the actual `executeQuery` local, list-only route in the existing BNCT Research Map library (347 works). The real default planner, original and rewritten recall, entity route, filtering, reranking, and final evidence persistence all ran. The isolated code contains the source-heading and planner-fidelity repairs. No answer generation occurred. This is current integration evidence; the earlier all-library stage ablations are not matched controls.

All 65 checks pass: 13 per query, including completed embedding compatibility, unchanged ES/corpus identity, stable Lance table/version/count, unchanged source code during each run, no provider degradation, exact evidence persistence and source/library correspondence, descending rerank order, and two passages per work. Query execution ranges from 10,235 to 12,720 ms (median 12,259 ms); surrounding diagnostic preflight/export time is excluded.

| Question | Direct passages in first ten | Direct works in first ten | Total emitted passages |
| --- | ---: | ---: | ---: |
| h10: microneedles and irradiation timing | 2 | 1 | 68 |
| h11: HPRT bystander controls | 5 | 3 | 17 |
| h12: glucose-dependent boron trapping | 2 | 1 | 38 |
| h13: fixed-total-dose melanoma dose rate | 0 | 0 | 79 |
| q20: bulk boron and microdistribution | 7 | 5 | 100 |

First-ten direct precision is **16/50 = 32%**, with 25 backgrounds and nine grade-0 passages. Forty-one exact labels were reused and nine new passages were read with rank hidden. Labels are provisional AI judgments. The total emitted list contains more than ten passages and has not been fully relevance-graded; this 32% is not precision over all 302 emitted passages. The scorer's sole arm is named `baseline` for compatibility; it represents this current capture, not an earlier version. Single-arm pooled recall and NDCG have a self-selected denominator and should not be interpreted as coverage of the corpus.

## Source-bound context follow-up

The actual h13 results include the correct paper but rank its abstract and a broad interpretation paragraph above the paragraph containing the fixed-dose comparison. The selected interpretation paragraph belongs to a source section that explicitly models 40 versus 158 minutes delivering 13.86 Gy to melanoma. Thus the missing condition exists in the source, and source-local context recovery can fix this instance.

A separate offline diagnostic applies the existing archive-recovery procedure to **all fifty** first-ten results, without grade-based selection. Exact bridge content hashes and unique DOI/XML bytes identify sources; only unique whitespace-normalized child containment and parent sections within 8,000 UTF-16 units qualify. Fifteen child occurrences expand into twelve query/parent units. Twelve complete parent texts were assessed; prior topic and h13 section exposure is disclosed. This is legacy XML text rendering, not new visual interpretation of figures or formulas.

Identical parents from the same work and question are collapsed, preserving first occurrence and leaving vacancies unfilled. With the original fifty-slot denominator, direct passages increase from 16 to 18 (**32% to 36%**); returned precision is 18/47 (**38.30%**). Questions with at least one direct passage increase from four to five, and mean directly supporting works increase from 2.0 to 2.4. This presence measure is not proof of a complete or correct generated answer. Gains occur for h13 and q20; other expansions add context without changing the scientific target match.

One initially direct parent judgment was conservatively revised to background: equal administered boron dose and a broad bacterial-localization claim do not establish the requested boron-microdistribution relationship. `initial-qrels.json`, `initial-summary.json`, and `adjudication.json` preserve that self-review trail. No frozen child label or question criterion was changed.

Artifacts: `../es-experiment/quality-round/quick-heading-regression-v1/` and `../es-experiment/source-parent-experiment/{quick-context-audit,quick-context-evidence-pilot}/`. Original source files and stored corpus text remain intact. Context-expanded results are not enabled in the application. This small adaptive diagnostic does not validate the 80% target.

## Next implementation boundary

The prior random-candidate context pilot had no gains; the current result qualifies that observation for actual high-ranked, source-local evidence. A production expansion needs its own evidence-unit identity, source snapshot and spans, deduplication, and citation/display handling. Replacing a child view's text while retaining an identity claiming exact stored-child correspondence would violate the checks above. Legacy bridge text also uses a different XML renderer than current extraction, so unmatched spans must remain unmatched rather than undergo fuzzy repair. These changes exceed a short patch and remain tracked here pending the complete evidence-sufficiency result and a prospective pipeline contract.
