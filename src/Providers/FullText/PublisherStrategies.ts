/**
 * Publisher-specific full-text extraction strategies.
 * Maps domains to extraction methods (HTML scraping or API provider type).
 * API credentials come from Settings DB (fullTextProviders), not from here.
 */

import type { HtmlStrategy, ApiStrategy } from "./types";
import { mdpiSelectors } from "./selectors/mdpi";
import { plosSelectors } from "./selectors/plos";
import { arxivSelectors } from "./selectors/arxiv";
import { pmcSelectors } from "./selectors/pmc";
import { frontiersSelectors } from "./selectors/frontiers";
import { bmcSelectors } from "./selectors/bmc";
import { natureSelectors } from "./selectors/nature";
import { springerSelectors } from "./selectors/springer";
import { sciencedirectSelectors } from "./selectors/sciencedirect";
import { wileySelectors } from "./selectors/wiley";
import { taylorSelectors } from "./selectors/taylor";
import { oupSelectors } from "./selectors/oup";
import { ieeeSelectors } from "./selectors/ieee";

type PublisherStrategy = HtmlStrategy | ApiStrategy;

/** Domain → ordered strategy list (first = highest priority) */
const PUBLISHER_STRATEGIES: Map<string, PublisherStrategy[]> = new Map([
  // ── Tier 1: OA publishers — HTML only ──
  ["mdpi.com", [{ type: "html", priority: 1, domainPattern: /mdpi\.com/, selectors: mdpiSelectors }]],
  ["plos.org", [{ type: "html", priority: 1, domainPattern: /plos\.org/, selectors: plosSelectors }]],
  ["arxiv.org", [{ type: "html", priority: 1, domainPattern: /arxiv\.org/, selectors: arxivSelectors }]],
  ["ar5iv.org", [{ type: "html", priority: 1, domainPattern: /ar5iv\.org/, selectors: arxivSelectors }]],
  ["ncbi.nlm.nih.gov", [{ type: "html", priority: 1, domainPattern: /ncbi\.nlm\.nih\.gov/, selectors: pmcSelectors }]],

  // ── Tier 2: Hybrid — API first, HTML fallback ──
  [
    "frontiersin.org",
    [{ type: "html", priority: 1, domainPattern: /frontiersin\.org/, selectors: frontiersSelectors }],
  ],
  ["biomedcentral.com", [{ type: "html", priority: 1, domainPattern: /biomedcentral\.com/, selectors: bmcSelectors }]],
  [
    "nature.com",
    [
      {
        type: "api",
        priority: 1,
        providerType: "springer_api",
        endpoint: "https://api.springernature.com/openaccess/jats",
      },
      { type: "html", priority: 2, domainPattern: /nature\.com/, selectors: natureSelectors },
    ],
  ],
  [
    "springer.com",
    [
      {
        type: "api",
        priority: 1,
        providerType: "springer_api",
        endpoint: "https://api.springernature.com/openaccess/jats",
      },
      { type: "html", priority: 2, domainPattern: /springer\.com/, selectors: springerSelectors },
    ],
  ],

  // ── Tier 3: Major publishers with APIs ──
  [
    "sciencedirect.com",
    [
      {
        type: "api",
        priority: 1,
        providerType: "elsevier_api",
        endpoint: "https://api.elsevier.com/content/article",
      },
      {
        type: "html",
        priority: 2,
        domainPattern: /sciencedirect\.com/,
        selectors: sciencedirectSelectors,
      },
    ],
  ],
  [
    "cell.com",
    [
      {
        type: "api",
        priority: 1,
        providerType: "elsevier_api",
        endpoint: "https://api.elsevier.com/content/article",
      },
    ],
  ],
  [
    "wiley.com",
    [
      {
        type: "api",
        priority: 1,
        providerType: "wiley_tdm",
        endpoint: "https://api.wiley.com/onlinelibrary/tdm/v1/articles",
      },
      { type: "html", priority: 2, domainPattern: /wiley\.com/, selectors: wileySelectors },
    ],
  ],
  ["tandfonline.com", [{ type: "html", priority: 1, domainPattern: /tandfonline\.com/, selectors: taylorSelectors }]],
  ["academic.oup.com", [{ type: "html", priority: 1, domainPattern: /academic\.oup\.com/, selectors: oupSelectors }]],
  [
    "ieeexplore.ieee.org",
    [{ type: "html", priority: 1, domainPattern: /ieeexplore\.ieee\.org/, selectors: ieeeSelectors }],
  ],
]);

/** Get extraction strategies for a given domain, sorted by priority */
export function getStrategiesForDomain(domain: string): PublisherStrategy[] {
  const exact = PUBLISHER_STRATEGIES.get(domain);
  if (exact) return [...exact].sort((a, b) => a.priority - b.priority);

  // Pattern match for subdomains (e.g., advanced.onlinelibrary.wiley.com)
  for (const [_key, strategies] of PUBLISHER_STRATEGIES.entries()) {
    const htmlStrategy = strategies.find((s) => s.type === "html") as HtmlStrategy | undefined;
    if (htmlStrategy?.domainPattern?.test(domain)) {
      return [...strategies].sort((a, b) => a.priority - b.priority);
    }
  }

  return [];
}

/** Get strategies from a URL */
export function getStrategiesForUrl(url: string): PublisherStrategy[] {
  try {
    const domain = new URL(url).hostname.replace(/^www\./, "");
    return getStrategiesForDomain(domain);
  } catch {
    return [];
  }
}

/** Check if a domain has full-text extraction support */
export function isSupportedDomain(domain: string): boolean {
  return getStrategiesForDomain(domain).length > 0;
}

/** List all supported domains */
export function getSupportedDomains(): string[] {
  return Array.from(PUBLISHER_STRATEGIES.keys());
}
