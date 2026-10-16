# Retrieval quality diagnosis and repair

Status: active investigation. The target of direct-evidence Precision@10 above
80%, with meaningful source diversity, has not yet been achieved.

## Confirmed root cause: vectors assigned to the wrong text

The configured SiliconFlow `Qwen/Qwen3-VL-Embedding-8B` endpoint returned
24 embeddings with response indices `0..7, 0..7, 0..7`. The client sorted that
array globally by `index`, then paired it with the original input array. This
interleaved different server batches and silently attached vectors to other
passages. The response length and vector dimensions remained correct.

Controls reproduced the fault at 16 and 24 inputs; eight inputs returned unique
indices. Single requests, four-input requests and reversed four-input requests
agreed. The repaired provider limits requests for this provider/model to eight
inputs and requires a bijection between response indices and input positions,
finite coordinates and the configured dimensions. It rejects malformed output
instead of guessing the order. Two repaired encodings of the 24 passages had
minimum per-passage cosine similarity 0.999032.

This fault is present in the stored corpus, rather than being only a new audit
artifact: 21 of 24 correctly encoded sample passages found a vector with cosine
above 0.99 assigned to a different passage. All 24 top hits had different view
IDs and different text; only three samples retrieved their own view within ten
hits. The sample combines diagnostic failures and seeded random passages, so
21/24 is not an unbiased estimate of the entire corpus's corruption rate.

The first 24-passage audit itself used the faulty batch-sorting client. Its
0/24 self-hit result and mean cosine 0.342 are superseded by the corrected
assignment audit. They must not be presented as independent evidence of a
provider/model-space change. The reproduced index fault explains the observed
misassignment without needing that historical hypothesis.

Raw controls and vector comparisons are preserved outside Git under
`work/es-experiment/quality-round/embedding-provider-controls-fixed.json` and
`embedding-assignment-audit.json`. The API documentation describes array inputs;
the repeated-index behavior is a measured endpoint defect, not a documented
contract: <https://docs.siliconflow.cn/docs/api/embeddings-post>.

## Repair boundary

The original data, frozen snapshot, index and measurements remain preserved.
A new snapshot is being rebuilt from the original retrieval text, using the
corrected provider. Completed embedding provenance records provider, endpoint,
model, dimensions, input protocol, text splitting and visual coverage policy.
An unknown old vector table requires reindexing; current configuration is never
retroactively assigned as the provenance of old vectors. Incompatible vector
queries degrade visibly to keyword retrieval. Failed rebuilds cannot replace
the active index. Credentials and throughput settings are not representation
identity fields.

## What the original 32.69% measures

The original 26 topical questions returned 260 positions: 85 directly relevant
passages, 58 contextual passages and 117 irrelevant/non-evidence passages.
32.69% is strict direct-evidence P@10 after low-level retrieval and fusion. It
does not measure answer accuracy or the full planner/answer pipeline. Its
complement is not the statistical false-positive rate, which would require a
denominator of all irrelevant corpus items.

The 175 non-direct positions include 45 wrong-entity/modality results, 42 useful
background passages, 34 correct-topic/wrong-relationship passages, 24 title-only
items, 13 fragmented/context-deficient items, 11 reference-only items, five
other failures and one ambiguous assessment. These are observable failure
categories, not additive estimates of component-level causal effects.

An audit found five positions where the original evaluator used a different
view of the same object; all five were grade 0. That evaluation flaw does not
explain the 85/260 numerator. Exact returned-text identity is required in the
new pools. Pooled recall is conditional on judged candidates, not corpus recall.

## Development ablations before repairing the vectors

All rows below use the same 26 questions and ten positions per question.

| Intervention | Direct hits / 260 | P@10 |
|---|---:|---:|
| Original hybrid fusion | 85 | 32.69% |
| Keyword only | 136 | 52.31% |
| Vector only, corrupted assignments | 12 | 4.62% |
| Standard RRF without the existing extra bonus | 86 | 33.08% |
| Evidence-quality filtering alone | 91 | 35.00% |
| Existing reranker, all pooled candidates | 160 | 61.54% |
| Evidence quality plus reranking | 164 | 63.08% |

