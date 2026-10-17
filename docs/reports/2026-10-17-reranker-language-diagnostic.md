# Reranker query-language diagnostic

On the five Chinese questions in the reused 18-question diagnostic set, translating only the reranking question into English raises direct P@10 from 30% (15/50) to 34% (17/50). All improvement comes from the broad boron-microdistribution question q20, which changes from 6/10 to 8/10. The four focused experimental questions do not gain a directly useful result. This does not support a general translation-stage rollout.

Each arm uses identical candidates from SF-v3 lexical recall plus the frozen original-question ANN route, the same configured Qwen3 reranker, exact stored bodies, and the two-per-work cap. The original-query arm reproduces all five previous top-ten lists and scores exactly. No English-query embedding or recall is performed. This isolates a reranking language perturbation within an adaptive development sample, not the actual QuickSearch route.

A single model call translated all five full user questions without criteria, passages, labels, or expected papers. Root checked target entities, uncertainty, conditions, comparators, and both subquestions before scoring. The raw reply contained an outer Markdown JSON fence; offline removal of that wrapper preserved all translation text. No paid retry was made. Usage and translation latency were not persisted before the parser failure and are reported as unknown, not zero. Raw output remains available.

The pooled 68 exact question/passage pairs have 55 exact reused labels and 13 newly read labels. Ranks and condition were hidden for new grading; prior source/topic familiarity is disclosed. All labels remain provisional AI judgments under the unchanged canonical criteria.

| Measure | Original Chinese | Faithful English |
| --- | ---: | ---: |
| Direct / returned passages | 15/50 | 17/50 |
| Direct P@10 | 30% | 34% |
| Direct P@5 | 48% | 48% |
| Mean directly supporting works/query | 2.0 | 2.4 |
| Grade-0 passages | 11 | 14 |

The small paired-bootstrap P@10 interval is 0 to +12 percentage points; it is exploratory and based on only five reused questions. Total grade-0 results increase despite the two extra direct passages. The fixed-total-dose melanoma question still returns no passage satisfying its frozen direct-evidence criterion in its first ten results. Translation alone does not fix experimental-condition sensitivity.

Artifacts: `../es-experiment/quality-round/rerank-language-probe-v1/`. `capture-original.json` preserves the initial completed capture; `ablations.json` adds only the scoring tool's required metadata fields, with identical query arrays. Production translation/model settings remain unchanged. Next: finish the source-verified evidence-sufficiency comparison and the actual QuickSearch regression.
