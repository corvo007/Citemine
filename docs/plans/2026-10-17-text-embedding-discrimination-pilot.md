# Bounded text-embedding discrimination pilot

## Why and scope

After the shared structural repairs, many failures remain semantic. Compare the
current Qwen3-VL embedding with Qwen3 text embedding on a fully judged existing
pool before paying for another corpus rebuild. This is a model-discrimination
screen, not full-corpus recall or a proposed replacement of dedicated reranking.

The [VL model card](https://huggingface.co/Qwen/Qwen3-VL-Embedding-8B) permits the
same default instruction for queries and documents. The
[SiliconFlow API](https://docs.siliconflow.cn/docs/api/embeddings-post) does not
document query instructions for that hosted model. The existing unused `_mode`
is therefore not established as a bug. See the earlier query-format audit.
The [text model card](https://huggingface.co/Qwen/Qwen3-Embedding-8B) documents a
query prefix; test it only with that model. No unsupported VL fields are added.

## Frozen protocol before requests

Use all 42 questions and 1,261 exact query/body pairs from
`quality-round/evidence-sufficiency-v1/inputs.json`, with exact-body v2 grades
from `source-parent-corpus-v1/exact-label-map.json`. All labels exist. These are
reused development questions with provisional AI grades. There are 1,064 unique
bodies (1,586,271 Unicode characters). Use unchanged bodies as document inputs
for both models, without titles or generated summaries; no new judgments.

Arms: VL with plain query; text with plain query; text with the model-card task
prefix `Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery:`.
Dimensions 4,096, batches at most eight, sequential bounded requests, unchanged
endpoint and credentials. Validate assignment/count/dimensions; persist input
hashes, request usage, timing, model identity and vectors outside the repo.
Repeat the first eight documents and first eight queries for each model. Reject
interpretation if minimum repeated-vector cosine is below 0.995. Compare within
each question's original pool using cosine; never infer all other corpus bodies
are irrelevant. Report raw/cap-two P@10, direct work IDs, query coverage, grade
distribution and selected direct additions/losses. Empty slots count against ten.

Expand only if an alternative gains at least 21 direct capped slots (five points
over 420), with no reduction in direct work count or hard-set direct slots.
This gate merely justifies a broader recall experiment; it cannot justify an
application default change. Record failure or neutrality without tuning prompts.
Use no generative calls, new rerank calls, app configuration or index mutations.
The 16 unused challenge questions and original corpus remain preserved.

## Initial provider checkpoint

Protocol was frozen before requests. Both models accepted initial normal batches
and passed the sampled repeatability controls. Stopped after 32/288 successful
batches following a timeout and, after one checkpoint resume, an HTML response.
Observed input usage is 76,499 tokens; usage for two failed requests is unknown.
No aggregate quality result or model switch is justified. All cache entries and
the hash-bound input survive. See the [checkpoint report](../reports/2026-10-17-text-embedding-pilot-checkpoint.md).
Continue source/candidate coverage analysis without further immediate API retries.
The 80% relevance-and-diversity objective remains unmet.

## Bounded resumption after candidate-coverage diagnosis

The intervening neighbor expansion completed and failed its capped
precision/diversity criterion. Read-only reconciliation finds 101 exact known
direct eligible text identities outside the current baseline pools, alongside
421 known direct eligible text identities inside them. These are judged-pool
counts, not corpus recall. Both coverage and discrimination therefore remain
relevant; the existing small embedding comparison is still informative.

Resume the same hash-bound 288-batch protocol once, reusing all 32 successful
batches after local cache validation. Preserve both prior failure records and
their unknown usage. Stop at the first new provider error rather than retrying
automatically. No prompt, label, query, dimension, gate or application setting
changes. After completion, validate model repeatability across the resumed run
before interpreting aggregate results. No whole-corpus rebuild is authorized by
this resumption alone; the original prospective expansion gate still applies.

## Follow-up recall screen frozen before scoring

All 288 batches and five fresh eight-item controls completed successfully.
The task-prefixed text arm passes the original capped-slot/work/hard-subset gate;
same-work exact-body deduplication does not change that capped result. A supported
question is lost, so a default switch remains unwarranted.

Before any full-corpus rebuild, reuse only these cached vectors in a bounded
retrieval screen. Every query searches the union of all original candidate
work/body identities, adding cross-question distractors. Use cosine, deterministic
work/body tie breaks and top 20/50/100. Measure retention of original frozen
known-direct identities and their works; unjudged other-question results stay
unknown. Compare each arm plus a fixed 50-VL + 50-text-instruct union against
VL top100 at at most 100 candidates. Report loss/gain and question coverage,
including the hard subset. This is known-pool recall, not corpus recall or
precision. No new API calls, labels, instruction tuning or challenge questions.

## Completed result and next gate

The task-prefixed text model passes the predeclared discrimination gate (+25
capped direct slots, +11 direct query/work pairs, +5 hard-subset direct slots).
Five exact-body duplicate identities do not change that capped result. Fresh
repeatability minimum cosine is 0.999634. In the pooled screen, top100 known
direct retention is 436/464 for text/task-prefix versus 215/464 for VL, with
180 versus 117 direct query/work pairs. These are reused-pool results only.

Advance to the [isolated full-corpus comparison](2026-10-17-text-embedding-full-corpus.md).
The [result report](../reports/2026-10-17-text-embedding-discrimination.md)
records source losses, h03 selection failure, usage, limits and reproducibility.
The complete protocol has 803,066 reported input tokens, plus 6,828 for fresh
controls; two earlier failed requests retain unknown usage. No defaults changed.
