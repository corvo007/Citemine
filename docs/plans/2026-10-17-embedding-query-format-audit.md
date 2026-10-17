# Embedding query format: evidence boundary

## Current finding

The two embedding adapters accept a query/document mode but currently send the same format for both. `EmbeddingIdentity` explicitly records both client instructions as `none` and server inference as `unspecified`. This is an accurately recorded client behavior, not yet a demonstrated retrieval defect.

The [official Qwen3-VL implementation](https://github.com/QwenLM/Qwen3-VL-Embedding) supports per-input instructions and demonstrates a retrieval instruction for its query. The [SiliconFlow embedding API](https://docs.siliconflow.cn/docs/api/embeddings-post), checked on 17 October 2026, documents strings and text/image objects for the VL model but does not document an instruction field or query/document mode. Its server-side template is not established by our client code. Text-only Qwen3-Embedding prompt advice cannot automatically be applied to the VL model or this hosted endpoint.

No instruction parameter, artificial text prefix, embedding identity, stored vector, or application setting was changed. No paid query-format trial was run. The previous reranker-instruction experiment concerns a different model and endpoint.

## Decision and next validation

Before implementing this as a fix, establish a supported endpoint contract. If a query-instruction channel becomes available, freeze the exact payload and compare it with the current payload using unchanged document vectors, identical questions, and interleaved repeated requests. Include a repeated baseline to measure inference variation. A changed vector alone does not prove the intended instruction was applied or that retrieval improved.

Run a bounded recall diagnostic before re-embedding any corpus: identical library scope, candidate budget, search parameters, and fusion. Measure retained known direct passages and works, new candidates needing exact-text labels, followed by reranking and end-to-end precision. Keep generation and checker changes out of this arm. The existing questions support development diagnosis; the fresh challenge remains reserved until the pipeline is frozen.

Any adopted query-format change must be represented in provenance, query-cache keys and guards. If document formatting also changes, rebuild into a separate index and preserve the old corpus. Do not relabel old vectors with the new format identity.
