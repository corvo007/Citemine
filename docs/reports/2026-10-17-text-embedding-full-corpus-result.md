# Full-corpus text embedding: modest selection gain, larger candidate gain

The isolated Qwen3 text index improves the matched development comparison, but
does not meet the relevance target. Keep the default model unchanged while
addressing candidate quality and selection. Generative evidence screening stays
disabled. This is a shared-retrieval component result, not an actual fast-search
precision estimate or a claim that Elasticsearch itself improved relevance.

## Matched results

Both arms use all 1,725 works, the same 91,742 views, 42 frozen questions/plans,
body-text reranker and final policy. Each result has ten slots per question.
The fresh VL control and text arm share scores for identical query/body inputs.
All newly selected bodies have been read; 89 new provisional AI judgments were
recorded with arm/rank withheld. Existing labels and criteria were unchanged.

| Selection                     | VL direct / 420 | Text direct / 420 | Direct query/work pairs | Questions with direct evidence |
| ----------------------------- | --------------: | ----------------: | ----------------------: | -----------------------------: |
| Raw top ten                   |    224 (53.33%) |      231 (55.00%) |               116 → 121 |                        37 → 38 |
| At most two passages per work |    175 (41.67%) |      184 (43.81%) |               129 → 135 |                        37 → 38 |

The capped gain is nine direct passages, or 2.14 percentage points. Mean direct
works per question rise from 3.071 to 3.214. All arms return 420 results, so
returned precision equals fixed-slot precision. Work IDs are source records;
they do not establish independent studies. These reused development questions
and AI judgments are not independent human validation.

Before judging newly selected bodies, the text candidate pools contain 492
previously known direct query/work/body pairs versus 427 in the VL pools: 80
gained and 15 lost. This is known-positive coverage, not full-corpus recall.
After new selected-body labels, those counts become 512 versus 427; that later
comparison has selection-dependent ascertainment and must not be presented as
an unbiased recall estimate.

## Losses and repeatability

In capped selections, 44 direct query/work/body pairs are gained and 35 lost.
Only three lost pairs are absent from the text candidate pool. The other 32
remain available for selection; 29 are below raw rank ten and three are in raw
top ten but removed by the final per-work selection. These are descriptive
locations of losses, not a causal isolation of each ranking component.

The 48 prospectively frozen repeatability pairs were rescored in 12 requests.
Maximum absolute score drift is 0.010764. This bounds observed drift in those
pairs, not every decision boundary. A small aggregate improvement on reused
questions is insufficient to claim a robust default-model advantage.

## Integrity, integration and cost evidence

All 91,756 rebuilt vectors are finite, nonzero and 4,096-dimensional. Per-view
multiplicity and source associations match the old index; the source-content
fingerprint is unchanged. All 30 self-retrieval checks pass. See the
[rebuild record](2026-10-17-text-embedding-query-protocol.md).

An actual `executeQuery`/list-only smoke on a disposable completed-index clone
passes all 11 checks, including source links, emitted/persisted identity and the
per-work cap. It takes 21.317 seconds and returns 94 contexts across 57 works.
This one integration call is not the 42-question relevance or latency benchmark.
A code-blind MCP agent completes ten calls: search, read two papers, create a
collection, add and verify both papers, and produce a cited 258-word note. The
agent reports a blank journal field on one record and a long initial library
listing. The owned daemon is stopped after verification.

Recorded usage is 28,797,290 embedding tokens plus 24,399 preflight tokens;
32 initial observer-failed requests have unknown usage. Fresh baseline reranking
uses 681 requests / 9,343,226 tokens; the text arm adds 201 requests / 2,252,414
tokens by reusing matching scores. Sentinels add 18,161 tokens. These are usage
counts, not monetary estimates. Planner/MCP smoke usage is outside these totals.
The original source SQLite hash and 591-file Lance inventory remain unchanged.

## Next upstream check

Sixty-two capped text results have grade zero. Their stored representations are
61 text views and one image view. Full-body review identifies bibliography
fragments, repository cover metadata and title-only records among them; other
zero grades are genuine topic mismatches and must not be structurally removed.
Several reference fragments have no section caption, or only a legacy generic
paragraph label. This points to lost document structure before retrieval.

Audit those records against their complete source and current ingestion path.
Retain section provenance across splitting; evaluate changes against all known
direct evidence and mixed reference/prose controls before changing defaults.
Do not equate a broader keyword match, stronger score threshold, or another
expensive query-time LLM pass with verified relevance improvement. Keep the
16 unused challenges frozen until a revised pipeline is ready.

Artifacts are under
`work/es-experiment/source-parent-corpus-v1/text-embedding-corpus-v1/`:
`selection-metrics.json`, `judgments.jsonl`, `judgment-adjudications.jsonl`,
`judgment-consistency.json`, `transition-attribution.json`, `sentinel-after.jsonl`,
`selected-zero-source-audit.json`, `route/smoke-result.json`, and `route/blackbox/`.

## Zero-call reference-scope diagnostic

The original OCR cache for DOI `10.2147/ijn.s516534` preserves a `References`
caption on its first entry, then stores later citation fragments with null
captions. `filterShortRegions` attaches a short heading to only the next region;
`projectRegions` then processes the regions independently. The observed cached
structure explains how an identifiable bibliography becomes individual apparent
body passages. It does not prove which historical software revision produced it.

A prospective scope walk over 429 cached works finds 4,004 subsequent regions in
180 works, matching 3,986 existing objects exactly by content. It starts only at
an explicit reference caption and stops at another caption, structural heading
or media region. This audit makes no source changes. Among matched captured
occurrences, 41 have known grade zero, 727 are unjudged and none have a known
direct label. Unjudged regions still require source-boundary validation.

A frozen-candidate/score replay using shared `fuseCandidates` and 14 additional
full-body judgments reduces capped text-arm grade-zero results from 62 to 51,
but leaves direct passages at 184, direct query/work pairs at 135 and supported
questions at 38. The replacements are background passages. The VL control gains
one direct passage (175 → 176). This is a counterfactual, with no index refill or
runtime change. It supports the cleanup's structural value but supplies no
evidence that this change alone resolves direct-answer relevance. The proposed
scope rule is not adopted pending boundary/false-exclusion validation.
