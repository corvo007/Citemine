# Authoritative title normalization: completed correctness repair

Policy v5 normalizes HTML markup/entities in authoritative work titles with the
existing HTML parser. A notice-title alias additionally requires its exact notice
section and whole-body equality. Scientific bodies, body version and stored
objects remain unchanged. This closes an audited structural eligibility defect.

## Full-corpus and frozen-score verification

| Corpus | Views replayed | Newly excluded | Body hashes changed | Known-direct views lost |
| --- | ---: | ---: | ---: | ---: |
| Original | 91,742 | 4 | 0 | 0 / 498 |
| Repaired child | 88,344 | 4 | 0 | 0 / 336 |
| Repaired parent | 87,499 | 4 | 0 | 0 / 311 |

Every exclusion is one of the four previously inspected title bodies; no view
was readmitted. In the 42-question complete-table score replay, 24 candidate
occurrences were removed. Raw top-ten grades change from 223 direct / 151
background / 46 irrelevant to 223 / 153 / 44. With at most two results per work,
grades change from 175 / 183 / 62 to 175 / 185 / 60. All 420 slots remain filled.
Exact selected-direct identity sets, direct work counts (116 raw; 129 capped,
summed across questions), and 37 supported questions are preserved.

One newly exposed q15 passage required a new, non-blind provisional AI grade 1
after full-body reading; previous labels were retained. These are development
counterfactuals, not independent testing. Direct P@10 remains 41.67% capped;
the 80% objective is unmet. No model calls were needed for this replay.

## Actual routes and source preservation

Actual `executeQuery` list-only q15 searches passed all 12 integrity checks on
both legacy and ES: no degradation, title object absent, stable corpus/vector
identity, unique evidence IDs, and one-to-one persisted source references.
Legacy returned 97 contexts / 61 works in 10,876 ms; ES returned 100 / 67 in
11,161 ms. These independent planner executions are functionality checks, not
a relevance or backend latency comparison. Both use policy source hash
`2afc1d7144769e84afd5a563f645654326b9ed621801e77137175cea3a739350`.

A code-blind agent completed nine actual MCP calls: search, read, tag two existing
papers into a new library, verify, and write a sourced paragraph. Parent review
verified raw responses and the exact two DB memberships. No ingestion occurred.
The isolated daemon was stopped. Daemon startup maintenance only affected its
disposable clone after the two QuickSearch runs. The frozen source DB SHA-256
remains `c7b4c62f6aefc0bb5ccc31d8d08bb393db8690b344eef57522909e8ad5813b79`.

TypeScript and targeted lint pass. Global lint is identical to the previous
baseline: 90 errors and two warnings across 19 files. Artifacts and raw agent
feedback: `../es-experiment/source-parent-corpus-v1/title-metadata-repair/`.

Next address semantic candidate coverage and query-encoding compatibility.
MCP list/read metadata gaps and overlapping same-paper passages remain tracked
in the implementation plan. Generative evidence screening remains disabled.
