# Search-to-read source location repair

An independent agent using only the MCP tool catalog and responses found that `search_library` returned a full-text prime-editor study, but both documented `read_paper` requests returned no chunks. Search and metadata calls specified the genome-editing library; the active library was BNCT. The MCP read tool omitted the existing HTTP `libraryId` parameter, preventing the caller from retaining the search scope.

A separate controlled HTTP probe supplied the correct library and exposed a second defect. All ten search results failed exact-body round-trip using the displayed chunk number. MCP displayed `pageNumber`, HTTP populated `chunkIndex` from retrieval rank, and DR populated it from result position while also displaying `pageNumber`. The reader instead uses dense zero-based ordinals in its stored per-paper view order. These coordinates are different, even when the paper is available.

## Repair

- `PaperRepository` now shares one reading-order expression between full-text reading and batched location lookup. The lookup ranks the complete set of views for each paper before matching the returned view.
- MCP and DR use one `buildRetrieveResults` service. It verifies view, object, work and exact content identity before supplying a reading ordinal. Changed or missing identity fails explicitly with a retryable conflict; scores, content and citation object IDs remain attached to the original candidate.
- MCP and DR display the reading ordinal as `chunk N`. The original page field remains separate. MCP `read_paper` exposes and forwards `libraryId`, with explicit guidance to retain the search library.
- Both tools consistently allow at most five inclusive chunks. DR cache policy advances to 6 to invalidate results with old coordinates.
- A pre-existing non-null assertion in the touched repository failed ESLint; a typed null filter preserves the same normalized journal-list behavior.

This preserves the established stored reading order. It does not establish physical PDF paragraph adjacency, restore extraction order, or implement verified source-parent expansion.

## Validation

All 91,742 stored views preserve their complete read-row values and ordering against the pre-edit reader, including 9,541 non-text views. Their lookup identities and ordinals also match. In this corpus 85,488 view ordinals differ from `pageNum`; this is a coordinate diagnostic, not a corpus-wide rate of failed user queries.

The frozen ten-result HTTP sample improves from **0/10 to 10/10 exact source-body round-trips**, with unchanged search scores and content. These numbers measure navigation integrity, not relevance precision. Actual DR `executeTool` search/read calls return ten matching passages, and repeated cached search produces identical output. No full generated DR report was run.

The independent agent repeated the task using the revised tool catalog: one search, one metadata request and three context reads. All three requested five-chunk windows were returned, and all four primary-study passages in its search output matched the read output exactly in body, object ID and ordinal. The agent still observed the known near-duplicate review sections. It also flagged abbreviated authors despite the metadata tool promising completeness; the formatter now returns the full stored author list. A subsequent actual MCP metadata request returns all nine stored authors, checked against the HTTP metadata response.

Fourteen corpus/frozen-result checks, seven edge-case checks, and five actual DR integration checks pass. Edge cases include null, tied and gapped pages, twenty real media views, invalid identity, cancellation, and inclusive range bounds. Temporary page fixtures exist only inside a rolled-back transaction in a disposable clone. Corpus fingerprints remain unchanged. TypeScript, targeted ESLint, formatting and diff checks pass.

The initial replay harness compared JSON property insertion order and stopped before producing a result. The corrected harness parses both rows through the existing row schema before comparing every field and sequence; neither application behavior nor expectations were relaxed.

Artifacts are under `../es-experiment/quality-round/mcp-source-location-v1/`. Independent before/after MCP task records and tool catalogs are under `../es-experiment/quality-round/dedup-live-v1/mcp-blackbox/`. The frozen before-source files and original failed tool outputs remain available. Original data/indexes and the Windows copy are unchanged.

The relevance/diversity target remains unmet. This repair makes source verification usable; it does not change retrieval scores or resolve semantic mismatches, near-duplicate sections, or insufficient candidate coverage.
