# CiteMine Connector (development build)

Saves papers to a CiteMine library through the user's signed-in Edge/Chrome session. Version 0.4.6 keeps institutional proxy configuration in the extension popup and shares publisher rules across institutions, including self-hosted EZproxy hosts. Available article HTML is sent to the existing backend extractor before trying PDF. Cookies and passwords stay in the browser. Source migrated from the Windows `scripts/extension-poc`; the original snapshot is preserved outside this directory.

## Install once

1. Start CiteMine (`citemine serve --daemon --port 3000`).
2. In Edge, open `edge://extensions`, enable Developer mode, choose **Load unpacked**, and select this directory (the directory containing `manifest.json`).
3. Run `citemine browser pair`, or open CiteMine Settings → Search → Edge / Chrome Connector → Generate pairing code.
4. Open the extension popup and enter the code. The default server is `http://127.0.0.1:3000`. Codes expire after five minutes.
5. If your institution uses EZproxy, open **机构访问**, enter its proxy hostname (for example `example-u.idm.oclc.org`) and click **保存**. An HTTPS origin is also accepted and normalized to its hostname; a self-hosted proxy may include its HTTPS port (for example `ezproxy.example.edu:2443`). Leave empty and save to disable automatic proxy fallback. A login prefix saved by 0.4.1 (`https://<host>/login?url=`) is read as its host; any other saved value the extension cannot use is shown as invalid in the popup and leaves the fallback off until it is replaced. This setting belongs to the browser profile; the desktop app links here rather than storing a second copy.
6. Open a publisher article with full-text access. Choose a library and click **保存到文献库**.

Every save uses the existing body qualification, cleaning, deduplication and embedding pipeline. PDF input additionally uses OCR. HTML below the existing 1,000-word body threshold is rejected without ending acquisition, allowing PDF fallback. The popup reports success only after ingestion completes. Intermediate PDFs are cached under `data/browser-downloads/` for processing; there is no standalone download mode.

## Daily CLI and MCP

```sh
citemine browser status
citemine browser save 'https://www.sciencedirect.com/science/article/pii/S0960894X18302804' --doi '10.1016/j.bmcl.2018.03.075'
citemine browser save 'https://www-nature-com.proxy.example.edu/articles/s41586-026-11115-0' --doi '10.1038/s41586-026-11115-0'
# Add --library LIBRARY_ID to select a library; otherwise the current library is used.
```

MCP tools: `browser_download` always imports and returns a job ID; `browser_download_status` reads connection/import status or cancels a job. The CLI alias `browser download` is retained and also always imports. The optional `ingest` switch has been removed; old HTTP requests with `ingest: false` receive HTTP 400. A job is `done` only after ingestion or duplicate reuse completes; `abstract-only`, failed and cancelled jobs are reported separately. Reconnect the MCP client after updating the backend to discover new tools.

To include the connector in ordinary `ingest_papers` / online acquisition, add **Edge / Chrome Connector** to Download Providers and save. When connected and enabled, it is attempted once after full-text API/HTTP extraction and ordinary PDF sources fail. Existing cross-library reuse retains its earlier order. A disconnected connector is skipped immediately. This provider is not enabled automatically by installation.

The explicit popup / CLI / MCP library-save entry starts directly with the browser, avoiding unrelated acquisition fallbacks.

## Supported access routes

Within each direct or proxy route, HTML from the response or task-owned article page is offered to the backend first. Manual saves can offer the exact user-selected page's DOM. The server checks article identity and uses `extractHtmlContent` plus `assessBodyPresence`; it does not launch the retired built-in browser renderer. Accepted HTML goes to the existing full-text ingestion path without a PDF/OCR round trip. Rejected HTML leaves the PDF/session workflow available. The authenticated `/html` endpoint accepts at most 8 MB; scripts, forms and executable attributes are removed before transmission. Old backend tasks that do not advertise HTML support keep the existing PDF behavior. Import job status exposes `acquisitionFormat` as `html` or `pdf`.

