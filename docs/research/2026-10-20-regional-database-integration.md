# Regional trial and medicinal-product database integration

Date: 2026-10-20. Scope: official public EU/U.S. clinical-trial and human-medicine records, with Chinese sources assessed and deferred where access is blocked. No LLM Deep Research run was performed.

## Available sources

| Region | Source and entry point | Implemented content | Coverage boundary |
| --- | --- | --- | --- |
| U.S./worldwide | Existing ClinicalTrials.gov `domain trials/trial` and dedicated MCP tools | Structured search, native pagination, protocol/results detail and full JSON continuation | NLM registry includes worldwide studies. Recruitment country, sponsor country and regulator are distinct. |
| U.S. | `drugsfda` | Drug/ingredient/sponsor/application search; products, submission history, statuses/dates and document links | SPL/NDC listing is separate from approval. Some applications have tentative or discontinued states. Not a complete CBER/Purple Book replacement. |
| EU/EEA | `ctis` | Native search and pagination; full public trial JSON, including posted results and document metadata when present | Trial authorisation is not marketing authorisation. Unpublished/redacted data and linked PDF text are unavailable. |
| EU/EEA legacy | `euctr` | Trial search, country protocol or results text, and links to other country/results pages | Search CTIS too; cross-registered/transferred records may be the same trial. HTML text extraction does not preserve table layout. |
| EU | `ema` | Human-medicine metadata from the official centralised-procedure dataset | Includes refused, withdrawn and other application states. EPAR/product-information PDF contents are not fetched. |
| EU | `eu_union` | Human-product records and published decision/status metadata from the Commission | Orphan-designation-only rows excluded. Does not enumerate all national authorisations; linked annex text is not fetched. |

Database sources use `search_database` / `get_database_record` in MCP, `domain search/read` in CLI, and the existing frozen domain-evidence pipeline in DR. DR integration is wired and mechanically verified; narrative-generation quality was not evaluated.

## Access and implementation evidence

