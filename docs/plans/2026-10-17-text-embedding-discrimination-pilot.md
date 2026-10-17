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

## State and next step

Protocol was frozen before requests. Both models accepted initial normal batches
and passed the sampled repeatability controls. Stopped after 32/288 successful
batches following a timeout and, after one checkpoint resume, an HTML response.
Observed input usage is 76,499 tokens; usage for two failed requests is unknown.
No aggregate quality result or model switch is justified. All cache entries and
the hash-bound input survive. See the [checkpoint report](../reports/2026-10-17-text-embedding-pilot-checkpoint.md).
Continue source/candidate coverage analysis without further immediate API retries.
The 80% relevance-and-diversity objective remains unmet.
