# Source-parent v2: preserve source sections without changing child evidence

## Why and measured v1 boundary

The version-1 production recorder omits figures and ends its parent run at those nodes. The unchanged child renderer omits figures without ending the child text. A child crossing that omission cannot be matched to a single v1 parent. This is a structural limitation, not missing relevance labels.

The fixed evidence-v2 B top-50 captures contain 2,091 candidate occurrences across 42 questions (1,321 distinct views). The four-source pilot cache covers only eight occurrences: seven have no exact v1 parent match and one is not a text-body view. The other 2,083 have no source in that pilot cache. **Zero of these 2,091 frozen candidates can expand using those four v1 snapshots.** This is a pilot-cache boundary, not an inventory of all archived sources. These captures are truncated outputs, not the complete retrieval pool.

In the actual four-source ingestion clone, 94 of 115 objects have valid v1 links. Of 112 views, 23 expandable child views collapse into 12 distinct parents. Nine parents are fully covered by clone children; three add source content beyond those children. This is structural feasibility, not measured relevance improvement.

| Source | Original objects / exact v1 links | Clone objects / links | Parent runs |
| --- | ---: | ---: | ---: |
| PMC10011802 | 35 / 20 | 35 / 34 | 21 |
| PMC13092967 | 62 / 4 | 34 / 27 | 33 |
| PMC9988790 | 18 / 15 | 27 / 22 | 24 |
| PMC7290789 | 68 / 4 | 19 / 11 | 31 |

For h13, regimen and survival results occur around figures in section 3.4. Its three v1 runs have no stored child links because the actual child crosses those run boundaries. The frozen B seeds from that paper are instead from the introduction and section 3.3. Restoring section 3.4 is therefore a separate candidate-coverage intervention; it cannot be counted as a gain from expanding those frozen seeds.

## Implementation contract

Implementation is isolated in the detached `paper-qa-parent-context` worktree based on `6244beb`. The main checkout, original corpus and frozen experiments stay unchanged.

1. Extend the existing JATS recorder and provenance contract to version 2. Keep the v1 schema, identity, resolver and sidecars readable. Version belongs to parent identity and sidecar path; v1 and v2 coexist.
2. Record paragraph, existing complete table rendering and figure-caption blocks in source order within each section-local run. Figure captions retain the source Figure label and complete caption text; no image pixels are read or inferred. Existing table rows, headers and footnotes are retained without truncation.
3. Nested sections and unsupported nodes end runs. Never combine separate runs or infer relationships from database row IDs or projected page ordinals. An unsupported child remains searchable without a parent link.
4. Preserve the legacy child renderer exactly. Build a deterministic matching projection of the parent by omitting only the new `figure_caption` blocks. Match the entire child uniquely after the existing whitespace normalization. Record monotonic UTF-16 segments into the real parent blocks. This is not arbitrary subsequence matching.
5. Validate source, snapshot, parent and child hashes, version, ranges, block membership and exact rematching before resolution. Any stale, ambiguous or malformed link fails closed. Source hashes establish internal identity; the trusted versioned extractor establishes the XML-locator/rendered-text relationship.
6. Retain all triggering child IDs, source locators and segments when creating an experimental parent unit. A parent is counted once. Newly displayed content must be marked source enrichment unless union coverage by existing stored children is proven.
7. Parents above the fixed 8,000 UTF-16-unit pilot budget remain unexpanded. No query-specific truncation, passage stitching or section jumping is permitted.

## Pilot and evaluation units

First verify unchanged sections, Markdown, objects, views, content hashes and pending embedding inputs on all four real sources. Exercise old v1 sidecars, non-BMP offsets, duplicate text, mixed figure/table order, nested and unsupported boundaries, tampering and atomic sidecar coexistence. This stage uses no model API.

For the frozen seed comparison, expand only a seed's own validated parent. Compare identical seeds, rank budget and work cap. A separate re-ingestion arm must compare new-clone children against new-clone parents, keeping source acquisition constant. The diagnostic h13 section 3.4 unit may be assessed separately, clearly outside the original frozen-seed retrieval comparison.

Deduplicate by work, source hash, parent version/ID and body hash before ranking. Suppress covered child duplicates and retain all trigger IDs. Independent blind assessors judge each exact parent text against the unchanged question and criterion; parents never inherit child grades. AI labels remain provisional.

Report fixed-slot P@10 with denominator ten per question, returned-result precision, coverage, distinct directly relevant works, redundancy, parent-map coverage and source-enrichment fraction. Keep abstentions in the fixed denominator. A small structural pilot cannot establish an 80% retrieval-quality claim.

## Completed structural validation

The implementation passes 37 offline contracts, including 103 existing v1 parent resolutions. Four real-source ingestions preserve all 115 objects, 112 views, 112 pending vector inputs and four content hashes after excluding generated IDs and provenance metadata. There are 96 v2 links versus 94 v1 links. Five AlphaFold children containing unsupported embedded figures/lists lose new-link eligibility; the other three sources gain seven links. Existing v1 sidecars remain readable.

In the new ingestion clone, 42 expandable child views collapse into 24 distinct parents: 11 fully reassemble stored clone text, and 13 add source text beyond clone children. In the frozen old retrieval captures, the same seven text seeds still fail exact matching to the new renderer. No retrieval-quality gain has been measured. TypeScript and lint checks pass for the four changed source files.

Artifacts: `../es-experiment/source-parent-experiment/parent-v2/contracts-report.json`, `ingestion-equivalence.json`, and `parent-pilot-v2-mapping.json`. Source hashes in the ingestion record were rechecked against the final source files.

## Additional archive recovery, separate from v2

A subsequent read-only inventory found exact original bridge inputs for all 231 works with an unspecified full-text route. Of these, 165 have a unique DOI-matched archived XML source. Replaying the original plain-text XML rendering maps 508 of 696 relevant candidate occurrences; 337 can expand within the 8,000-unit limit. All 337 reassemble text already represented by stored object bodies. This offline legacy adapter is separate from the production v2 renderer and has not changed retrieval defaults.

All 429 PDF-derived works have version-5 OCR caches. Among 245 candidate occurrences, 242 uniquely map to an original same-type, same-page region; 35 expand within the budget, across 23 distinct regions. Thirty reassemble existing text; five recover additional cached OCR text. The candidate PDFs have verified content hashes. Cache matching does not establish OCR accuracy against source pixels.

These findings establish available context and provenance, not improved relevance. Expanded content requires fresh labels, shared parents must be deduplicated, and unretrieved sections must not be credited as expansion of a different section's seed. Reproducible audits reside in `legacy-source-audit/` and `ocr-cache-audit/` beside the pilot artifacts.
