# Minimum-word ingestion gate

The ingestion gate now uses a minimum of **1,000 words per document**, following the library owner's preference to exclude short documents and avoid rejecting long articles with incorrect section labels. This supersedes the 200-character, section-based gate described in `2026-10-18-body-presence-fix-validation.md`.

## Behavior

- Count extracted text across the document, including text labeled `Abstract` or matching the metadata abstract. Section names and sentence punctuation do not determine acceptance.
- Exclude explicit reference sections, non-text objects and layout-only material. Strip URL destinations and markup before counting; identical normalized text regions count once.
- Use the shared `MIN_ARTICLE_WORDS` constant for PDF and HTML/API ingestion. `BodyAssessment` reports both word and character counts.
- Below the threshold, preserve metadata and available abstract as `abstract-only`, with no evidence objects, retrieval views or pending embeddings. The existing upgrade/protection behavior is unchanged.

This is a text-volume admission policy for the predominantly English-language research corpus. It does not certify completeness, relevance, identity, or scientific value. Long previews or boilerplate can still exceed a word threshold. Short genuine publications can be excluded by design. Browser fallback remains disabled. Historical PDF/metadata identity mismatches are **on hold**, per the user's instruction; no historical records were relabeled or removed.

## Checks

Seven focused tests pass: inclusive threshold, long text labeled Abstract, short abstract with long references, login URLs, repeated abstracts, cross-section aggregation without sentence punctuation, and exclusion of large non-text objects. Backend TypeScript, changed-source lint, bundle build and diff whitespace checks pass.

Read-only replay covered 1,730 existing records. The 434 original OCR caches yielded 428 accepted documents and six documents below 1,000 words (128–968 words). The latter include a corrigendum and meeting abstracts. Of 1,296 HTML/API records reconstructed from stored objects, 42 fall below the threshold. Reconstruction is an offline screening check, not a fresh acquisition or a gold-label accuracy benchmark. The existing corpus was preserved.

| Real input | Word-count replay | Isolated ingestion result |
| --- | ---: | --- |
| Springer abstract plus institutional access links, DOI `10.1007/s00429-010-0298-1` | 165 | Abstract-only; zero objects/views/embedding jobs |
| BNCT abstract plus references, DOI `10.1111/j.1349-7006.1998.tb00533.x` | 460 | Abstract-only; zero objects/views/embedding jobs |
| Long body mislabeled Abstract, DOI `10.3389/fpsyg.2019.02955` | 3,781 | Accepted; 28 objects and 25 views |
| Normal cached-OCR PDF, DOI `10.1056/nejmoa1509981` | Above threshold | Accepted; 53 objects and 52 views |
| Corrigendum PDF, DOI `10.1002/chem.202304048` | 128 | Abstract-only; zero objects/views/embedding jobs |

A previously captured ScienceDirect preview also falls below the new threshold: 848 words. This was an offline replay, without enabling browser extraction.

The five ingestion checks used a separate store and the core ingestion functions; accepted cases produced pending embedding candidates, but no embedding model calls were made. They test admission and persistence, not final search ranking.

## Daily deployment

The backend bundle was rebuilt and the daily daemon restarted on port 3000. MCP metadata access succeeded after restart. Before/after counts and the settings response hash match: 1,730 works, 92,792 evidence objects, 92,079 retrieval views, and 2,246 library memberships. No model, index, or historical-corpus migration was performed. Changes remain local on `codex/elasticsearch-experiment`.

Reproduction: run `node node_modules/tsx/dist/cli.mjs --test scripts/test-body-presence.ts` from the repository with the installed Node runtime. Private replay decisions, isolated ingestion results, and preservation checks are in the workspace's `work/body-word-gate-20261018/` directory.
