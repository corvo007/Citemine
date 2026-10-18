# Browser Connector validation — 2026-10-18

## Current result: restored ScienceDirect workflow, version 0.2.0

The installed Edge connector now uses a newly created task-owned article page for ScienceDirect, waits for a rendered signed `md5`/`pid` PDF link, and follows the original visible verification-window/attachment-monitor sequence when the first request returns HTML. It never enumerates or reuses existing user tabs for automatic acquisition. Nature/Wiley retain their direct proxy route. Cookie/request-rule permissions were explicitly approved before loading this build; cookies stay inside the browser.

Two actual publisher PDF downloads passed through the daily CLI browser-save entry:

| DOI | Download elapsed | PDF verified locally | Library result |
| --- | ---: | --- | --- |
| `10.1016/j.actbio.2019.01.002` | 6.405 s | 4,693,794 bytes, 13 pages, title and DOI matched; 9,478 extracted words including back matter | **Newly ingested**, `pdf_ocr`, 61 retrieval views, embedding `ready`; MCP search and body readback (chunks 38–40) passed |
| `10.1016/j.bmcl.2018.03.075` | 4.563 s | 568,949 bytes, 4 pages, title and DOI matched | **Duplicate reused** after DOI-conflict fix; existing HTML full text and 10 views preserved; newly downloaded PDF retained |

The first paper was absent from the database before this test. Its publisher page explicitly displayed **Kyoto University Institutional Access**, **Full text access**, and the signed View PDF link; it is an all-rights-reserved publisher article accessed through the subscription. No proxy or Elsevier API substituted for these connector downloads. These are single-run download times, not total ingestion times or a controlled speed benchmark.

New work ID: `browser-7e160579-746a-4bef-8426-6b4332cf9b58`, in validation library `lib-371478ecf1a3`. The active user library remains unchanged. PDF hashes:

- Acta Biomaterialia: `beaf4b5f346820b6eb238dacaa7c488616a93497470fa6ebe0dfc7a7453dab9f`.
- BMCL: `cdc32e86dd8f281b1ca111f13b9524b84ae9142cd46d975140d247ae4720cbb3`.

### Live failures that informed the final repair

Restoring the rendered link and popup initially reached the correct `main.pdf` asset, but the subsequent extension-origin fetch redirected to `/craft/capi/cfts/init` and returned a 62 KB **Security verification** HTML page. Restricting attachment interception to PDF MIME and disabling cache did not resolve that alone. After restoring the documented Zotero HTTP-layer handling—clearance cookies, including unpartitioned `cf_clearance`, and the article Referer—the same route retrieved actual PDFs. Those two request changes were tested together; their individual causal contributions were not isolated. Request-header rules apply only to extension-origin XHR/fetch on the intended host, never navigation requests. The old consistently timing-out hidden-iframe branch remains skipped under the original handoff's explicit known-issues recommendation.

The BMCL download then exposed a second bug: PDF import deduplicated only by content hash, so an existing HTML version of the same DOI caused `UNIQUE constraint failed: works.doi`. PDF ingestion now reuses an already-ready record with that DOI and preserves its text/index. Metadata-only records still proceed through OCR for an upgrade. The job also reports the retained content-addressed PDF path rather than the staging path that ingestion moves away.

### Validation and limits

- 39 regression tests passed, including real isolated-SQLite HTML/PDF DOI deduplication and metadata-only upgrade routing, plus session headers, temporary-page ownership/cleanup, bridge authentication, proxy paths, cancellation and body gates.
- Backend typecheck and build passed. Targeted lint for the changed ingestion/bridge modules passed. The broader Settings file has a pre-existing `llmRolesSchema` unused-value lint error also present in HEAD.
- Ordinary acquisition still prioritizes earlier full-text API stages and uses `browser_extension` before `fetch` at its PDF stage; the daily connector allowance is now 240 seconds. The ScienceDirect acceptance above deliberately exercised the explicit browser-save entry to prove actual connector PDF acquisition. It does not claim a new ScienceDirect test through ordinary `search_online → ingest_papers`.
- No precision/recall improvement or general publisher coverage is inferred. Some OCR glyphs remain imperfect. The first paper's author/year/journal fields are not enriched by this minimal browser receipt; its title, DOI, body and source PDF were verified.
- Evidence: `work/browser-connector-20261018/sciencedirect-restoration-live.json`, `restoration-tests.txt`, and `sciencedirect-institutional-access.png`, relative to the task workspace. Source/install/ZIP hashes are recorded separately in `release-manifest.json`.

