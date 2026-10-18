# Connector 0.3.0: all-site permissions and publisher acquisition fixes

Validated 2026-10-18 in the existing paired Edge installation, after explicit user approval of the expanded website/Cookie/request-rule scope. Source and installed package match. All 44 regression tests pass.

## Causes and changes

1. **Host-permission gap.** 0.2.0 omitted canonical ACS, RSC and Taylor & Francis domains. Their extension-origin requests failed. 0.3.0 declares `http://*/*` and `https://*/*`; Edge details show “在所有站点上”. This removes per-publisher host allowlisting. The PDF monitor is available on all HTTPS publisher domains. Public HTTPS acquisition validation remains in place; internal hosts and arbitrary local files are not article targets.
2. **Taylor & Francis viewer URL.** Its `citation_pdf_url` can point to `/doi/epdf/`, an HTML reader. This route returned HTML in 0.2.0. A narrowly scoped canonical/proxy-domain normalization selects `/doi/pdf/` in both static HTML parsing and rendered-page inspection, including manual saves. Other publishers' paths are left untouched.
3. **Incomplete generic session fallback.** 0.2.0 stopped after ordinary article/PDF requests failed; only ScienceDirect had the full browser-session workflow. Generic acquisition now tries direct fetch, then scoped session headers for a failing PDF request, then a new task-owned article page and the existing verification-window flow. Cookie values remain in the extension. Cancellation and DOI mismatches do not enter fallback. No existing article tabs are enumerated or reused by automatic acquisition.

RSC originally had two observed failures: article response lacked a PDF link, and explicit PDF fetch failed. Its browser-rendered HTML parsed correctly even before the patch. Thus the evidence supports a response/session acquisition problem, rather than a demonstrated inability of the parser to read the rendered RSC metadata. With the combined permissions/session fixes its samples now pass. These tests did not isolate the contribution of each cookie/header or capture the original failed HTTP body; no single undocumented RSC server rule is asserted as the proven cause.

## Final live results

Times are acquisition milliseconds reported by the connector, excluding import/deduplication. “Original-site entry” means the request began at the publisher's canonical URL. A task may then use its browser-session fallback. The existing browser has other extensions installed; this test did not record all navigation redirects, so original-site entry is not proof of a wholly proxy-free network path.

| Publisher / DOI | Original-site entry | Explicit Kyoto-proxy entry | Verified PDF |
|---|---|---|---|
| ACS / 10.1021/acs.accounts.9b00106 | Done, 3,448 ms | Done, 25,791 ms | 10 pages; title and DOI match |
| RSC / 10.1039/d1bm01658j | Done, 14,617 ms | Done, 19,604 ms | 27 pages; title and DOI match |
| Taylor & Francis / 10.1080/13543784.2024.2369747 | Done, 2,170 ms | Done, 9,819 ms | 5 pages; title and DOI match |

Every case supplied an article URL; no hand-selected PDF URL was required in this final acceptance. All six downloads entered the validation-library import flow and returned `duplicate`, retaining the existing text/index. These are successful fresh downloads and deduplication checks, not six new OCR/embedding runs. The prior fresh Springer ingestion acceptance remains documented separately.

ScienceDirect daily CLI regression also passed: DOI `10.1016/j.bmcl.2018.03.075`, job `a47a208c-48f9-4db2-856b-3cde42324cee`, PDF acquisition 6,007 ms, final job `done` / `duplicate`. No provider-priority or backend index settings changed.

An initial 0.3.0 run exposed an incompatible new heartbeat phase (`publisher-session-fallback`) rejected by the existing server as HTTP 422. That phase was removed in favor of the established session-flow phases, and RSC original-site entry was rerun successfully. The initial failure remains in raw evidence; the final table uses the corrected run. Regression coverage includes the allowed phase vocabulary, DOI-mismatch and abort no-fallback behavior, T&F canonical/proxy normalization, session-header retry, and owned-page/rule cleanup.

## Installed state and limits

- Installed package: `outputs/CiteMine-Connector` at workspace root; source: `extensions/citemine-connector` in repository.
- Previous package preserved at `work/browser-connector-20261018/connector-0.2.0-before-all-sites`.
- Pairing retained; final connector connected, pending jobs zero.
- Validation library: `lib-371478ecf1a3`; active BNCT library remains `lib-4dd15ae6c14e`.
- Automatic Kyoto rewriting remains Nature/Wiley only. Other publishers accept explicit proxy URLs, as tested.
- All-site permission permits requests; it does not establish subscription coverage or guarantee every site's PDF workflow. Several tested papers are OA; publisher-wide entitlement was not claimed.

## Evidence

Workspace `work/browser-connector-20261018/` contains:

- `other-publishers-v030-live.json` — initial six jobs, including the subsequently corrected RSC heartbeat failure.
- `rsc-v030-final.json` — corrected RSC original-site run.
- `connector-v030-final-validation.json` — consolidated final jobs, PDF identity checks, installed-source comparison and final runtime state.
- `sciencedirect-v030-cli-regression.json`.
- `connector-v030-regression.txt` — 44 tests passed.
- `connector-030-all-sites-enabled.png` — Edge version and permission UI.
