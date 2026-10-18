# Broad publisher Connector validation — 2026-10-18

Status: live acceptance completed; one article-level entitlement blocker remains.

Follow-up: the user identified an acquisition-order discrepancy after this test. Version 0.3.5 moves the connector after ordinary PDF download and changes Nature/Wiley routing to original-site-first, proxy-on-failure. The results below remain the historical 0.3.3/0.3.4 sample evidence; see `2026-10-18-acquisition-order-correction.md` for the follow-up validation.

## Scope and interpretation

Twenty additional platforms were selected: Science/AAAS, PNAS, Cell.com, Oxford, Cambridge, BMJ, JAMA, NEJM, LWW, SAGE, Karger, Thieme, Frontiers, MDPI, PLOS, eLife, IEEE, IOP, AIP and APS. All twenty original DOIs were absent from the database before this task. An additional IOP OA control and seven previously successful publisher examples extend the scope to 28 distinct DOIs across 27 platforms.

Fourteen original samples were selected as subscription candidates using their publisher/standard-license metadata and absence of a Creative Commons Version-of-Record license. That is a sampling rule, not proof that every such paper required payment. PNAS, Cell, Frontiers, MDPI, PLOS and eLife samples carry CC licenses. IEEE's browser article metadata explicitly identified the sample as non-OA with institution-authorized full-text access. Several other publisher pages displayed Kyoto access. An unauthenticated HTTP 403 was never counted as evidence of a paywall.

Subscription candidates used explicitly supplied Kyoto-proxy article URLs. OA samples used original-site entries. Cell.com was tested with an official PDF URL; this does not establish Cell article-page PDF discovery. Other entries supplied article URLs. Automatic Kyoto rewriting still applies only to the previously configured Nature/Wiley cases; other proxy tests here supplied an explicit Kyoto-proxy URL. This task does not establish automatic DOI-to-proxy routing for every publisher. Browser extensions already installed in the profile can redirect navigation, so a canonical entry is not proof of a wholly proxy-free network path.

All imports target the separate validation library `lib-371478ecf1a3`. The active BNCT library is `lib-4dd15ae6c14e`. Existing records and indexes are preserved by the ordinary DOI deduplication path. The tests exercise the browser import API, real PDF files, the shared ingestion/index pipeline and selected MCP body readbacks; they are not a retrieval relevance benchmark or an estimate of publisher-wide success probability.

## Final outcome

Across 27 platforms and 28 distinct DOIs, 27 samples completed PDF acquisition and ingestion/deduplication. The original IOP subscription sample remains inaccessible in the current session; its same-journal OA control succeeded. Twenty papers absent before the task were newly ingested into the validation library. All seven previous publisher samples passed on the installed 0.3.4 extension.

The 27 successful PDF samples each contain the requested DOI in the first two pages, have substantive extracted text, and map to a ready database record with retrieval views. The seven pre-existing work records, content hashes and ordered retrieval-view hashes are unchanged. The active BNCT library is unchanged. Fifty-six automated regression tests passed. Installed unpacked files are byte-identical to source, and the ZIP package was updated to 0.3.4.

Timing is acquisition-only / total including ingestion, in seconds. The final broad pass spans 0.3.3 and 0.3.4 as shown; all earlier successes were not retested again after the final narrow IEEE/page-timing changes. Browser/network caches were warm for repeated samples. These times are operational observations, not a controlled performance comparison.

### New-platform samples

