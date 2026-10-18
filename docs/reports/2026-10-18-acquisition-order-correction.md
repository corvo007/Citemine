# Acquisition order correction — 2026-10-18

The user's intended order is configured full-text API → HTTP full text → ordinary PDF → browser connector; inside the connector, original publisher access precedes institutional proxy fallback. Local deduplication/content reuse is retained.

Inspection found two actual discrepancies: DownloadStep invoked the connector before ordinary PDF resolution, and the extension preemptively rewrote Nature/Wiley URLs to the Kyoto proxy. These were corrected in Connector 0.3.5 and the daily backend.

## Change

- DownloadStep tries ordinary PDF sources, alternate URLs and downloaders before the connector. A missing URL, exhausted download attempts or an ordinary resolver error can reach the connector. Cancellation stops the chain.
- The connector first tries the supplied original publisher URL, scoped session requests and its established owned-page recovery. Only failure reaches configured Nature/Wiley proxy fallback. It retains the resolved publisher URL when a DOI redirects before failing. Explicit proxy inputs are honored directly without nested proxy retries.
- ScienceDirect retains the already validated new temporary page/session/verification/PDF flow on the original publisher site. Existing user tabs are never enumerated or reused.
- Automatic proxy mapping remains Nature/Wiley only. Other publishers can use explicit proxy URLs; this change does not expand automatic institutional routing.
- Explicit `browser save` enters the connector directly by design. It is not a test of main-chain priority.
- Added the `proxy-fallback` progress phase to the authenticated bridge schema.

## Verification

67 automated regression tests passed, including main-chain ordering, missing/failed PDF sources, resolver exceptions, cancellation, disconnected connector, original-site success without proxy, original-site failure before proxy, DOI redirects, explicit proxy non-recursion, PDF identity and the preserved ScienceDirect session flow. TypeScript checking and backend build passed. Daily backend rebuilt/restarted; extension installed as 0.3.5 with unchanged permissions.

Live original-URL acceptance and preservation checks are recorded in workspace `work/acquisition-order-20261018/`.

Live results from original publisher URLs on 0.3.5:

| Platform | Acquisition seconds | PDF pages | Result |
|---|---:|---:|---|
| ScienceDirect | 7.2 | 4 | Matching DOI; existing record deduplicated |
| Nature | 79.5 | 21 | Matching DOI; existing record deduplicated |
| Wiley | 99.4 | 12 | Matching DOI; existing record deduplicated |

Nature and Wiley both recorded `proxy-fallback` after original-site/session attempts, then completed PDF acquisition. ScienceDirect retained its original-site session flow. These timings include waiting for original-site verification, and are not performance improvements. The 67 controlled tests establish ordering; these live samples establish the deployed routes still function.

The seven previously validated records/index hashes remain unchanged; MCP body readback passed after restart. This task's three live imports all deduplicated. Global counts changed during concurrent ingestion into another library (documented in verification.json), so no global count-preservation claim is made. Connector is paired/connected with zero pending jobs. Source and installed extension files match; ZIP updated to 0.3.5.
