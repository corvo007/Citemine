# Anthropic DR refusal diagnosis and compatibility

## Why

The user's BNCT review run `q-1793670440317-mzadvz` ran on 2026-11-03
10:47–10:51 JST and was cancelled during the coordinator. Logs show two malformed
search arguments, one successful search, then repeated empty-response errors and
60/120-second outage waits. Historical logs did not retain the refusal stop reason.

Replaying the same question, coordinator prompt and tools against the configured
`claude-opus-5-5` endpoint produced five classifier refusals. The raw SSE delta says
`stop_reason: refusal`, `stop_details.category: bio`. Some refusals close a tool
block containing incomplete, double-encoded JSON. The SDK's partial parser returns
that as a tool input; its finalMessage assembler also drops stop_details.
The exact content that triggered the upstream classifier is not identified.

## How

- Inspect raw message_delta events for refusals in all three Anthropic adapter paths.
- Throw a non-retryable ProviderError, retaining category and explanation, before
  returning any tool calls. The existing DR error handler saves and displays it.
- Preserve adapter-classified ApiErrors in the LLM error wrapper. Previously its
  HTTP-502 mapping changed them into retryable ServiceUnavailableErrors.
- Keep the user's model assignments unchanged. No automatic fallback is enabled.

## Current status

Implemented refusal handling; protocol integration replays cover partial tool
refusal, empty refusal, missing details, the full DR agent loop, simple/history
streaming, and successful tool/text replies. Eight checks pass: each refusal makes
one HTTP request; the agent executes zero tools from a refused response.
The fixed facade's real replay returned `PROVIDER_ERROR`, `retryable: false`, and
category `bio` in 3,033 ms with one HTTP request. Backend typecheck, focused ESLint,
Prettier and the full frontend/backend build pass. Build warnings concern existing
CSS highlight selectors and bundle sizes.

Rebuilt and restarted the local daemon on `127.0.0.1:3000` through `/shutdown/idle`.
Health and the served page return 200; the new bundle contains the refusal guard.
Settings hash and works/libraries/queries/dr_events row counts match before/after.

## Next

The upstream classifier may still refuse this question. The fix exposes that
reason and stops promptly; it does not guarantee this model will complete the review.
Separate Anthropic compatibility work remains: preserve signed thinking blocks in
tool history and through compaction, and refresh model capability/cost metadata.
These were found during diagnosis and are outside this refusal fix.

## Sources

- https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback
- https://platform.claude.com/docs/en/models/opus-5-5/migration-guide