These results motivated the embedding investigation. They do not establish
that 63.08% generalizes: on 16 independently authored questions, the same
quality-plus-reranking policy improved 44/160 (27.50%) to 61/160 (38.13%).
The paired difference was +10.63 percentage points, with a 95% query-bootstrap
interval of +1.25 to +21.25 points. At the default 50-per-route budget, the
matched comparison was 43/160 to 59/160 (+10.00 points; interval +1.25 to +20.63).
All relevance labels are provisional AI assessments, not human gold labels.

## Passage bodies and source diversity

The subsequent body-first reranking arm scores the authoritative stored passage
body, while retaining the exact returned text and citation IDs. Repeated paper
titles no longer substitute for passage-level relevance. On the development set,
this arm produced 172/260 direct hits (66.15%), using 485 fully judged pooled
pairs, including 44 newly blind-assessed pairs. Relative to the original baseline,
the paired P@10 difference is +33.46 points (95% interval +25.00 to +41.93).

Mean directly relevant papers per question increased from 1.81 to 3.50. Mean
papers across all ten positions decreased from 6.15 to 5.77, and maximum
per-paper share increased from 39.23% to 41.54%. These distinct measures prevent
irrelevant variety from being mistaken for useful source diversity. This arm
still uses the old corrupted vector corpus and is not the final 80% result.

Applying the final reference filter to the saved body-first scores produced
175/260 (67.31%; 67 background, 18 irrelevant). All 472 pooled pairs in this
comparison were judged, including eight additional blind assessments. Relevant
paper diversity stayed at 3.50 papers/question; all-result diversity was 5.73.
This is a filtering ablation on saved scores, not a new full pipeline run.
The independent code review subsequently repaired two filter edge cases:
mixed reference-plus-body passages and unnumbered bullet reference lists.

Body-first scoring took a median 6.39 seconds for the pooled candidates on these
26 questions. A planner-expanded keyword run reached 19/26 questions before
the provider returned 402 again; its median retrieval/filter/rerank time was
10.91 seconds, excluding cached planning. That incomplete run is not reported
as a full-set relevance estimate.

## Full-text coverage

The coverage audit found an independently important extraction failure:
PMC5921728 was stored with only author/abstract/reference material, while its
public EuropePMC XML contains a 24,744-character body in a
`preformat-type="pmc-pdf-text"` node. A production-path parser repair is being
validated against this XML and a conventional section-based JATS article.
Another missed question has direct dose-rate evidence already in the stored
PMC7290789 body; that case is a retrieval/context failure, not absent source text.

The same-text vector repair and any full-text corpus repair use separate
snapshots and index generations so their contributions remain distinguishable.

## Current recovery state

After the user's recharge, a small request succeeded and rebuilding resumed.
At 00:52 JST on 17 October, both paid model endpoints again returned 402 for
insufficient balance. The checkpoint records 50,000/91,742 scanned views and
3,000 pending retry IDs; the shadow table contains 48,007 vector rows. Scanned
views and saved vector rows are different units because failures and multipart
inputs exist. The active original vector table and original ES alias were not
replaced. Original-source verification checked 530 files with no differences.

An offline partial check found 11 of the 24 previously encoded control views
already present in the shadow table. All 11 retrieved their own ID at rank one
under exact cosine search across the saved shadow vectors. Similarity to the
cached correctly assigned vector ranged from 0.98425 upward. This verifies
those assignments only; it is neither full-corpus certification nor a relevance
measurement. No model API was called for this check.

Full vector completion, new ES publication, same-text comparisons, separate
corpus-repair comparisons, and live QuickSearch validation remain outstanding.
The target remains unmet. The user recharged again; a one-vector request
succeeded and rebuilding resumed from the saved checkpoint at 01:05 JST.
