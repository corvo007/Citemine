# Source-context evidence units: implementation boundary

## Why and current status

The five-question actual QuickSearch diagnostic recovers two direct passages by expanding exact child matches to their source sections. Existing candidate identity means a stored retrieval view, whereas an expanded section has different text and often multiple triggering children. The current application has no typed identity/persistence path for that expanded unit. Simply replacing `candidate.content` would break authoritative-view checks and citation correspondence.

The v1/v2 source recorder and conservative resolver are implemented. Legacy XML and OCR recovery are offline diagnostics. No application context expansion is enabled. This plan records the concrete remaining work; it is not a claim that the feature is implemented or that context solves semantic mismatch.

## Reuse and data contract

1. Keep existing retrieval candidates and their original `viewId`, `objectId`, content and retrieval scores intact. After view/object deduplication, resolve source context using the stored body, child span and verified source snapshot. Reuse `resolveSourceParent`; never infer adjacency from object/page ordinals or fuzzy similarity.
2. Introduce a separate presented-evidence unit with a discriminated source kind: stored view or verified source parent. A parent identity includes work ID, source hash, snapshot version/hash, parent ID and body hash. Record all triggering stored view/object identities and exact source spans. Preserve the retrieval route and seed score as retrieval diagnostics; any new semantic score belongs to the displayed unit.
3. Deduplicate parent units before semantic scoring. Suppress a child only when its own validated parent replaces it, and retain every trigger. Distinct parents from one work still share the existing per-work limit. Never expand into an unretrieved neighboring section.
4. Use the same complete unit body for relevance scoring, optional evidence checking, answer construction and user display. Current reranker code truncates to configured `maxInputChars`; read the actual setting instead of assuming the default. The 2026-10-17 audit verified 8,000 UTF-16 units in both the live store and frozen snapshot, correcting this plan's earlier 4,000-unit runtime claim. All 1,261 frozen candidate bodies are at most 3,973 units, so this truncation does not explain their relevance errors. Require the full parent to fit every downstream input budget, or retain the original child. A deliberate budget increase is a separately measured intervention.
5. Put pure identity, selection and representation logic in `Lib/`; put snapshot/authoritative-body loading in a query service. Load snapshots once per source/version during a query. Missing, changed, ambiguous or unsupported provenance retains the original child and records the reason. Cancellation must propagate through the service.

## Citation and storage migration

- `CandidateEvidence` remains the retrieval contract. Reranker and evidence consumers explicitly receive presented units rather than pretending a parent is the old child view. Update both the body helper and every final consumer together; do not leave two interpretations of `content`.
- Add a nullable, versioned provenance record to persisted query contexts, with matching SQLite creation/migration and Drizzle schema. Existing contexts remain readable. A parent context gets its own stable citation ID derived from its full identity, never its triggering child's context ID.
- Update `EvidenceBuilder`, `AnswerPrompt`, SSE schema, stored-query/history response and citation remapping in one migration. The exact displayed/persisted body hash and identity must agree. Section context must not inherit a false PDF page number from the child projection ordinal.
- Source-parent text may contain table text or captions; that does not establish pixel-level figure interpretation or scientific OCR correctness. Preserve the original source locator and extraction provenance for inspection.
- Do not materialize query-time parents as ordinary indexed views. That would mutate the searchable corpus during a query, alter future retrieval and invalidate the frozen projection contract.

## Existing corpus and evaluation

Legacy bridge XML uses different inline-text flattening from the current extractor. The earlier h13 source can be located in the archived original, but its stored child does not necessarily match the modern rendered parent. Keep unmatched links absent. Choose a versioned replay of the trusted legacy renderer or a separately cloned re-ingestion experiment before claiming coverage of existing works; do not rewrite old spans or silently replace source bodies.

First run a non-model integration replay on all four existing v2 ingestion fixtures and old v1 sidecars. It must cover sibling deduplication, invalid source/child identity, duplicate source occurrence, non-BMP offsets, caption gaps, oversized parents, cancellation, and unchanged child fallback. Exercise the actual persistence/SSE/history/answer citation path and compare complete text plus identity after round-trip.

Then freeze one candidate pool and compare child versus presented-unit reranking under an identical source acquisition state, model and question set. Re-ingestion and additional retrieval are separate arms. Parents require fresh exact-text judgments and cannot inherit child labels. Report map availability, parent expansion coverage, duplicate suppression, source-enrichment fraction, returned/fixed-slot precision, retained known direct evidence, supported questions, direct works and latency.

The fresh academic challenge remains unconsumed until the implementation and output contract are frozen. Its author has prior corpus/domain exposure, so it will be a prospective development challenge rather than an independent external human test. Default activation requires demonstrated useful coverage and source diversity alongside precision; the small adaptive context pilot alone is insufficient.

## Additional observed duplicate at the stored-object layer

The policy-3 actual q26 QuickSearch in `markdown-reference-quick-v1` returns objects `ctx-7707cd3b9cd5` and `ctx-0c56b39c88a5` from work `online-1778581965532-d-yekw`: identical VLP body text appears under parent/subsection prefixes and consumes two slots. Objects `ctx-c3a138e92f55` and `ctx-ca0ab7fda229` from work `online-1778581974375-j-mrek` substantially overlap with an extra subheading. Current `bestViewPerObject` only deduplicates within an object ID.

Add a separate controlled step before semantic scoring: use validated authoritative body identity plus work ID to suppress exact text repeats while retaining one original citation identity and deterministic representative selection. Missing/mismatched source identity must retain the candidate. Do not strip guessed headings or use similarity thresholds for the near-duplicate pair. Audit all frozen pools for direct-evidence loss and compare actual Quick/CLI/MCP/DR behavior, including mixed table/caption candidates, cancellation and source drift. This stored-body step and the parent-context replacement require separate ablations; neither is currently enabled.

Status update: exact authoritative text-body deduplication is implemented through the shared evidence filter, with score-stable original citation selection and local search cache policy 5. The 42-question replay preserves every evaluated result; the actual q26 stored-result replay removes one duplicate without losing a distinct body or source. See the exact-body deduplication report. Near-duplicate merging and source-parent presentation remain unimplemented and require the wider contract above.
