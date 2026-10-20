# Table reconstruction and source verification

## Why

The user requires maximum information recovery. They explicitly rejected both
whole-table plain-text fallback and appending unassigned text after a table.
Recognition failures must lead to improved reconstruction and cell assignment.
Source images and coordinates support verification; they do not replace parsing.

## How

- Remove overlap-percentage and per-character rejection of otherwise usable grids.
- Partition overlapping/gapped bands once and assign intact native text runs.
  Split runs only at physical gaps, preserving labels and value/error pairs.
- Treat invalid/conflicting spans locally; retain the underlying grid.
- Reconstruct absent model bands from aligned native text rows and column anchors.
  On model failure, run geometry reconstruction in the same rotated coordinate frame.
- Remove the plain-text table branch and the unassigned-text appendix entirely.
  Missing PDF text is an explicit OCR requirement, never a successful text downgrade.
- Determine 90-degree table orientation from PDF writing direction, not line aspect ratio.
- Save full table crops including boundary-crossing native lines; retain original
  line coordinates in PDF points and the physical page in projected evidence.
- Return source-table images through existing evidence media and expose the PDF
  page link. Keep rendered continuation fragments separately to retain each page/crop.
- Preserve already multiline Markdown in the frontend so empty cells survive rendering.
- Bump OCR cache semantics/media namespace to v8. Existing corpus data is not rewritten.

## Status

Implementation complete. Three real PDFs (16 pages, 5 tables) replayed successfully;
all 485 original table text runs are present in output. CAR-T Table 1 is unchanged.
Backend TypeScript/lint and frontend TypeScript pass. Actual EvidenceInspector
rendering preserves 11-column rotated-table rows including empty cells.
The image-serving route returns the original PNG; evidence uses physical page 6
instead of internal object position 32. First extraction/cache-hit projection match.
Model-free reconstruction of the ordinary table retains its value/error pairs.
Reports are in the task's `outputs/table-preservation/`; all writes used isolated data.

## Validation scope and next step

Replay the ordinary overlapping-column table, the rotated table and all 14 pages
of the CAR-T paper. Check every table's original text lines, the unchanged original
CAR-T table, model-free geometry reconstruction, boundary characters, cache parity,
physical-page readback and the actual image-serving route.

The required independent MCP blackbox task found an embedding URL configuration
failure in its isolated environment; search succeeded, retrieval after ingestion
returned no evidence. This does not validate search-to-table readback. Preserve the
complete agent feedback and rerun that route when the test environment has a working
embedding service; do not change production settings to hide the failure.
