# Complete stored tables before reranking

## Decision and scope

Adopt the shared table-evidence completeness fix. When retrieval finds a table
caption, resolve it to the complete stored table from the same evidence object
before reranking. This fixes a representation gap across QuickSearch and
LocalRetrieval/MCP, for both legacy and ES recall. It adds no model request or
reindexing operation; longer scoring inputs can still increase reranker tokens.
Generative evidence screening stays disabled. The 80% goal remains unmet.

The canonical table must have exact object/work provenance, one unambiguous
lexical view, the caption and complete stored body, and current runtime
eligibility. Its ID, content and page replace the caption representation. The
old caption score is invalidated; retrieval signals are retained and downstream
object selection prevents duplicate votes. Missing, ambiguous or invalid
mappings keep their original representation. No source data is changed.

“Complete” refers to the stored table object. This does not establish faithful
extraction of every original PDF cell, correct spanning headers or readable
mathematical notation. The actual outputs still expose those limitations.

## Corpus and fixed-score diagnosis

Replay covered all table-caption views and all 126 captured query/arm pairs:

| Corpus arm | Caption views | Resolved to stored tables | Captured replacements |
| --- | ---: | ---: | ---: |
| Original | 4,098 | 3,778 | 2,150 |
| Repaired child | 4,294 | 3,968 | 2,866 |
| Repaired parent | 4,294 | 3,968 | 2,886 |

Each replay preserved the database hash, candidate count, exact unchanged body
hashes, object/work identity and input arrays. Canonical content/page checks,
score invalidation, cancellation and idempotence passed. Real-data probes also
confirmed unchanged output for missing/ambiguous mappings, mismatched work or
object, incomplete body and missing authoritative caption.

The original-capture counterfactual scores 2,150 changed bodies, keeping other
scores fixed. It includes 24 sentinels before/after: 2,198 scored pairs in 117
requests, 1,730,591 observed input tokens and no missing usage records. All changed
inputs fit the existing 8,000-unit limit; the maximum is 3,400 characters. No
criterion, expected answer or label enters model input. Five newly selected
bodies were read in full and provisionally graded; expanded-body labels are
never inherited from captions. Independent aggregation reproduces the results.

| Selection | Baseline direct / 420 | Complete-table arm | Direct works/query, both arms |
| --- | ---: | ---: | ---: |
| Raw top ten | 222 (52.86%) | 223 (53.10%) | 2.762 |
| Maximum two passages/work | 174 (41.43%) | 175 (41.67%) | 3.071 |

All slots are assessed. Both arms support 37/42 questions. No previously
selected direct body is lost. Raw selection replaces one grade-0 caption with
one direct body. Capped selection replaces eight grade-0 captions with one
direct, four background and three grade-0 bodies; total grade-0 slots fall from
67 to 62. The extra direct body is existing text for h16, not a newly judged
table. The narrow benefit is evidence completeness and removal of misleading
caption matches; this is not a large relevance gain.

Maximum sentinel difference is 0.01931 versus cached scores and 0.01771 between
repetitions. These are reused development questions and provisional AI labels.
Cached scoring and changed inputs make this a bounded counterfactual, not actual
production precision, corpus recall or a statistically established improvement.

## Actual-route validation

A separate APFS clone of the frozen rebuilt snapshot ran actual `executeQuery`
with an ordinary clinical-table question, existing library scope and `listOnly`.
The planner, recall, reranking, emitted evidence and persisted contexts all ran.
Legacy and ES each passed 11 checks: completed embedding identity, ES projection,
corpus fingerprint, Lance version/rows, stable source code, no generated answer,
no provider degradation, unique IDs and exact persisted/emitted source identity.

Both backends return the same two numerical table views at ranks 1 and 2:
`ctx-6f9c1db9141b` and `ctx-295fd4fd309e`, in work
`d8c0cc2f-0e62-4cd5-98ac-bedb37720cf7`. They contain the stored clinical-trial
rows, including response-rate cells; emitted content hashes match the canonical
views and complete stored bodies. Legacy returned 27 contexts from 21 works in
11.98 s; ES returned 29 from 20 in 17.25 s. One request per backend is only a
functional smoke check, with separate planner outputs; it cannot rank backend
speed or establish overall precision. No original data/index was modified.

The repository-required code-blind agent completed 12 actual MCP calls with no
tool errors: search, full-text/table reading, topic-library creation, two paper
additions, final membership verification and a 263-word cited scientific note.
It retrieved quantitative boron/dose/response evidence and distinguished measured,
inferred and modeled quantities. Search-result IDs were unique within each list.

The agent also identified unresolved upstream/reader problems: duplicate object
IDs and heading-only entries in `read_paper`, overlap between narrative passages
and standalone tables, flattened grouped table headers, and literal LaTeX
preambles in cells. These observations are tracked in the corresponding plan.
They are distinct from the search-caption fix and constrain claims of end-to-end
table quality. Source-text inconsistencies observed by the agent need original
paper comparison before attribution to extraction.

## Engineering checks and next step

TypeScript passes. Canonical `eslint src/` exactly matches the existing baseline
(90 errors and two warnings across 19 files); new/changed files add none. Changed
TypeScript files pass formatting and the diff passes whitespace checks. Git hooks
are non-executable; checks were run manually. The isolated MCP daemon was stopped.

Prioritize evidence representation and condition preservation next: establish
which required experimental conditions are absent from candidate bodies, which
exist elsewhere in the same paper, and which are absent from the corpus. Use
source-bounded joins and full-text inspection before further model experiments.
Keep the 16 reserved fresh questions untouched until the revised pipeline is
frozen. Do not spend another full rebuild on the small lexical-underfill gain.

## Artifacts

Relative to the repository, evidence is in
`../es-experiment/source-parent-corpus-v1/table-completion/`: the three
`*-replay.json` captures, `provenance-probes.json`, scoring inputs/manifest/raw
`scores.jsonl`/completion, `selection-assessment.json`, `selection-metrics.json`,
the two backend `*-result.json` files and `feedback/` with numbered unmodified
MCP requests/responses, `feedback.md` and `paragraph.md`. Shared additional
provisional judgments now total 349; the separate parser assessment still has
190 outstanding pairs. Exact-body consistency has no conflicts.

Both actual-route runs used source hash
`4b23f739ef7374317b90df9eae44dcd284297f4f1614f29c5d97c9ae26333610`.
The frozen source database hash remains
`c7b4c62f6aefc0bb5ccc31d8d08bb393db8690b344eef57522909e8ad5813b79`.
