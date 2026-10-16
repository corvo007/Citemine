# Preserve source parents for evidence-context experiments

## Why

Some evidence conditions are separated across stored children. The existing h13 diagnostic separates a BNCT irradiation regimen from its modeled survival outcome. A real source section can restore that context, while neighboring database rows cannot establish source order. Expanded parents are new assessment units and must be independently judged; six children of one parent must never become six repeated answers.

The original loss points were explicit: `ExtractedFullText.sections` carried only heading/text; `ApiExtractor.extractJatsSectionsOrdered` discarded section/node identity; `sectionsToMarkdown` flattened headings; `ObjectProjection` split text and persisted only content/imagePath. `pageNum` remains a projected ordinal, not a reliable physical page or parent key. The optional JATS path now retains provenance at extraction time while preserving existing child text and vector inputs.

## Offline evidence and limits

The external proof lives in `../es-experiment/source-parent-experiment/`. It reads frozen SQLite and saved XML, maps only unique exact whitespace-normalized text, records XML byte spans and hashes, and creates one parent per section-local contiguous run. Nested sections, tables, unsupported formula blocks, and unsupported nodes bound runs. It never joins across those boundaries. Figure captions are text; no figure pixels are interpreted. Parents over the current 8,000 UTF-16-unit reranker budget remain unexpanded.

Three new papers were selected before download as first/middle/last by PMC ID/work ID among 710 corpus works with explicit PMC IDs and at least ten objects. Selection ignored queries, answers, rankings, and labels. Sources and retrieval dates/checksums are in `selection.json` and `source-provenance.json`.

| Source                            | Existing objects | Unique exact mappings | Source parent runs | Fully covered multi-child parents |
| --------------------------------- | ---------------: | --------------------: | -----------------: | --------------------------------: |
| PMC10011802, AlphaFold review     |               35 |                     2 |                 21 |                                 0 |
| PMC13092967, GoCas12m-FokI study  |               62 |                    25 |                 30 |                                 2 |
| PMC9988790, semaglutide analysis  |               18 |                     4 |                 22 |                                 0 |
| PMC7290789, prior BNCT diagnostic |               68 |                    38 |                 18 |                                 8 |
| PMC5921728, PDF-text-only JATS    |                8 |                     0 |                  0 |                                 0 |

The 31/115 mapping coverage for the new sources is limited. Two ambiguous mappings are rejected. A changed rendering or source version can prevent exact mapping; absence of a match is not proof that the original paper lacked evidence. This proof deliberately sacrifices coverage rather than guessing source relationships.

The GoCas discussion reassembles two children of 2,839 and 2,979 characters into one 5,819-character, nine-block parent. The BNCT section restores six children into the original 3,821-character parent, with the exact body checksum of the earlier diagnostic. The AlphaFold conclusion is already a whole stored child, so expansion adds no context. The semaglutide discussion has only 876 of 5,849 characters mapped to stored children: using its full parent adds source material whose presence in the stored corpus has not been proven. That intervention must be evaluated as source enrichment, separately from pure chunk reassembly.

Thirteen fixtures verify global source order, nested-section boundaries, parent deduplication, ambiguous-text rejection, oversized-parent fallback, PDF-text rejection, Unicode/inline tails, exact self-closing-node spans, quoted delimiters, and whole-source mutation rejection. The proof records display offsets as Unicode code points and explicitly computes the input budget in UTF-16 units; the production contract below uses UTF-16 offsets throughout. Frozen SQLite SHA remained `c7b4c62f6aefc0bb5ccc31d8d08bb393db8690b344eef57522909e8ad5813b79`.

Proof script SHA-256: `0a04a761440269bc2f4229f3ce0bdafc510e23ca419b8d739fe9e19dcdf19447`. Summary SHA-256: `da124500208c50ceb16627dc03d50f666c1445d7fe1ea721f267ed5fdf26be97`. These are structural checks, not measured relevance improvement.

## Minimal implementation contract

The implemented scope is structured JATS, for which real sources were checked. Elsevier, generic HTML, and unstructured PDF text continue without parent anchors. This extends the existing extraction, conversion, and projection path; it creates no parallel ingestion pipeline and regenerates no vectors.

