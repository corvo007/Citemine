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
Corpus maintenance is in progress with a full SQLite/LanceDB backup, stable IDs, resumable view batches and the existing `Qwen/Qwen3-Embedding-8B` model. Only changed views are re-embedded. Original source files and immutable snapshots remain intact.

## Follow-up

Image-only tables still require an image/OCR extraction step to recover numerical cells. URL removal preserves available captions but cannot reconstruct table values.
Chapter indexes and total chunk counts in paper details are a separate presentation issue. Broken OCR URLs split inside arbitrary host/path segments remain an extraction-quality limitation.