| Platform | DOI | Route | Version | PDF pages | Body/index views | Acquisition / total (s) |
|---|---|---|---|---:|---:|---:|
| Science | `10.1126/science.adu9904` | kyoto-proxy | 0.3.3 | 13 | 54 | 67.3 / 68.2 |
| PNAS | `10.1073/pnas.2409557122` | direct | 0.3.3 | 12 | 45 | 2.9 / 4.0 |
| Cell | `10.1016/j.cell.2025.09.001` | direct | 0.3.3 | 36 | 147 | 0.1 / 2.0 |
| Oxford | `10.1093/brain/awaf473` | kyoto-proxy | 0.3.3 | 13 | 65 | 79.0 / 80.2 |
| Cambridge | `10.1192/bjp.2025.33` | kyoto-proxy | 0.3.4 | 2 | 17 | 24.0 / 24.1 |
| BMJ | `10.1136/jnnp-2025-337218` | kyoto-proxy | 0.3.3 | 10 | 49 | 100.6 / 126.4 |
| JAMA | `10.1001/jama.2025.20841` | kyoto-proxy | 0.3.3 | 11 | 74 | 51.2 / 52.4 |
| NEJM | `10.1056/nejmoa2506765` | kyoto-proxy | 0.3.3 | 13 | 89 | 18.1 / 20.1 |
| LWW | `10.1097/sla.0000000000006952` | kyoto-proxy | 0.3.3 | 7 | 34 | 21.3 / 22.1 |
| SAGE | `10.1177/09567976251400331` | kyoto-proxy | 0.3.3 | 15 | 64 | 36.6 / 64.3 |
| Karger | `10.1159/000550192` | kyoto-proxy | 0.3.3 | 11 | 79 | 106.5 / 108.3 |
| Thieme | `10.1055/a-2764-8938` | kyoto-proxy | 0.3.3 | 7 | 74 | 23.3 / 40.1 |
| Frontiers | `10.3389/fonc.2025.1711402` | direct | 0.3.4 | 14 | 71 | 0.1 / 2.0 |
| MDPI | `10.3390/pharmaceutics18010054` | direct | 0.3.4 | 40 | 74 | 1.9 / 2.0 |
| PLOS | `10.1371/journal.pmed.1004651` | direct | 0.3.4 | 15 | 95 | 0.9 / 2.0 |
| eLife | `10.7554/elife.96987` | direct | 0.3.3 | 20 | 63 | 1.9 / 42.2 |
| IEEE | `10.1109/tmi.2025.3585088` | kyoto-proxy | 0.3.4 | 13 | 81 | 114.9 / 154.6 |
| IOP subscription | `10.1088/1361-6560/ae2aa5` | Kyoto proxy | 0.3.0 diagnostic | — | No import | Access unavailable |
| AIP | `10.1063/5.0302909` | kyoto-proxy | 0.3.3 | 15 | 78 | 95.5 / 124.4 |
| APS | `10.1103/dyk7-47hw` | kyoto-proxy | 0.3.3 | 13 | 64 | 162.4 / 200.9 |
| IOP-OA-control | `10.1088/1361-6560/ae2db6` | kyoto-proxy | 0.3.3 | 18 | 71 | 49.2 / 102.5 |

### Previously working platform regression

| Platform | DOI | Version | PDF pages | Acquisition / total (s) | Outcome |
|---|---|---|---:|---:|---|
| ScienceDirect | `10.1016/j.bmcl.2018.03.075` | 0.3.4 | 4 | 9.5 / 10.2 | Duplicate; existing record/index preserved |
| Nature | `10.1038/s41586-026-11115-0` | 0.3.4 | 21 | 10.2 / 12.1 | Duplicate; existing record/index preserved |
| Springer | `10.1140/epjp/s13360-025-06149-8` | 0.3.4 | 7 | 1.1 / 2.0 | Duplicate; existing record/index preserved |
| Wiley | `10.1002/mas.70021` | 0.3.4 | 12 | 52.0 / 52.2 | Duplicate; existing record/index preserved |
| ACS | `10.1021/acs.accounts.9b00106` | 0.3.4 | 10 | 3.6 / 4.0 | Duplicate; existing record/index preserved |
| RSC | `10.1039/d1bm01658j` | 0.3.4 | 27 | 15.9 / 16.1 | Duplicate; existing record/index preserved |
| TaylorFrancis | `10.1080/13543784.2024.2369747` | 0.3.4 | 5 | 2.2 / 4.0 | Duplicate; existing record/index preserved |

## Findings and changes

