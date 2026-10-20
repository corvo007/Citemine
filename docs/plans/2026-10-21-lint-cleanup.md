# Strict lint cleanup — 2026-10-21

## Why

The Qwen title integration exposed 72 existing ESLint errors across 13 source files.
The user requested fixing them. This batch restores a clean lint baseline without
disabling rules or adding suppression comments.

## Changes

- Replace unchecked array/map non-null assertions with narrowed values and explicit
  internal invariant checks in evidence identity, Markdown parsing and compaction.
- Capture narrowed targets/groups before callbacks in verification orchestration.
- Read AbortSignal state afresh after awaits so cancellation remains observable.
- Narrow rejected search errors from unknown before inspecting AbortError.
- Use nullish assignment/defaults while preserving false-valued summary settings.
- Keep docext imports type-only and its runtime loading dynamic.
- Validate resolved LLM roles using the existing schema at the resolution boundary.

Evidence grouping, deduplication, ranking policies and compaction policy are unchanged.
Malformed internal identity structures now fail at an explicit invariant check.

## Validation

- `yarn lint`: 72 errors → 0; `yarn typecheck` and `yarn build:check`: passed.
- Existing reference-metadata checks: 20 passed.
- Existing DR report-architecture checks: 65 passed.
- Differential replay against `2f440f4`: 42 frozen queries / 1,261 passages,
  129 identity/metadata/deduplication comparisons, all identical.
- Heading extraction across 286 tracked documents: identical.
- Actual before/after agent and compaction modules with deterministic provider/tool
  boundaries: 7 compaction cases and 9 loop cases passed, including failure rollback,
  repeated tool errors, disabled summaries and cancellation during awaited work.
- This validation does not represent a new live full Deep Research run.

## Status and next

Implementation and automated checks are complete. Local daemon was rebuilt and
restarted after confirming no active queries; `/health` returned `{"status":"ok"}`.
Independent MCP acceptance passed: one BNCT search, two chunk reads and one metadata
read; paperId, objectId and text matched for chunks 22, 24 and 27 of
`bnct3-PMC4376436`. An empty journal field and a source-text wording concern were
recorded separately; this lint batch does not alter corpus content.
No further lint work remains in this batch.
