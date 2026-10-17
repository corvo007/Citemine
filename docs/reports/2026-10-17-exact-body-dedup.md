# Exact authoritative-body deduplication

The actual q26 search returns the same VLP body under both a parent-section prefix and a subsection prefix. The two stored objects have different IDs, so object-ID deduplication preserves both and they occupy two evidence positions.

The shared evidence filter now collapses identical authoritative text bodies within the same work. It validates view/object/work/content identity through the existing body resolver, retains the highest effective-score original candidate, and keeps the first on ties. Surviving content, scores, citation IDs and relative order remain unchanged. Different works, media, missing/changed identities and bodies with even an extra heading remain separate. No fuzzy matching or query-specific rule is used. The pure selector lives in `Lib/EvidenceDedup.ts`; the query service reuses its existing body read. Local search cache policy advances to version 5 so DR cached results do not conceal the change.

## Current verification

A matched replay of all 42 frozen candidate pools uses unchanged scores and policy-3 filtering as the baseline. Two duplicate candidates disappear below the evaluated positions; every question's selected top ten is unchanged. Both arms retain 181 direct passages and 136 direct work/query pairs under the frozen labels. This is a null precision result, not an improvement claim.

The 34 actual q26 contexts reduce to 33, preserving every distinct authoritative body and all 20 work IDs. The observed exact duplicate becomes one result; the separate near-duplicate pair with an extra heading remains two. Across all 71,413 structurally eligible text views, exact-body collapse leaves 70,854 representatives and retains every eligible work. This is a deduplication audit, not a change to stored data or a corpus-wide relevance score.

Thirteen diagnostic checks cover the real result set, full corpus work coverage, winning-score/tie selection, unknown or altered identity, different works, media and cancellation. Full TypeScript, targeted ESLint and formatting checks pass. No model requests or source rewrites were used in this replay.

Artifacts: `../es-experiment/quality-round/exact-body-dedup-v1/`, with pre-edit source, frozen protocol, `replay.json`, and `integration-check.json`.

Actual q26 QuickSearch against a dedicated clone passes all thirteen integration checks, returns 36 contexts from 21 works, and completes in 13,037 ms. This run includes live planner variation and is not a matched relevance comparison with the previous 34-context run. The result and traces are under `quality-round/dedup-live-v1/`. Independent MCP use then exposed separate library-scope and source-coordinate bugs, investigated and repaired in [the source-location report](2026-10-17-mcp-source-locations.md).

The 80% relevance/diversity objective remains unmet; exact-body deduplication removes repeated evidence without improving semantic discrimination by itself.
