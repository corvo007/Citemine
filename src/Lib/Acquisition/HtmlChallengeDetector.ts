/**
 * Identify why an HTML response landed where a PDF was expected.
 *
 * Layered detection (most reliable first):
 *   1. **Header signal** — `cf-mitigated: challenge` is Cloudflare's official
 *      marker, stable across HTML versions and locales.
 *   2. **Anti-bot HTML markers** — Cloudflare / Akamai / AWS WAF / Imperva.
 *      Akamai uses a three-keyword conjunction because the single phrase
 *      "access denied" produces high false-positive rates.
 *   3. **Generic CAPTCHA** — reCAPTCHA / hCaptcha / Cloudflare Turnstile.
 *   4. **Paywall** — split into strong markers (single match suffices: "purchase
 *      this article", "institutional login", "openathens", …) and weak markers
 *      ("subscribe", "purchase") that only count when the host is a known
 *      paywall publisher AND the HTML is small (real article pages > 50 KB).
 *
 * Ported from scihub-cli `challenge_detection.py` (MIT). The keyword set was
 * cross-verified against Cloudflare/Akamai docs in the 2026-04-25 acquisition
 * roadmap research (see docs/plans/2026-04-25-acquisition-optimization-roadmap.md
 * §2.3).
 */

export type ChallengeKind = "cf_challenge" | "akamai_block" | "aws_waf" | "captcha" | "paywall";

interface MinimalHeaders {
  get(name: string): string | null;
}

const CF_HTML_MARKERS = [
  "just a moment...",
  "attention required! | cloudflare",
  "cloudflare ray id",
  "cf-error-details",
  "window._cf_chl_opt",
  "__cf_chl",
  "/cdn-cgi/challenge-platform/",
  "enable javascript and cookies to continue",
];

const AKAMAI_REQUIRED = ["access denied", "errors.edgesuite.net", "don't have permission to access"];

const AWS_WAF_MARKERS = [
  "captcha.awswaf.com",
  "captchascript.rendercaptcha",
  "verify that you're not a robot",
  "/_incapsula_resource",
  "incap_ses_",
];

const CAPTCHA_MARKERS = ["recaptcha/api.js", "grecaptcha.render", "h-captcha", "cf-turnstile"];

const PAYWALL_STRONG = [
  "purchase this article",
  "buy article",
  "rent this article",
  "get access to this article",
  "subscribers only",
  "institutional login",
  "institutional access",
  "openathens",
  "shibboleth",
  "sign up or log in to continue",
];

const PAYWALL_WEAK = ["subscribe", "subscription", "purchase", "get access", "paywall"];

const PAYWALL_HOST_PATTERN =
  /(sciencedirect|onlinelibrary\.wiley|tandfonline|sagepub|academic\.oup|ieeexplore|elsevier|springer|nature\.com|cambridge\.org|jstor)/i;

const WEAK_PAYWALL_MAX_HTML_BYTES = 50_000;

export function detectChallenge(html: string, headers?: MinimalHeaders, hostHint?: string): ChallengeKind | null {
  // 1. Header signal — most stable CF marker
  const cfMitigated = headers?.get("cf-mitigated") ?? null;
  if (cfMitigated === "challenge") return "cf_challenge";

  const lower = html.toLowerCase();

  // 2. Cloudflare HTML markers (any single match)
  if (CF_HTML_MARKERS.some((m) => lower.includes(m))) return "cf_challenge";

  // 3. Akamai — three-keyword conjunction (single keyword false-positives)
  if (AKAMAI_REQUIRED.every((m) => lower.includes(m))) return "akamai_block";

  // 4. AWS WAF / Imperva
  if (AWS_WAF_MARKERS.some((m) => lower.includes(m))) return "aws_waf";

  // 5. CAPTCHA (generic)
  if (CAPTCHA_MARKERS.some((m) => lower.includes(m))) return "captcha";

  // 6. Paywall — strong markers
  if (PAYWALL_STRONG.some((m) => lower.includes(m))) return "paywall";

  // 7. Paywall — weak markers gated by host + size to avoid false positives on
  // real article pages that happen to mention "subscribe" in the footer.
  if (
    hostHint != null &&
    PAYWALL_HOST_PATTERN.test(hostHint) &&
    html.length < WEAK_PAYWALL_MAX_HTML_BYTES &&
    PAYWALL_WEAK.some((m) => lower.includes(m))
  ) {
    return "paywall";
  }

  return null;
}

/** Convenience: sniff a byte buffer as HTML and classify the challenge kind for error tagging. */
export function classifyHtmlBytes(bytes: Uint8Array, url: string, headers?: MinimalHeaders): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 64 * 1024));
    const host = new URL(url).hostname;
    const kind = detectChallenge(text, headers, host);
    return kind != null ? `html:${kind}` : "html:unknown";
  } catch {
    return "html:unknown";
  }
}
