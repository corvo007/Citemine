# Common evidence text cleaning

## Why

JAMA HTML exposed long signed image URLs in evidence text, wasting chunk and embedding budgets.
The requested scope is all acquisition sources at the common cleaning stage, including publisher HTML, API/JATS and PDF/OCR.

## Implementation

- `TextCleaning` removes Markdown link/image destinations, reference-link definitions, HTML anchor/image addresses and bare URLs while retaining readable labels and captions.
- OCR whitespace immediately after a URL scheme or `www.` is normalized when followed by a recognizable host.
- `projectRegions` cleans content and captions before chunk splitting and retrieval-view creation. Source-parent expansion is cleaned again so raw parent text cannot restore URLs.
- Removed addresses are retained in `rawPayload.sourceLinks`; image converters also preserve original resource addresses. Paper source URLs, DOI metadata, immutable source snapshots and downloaded files remain intact.
- Changed content loses exact source spans/parent units unless a fresh exact source match is available. Cleaned text must not claim offsets or hashes belonging to a different string.
- The same cleaned views feed FTS and embeddings. Readback uses cleaned stored content.

## Validation

- Real JAMA HTML replay: 136 URLs in input region text, zero in projected text; Methods, Limitations and Table 1 labels retained.
- PMC HTML replay: 19 URLs before, zero after; PLOS HTML and independent PMC XML also produced URL-free views.
- Three historical PDF/OCR caches: 550 regions total; 0, 26 and 2 HTTP URLs respectively before cleaning, zero after. This exposed and verified the OCR scheme-whitespace fix.
- Existing HTML/body/download-order checks: 18 passed. Reference-metadata script: 20 assertions passed. TypeScript, targeted ESLint and backend build passed.

## Deployment and historical data

New ingestion uses the shared cleaner. The JAMA record `online-1792425506286-g-4awb` was refreshed with its existing 21 object and 19 view IDs, after backing up SQLite rows and all 19 vectors. Its 17 changed views were re-embedded; body URLs dropped from 136 to zero and view URLs from 104 to zero. Status is `ready`.
Independent MCP search and readback passed in five calls, including Methods, figure/table captions and Limitations, with consistent paper/object IDs and DOI. Workspace evidence: `outputs/text-cleaning-mcp-feedback-20261020.md`.

The user subsequently requested cleaning existing data. A full scan of 1,894 works, 103,370 objects and 102,036 views identified 1,217 additional works, 11,191 object updates and 9,424 view updates. Scientific bracket notation with non-address destinations is preserved. The frozen plan removes 4,695,927 view characters.
Corpus maintenance completed with a full SQLite/LanceDB backup, stable IDs, resumable view batches and the existing `Qwen/Qwen3-Embedding-8B` model. Nested image links, escaped scientific brackets and footnote-prefixed/OCR URL fragments were also handled after replay. Only changed views were re-embedded. Original source files and immutable snapshots remain intact.

Final audit against that backup: 1,220 affected works, 11,207 object updates, 9,438 view updates, 444 cleaned abstracts, and 4,697,439 removed view characters. URL markers in stored retrieval text fell from 48,315 to zero. Every original object/view/paper ID is preserved; paper metadata other than abstracts is unchanged. FTS integrity and a second cleaner pass over all objects, views and abstracts passed.
The earlier JAMA URL refresh preceded this backup (17 view updates); it is not added again to these baseline-relative counts.
Workspace backup, frozen plans, progress and result: `outputs/corpus-url-cleaning-20261020/`. One-off maintenance scripts in workspace outputs reuse the production cleaner and embedding writer. No original paper was deleted.

## Structured tables and abstract follow-up

The user requested repairs for repeated figure/table labels, `Go to Figure in Article`, image-only table readback and HTML in abstracts.

- JAMA contains real tables in `.sr-only` wrappers, duplicated between the article and figures tab. Readability had discarded those tables. DOM preparation now retains the article copy, removes figure controls, restores styled headings, and preserves table HTML through Markdown extraction.
- Shared table conversion expands row/column spans and combines multilevel column headers before splitting by data row. Both JAMA tables have 21 data rows and 13 columns: all 546 cells match the original HTML after whitespace normalization.
- Redundant image alt labels are suppressed when an adjacent figure/table caption already contains them. Common text cleaning also removes the navigation phrase from old stored text.
- Abstract cleaning handles HTML/JATS and nested entities, with spaces between section labels and paragraphs. Both ingestion modes and the metadata read mapper use it. All 444 affected stored abstracts were updated.
- Four table chunks (four views) were appended to JAMA without changing existing citation IDs or chunk ordinals. Stored JAMA prose also had its repeated adjacent labels removed. Caption-only views are omitted when the table text already contains its caption. Final corpus totals: 103,374 objects, 102,040 views and 102,045 vectors (pre-existing duplicate vector IDs remain unchanged).
- Backend rebuilt and daemon restarted. Independent MCP acceptance passed for plain-text abstracts, cleaned body text and structured tables. Final readback of chunks 19–22 confirmed headers and real data in all four chunks, with distinct object IDs and no caption-only chunks. Evidence: `outputs/structured-tables-mcp-feedback-20261020.md`.

## Follow-up

Tables with no HTML/cell data still require image/OCR extraction. Other historical papers were not re-fetched to backfill previously discarded tables.
Generic “Table 2” search did not rank the structured table in the top five during acceptance; a targeted query retrieved it. This remains a ranking limitation, and this repair does not establish a retrieval-quality benchmark improvement.
Chapter indexes and total chunk counts in paper details are a separate presentation issue. Broken OCR URLs split inside arbitrary host/path segments remain an extraction-quality limitation.
