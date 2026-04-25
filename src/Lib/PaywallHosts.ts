/**
 * Hosts where fetch-path downloads are guaranteed to fail.
 *
 * These publishers gate downloads via TLS fingerprint + institutional token +
 * time-bound session — no UA / cookie trick recovers them. The only paths that
 * work are: (a) the user's authenticated browser session (Browser Download
 * provider, see docs/plans/2026-04-24-browser-download-design.md), or (b)
 * publisher TDM APIs with institutional access keys.
 *
 * Skipping these in the fetch path saves the round-trip + response-handling
 * + Challenge-detection cost. The Browser Download provider does not consult
 * this list, so user-session downloads still attempt.
 *
 * **Path whitelist for API providers:** Some provider chains end up handing a
 * publisher-host URL to the fetch downloader after authenticating through a
 * separate API endpoint. The signed location works without bearer headers
 * because the auth is baked into the URL's query/path. Each rule may opt into
 * an `allowPaths` regex that lets those signed paths through.
 *
 * Concrete inventory of API providers that produce such URLs (2026-04-25):
 * - Wiley TDM (`api.wiley.com` → 302 `Location: /doi/pdfdirect/{doi}` on
 *   `onlinelibrary.wiley.com`); also covers `/share/` author share links.
 * - Elsevier API and Springer API return full text in the response body —
 *   they never hand a URL to the downloader, so no whitelist is needed.
 *
 * Source: scihub-cli FAST_FAIL_SKIP_CHALLENGE_DOWNLOAD_HOSTS
 *   https://github.com/Oxidane-bot/scihub-cli/blob/master/scihub_cli/config/domains.py
 */

interface FastFailRule {
  hostPattern: RegExp;
  /** When set, URLs whose pathname matches are allowed through (signed CDN, share links, …). */
  allowPaths?: RegExp;
}

const FAST_FAIL_RULES: readonly FastFailRule[] = [
  { hostPattern: /(^|\.)sciencedirect\.com$/i }, // Elsevier landing pages — API path returns content via body, not a redirect to here
  {
    hostPattern: /(^|\.)onlinelibrary\.wiley\.com$/i,
    // Wiley TDM 302 → /doi/pdfdirect/{doi}; share links → /share/{token}
    allowPaths: /^\/(share|doi\/pdfdirect)\//i,
  },
  { hostPattern: /(^|\.)tandfonline\.com$/i }, // Taylor & Francis
  { hostPattern: /(^|\.)researchgate\.net$/i },
  { hostPattern: /(^|\.)academia\.edu$/i },
  { hostPattern: /(^|\.)ieeexplore\.ieee\.org$/i },
];

/** Returns true when fetch-path download against this URL is known to fail. */
export function isFastFailHost(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  for (const rule of FAST_FAIL_RULES) {
    if (!rule.hostPattern.test(host)) continue;
    if (rule.allowPaths != null && rule.allowPaths.test(parsed.pathname)) return false;
    return true;
  }
  return false;
}
