# Query planning fidelity diagnostic

## Finding and scope

Query planning can change a scientific question before retrieval. In an 18-question regression capture, the existing planner expanded BPA as bisphenol A, substituted boronophenylalanine for BSH in a rewrite, and inserted glucose-conjugation/transporter assumptions into a question asking which process causes boron retention. The fixture-only ES experiment does not exercise this production planner stage.

The previous language instruction also selected any non-English corpus language, even when the input had a different native language. With 1,724 English works and one German work, 17 of 18 original plans generated German supplemental routes. Only five input questions were Chinese; the remainder were English.

## Change

The prompt now requires question-preserving rewrites, explicit comparators/outcomes, conservative abbreviation handling, and open mechanism questions. Non-English input keeps its own native language. English input may add the dominant identified corpus language when that language is non-English. A minority corpus language does not automatically become the supplemental retrieval language. Existing fields remain compatible; their type comments now describe their supplemental-language role.

This is prompt guidance, not a semantic correctness guarantee. The original user question remains available to the existing ANN and reranking stages. No domain-specific expansion dictionary or benchmark answer was inserted.

## Observations

All captures use the same 18 reused questions, actual corpus language counts, and isolated database copies. They contain no criteria, judgments, or known source identifiers in the planner request.

| Variant | Observation |
| --- | --- |
| Existing prompt and configured planner | 17 German supplemental plans; observed BPA/BSH and mechanism drift |
| First revised prompt (v2), same planner | No German routes; one Chinese question omitted native fields; BPA/BSH drift remained |
| Stronger generic prompt (v3), same planner | Five Chinese inputs retained Chinese routes; one English question still generated German routes; BPA/BSH drift remained |
| v3, configured SiliconFlow V3.2, five known defect probes | Observed wrong BPA/BSH expansion, glucose transporter/conjugation assumptions, and German-language drift absent in these five captures |

The five-probe alternative median was 14,386 ms (range 10,967–43,232 ms), versus 2,749 ms for the same five questions with the default planner and v3 prompt. These sequential development samples are not a controlled latency benchmark. Provider/model/temperature change together. The alternative consumed 9,794 observed input tokens and 1,301 output tokens across five successful calls. Streaming usage callbacks are cumulative: the final event per call is counted, not their sum.

Some correct common abbreviation expansions still violate the strict wording; some keyphrases omit comparisons. Five successful defect probes cannot establish general semantic fidelity. All 18 alternative plans are now captured. Their median latency is 15,623 ms (range 9,826–71,352 ms), versus 2,046 ms for v3 with the default planner. The alternative uses 35,225 observed input tokens and 4,494 output tokens, counting the final cumulative usage event per call. Production role settings are unchanged.

## Retrieval implications and next validation

Replacing the fixture lexical phrase with the original planner's English/native phrases recovers previously absent result sections for the Chinese dose-rate question. However, across these 18 questions, coverage of 127 already judged direct passages falls to 107. This is retention within a baseline-selected pool, not corpus recall; newly recalled passages have not yet been judged. More routes also increase the candidate budget. The finding supports preserving original-query routes and measuring final ranks, not counting candidate growth as quality improvement.

Artifacts live under `../es-experiment/quality-round/`: `planner-recall-pilot`, `planner-faithfulness-v2`, `planner-faithfulness-v3`, `planner-faithfulness-model-probe`, and `planner-sf-v3-full`. Each stores questions, prompt text, source/config fingerprints, first successful outputs, and usage. `planner-lexical-rerank-v1` compares baseline/original-planner/v3-planner candidates using the same exact-body reranker cache and unchanged post-rerank cap. This stage comparison omits ANN rewrites and the Quick entity route; it is not an end-to-end claim.

## Completed exact-passage reranking comparison

Both reranking captures completed on the same 18 questions: sixteen hard questions and two broad cross-language questions. The fixed-phrase baseline reproduces its prior top-ten IDs and scores exactly. Each arm preserves the original-question ANN results, uses the same ES index, scores the union with the same body-only reranker, and applies the existing two-per-work cap. Planner arms have larger, variable lexical-route budgets; this is not an equal-budget or actual QuickSearch comparison.

| Lexical-query condition | Direct / 180 | Direct P@10 | Direct P@5 | Mean direct works/query |
| --- | ---: | ---: | ---: | ---: |
| Fixed-phrase baseline | 50 | 27.78% | 45.56% | 2.000 |
| Original planner | 49 | 27.22% | 44.44% | 2.000 |
| v3 prompt, default planner | 48 | 26.67% | 43.33% | 1.889 |
| v3 prompt, SF V3.2 | 47 | 26.11% | 40.00% | 1.889 |

All arms fill 180 slots. Relative to baseline, the alternative's paired P@10 change is −1.67 percentage points, with an exploratory question-bootstrap 95% interval of −4.44 to +1.11 points. These repeatedly used questions and provisional AI labels do not establish generalization or a statistically supported quality gain. The 18-question mix differs from the full 42-question series.

The default-planner comparison pools 336 exact question/passage pairs: 190 exact reused judgments and 146 new judgments. The alternative comparison pools 325 pairs: 304 exact reused judgments and 21 new judgments. New passages were read in full with conditions/ranks hidden; prior topic/source exposure is disclosed. Canonical question criteria are unchanged. Root-reviewed AI labels remain provisional, not independent human gold.

The alternative reduces zero-grade passages from 49 to 42 while increasing indirect/background passages from 81 to 91. Better topical targeting does not supply the requested experimental comparison. Observed failures include author affiliations, bibliography/header fragments, ambiguous acronyms, and passages from the correct paper that lack the requested condition. For h13, the recovered result paragraph ranks below the paper's abstract and a broader interpretation paragraph; the per-work cap then excludes it. Candidate recovery and final evidence selection are separate defects.

Completed artifacts: `planner-lexical-rerank-v1` and `planner-lexical-rerank-sf-v1`, including exact pools, qrels, summaries, configuration/source identities, and reranker-cache identities. Alternative pool SHA-256: `7ae180764dfd13d4e1dce5d8605f791c9aab0656c0553e57e5769a5de7d00a78`.

Decision: retain the semantic-fidelity prompt repair as a correctness improvement under evaluation; do not describe it as a demonstrated retrieval improvement, and do not switch the production planner model based on this experiment. The separate evidence-sufficiency run is still in progress. The 80% relevance objective remains unmet.
