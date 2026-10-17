# Structural evidence policy v4

## Decision and implementation

Keep generative evidence screening disabled. Extend the existing shared
`ChunkFilter` and `EvidenceViewPolicy`; do not add another retrieval pipeline.
The parser-only captures remain frozen. Their already established upper bounds
rule out 80% direct P@10, allowing this separately recorded policy experiment
while the 213 remaining parser-arm judgments are completed later.

Policy v4 recognizes additional numbered references, article-number locators,
hyphenated author initials, book chapters and wrapped author lists. It matches
paper titles across typographic hyphens and an explicit `Title:` prefix, and
recognizes a running page/DOI footer only when it ends with the stored title.
It also handles short nested section headings and dated publisher keyword blocks.
Single-level numbered lists remain conservative. Numbered explanatory notes
are segmented before citation classification so that adjacent references do not
absorb substantive methods/results. Bodies and citation identities are unchanged;
the body-format version remains 1 and the policy version becomes 4.

Reference/boilerplate checks already serve ingestion and retrieval. Title and
heading checks apply to the shared runtime evidence filter after backend recall.
Both legacy and ES callers reach this filter. No corpus replacement, automatic
reindex, backend switch, or new per-query generative-model call was introduced.

## Full-corpus and captured-candidate checks

Read-only replay covered 91,742 original, 88,344 repaired-chunk and 87,499
parent views: 267,585 evaluations. Each arm newly excludes 211 views and
readmits four long numbered text blocks. All authoritative body hashes remain
identical. This is filtering eligibility, not deletion from the stored corpus.
The original frozen SQLite SHA-256 remains
`c7b4c62f6aefc0bb5ccc31d8d08bb393db8690b344eef57522909e8ad5813b79`.

Across 63,695 captured query/candidate pairs, the new filter removes 79 original,
82 chunk-arm and 83 parent-arm occurrences. All 998 known-direct occurrences
survive. Checking all 1,560 distinct exact-body provisional labels finds only
24 grade-zero labels newly excluded; no grade-one or grade-two loss is observed.
The focused junk diagnostic improves by 16 of 60 pairs, covering 13 of its
34 unique views. These checks do not establish that every unjudged exclusion
is correct. A targeted full-body inspection caught and fixed an interleaved
scientific-footnote false positive before freezing the final policy.

## Quality impact and limits

Counterfactual replay keeps captured scores/order and refills ten slots after
filtering. It makes no new model calls and does not rerun recall or object-view
competition. Under the held provisional labels:

| Original-arm selection   | Before direct / 420 | After known direct | After unjudged | After direct P@10 bounds |
| ------------------------ | ------------------: | -----------------: | -------------: | -----------------------: |
| Raw score order          |                 220 |                222 |              3 |             52.86–53.57% |
| Maximum two results/work |                 173 |                174 |             10 |             41.43–43.81% |

The improvement is small. The cap-two replay retains its known directly relevant
work-ID mean of 3.07/query. Revised-arm judgments remain incomplete, and none of
the six replay bounds permits 80%. Do not report these bounds as final measured
precision, corpus recall, or ES performance. The 42 questions remain development
data; the reserved challenge has not been used.

Next prioritize candidate coverage and condition matching: determine whether the
answer-bearing source passage exists, was extracted intact, reaches recall, and
then loses to background material. Finish exact-body judgments independently of
this policy change. Fragmentary bibliography and standalone table labels remain
open structural issues. The MCP reader also exposes heading-only caption views
and confusing repeated object IDs; preserve complete table evidence while fixing
that presentation contract in a separate batch.

Artifacts: `../es-experiment/source-parent-corpus-v1/policy-v4/` contains baseline
source copies, replay scripts, `corpus-summary.json`, `corpus-changes.json`,
`summary.json`, `changes.json`, `selections.json`, `label-retention.json`, and
isolated MCP requests/responses and feedback.

## Final validation

TypeScript, changed-file formatting and `git diff --check` pass. Canonical
`eslint src/` retains exactly the prior 90 errors and two warnings; neither
modified source file has a diagnostic. Global lint is not clean.

A code-blind agent completed an isolated six-paper literature task through MCP:
discovery, topic-library creation, tagging three papers, search, reading and a
cited comparison paragraph. Eighteen calls succeeded across the initial and
verification phases. After the final code freeze and daemon restart, the agent
repeated one exact search and one exact read. Search passage bodies and numerical
tables persisted; the read response was text-identical. No title/reference-only
search hit was observed in these limited requests. Heading-only reader entries
remain documented above. This is a functional check, not the 42-question quality
benchmark or an ES/QuickSearch certification. The isolated daemon is stopped
after validation; the main data and settings were not replaced.
