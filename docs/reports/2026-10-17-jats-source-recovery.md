# JATS extraction repair before corpus reindexing

## Result

The common JATS extraction path now retains root-level and untitled paragraphs,
prose surrounding embedded tables, complete table captions, and figure captions
with publisher-provided descriptions. Abstract and title inline markup follows
XML order. Mixed header/data table cells also retain their original order.
An explicit PDF-only notice plus reference list no longer qualifies as an
article body. These changes benefit ingestion before either search backend.

This is an extraction improvement, not a measured search precision increase.
Generative LLM evidence screening remains disabled. The >80% relevance target
with source diversity is still unmet; the main corpus has not been migrated.

## Evidence and safeguards

All 165 uniquely identified archived XML sources were selected before examining
relevance grades. Their bytes and the frozen corpus were preserved. Baseline
code was `04b6090`; its parser outputs remain available for comparison.

- 164 sources produced full-text projections. PMC2363229 was rejected because
  its body contains only a PDF link notice and selected references. Keep its
  existing full-text work in every experiment arm.
- Across the 164 accepted sources, non-whitespace rendered text increased by
  566,232 characters. No accepted source has shorter rendered text than the
  baseline parser. Length is a regression signal, not a completeness guarantee.
- Among 220 previously direct-labeled candidate occurrences from these sources,
  186 old bodies were contained in a single baseline child/parent view; the
  repaired parser retains 213 in a single view. This check removes whitespace
  only. Labels are provisional and are not transferred to new bodies.
- Six of the remaining seven occur in complete Markdown after accounting for
  punctuation/formatting; some cross new object boundaries. The last table
  differs only by an omitted publisher imprint (`John Wiley & Sons Ltd`). Its
  remaining alphanumeric text matches. These diagnostics do not score ranking.

The whole-parent opt-in covers every eligible new child or retains it. Default
projection produces 5,339 objects / 5,315 views / 8,559,182 input characters;
the parent opt-in produces 4,484 objects / 4,470 views / 8,543,709 characters.
No view exceeds the existing 8,000-character model limit. These totals describe
the 164-source subset, not the full 1,725-work corpus.

## Provenance contract

New snapshots and child spans use renderer version 3. Versions 1 and 2 remain
readable with their original interpretation; v2 children omit figure captions,
whereas v3 children include them. Sidecars retain source/version identities and
atomic no-replace publication. Existing snapshots are not overwritten. Section
runs flush before nested sections; source paths distinguish inline runs and
multiple embedded tables. New corpus entries still require explicit ingestion.

## Validation and cost

- Final 165-source parse/projection audit used zero network/model calls.
- Structural regression covered 13 ordering assertions, 12 unique block paths,
  four parent round trips, tamper rejection, three real-source anchors, and
  distinction between PDF notices and genuine sections named "Full Text".
- Eight archived v1/v2 snapshots retained 199 parents; 216 child spans and 181
  whole-parent objects resolved without changing archive bytes.
- Six real sources passed ordinary ingestion, deduplication, source resolution,
  and all 161 view-to-read-location round trips in a new isolated database.
  Their 161 embeddings consumed 325,676 input characters, using the existing
  Qwen model. No generative provider was configured. Embedding took 8.6 seconds
  in this small run; this is not a broad-corpus latency estimate.
- A code-blind agent completed 18 successful MCP calls, including two searches
  and four reads, creating a topic library and tagging three papers. Treatment
  conditions and table captions were readable. The final description fix has
  identical content and projection for all six MCP fixture sources.
- TypeScript passed; global lint remains the existing 90 errors / 2 warnings.
  Changed source files passed lint. Formatting and diff checks passed.

The first broad repair audit caught lost figure `long-desc`/`alt-text` content
in one source. Those descriptions are now retained with explicit source labels;
the earlier audit artifacts are preserved. A diagnostic anchor initially used
an incorrect expected phrase for PMC5247578; it was corrected against the XML.

## Reproducibility and next step

Artifacts are in `../es-experiment/source-parser-v3-final/`: projection summary,
coverage, structural regression, final integrity and remaining-table diagnostic.
The earlier v3 audit, six-source ingestion/embedding, compatibility check and
MCP raw requests/responses are in `../es-experiment/source-parser-v3/`.
The initial baseline is in `../es-experiment/source-parent-corpus-v1/`.
Frozen SQLite SHA-256 remains
`c7b4c62f6aefc0bb5ccc31d8d08bb393db8690b344eef57522909e8ad5813b79`.

Next compare original, repaired-child and repaired-parent representations in
independent full-corpus clones, preserving existing PDF-only works and metadata.
Measure actual candidate recovery, exact-body relevance, fixed-slot precision,
direct source diversity and latency. Reserve fresh questions until the pipeline
is frozen. A content recovery ratio must never be reported as Precision@10.

Remaining extraction work to triage separately: verbose math rendering,
unsupported block structures, complex table spans, and unordered mixed-content
metadata in Elsevier/figure metadata paths. Current JATS Markdown and source
parents supply the repaired text; no claim of universal XML/PDF completeness.
