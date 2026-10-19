# Browser import pre-download reuse

## Why

Manual connector saves previously downloaded a PDF before ingestion discovered an existing work. Repeated saves wasted publisher requests and browser interaction.

## Implementation and status

Deployed to the daily daemon on 2026-10-19. The shared browser import service checks a normalized DOI before creating download files or browser tasks. Accepted identity forms are a DOI, a `doi:` prefix, and a doi.org URL; comparison is case insensitive. Titles are not used for preflight matching.

Reuse requires a library-linked work with `embeddingStatus=ready`, a non-abstract-only source, and a nonblank text retrieval view. Existing HTML-derived full text can qualify. The existing library operation links the work to the requested library without copying data. Jobs finish with `status=duplicate` and `downloadSkipped=true`; existing connector progress UI displays its duplicate-completion message. No extension update or new permission is needed.

Records without a qualifying match continue through the existing publisher/PDF/body-gate/indexing pipeline. This check trusts existing content classification; it does not re-audit historical PDF identity or completeness. Concurrent first-time imports and articles without a usable DOI retain downstream ingestion deduplication.

## Verification

- TypeScript and changed-file ESLint passed; backend bundle rebuilt and daemon restarted.
- Live API: DOI `10.1016/j.bmcl.2018.03.075`, uppercase prefixed DOI, and DOI URL all completed without a PDF file; 0–1 ms job processing, 1.5–7.4 ms request/status round trips, zero new download files.
- Isolated service replay: ready full text reused and linked to a different library; abstract-only, pending, failed, no-text, orphan, blank-text, and absent records reached the original browser-download path (offline connector), without false success or library association.
- Independent MCP agent: job `ae78e8a1-00fd-48e3-88a0-0b1405c3d22c`, done/duplicate/downloadSkipped, 4 ms; read_paper chunks 0–2 succeeded in the explicit target library.
- Replay and live artifacts: workspace `work/browser-preflight-20261019/` (local verification output, not shipped).

## Next step

Use normal connector saves; no further setup is required for DOI-based preflight reuse.
