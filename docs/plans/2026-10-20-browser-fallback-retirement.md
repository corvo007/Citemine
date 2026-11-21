# Retire legacy full-text browser rendering

## Why

The user previously retired the slow built-in browser renderer and requested an explicit deprecation marker. Audit found a working Browser Fallback switch in Settings and two Patchright call paths: publisher HTML and PMC HTML recovery. The daily stored value was false, but the switch or an imported preset could still activate them.

## Changes

- Remove both rendering branches from the full-text orchestrator and their private helper functions.
- Remove the Settings Browser Fallback checkbox and its CapSolver credential input; display a deprecated/disabled notice.
- Retain `browserFallback` and `capsolverApiKey` as documented, ignored legacy fields so old presets remain readable. Even `browserFallback: true` cannot activate rendering through the acquisition pipeline. (11-21: both fields removed from the schema; settings objects are not strict, so a stored preset that still carries them parses and drops them.)
- Preserve publisher HTTP extraction, Europe PMC full-text XML, lightweight PMC HTML, ordinary PDF acquisition and the separately paired CiteMine Connector.

## Current state and validation

- Backend and frontend type checks/builds passed; 18 existing body/extraction/download-order checks passed.
- Global search confirms no acquisition caller reads `browserFallback` and no orchestrator calls `getHtmlExtractor`.
- Targeted lint found the pre-existing `llmRolesSchema` type-only variable warning in Settings.ts; linting HEAD confirms the same finding before this change. No new finding was introduced.
- Rebuilt daily bundle and restarted the daemon on port 3000. Independent MCP verification passed in six calls: existing-paper search, details, Table 1 readback, online Connector status, and DOI reuse with `downloadSkipped=true`. Evidence: `outputs/browser-fallback-retirement-mcp-20261020.md`. No fresh-download claim is made by this read/reuse regression.

## Boundaries

The legacy renderer module and registry API remain available for historical tooling; no user-facing full-text setting invokes them. Other browser-based search/download providers are separate features and unchanged. This task does not add browser-HTML capture to the Connector and does not run Deep Research.