- ScienceDirect with institutional access attached to an already signed-in account.
- Institutional EZproxy access for the publisher families listed below. Configure the host under **机构访问** in the popup. Automatic fallback uses `https://<host>/login?qurl=<encoded publisher URL>` after direct/session access fails; use a host supporting that login route. EZproxy-by-hostname URLs are decoded back to the publisher host for IEEE, ScienceDirect, T&F and SAGE parsing: OCLC-hosted `www-nature-com.<institution>.idm.oclc.org` across institutions, and `<encoded host>.<configured host>` for a self-hosted proxy. A literal hyphen is encoded as `--` (`www-thieme--connect-de` is `www.thieme-connect.de`). Direct access and explicitly opened proxy URLs work with the setting empty. Proxy-by-port and other URL formats are not decoded.
- Publisher PDF links / citation metadata on public HTTPS websites; manifest host permissions cover all HTTP/HTTPS sites.

ScienceDirect acquisition restores the validated publisher-session workflow: create a new temporary article page, wait for its rendered signed PDF link, request it with the browser session, and use a temporary verification window when required. The monitor captures the publisher's final PDF response; the extension then retrieves and uploads the PDF. The request layer includes partitioned/clearance cookies and the article Referer, scoped to extension-origin requests on the target host. These headers are never forced on browser navigations. Existing user tabs are never enumerated or reused for automatic acquisition. Only task-owned pages/windows are closed.

Version 0.3.5 tries the publisher's original site first, including the existing owned-page/session recovery. The configured publisher families use the institutional proxy host from the popup settings only after that route fails. Their returned HTML is parsed with a bundled inert parser. A DOI is resolved before publisher routing. Publisher DOI mismatches and non-PDF responses are rejected. The manual popup reads metadata from the page selected by the user. Interactive login or CAPTCHA may require user action; access is provided by the user's existing publisher/university entitlement.

Version 0.3.0 requests all HTTP/HTTPS host permissions, as requested by the user. This permits publisher and PDF-asset requests without a per-publisher allowlist. Article acquisition still accepts public HTTPS URLs; local/private targets remain rejected. Cookies remain inside the browser and are not exported to CiteMine. Proxy fallback covers the 27 publisher platforms listed below and uses the configured institutional host; explicit proxy URLs remain supported. Failed direct acquisition retries scoped session headers, then a new task-owned article page and verification window. DOI mismatches and cancellation do not trigger fallback. Taylor & Francis ePDF viewer links are normalized to its PDF download route. Broader permissions require browser approval when loading the update.

## Publisher compatibility in 0.3.4

Repeated Dublin Core identifiers are scanned for a valid DOI, including case variants and the `doi:` prefix. HTTPS download links take precedence over insecure metadata, and actual Download PDF links precede generic PDF reader icons. SAGE reader links are mapped to its observed PDF route; eLife Article PDF links are distinguished from Figures PDF links. IEEE article JSON is parsed without executing scripts, and its stamp reader is followed only to a same-origin PDF iframe with the same article number. A mismatching DOI or article number remains an error. Rendered-page inspection reads the available DOM immediately and polls missing metadata instead of waiting for the page to become idle.

Network attempts have an idle deadline so an unresponsive request can reach the established browser fallback. Every received PDF chunk refreshes that deadline; healthy transfers may continue until the task's overall deadline. Slow proxy transfers still need time: a manual save from the popup or the CLI/MCP import allows 240 seconds (a person may be signing in), while the configured download provider used by Deep Research and online search allows 45 seconds per paper, counted from when the extension picks the task up. The broad validation report distinguishes parser failures, short test deadlines, and missing subscription coverage.

## Security / operational boundaries

