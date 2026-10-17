# Complete candidate label audit before checker scoring

The frozen evidence-checker pool contains 1,261 exact question/passage pairs across 26 development and 16 hard regression questions. All pairs now have provisional AI labels under the stricter v2 criteria. The checker is not its own evaluator. These reused questions and AI labels do not establish external accuracy or a corpus-wide recall estimate.

## Exact reuse and independent assessment

An audit of 21 previous pool/qrels directories verified every qrels-to-pool SHA-256 binding. Reuse additionally required identical query ID, question text, criterion, object ID and displayed passage text. There were 861 pairs with consistent existing grades, 398 unseen pairs and two pairs with historical grade conflicts. All 400 non-unanimous or unseen pairs were assigned for fresh assessment with ranks and checker decisions hidden: root 133, backend reviewer 133, independent reviewer 134. Each returned exactly its assigned IDs once, with a passage-specific rationale.

The two historical conflicts were q05's general macrophage-versus-tumor uptake introduction and q16's PET/LAT1 correlation abstract. Both had old grades of 1 and 2. Two fresh assessors independently assigned grade 1 to both: the first gives a rationale and study aim without a B4C uptake result; the second establishes PET/LAT1 and response associations without directly establishing PET/boron microdistribution correspondence. The root assessor had seen the q05 historical conflict before reassessment; the second QA assessor saw neither old grades nor the root result. Preserve this disclosure and the original conflicting labels. The new audit must not overwrite older reported scores.

The complete labels comprise 465 direct passages (grade 2), 610 background/indirect passages (grade 1) and 186 without substantive target evidence (grade 0). Labels were completed independently of checker decisions. Root inspection of the initial live response occurred after its own assigned decisions were saved; neither other assessor inspected checker outputs.

## Capacity within this candidate pool

For each question, a hypothetical perfect selector chooses up to ten grade-2 passages, subject to at most two per work ID. This uses all 1,261 graded candidates, including rejects that the checker might later produce. It describes candidate availability under these labels, not algorithm performance, the whole corpus, or the published literature.

| Set | Available direct pairs | Maximum direct slots with cap 2 | Maximum P@10 with cap 2 | Maximum P@10 without cap |
| --- | ---: | ---: | ---: | ---: |
| Development, 26 questions | 368 | 179 / 260 | 68.85% | 81.15% |
| Hard, 16 questions | 97 | 38 / 160 | 23.75% | 51.88% |
| Combined, 42 questions | 465 | 217 / 420 | 51.67% | 70.00% |

Consequently, a checker that only selects from this frozen pool cannot reach 80% fixed-slot P@10 while preserving cap 2. Evidence recovery, better candidate retrieval, or additional sources are necessary for that particular target. A high precision among fewer returned results must be accompanied by fixed-slot coverage and relevant-evidence retention.

Narrow questions can also make a universal ten-result target inappropriate. For example, the h12 glucose-trapping candidate pool contains two direct passages from one work. That observation does not establish that only one relevant paper exists. q02 currently has no direct candidates; this is neither proof that its research question has no answer nor evidence that all relevant literature was searched. The explicit h14 multiomic definition is narrower than some papers' terminology, so its zero-direct result is definition-sensitive. Keep the existing fixed-slot metric for comparability, and review task-appropriate production criteria separately before declaring success.

## Audit artifacts

Artifacts are outside the checkout under `../es-experiment/quality-round/evidence-sufficiency-v1-candidate-audit/`. The directory name reflects when the candidate audit began; the v2 checker has byte-identical request inputs and uses the same candidate pool.

- `blind-pool.json`: SHA-256 `76e1fbe2df7f619b1b1ad97e6e52fdbda227c71afeab90922c0c735955697630`.
- `qrels.json`: SHA-256 `ecbb1b97a9b4bc68dd8f04eaa9636a7e01d533605451f386e0035a1048c48c23`.
- `audit_reuse.py`, `reuse-provenance.json`, `historical-conflicts.json`, and `reuse-audit-summary.json` bind historical sources and explain reuse decisions.
- Three rank-hidden assigned pools, three label files, and `backend-qa-labels.json` preserve the fresh assessments.
- `merge_labels.py` and `label-freeze.json` validate complete coverage and calculate the per-question candidate-capacity bounds.

The synthetic ten-item partitions in this audit's `ablations.json` exist only to enumerate the candidate pool through the existing tool. They are not retrieval systems and must never be reported as benchmark arms. Source-record diversity also does not establish independent studies, laboratories, or populations.

Next: finish the unchanged checker capture, score baseline and selected results with these same labels, separately account for semantic rejection and failed quotation validation, and report precision together with coverage, source diversity, observed latency and token usage.
