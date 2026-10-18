# Sci-Hub mirror list and failover refreshed

2026-10-18. The active daily configuration selects `https://sci-hub.jp`. The provider's ordered fallback list now contains `.jp`, `.ee`, `.vg`, `.ren`, `www.sci-hub.su`, `.al`, `.mk`, `.in`, based on article-page and PDF probes of DOI `10.1021/acs.molpharmaceut.0c00478`.

Removed `.ru`, `.se` and `.box` from the built-in candidates. The bare `sci.bban.top` endpoint was also removed as a DOI-page candidate because its `/{doi}` route returns 404. Valid `/pdf/...` URLs served by that relay remain downloadable. Candidates excluded by this refresh may recover later; the observations are local and article-specific.

## Failover behavior

The old implementation tried only the three highest-ranked mirrors, then activated global cooldown. The new implementation continues in groups of three until a mirror succeeds or all available mirrors have been attempted. It retains adaptive scoring and per-mirror cooldown.

Global cooldown now applies only if every attempted mirror was blocked. A healthy mirror with no copy of a DOI does not shut down the entire provider. Temporary all-blocked and all-cooldown results are no longer cached as permanent session-long DOI misses. User cancellation still propagates after each race; successful groups abort their remaining requests.

## Validation

- Full TypeScript check and touched-provider ESLint pass. The bundled backend builds successfully.
- Normal production-provider resolution and the existing HTTP downloader retrieve the 1,103,732-byte PDF for the known DOI.
- In a transport-fault integration check, `.jp/.ee/.vg` are deliberately unavailable; the next group reaches live `.ren`, `www.sci-hub.su` and `.al`, and downloads the same PDF. Only the first-group failures are injected.
- In a separate check, controlled article-absent HTML responses are returned for all eight candidates. The next call for the known DOI still reaches live mirrors and downloads the PDF. This checks provider availability independently of article coverage.
- The old daily bundle and private settings are preserved under `../scihub-refresh-20261018/`. After rebuilding and restarting owned services, the running settings differ only in the selected Sci-Hub mirror. Text embeddings remain `Qwen/Qwen3-Embedding-8B`, and `reindexRequired=false`.
- The daily bundle SHA-256 is `47cb79c08a89c9ce99f5e2f294c438bcbf13d985c74a3697682962896ef4ba37`.
- The repository-required code-blind MCP agent completes nine successful tool calls: create collection, two online searches, ingest/deduplicate, add to collection, search, two original-source reads and inventory. The pre-existing work `online-1790502496157-1r-5j4e` is tagged to `lib-c40adff16ac1`; inventory reports full text. Its unedited 143-word summary is in `blackbox/feedback.md`, and call counts/limitations are in `blackbox/note.md`. This checks the ordinary daily workflow; the separate provider checks above establish actual Sci-Hub resolution and fresh downloading.

The first DOI-only online search returned irrelevant candidates; adding “boron carrier” found the target. This existing discovery limitation remains visible in the raw acceptance feedback and is not attributed to mirror availability. One bridge command-usage mistake happened before a tool call and is excluded from the nine-call count.

These tests establish availability and dispatch behavior for the sampled article, not all-DOI coverage or long-term mirror uptime. No model, corpus, vector identity or Windows data is changed by the refresh. The black-box acceptance may add a clearly named collection and normal ingestion/search history.

## Evidence and rollback

Private records: `../scihub-refresh-20261018/` contains `normal.json`, `first-group.json`, `missing-doi.json`, `settings-update.json`, `daily-runtime.json`, build/type/lint logs and `blackbox/`. Previous settings include credentials and stay outside Git.

To reverse the deployment, stop owned services, preserve the current bundle, restore `previous-dist` as the project's `dist`, and restore only the previous Sci-Hub mirror through `/api/settings/search`, using a fresh copy of all current search settings. Do not overwrite unrelated later settings with an old whole-settings snapshot.