- Pairing binds a random local bearer token to the extension origin; subsequent polling and uploads require both.
- Only loopback hosts are accepted by the bridge. Webpage origins cannot pair, queue downloads or submit PDFs.
- PDF byte magic is checked (not only Content-Type), with a 100 MB size cap. OCR/body checks happen separately.
- Up to six tasks run at once in the extension; the server decides which to hand out: at most three that are not stalled, one per publisher host, six in all; a task waits up to 180 seconds to be picked up (`docs/plans/2026-11-03-connector-concurrency.md`). Only one verification window is open at a time, and a task that runs beside others opens its article tab behind the current page. Server tasks have leases, timeouts that start when the extension picks the task up, cancellation and atomic file replacement.
- ScienceDirect tasks may open temporary article/verification windows. The default acquisition allowance is 240 seconds, including up to 120 seconds for the rendered link and 60 seconds for verification. Cancellation removes owned pages and temporary rules.
- A PDF for an already indexed DOI reuses the existing record and index, preserving its prior text. Metadata-only records still follow the body-upgrade path. The downloaded PDF is retained in content-addressed storage.
- Jobs are in memory and do not survive daemon restart. Downloaded files do survive; expired jobs cannot upload late.
- Keep Edge running. A sleeping/disconnected extension reconnects via an alarm; startup may take about 30 seconds.
- The Zotero-derived attachment monitor is covered by the included AGPL-3.0 COPYING and THIRD_PARTY.md.

## Build and validation

After changing `articleParser.mjs`, run `node scripts/build-connector.mjs` from the repository root to regenerate `htmlParser.js`. The worker loads `connectorCore.js` once before the parser; the parser bundle must not embed another core that overwrites it. Rendered-page inspection injects the same core into the tab's isolated world before reading metadata. The bundle uses the existing locked `linkedom` dependency; no remotely loaded code is used. Reload the installed extension after copying the updated folder.

Run the regression suites with:

```sh
node --experimental-test-module-mocks --import tsx --test scripts/test-browser-connector.ts scripts/test-connector-direct.mjs scripts/test-connector-proxy.mjs scripts/test-connector-session.mjs scripts/test-browser-pdf-dedup.ts scripts/test-body-presence.ts scripts/test-html-body.ts
```

The suites cover pairing/origin authorization, leases, cancellation, queue identity, upload/import lifecycle, proxy routing, DOI/body qualification, temporary-page cleanup, signed-link selection, scoped session headers, and HTML-to-PDF DOI deduplication. Successful direct-request tests reject tab/window use; ordering tests cover original-site failure before proxy fallback; ScienceDirect tests reject existing-tab enumeration and check owned-page cleanup. Controlled tests are separate from live acceptance in `docs/reports/2026-10-18-browser-connector-live-validation.md`.

Version 0.2.0 was previously installed and paired in Edge; 0.3.0 live validation is recorded separately. Since 0.3.5, ordinary acquisition invokes `browser_extension` only after ordinary PDF acquisition fails; earlier full-text API stages retain priority. The long-poll uses POST to preserve Origin authentication, and closes its socket after each response so daemon restarts do not retain an old process connection.

Live acceptance on 2026-10-18: ScienceDirect DOI `10.1016/j.actbio.2019.01.002` downloaded through the restored browser flow in 6.4 seconds, then entered the validation library as a new `pdf_ocr` record: 13 pages, 4,693,794 bytes, 61 retrieval views, embedding status `ready`. MCP search and body readback passed. The publisher page confirmed Kyoto University institutional access. Earlier Nature/Wiley main-pipeline acceptance remains recorded in the report. These are acquisition checks, not a comprehensive retrieval-quality benchmark.

0.3.0 live acceptance: ACS, RSC and Taylor & Francis article-URL requests succeeded from both canonical and explicit Kyoto-proxy entries, with matching 10/27/5-page PDFs. Existing DOI records followed deduplication. ScienceDirect CLI regression also passed. See `docs/reports/2026-10-18-connector-all-sites-fixes.md` for evidence and route/access limitations.


### Acquisition order (0.3.5)

The ordinary ingestion chain attempts configured full-text APIs/HTTP extraction, then ordinary PDF sources/downloaders, and finally the browser connector. A successful earlier stage does not invoke later stages. Existing local-content reuse/deduplication remains available.

