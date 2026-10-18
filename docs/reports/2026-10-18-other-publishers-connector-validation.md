# Other-publisher Connector validation — 2026-10-18

## Outcome

Live Edge Connector 0.2.0 tests covered Springer, ACS, RSC, and Taylor & Francis: six distinct DOIs, eight initial direct/proxy requests and four supplementary requests. These selected samples are diagnostics, not an estimated publisher-wide success rate. No extension source, installation or permission changes were made in this round.

| Publisher | Direct article request | Explicit Kyoto-proxy article request | Supplementary result |
|---|---|---|---|
| Springer | PDF downloaded, 5.5 s | PDF downloaded, 11.9 s | A second, previously absent OA paper completed fresh ingestion and index creation |
| ACS | Failed to fetch | PDF downloaded, 23.5 s | BNCT DOI 0c00478 also downloaded through proxy, 21.2 s |
| RSC | Failed to fetch | No PDF link found | Browser-rendered page exposes PDF; explicit PDF fetch still fails |
| Taylor & Francis | Failed to fetch | Selected `/epdf/`, received HTML | Explicit publisher `/pdf/` URL through proxy downloaded correct PDF, 3.6 s |

Times above are connector-reported acquisition elapsed time, not OCR/index duration. Explicit proxy URLs were supplied by the test: these publishers are not automatically rewritten to Kyoto proxy by the current Nature/Wiley-only rule.

## Samples and verified files

| Publisher | DOI | Download verification | Import outcome |
|---|---|---|---|
| Springer | 10.1007/s11095-025-03890-8 | 13 pages; 2,200,921 bytes; matching title/DOI; OA | Duplicate; existing record/index preserved |
| ACS | 10.1021/acs.accounts.9b00106 | 10 pages; 1,500,775 bytes; matching title/DOI; OA | Duplicate; existing record/index preserved |
| RSC | 10.1039/d1bm01658j | No new PDF downloaded; browser page is OA | Failed, no successful import |
| Taylor & Francis | 10.1080/13543784.2024.2369747 | Explicit-PDF diagnostic: 5 pages; 522,596 bytes; matching title/DOI | Duplicate; existing record/index preserved |
| Springer | 10.1140/epjp/s13360-025-06149-8 | 7 pages; 1,236,174 bytes; matching title/DOI; OA | Fresh ingestion; 32 retrieval views; embedding ready; MCP read-back passed |
| ACS | 10.1021/acs.molpharmaceut.0c00478 | 8 pages; 2,626,008 bytes; matching title/DOI | Duplicate; existing record/index preserved |

The ACS 0c00478 PDF carries ACS copyright and the Taylor & Francis PDF carries Informa copyright. Their public access classifications were not conclusively established in this round; do not treat these observations alone as proof that subscription entitlement was required. OA downloads demonstrate a working route but cannot validate subscription access. The unauthenticated ACS page check returned 403, which likewise does not establish paywall status.

## Failure isolation

### Direct domain coverage

The current manifest contains Springer and Kyoto-proxy hosts, but not canonical ACS, RSC or Taylor & Francis hosts. Their direct requests all returned `Failed to fetch`. Missing host permissions are a confirmed configuration gap; this generic error does not by itself exclude CORS or publisher-specific restrictions. Expanding host permissions and retesting would be a separate change.

### RSC

Automatic proxy request failed with `No PDF link in the article response`. A newly created diagnostic browser page showed the correct article, KYOTO DAIGAKU institutional access indicator and PDF link:

`https://pubs-rsc-org.kyoto-u.idm.oclc.org/bm/article-pdf/10/5/1166/7692068/d1bm01658j.pdf`

Replaying that rendered HTML through the existing parser successfully returned the same PDF URL. Therefore a generic parser inability to recognize this rendered page is ruled out. The original fetched HTML was not captured, so the difference between HTTP response and rendered document remains unresolved. Supplying the observed PDF URL directly to the connector still produced `Failed to fetch`. This establishes a separate download-stage problem; changing link extraction alone is insufficient. No claim is made that a specific cookie, challenge or request-header mechanism is the proven root cause.

### Taylor & Francis

The automatic article path chose `/doi/epdf/10.1080/13543784.2024.2369747`, receiving 40,831 bytes of `text/html` and failing the PDF guard. A supplementary request used the publisher PDF URL exposed by Crossref (`/doi/pdf/...`) through the Kyoto proxy and succeeded. This is a reproducible link-selection failure with a successful alternate PDF route. The automatic workflow has not been fixed in this test turn.

## End-to-end ingestion evidence

New work: `browser-3a8b59d3-1976-4faa-8ca1-8b6e61b0906a`.

- Before the run, this DOI was absent from the database.
- Connector acquisition: 3,678 ms; ingestion timing: 9,818 ms; polled total: 17.641 s.
- Job result `ingested`; `fulltext_source=pdf_ocr`; `embedding_status=ready`; 32 retrieval views.
- MCP `read_paper` in the validation library returned Introduction and substantive `2 Detectors` body text (chunks 9–10), including the actual detector coating, signal subtraction and measurement method.
- This proves acquisition, parsing, index status and MCP source read-back for this sample; it is not a retrieval-quality benchmark.
- The minimal browser request supplied DOI/title, leaving author/year/journal metadata absent and the OA field at its default despite the OA PDF. Metadata enrichment is a separate limitation, not a failed PDF download.

All requests targeted `lib-371478ecf1a3` (Browser Connector Validation 2026-10-18). The active library remains `lib-4dd15ae6c14e` (BNCT Research Map). Successful downloads of already-known DOIs followed deduplication and retained existing extracted text/index; they are not fresh OCR/embedding acceptance tests. Downloaded files were independently checked for identity, and failed HTML responses were not accepted as PDFs. The temporary RSC diagnostic tab was closed.

## Recommended next work

1. Correct Taylor & Francis PDF candidate selection and add a regression fixture for ePDF viewer HTML.
2. Investigate RSC article/PDF response differences using a task-owned temporary page and the established browser-session flow, preserving the no-existing-tab-reuse rule.
3. Decide explicit supported-host and proxy routing policy for ACS/RSC/Taylor & Francis; the successful explicit proxy tests do not change automatic routing.
4. Validate additional confirmed subscription-only examples before claiming broad institutional-access support.

## Local evidence

Evidence directory: `../browser-connector-20261018/` relative to the repository.

- `other-publishers-candidates.json`
- `other-publishers-live.json` — eight initial jobs
- `other-publishers-supplement.json` — four supplementary jobs
- `other-publishers-pdf-validation.json`
- `other-publishers-supplement-pdf-validation.json`
- `rsc-parser-replay.json`
- `other-publishers-final-status.json`

Raw RSC rendered HTML is retained locally for diagnosis and is not part of the repository report.
