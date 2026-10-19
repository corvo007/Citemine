# Domain database integration: acceptance and usage

Validated 2026-10-20 JST. Scope: public-source acquisition, MCP/CLI access, and isolated citation/persistence/restoration. No LLM Deep Research run or DR quality evaluation was performed.

## Delivered behavior

CT.gov now exposes search continuation and preserves the complete API response. `get_trial_details` retains its bounded default summary; explicit `section=raw`, `all`, `protocol`, `eligibility`, `results`, `adverse_events`, or `publications` supports lossless text continuation. Reported confidence levels come from the source instead of assuming 95%.

FDA SPL discovery now exposes `offset`, `pageSize`, and `nextOffset`. Candidate lists remain uncitable until an exact SPL is selected. Selected-label reads preserve all supported sections and the raw response, with text continuation. This change does not introduce record-level FAERS pagination: the existing safety tool returns descriptive aggregates.

Nine sources share `search_database` / `get_database_record` in MCP and DR, plus `domain search` / `domain read` in CLI. DR stores immutable run-local records, carries them through agent handoffs, assembles numbered citations, persists them with report events, and restores the saved content. The frontend renders saved database evidence cards. These mechanical paths were verified without starting a research run.

| Source | Implemented discovery/read scope | Live acceptance sample |
| --- | --- | --- |
| jRCT | Official free-text search, all recruitment states; full public detail table and links | BNCT: 22 hits; native HTML paging for がん: 50 + 50 distinct records; jRCT2051260030 detail |
| PMDA | PDFs linked from an exact official product page; PDF text extraction or page read | Steboronine review: 358 extracted text regions |
| UniProt | Query syntax and taxon filter; full entry JSON | Human SLC7A5 / Q01650 |
| HPA | Gene-symbol lookup; full human gene JSON | SLC7A5 / ENSG00000103257 |
| PubChem | Compound-name lookup; full compound JSON | 4-borono-L-phenylalanine / CID 150315 |
| ChEMBL | Target, molecule, activity, assay, document; typed record IDs | Q01650 target lookup and returned target record |
| Reactome | UniProt accession to pathways; stable pathway record | Q01650 mappings and returned pathway |
| GEO | Entrez GDS discovery with optional taxon filter; SOFT metadata | boron neutron capture therapy / GSE279293 |
| Open Targets | Target identity, target-to-disease associations, paged selected evidence fields | SLC7A5; EGFR/MONDO_0005233 evidence pages 1–50 and 51–100 of 30,754 |

## Completeness and interpretation

- Search `nextCursor` continues discovery with unchanged query, filters and page size. Read `nextCursor` continues the selected text and binds to its identity, content and section. `section=index` lists available database-record sections.
- Open Targets has a separate upstream `nextDataCursor`: pass it as `dataCursor`, omit the previous text cursor, then read that captured page. Text `complete=true` means the current selected page/section is complete, not that all upstream evidence was retrieved. Frozen evidence pages retain distinct identities and can be restored separately.
- Live MCP/CLI reads contact the current upstream record; changed content invalidates a text cursor. DR restoration uses saved records and does not silently replace them with newer data.
- HPA and Open Targets did not supply a release version through these endpoints; their version remains null. Acquisition time is retained. PMDA PDF bytes receive a SHA-256 content version.
- PMDA is targeted URL discovery, not a whole-site drug-name search. GEO reads metadata, not expression matrices. Reactome discovery is accession-based. Open Targets retains the requested GraphQL fields, not every datasource-specific field. PMDA figures/tables require checking the source PDF.
- Database annotations, expression, assay results, association scores, registry status and regulatory documents support different claims. Related database records and their underlying papers are overlapping evidence.

## Verification

- Existing live CT.gov regression: 17/17 passed; FDA regression: 23/23 passed.
- Isolated real-source acceptance: 10/10 passed. jRCT, CT.gov and FDA raw text pages reassemble exactly. jRCT citations remap from E-tags to numbered references; saved query/event references match; restoration with an already-aborted signal reuses the exact frozen record without network access. Wrong-record text cursors are rejected.
- Open Targets: two 50-row evidence pages have distinct row IDs and distinct frozen page identities. Restoring page two requires no network. Reusing its data cursor with a different association is rejected.
- Independent agent: fresh stdio MCP session, 21 initial calls, no implementation inspection. Verified discovery, exact records, FDA candidate choice, continuation and a negative cursor check. Native jRCT upstream paging was verified separately by the primary agent.
- Final-bundle independent follow-up: nine additional MCP calls passed. UniProt exposed 17 section names; two Open Targets data pages were fully reassembled as valid JSON with 50 unique IDs each and no cross-page overlap. Remaining cursor wording feedback was applied after this run.
- Backend/frontend TypeScript checks, changed backend-file ESLint and production frontend/backend builds passed. The frontend's Vite alias mismatch was discovered during build and fixed before deployment. Vite still reports the existing general large-bundle warning.
- Daily bundle rebuilt and daemon restarted after verifying no active query and zero pending connector requests. Fresh CLI guide, jRCT search/index and HPA raw read succeeded. User library, models, indexes, settings and unrelated bridge scripts were preserved.

Raw responses, reusable mechanical acceptance script and independent feedback are under workspace `outputs/domain-integration-20261019/`. This does not establish LLM routing quality, research synthesis quality, or exhaustive coverage of every upstream record.

## Daily CLI examples

Run from the workspace root using the existing launcher:

```sh
outputs/citemine domain guide
outputs/citemine domain search jrct BNCT --page-size 10
outputs/citemine domain read jrct jRCT2051260030 --section raw --max-chars 8000
outputs/citemine domain search uniprot 'gene:SLC7A5' --taxon-id 9606
outputs/citemine domain read uniprot Q01650 --section index
outputs/citemine domain trials BNCT --page-size 10
outputs/citemine domain trial NCT00434954 --section raw
outputs/citemine domain label --params '{"drugName":"metformin","pageSize":10,"offset":0}'
```

Use `--cursor` for search/text continuation, `--data-cursor` for Open Targets evidence pages, and FDA `--params` with `offset` for SPL candidate continuation. `--json` on read returns the complete captured structured record rather than formatted text. MCP names and schemas are discoverable through `tools/list`; `database_guide` explains source-specific query syntax.