1. Retain a source snapshot hash, extraction policy version, section path/ID, and ordered parent/block text in the existing JATS extraction result. Preserve all current section/Markdown text exactly.
2. Store one immutable, atomically published source-and-parent sidecar per source identity. Its local path derives from a validated digest, never a remote path. Validate an existing sidecar before reuse; do not overwrite conflicting content.
3. Attach optional typed provenance to regions through unique exact matching against the source parents. Splitting must recompute the final child span against the identified parent; caption equality, row order, and synthetic page numbers cannot establish identity.
4. Persist parent identity, source/parent hashes, source node locators, and half-open UTF-16 offsets in the child's existing `rawPayload`. The actual child content, captions, views, IDs, and embedding inputs retain their current behavior. Failed or ambiguous mapping leaves an ordinary searchable child without a fabricated parent.
5. Later parent retrieval must validate source identity, parent/body hashes and exact child ranges, deduplicate parents before final ranking, and retain each triggering child ID. The current implementation stage only preserves provenance; it does not activate parent expansion at retrieval time.

## Validation and evaluation boundary

Offline contracts must cover Unicode offsets, stale source/parent hashes, malformed ranges, duplicate text, nested boundaries, atomic sidecar reuse/conflict, and split children. Actual JATS extraction and ingestion in an isolated clone must produce identical child body/view/vector-input data with and without provenance. The original database and all frozen evaluation artifacts remain untouched.

A later experiment should freeze the source cache, grouping policy, size budget and candidate pool first. Compare original children against deduplicated parents using the exact displayed text, with fresh blind labels for every expanded parent. Separate pure reassembly from newly acquired source content. Count each parent once and retain source diversity metrics; report fixed-slot P@10, returned-result precision, coverage, and per-question direct-evidence gains/losses. A longer parent does not inherit a child's grade, and a shared paper does not create independent sources. Reused h13 is development evidence.

## Current state and next step

The optional provenance path is implemented and tested. `SourceProvenance` schemas describe version-1 JATS source/renderer records and UTF-16 child spans. The existing API renderer records its own paragraph/table output and source order. `ObjectProjection` recomputes links only from a validated snapshot after splitting; it deliberately discards a region's preexisting `sourceSpan` when that identity cannot be re-established. Missing, ambiguous, or conflicting provenance leaves the ordinary child searchable.

`ContentStore` publishes a digest-named sidecar using an atomic, no-replace hard link from a unique temporary file. Reuse requires identical validated contents; conflicts preserve the old file and omit new child links. This provides atomic publication, not a claim of crash durability through `fsync`. Source/body/snapshot hashes and ranges verify identity and internal consistency. They do not independently prove XML semantics: the locator-to-rendered-text relationship is established by the trusted version-1 extractor. A changed rendering policy requires an intentional version change.

Two fresh isolated clones ingested the same four real JATS sources with and without provenance. All 115 objects, 112 retrieval views, 112 pending embedding inputs and four content hashes were identical after removing only `sourceSpan` and generated object/view IDs. The provenance arm retained 94 resolvable child spans and four sidecars; the baseline retained none. Switching representation and ingesting each source again produced eight duplicate skips, zero new objects and zero pending embeddings. The frozen original SQLite hash remained unchanged. No embedding or ranking API was called.

Twenty-eight TypeScript contracts passed, covering UTF-16 offsets, split-child parity, stale source/body/snapshot hashes, malformed ranges and locators, duplicate-source ambiguity, sidecar conflict/reuse/tampering, and safe paths. The 13 Python structural fixtures also passed. TypeScript checking and `git diff --check` passed. New code passed ESLint; the unchanged HTML-table normalizer in `ObjectProjection` has the same 13 errors and one warning as HEAD under identical lint settings, documented in `lint-baseline-comparison.json`.

Repository-wide consumer review found no strict old `rawPayload` shape: media loading uses Zod `passthrough`, and evidence/ES projections read only `$.content`. The ES source fingerprint includes the complete `raw_payload`, so any future corpus enrichment correctly invalidates an older frozen index. Full-text deduplication hashes Markdown or abstract/section text and excludes provenance. Existing duplicate works are not backfilled.

Final artifacts in `../es-experiment/source-parent-experiment/`:

- `ingestion-final-check.mts`: SHA-256 `a31e77c57002f12f4929de77daba4fa33ead405c1af0290685eabc14e7608e07`.
- `ingestion-final-equivalence.json`: SHA-256 `6ca8e442539829024c84ae0a90dadfc358472a1d573dbfe0537ec1c13f2c1601`; includes production-file hashes checked before/after both actual ingestion runs.
- `contracts.mts`: SHA-256 `bce0cce4820e3bf29b6cbd817e7456f31b2617e5a092727cc5f3e9a9b9217c44`; `contracts-report.json`: SHA-256 `e8b75a8df2cb55c689592b7222e5e9f43fd59ec47fac5e6563b7f49bf44c283e`.

No original library has been migrated, parent retrieval remains inactive, and no relevance gain from context expansion has been measured. The next stage is a separately frozen, deduplicated-parent retrieval experiment with exact displayed-text blind assessment under the protocol above.