Inside the connector, original publisher access precedes configured institutional proxy fallback. ScienceDirect retains its validated new-page/session/PDF flow on the original site. Explicit proxy URLs selected or supplied by the user are honored directly. Automatic proxy routing is limited to the configured publisher families. Cancellation and paper identity errors do not trigger proxy retries. Explicit `browser save` requests intentionally enter the connector directly, bypassing the main chain.


### Expanded proxy fallback (0.3.6)

Configured platforms: Nature, Wiley, ScienceDirect, Springer, ACS, RSC, Taylor & Francis, Science, PNAS, Cell, Oxford, Cambridge, BMJ, JAMA, NEJM, LWW, SAGE, Karger, Thieme, Frontiers, MDPI, PLOS, eLife, IEEE, IOP, AIP and APS.

For original publisher URLs, the existing direct/session route runs first; failure invokes the configured institution's login URL with the original publisher URL encoded as `qurl`. An empty setting skips automatic proxy fallback. A successful direct acquisition stops before proxy routing. Explicit proxy URLs are honored without another proxy wrapper. Cancellation and identity mismatches still stop the task. The original 0.3.6 release used a fixed Kyoto host; 0.4.1 introduced configuration and 0.4.2 completes the parser/bundle migration. 0.4.3 decodes self-hosted proxy hosts and doubled hyphens, accepts a proxy port, and reads 0.4.1 saved values without replacing acquisition errors. 0.4.4 (2026-10-31): CiteMine has no current library any more, so the popup remembers the library last picked in it. 0.4.5 (2026-11-03): tasks run concurrently (see above). 0.4.6 (2026-11-03): with a proxy configured, a failed direct request goes to the proxy before any browser page or verification window is opened (the window waits for a person; ScienceDirect keeps its session-first route), and the publisher-site browser session is the last resort. Reload the extension for either to take effect.

This update changes only the fallback publisher list and version/docs. No automated tests or live acquisition reruns were performed, as requested. Previous acquisition evidence includes both original-site and explicit-proxy samples; it does not establish proxy entitlement for every listed platform/article (IOP's selected subscription sample remained inaccessible).

### Popup and restart recovery (0.3.7)

The popup separates service connection, the current page and the most recent save. It checks connection every ten seconds, disables saving on browser-internal or unreadable pages, and prevents duplicate clicks while an import is active. The connection badge also retries page inspection. Pairing controls are collapsed during normal use.

Daemon import jobs are held in memory, while the extension's last-job pointer survives restarts. A missing job (HTTP 404) now clears only that obsolete pointer and shows a neutral expired-history notice. It does not clear pairing or remove library papers. Finished jobs stop polling; active jobs continue to show their own progress independently from connection state. An interrupted import is not automatically resumed.

Live Edge verification on 2026-10-19: the existing pairing remained connected after reboot; the previous job returned 404 and the new popup showed the expired-history notice. Edge displayed the updated 0.3.7 version. Site-level extension access was paused on the active ScienceDirect page, so page-reading failure is displayed separately and saving is disabled until access is restored. No publisher acquisition workflow or permissions changed in this update.

### Save feedback independent of popup lifetime (0.3.8)

Publisher acquisition creates task-owned active tabs/windows, which close the extension popup. Save tracking now runs in the service worker. The originating page receives a dismissible progress/result card and the extension action shows a badge/title. Background monitoring survives popup closure, stops on terminal states, and resumes on the existing reconnect alarm after a transient service failure or worker suspension. No additional permissions are required. Reopening the popup still reads the authoritative import job; duplicate reuse is explicitly distinguished from a new import.

Live verification on 2026-10-19: clicked Save on ScienceDirect DOI `10.1016/j.bmcl.2018.03.075`, observed the temporary publisher workflow, and verified the final card on the original page after the popup closed. Job `e519341c-8766-4fb2-9417-4c160a1ec122` finished as `done` with `duplicate`, reusing work `online-1792319194061-0-jdob`. This validates feedback through a real download and duplicate reuse, not a fresh-paper ingestion. JavaScript syntax checks passed.
