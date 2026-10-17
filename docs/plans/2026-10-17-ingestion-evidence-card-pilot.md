# Query-independent evidence-card feasibility pilot

## Reason for this experiment

Some complete answer-bearing methods/results already enter the candidate pool,
yet broad background scores higher. Large context expansion and a generic
reranker instruction have not improved relevance and diversity jointly. Test a
different representation: extract the scientific relationships once at ingestion,
then reuse those source-bound records across queries. Keep the original passage
as the displayed/cited evidence. No generative per-query checker is enabled.

This is informed by [Dense X Retrieval](https://arxiv.org/html/2312.06648v2)
(self-contained propositions and source-passage mapping),
[contextual retrieval](https://www.anthropic.com/engineering/contextual-retrieval)
(precomputed context before indexing), and
[clinical evidence extraction](https://arxiv.org/abs/2010.03550)
(interventions, outcomes and their relationships). Those systems' benchmarks
do not establish this application's precision. The older local chunking survey
rejected per-chunk generation on cost grounds; this bounded test measures the
cost/benefit before reconsidering that decision. No full-corpus run is authorized
by a successful structural check alone.

## Frozen pilot, before calls

Use all selected background bodies in the existing condition-coverage audit that
have an unselected known-direct body in the same work. Pair each with the
highest-scored unselected direct body in that work/question, then deduplicate
source bodies. This deliberately difficult, selected development sample tests a
failure mechanism; it cannot estimate overall P@10 or generalization.

Send only each complete body and its stored title to the existing summarizer
model. No query, criterion, rank, grade, desired answer or other candidate enters
the extraction request. Generate at most four compact self-contained statements,
distinguishing observed result, method, hypothesis and background. Require exact
support quotes from the supplied body/title and preserve null/negative results,
comparators, units and uncertainty. Verify offsets/hashes and manually inspect
every statement before scoring; quote identity alone does not prove entailment.

Bound extraction to one request per unique body, no automatic retries; persist
raw text and usage immediately. Failed/unsupported records retain ordinary body
scoring. Freeze the prompt/input/config/script identities. Use a disposable DB
clone for configuration and leave source data, vectors and defaults untouched.

Compare fresh original-body scoring with card-plus-original-body scoring using
the same dedicated Qwen reranker, questions and 8,000-unit limit. The card is
only an alternative scoring representation; full original bodies and their
frozen relevance labels remain the evaluation unit. Include repeated baseline
scores to check variation. No output truncation or top-ten quality claim is
allowed from this small contrast sample. Record direct/background pair ordering,
score margins, extraction errors, token cost and how many queries improve/worsen.

Advance only if grounded extraction is feasible and pairwise discrimination
improves across multiple questions without a compensating regression. Otherwise
reject this prompt/representation. Any broader follow-up must include ordinary
and hard negatives, quantify selected direct-work diversity and be separately
frozen before spending. The original 80% objective and all 42-question criteria
stay unchanged; the 16 reserved fresh questions remain untouched.

## Pre-scoring grounding review and second representation

Extraction completed: 23 bodies, 83 statements, 15,742 input and 9,072 output
tokens. The configured `deepseek-chat` endpoint reports `deepseek-flash` in all
responses; record both rather than assuming an immutable underlying model.
All 23 records pass exact quote/offset/schema checks. Manual full-body review
accepts 17 cards and conservatively falls back on six: unverified superscript
reconstruction, an unstated comparator, transferring a generic neutron energy
to an experiment, a dose/reaction terminology error, or a strengthened modal.
Some valid cards omit useful relationships. This already limits automated use.

Before any reranker call, add one separately identified extractive arm using
only unique, exact body support spans in source order, followed by the complete
original body. Include no generated statement text or inferred role. All quote
boundaries and body identities must pass; headings distinguish selected excerpts
from the full original. This reuses the completed query-independent selection,
adds no extraction request and tests whether semantic rewriting is necessary.

The scoring run is now bounded to four representations/repetitions for each
unique question/body pair: fresh body baseline, accepted-card-plus-body (six
unchanged-body fallbacks), exact-excerpts-plus-body, and repeated body baseline.
Rotate the first three arm orders by sorted question index and repeat baseline
last. Do not score unsupported free-form cards or change extraction after seeing
ranking results. Report all 13 contrasts/10 questions, including fallbacks.

## Completed pilot and decision

All 40 scoring requests completed: 92 scores and 46,283 input tokens. The fresh
body and repeated-body arms both retain all 13 wrong orderings. Accepted cards
correct two; exact excerpts correct four across three questions. Mean margin
worsens for cards. Exact excerpts add 45.40% reranker input on these bodies.

Reject automatic free-form card expansion. The selected failure-only sample
cannot establish excerpt safety, top-ten precision or source diversity. The
next bounded step is the separately frozen
[regression control](2026-10-17-excerpt-regression-control.md); no corpus-wide
generation is planned. See the [full results](../reports/2026-10-17-ingestion-evidence-card-pilot.md).
