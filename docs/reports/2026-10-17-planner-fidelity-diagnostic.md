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

Some correct common abbreviation expansions still violate the strict wording; some keyphrases omit comparisons. Five successful defect probes cannot establish general semantic fidelity. The remaining 13 questions are being captured with the alternative configuration; production role settings are unchanged.

## Retrieval implications and next validation

Replacing the fixture lexical phrase with the original planner's English/native phrases recovers previously absent result sections for the Chinese dose-rate question. However, across these 18 questions, coverage of 127 already judged direct passages falls to 107. This is retention within a baseline-selected pool, not corpus recall; newly recalled passages have not yet been judged. More routes also increase the candidate budget. The finding supports preserving original-query routes and measuring final ranks, not counting candidate growth as quality improvement.

Artifacts live under `../es-experiment/quality-round/`: `planner-recall-pilot`, `planner-faithfulness-v2`, `planner-faithfulness-v3`, `planner-faithfulness-model-probe`, and `planner-sf-v3-full`. Each stores questions, prompt text, source/config fingerprints, first successful outputs, and usage. `planner-lexical-rerank-v1` compares baseline/original-planner/v3-planner candidates using the same exact-body reranker cache and unchanged post-rerank cap. This stage comparison omits ANN rewrites and the Quick entity route; it is not an end-to-end claim.

The next decision requires complete post-rerank passage judgments, relevant-source counts, and false-abstention checks. The 80% relevance objective remains unmet.