- **Science:** two `dc.Identifier` fields contain a local article code and the DOI. Selecting the first field rejected the correct article. The parser now selects a syntactically valid DOI across repeated/case-varied Dublin Core fields. Its generic PDF icon leads to a reader; actual Download PDF links take precedence. Wrong DOI values remain errors.
- **SAGE:** PDF/EPUB links point to `/doi/reader/` or its reader variants. A publisher-scoped canonical/proxy normalization selects the observed `/doi/pdf/` route, without choosing supplementary PDFs.
- **Thieme and APS:** metadata supplies an HTTP PDF URL even though the page provides a working HTTPS download link. Insecure/invalid candidates are skipped. The generic exact `PDF` label is supported, while Figures PDF is excluded.
- **eLife:** lower-case `dc.identifier` contains a canonical `doi:` value; the first DOI anchor instead identifies a numbered version. The canonical metadata is read and normalized, and Article PDF is distinguished from Figures PDF. This is not a general license to strip DOI version suffixes.
- **IEEE:** article metadata is held in a JSON assignment in script text. The parser reads the JSON without executing scripts and checks the article number against the URL. Its raw PDF path redirects to an HTML stamp reader. The reader's same-origin `stampPDF/getPDF.jsp` iframe is followed only when the article numbers agree; unrelated frames and wrong article numbers are rejected.
- **Rendered-page timing:** page inspection now uses `injectImmediately: true` and retains its existing metadata polling. This avoids unnecessarily waiting for `document_idle` when a publisher page already contains useful metadata. The Chromium behavior is documented in the [official scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting). This is a timing hardening change; live Cambridge/IEEE retries are recorded separately.
- **Network idle handling:** an unresponsive direct/session attempt can now reach the existing browser fallback before the entire task deadline expires. Received PDF bytes refresh the idle timer, so a healthy slow transfer is not rejected merely for exceeding 20 seconds. Cancellation still terminates the attempt and cleans temporary rules/pages.

The existing new-temporary-page / authenticated-session / verification-window workflow remains. Automatic acquisition does not enumerate or reuse user article tabs. Permissions and cookie handling were not broadened in this task. Source, generated parser bundle and installed package are verified at completion.

## Timeout diagnosis versus parser fixes

The first round used a deliberately short 75-second acquisition allowance and produced 11 successes and 9 failures. BMJ and AIP subsequently succeeded when allowed more time. Server phase logs show long PDF-transfer periods followed by successful upload, not a missing PDF link. Their success must not be credited as proof of a parser fix or faster transfer.

Final broad tests use 180 seconds for acquisition, with ingestion tracked separately. The ordinary CLI/MCP import and the configured daily extension provider already allow 240 seconds; that setting was not changed. This task changed code, cache/session state and test time limits, so its timing differences are not a controlled speed comparison. Intermediate retries stopped to load fixes are marked cancelled and excluded from publisher-failure counts.

## IOP subscription boundary

The selected subscription paper `10.1088/1361-6560/ae2aa5` displays this message even at its Kyoto-proxy URL: “The computer you are using is not registered by an institution with a subscription to this article.” The reason established here is missing access in the current session for this article, not a claim that Kyoto has no IOP subscription at all.

The same-journal OA control, `10.1088/1361-6560/ae2db6`, downloaded and completed fresh ingestion. This separates a functioning IOP download route from entitlement for the blocked paper. The blocked subscription sample is not counted as a successful download.

## Verification boundaries

PDF verification checks page count, meaningful extracted text, and the requested DOI in the first two pages. Database verification checks the matching work, validation-library membership, ready embedding status and nonzero retrieval views. Selected PNAS, Oxford, BMJ, SAGE and IEEE substantive body passages have also been read through MCP. ScienceDirect was additionally re-imported through the daily CLI and correctly deduplicated. MCP acquisition itself was not separately exercised in this round.

Browser import tests supplied title/DOI rather than full bibliographic metadata. Some saved titles contain publisher-page suffixes and author/year/journal fields can be absent; successful full-text ingestion does not imply complete bibliography enrichment. Existing corpus identity/formatting issues outside these samples were not modified.

## Evidence

Workspace evidence: `work/browser-platforms-20261018/` (relative to the task workspace, one level above the repository's `work` parent).

- `selected.json`, `crossref-candidates.json`, `existing-candidates.json`: selection and baseline inventory.
- `matrix-v030.json`: all 20 first-round jobs, including failures.
- `matrix-v031.json`, `matrix-v032.json`: diagnostic retries, including explicitly cancelled runs.
- `matrix-v033-final.json`, `matrix-v034-final.json`, `final-summary.json`: broad live results, versions and consolidated sample outcomes.
- `rendered-diagnostics.json`, `ieee-viewer-diagnostic.json`: minimal publisher DOM evidence without session credentials.
- `iop-access-unavailable.png`: subscription-block message.
- `pdf-db-verification.json`: PDF identity/body and database checks.
- `mcp-readback.json`, `mcp-readback-bmj-sage.json`, `mcp-readback-ieee.json`: substantive body readback.
- `cli-sciencedirect-034.txt`: daily CLI import/deduplication acceptance.
- `regression-db-before.json`, `regression-db-after.json`: existing-record/index preservation verification.
- `connector-034-installed.png`: installed/enabled version proof.
- `tests-034.txt`: unit/integration regression output.
- `connector-030-baseline/`: preserved pre-change extension source.
