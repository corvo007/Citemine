# Text embedding query protocol and corpus preflight

## Change and evidence boundary

The tested query prefix is now applied by the shared OpenAI-compatible provider
only for SiliconFlow `Qwen/Qwen3-Embedding-8B` in query mode. Document bytes and
other provider/model combinations keep their existing treatment. The shared
embedding identity records `qwen3-text-retrieval-v1`; incompatible old text-model
indexes and query caches cannot silently pass as the new protocol. The default
model remains unchanged. This implements the
[isolated corpus comparison](../plans/2026-10-17-text-embedding-full-corpus.md),
not a completed quality improvement or a default-model recommendation.

## Verified preflight

- Original VL completed identity remains `8f28ecac11519160c9421fb0b15e880ec886682b1c45bd3568f6742bd77aa122`.
- Text identity is `378addc352804c216b96f3417331bd4c818459c427199f22771705d940cd62ef`.
- Fresh text batches of 32 and reversed 32 have bijective indices and minimum
  cosine 0.999927 / 0.999816 against the frozen eight-input document controls.
- Eight queries sent through the production provider match the instructed pilot
  vectors with minimum cosine 0.999885. These three calls report 21,424 tokens.
- An additional eight-document audit smoke reports 2,975 tokens and minimum
  cosine 0.999930 after repairing the experiment's response observer.
- Main and ES-script TypeScript checks, touched-file lint and formatting pass.
  Global lint remains at the same 90 errors and two warnings; no new messages.

## Integration and completed rebuild

A fresh code-blind MCP agent completed nine successful tool calls on the existing
VL disposable clone: search/read, create collection, add two works, verify both,
and write a cited note. One additional invocation failed from a caller command
typo. Missing journal metadata and an introductory search passage were reported;
these observations do not validate the new model's relevance or its full route.

The text-model corpus rebuild uses the shared `runReindex` in an APFS clone with
91,742 stored views, batches of 32 and concurrency four. The first audit wrapper
attempted to replace a read-only native response method; it was stopped after
32 submitted requests with unknown usage and 1,000 pending views. The repaired
observer reads a cloned response. Resumption reconciled all pending IDs and
completed with zero failed views on 2026-10-17 at 07:26 UTC. The cutover applies
only to the isolated clone. Frozen originals and the unused 16 challenges remain
protected.

The completed index contains 91,756 finite, nonzero, 4,096-dimensional vectors
covering all 91,742 views. Old and new tables have identical per-view vector
multiplicity and source associations. The source-content fingerprint is
unchanged; all 30 sampled self-retrieval checks return the expected view with
distance zero. Vector HNSW/scalar-quantization and work-ID indexes are present.
These checks establish index integrity, not relevance.

The audit records 2,939 successful embedding requests and 28,797,290 reported
tokens, plus 24,399 preflight tokens. The initial 32 observer-failed requests have
unknown usage and are not counted as free. No monetary estimate is asserted
without verified account-region pricing. Both arms' 42 recalls/scoring,
repeatability sentinels and selected-body judgments are complete. New-model MCP
and an actual-route integration smoke pass. The [full-corpus result](2026-10-17-text-embedding-full-corpus-result.md)
shows a modest component gain; actual-route quality/diversity acceptance and the
80% objective remain outstanding.

Artifacts: `work/es-experiment/source-parent-corpus-v1/text-embedding-corpus-v1/`
contains controls, clone manifests, request/progress logs and raw MCP feedback.
