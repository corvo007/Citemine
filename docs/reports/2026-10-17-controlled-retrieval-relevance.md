# Controlled retrieval experiments: eligibility and reranker instruction

The 80% direct-relevance objective remains unmet. Moving structural eligibility before ES top-K produces a small observed development gain and no hard-set gain. Matching the verified body instead of contextual content does not improve either set. A generic scientific-evidence instruction has a lower capped development relevance point estimate and fewer relevant source records. Keep the instruction and body-field changes out of application defaults.

## Comparable results under the original passage criteria

Every query has ten evaluation slots. Grade 2 means directly addressing the stated criterion; grade 1 is background or indirect evidence; grade 0 has no substantive target evidence. All labels are provisional AI judgments, not human gold. Newly exposed passages were assessed with backend/arm/rank hidden. Exact-text reuse requires the same question and criterion. The 26 development and 16 hard questions have been reused during engineering; neither is now an untouched external test.

In the index experiment, A/B/C use the same concrete index, query vectors, lexical phrases, source snapshot, runtime filters, best-view selection, and shared per-question union reranker scores. A uses contextual content without an eligibility prefilter; B adds eligibility before top-K; C adds verified-body lexical matching with original-content fallback. The table applies a final maximum of two passages per work ID.

| Set | Arm | Direct / slots | P@10 | Mean direct work IDs |
| --- | --- | ---: | ---: | ---: |
| Development | A | 155 / 260 | 59.62% | 4.38 |
| Development | B | 161 / 260 | 61.92% | 4.65 |
| Development | C | 153 / 260 | 58.85% | 4.42 |
| Hard | A | 35 / 160 | 21.88% | 1.44 |
| Hard | B | 35 / 160 | 21.88% | 1.44 |
| Hard | C | 35 / 160 | 21.88% | 1.44 |

B minus A development P@10 is +2.31 percentage points, with paired bootstrap 95% interval [0.00, 6.54]. The hard-set difference is zero. These findings support only a modest candidate-budget improvement in this corpus. The intervals resample the existing questions under their present labels; they do not include labeling uncertainty, repeated tuning, or dependence between related questions. They do not establish ES superiority over Lance/SQLite or an improvement in production Quick search, which has a different planner path.

The instruction experiment separately scores identical frozen candidate pools with fresh default and custom-instruction requests to Qwen/Qwen3-Reranker-8B. It sends no evaluation criteria or expected answers. Its baseline differs slightly from the index experiment because the captured candidate pool is different; compare arms within each experiment.

| Development instruction arm | Direct / slots | P@10 | Mean direct work IDs |
| --- | ---: | ---: | ---: |
| Default, cap 2 | 156 / 260 | 60.00% | 4.42 |
| Instruction, cap 2 | 150 / 260 | 57.69% | 4.12 |
| Default, uncapped | 178 / 260 | 68.46% | 3.73 |
| Instruction, uncapped | 181 / 260 | 69.62% | 3.42 |

The capped difference is -2.31 points, 95% interval [-6.15, 1.15]. Uncapped instruction returns more direct passages but concentrates them in fewer relevant work IDs. This does not meet the user's relevance-plus-diversity objective. The development result does not justify spending on a hard-set trial of this instruction or adopting it. Work IDs are source-record counts, not verified independent studies or research groups.

## Frozen stricter-criteria sensitivity analysis

Nine criteria were clarified before the new experimental outcomes were inspected: q07, q09, q12, q14, q15, q17, q19, q23, h14. Question texts and retrieval inputs did not change. Clarifications require the relationship actually requested: for example SIMS-specific boron evidence, BNCT-derived extracellular-vesicle mechanisms, and dye dissociation rather than any fluorescence artifact. h14 has an explicit multiomic measurement/linkage definition. q14 additionally requires the returned passage to establish the dose, sequence, uptake outcome, and low-dose conditioning basis. This last rule is a stricter passage-completeness requirement; it does not establish that a paper omitted those methods.

The 352 historical candidate/query pairs under changed criteria received fresh assessments. New changed-criterion passages were also reassessed; old grades were reused only for unchanged criteria. Some assessors had previously seen the same passages under v1; these are fresh criterion judgments, not an independent-rater reliability study. All v1 artifacts remain intact. Lower v2 scores below reflect revised criteria and fresh judgments on identical rankings, not a retrieval regression.

