# Text embedding comparison: incomplete provider checkpoint

The [frozen pilot](../plans/2026-10-17-text-embedding-discrimination-pilot.md)
has no aggregate relevance result. It completed 32 of 288 planned successful
batches before a second provider failure. All cached outputs are retained;
no application configuration, index or body label changed.

## Observed requests and integrity

| Requested model | Successful requests | Observed input tokens |
| --- | ---: | ---: |
| Qwen3-VL-Embedding-8B | 27 | 69,911 |
| Qwen3-Embedding-8B | 5 | 6,588 |
| Total | 32 | 76,499 |

All successful batches validate returned model, one-to-one response indices,
count and 4,096 dimensions. Initial repeated eight-document/eight-query controls
pass: minimum cosine 0.999741 for VL documents, 0.999877 for VL queries, effectively
1.0 for text documents, and 0.999926 for text queries. These sample controls
establish repeatability only; they do not establish retrieval quality.

The first run timed out after 60 seconds at `vl-documents-40`. One checkpoint
resume reused all successful batches and reached `vl-documents-192`, where the
response started with HTML instead of JSON. The original diagnostic client
parsed before recording HTTP status, so that status is unknown. It has now been
changed to preserve non-JSON/error response metadata before parsing. No further
paid resume was made. Both failed requests have unknown final token usage.
An earlier local path error happened before any request and incurred no API usage.

The 42-query, 1,261-pair input SHA-256 is
`edc76982b990617d3e417b58c0f05575a04947d4abc9f6adb1dddc9efe18d556`.
No aggregate evaluator was run on the incomplete data. This fixed judged pool
contains at most 217 direct capped slots, even with perfect selection; that
subset bound cannot determine full-corpus recall. It reinforces the need to
investigate missing candidate coverage rather than claim success by reordering.

Artifacts: `../es-experiment/source-parent-corpus-v1/text-embedding-pilot/`,
including the protocol-bound inputs, vector batches, request metadata,
`controls.json`, `timeout-checkpoint.json` and `stop-outcome.json`.

Next continue source/candidate coverage analysis without model calls. A future
resumption must retain these inputs and account for cached batches and the two
unknown-usage failures. The default model and generative checker remain unchanged;
the >80% relevance-and-diversity objective remains unmet.