## Historical checkpoint: version 0.1.5 direct-request migration

At this earlier checkpoint the installed Edge extension was version 0.1.5, paired and connected to the daily CiteMine daemon. Automatic acquisition directly requested the article/PDF using the signed-in browser session and did not open tabs or windows. This checkpoint's ScienceDirect limitation is superseded by the current 0.2.0 result above. The following entries retain the investigation history and separate proxy/API evidence.

## Measured main-pipeline results

All three samples were ingested through the normal MCP `search_online` → `ingest_papers` entry into the isolated library **Browser Connector Validation 2026-10-18** (`lib-371478ecf1a3`). The user's active BNCT library was not switched. Provider settings retain earlier full-text API priority and enable `browser_extension` before ordinary `fetch` in the PDF-download stage.

| Paper | Persisted acquisition | Download stage | Total ingestion | Result |
| --- | --- | ---: | ---: | --- |
| Nature, `10.1038/s41586-026-11115-0` | `download:browser_extension`, then `pdf_ocr` | 46.275 s | 112.888 s | 21-page PDF; 5,338,449 bytes; 111 retrieval views; embedding ready |
| Wiley, `10.1002/mas.70021` | `download:browser_extension`, then `pdf_ocr` | 28.226 s | 66.979 s | 12-page PDF; 880,953 bytes; 146 retrieval views; embedding ready |
| ScienceDirect, `10.1016/j.bmcl.2018.03.075` | `fulltext:api.elsevier.com`, then `html_api` | API 2.526 s | 12.167 s | 10 retrieval views; embedding ready |

These are single-run elapsed times including normal pipeline/transport overhead, not a controlled speed benchmark. The two proxy PDFs were actually fetched and uploaded by the extension. Their first-page titles were independently checked with pypdf; no previously saved PDF was substituted for the download. Both existing abstract-only test records were upgraded in place.

PDF SHA-256:

- Nature: `2b520876f672ced1e217a9d6bff23aff75b6c273f800060769cae48d62c6ec40`
- Wiley: `5aa7931932409396e2ac6c8bf5e91cbef8f98c2da0c5fc6ccdd646501bfda264`

MCP `read_paper` returned Nature's experimental design, blinding procedure, and detection outcomes (chunks 8–10), Wiley's historical experimental methods (chunks 5–7), and ScienceDirect's synthesis conclusion (chunk 3). The Nature PDF's word gate counted 11,135 usable words across 114 OCR regions. This is the gate's count, not a claim that every counted word belongs to the scientific narrative.

## Separate ScienceDirect connector test

The explicit CLI browser-save route was tested independently to avoid confusing Elsevier API success with extension success. The original prototype's embedded PDF metadata and direct PII `/pdfft` endpoint logic have been retained using response HTML. On the live sample, direct PDF retrieval returned HTML rather than PDF magic bytes and the job correctly failed. No login page was uploaded or newly indexed. Job: `23f8eccc-e653-494c-b941-4f6c267a8db9`.

Therefore, the normal ScienceDirect main pipeline works for this sample through its API, while standalone connector PDF retrieval is **not validated**. No automatic tab/window fallback is enabled.

## Corrections made during validation

