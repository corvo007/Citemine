# Generic HTML and PMC acquisition recovery

Subsequent update: the optional built-in browser rendering branches described below have been retired; see `2026-10-20-browser-fallback-retirement.md`. Europe PMC XML and lightweight PMC HTML remain active.

## Why

JAMA DOI `10.1001/jamaophthalmol.2024.2296` remained abstract-only after acquisition.
An unknown publisher returned before the existing generic Defuddle extraction or PMC fallback.
The PMC XML path accepted only PDF-text JATS, and its HTML fallback invoked browser rendering even when disabled.
Unpaywall supplied a supplementary `-s001.pdf` asset. OA direct constructed a Europe PMC `?pdf=render` URL which search already avoided.

## Changes

- Unknown/API-only publishers with a landing page reach generic HTTP extraction after any configured API strategy.
- PMC fallback runs at most once, independently of publisher strategies and browser configuration. Missing PMCIDs can be resolved by exact DOI lookup.
- Standard JATS and PDF-text JATS are accepted with PMCID identity validation; XML failure falls through to lightweight PMC HTML. Browser rendering remains opt-in.
- Generic Markdown retains leading text and deeper headings. Qualification uses the existing 1,000-word assessment.
- PMC HTML removes reference/associated-data sections and selects the main article body.
- PDF candidates exclude explicit supplementary filenames/paths and the legacy Europe PMC rendering endpoint across direct, race and serial acquisition.
- Search and OA direct share Europe PMC DOI metadata parsing and explicit PDF-link selection. No renderer URL is manufactured from a PMCID.
- HEAD 405/501 permits actual GET validation; other rejection reasons now include HTTP status/content type in logs.

## Validation and deployment (2026-10-20 JST)

- TypeScript check, lint on changed files and backend build passed.
- Existing HTML/body/download-order regression: 18 passed; reference metadata regression: 20 passed.
- Live independent PMC XML: AlphaFold DOI `10.1038/s41586-021-03819-2`, 19 sections, 46,623 Markdown characters, with no publisher URL/DOI or browser provider passed to extraction.
- Live PLOS regression: `10.1371/journal.pone.0309800`, publisher HTML succeeded.
- Live JAMA fallback: publisher request failed, DOI lookup found `PMC11223051`, lightweight PMC HTML succeeded without browser providers.
- Updated `dist/citemine.js`; restarted the existing local daemon on port 3000. Prior bundle retained in workspace outputs/runtime-backups/fulltext-recovery-20261020/.
- Independent MCP user task: search -> ingest -> details -> Methods/Limitations readback passed. Existing paper `online-1792425506286-g-4awb` upgraded in place in library `lib-33696697aeb5`.
- Runtime DB confirms `fulltext_source=html_api`, `embedding_status=ready`, source JAMA fullarticle/2820255. Acquisition trace: fulltext:jamanetwork.com, success, 1,782 ms. This actual run used generic publisher HTML.
- Workspace outputs retain `fulltext-recovery-mcp-feedback-20261020.md`, `fulltext-recovery-regression-20261020.txt`, `pdf-candidate-recovery-20261020.json` and access-comparison evidence.

## JAMA access diagnosis

Fresh backend direct GET returned 403 with `server: cloudflare`, `cf-mitigated: challenge`, title `Just a moment...`, requiring JavaScript/cookies.
In a subsequent sequential comparison: direct GET 403 -> DOI GET (redirecting to the same article) 200 -> direct GET 200. Edge also displayed the article with a FREE badge without manual challenge interaction.
These observations establish conditional challenge responses; they do not identify Cloudflare's exact decision rule or prove which cookie/header changed it.
The old connector message `Publisher verification timed out` comes from waiting for a PDF response; it does not establish that HTML was inaccessible.

## Boundaries / follow-up

No DR test, browser-extension change or model/index migration was performed. Conditional publisher challenges can still occur; PMC and PDF/provider fallbacks remain necessary.
Signed URLs are addressed by common pre-chunk cleaning and verified MCP readback; see `2026-10-20-common-text-cleaning.md`. Image-form tables still need structured extraction, tracked there alongside reader presentation issues.
