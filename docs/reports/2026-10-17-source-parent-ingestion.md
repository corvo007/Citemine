# Source-parent ingestion experiment

The upstream experiment works through ordinary ingestion, indexing, dedicated reranking and MCP reading. It has **not demonstrated a retrieval-quality gain** and is not enabled by default. The >80% relevance/diversity objective remains unmet. Generative LLM checker experiments remain stopped.

## Intervention and scope

Four fixed XML archives (PMC10011802, PMC13092967, PMC9988790, PMC7290789) were parsed with the same current extractor and ingested into separate baseline/parent databases. Only the explicit `sourceParentMaxViewChars=8000` option differs. A uniquely matched child may be replaced by its complete supported source run, including recorded captions, with new object/view IDs. Oversized or uncertain matches retain children. All source bytes and original corpus/indexes are preserved.

This approach exposes context to lexical and vector recall and reuses existing stored-body scoring and reading identity. It avoids a new generative per-query stage. Changes in text still require new embeddings and new exact-body relevance labels; an old child's label is not transferred to its parent.

## Measured representation results

| Measure | Baseline | Parent experiment |
| --- | ---: | ---: |
| Source papers | 4 | 4 |
| Evidence objects | 115 | 97 |
| Retrieval views / vectors | 112 | 94 |
| Prepared embedding UTF-16 units | 176,531 | 189,730 |
| Whole-source parent objects | 0 | 74 |

The 74 parent objects source-cover 95 original objects; every other original object retains its body/media. No original object ID is reused. View count falls 16.1%, while input characters rise 7.5% through added source context. Neither count establishes monetary savings. Single-run embedding time was 4.86 s versus 2.90 s, with model/provider state and caching uncontrolled across those runs. Ingestion per paper rose from 5.8–16.7 ms to 41.5–151.0 ms. These small measurements do not establish production latency.

## Validation and actual-use checks

- Default projection matches saved baseline HEAD `1bbb1b1` on all four sources. Actual core ingestion, duplicate detection, prepared embedding inputs, source sidecars and read locations pass.
- Twenty integrity checks cover sibling collapse, caption recovery, exact full-body provenance, source/body/reference tampering, input immutability, uncertain/oversized fallback, prefix budgets, nontext preservation, and actual reranker-document/read-result identity for 94 views.
- Four archived v1 snapshots remain unchanged: 109 source parents exercised, 122 default child spans resolved, and 101 whole-parent objects resolved. These are representation counts, not relevance labels.
- Both isolated stores were embedded through the existing guarded writer with the same Qwen embedding settings. No generative LLM was configured in either store.
- Four queries per arm used the shared local FTS+Lance retrieval and original Qwen reranker, without degradation. The existing Chinese h13 condition passage (13.86 Gy; 40/158 min) ranks second in both arms. The AF2 and semaglutide leading section headings remain the same; the GoCas leading section changes. No accuracy improvement is inferred from these observations. Each small-corpus result set has only one work; source diversity cannot be evaluated here. This is not an ES-versus-Lance benchmark or the full QuickSearch route.
- A code-blind agent performed eight actual MCP calls: search, details/read, create a topic library, tag the existing paper, search/read again, and write a source-bounded paragraph. All eight MCP calls succeeded. Two initial wrapper invocation errors are preserved in feedback. The agent distinguished modeled 40/158-minute outcomes from new experimental measurements. This exercised tagging an existing paper, not fresh network acquisition; fresh ingestion was exercised by the core fixture runs. Missing author/journal/year/DOI fields reflect this fixture's deliberately minimal ingestion metadata and are not attributed to the parent intervention.
- TypeScript and diff whitespace checks pass. Global source lint is exactly unchanged from the prior baseline: 90 errors and two warnings; new files and ingestion changes add none. No claim of a clean global lint run is made.

## Artifacts and next decision

Reproduction scripts, original outputs, hashes, comparison, archive checks, model input counts, retrieval results, lint comparison and raw MCP feedback are in `../es-experiment/source-parent-ingestion-v1/` relative to the repository. Key files: `protocol.md`, `ingestion.mts`, `comparison.json`, `integrity.json`, `archive-compatibility.json`, `embedding-{baseline,parent}.json`, `retrieval-smoke-summary.json`, and `feedback/feedback.md`.

Next build a broader paired re-ingestion experiment from inventoried exact archives. Freeze acquisition state and query/model settings; measure added context versus loss of fine-grained matches. Track returned and fixed-slot precision, known-direct retention, supported queries, directly relevant works, latency and observed usage together. New bodies require new judgments. Keep the reserved prospective questions untouched until that pipeline is frozen. Default activation, full-corpus ES rebuilding and full app answer/SSE/history verification remain pending.
