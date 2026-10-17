# Normalize authoritative title identity before evidence eligibility

## Observed root cause

The excerpt-control q15 negative is a standalone title, yet survives the shared
evidence policy. Its work title contains HTML `<i>` markup and a `Corrigendum:`
prefix; the stored body contains the article title without either. The section
caption is exactly `CORRIGENDUM`. Current `matchesPaperTitle` normalizes spaces,
Unicode dashes and terminal punctuation, but not HTML/entities or notice aliases.
This failure is separate from the excerpt representation, which remains rejected.

## Read-only scope audit completed

An audit using the existing HTML parser and exact normalized equality found four
currently eligible title-only views in each of the original/child/parent stores:
three differ only by title markup/entities, and one is the correction-title
alias with a matching section. All four complete bodies were read. The original
store has 91,742 views; the other two have 88,344 and 87,499. The two available
exact-body labels on the correction title are grade 0 (q15 and h07); the other
three are unjudged. No known-direct labels match these four bodies.

Artifact: `../es-experiment/source-parent-corpus-v1/title-metadata-audit/audit.json`.
No source/index/policy has been changed by this audit; no model calls were made.
The narrow scope is a correctness repair, with no expectation of meeting the
80% objective from four view exclusions.

## Shared repair and validation contract

Reuse `htmlToText` for authoritative title comparison, with a fast path when no
markup/entity is present. Keep scientific body text unchanged. A notice alias
may match only when the authoritative title starts with `Corrigendum:`,
`Correction:` or `Erratum:`, the stored section identifies that same notice type,
and the entire normalized body equals the remaining title. Do not remove actual
correction prose or classify all notices as non-evidence. Keep unknown metadata
conservative; do not introduce fuzzy semantic title matching.

Apply through the existing shared text/media eligibility helper, record a new
policy version and preserve body hashes. Replay all three stores, inspect every
newly excluded body and verify known-direct retention. Check captured top-ten
selections with fixed scores before any new paid model run. Then verify actual
search/read and the required code-blind MCP literature task on isolated data.
Include TypeScript, relevant lint and unchanged-global-lint accounting before
committing the backend batch. Preserve original data and unrelated bridge files.

## Current state

Implemented as shared policy v5. All 267,585 corpus views replayed with exactly
four audited exclusions per corpus, zero body changes and no known-direct loss.
Frozen-score selections preserve every selected direct identity; capped direct
P@10 remains 175/420. Both actual QuickSearch backends passed 12 checks, and the
required code-blind MCP task completed. See the
[verification report](../reports/2026-10-17-title-metadata-normalization.md).

The MCP feedback identified incomplete/inconsistent author, journal and DOI
display between search, read and list tools, plus repeated same-paper passages.
Next audit the shared metadata serializers and exact versus overlapping bodies
before changing display or deduplication. Preserve citation/source identity and
distinct evidence; these findings are not attributed to this narrow title repair.
Main condition/coverage failures remain; the 16 reserved questions stay unused.
