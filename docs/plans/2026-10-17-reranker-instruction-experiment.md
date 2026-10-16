# Scientific-evidence instruction experiment

The actual Quick q24 results contain mRNA-only background and bibliography matches despite high reranker scores. The current SiliconFlow Qwen3 reranker configuration has no custom instruction. The [provider API documentation](https://docs.siliconflow.cn/docs/api/rerank-post), checked on 17 October 2026, exposes an `instruction` parameter for the configured Qwen3-Reranker-8B. This permits a ranking-only experiment using the existing model and provider.

Freeze this generic task instruction before measurement:

> Given a scientific question, retrieve passages that provide substantive evidence answering it. Match the entities, intervention, outcome, comparison, and conditions explicitly requested. Prioritize experimental results, mechanistic explanations, quantitative findings, or directly applicable methods. Bibliographic entries, titles, statements of future work, and keyword overlap alone are not evidence. Preserve relevant negative or null findings. Related systems or different payloads are background unless the passage explicitly establishes the requested relationship.

Use the same stored development candidate pools, exact questions, body extraction, 8,000-character truncation and frozen labels. Both arms receive fresh scores with identical candidate order and 32-document batches, differing only in the provider instruction. Do not send per-question evaluation criteria, prior grades, expected answers or target paper identities to the model. Retain uncapped and post-rerank cap-two outputs separately. New exact returned passages require blind labels; ten fixed evaluation positions remain unchanged.

Use an external experiment harness with a copied provider configuration; do not save settings, change models, rewrite document vectors or edit the running index experiment. Record source/input/config hashes, raw returned scores, request counts and observed usage. Compare relevance and relevant-source diversity; concurrent experiments prevent causal latency comparisons. The reused development set supports exploratory diagnosis. If promising, freeze the instruction and evaluate the harder set without further instruction tuning.

Status: designed, not yet measured. Integration into application defaults requires observed quality improvement and separate validation. The provider's support for an instruction is not evidence that this instruction improves relevance.