1. Replaced automatic tab search/inspection with direct session HTTP requests. A local inert LinkeDOM bundle extracts PDF metadata without executing publisher JavaScript. Nature/Wiley requests use the already validated Kyoto proxy entry route. Explicit PDF targets are requested directly.
2. Resolved DOI publisher redirects in the backend before queueing. Edge's error record confirmed that Wiley's browser-side DOI request redirected into an OIDC `login_required` callback and was blocked by CORS before exposing a usable publisher URL; supplying the resolved publisher address allowed proxy retrieval to succeed. The resolver is shared with existing full-text extraction.
3. Changed authenticated queue polling to POST because Chromium extension GET requests could omit Origin. Token and paired-origin checks remain enforced. Each long-poll response closes its connection so daemon restarts do not leave a persistent connection attached to a draining old process. A subsequent restart exited the old process normally and the extension reconnected.
4. Removed known Nature access panels/references/back matter before both HTTP extraction modes. The earlier paywall page had falsely exceeded the word threshold with references. It now yields only 345 words and falls through to PDF acquisition. The authorized HTML replay retained 7,970 words including Main/Methods. The shared acceptance threshold remains 1,000 words.
5. Preserved PDF byte validation, DOI mismatch checks, cancellation, server leases, size limits, and import-only semantics. Cookies were not exported and no cookies permission was added. Unused attachment monitor assets remain only for source provenance and are not registered or executed.

The one false-positive Nature record created in this isolated test was backed up and removed, including its 23 active vectors, before reacquisition. Historical corpus/PDF identity issues remain on hold; no bulk historical cleanup was performed.

## Verification boundaries

33 regression tests cover the authenticated bridge/import lifecycle, DOI resolution, direct requests with all automated tab/window APIs prohibited, mismatched DOI/login response rejection, queue cancellation, and the minimum-word/body extraction cases. Backend typecheck, targeted lint, build, installed-folder comparison, and distribution ZIP creation completed.

Acquisition and readback passed; this is **not retrieval-quality certification**. The Nature search smoke test returned a relevant body passage alongside its abstract and a blank reporting-form table. The Wiley top-two search results were bibliography entries. PDF extraction/indexing still includes reference/reporting-form noise, which needs a separate targeted cleanup/ranking investigation. No precision or recall improvement is claimed.

Evidence is saved in `work/browser-connector-20261018/direct-live-validation.json`, `wiley-direct-validation.json`, `nature-direct-body.json`, `html-body-replay.json`, and `connector-direct-installed.png`, relative to the task workspace. The updated install folder and ZIP are under `outputs/CiteMine-Connector` and `outputs/CiteMine-Connector.zip`.


## Migration regression identified after comparison with the original handoff

The earlier explanation that non-proxy connector retrieval was simply unvalidated was incomplete. `docs/research/2026-05-17-browser-extension-elsevier-handoff.md` records successful ScienceDirect downloads: 2,152,271 bytes in one run and 3,008,010 bytes in a 28-second cold-start run. The successful route extracted a session-authenticated `md5`/`pid` URL from rendered page DOM, handled an HTML verification response using a visible browser window and attachment monitor, and fetched the resulting asset URL.

The migrated implementation does not preserve that route. It parses only static response HTML, immediately falls back to the bare `/pdfft?isDTMRedir=true&download=true` URL, and treats the first non-PDF response as terminal. The handoff explicitly documents that bare URL as a failed approach. The legacy partitioned-cookie augmentation and related permissions were also removed; their individual contribution to the current failure has not been isolated.

Consequently this is a migration capability regression, not evidence that publisher-direct acquisition was never working. The existing 33 tests validate the rewritten direct-request design and bridge/body gates; they do not preserve the old rendered-link/verification-window behavior. The request to avoid reusing existing tabs was incorrectly broadened into eliminating all automatic rendering/verification windows without first explaining the dependency.

Restoration requires preserving the successful publisher-specific acquisition sequence, with any browser pages owned by the task rather than scanning/reusing user tabs. Strict fetch-only mode can remain a separate explicitly limited mode. No live restoration or successful ScienceDirect PDF retest has been completed at this point; current 0.1.5 remains limited as stated above. A user-facing login/CAPTCHA step, if encountered, must be handled through normal browser interaction.
