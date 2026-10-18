# Full-text channel audit: current Mac runtime

2026-10-18. Checked live settings, provider code, historical local logs and bounded network probes. No settings, papers, model configuration or production code were changed. Results describe this machine/network/account and sampled articles, not global provider uptime or corpus-wide success rates.

| Channel | Current evidence | Assessment |
| --- | --- | --- |
| Elsevier API | Existing key + institution token; production parser retrieves 60,739 and 78,810 characters with body sections for two configured-corpus DOIs | Working for both samples; not universal subscription coverage |
| Springer Nature OA JATS API | Production parser retrieves 53,935 and 36,436 characters with body sections from one Nature Communications and one BMC article | Working; current endpoint is OA content, not all paid Springer/Nature articles |
| PMC / Europe PMC | Two XML requests return 200 and parse into 46,265 / 28,208 characters; HTTP HTML extraction also succeeds for both | Source working; see routing qualification below |
| arXiv | Two PDF requests return actual PDF bytes; ar5iv HTML extraction returns 172,338 characters for one article | Working for samples |
| Publisher HTML | PLOS, Nature and Frontiers samples yield substantial extracted text | Working for samples; no universal publisher guarantee |
| MDPI HTTP HTML | One stored-corpus article produces no extracted body; follow-up request returns 403 | Current direct path blocked for this sample |
| Wiley TDM | Current token retrieves actual PDF bytes for `10.1002/med.70060`; `10.1002/anie.201309464` returns 403 | Partially working; failure reason not isolated between entitlement and blocking |
| Unpaywall | Both API calls return 200; Nature article has one PDF location, PLOS article has zero despite OA=true | Discovery service working; links and actual download availability are separate |
| Sci-Hub | User-requested all-mirror retest of `10.1021/acs.molpharmaceut.0c00478` finds eight working DOI pages and PDF links; one complete PDF verified | Working for this article via multiple mirrors; default resolver can miss available mirrors |
| Browser fallback | Patchright Chromium installed; general HTML browser fallback disabled; download provider list contains only `fetch` | Installed capability is not an active download fallback |

## Sci-Hub detail

The code contains `.ru`, `.se`, `.box`, `.ee`, `.ren`, `.vg` and `sci.bban.top`. It ranks mirrors and races only the top three per request. A failed race activates a provider-wide cooldown of five minutes initially, growing to thirty minutes. The message “All mirrors failed” therefore describes the selected race, not a fresh test of every configured mirror. Source scoring and cooldown state in the audit process are isolated from the running daemon.

Bounded direct DOI-page requests: `.ru` and `.box` redirect to `.jp` and return verification HTML; `.se` fails at the connection layer; `.ee/.ren/.vg` initially return HTML without an identified PDF iframe and one later `.ee` request returns 403. The relay's `/{doi}` route returns 404; that does not test every `/pdf/...` URL. Fresh production probes of `10.1371/journal.pone.0021659` and `10.1021/acs.molpharmaceut.0c00478` return no URL. Historical logs contain four Sci-Hub URL-resolution wins, including links hosted by the relay; URL-resolution wins are not independently verified full downloads.

## Follow-up: additional mirror candidates

The current [Sci-Hub `.su` homepage](https://sci-hub.su/) links `.su`, `.st`, `.red`, `.box` and `.ru`. The first three are absent from the project's current fallback list; this establishes candidates omitted by the project, not newly registered domains. The `.jp` redirect target is also not an explicit fallback.

Local probes on 2026-10-18: `.su` and `.st` DOI paths return 403 DDoS-Guard through both ordinary HTTP and the project's shared HTTP client; their `www` variants redirect to `.jp` and return a robot-verification page. `.red` and its `www` variant return 502. `.jp` homepage loads, but the DOI path returns verification HTML without a PDF link. Third-party `.al`, `.mk` and `.in` load proxy/search pages, with no PDF links for the tested DOI path. None is demonstrated as a working new automated source in this bounded test. Production mirror configuration is unchanged.

Additional raw records: `new-mirrors.json`, `new-mirrors-production.json` and `www-mirror-results.json` in the private audit folder. A homepage accessible through the web research service does not establish access through the Mac's production HTTP downloader.

## Corrective retest using the user's selected DOI

The earlier mirror-discovery test used `10.1371/journal.pone.0021659`. At the user's request, all 16 candidate hosts were directly tested with `10.1021/acs.molpharmaceut.0c00478` using the shared production HTTP client, without the resolver's three-mirror limit or global cooldown. This supersedes the broad interpretation that no currently usable mirror was found.

- Working DOI pages with correct article titles and PDF links: `sci-hub.jp`, `www.sci-hub.su`, `sci-hub.ee`, `sci-hub.ren`, `sci-hub.vg`, `sci-hub.al`, `sci-hub.mk`, `sci-hub.in`. All linked PDF probes return 200 or 206 with PDF magic bytes.
- `.su`, `.st` and `www.sci-hub.st` return 403 DDoS-Guard; `.ru` and `.box` return robot-verification pages; `.red` returns 502; `.se` has a connection error.
- `sci.bban.top/{doi}` returns 404, while `https://sci.bban.top/pdf/10.1021/acs.molpharmaceut.0c00478.pdf` returns the actual PDF. A DOI landing route and a direct PDF route must be tested separately.
- The full relay PDF is 1,103,732 bytes / 10 pages. Text extraction and visual inspection of its first page confirm the exact DOI and title. It is an ACS Just Accepted Manuscript dated 26 August 2020, not a claim about the final typeset version.
- The default fresh resolver can fail on `.ru/.se/.box` and enter global cooldown before reaching working `.ee/.ren/.vg`. That is a dispatch-coverage limitation, not evidence that the article is absent. This read-only retest changes no production configuration or code.

Raw evidence: `historical-doi-all-mirrors.json`, `historical-relay-pdf.json`, `verified-paper.json`, and `verified-0c00478.pdf` in the private audit folder. Other DOI coverage and long-term mirror stability remain unmeasured.

## Routing qualifications

The production PMC XML recovery currently passes `requirePdfText=true`, accepting special PDF-text JATS bodies. Both ordinary XML samples are intentionally rejected by that gate even though their bodies parse in the general parser; the normal HTML route remains available. This is an application routing restriction, not a dead Europe PMC service. The general browser flag does not disable the separate PMC-specific browser fallback call.

Only `fetch` is enabled for PDF downloading. Thus an OA link may be discovered successfully and still return 403 or a login/challenge HTML page at download time. Historical records show this with Science Advances, AACR, Nature and Wiley links. These individual failures do not establish that all articles from those publishers are unavailable. Browser-authenticated university access is not automatically inherited from the user's ordinary browser by this configured HTTP downloader.

Private raw artifacts: `../fulltext-channel-audit-20261018/` relative to this repository, including `live-results.json`, `network-results.json`, `followup-results.json` and `scihub-historical-probe.json`. Credentials were used in memory and excluded from saved results. Body-size checks and PDF signatures establish retrieval for the samples; the audit does not certify complete figures/tables or scientific extraction accuracy.
