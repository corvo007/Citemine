# Separate content availability from index readiness and relevance

Status: audited, not implemented. User asked whether the current system distinguishes abstract-only, irrelevant content and full text. Scope of this turn is diagnosis. This is a cross-layer change rather than a provider-only fix.

## Observed implementation

- `Services/Library/PaperRepository.ts` maps `fullTextAvailable` from `embeddingStatus === 'ready'`. `EmbeddingWriter` sets that status after vector writes, so it proves index readiness rather than document completeness.
- `Providers/FullText/FullTextExtractor.ts` requires at least 5,000 characters and `hasArticleBody`. This is a structural gate, not a completeness certificate. It does not prove all original sections, tables or figures were retrieved.
- The PDF downloader checks HTTP success, nonempty bytes and PDF signature. It rejects HTML masquerading as PDF, but it does not establish that a genuine PDF contains more than an abstract.
- `ingestPaperCore` requires usable projected regions but has no common abstract-only/partial-document classification before indexing. A genuine one-page abstract PDF has a possible path to an index-ready/full-text label. The specific recent abstract PDF has not been ingested as part of this audit; no production mislabel is claimed as experimentally reproduced.
- Search metadata fallback is explicitly emitted as `[Abstract only]` with `fullTextAvailable=false`; regular retrieved contexts are emitted with `fullTextAvailable=true`. MCP list/detail output consumes these flags.
- Structural evidence filters remove some headings, placeholders and reference fragments. They do not classify semantic relevance. Embedding/reranking ranks relevance; the earlier generative evidence checker is not enabled by default.
- Some source-specific identity checks exist (e.g. PMCID in XML), but there is no uniform final DOI/title/content identity check across all acquisition routes.

## Required design before claiming reliable classification

Store index readiness independently from observed content coverage. Apply a shared acquisition/ingestion assessment to both HTML/XML and PDF-derived content, with distinct states for abstract-only, partial body, body verified, invalid/wrong document and uncertain. Define “verified” narrowly from evidence; presence of body text does not prove every source component is complete.

Retain reasons and source measurements, support honest unknown states, and propagate the assessment consistently through library metadata, retrieval contexts, CLI/MCP and DR. Keep query-specific relevance separate: a complete article can still be irrelevant to a question, while an abstract can answer a limited question.

Validate with the recently captured one-page abstract PDF and its full XML body, wrong-article PDFs, challenge/login pages, genuine short articles and incomplete extracts. Preserve originals, use an isolated copy, and assess source diversity/false exclusion before adopting semantic filtering. Do not use page count or a fixed length threshold alone to reject short publications.

Evidence pointers: `docs/reports/2026-10-18-paywalled-2025-fulltext-check.md`, `src/Lib/EvidenceViewPolicy.ts`, `src/Services/Query/EvidenceBuilder.ts`. No production source, index or settings change was made by this audit.
