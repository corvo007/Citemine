# Regional clinical-trial and marketing-authorisation databases

**2026-11-08: the Chinese sources (ChiCTR / NMPA / CDE) are abandoned by user decision; see `docs/plans/abandoned.md`.**

User request: add EU, China and U.S. trial/marketing records. Chinese databases may be deferred when access is difficult. Prior instruction remains: no LLM DR test.

## Scope and rationale

- Reuse existing ClinicalTrials.gov search/detail for the U.S. NLM registry (worldwide trial coverage); avoid a duplicate trial provider. Location-country selection can use its advanced query syntax.
- Add CTIS and legacy EUCTR together, because their regulatory-era coverage differs. Preserve cross-registration IDs and results/country links.
- Add Drugs@FDA for U.S. approval/application histories, separate from existing SPL labels and FAERS signals.
- Add EMA medicine metadata and the European Commission Union Register for published human-product status and decisions. Retain refused/withdrawn records; exclude orphan-designation-only entries from the human-product lookup.
- Reuse database record schemas, provider registry, MCP/CLI, frozen evidence and citation/restoration. No new embedding/index or paper-ingestion pipeline.

## Verified access constraints

2026-10-20: ChiCTR search returns HTTP 405; NMPA redirects to its data-search host and returns HTTP 412; CDE public search returns HTTP 202 with a JavaScript security challenge instead of trial data. Defer these native sources with explicit capability guidance. Do not register empty providers or replace them silently with CT.gov China records.

EMA's new PMS API is documented publicly but the tested request returns HTTP 401 requiring an Authorization header. Use the official downloadable medicine metadata instead. Union Register publishes a roughly 16.8 MB JSON dataset; cache official bulk data in memory for ten minutes and bind search cursors to the content version. Preserve original data and return upstream errors clearly.

## Verification and status

Five new sources implemented and switched into the daily bundle/daemon. Real queries, pagination, record continuation and 26 mechanical citation/persistence/restoration checks passed. Existing CT.gov/FDA regression checks passed 40/40. Independent MCP acceptance exercises the daily launcher; results and coverage boundaries are recorded in [the integration report](../research/2026-10-20-regional-database-integration.md).

No DR synthesis run, no remote push, no user-library/index modification. Chinese sources remain deferred pending a usable official query route; EU national registers and separate CBER/Purple Book coverage remain outside this batch. Any future expansion should preserve these explicit coverage boundaries.
