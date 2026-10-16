# Retrieval quality: recovery checkpoint

Current status (17 October 2026): the funded rebuild completed all 91,742 views
and 91,756 vectors with no unresolved failures. The fixed-vector and separate
h08 full-text aliases passed full projection verification. Strict same-text
development P@10 is 178/260 (68.46%); the harder regression set is 61/160
(38.13%). Neither is an actual QuickSearch relevance measurement. The 80%
objective remains active. See [completed results](../reports/2026-10-17-funded-retrieval-results.md).

The current branch includes media filtering, cross-stage configuration guards,
and QuickSearch full-pool reranking before the per-work cap. Its latest actual
smoke passed 13/13 integrity checks. The next isolated A/B/C index experiment
compares current retrieval, pre-limit structural eligibility, and body-only
lexical retrieval. Preserve all original data, aliases and measurements.

The saved checkpoint and procedure below document the earlier HTTP 402
interruption and recovery. They are historical, not remaining rebuild work.

## Historical checkpoint before completed rebuild

- Experimental branch: `codex/elasticsearch-experiment`.
- Original source guard: `../es-experiment/source-guard.json`; 530 files matched.
- Original frozen corpus: `../es-experiment/snapshot`.
- Original alias: `citemine-es-experiment`.
- Rebuild clone: `../es-experiment/quality-round/reembedded/snapshot`.
- Rebuild checkpoint: 50,000/91,742 scanned views; 3,000 pending retry IDs.
- Saved shadow vector rows: 48,007; multipart vectors and scanned views differ.
- Complete development filter comparison: `dev-body-first-comparison`, 175/260
  direct evidence (67.31%); 472 exact-text labels, relevant papers/query 3.50.
- Prior question holdout: `holdout-final`, 61/160 (38.13%), before vector repair.
- `dev-planned-keyword-final` stopped after 19/26 questions. Its name does not
  imply completion. The partial pool is labelled only for reuse, not acceptance.
- `partial-vector-assignment-check.json`: 11 available controls all self-rank 1
  in exact cosine search of the incomplete shadow table. No relevance claim.

## Historical service-restoration procedure (completed)

1. Confirm one small embedding request succeeds; do not change model or input
   identity. Resume `scripts/es-quality-reindex.ts --concurrency-16` with
   `CITEMINE_DATA_DIR` pointing to the rebuild clone,
   `CITEMINE_ES_BENCHMARK_SNAPSHOT=1`, and `CITEMINE_SEARCH_BACKEND=legacy`.
2. Require completed provenance, zero unresolved failures, matching source
   fingerprint, and `reindex-summary.json`. Validate final vector coverage.
3. Backfill a new ES generation with `scripts/es-backfill.ts`; use the new alias
   `citemine-es-experiment-fixed-vectors`. Never replace the original alias.
4. Run `es-embedding-audit.ts` against the new clone/alias/spool with a new
   `--out` directory. Verify self-identity and repeat controls before quality.
5. Compare the same text corpus and frozen questions first. Then separately
   apply the PMC full-text repair to another clone/index and measure its effect.
6. Keep question text, criteria and fixed ten-position denominator unchanged.
   Reuse only exact-text labels through `es-quality-pool.ts --reuse`; new pairs
   require blind assessment. Holdout reuse is exploratory and must be disclosed.
7. Run live QueryExecutor checks using its separate smoke plan. LocalRetrieval
   and QuickSearch still have different final selection policies; report each.
8. Recheck original source hashes, publish validated commits, and update the
   diagnosis report with full relevance/diversity/latency results and limits.

The model-driven pipeline harness binds source/config identities. Source changes
require a new output directory; do not alter identity metadata to resume an
incompatible partial result. Existing complete results remain preserved.