| Experiment / set | Arm | Direct / slots, v2 | P@10, v2 | Mean direct work IDs |
| --- | --- | ---: | ---: | ---: |
| Index / development | A | 143 / 260 | 55.00% | 4.15 |
| Index / development | B | 147 / 260 | 56.54% | 4.35 |
| Index / development | C | 139 / 260 | 53.46% | 4.12 |
| Index / hard | A, B, or C | 34 / 160 | 21.25% | 1.38 |
| Instruction / development | Default, cap 2 | 144 / 260 | 55.38% | 4.19 |
| Instruction / development | Instruction, cap 2 | 139 / 260 | 53.46% | 3.88 |

Under v2, B minus A remains small: +1.54 points on development, 95% interval [0.00, 4.62], and zero on hard. The capped instruction difference remains negative (-1.92 points). The decision is therefore unchanged by the stricter criteria.

## What the remaining errors indicate

1. Eligibility before recall increases mean prepared candidates (136.42 to 155.85 on development; 135.25 to 145.31 on hard), but mostly adds passages that do not satisfy the question's conditions. A larger structurally usable pool alone is insufficient.
2. The reranker often prefers topical background to an explicit intervention/comparison relationship. Adding one generic instruction does not solve this. Background must remain distinguishable from direct evidence; adding them together would inflate precision.
3. Diversity and evidence availability interact. An optimistic oracle over the previously judged v1 pools can select only 25.63% fixed-slot direct evidence on the hard set with cap 2, versus 58.75% uncapped. This is a limit of the already judged subset, not proof of a corpus-wide ceiling. It motivates better evidence coverage and honest insufficiency handling, rather than filling diverse slots with background.
4. h13 provides a concrete fragmentation case. A stored JATS section contains the common 13.86 Gy condition, 40/158-minute irradiation comparison, and modeled survival recovery across six paragraph/caption blocks. Returned children split those conditions. A source-bound 3,821-character parent can preserve the relationship, but this is a post-hoc proof, not a measured relevance gain. General expansion must retain source locators, avoid invented page numbers, and deduplicate shared parents.
5. Bibliography-only passages still occur in layouts outside the current filter. A separate audit is investigating these without changing the policy used for the completed captures.

Next experiments are separately frozen: preserve parent-section provenance during extraction; and check explicit passage support after reranking. The latter may reduce returned background, but any selective-precision gain must show returned count, query coverage, relevant-evidence retention, and fixed-denominator P@10. Returning fewer items cannot be presented as reaching the original fixed-slot 80% objective.

## Audit trail and operational limits

Artifacts live under `../es-experiment/quality-round/` beside this checkout. Each named result directory includes immutable `ablations.json`, rank-hidden `blind-pool.json`, hash-bound `qrels.json`, and `summary.json`:

- `evidence-v2-dev` and `evidence-v2-hard`: original criteria; 370 and 262 exact candidate/query pairs.
- `evidence-v2-dev-criteria-v2` and `evidence-v2-hard-criteria-v2`: identical rankings, revised criteria, complete labels.
- `instruction-experiment` and `instruction-experiment-criteria-v2`: 436 pairs under each criterion version.
- `criteria-v2-frozen/protocol.json`: SHA-256 `00268e4c92efa89ce55404dde7537826ee8f345513fa68361fbf52b1cb6189ef`.
- `criteria-v2-historical-labels`: complete 352-pair historical v2 pool and labels.
- `judged-pool-capacity-audit.json`: subset-only oracle calculation with source hashes.
- `source-parent-prototype-h13.json`: source/body hashes and exact matching member objects.

Index construction and source/vector identity are documented in [the index experiment plan](../plans/2026-10-17-index-evidence-eligibility-experiment.md). The new index has 91,742 views and 91,756 unchanged vector parts, and is write-blocked. Scope and known-item contracts passed. This supports projection integrity, not scientific relevance.

The instruction experiment made 278 successful requests, producing 8,034 fresh scores. All responses reported input-token usage, totaling 3,233,226 tokens. That number is observed usage, not a monetary estimate. The two experiments overlapped, so their elapsed times do not support a causal latency comparison. Earlier Quick traces with missing provider usage remain unknown; this measurement does not fill them in retrospectively.

`original-source-verification-after-evidence-v2.json` rechecked sizes and SHA-256 hashes of all 530 original source files with no differences. Experiments used dedicated snapshots and new aliases. Windows was not synchronized. No original labels, corpus files, or old index aliases were overwritten.

Pooled recall is limited to judged candidates. `1 - P@10` is the non-direct fraction of returned slots, not the classifier false-positive rate over all irrelevant corpus passages. Human adjudication and a new independently sampled test set remain necessary before making a general accuracy claim.
