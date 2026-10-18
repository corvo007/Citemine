# Refresh the active Sci-Hub mirrors

User request: put working mirrors first and remove failed ones. The known DOI `10.1021/acs.molpharmaceut.0c00478` produced valid article pages and linked PDF bytes on eight candidates; a full relay PDF was independently checked against its title and DOI.

## Change

- Ordered list: `.jp`, `.ee`, `.vg`, `.ren`, `www.sci-hub.su`, `.al`, `.mk`, `.in`.
- Remove `.ru`, `.se`, `.box` and the bare `sci.bban.top` DOI-page candidate. Keep following valid linked relay PDF URLs.
- Set the current daily configuration's selected mirror to `.jp` through the existing settings API. Keep other settings and model/index identities intact.
- Continue through groups of three after an unsuccessful race. Apply global cooldown only if all available candidates are blocked. Avoid caching temporary all-blocked/cooldown failures as permanent DOI misses.

## Validation and deployment

Type-check and lint the touched provider, run normal resolution/download of the known DOI, and exercise first-group outage and absent-DOI recovery through the shared provider with controlled transport faults. Build the daily bundle, restart owned services, verify the configured mirror and unchanged text embedding identity, then run a code-blind MCP literature task as required by repository instructions. Preserve the previous bundle and private settings outside Git.

Status: completed and deployed. TypeScript, touched-provider lint, bundle build, live resolution/download and both controlled failover checks pass. The independent MCP task completes nine tool calls for discovery, collection tagging, search and source reading. The selected mirror is `.jp`; the text-model index remains compatible. See the [deployment report](../reports/2026-10-18-scihub-mirror-refresh.md).

Artifacts and previous bundle/settings are retained under `../scihub-refresh-20261018/`. Next use is the existing CLI/MCP/web entry point. Mirror observations are sample- and network-specific; this update does not promise coverage for every DOI. The MCP task's DOI-only search limitation is tracked in the deployment report.
