# Connector HTML-first acquisition

## Why

The signed-in browser can expose article text while its PDF endpoint remains inaccessible. The connector previously required a PDF, so readable HTML could still end in a failed acquisition. The user requested HTML qualification first, then the validated PDF fallback, with reuse of existing extraction and ingestion code.

## Implementation

- Connector 0.4.0 sends inert HTML from a direct HTTP response or its newly owned article page. Manual save can inspect the explicitly selected page. Automatic jobs do not search or reuse existing user tabs.
- The authenticated, lease-bound `/api/browser-connector/html` route accepts at most 8 MiB. Scripts, inputs, embedded frames, and event handlers are removed before transfer; enclosing forms are unwrapped to preserve ASP.NET article bodies. Login cookies remain in the browser.
- The backend adapter validates article identity, then calls existing `extractHtmlContent`, publisher strategies, and `assessBodyPresence`. The existing 1,000-word qualification rule applies. A rejected short/login/abstract page leaves the task active for PDF fallback.
- Accepted HTML enters `runIngestionPipeline` with `fullText`, reusing text cleaning, tables, projection, chunking, metadata-only upgrade, and embeddings. No additional body parser, classifier, or ingestion pipeline was introduced.
- Both explicit browser imports and the main `DownloadStep`/`AcquisitionPipeline` consume HTML results. Ordinary API/full-text/PDF providers retain their priority; connector acquisition remains the final fallback. Within the connector, direct publisher access precedes Kyoto proxy fallback.
- HTML and PDF now share DOI-based indexed-record reuse. Live acceptance exposed an HTML content-hash-only deduplication gap; an existing DOI with changed HTML raised a unique constraint. The shared repository lookup preserves the existing indexed record.
- Job status exposes `acquisitionFormat: html | pdf`. Legacy PDF-only provider callers keep their PDF contract. The retired backend browser renderer stays disabled.

## Verified on 2026-10-20

- User reloaded the installed unpacked extension to 0.4.0. Backend was rebuilt and restarted.
- Live ScienceDirect DOI `10.1016/j.bmcl.2018.03.075`: HTML rejected, original PDF session/verification flow succeeded; import returned `done`, `acquisitionFormat=pdf`, and `duplicate` for the existing paper. Acquisition elapsed 13,787 ms, including queue wait. This verifies downloaded PDF ingestion/deduplication, not a newly indexed PDF.
- Live JAMA STEP 3 DOI `10.1001/jama.2021.1831`: `done`, `acquisitionFormat=html`, `ingested`; acquisition elapsed 3,371 ms. Existing `online-1792428294379-13-qyln` upgraded from `abstract_only` to `html_api`, embedding status `ready`, 26 retrieval views and 29 evidence objects. MCP details/readback returned study design and substantive introduction text; original authors and bibliographic metadata survived.
- Live JAMA ophthalmology URL initially obtained HTML in 2,333 ms but exposed the DOI deduplication error described above. Independent MCP rerun after repair returned `done`, `acquisitionFormat=html`, `duplicate`, and the original paper ID in 2,438 ms. Search and chunks 10–11 supported a cited limitations paragraph. Raw feedback: `outputs/connector-html-url-mcp-feedback-20261020.md` in the parent workspace.
- A separate JAMA STEP 8 attempt did not acquire full text: short pages were rejected, PDF attempted, then Kyoto redirected to its institutional login page. The waiting job was cancelled. No claim of universal JAMA/proxy access follows from the successful samples.
- Saved real JAMA HTML replay: body accepted, 15 sections, two tables; abstract-only rejected; mismatched DOI rejected; scripts removed. Existing connector, download-order, HTML, and body-presence regressions: 65/65 passed. TypeScript and targeted ESLint passed.

## Current status and follow-up

HTML-first acquisition is deployed locally. PDF fallback and an actual abstract-only-to-indexed-full-text upgrade have passed through MCP. No DR tests were run. Institutional login must be restored before validating the failed STEP 8 proxy path. Broader publisher sampling remains separate from these acceptance results.