- CTIS: the public portal's POST `/ctis-public-api/search` and GET `/ctis-public-api/retrieve/{EU-CT-number}` returned real public JSON. The public search contract is an operational dependency, not a guaranteed versioned API contract. [Portal](https://euclinicaltrials.eu/search-for-clinical-trials/), [EMA full-trial-information guide](https://www.ema.europa.eu/en/documents/other/clinical-trial-information-system-ctis-public-portal-full-trial-information_en.pdf). Endpoint discovery also checked the author's [MCP EU CTIS implementation](https://github.com/pipeworx-io/mcp-eu-ctis); no third-party code was installed or executed.
- EUCTR: real protocol `2008-004751-30/FI` and posted results `2013-000432-10/results` were read. Explicit no-match pages and native `&page=2` links require separate parsing from result rows. [Official search](https://www.clinicaltrialsregister.eu/ctr-search/search?query=boron).
- Drugs@FDA: `/drug/drugsfda.json` returned application, product and submission records. Exact NDA/ANDA/BLA identifiers are retained. [API documentation](https://open.fda.gov/apis/drug/drugsfda/how-to-use-the-endpoint/), [data interpretation](https://open.fda.gov/apis/drug/drugsfda/understanding-the-api-results/).
- EMA: the official downloadable JSON returned 2,754 total human/veterinary rows in the observed release; this adapter selects human rows. Its release timestamp was `2026-10-19T06:02:20Z`. The separately tested PMS public API returned 401 requiring authorization, so the implementation uses the downloadable dataset. [Download documentation](https://www.ema.europa.eu/en/scientific-guidelines/download-website-data-json-data-format), [dataset](https://www.ema.europa.eu/en/documents/report/medicines-output-medicines_json-report_en.json).
- Union Register: the official 16.8 MB JSON returned 6,471 rows, including 2,646 Human, 501 Veterinary and 3,324 Orphan designation rows in the observed snapshot. Filter by `Type`, not URI prefix: some Human records have `ho...` IDs. [Register](https://ec.europa.eu/health/documents/community-register/html/index_en.htm), [dataset](https://ec.europa.eu/health/documents/community-register/ods/ods_products.json).

EMA and Commission datasets are cached in memory for ten minutes. Cold downloads may take about a minute. SHA-256 content versions bind search cursors; changed releases require restarting the search. Existing per-record text cursors bind record, section and content. Returned record JSON retains all captured fields, not just summary fields.

## Chinese sources deferred

Observed from this machine on 2026-10-20: [ChiCTR search](https://www.chictr.org.cn/searchproj.html) returned 405; [CDE drug-trial search](https://www.chinadrugtrials.org.cn/clinicaltrials.prosearch.dhtml) returned 202 with a JavaScript security challenge; [NMPA data search](https://www.nmpa.gov.cn/datasearch/home-index.html) redirected to its data-search host and returned 412. These observations concern automated query access, not general website availability.

No empty Chinese provider is registered. The capability guide explicitly says these sources are deferred. ClinicalTrials.gov records with Chinese locations can supplement a search but cannot establish complete native Chinese trial or approval coverage.

## Usage

Use the normal `outputs/citemine` launcher from the workspace root:

```sh
outputs/citemine domain guide
outputs/citemine domain search ctis pembrolizumab --page-size 2
outputs/citemine domain search euctr boron --page-size 1
outputs/citemine domain read euctr 2013-000432-10/results --section raw
outputs/citemine domain search drugsfda semaglutide --page-size 2
outputs/citemine domain read drugsfda NDA209637 --section raw
outputs/citemine domain search ema semaglutide --page-size 2
outputs/citemine domain read ema EMEA/H/C/004174 --section index
outputs/citemine domain search eu_union Ozempic
outputs/citemine domain read eu_union h1251 --section raw
outputs/citemine domain trials 'AREA[LocationCountry]United States' --params '{"intervention":"pembrolizumab","pageSize":2}'
```

Search `nextCursor` requires the same source, query, filters and page size. Record `nextCursor` requires the same source, ID and section. `section=index` discovers exact fields; `section=raw` continues the captured structured payload. Complete text means the requested record/section has been returned; it does not mean linked documents or an entire regional database have been downloaded.

## Verification

Evidence files and real source responses are in workspace `outputs/regional-databases-20261020/`. This directory is excluded from the source commit. Test-only persisted query/event records live in its isolated state directory; the daily paper library was not used for test insertion.

- All five new sources: real search, distinct next-page records where available, and exact-ID detail retrieval; explicit no-result behavior checked.
- Existing sources: ClinicalTrials.gov 17/17 and openFDA/RxNorm 23/23 live checks passed.
- U.S. location query returned 1,841 pembrolizumab matches in the observed response; the selected full record `NCT03769467` listed United States. Counts are time-dependent and are not test invariants.
- Mechanical verification: 26/26 checks passed, including all five full-raw reassemblies, wrong-record text cursors, five numbered references, query/event snapshot equality, restoration with an already-aborted network signal, identical restored text/citations, explicit EUCTR zero results, native cross-page disjointness and wrong-query cursor rejection.
- Daily CLI search/read passed for Drugs@FDA and Union Register. A further read of Union Register `ho27659` returned Aduhelm, Type=Human, Status=Refused, confirming refused human records survive filtering. The documented U.S.-location CLI query also ran successfully.
- Backend/frontend type checks, changed-source ESLint and bundle build passed. The daily daemon was restarted while idle; the existing paired browser connector reconnected with zero pending tasks.
- Independent black-box MCP acceptance: 32 calls, 31 successful responses and one expected HTTP 400 for a mismatched cursor, no unexpected failures. All five sources passed search/read/pagination. EUCTR native pages returned 20 + 20 distinct trials; the existing UniProt search/read also passed. Four sources' full raw payloads were reassembled through MCP; CTIS raw continuation and status/results sections passed, with full CTIS reassembly covered by the separate mechanical check.
- Acceptance follow-up: the guide now explicitly states EUCTR's native 20-row page limit. Large CTIS `authorizedApplication` sections can require many continuation calls; nested-field navigation is not implemented. This is a usability limitation, not missing captured payload.
