# Evidence coverage and selective precision diagnostics

## Finding

Increasing context and increasing the reranker threshold do not yet satisfy the relevance-and-diversity objective. A source-bound context pilot produced no direct-relevance gains. A high score threshold exceeds 80% returned precision only with substantial losses in returned evidence, supported questions, and relevant-source diversity. These are development diagnostics, not held-out validations.

## Source availability

Read-only audits of the frozen corpus and existing archives found:

- All 429 works marked `pdf_ocr` matched version-5 OCR caches. For 245 inspected candidate occurrences, 242 matched a unique same-type/same-page source region; three HTML-to-Markdown table cases did not. Of 45 larger regions, 35 fit an 8,000 UTF-16-unit limit. PDFs for all 45 candidate works matched stored content hashes.
- Archived bridge input files contain 232 rows with 231 distinct content hashes, all matching their corresponding stored works. Of these works, 165 have an unambiguous DOI-associated archived XML source. Replaying the original text flattening yields 337 eligible expansions within the size limit. Legacy flattened mathematical or table text is not newly verified figure/table interpretation.
- Across both mechanisms, 372 candidate expansions map to 299 distinct query/parent pairs. All 337 legacy expansions and 30 OCR expansions reassemble already stored body text; five OCR expansions add source text absent from the exact stored body union. These counts concern the inspected candidate subset, not all corpus evidence.

## Seeded context pilot

The frozen protocol sampled ten eligible development and ten eligible hard questions using a deterministic seed, then selected one expandable candidate per question without using rank or grade. Forty shuffled units contain the original and expanded bodies. The assessor read every unit without the condition mapping or old grade; prior exposure to the topics and some original passages is disclosed. Labels are provisional AI judgments, not independent human gold.

Direct passages remain **9/20 before and 9/20 after**. All 20 pairs keep their grade: nine 2→2, nine 1→1, and two 0→0. Typical failures contain the wrong experiment, relationship, or endpoint; adding nearby prose does not supply the requested evidence. The result does not establish that context recovery is universally ineffective. It does not justify a full expensive expansion run as a demonstrated quality improvement.

## Post-hoc reranker threshold trade-off

The complete canonical pool has 1,261 labeled query/passage pairs. The following analysis preserves existing B order, applies a numeric threshold, then keeps at most two objects per work and ten per question. All 42 questions remain in coverage denominators.

| Threshold | Returned / direct | Returned direct precision | Fixed-slot P@10 | Nonempty questions | Mean direct works/query |
| --- | ---: | ---: | ---: | ---: | ---: |
| None | 420 / 180 | 42.86% | 42.86% | 42/42 | 3.214 |
| 0.98 | 133 / 108 | 81.20% | 25.71% | 33/42 | 1.905 |
| 0.99 | 109 / 95 | 87.16% | 22.62% | 31/42 | 1.690 |

The high-precision row removes 72 baseline direct passages and leaves nine questions empty. It is not evidence that the full goal is met. Thresholds were inspected after labels; none is adopted as a validated production threshold. These quantities are not corpus recall or specificity. Work identifiers are not a count of independent experiments.

## Artifacts and next decision

Artifacts are under `../es-experiment/source-parent-experiment/`: `ocr-cache-audit`, `legacy-source-audit`, `context-coverage-audit.json`, and `context-reassembly-pilot`. Final pilot qrels SHA-256: `89f5e44431c9fa4572c1e72d4d61a8252e84c953fb72edab6db49adc43cd2e67`. Threshold results: `../es-experiment/quality-round/reranker-score-threshold-diagnostic.json`.

The frozen complete-pool evidence-sufficiency run is still in progress. Its eventual comparison must retain exact-passage reference labels and report precision together with known-positive retention, answer coverage, quotation failures, and relevant-source diversity. Query-planning and candidate-recall changes are being evaluated separately. Originals and the frozen baseline remain intact.
