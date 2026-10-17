# Resolve table-caption hits to complete stored evidence

## Problem and contract

In the current frozen baseline, eight capped top-ten slots contain only table
captions and are labeled non-evidence. Across captured candidates, 313 of 326
distinct table-caption views resolve to one existing, complete lexical table
view in the same work and evidence object. This is an evidence-representation
gap, independent of the preceding lexical-underfill diagnostic.

Resolve table-caption candidates before structural filtering and reranking.
Require the caption's exact authoritative identity and content, one unambiguous
full lexical table view in the same object/work, a verified complete stored
body suffix, caption inclusion, and current runtime eligibility. Return the
canonical view's ID, content and page; preserve object/work identity and the
original retrieval signal. Clear any caption reranker score because the scoring
input changes. Ambiguous, missing or invalid mappings keep the original candidate.
Deduplicate the same resolved view without adding votes. Do not mutate data,
expand other papers, reconstruct numerical cells, or add generation/model calls.

Use one shared resolver from both LocalRetrieval and QuickSearch. Legacy and ES
therefore receive the same post-recall treatment. Reading an entire paper may
still expose multiple stored views; reader-list redesign is outside this fix.

## Verification

Replay original/repaired-child/repaired-parent captures and verify exact work,
object, view, content and page provenance, mapping ambiguity, unchanged text
views, score invalidation, input immutability, cancellation and idempotence.
Check the full corpus for valid/ambiguous/missing canonical mappings. Separately
score changed bodies in the frozen original candidate experiment, rejudge newly
selected evidence, and report direct precision, known-direct losses, source
diversity and question coverage. Reused scores remain a counterfactual, not a
production performance claim. Original labels do not transfer to expanded bodies.

Run TypeScript and baseline-compared lint, actual shared-route search/read, and
the repository-required code-blind MCP agent task. Confirm ES source/projection
guards remain valid. Keep generative screening disabled and original data intact.
The 80% quality/diversity objective still requires actual-route and reserved
challenge validation after the final pipeline is frozen.

The completed corpus replay finds 2,150 changed question/table bodies in the
original capture. The scoring diagnostic is bounded to these 2,150 pairs plus
two repetitions of 24 deterministic baseline sentinels. All new scoring bodies
fit within the existing 8,000 UTF-16-unit limit (maximum 3,400 characters).
Keep other captured scores fixed, verify their body hashes, and grade changed
selected bodies anew. Record usage and input identities before interpretation.

## Completion and follow-up

Implementation and validation completed; see
`../reports/2026-10-17-table-evidence-completion.md`. Corpus replays, provenance
edge cases, TypeScript, baseline lint, both actual QuickSearch backends and the
code-blind MCP real task passed. Fixed-score direct precision rises one slot
under either selection; source diversity and question coverage are unchanged.
Adopt for completeness, without claiming achievement of the 80% objective.

Follow-up evidence representation issues from raw MCP outputs:

- `read_paper` returns multiple views with the same objectId, including headings
  without data, consuming its five-chunk window. Trace view selection and the
  advertised identifier contract before changing reader output; preserve stable
  citation locations and full scientific content.
- Search can return a narrative passage containing tables alongside distinct
  standalone table objects. Investigate exact containment and source boundaries;
  do not deduplicate complementary experimental context by topic similarity.
- Table headers lose grouped-column relationships and mathematical headers carry
  document preambles. Inspect original structured sources/PDFs and extraction
  provenance before altering values or header alignment.
- Agent-reported prose/table discrepancies are unresolved source comparisons,
  not established parser faults. Do not silently rewrite scientific values.

Next: read-only condition-coverage audit of selected background evidence and
same-paper source context, then a bounded repair supported by those observations.
