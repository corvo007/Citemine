# Within-paper neighbor expansion: no default adoption

The frozen expansion adds 6,291 candidate occurrences (+29.70%) to 21,179
baseline occurrences. It does not improve the selected direct-evidence count
or relevant work diversity with the two-passages-per-work limit. Keep the
shared production pipeline unchanged. The 80% relevance objective remains unmet.

## Protocol and evidence status

The [frozen plan](../plans/2026-10-17-within-paper-candidate-coverage.md) selects
50 RRF anchors, at most two per work, and inspects three stored object positions
in each direction, with 150 additions per question. Each original text body
retains its own identity; all baseline candidates remain available. Stored
object order is ingestion order, not verified physical PDF page numbering.

All 42 reused development questions were included. Seventeen newly selected
query/body pairs were judged against unchanged criteria with rank and score
hidden in the review export. All nominal top-ten selections now have labels.
Labels are provisional AI assessments, not independent human gold. The unused
16 challenge questions were not accessed. This is a frozen-score selection
counterfactual, not an actual-route quality or corpus-recall measurement.

## Observed selection results

| Selection | Baseline | With neighbors |
| --- | ---: | ---: |
| Uncapped direct passages / 420 | 223 (53.10%) | 226 (53.81%) |
| Uncapped direct query/work pairs | 116 | 115 |
| Capped direct passages / 420 | 175 (41.67%) | 175 (41.67%) |
| Capped direct query/work pairs | 129 | 129 |
| Questions with direct evidence, either mode | 37 / 42 | 37 / 42 |

Both arms return 420 results; the denominator remains 42 questions × 10 slots.
Work IDs are not verified independent studies. Capped results lose four known
direct bodies and gain four: q09 and q20 each lose one direct slot, while q15
and q26 each gain one. Three direct query/work pairs leave and three enter.
The unchanged totals therefore conceal real changes in evidence coverage.

For q09, an added SIMS abstract replaces a direct passage from the same paper
and another paper's direct methods passage leaves the top ten. For q20, direct
evidence on surface-bound carriers and heterogeneous cell responses is displaced;
the newly selected distribution discussion recovers only one direct slot.
These losses were inspected in the original bodies; labels were not relaxed.

The motivating q02 short-interval repeat-exposure passage remains absent because
its paper was outside the fixed expansion-anchor budget. The budget was not
retuned after seeing this result. Failure of this bounded rule does not imply
that the source lacks relevant evidence or that all within-paper search fails.

## Cost and score uncertainty

The unchanged Qwen3 reranker scored 6,139 unique new query/body pairs and
24 before/after sentinel pairs: 6,187 pairs over 244 requests, with 2,504,712
reported input tokens and zero unknown-usage requests. Scoring completed on
2026-10-17 at 06:07:09 UTC. No generative model was called. Four source bodies
exceeded the existing 8,000 UTF-16-unit scoring limit; full and submitted body
hashes were retained. Candidate growth is not a measured latency or billing ratio.

Sentinel scores differ from cached baseline scores by up to 0.012701, and
before/after repeats differ by up to 0.009627. This does not establish numerical
equivalence. Do not interpret the small uncapped difference as a reliable gain.
A post-hoc sensitivity shifts all new scores by ±0.012701, clamped to [0,1].
Capped direct counts are 174 for the negative shift and 173–175 for the positive
shift (two bodies unjudged). This is a sensitivity illustration, not a confidence
interval or an exhaustive noise model. Unjudged results are never assigned zero.

## Validation and decision

Assessment: share with caveats. Manifest/input/body hashes and complete scoring
coverage passed; an independent count from final selection rows reproduced all
table totals. The original database SHA-256 remains
`c7b4c62f6aefc0bb5ccc31d8d08bb393db8690b344eef57522909e8ad5813b79`.
The scoring process has exited. No runtime code or default was changed, so this
round requires no new backend MCP validation. It supplies no actual-route
latency, corpus recall, false-positive rate, or held-out quality estimate.

Reject default expansion: the required capped precision/diversity improvement
is absent and extra scoring is substantial. Continue upstream work by tracing
specific extraction or candidate-coverage defects before another paid expansion.
One newly selected h03 body is only a figure caption plus long download URLs;
inspect source parsing and existing shared normalization before proposing a
general repair. Preserve legitimate captions, original text and citation targets.
The q02 source-mapping gap is a separate candidate-recall investigation.

A read-only follow-up finds 152 eligible original text views across 22 work IDs
containing `Open in new tab` or `Download slide` (256,209 body characters).
All have online provenance; `caption-link-audit.json` preserves their exact bodies.
Two contrasting bodies were read in full: one is a substantive multi-panel
experimental caption followed by narrative, while h03 is a short caption with
long signed URLs. Removing whole matching bodies would discard useful content.
The current HTTP extractor returns Defuddle Markdown and `markdownToRegions`
retains inline links in text. This identifies a present handling path, not proof
of which historical provider produced each stored body. Source-link separation
needs both a meaningful-caption control and citation preservation before adoption.

## Reproduction artifacts

Local folder: `../es-experiment/source-parent-corpus-v1/neighbor-coverage/`.
`candidate-input.json` and `selection-input.json` preserve pools and baseline
scores; `score-input.json`, `score-manifest.json`, `scores.jsonl` and
`scoring-complete.json` preserve the complete dedicated-model run.
`judgments.jsonl` contains all 17 new body-specific decisions.
Run `python3 assess-selection.py` there to regenerate `selection-metrics.json`
and `selection-assessment.json`; `drift-sensitivity.json` records the separately
described score-shift sensitivity. Source inventory and object order are local
artifacts, not tracked corpus exports. Model credentials are not included here.
