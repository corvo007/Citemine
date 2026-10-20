# Extraction improvement review: evidence before heuristics

## Why

User direction after the random 20-PDF audit: improve general implementation
errors, but stop when a change would compensate for model limits through
sample-specific rules. Regions without usable native text are outside the
local extractor's quality evaluation; do not call remote OCR for this audit.

## Implemented

The leaf-header recovery rule promoted any categorical row followed by numeric
data. Sample 06's model correctly detected a single header and no merged cells,
but postprocessing promoted the appearance row. Require an existing horizontal
parent header spanning several, but not all, columns before applying recovery.
No vocabulary, document IDs, thresholds or forced cell assignments were added.
OCR cache/media namespace advances from 10 to 11.

## Boundaries and deferred decisions

- Sample 16: TATR emits no spanning cells, losing paired-primer references.
  Sample 15: spans cover drug names only, omitting the multiline dose relation.
  Do not forward-fill blanks or guess dose ownership.
- Sample 13: model header includes the caption; vertical spans miss the first
  two carrier rows. Do not add publisher/table-specific corrections.
- Sample 12: overlapping span detections interact with conflict repair.
  Both model ambiguity and repair policy contribute; it is not proven to be
  an unavoidable model limit. Do not choose the longest span without evidence.
- Samples 11/14: abnormal spaces and character mappings already exist in raw
  MuPDF text. Global whitespace collapse or thorn-to-plus replacement is unsafe.
- Reading order remains an integration issue: prose is emitted before tables;
  native detections expose readOrder but the pipeline does not use it to merge
  objects. Evaluate on a separately selected multicolumn corpus before changing.
- Margin filtering requires five labels; sample 18's table page has four.
  Do not lower the threshold just to pass that page. Cross-page gutter evidence
  is a possible independent study, not implemented here.
- Repeated-watermark filtering covers top/bottom edges only; side notices need
  geometry-based evaluation. Do not expand keyword deletion lists.
- Sample 05's local damaged-glyph gate aborts the entire document despite
  otherwise readable text. This is pipeline policy plus source encoding damage,
  not evidence that TATR cannot read that page. Do not silently erase glyphs.

## Validation and next step

Prior real-PDF gold: 1,565 expanded cells, 36 replay scenarios pass; the new
appearance table matches 36/36 cells. Fresh extraction of the 13 successful
random-audit PDFs completes; 12 region arrays are identical, and sample 06
changes only the target table. TypeScript, changed-file ESLint, v10 cache
rejection and first/cache projection parity pass.
Independent MCP search misses the exact Chinese article; browser import fails
because the connector is offline. Tool ingestion/retrieval is not validated by
this run. The agent's separate PDFKit reading is source verification only.
Full original feedback and tool transcript remain in the task's
outputs/extraction-improvement-review directory.
Retain unresolved cases as evidence. Any further change needs a separate
holdout corpus, a justified general mechanism and comparison of cell ownership,
not just token retention or the number of successful documents.
