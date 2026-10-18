# Separate content availability from index readiness and relevance

Status: implemented after the user's subsequent authorization. The binary body-presence gate and PDF-source download failover are covered in `../reports/2026-10-18-body-presence-fix-validation.md`. The deprecated browser fallback stays disabled. The notes below preserve the original pre-change diagnosis and scope; their earlier authorization limits have been superseded.

## Observed implementation

- `Services/Library/PaperRepository.ts` maps `fullTextAvailable` from `embeddingStatus === 'ready'`. `EmbeddingWriter` sets that status after vector writes, so it proves index readiness rather than document completeness.
- `Providers/FullText/FullTextExtractor.ts` requires at least 5,000 characters and `hasArticleBody`. This is a structural gate, not a completeness certificate. It does not prove all original sections, tables or figures were retrieved.
- The PDF downloader checks HTTP success, nonempty bytes and PDF signature. It rejects HTML masquerading as PDF, but it does not establish that a genuine PDF contains more than an abstract.
- `ingestPaperCore` requires usable projected regions but has no body-presence gate. An isolated replay now reproduces the one-page abstract PDF being indexed and labeled full text by the deployed HTTP/CLI entry. The daily library was not used for this replay.
- Search metadata fallback is explicitly emitted as `[Abstract only]` with `fullTextAvailable=false`; regular retrieved contexts are emitted with `fullTextAvailable=true`. MCP list/detail output consumes these flags.
- Structural evidence filters remove some headings, placeholders and reference fragments. They do not classify semantic relevance. Embedding/reranking ranks relevance; the earlier generative evidence checker is not enabled by default.
- Some source-specific identity checks exist (e.g. PMCID in XML), but there is no uniform final DOI/title/content identity check across all acquisition routes.

## Required design before claiming reliable classification

Keep the user's binary rule: usable body present versus `abstract-only`. No-body content must not enter the evidence/keyword/vector indexes. Store index readiness independently. Do not introduce the previously proposed multi-state completeness classifier.

Assess OCR regions before projection: the captured abstract is already correctly labeled `Abstract`, but that label is absent from the stored object representation. Exclude front matter as well; authors and affiliations can be labeled `Text`. Do not require fixed English headings, because the successful ACS PDF has none recognized as section headers. Retain a diagnostic reason and propagate the binary result through library metadata, retrieval contexts, CLI/MCP and DR.

The isolated run covers a real abstract PDF, substantive Elsevier API bodies, a full ACS PDF and rejected HTML masquerading as a PDF. A subsequent real ScienceDirect preview captured through the in-app browser is rejected by the HTTP parser's word threshold but accepted by the browser extraction function and content gate in an offline DOM replay (6,686 characters). That browser fallback is disabled in daily settings. Explicit snippets, duplicated parent/child extraction and non-body length inflation are now observed failure cases. Use the captured preview as a negative control and add genuine short/heading-free articles to check false exclusions. No production source, index or settings changes are authorized by this investigation.

Track the separate PDF-source failover defect: URL-race resolution aborts remaining providers before the chosen download is validated; a resolver-selected URL that returns HTML has no general source retry in `DownloadStep.tryDownload`. The Wiley sample fails through the selected Unpaywall URL while a separate Wiley TDM probe downloads a PDF. Proposed scope, pending implementation authorization: retain or resume remaining source candidates after download/content rejection, avoid retrying the same failed URL, and preserve cancellation/time limits. Successful URL resolution alone must not end acquisition. The direct Wiley probe verifies PDF bytes, not body completeness.

Evidence pointers: `docs/reports/2026-10-18-paywalled-2025-fulltext-check.md`, `src/Lib/EvidenceViewPolicy.ts`, `src/Services/Query/EvidenceBuilder.ts`. No production source, index or settings change was made by this audit.
