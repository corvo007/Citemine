# Metrics for selective evidence output

`scripts/es-quality-pool.ts` now reports returned count, missing slots, returned micro precision, slot coverage, nonempty questions, and query coverage alongside the unchanged fixed-denominator P@10. Per-query returned precision is null for an empty result; an entirely empty system also has null returned micro precision. Missing results still count as zero in P@10. The scorer rejects duplicate evidence objects in an evaluated ranking.

For direct count D, returned count N, and Q questions:

- Fixed P@10 = D / (10Q).
- Returned micro precision = D / N, or null when N = 0.
- Slot coverage = N / (10Q).
- Query coverage = questions with at least one returned passage / Q.

For N > 0, fixed P@10 equals returned micro precision multiplied by slot coverage. Report them together. A high returned precision with low coverage is not equivalent to high fixed P@10 or high corpus recall. Source diversity remains a separate metric.

Validation used an isolated derivative of the 26-question strict-v2 evidence experiment, keeping source passages and existing labels. A constructed partial-output case returned 26 passages across 13 questions, including 19 direct passages. The scorer correctly produced 73.08% returned precision, 10% slot coverage, 50% query coverage, and 7.31% P@10. These are metric contract values, not a proposed retrieval method or quality result. An all-empty case produced null returned precision and zero P@10/coverage; a repeated-object case failed explicitly. Original captures and summaries were not overwritten.

Reproducible artifacts: `../es-experiment/quality-round/selective-metrics-contract/{partial,all-empty,duplicate}`. Each case has its input ranking, hash-bound pool/labels, and score output or expected duplicate-rejection result. TypeScript and explicit script ESLint checks accompany this change.
