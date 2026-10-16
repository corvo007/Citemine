# Retrieval quality after the funded vector rebuild

The 80% direct-evidence precision objective is **not achieved**. The completed same-text experiments improve the original development baseline substantially, but the harder questions remain below 40%. Query expansion increases source coverage without a clear precision gain. These are provisional AI passage judgments, not an external human gold standard.

## Completed measurements

Every question retains ten evaluation positions. Grade 2 means that the exact returned passage directly addresses the frozen criterion; grade 1 is background or incomplete evidence; grade 0 includes irrelevant text, titles and reference-only matches. Missing positions receive no relevance credit. Both question sets have now informed diagnosis and are exploratory regression sets.

| Corpus and questions | System | Direct / positions | P@10 | Relevant papers / question | Largest paper share |
| --- | --- | ---: | ---: | ---: | ---: |
| Same text, 26 development questions | Original baseline | 85 / 260 | 32.69% | 1.81 | 39.23% |
| Same text, 26 development questions | Previous body/filter optimization | 175 / 260 | 67.31% | 3.50 | 41.92% |
| Same text, 26 development questions | Corrected vectors + body/filter/rerank | 178 / 260 | 68.46% | 3.73 | 41.15% |
| Same text, 26 development questions | Cached planner + full LocalRetrieval | 178 / 260 | 68.46% | 3.88 | 39.23% |
| Same text, 16 harder questions | Original baseline | 44 / 160 | 27.50% | 0.88 | 63.13% |
| Same text, 16 harder questions | Previous quality optimization | 61 / 160 | 38.13% | 1.25 | 68.75% |
| Same text, 16 harder questions | Corrected vectors + body/filter/rerank | 61 / 160 | 38.13% | 1.38 | 55.63% |
| Same text, 16 harder questions | Cached planner + full LocalRetrieval | 60 / 160 | 37.50% | 1.38 | 48.75% |

Relevant papers count only sources contributing grade-2 passages. Largest-paper share describes all ten results and does not establish relevance. Adding unrelated papers can improve apparent diversity; the two measures must be interpreted together.

The single-query corrected development system has 178 direct, 65 background and 17 irrelevant passages. Thus 31.54% fail the strict direct-evidence threshold, while 6.54% are grade 0. Neither number is the classifier false-positive rate, whose denominator would require an identified population of negatives. Reported recall elsewhere is recall within the judged pool, not exhaustive corpus recall.

## Verified causes and limits

The embedding service returned repeated indices for larger requests to the configured Qwen VL embedding model. Sorting those indices as one global permutation assigned vectors to the wrong texts. The adapter now uses valid eight-item requests for this model and checks index bijections, dimensions and finite values. The isolated rebuild completed all 91,742 views, with 91,756 vectors and no unresolved failures. A fresh 24-text identity audit found each text at rank 1; this checks vector assignment, not semantic relevance.

The new Elasticsearch generation was verified against the completed Lance source: 91,742 parents and 91,756 nested vectors, exact float32 bytes except normalized signed zero. Text, objects, memberships and quality metadata match the old corpus. The original data directory and original alias were preserved. Raw-vector development P@10 rose from 4.62% to 11.54%; it remains a weak standalone route. The overall rise from 32.69% to 68.46% includes several changes and cannot be attributed solely to vector correction.

The previous title-prefixed reranker input and non-evidence passages were material sources of errors. Body-first reranking is measured separately in the earlier report. Position blending still loses development precision: the corrected single-query blend returns 156/260 direct passages versus 178/260 for reranker ordering. Subsequent QuickSearch changes move the two-per-work cap after full-pool reranking and remove position blending; the separate [selection-order report](2026-10-17-evidence-selection-order.md) records frozen-pool comparisons and a new actual smoke. User-facing QuickSearch relevance is not established by LocalRetrieval results.

Full-text completeness is a separate factor. The PMC5921728 PDF-text body was absent from the stored h08 paper. A separate clone now contains its 13 extracted evidence objects and 13 views, versus the previous eight objects and three views. All rows belonging to other works, all library memberships and all quality-cache rows match exactly. Its separate ES generation contains 91,752 views and 91,766 vectors and passed full projection verification. In a same-code/question/plan/settings h08 comparison, direct evidence rose from 0/10 to 2/10. The two qualifying passages distinguish the neutron-treatment effect using controls; EP itself remains toxic. All 17 union passages have labels, including seven newly blind-reviewed passages. This is a targeted one-paper repair result, not a rerun of the sixteen-question aggregate.

The repaired h08 top ten contain four papers versus nine in its control, while direct-evidence sources increase from zero to one. Thus the apparent reduction in total source diversity accompanies recovery of genuine evidence. Its seven passages from the repaired paper are still one experimental source, not seven independent confirmations.

An actual `executeQuery(..., listOnly=true)` q24 smoke on another clone completed with 25 contexts from 15 papers and 67 reranker inputs. All eleven integrity assertions passed, including exact evidence identities, library membership, persistence and unchanged corpus/projection identities. A separate real embedding-configuration conflict run also passed eleven checks: `ConflictError`, persisted error and zero delivered contexts. The positive run took 8.966 seconds once; it is not a latency distribution or relevance benchmark. These captures precede the final supplementary-media filter refinement and any later selection-tail changes.

An independent question-only criteria audit proposes corrections to eight overly permissive criteria. The existing table retains frozen v1 criteria for comparability. A v2 evaluation must relabel both baseline and new results under the same revised criteria; it must not silently reuse grades for changed criteria. Several OR criteria currently permit evidence for only one part of a compound question.

## Reproducibility and continuing work

Artifacts are under `../es-experiment/quality-round/`: `reembedded/` holds completed rebuild, projection, source-equality and self-identity proofs; `fixed-dev-comparison/` (820 labels), `fixed-holdout-comparison/` (486), `fixed-dev-planned-comparison/` (565) and `fixed-holdout-planned-comparison/` (343) contain exact-text pools, hashes, complete qrels and scores. Cached plans were question-only. Exact-text label reuse checks question, criterion, object identity and full content.

The runs overlapped network/model work and used one measured repetition. Their stage timings describe these captures and are not a controlled latency benchmark. There is no demonstrated ES speed advantage from this quality round alone.

The structural filter, h08 repair comparison, configuration-conflict checks and full-pool selection-order change are now validated in separate reports. The post-tail actual smoke passed 13/13 integrity checks with 242 reranker candidates, 29 contexts and 17 works; this is not a relevance score. An isolated index experiment is next: eligibility before top-k, followed by body-only lexical retrieval. Its A/B/C design preserves the same vectors, original aliases and frozen criteria.

Remaining work: measure the index experiment and actual QuickSearch relevance, then address context fragmentation and criterion issues with separately versioned comparisons. An improvement target is not evidence of attainability in the current corpus, and no score has been rounded or redefined to claim success.
