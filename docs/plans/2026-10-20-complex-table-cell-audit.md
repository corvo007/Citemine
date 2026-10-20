# Complex table reconstruction: real-PDF cell audit

## Why

The requested invariant is correct cell membership with maximum recovery.
Parsing failures must trigger better geometry/recognition strategies, never
whole-table text fallback, trailing unclassified text, or forced edge-cell
assignment. Text retention alone does not validate a table.

## Changes

- Repair overlapping row detections and recover missing numeric/header bands
  while preserving model row boundaries for multiline cells.
- Resolve parent/leaf header spans in geometric order; require descendant
  evidence before extending a parent across otherwise empty header columns.
- Recover centered shared-value spans supported by repeated row groups.
- Fit overlapping vertical spans to visible labels and contiguous row bands.
- Split side-by-side independent tables when numeric row cadence and physical
  gutters provide separate-table evidence, then run native recognition on
  each new crop. Reject crossings of actual text or spanning-cell evidence.
- Exclude intersecting orthogonal marginal text whose center is outside the
  table; keep source lines/bounds consistent with that decision.
- Preserve alpha during MuPDF image colorspace conversion, then composite on
  white for JPEG. This fixes the actual cohort PDF image-export failure.
- OCR cache/media version 10 invalidates old results. First-extraction and
  cached evidence projections still match.

## Validation

Eight additional real PDFs, 134 physical pages, complete extraction with images.
Eleven selected tables: 1,041 expanded cells match manual source-image
transcriptions in both replay and complete-pipeline outputs. Counts include
headers, blank cells and expanded merge ranges, not independent numeric values.
Previous five tables: 524 cells and 25 original/perturbation scenarios pass.

Real failures include incorrect weighting-header ownership, Core/Envelope spans,
shared NP core-weight/area values, missing leaf labels, and two independent
protein/lane tables. The latter are re-recognized in the production pipeline
(41 cells); an actual expanded-crop native model replay also passes (48 cells).

The selected tables are from DOI 10.1007/s13238-017-0410-x,
10.1021/acsnano.0c02289, 10.1016/j.omtn.2019.01.013,
10.1089/hum.2015.087, 10.3390/cells9030546, 10.1037/a0033171,
10.1039/C9NR05788A, and 10.1001/jamainternmed.2024.4369.

Reproduction scripts live in this task's `work/table-cell-audit-extended/`:
`pipeline.mts`, `reconstruct.mts`, `split-replay.mts`, `retry.mts`, `gold.py`,
`check.py`, `final-check.mts`, and `report.py`. Run TS scripts from the repository
with tsx, `CITEMINE_DATA_DIR` pointing at the isolated audit data directory,
`CITEMINE_MODELS_DIR=resources/models`, `CITEMINE_FORCE_CPU=1`, and dotenv disabled.
The HTML report, source crops, full cell records, before/after diagnostics,
native retry models and complete agent feedback are retained under the task's
`outputs/table-cell-audit-extended/`.

Independent MCP retest now succeeds after fixing the audit bridge's omitted
model configuration; see `2026-10-20-mcp-audit-embedding-config.md`.
TypeScript, ESLint, native Release build, cache-v9 rejection and first/cache
projection parity are checked. No unit tests were added.

## Limits and next use

Only the selected tables received exhaustive cell transcription. Other tables
in the 134 pages were extracted but not all manually checked. These are PDFs
with native text; scanned tables still require OCR coordinates. Standalone
ND100's native baseline digits remain a known typography limitation.
Current macOS native build was exercised; other platforms/package artifacts
were not rebuilt in this audit.

Keep expanding real-source cases when new conflicts appear. Preserve failures,
adjust recognition/assignment and compare the expected row/column ownership;
do not relax checks merely to count a table as extracted.
