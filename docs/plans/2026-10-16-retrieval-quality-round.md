# Retrieval quality diagnosis and optimization

Status: investigation started; outcomes will be recorded separately.

## Why

The ES experiment measured strict direct-evidence Precision@10 of 85/260
(32.69%). It evaluated retrieval plus RRF, without the configured semantic
reranker. The user requests causal diagnosis and a measured improvement,
including chunk quality, embeddings, fusion, reranking and evaluation risks.

## Controls and execution

- Preserve the original corpus, source fingerprints, previous runs and labels.
- Use the existing frozen SQLite/Lance/ES snapshot only.
- Audit all 175 non-direct ES top10 positions against their exact returned text.
- Distinguish observable passage defects from inferred pipeline causes.
- Keep the original 26 topical questions as a development set.
- Independently author and freeze 16 new questions before new rankings are read.
- The new set is a same-corpus question holdout, not external human validation.
- Capture keyword, vector and hybrid candidates at the same budget of 100 per route.
- Compare the existing fusion with standard RRF and the existing reranker.
- Test a minimal evidence-quality fix only when concrete source defects justify it.
- Freeze the selected change before assessing holdout relevance.
- Judge exact returned passages, with backend/configuration/rank hidden.
- Reuse old labels only for identical question, criterion and passage bytes.
- Give grade 2 to direct evidence, 1 to useful background, 0 to non-evidence.
- Compare Precision@10 at a fixed ten positions, plus P@5 and pooled nDCG.
- Report coverage, new relevant evidence and negative effects by query.
- Pool recall stays conditional on assessed candidates; no global recall claim.
- Report reranker latency separately from millisecond retrieval latency.
- Keep baseline and negative ablations; do not tune on holdout judgments.

## Implementation boundary

Reuse existing providers and retrieval functions. Preserve every baseline and
the authoritative corpus. Broader changes require a documented diagnosis and
a separate snapshot/index so that the original comparison remains reproducible.

On 17 October, the user expanded the goal to strict direct-evidence P@10 above
80%, with source diversity, and authorized changes throughout the pipeline.
Development ablations found vector-only P@10 of 4.62%. Controlled raw requests
then reproduced repeated response indices above eight inputs. The old client's
global index sort silently assigned embeddings to different passages. In a
corrected audit, 21/24 diagnostic and seeded sample passages found near-identical
vectors assigned to other text in the preserved corpus. This warrants rebuilding
a new clone with validated indices and completed provenance. The first audit's
0/24 self hits and mean cosine 0.342 used the same faulty client and are explicitly
superseded; they do not establish an independent provider-space change.

Measure independent papers per ten results, the maximum per-paper share and
relevant-paper diversity. Do not lower relevance grades, discard difficult
queries, count fewer than ten positions or add irrelevant papers to reach targets.
The 16-question holdout remains fixed; further tuning must use development
queries, and subsequent repeated holdout comparisons will be disclosed.

## Acceptance and next step

An optimization must improve strict evidence relevance on fresh questions,
preserve evidence identities and scope contracts, and disclose latency costs.
After measurements, implement the supported change in the appropriate shared
path, run targeted integration checks, and record a reproducible results report.
